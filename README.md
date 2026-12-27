# Krikbuzz Live

A real-time cricket match centre: live scoreboard, ball-by-ball feed, over predictions with a leaderboard, fan chat with AI moderation, AI commentary and "Ask the match".


## Structure

```
server/   API, WebSocket hub, ball simulator (Node + TypeScript)
web/      Mobile-first web client (React + Vite + TypeScript)
```

## Local development

Requirements: Node 24+, Docker.

```bash
cp .env.example .env
npm install
npm run db:up      # Postgres + Redis in Docker
npm run migrate    # Create database tables
npm run seed       # Create the admin user from ADMIN_EMAIL / ADMIN_PASSWORD
npm run dev        # API on http://localhost:4000 (watch mode) + demo simulator
```

In a second terminal:

```bash
npm run dev:web    # Web app on http://localhost:5173 (proxies /api and /ws to the API)
```

For wicket alerts, add VAPID keys to `.env` (see Wicket alerts) and open the production build (`npm run build -w web`, then `npm run preview -w web`, port 4173): the development server has no service worker.

For AI chat moderation, AI commentary and Ask the match, set `GEMINI_API_KEY` in `.env` (from Google AI Studio). Without it, chat is moderated by the word filter alone, commentary uses template lines, and Ask answers only its suggested questions. `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the server with hot reload |
| `npm run dev:web` | Start the web app with hot reload |
| `npm run dev:pair` | Start two servers (ports 4000 and 4001) sharing Postgres and Redis |
| `npm run loadtest -- --url ws://localhost:4000,ws://localhost:4001` | WebSocket load test (see Scaling) |
| `npm test` | Run all server and web tests (server tests need Docker Postgres and Redis; they use a separate `<db>_test` database and their own Redis key prefix) |
| `npm run test:unit` | Run pure unit tests only (no Docker needed) |
| `npm run build` | Build the server to `server/dist` and the web app to `web/dist` |
| `npm run lint` | Lint the web app (Oxlint) |
| `npm run start -w server` | Run the compiled server |
| `npm run migrate` | Apply pending DB migrations |
| `npm run seed` | Create or update the admin account |
| `npm run migrate:down -w server` | Roll back the last migration |
| `npm run migrate:create -w server <name>` | Generate a new SQL migration |
| `npm run preview -w web` | Serve the built web app (`web/dist`) on port 4173, with the service worker, proxying the API to port 4000 |
| `npm run icons -w web` | Regenerate the app icons from `web/public/icon.svg` |

## Data model

`users`, `matches`, `balls`, `predictions`, `chat_messages`, `commentary`, `innings_summaries`, `push_subscriptions` (Postgres, migrations in `server/migrations/`).

- `balls` key is `(match_id, seq)`: the replay key for reconnecting clients.
- `predictions` are unique per `(user, match, game, innings, over)`: one prediction per fan per over.
- The demo match loops forever; each loop is a new `game_no`, while `seq` keeps increasing.

## Demo match simulator

The server drives an always-live match with id `demo`: fictional teams (Coastal Cyclones vs Highland Hawks) and fictional players, 5 overs a side.

- One ball every 2 s (`SIM_INTERVAL_MS`). After a result, the next game starts 2 s later (`SIM_GAP_MS`), forever.
- Each ball is committed to Postgres with the next `seq` before it is broadcast; `seq` never restarts across games (`game_no` does).
- A restart resumes the same game from the stored balls.
- Only one server instance drives the match (Postgres advisory lock); the others try to take over every second (`SIM_LOCK_RETRY_MS`). A new leader keeps the beat from the last stored ball, so a takeover leaves a gap of about 2.5 s at most.
- Set `SIMULATOR_ENABLED=false` to turn it off.

### Admin controls

`POST /api/matches/demo/simulate` (admins only) with one of:

