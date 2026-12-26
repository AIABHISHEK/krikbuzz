import { randomUUID } from "node:crypto";
import { HttpError } from "../http/errors.js";
import type { SimulatorCommand, SimulatorControl, SimulatorNotice, SimulatorStatus } from "../simulator/control.js";
import { throttledWarn, type RedisLink } from "./connection.js";

interface CommandRequest {
  id: string;
  from: string;
  matchId: string;
  kind: "status" | "apply";
  command?: SimulatorCommand;
}

type CommandReply =
  | { id: string; ok: true; status: SimulatorStatus }
  | { id: string; ok: false; httpStatus: number; error: string };

export const REMOTE_TIMEOUT_MS = 3000;

/**
 * Admin commands that reach a server not running the simulator are sent over Redis to
 * the one that is (whichever holds the lock answers), and its reply comes back here.
 */
export class SimulatorRemote {
  private readonly pending = new Map<string, { resolve: (s: SimulatorStatus) => void; reject: (e: Error) => void }>();
  private readonly ready: Promise<void>;

  constructor(
    private readonly link: RedisLink,
    private readonly timeoutMs = REMOTE_TIMEOUT_MS,
  ) {
    this.ready = link.subscriber.subscribe(replyChannel(link, link.instanceId), (raw) => this.receive(raw));
  }

  listening(): Promise<void> {
    return this.ready;
  }

  async send(matchId: string, kind: CommandRequest["kind"], command?: SimulatorCommand): Promise<SimulatorStatus> {
    await this.ready;
    const request: CommandRequest = { id: randomUUID(), from: this.link.instanceId, matchId, kind, ...(command ? { command } : {}) };
    return new Promise<SimulatorStatus>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        reject(new HttpError(503, "The simulator did not answer. Try again in a few seconds."));
      }, this.timeoutMs);
      this.pending.set(request.id, {
        resolve: (s) => (clearTimeout(timer), resolve(s)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      this.link.client.publish(commandChannel(this.link), JSON.stringify(request)).catch(() => {
        this.pending.delete(request.id);
        clearTimeout(timer);
        reject(new HttpError(503, "The simulator can't be reached right now. Try again in a few seconds."));
      });
    });
  }

  private receive(raw: string) {
    let reply: CommandReply;
    try {
      reply = JSON.parse(raw) as CommandReply;
    } catch {
      return;
    }
    const waiter = this.pending.get(reply.id);
    if (!waiter) return;
    this.pending.delete(reply.id);
    if (reply.ok) waiter.resolve(reply.status);
    else waiter.reject(new HttpError(reply.httpStatus, reply.error));
  }
}

/** On every server with a simulator: answers forwarded commands when this server is the leader. */
export function serveSimulatorCommands(
  link: RedisLink,
  controlFor: (matchId: string) => Pick<SimulatorControl, "status" | "apply"> | null,
): Promise<void> {
  const warn = throttledWarn();
  return link.subscriber.subscribe(commandChannel(link), (raw) => {
    let request: CommandRequest;
    try {
      request = JSON.parse(raw) as CommandRequest;
    } catch {
      return;
    }
    const control = controlFor(request.matchId);
    // Only the leader answers; the others stay quiet so the reply is never ambiguous.
    if (request.from === link.instanceId || !control?.status().leader) return;
    const run = async (): Promise<CommandReply> => {
      try {
        const status = request.kind === "apply" && request.command ? await control.apply(request.command) : control.status();
        return { id: request.id, ok: true, status };
      } catch (err) {
        const httpStatus = err instanceof HttpError ? err.status : 500;
        return { id: request.id, ok: false, httpStatus, error: httpStatus >= 500 && !(err instanceof HttpError) ? "Internal server error" : (err as Error).message };
      }
    };
    void run().then((reply) =>
      link.client.publish(replyChannel(link, request.from), JSON.stringify(reply)).catch((err: Error) => {
        warn("reply", `Redis: could not reply to a simulator command: ${err.message}`);
      }),
    );
  });
}

/** The latest simulator notice per match, so a fan joining on any server sees a pause. */
export class NoticeStore {
  constructor(
    private readonly link: RedisLink,
    private readonly ttlMs: number,
  ) {}

  async save(notice: SimulatorNotice): Promise<void> {
    await this.link.client.set(this.key(notice.matchId), JSON.stringify(notice), { expiration: { type: "PX", value: this.ttlMs } });
  }

  async load(matchId: string): Promise<SimulatorNotice | null> {
    const raw = await this.link.client.get(this.key(matchId));
    return raw ? (JSON.parse(raw) as SimulatorNotice) : null;
  }

  private key(matchId: string) {
    return `${this.link.prefix}:sim:notice:${matchId}`;
  }
}

const commandChannel = (link: RedisLink) => `${link.prefix}:sim:cmd`;
const replyChannel = (link: RedisLink, instanceId: string) => `${link.prefix}:sim:reply:${instanceId}`;
