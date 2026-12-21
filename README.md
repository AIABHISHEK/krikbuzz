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
npm run dev        # API on http://localhost:4000 (watch mode)
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the server with hot reload |
| `npm test` | Run all tests |
| `npm run build` | Compile TypeScript to `server/dist` |
| `npm run start -w server` | Run the compiled server |

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{ "status": "ok" }` |