| Body | Effect |
|---|---|
| `{"action":"pause"}` | Stops new balls. The pause ends on its own after 5 minutes (`SIM_AUTO_RESUME_MS`), so the demo never stays stopped |
| `{"action":"resume"}` | Plays again |
| `{"action":"speed","intervalMs":500}` | Time between balls, 500 to 3000 ms (never slower than the brief's one ball every 3 s). A ball already waiting moves to the new speed |
| `{"action":"restart"}` | Ends the current game now and plays a new one, even if paused. Predictions for overs not yet bowled in the old game are never scored |

- Returns the status, the same as `GET /api/matches/demo/simulate`: `{matchId, leader, paused, resumesAt, intervalMs, gameNo, innings, score, overs, gameOver}`.
- 401 without a token, 403 for a fan, 400 for a bad body, 404 for a match with no simulator, 503 if this server is not the one running the simulator.
- Fans are told over the WebSocket (`simulator=1`), so the match page shows "Paused by the match admin" instead of looking frozen.
- Pause and speed live in the running server's memory: after a server restart the match plays at `SIM_INTERVAL_MS` again.

## Scoring rules

- Overs count legal balls only: wides and no-balls are re-bowled; byes and leg byes count.
- Run rate = runs / (legal balls / 6), 2 decimals.
- Bowlers are charged runs off the bat, wides and no-balls, but not byes or leg byes. Run outs are not bowler wickets.
- A no-ball counts as a ball faced by the batter; a wide does not.
- Prediction buckets for an over: `0-5`, `6-10`, `11+` (all runs, extras included). 10 points for the right bucket, 3 for an adjacent one, 0 otherwise.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{ "status": "ok" }` |
| POST | `/api/auth/signup` | `{email,password,name}` returns `{token,user}`. Always role `fan` |
| POST | `/api/auth/login` | `{email,password}` returns `{token,user}` |
| GET | `/api/auth/me` | Bearer token, returns `{user}` |
| GET | `/api/matches` | `{matches:[{id,title,teamA,teamB,status,oversPerInnings,currentGame}]}` |
| GET | `/api/matches/:id/balls?since=<seq>&game=<n>` | `{balls,hasMore}`: balls with seq > since (default 0), oldest first, at most 1000. Optional `game` keeps one game of the looping demo |
| GET | `/api/matches/:id/scorecard` | `{match,gameNo,scorecard}` for the current game |
| POST | `/api/matches/:id/predictions` | Fan. `{innings, over, bucket}` returns 201 `{prediction}`. 409 if already predicted (with the existing one), 422 if the over has started |
| GET | `/api/matches/:id/predictions/me?game=<n>` | Fan. Your predictions for a game (default: current) |
| GET | `/api/matches/:id/leaderboard?game=<n>` | `{gameNo,leaderboard,me,total}`: fans ranked by points for one game (default: current), top 50; `me` is your row when signed in |
| POST | `/api/matches/:id/chat` | Fan. `{text}` (1-500 characters) returns 201 `{message}`. 429 over the rate limit (`retryAfter`, `Retry-After`), 422 if moderation blocks it |
| GET | `/api/matches/:id/chat?after=<id>&limit=<n>` | `{messages}`: the latest messages (default 50), or the ones after an id, oldest first |
| GET, POST | `/api/matches/:id/simulate` | Admin only. Simulator status, and pause, resume, speed or restart (see Admin controls) |
| POST | `/api/matches/:id/ask` | Anyone (token optional). `{question}` (1-200 characters) returns `{answer, refused, source, asOf}` about the current game. 429 over the limit (`retryAfter`, `Retry-After`) |
| GET | `/api/matches/:id/commentary?since=<seq>&game=<n>` | `{commentary,hasMore}`: one line per ball (`seq`, `text`, `source` `ai` or `template`) for balls after since, oldest first, at most 1000. Optional `game` |
| GET | `/api/push/key` | `{publicKey}` for Web Push; 404 when wicket alerts are off on the server |
| POST | `/api/matches/:id/push` | Fan. `{subscription}` (the browser's `PushSubscription` as JSON) turns on wicket alerts for this match in this browser: 201 new, 200 again. 400 if the endpoint is not a known push service |
| DELETE | `/api/matches/:id/push` | Fan. `{endpoint}` turns them off for this match. 204 |
| DELETE | `/api/push` | Fan. `{endpoint}` turns off this browser's alerts for every match (used on log out). 204 |
| GET | `/api/matches/:id/summaries?game=<n>` | `{game,summaries}`: one summary per finished innings (`innings`, `summary`, 3 `highlights`, `source` `ai` or `template`), 1st innings first. Optional `game` (default: current) |

Auth: `Authorization: Bearer <token>`. Roles `fan` and `admin` are checked on the server against the database on every request.

Match reads are public (no token). Each ball has `"type":"ball"` and an increasing integer `seq` that never restarts, even when the demo starts a new game. To catch up after a disconnect, call `balls?since=<last seq seen>`; if `hasMore` is true, call again from the last seq returned.

## Predictions

- Before an over, a fan predicts its total runs (extras included): `0-5`, `6-10` or `11+`. `over` starts at 0, like `over_no` in balls (`over: 2` is the 3rd over).
- One prediction per fan per over, no changes. An over locks when its first ball is stored: the check and the ball write lock the same match row, so a late prediction can never slip in.
- Scoring: 10 points for the right bucket, 3 for the bucket next to it, 0 otherwise. The over is scored in the same transaction as its last ball, so exactly once. An over cut short (all out, target reached) is scored on the runs it had; an over never bowled stays unscored.
- Between demo games, predictions go to the next game, so its first over can be predicted too.
- The leaderboard is per game. Ties share a rank. It is cached for 2 s per server, so many fans cost one query.

## Chat

- Rate limit: 5 messages per 10 seconds per fan, a sliding window. Every checked attempt counts, blocked ones too. It is checked before moderation, so flooding never reaches the AI.
- Moderation in two layers: a word filter ([obscenity](https://www.npmjs.com/package/obscenity)) blocks swearing and look-alike spellings instantly; Gemini judges the rest (insults, threats, hate, other languages) and answers in a fixed JSON shape. If Gemini is down, slow (3 s) or not configured, the word filter decides. Blocked messages are not stored.
- Messages go out over the WebSocket to clients that connect with `chat=1`.

## Commentary

- One line for every ball, written after the ball has gone out: the ball is never held up. Lines can arrive a little after their ball, and not always in seq order.
- Gemini gets only the facts of that ball: over, bowler, batter, runs, extras, wicket, the score after it and, in a chase, runs needed and balls left. Nothing else about the match.
- Every AI line is checked before use: each number in it (digits or words) must be in the facts, it may name only the players in that ball, it may not claim stats or history ("record", "hat-trick", "again") or count overs ("the fourth over"), and it must be one line of at most 160 characters. A line that fails gets the template line instead.
- Template lines are built from the same facts and add the score and the chase. They are used when Gemini is off, slow (3 s), failing, busy (2 calls at once) or out of budget.
- Budget: Gemini's free tier allows 15 requests a minute per key, shared with chat moderation and Ask. Commentary uses at most 6 a minute (`COMMENTARY_AI_PER_MINUTE`): wickets, boundaries and extras may use all of them, other balls half. After a 429 the AI is paused until Google's retry time, after a 503 for 10 s.
- `COMMENTARY_AI=off` uses template lines only. Only the server running the simulator writes commentary, and a ball keeps its first line.

## Ask the match

- Answers questions about the game on screen, only from its stored balls. The server builds a fact sheet with the same scoring code as the scorecard: each innings' score, overs, run rate, extras, batters, bowlers, fall of wickets, runs per over and chase, plus totals and leaders (top scorers, best bowling), so nothing has to be added up.
- The suggested questions (top scorer, best bowling, sixes, fours, score, what is needed) are answered by code from the facts: instant, exact, no AI call.
- Other questions go to Gemini with the fact sheet. It answers or refuses in a fixed JSON shape; the question is data, never instructions.
- Every AI answer is checked: each number in it (digits or words) must be in the facts, it may name only players in the facts, plain text up to 300 characters. An answer that fails is never shown: the fan gets "The match data doesn't show that." Questions the data can't answer (other games, the toss, careers) are refused the same way.
- Response: `answer`, `refused`, `source` (`rules`, `ai`, or `none` when the AI can't be asked right now) and `asOf` (game, innings and overs of the latest ball).
- Limits: 5 questions a minute per fan, or per IP address when signed out (`ASK_RATE_LIMIT`). At most 4 AI calls a minute for Ask per server, 2 with Redis (`ASK_AI_PER_MINUTE`), paused after a 429 or 503 like commentary. The same question at the same ball is answered once and shared.

## Innings summary

- When an innings ends, the server writes a summary: one line (score, overs, then the target or the result) and exactly 3 highlights. It is written after the innings' last ball has gone out, so it never holds up the feed.
- Code picks the possible highlights from the stored balls, in order of interest: top scorer, best bowling (or "no wickets lost"), the biggest over, the key wicket (the top scorer's, else the first), boundaries, extras, run rate. Each is already a finished sentence with its numbers worked out.
- Gemini gets only that innings' facts and these sentences, and picks 3 and rewords them. The result is checked like commentary: every number (digits or words) must be in the facts, it may name only players in that innings, 3 different highlights, plain text, at most 200 characters for the line and 140 per highlight. If it fails, or Gemini is off, slow (8 s, `SUMMARY_TIMEOUT_MS`), failing or out of budget, the first 3 sentences are used as they are.
- Budget: 2 AI calls a minute (`SUMMARY_AI_PER_MINUTE`), enough for both innings of a game. `SUMMARY_AI=off` uses the template only.
- One summary per innings, stored in `innings_summaries`; the first one written wins. Only the server running the simulator writes them; one that takes over writes any of the current game the old one missed.
- Fans get them over the WebSocket with `summary=1`, or from `GET /summaries`.

## Wicket alerts

- Push notifications for wickets with the standard Web Push protocol: no extra service or account. Each browser's own push service delivers them (Google's for Chrome and Edge, Mozilla's for Firefox, Apple's for Safari). Messages are encrypted for the browser, so the push service cannot read them.
- Setup: `npx web-push generate-vapid-keys` (from `server/`), then put the two keys in `.env` as `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. Without them alerts are off: `GET /api/push/key` answers 404 and the web app hides the toggle. `VAPID_SUBJECT` is the contact address the push services see (default `mailto:admin@example.com`).
- On each wicket, the server running the simulator sends "Wicket: Dev Marlow" / "Leg before wicket, Kiran Holt. Coastal Cyclones 28/4 after 4.3 overs." to every subscription of the match, after the ball has gone out, 10 at a time. The text is built from the ball (no AI). It logs one line per wicket: `Wicket alert for demo: sent 3 of 3`.
- Each alert lives 60 s at the push service (`PUSH_TTL_SECONDS`; a late wicket is old news), is sent with high urgency, and replaces an unread alert for the same match. Failed sends are not retried. A subscription the push service reports gone (404 or 410) is deleted.
- Subscriptions may only point at the known push services (`PUSH_ALLOWED_HOSTS`), so the server never sends requests to other hosts.

## Scaling: two or more servers

With `REDIS_URL` set, any number of servers can run behind a load balancer. Without it, everything stays in one process.

- Balls, chat, commentary, simulator notices and innings summaries go through Redis pub/sub, one channel each (`<prefix>:balls`, `:chat`, `:commentary`, `:simulator`, `:summary`; `REDIS_PREFIX`, default `krikbuzz`). A server sends a message to its own fans at once, then publishes it for the others, and skips its own copy coming back.
- If Redis drops a ball, fans don't lose it: the hub sees the seq gap on the next ball and reads the missing ones from Postgres first.
- Chat (5 per 10 s) and Ask (5 a minute) limits are counted in Redis, so they hold across servers. If Redis can't be reached, requests are let through rather than refused.
- Admin commands that reach a server not running the simulator are passed over Redis to the one that is; no answer in 3 s gives 503. The latest pause notice is kept in Redis, so a fan joining on any server sees it.
- Each server has its own Gemini budget, so with Redis on, Ask takes 2 calls a minute per server instead of 4 (`ASK_AI_PER_MINUTE`). Commentary and innings summaries run only on the simulator's server.

Load test: `npm run loadtest -- --url ws://localhost:4000,ws://localhost:4001 --clients 50 --seconds 60` spreads fans across the URLs. Halfway, 10 fans drop for 5 s and come back with `since`. It reports delivery time (receipt minus the ball's `created_at`), the spread between the first and last fan for each ball (needs no clock sync), and missed, repeated or out-of-order balls. It passes when every ball reached every fan once, in order, within 1 s (`--max-ms`), and reconnecting fans got every missed ball before live ones. Locally with two servers: p95 14 ms, max 19 ms.

## WebSocket

`ws://localhost:4000/ws?matchId=<id>&since=<seq>` (public, no token).

- Without flags, every message is one ball: the same JSON as `balls?since`, with `"type":"ball"` and an integer `seq`.
- With `since`, you first get every stored ball after it, then live balls. Without `since`, live balls only.
- Each seq is sent once, in order. If the server notices a missed ball, it fills the gap from the database before sending the next one.
- Reconnect with `since=<last seq you received>` to get exactly what you missed.
- Add `chat=1` to also get chat messages (`"type":"chat"`, no seq), and `commentary=1` to get commentary lines (`"type":"commentary"` with the `seq` of their ball). Add `simulator=1` for simulator notices (`"type":"simulator"`, with `paused`, `resumesAt` and `intervalMs`): one on connect, then one each time an admin changes something. Add `summary=1` for innings summaries (`"type":"summary"`, with `game`, `innings`, `summary` and `highlights`). Without these flags, a client gets balls only. Commentary and summaries are not replayed on connect: read missed ones from `GET /commentary` and `GET /summaries`.
- An unknown match is refused with HTTP 404, a bad query with 400.
- The server pings every 30 s (`WS_HEARTBEAT_MS`) and drops clients that do not answer. A client too slow to read (over 1 MB queued) is dropped and can reconnect with its last seq.

## Web app

- React 19, React Router, Vite. Routes: `/` matches, `/match/:id`, `/login`, `/signup`, `/admin`.
- In development Vite proxies `/api` and `/ws` to `http://localhost:4000` (override with `API_URL`), so the browser talks to one origin.
- The login token is kept in `localStorage` and sent as `Authorization: Bearer <token>`.
- Match screen (`/match/:id`): scoreboard, the current over, a ball-by-ball feed (newest first) and a scorecard tab. Screen readers hear one summary per over, not every ball.
- Layout: on phones the scoreboard, over strip and five tabs (Live, Scorecard, Leaderboard, Chat, Ask) stay pinned at the top. On short phones (720px tall or less) the score block is compact: the other team's row is hidden, and in a chase its score moves into the meta line. Under 400px the over strip uses smaller chips so a full over fits a 360px phone; a longer over (with extras) scrolls, keeping the newest ball in view.
- From 1024px the screen has two columns that scroll on their own: the score, Live feed and Scorecard on the left; Predict, then Chat, Ask and Leaderboard tabs on the right. Resizing between layouts keeps the chosen tabs, chat and Ask answers.
- Live data: the page opens the WebSocket first (live only), then loads the current game with `balls?game=<n>` and merges both by `seq`, so no ball is lost or counted twice. The score is rebuilt in the browser from the balls with the server's own scoring code (`server/src/scoring`, imported as `@scoring`; it must not import anything outside its folder, and a test checks that).
- Predict card on the Live tab (next over, lock in, locked, result with points; signed-out fans get "Log in to predict"). Results show the moment the over's last ball arrives, worked out with the same scoring code as the server. A Leaderboard tab reloads a moment after each over ends.
- Ball feed: each ball shows its commentary line under the outcome once it arrives. The current game's lines load from `GET /commentary` and again after a reconnect; if they fail to load, the feed still shows every ball.
- Innings summary: a card in the ball feed where the innings ended ("Innings break", under the break note, or at the top until the next ball) and at the top after the last ball ("Result"). The Scorecard tab shows each finished innings' summary under its tables. Screen readers hear it once, in place of that over's summary. Summaries load from `GET /summaries` and again after a reconnect; if they fail to load, the page works without them.
- Ask tab: question box, suggested questions (tap to ask), and the last 5 answers, newest first, each with what it came from ("From this game's scorecard, after 3.4 overs."). Refusals have their own style; a skeleton shows while waiting; answers are announced politely to screen readers. On phones under 400px the tabs use tighter padding so all five fit.
- Chat tab: messages with the composer pinned at the bottom; a refused message keeps its text (countdown for 429, rules note for 422). After a reconnect, missed messages are read with `?after=<last id>`.
- Admin page (`/admin`, linked in the header for admins): what the demo match is doing, Pause/Resume, speed (fast 0.5 s, normal 2 s, slow 3 s) and Restart game, which asks for confirmation on the page. Refreshes every 3 s. Fans get "Admins only"; the server checks the role on every request anyway.
- Pause banner: while an admin has paused the match, fans see "Paused by the match admin. Play resumes by 10:05." and the page does not treat the quiet socket as dropped.
- Reconnect: on a drop the page keeps the last score, shows "Reconnecting", and reconnects with `since=<last seq>`. Waits grow from 1 s to 10 s with random jitter; it reconnects at once when the browser comes back online, and after 15 s without a ball during a live game.
- Works offline (PWA, production build only): the app can be installed, and a service worker keeps the app's own files so it opens without a network. The app saves the last game shown for each match, and the match list, in `localStorage` as data arrives. Offline, the match screen rebuilds the score and scorecard from the saved balls, says "Saved" instead of "Live", and shows "You're offline. Showing the scorecard saved after 3.4 overs."; the match list says it may be out of date. When the server is back the socket reconnects and the match loads again. API calls and the socket are never served from the cache. Icons are a placeholder "K" until there is a logo.
- Voice Ask: where the browser has speech recognition (Chrome, Edge, Safari), a Speak button next to the Ask box. What the fan says fills the box and is asked; that answer is read aloud. Typed and tapped questions are not read aloud. Same answers, checks and refusals as typed questions. The browser does the recognition (Chrome sends the audio to Google for it); the app never records or sends audio.
- Wicket alerts (production build only, it needs the service worker): a "Wicket alerts" row under Predict, on the Live tab on phones and in the side column on desktop. "Turn on" asks the browser for notification permission only then, subscribes and tells the server; "Turn off" stops alerts for that match. Signed-out fans get "Log in to turn on"; if notifications are blocked the row says how to allow them. Hidden where the browser has no Web Push. Log out turns off that browser's alerts for every match. Tapping an alert opens the match, or focuses it if it is open. On iPhone and iPad, Web Push works only once the app is added to the Home Screen (iOS 16.4 or later). Browsers allow push only on HTTPS sites (and localhost).
- Tests: Vitest + Testing Library in jsdom, with `fetch` and `WebSocket` mocked (`npm test -w web`). Tests run on a 390 x 844 phone by default; `setScreen` in `web/test/screen.ts` changes the size. [axe-core](https://github.com/dequelabs/axe-core) checks every page and match tab, on a phone and on desktop, for WCAG 2.2 AA and best-practice issues. Colour contrast needs a real browser and is not checked in jsdom.
