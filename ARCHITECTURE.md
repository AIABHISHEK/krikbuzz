# Architecture

Krikbuzz Live is a live cricket match centre: a ball-by-ball feed, a scorecard, predictions, fan chat, AI commentary, "Ask the match" and innings summaries, all for one always-running demo match. This file explains how the parts fit together. The README has setup, every endpoint and every setting.

## The big picture

```
                         Browser (React PWA)
          app shell from the service worker, match data saved locally
                 |                                   |
        HTTPS /api/... (JSON)               WebSocket /ws?matchId=&since=
                 |                                   |
   +-------------v-----------------------------------v-------------+
   |                     Node server (Express + ws)                 |
   |                                                                 |
   |  auth  matches  balls  predictions  chat  ask  summaries  push  |
   |                                                                 |
   |  simulator (leader only) --> broadcast --> buses --> WebSocket   |
   |                                   |                  hub         |
   |                                   +--> commentary, alerts        |
   +------+--------------------------+------------------+-----------+
          |                          |                  |
      Postgres                     Redis              Gemini / Web Push
   (source of truth)       (pub/sub between servers,  (AI text; wicket
                             shared rate limits)        notifications)
```

- One process holds the REST API and the WebSocket hub. In production it also serves the built web app, so everything is on one origin.
- Postgres is the source of truth. Every ball is stored before anyone sees it.
- Redis is optional. Without it, one server keeps everything in memory. With it, any number of servers share balls, chat and limits.
- External services: Gemini writes text and never computes a number; the browsers' push services deliver wicket alerts.

## Repository layout

```
server/src/
  index.ts        startup: config, buses, hub, simulator, graceful shutdown
  app.ts          Express app: routers, errors, static web app in production
  config.ts       every setting, from the environment (.env in development)
  scoring/        pure scoring engine, shared with the web app
  simulator/      demo match: ball engine, seeded RNG, leader lock, admin control
  balls/          ball storage with the next seq, replay queries
  realtime/       buses (memory or Redis) and the WebSocket hub
  predictions/    3-bucket predictions, scoring per over, leaderboard cache
  chat/           messages, rate limit, word filter + AI moderation
  commentary/     one line per ball: facts, AI writer, guard, template
  ask/            "Ask the match": fact sheet, rules answers, AI answers, guard
  summary/        innings summary: facts, highlights, AI writer, guard
  ai/             shared grounding checks and AI budgets
  push/           wicket alerts: subscriptions, sender, routes
  auth/ users/    signup, login, JWT, roles
  redis/          connection and key prefixes
server/migrations/  SQL migrations (node-pg-migrate)

web/src/
  pages/          match list, match screen, login, signup, admin
  components/     scoreboard, over strip, feed, scorecard, predict, chat, ask, alerts
  live/           data hooks and pure logic: socket, state, offline, push, speech
  api/ auth/      fetch client with Bearer token, auth context
web/public/       icons, push service worker script
```

## The life of one ball

```
simulator tick (leader only)
  -> engine picks the outcome (seeded RNG)
  -> insertNextBall: one transaction
       lock the match row, seq = last + 1, insert the ball,
       if the over ended: score its predictions
  -> commit
  -> broadcast
       1. ball bus: publish {type:"ball", seq, ...}
            -> local hub sends it to this server's sockets
            -> Redis: other servers send it to theirs
       2. commentary: write a line later, sent as its own message
       3. wicket alerts: start sending, never awaited
  -> innings over: write the innings summary after the last ball
```

- **Order and exactly-once.** `seq` comes from the match row lock, so two writers can never produce the same or a skipped seq. Predictions for an over are scored in the same transaction as its last ball, so exactly once.
- **The feed never waits.** The ball goes out first. Commentary, summaries and push are started after it and send their own messages when they are ready. A slow AI or push service changes nothing about the feed.
- **One simulator.** Every server tries to take a Postgres advisory lock for the match; the one holding it runs the simulator. If it dies, another takes the lock within about a second and continues from the last stored ball.

## Realtime: the WebSocket hub

- A client connects with `/ws?matchId=demo&since=<last seq>` and flags for what else it wants: `chat=1`, `commentary=1`, `simulator=1`, `summary=1`.
- Per match the hub has one room. Each ball is serialised once and the same bytes go to every socket in the room.
- With `since`, the hub reads every stored ball after it from Postgres and sends them first. Live balls that arrive meanwhile are buffered for that socket, then sent in seq order, skipping any already sent.
- The hub tracks the last seq sent to each socket. A live ball with a gap (for example, Redis dropped a message) makes it read the missing balls from Postgres before sending more.
- Heartbeat pings every 30 s drop dead connections. A client that cannot keep up (over 1 MB queued) is dropped and can reconnect with its last seq.

### Buses and scaling

```
server A (simulator)                     server B
  publish ball --> local fans              Redis subscriber --> local fans
             \--> Redis channel ------------/
```

- Each kind of message has a bus: balls, chat, commentary, simulator notices, summaries. A bus is in memory with one server, or Redis pub/sub with several.
- A server delivers to its own fans at once, publishes to Redis for the others, and ignores its own copy coming back.
- Rate limits (chat, Ask) are counted in Redis, so they hold across servers. Admin commands that reach a server not running the simulator are relayed over Redis to the one that is.
- A WebSocket load test (`npm run loadtest`) runs fans across two servers, drops some mid-test, and checks every fan got every ball once, in order, within 1 s.

