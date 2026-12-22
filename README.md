# @chaincraft/game-server

Hosts ChainCraft game sessions over REST and WebSocket. Built with [Hono](https://hono.dev/) on Node.js.

## Prerequisites

- Node.js 20+
- Sibling repos must be installed and built first: `chaincraft-runtime`, and `game-builder` (provides `packages/gamedef` and `packages/compiler`)

## Setup

```bash
npm install
```

This links the local workspace packages via the `file:` references in `package.json`.

## Build

```bash
npm run build
```

Output goes to `dist/`. For iterative development, use the dev server instead (see below).

## Adding Games

In development, games are YAML spec files in the `games/` directory. The filename (without extension) becomes the game ID used in the local-games API calls.

```
games/
  high-card.yaml
  liars-dice.yaml
  my-new-game.yaml   ← add yours here
```

The server scans this directory at startup and lists every `.yaml` file as an available game. In dev mode the spec is loaded fresh on each session creation, so you can edit a spec without restarting.

The YAML format follows the `@chaincraft/gamedef` modular spec schema. See the `gamedef` package for the full spec reference.

## Running

### Development (watch mode)

```bash
npm run dev
```

Starts the server with `tsx watch` — TypeScript is executed directly and the process restarts on source changes.

### Production

```bash
npm run build
npm start
```

### As a library

`createGameServer` takes the adapters a host supplies; the env-based `npm start` is one such host.

```ts
import { bearerAuth, createGameServer, FileSpecSource } from "@chaincraft/game-server";

createGameServer({
  specSource: new FileSpecSource("./specs"), // or your own SpecSource
  auth: bearerAuth(process.env.API_SECRET!), // or any (request) => boolean
  eventSink: (event) => console.log(event),  // optional: session-started / session-complete
}).listen(3001);
```

A `SpecSource` returns a version's spec as stored (one UTF-8 YAML document), or `null` when it has none. The server checks the bytes against `specHash`, then validates, compiles and caches the module by hash, so a source needn't be trusted.

### Configuration

| Environment variable | Default           | Description                         |
|----------------------|-------------------|-------------------------------------|
| `PORT`               | `3001`            | HTTP/WS listen port                 |
| `GAMES_DIR`          | `<project>/games` | Directory scanned for `.yaml` specs |
| `PLATFORM_EVENTS_URL` | none             | Where to report that games started and ended (see below). Must be https, except http to localhost or 127.0.0.1. Unset: nothing is reported |
| `PLATFORM_EVENTS_SECRET` | none          | Secret sent on every call to the platform: event reports and spec fetches. Required with `PLATFORM_EVENTS_URL` or `PLATFORM_URL` |
| `PLATFORM_URL`       | none              | Platform base URL. Turns on `POST /sessions`, which fetches specs from `{PLATFORM_URL}/api/internal/specs/:specHash`. Must be https, except http to localhost or 127.0.0.1 |
| `PLATFORM_API_SECRET` | none             | Secret the platform must send to `POST /sessions`, 16+ characters. Required with `PLATFORM_URL` |
| `SPECS_DIR`          | none              | Self-hosting: serve `POST /sessions` from `<SPECS_DIR>/<versionId>.yaml`. Not with `PLATFORM_URL` |
| `API_SECRET`         | none              | Secret callers must send to `POST /sessions`, 16+ characters. Required with `SPECS_DIR` |
| `LOCAL_GAMES`        | `true`; `false` when `PLATFORM_URL` or `SPECS_DIR` is set or `NODE_ENV=production` | Serve `GET /sessions/games` and `POST /sessions/:gameId/session` from `GAMES_DIR`, unauthenticated. Development only |

### Reporting results

With `PLATFORM_EVENTS_URL` set, the server `POST`s a `SessionEvent` (from `@chaincraft/protocol/platform`) there when a game starts and when it ends, with `Authorization: Bearer <PLATFORM_EVENTS_SECRET>`:

```json
{ "type": "session-started", "sessionId": "6f1c2b9e-3d4a-4c7e-9b1f-2a8d5e0c7b34" }
{ "type": "session-complete", "sessionId": "6f1c2b9e-3d4a-4c7e-9b1f-2a8d5e0c7b34", "outcome": { "reason": "win-conditions", "winnerIds": ["alice"] } }
```

Failed reports are retried for about three minutes, except when the platform refuses them (a 4xx answer). Waiting retries are lost if the server restarts.

## API

### Health

```
GET /health
→ { status: "ok", games: string[] }
```

### Create a session for a stored game version (platform)

```
POST /sessions
Authorization: Bearer <PLATFORM_API_SECRET>
Body: { game: { versionId: string, specHash: string }, mode: "play" | "playtest", seed?: number }
→ { sessionId: string, joinCode: string, engine: { gamedef, compiler, runtime } }
```

The server fetches the spec by hash from the platform, checks that its sha256 matches, and compiles it on first use; compiled modules are cached by hash. `seed` is accepted only for playtests; every other session gets a secret random seed, which is never reported. To be able to replay a playtest, pick its seed and keep it. `engine` is the versions this session is compiled and runs with. Errors: `unauthorized`, `invalid-request`, `game-not-found` (the platform has no such spec), `internal-error` (it couldn't be fetched or doesn't compile).

### List available games (local games only)

```
GET /sessions/games
→ { games: string[] }
```

### Session lifecycle

#### 1. Create a session (local games only)

```
POST /sessions/:gameId/session
Body: { seed?: number }
→ { sessionId: string, joinCode: string }
```

`seed` (unsigned 32-bit integer) replays a run with the same randomness; without it the seed is random and not reported.

#### 2. Join a session

```
POST /sessions/:sessionId/join
Body: { playerId: string, joinCode: string }
→ { token: string }
```

Save the returned `token` — it authenticates the player's WebSocket connection.

#### 3. Connect via WebSocket

```
ws://localhost:3001/sessions/:sessionId/ws?playerId=<id>&playerToken=<token>
```

Once connected, signal readiness:

```json
{ "type": "player-status-update", "data": { "id": "<playerId>", "status": "ready" } }
```

When all players are ready, the game starts and the server pushes prompts over the socket.

#### Inspect state (optional)

```
GET /sessions/:sessionId/state    → { state }
GET /sessions/:sessionId/prompts  → { prompts }
```

## Smoke Test

A script exercises the full session lifecycle (create → join → WebSocket → ready → game start):

```bash
# Prerequisites: server running on :3001, wscat installed (npm i -g wscat), jq installed
./scripts/test-session-flow.sh [gameId]
# gameId defaults to high-card
```
