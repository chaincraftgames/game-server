// ---------------------------------------------------------------------------
// Game Server — entry point configured from environment variables.
//
// Specs come from a directory (SPECS_DIR). Local games from GAMES_DIR are for development.
// To get specs from anywhere else, use createGameServer as a library.
// ---------------------------------------------------------------------------

import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import { bearerAuth } from '#chaincraft/auth.js';
import { FileSpecSource } from '#chaincraft/file-spec-source.js';
import { createGameServer } from '#chaincraft/game-server.js';
import { SpecModuleLoader } from '#chaincraft/spec-module-loader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = parseInt(process.env.PORT ?? '3001', 10);
const GAMES_DIR = process.env.GAMES_DIR ?? join(__dirname, '../games');
const CORS_ORIGINS = (process.env.CORS_ORIGINS ?? 'http://localhost:3021')
  .split(',')
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

const { SPECS_DIR, API_SECRET } = process.env;
if (SPECS_DIR && !API_SECRET) throw new Error('SPECS_DIR needs API_SECRET (16+ characters)');
if (API_SECRET && !SPECS_DIR) throw new Error('API_SECRET is set but SPECS_DIR is not, so POST /sessions would be off');
const files = SPECS_DIR ? { specSource: new FileSpecSource(SPECS_DIR), auth: bearerAuth(API_SECRET!) } : {};

/**
 * The unauthenticated local games routes, for development only. Off when a spec source
 * is configured or in production, unless LOCAL_GAMES=true says otherwise.
 */
const LOCAL_GAMES =
  (process.env.LOCAL_GAMES ??
    (SPECS_DIR || process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true';

const server = createGameServer({
  ...files,
  localGames: LOCAL_GAMES ? new SpecModuleLoader(GAMES_DIR) : undefined,
  corsOrigins: CORS_ORIGINS,
});

server.listen(PORT, (info) => {
  console.log(`🎮 Game server listening on http://localhost:${info.port}`);
  if (SPECS_DIR) console.log(`   Specs directory: ${SPECS_DIR}`);
  if (LOCAL_GAMES) console.log(`   Local games directory: ${GAMES_DIR}`);
});
