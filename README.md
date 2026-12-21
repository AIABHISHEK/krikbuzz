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
```