## The web app

- React 19 with React Router and Vite, mobile first. From 1024 px wide the match screen has two columns.
- **State from balls.** The client keeps the list of balls and rebuilds the score and scorecard with the server's own scoring engine (`server/src/scoring`, imported as `@scoring`). The server's scorecard and the client's can never disagree, and a repeated ball is ignored by seq, so a reconnect cannot double-count.
- **Loading a match.** The page opens the socket first (live only), then loads the current game's balls over HTTP and merges both by seq, so no ball falls between the two.
- **Reconnect.** On a drop it keeps the last score, shows "Reconnecting", and reconnects with `since` after 1 to 10 s with jitter. It also reconnects when the browser comes back online, or after 15 s without a ball in a live game (unless an admin paused the match).
- **Offline (PWA).** A service worker precaches the app's own files only; API calls and the socket always go to the network. The app saves the last game it showed and the match list in `localStorage`, so offline it shows the saved scorecard, marked "Saved".
- **Accessibility.** Screen readers hear one summary per over, not every ball. Tabs, radio groups and live regions follow ARIA patterns, and axe-core checks every page in tests.

## AI: rewording facts, never inventing them

All four AI features use the same pattern:

```
stored balls --> scoring engine --> facts (numbers already worked out)
                                        |
                       prompt with only these facts (+ question as data)
                                        |
                                   Gemini reply
                                        |
                  guard: every number in the facts? only players in the facts?
                        right shape and length? no history claims?
                          |                              |
                        pass                           fail, slow, off
                          |                              |
                      AI text                 template / code answer / refusal
```

| Feature | Facts | Fallback |
|---|---|---|
| Chat moderation | the message | word filter decides |
| Commentary | that ball and the score after it | template line from the same facts |
| Ask the match | fact sheet of the current game | code answers common questions; otherwise "The match data doesn't show that." |
| Innings summary | that innings, plus highlight sentences written by code | the first 3 code sentences |

- **Grounding checks** (`ai/grounding.ts`) find every number in the reply, as digits or words, and every player from the team rosters, and reject the reply if any is not in the facts.
- **Budgets** (`ai/budget.ts`) cap AI calls per minute for each feature and pause after a 429 or 503, so the free tier is shared without one feature starving another.
- Common Ask questions (top scorer, best bowling, score, what is needed) are answered by code with no AI. Every answer says what it is based on: "From this game's scorecard, after 3.4 overs."

## Predictions

- A fan predicts the runs in the next over: `0-5`, `6-10` or `11+`. 10 points for the right bucket, 3 for the one next to it.
- An over locks when its first ball is stored; the prediction insert and the ball write lock the same match row, so a late prediction cannot slip in.
- The over is scored inside the transaction of its last ball. The leaderboard is per game, cached for 2 s per server.

## Wicket alerts

- Standard Web Push: the browser subscribes with its own push service and gives the server an address and keys; the server stores them per match in `push_subscriptions`.
- On a wicket, the simulator's server sends an encrypted, VAPID-signed message to each subscription, 10 at a time, with a 60 s lifetime and one alert per match. Subscriptions the push service reports gone are deleted.
- Only addresses on known push services are accepted, so the server never sends requests elsewhere. The service worker shows the alert and opens only this app's match pages.

## Data model

| Table | Holds | Key points |
|---|---|---|
| `users` | fans and admins | role checked on every request |
| `matches` | match metadata | row lock orders ball writes |
| `balls` | every delivery | key `(match_id, seq)`, the replay key; `game_no` per demo loop |
| `predictions` | one per fan per over | unique per user, match, game, innings, over |
| `chat_messages` | accepted messages | blocked ones are never stored |
| `commentary` | one line per ball | first line wins |
| `innings_summaries` | one per finished innings | line plus 3 highlights |
| `push_subscriptions` | wicket alert subscriptions | unique per match and endpoint |

## Security

- Passwords are hashed with bcrypt; JWTs are signed with a secret that must be strong in production. Roles are read from the database on every request, not trusted from the token.
- Every request body and query is validated with zod. Chat and AI text are rendered as plain text, never as HTML.
- Chat and Ask are rate limited per fan (Ask per IP when signed out, with `TRUST_PROXY` behind a proxy).
- The login token is kept in `localStorage` for simplicity and offline use; an httpOnly cookie would be safer against XSS and is the planned next step.

## Deployment

- One Node service serves the API, the WebSocket and the built web app, with Postgres and Redis next to it. `render.yaml` sets this up on Render; each start runs the migrations and the admin seed.
- More instances need no code change: they share Redis, and the advisory lock keeps one simulator.

## Testing

- Server: Vitest with a real Postgres and Redis (a separate test database and key prefix), plus pure unit tests for scoring, the simulator, guards and push.
- Web: Vitest and Testing Library in jsdom, with `fetch`, `WebSocket`, speech and push mocked; axe-core checks every page on phone and desktop sizes.
- Load: the WebSocket load test across two servers.

## Trade-offs and limits

- **Chat fan-out is the first limit at scale.** Every message goes to every fan watching chat; the per-fan limit does not cap the room. Rooms, sampling or batching would be next.
- **AI budget.** The free Gemini tier is small, so under load most text comes from templates and code answers. The app stays correct, only less varied.
- **One channel per message kind in Redis.** Every server receives every match's messages; fine for one demo match, one channel per match for many.
- **Pause and speed live in the leader's memory.** A restart plays at the default speed again.
