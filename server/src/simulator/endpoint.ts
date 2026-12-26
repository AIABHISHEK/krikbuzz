import type { RedisLink } from "../redis/connection.js";
import { NoticeStore, serveSimulatorCommands, SimulatorRemote } from "../redis/simulatorRemote.js";
import type { SimulatorBus } from "../realtime/simulatorBus.js";
import { SimulatorControl, type SimulatorNotice } from "./control.js";
import type { SimulatorEndpoint } from "./routes.js";
import type { MatchSimulator } from "./simulator.js";

export interface SimulatorWiring {
  controlFor: (matchId: string) => SimulatorEndpoint | null;
  noticeFor: (matchId: string) => Promise<SimulatorNotice | null>;
  control: SimulatorControl;
  ready: Promise<void>;
}

/**
 * Admin controls for this server's simulator. With Redis, a command on a server that
 * is not leading is forwarded to the one that is, and the latest notice is kept in
 * Redis so fans on every server see a pause.
 */
export function wireSimulator(
  simulator: MatchSimulator,
  opts: { autoResumeMs: number; simulatorBus: SimulatorBus; link: RedisLink | null; remoteTimeoutMs?: number },
): SimulatorWiring {
  const { link } = opts;
  const store = link ? new NoticeStore(link, opts.autoResumeMs + 60_000) : null;
  const publish = (notice: SimulatorNotice) => {
    opts.simulatorBus.publish(notice);
    store?.save(notice).catch(() => {});
  };
  const control = new SimulatorControl(simulator, { autoResumeMs: opts.autoResumeMs, publish });
  // A new leader starts playing: replace any pause notice the old leader left behind.
  simulator.on("lead", () => publish(control.notice()));

  const matchId = simulator.status.matchId;
  const remote = link ? new SimulatorRemote(link, opts.remoteTimeoutMs) : null;
  const leading = () => control.status().leader;
  const endpoint: SimulatorEndpoint = {
    status: () => (leading() || !remote ? control.status() : remote.send(matchId, "status").catch(() => control.status())),
    apply: (command) => (leading() || !remote ? control.apply(command) : remote.send(matchId, "apply", command)),
  };
  const ready = link
    ? Promise.all([remote!.listening(), serveSimulatorCommands(link, (id) => (id === matchId ? control : null))]).then(() => {})
    : Promise.resolve();

  return {
    control,
    ready,
    controlFor: (id) => (id === matchId ? endpoint : null),
    noticeFor: async (id) => {
      if (id !== matchId) return null;
      if (leading() || !store) return control.notice();
      return (await store.load(id).catch(() => null)) ?? control.notice();
    },
  };
}
