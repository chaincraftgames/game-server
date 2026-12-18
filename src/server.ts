// ---------------------------------------------------------------------------
// Game Server — entry point.
//
// Hono on Node with @hono/node-ws for WebSocket support.
// Uses SpecModuleLoader (dev/playtest) to load games from a local directory.
// ---------------------------------------------------------------------------

import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import { SpecModuleLoader } from '#chaincraft/spec-module-loader.js';
import { checkEventsUrl, createPlatformReporter } from '#chaincraft/platform-events.js';
import { SessionManager } from '#chaincraft/session-manager.js';
import { RemoteSpecLoader } from '#chaincraft/remote-spec-loader.js';
import { createSessionRoutes } from './routes/sessions.js';
import { registerWsRoute } from './routes/ws.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS ?? 'http://localhost:3021')
  .split(',')
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const PORT = parseInt(process.env.PORT ?? '3001', 10);
const GAMES_DIR = process.env.GAMES_DIR ?? join(__dirname, '../games');
const { PLATFORM_EVENTS_URL, PLATFORM_EVENTS_SECRET } = process.env;
if (PLATFORM_EVENTS_URL && !PLATFORM_EVENTS_SECRET)
  throw new Error('PLATFORM_EVENTS_URL needs PLATFORM_EVENTS_SECRET');
if (PLATFORM_EVENTS_URL) checkEventsUrl(PLATFORM_EVENTS_URL);

/** Where `POST /sessions` fetches specs; the same secret as events authenticates it. */
const { PLATFORM_URL, PLATFORM_API_SECRET } = process.env;
if (PLATFORM_URL) {
  checkEventsUrl(PLATFORM_URL, 'PLATFORM_URL');
  if (!PLATFORM_EVENTS_SECRET) throw new Error('PLATFORM_URL needs PLATFORM_EVENTS_SECRET');
  if (!PLATFORM_API_SECRET || PLATFORM_API_SECRET.length < 16)
    throw new Error('PLATFORM_URL needs PLATFORM_API_SECRET (16+ characters)');
}
if (PLATFORM_API_SECRET && !PLATFORM_URL)
  throw new Error('PLATFORM_API_SECRET is set but PLATFORM_URL is not, so POST /sessions would be off');
/**
 * The unauthenticated local games directory routes, for development only. Off when a platform
 * is configured or in production, unless LOCAL_GAMES=true says otherwise.
 */
const LOCAL_GAMES =
  (process.env.LOCAL_GAMES ?? (PLATFORM_URL || process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true';

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

const app = new Hono();
const loader = new SpecModuleLoader(GAMES_DIR);
const sessions = new SessionManager(
  PLATFORM_EVENTS_URL && PLATFORM_EVENTS_SECRET
    ? createPlatformReporter(PLATFORM_EVENTS_URL, PLATFORM_EVENTS_SECRET)
    : undefined,
);

// Configure CORS
app.use('*', cors({ origin: ALLOWED_ORIGINS }));

// Health check
app.get('/health', async (c) => c.json({ status: 'ok', games: LOCAL_GAMES ? await loader.listGames() : [] }));

// REST routes
app.route(
  '/sessions',
  createSessionRoutes(loader, sessions, {
    localGames: LOCAL_GAMES,
    ...(PLATFORM_URL && PLATFORM_EVENTS_SECRET && PLATFORM_API_SECRET
      ? {
          platform: {
            loader: new RemoteSpecLoader({ platformUrl: PLATFORM_URL, secret: PLATFORM_EVENTS_SECRET }),
            apiSecret: PLATFORM_API_SECRET,
          },
        }
      : {}),
  }),
);

// WebSocket route
const { injectWebSocket } = registerWsRoute(app, sessions);

// Start server
const server = serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`🎮 Game server listening on http://localhost:${info.port}`);
  console.log(`   Games directory: ${GAMES_DIR}`);
  console.log(`   Available games: ${loader.listGames().join(', ') || '(none)'}`);
});

// Attach WebSocket handler to the Node HTTP server
injectWebSocket(server);
