// src/server.js
//
// Process entrypoint: build the seeded store and start the plain-Node HTTP
// server. No business logic here either — see src/app.js for routing and
// src/requests.js / src/notify.js for behavior.

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createStore } from './store.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.join(__dirname, '..', 'fixtures', 'solution-architect', 'seed.json');
const PORT = process.env.PORT ?? 3000;

function loadSeed() {
  const raw = readFileSync(SEED_PATH, 'utf8');
  return JSON.parse(raw);
}

function main() {
  const seed = loadSeed();
  // Loaded once at startup so config.js's own rule (never log/print apiKey)
  // is the only place that ever touches the secret value.
  const config = loadConfig(seed);
  const store = createStore(seed);
  const app = createApp(store);
  const server = createServer(app);
  server.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`Listening on http://localhost:${PORT} (notification_mode=${config.notificationMode})`);
  });
  return server;
}

// Only start listening when run directly (not when imported by tests).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}

export { main };
