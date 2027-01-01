import { homedir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './src/app.js';
import { Scheduler } from './src/scheduler.js';
import { sources } from './src/sources/index.js';
import { openStore } from './src/store.js';

const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';
const dataDir = process.env.DATA_DIR ?? join(homedir(), '.planet-now');

const store = openStore(join(dataDir, 'planet-now.db'));
const scheduler = new Scheduler(sources, store);
const server = createApp(scheduler, store);

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Set PORT to another one.` : err);
  process.exit(1);
});
server.listen(port, host, () => {
  scheduler.start();
  console.log(`Planet Now is running at http://${host === '127.0.0.1' ? 'localhost' : host}:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    scheduler.stop();
    store.close();
    process.exit(0);
  });
}
