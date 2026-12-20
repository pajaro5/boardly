import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from './src/server/app.js';

export { createApp };

/**
 * True when this file is the process entry point (`node server.js`), false when
 * it is imported (tests, scripts, `import { createApp } from './server.js'`).
 */
function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    const entry = fs.realpathSync(path.resolve(process.argv[1]));
    const self = fs.realpathSync(fileURLToPath(import.meta.url));
    return process.platform === 'win32'
      ? entry.toLowerCase() === self.toLowerCase()
      : entry === self;
  } catch {
    return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
  }
}

function parsePort(value) {
  if (value === undefined || value === null || String(value).trim() === '') return 3000;
  const port = Number(String(value).trim());
  if (!Number.isInteger(port) || port < 0 || port > 65535) return 3000;
  return port;
}

function start() {
  const port = parsePort(process.env.PORT);
  const host = (process.env.HOST || '').trim() || '127.0.0.1';
  const app = createApp();

  const server = app.listen(port, host, () => {
    const address = server.address();
    const actualPort = address && typeof address === 'object' ? address.port : port;
    console.log(`Boardly running at http://${host}:${actualPort}`);
    console.log(`Database: ${app.locals.dbPath}`);
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Set PORT to a free port and try again.`);
    } else {
      console.error('Boardly failed to start:', error.message);
    }
    process.exitCode = 1;
    try {
      app.locals.db.close();
    } catch {
      /* ignore */
    }
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(() => {
      try {
        app.locals.db.close();
      } catch {
        /* ignore */
      }
      process.exit(0);
    });
    // Do not hang forever on open keep-alive connections.
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (isEntryPoint()) {
  start();
}
