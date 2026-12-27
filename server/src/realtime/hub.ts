import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { ballsSince, latestSeq, MAX_BALLS_PER_PAGE, MAX_SEQ, toBallMessage, type BallMessage } from "../balls/repo.js";
import { HttpError, parseQuery } from "../http/errors.js";
import { findMatch } from "../matches/repo.js";
import type { BallBus } from "./bus.js";
import type { ChatBus } from "./chatBus.js";
import type { CommentaryBus } from "./commentaryBus.js";
import type { SimulatorNotice } from "../simulator/control.js";
import type { SimulatorBus } from "./simulatorBus.js";
import type { SummaryBus } from "./summaryBus.js";

export const WS_PATH = "/ws";

export interface HubOptions {
  /** How often clients are pinged; a client that missed the previous ping is dropped. */
  heartbeatMs: number;
  /** A client with more unsent data than this is too slow and is dropped. */
  maxBufferedBytes?: number;
  /** Chat messages, sent only to clients that connect with `chat=1`. */
  chatBus?: ChatBus;
  /** Commentary lines, sent only to clients that connect with `commentary=1`. */
  commentaryBus?: CommentaryBus;
  /** Innings summaries, sent only to clients that connect with `summary=1`. */
  summaryBus?: SummaryBus;
  /** Simulator notices (paused, resumed, speed), sent only to clients that connect with `simulator=1`. */
  simulatorBus?: SimulatorBus;
  /** The current notice for a match, sent to a `simulator=1` client when it connects. */
  simulatorNotice?: (matchId: string) => SimulatorNotice | null | Promise<SimulatorNotice | null>;
}

const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024;

const connectQuery = z.object({
  matchId: z.string().min(1).max(100),
  since: z.coerce.number().int().min(0).max(MAX_SEQ).optional(),
  // Opt in to chat. Without it a client gets balls only, exactly as before.
  chat: z.enum(["0", "1"]).optional(),
  commentary: z.enum(["0", "1"]).optional(),
  simulator: z.enum(["0", "1"]).optional(),
  summary: z.enum(["0", "1"]).optional(),
});

interface Client {
  ws: WebSocket;
  matchId: string;
  /** Highest seq sent to this client. Only seq > lastSeq is ever sent. */
  lastSeq: number;
  /** True while catching up from the database; live balls are buffered meanwhile. */
  syncing: boolean;
  buffer: BallMessage[];
  alive: boolean;
  wantsChat: boolean;
  wantsCommentary: boolean;
  wantsSimulator: boolean;
  wantsSummary: boolean;
}

interface Room {
  clients: Set<Client>;
  unsubscribe: () => void;
  unsubscribeChat: () => void;
  unsubscribeCommentary: () => void;
  unsubscribeSimulator: () => void;
  unsubscribeSummary: () => void;
}

export interface Hub {
  clientCount(): number;
  /** Closes every client with 1001 and stops the heartbeat. */
  close(): Promise<void>;
}

/**
 * WebSocket endpoint `/ws?matchId=<id>&since=<seq>`.
 *
 * On connect the client gets every stored ball after `since` (none if `since` is left
 * out), then live balls. Live balls that arrive during the replay are buffered and sent
 * after it, and every ball is sent only if its seq is above the last one sent, so the
 * client sees each seq once, in order. If a live ball skips ahead, the missing balls are
 * read from the database first.
 */
