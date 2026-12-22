# Krikbuzz Live

A real-time cricket match centre: live scoreboard, ball-by-ball feed, over predictions with a leaderboard, fan chat with AI moderation, AI commentary and "Ask the match".


## Structure

```
server/   API, WebSocket hub, ball simulator (Node + TypeScript)
web/      Mobile-first web client (React + Vite), added in build 9
```

## Local development

Requirements: Node 24+, Docker.

```bash
cp .env.example .env
npm install
npm run db:up      # Postgres + Redis in Docker
npm run migrate    # Create database tables
npm run seed       # Create the admin user from ADMIN_EMAIL / ADMIN_PASSWORD
npm run dev        # API on http://localhost:4000 (watch mode)
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the server with hot reload |
| `npm test` | Run all tests (needs Docker Postgres; uses a separate `<db>_test` database) |
| `npm run build` | Compile TypeScript to `server/dist` |
| `npm run start -w server` | Run the compiled server |
| `npm run migrate` | Apply pending DB migrations |
| `npm run seed` | Create or update the admin account |
| `npm run migrate:down -w server` | Roll back the last migration |
| `npm run migrate:create -w server <name>` | Generate a new SQL migration |

## Data model

`users`, `matches`, `balls`, `predictions`, `chat_messages`, `commentary` (Postgres, migrations in `server/migrations/`).

- `balls` key is `(match_id, seq)`: the replay key for reconnecting clients.
- `predictions` are unique per `(user, match, game, innings, over)`: one prediction per fan per over.
- The demo match loops forever; each loop is a new `game_no`, while `seq` keeps increasing.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{ "status": "ok" }` |
| POST | `/api/auth/signup` | `{email,password,name}` returns `{token,user}`. Always role `fan` |
| POST | `/api/auth/login` | `{email,password}` returns `{token,user}` |
| GET | `/api/auth/me` | Bearer token, returns `{user}` |

Auth: `Authorization: Bearer <token>`. Roles `fan` and `admin` are checked on the server against the database on every request.
