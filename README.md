# @chaincraftgames/game-server

Hosts ChainCraft game sessions over REST and WebSocket. Built with [Hono](https://hono.dev/) on Node.js.

## Prerequisites

- Node.js 20+
- The sibling repo `chaincraft-runtime` must be installed and built first, including its compiler: `npm install && npm run build && npm run build -w @chaincraftgames/compiler`

## Setup

```bash
npm install
```

This links the runtime and compiler via the `file:` references in `package.json`, and installs `@chaincraftgames/gamedef` from npm.

To try unpublished gamedef changes, build them in a [gamedef](https://github.com/chaincraftgames/gamedef) checkout and run `npm link`, then run `npm link @chaincraftgames/gamedef` here and in `chaincraft-runtime` (the compiler uses its own copy). `npm install` restores the published version.

## Build

```bash
npm run build
```

Output goes to `dist/`. For iterative development, use the dev server instead (see below).

## Adding Games

In development, games are YAML spec files in one directory. The filename (without extension) becomes the game ID used in the local-games API calls.

By default that directory is `games/`, a link to the example specs in the installed `@chaincraftgames/gamedef` package. To run your own games, put them in another folder and set `GAMES_DIR` to its path:

```bash
GAMES_DIR=/path/to/my-games npm run dev
```

The server scans this directory at startup and lists every `.yaml` file as an available game. In dev mode the spec is loaded fresh on each session creation, so you can edit a spec without restarting.

The YAML format follows the `@chaincraftgames/gamedef` modular spec schema. See the `gamedef` package for the full spec reference.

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
import { bearerAuth, createGameServer, FileSpecSource } from "@chaincraftgames/game-server";

createGameServer({
  specSource: new FileSpecSource("./specs"), // or your own SpecSource
  auth: bearerAuth(process.env.API_SECRET!), // or any (request) => boolean
  eventSink: (event) => console.log(event),  // optional: session-started / session-complete / session-aborted
}).listen(3001);
```

A `SpecSource` returns a version's spec as stored (one UTF-8 YAML document), or `null` when it has none. The server checks the bytes against `specHash`, then validates, compiles and caches the module by hash, so a source needn't be trusted.

### Configuration

| Environment variable | Default           | Description                         |
|----------------------|-------------------|-------------------------------------|
| `PORT`               | `3001`            | HTTP/WS listen port                 |
| `GAMES_DIR`          | `<project>/games` | Directory scanned for `.yaml` specs |
| `SPECS_DIR`          | none              | Self-hosting: serve `POST /sessions` from `<SPECS_DIR>/<versionId>.yaml`. |
| `API_SECRET`         | none              | Secret callers must send to `POST /sessions`, 16+ characters. Required with `SPECS_DIR` |
| `LOCAL_GAMES`        | `true`; `false` when `SPECS_DIR` is set or `NODE_ENV=production` | Serve `GET /sessions/games` and `POST /sessions/:gameId/session` from `GAMES_DIR`, unauthenticated. Development only |

### Session events

With an `eventSink`, the host is told when a game starts, ends, or is stopped by a server error (no result), as a `SessionEvent` (from `@chaincraftgames/protocol/host`):

```json
{ "type": "session-started", "sessionId": "6f1c2b9e-3d4a-4c7e-9b1f-2a8d5e0c7b34" }
{ "type": "session-complete", "sessionId": "6f1c2b9e-3d4a-4c7e-9b1f-2a8d5e0c7b34", "outcome": { "reason": "win-conditions", "winnerIds": ["alice"] } }
{ "type": "session-aborted", "sessionId": "6f1c2b9e-3d4a-4c7e-9b1f-2a8d5e0c7b34", "reason": "internal-error" }
```

## API

### Health

```
GET /health
→ { status: "ok", games: string[] }
```

### Create a session for a stored game version (needs a spec source)

```
POST /sessions
Authorization: Bearer <API_SECRET>
Body: { game: { versionId: string, specHash: string }, mode: "play" | "playtest", seed?: number }
→ { sessionId: string, joinCode: string, engine: { gamedef, compiler, runtime } }
```

The server gets the spec from its spec source, checks that its sha256 matches, and compiles it on first use; compiled modules are cached by hash. `seed` is accepted only for playtests; every other session gets a secret random seed, which is never reported. To be able to replay a playtest, pick its seed and keep it. `engine` is the versions this session is compiled and runs with. Errors: `unauthorized`, `invalid-request`, `game-not-found` (the source has no such spec), `internal-error` (it couldn't be read or doesn't compile).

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