export function attachHub(server: Server, bus: BallBus, options: HubOptions): Hub {
  const maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  // Clients have nothing to send, so incoming frames are kept tiny.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const rooms = new Map<string, Room>();
  const clients = new Set<Client>();

  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    handleUpgrade(req, socket, head).catch((err) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (status >= 500) console.error("WebSocket upgrade failed:", err);
      const body = status >= 500 ? { error: "Internal server error" } : errorBody(err as HttpError);
      reject(socket, status, body);
    });
  });

  async function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== WS_PATH) throw new HttpError(404, "Not found");
    const query = parseQuery(connectQuery, Object.fromEntries(url.searchParams));
    const match = await findMatch(query.matchId);
    if (!match) throw new HttpError(404, "Match not found");
    // Without since, start from the latest stored ball: live only, no replay.
    const since = query.since ?? (await latestSeq(match.id));
    if (socket.destroyed) return;

    const wants = {
      chat: query.chat === "1",
      commentary: query.commentary === "1",
      simulator: query.simulator === "1",
      summary: query.summary === "1",
    };
    // Looked up before the upgrade: it may come from Redis. A failed lookup just means no notice.
    const notice = wants.simulator ? await Promise.resolve(options.simulatorNotice?.(match.id) ?? null).catch(() => null) : null;
    if (socket.destroyed) return;
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, match.id, since, wants, notice));
  }

  function onConnection(
    ws: WebSocket,
    matchId: string,
    since: number,
    wants: { chat: boolean; commentary: boolean; simulator: boolean; summary: boolean },
    notice: SimulatorNotice | null,
  ) {
    const client: Client = {
      ws,
      matchId,
      lastSeq: since,
      syncing: true,
      buffer: [],
      alive: true,
      wantsChat: wants.chat,
      wantsCommentary: wants.commentary,
      wantsSimulator: wants.simulator,
      wantsSummary: wants.summary,
    };
    clients.add(client);
    join(client);
    // A fan who joins during a pause learns of it at once.
    if (notice) sendRaw(client, JSON.stringify(notice));

    ws.on("pong", () => {
      client.alive = true;
    });
    ws.on("close", () => leave(client));
    ws.on("error", () => ws.terminate());

    void sync(client);
  }

  function join(client: Client) {
    let room = rooms.get(client.matchId);
    if (room) {
      room.clients.add(client);
      return;
    }
    // Add the client before subscribing, so a ball delivered during subscribe is not missed.
    const members = new Set<Client>([client]);
    room = {
      clients: members,
      unsubscribe: () => {},
      unsubscribeChat: () => {},
      unsubscribeCommentary: () => {},
      unsubscribeSimulator: () => {},
      unsubscribeSummary: () => {},
    };
    rooms.set(client.matchId, room);
    room.unsubscribe = bus.subscribe(client.matchId, (ball) => {
      // Serialised once per ball, shared by every client of the match.
      const json = JSON.stringify(ball);
      for (const member of members) onLiveBall(member, ball, json);
    });
    if (options.chatBus) {
      room.unsubscribeChat = options.chatBus.subscribe(client.matchId, (message) => {
        // Chat has no seq: it is sent as it comes, even during a ball replay.
        const json = JSON.stringify(message);
        for (const member of members) if (member.wantsChat) sendRaw(member, json);
      });
    }
    if (options.commentaryBus) {
      room.unsubscribeCommentary = options.commentaryBus.subscribe(client.matchId, (line) => {
        // Sent as it comes; a client that missed lines reads them from GET /commentary.
        const json = JSON.stringify(line);
        for (const member of members) if (member.wantsCommentary) sendRaw(member, json);
      });
    }
    if (options.simulatorBus) {
      room.unsubscribeSimulator = options.simulatorBus.subscribe(client.matchId, (notice) => {
        const json = JSON.stringify(notice);
        for (const member of members) if (member.wantsSimulator) sendRaw(member, json);
      });
    }
    if (options.summaryBus) {
      room.unsubscribeSummary = options.summaryBus.subscribe(client.matchId, (message) => {
        // Sent as it comes; a client that missed one reads it from GET /summaries.
        const json = JSON.stringify(message);
        for (const member of members) if (member.wantsSummary) sendRaw(member, json);
      });
    }
  }

  function leave(client: Client) {
    clients.delete(client);
    const room = rooms.get(client.matchId);
    if (!room) return;
    room.clients.delete(client);
    if (room.clients.size === 0) {
      room.unsubscribe();
      room.unsubscribeChat();
      room.unsubscribeCommentary();
      room.unsubscribeSimulator();
      room.unsubscribeSummary();
      rooms.delete(client.matchId);
    }
  }

  function onLiveBall(client: Client, ball: BallMessage, json: string) {
    if (client.syncing) {
      client.buffer.push(ball);
      return;
    }
    if (ball.seq <= client.lastSeq) return;
    if (ball.seq === client.lastSeq + 1) {
      send(client, ball.seq, json);
      return;
    }
    // A ball was missed on the way here: fetch the gap from the database first.
    client.syncing = true;
    client.buffer.push(ball);
    void sync(client);
  }

  /** Sends every stored ball after lastSeq, then the balls buffered meanwhile. */
  async function sync(client: Client) {
    try {
      for (;;) {
        const rows = await ballsSince(client.matchId, client.lastSeq, MAX_BALLS_PER_PAGE);
        if (client.ws.readyState !== WebSocket.OPEN) return;
        for (const row of rows) send(client, row.seq, JSON.stringify(toBallMessage(row)));
        if (rows.length < MAX_BALLS_PER_PAGE) break;
      }
      // The database was just read, so a gap left in the buffer cannot be filled from it:
      // send what is there in order rather than wait for a ball that does not exist.
      const buffered = client.buffer.sort((a, b) => a.seq - b.seq);
      client.buffer = [];
      client.syncing = false;
      for (const ball of buffered) {
        if (ball.seq > client.lastSeq) send(client, ball.seq, JSON.stringify(ball));
      }
    } catch (err) {
      console.error(`WebSocket replay for ${client.matchId} failed:`, (err as Error).message);
      client.ws.close(1011, "Replay failed");
    }
  }

  function send(client: Client, seq: number, json: string) {
    if (sendRaw(client, json)) client.lastSeq = seq;
  }

  function sendRaw(client: Client, json: string): boolean {
    const { ws } = client;
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > maxBufferedBytes) {
      // The client cannot keep up; it can reconnect with its last seq and catch up.
      ws.terminate();
      return false;
    }
    ws.send(json);
    return true;
  }

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      client.ws.ping();
    }
  }, options.heartbeatMs);
  heartbeat.unref();

  return {
    clientCount: () => clients.size,
    close: async () => {
      clearInterval(heartbeat);
      const closed = [...clients].map(
        ({ ws }) =>
          new Promise<void>((resolve) => {
            if (ws.readyState === WebSocket.CLOSED) return resolve();
            ws.once("close", () => resolve());
            ws.close(1001, "Server shutting down");
            // Do not wait forever for a client that never answers the close.
            setTimeout(() => {
              ws.terminate();
              resolve();
            }, 1000).unref();
          }),
      );
      await Promise.all(closed);
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

function errorBody(err: HttpError) {
  const details = (err as HttpError & { details?: unknown }).details;
  return details ? { error: err.message, details } : { error: err.message };
}

/** Answers a refused upgrade with a plain HTTP response, the same JSON the REST API uses. */
function reject(socket: Duplex, status: number, body: object) {
  if (socket.destroyed) return;
  const json = JSON.stringify(body);
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\n` +
      "Content-Type: application/json\r\n" +
      `Content-Length: ${Buffer.byteLength(json)}\r\n` +
      "Connection: close\r\n\r\n" +
      json,
  );
}
