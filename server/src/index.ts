import http from 'node:http';
import { createDb } from './db.js';
import { createWsManager } from './ws.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3001;

const db = createDb();
const server = http.createServer();
const wsManager = createWsManager(server);
const app = createApp(db, wsManager);

server.on('request', app);

server.listen(PORT, () => {
  console.log(`ROTA backend listening on http://localhost:${PORT}`);
  console.log(`ROTA WebSocket server ready at ws://localhost:${PORT}/ws`);
});

function shutdown(): void {
  wsManager.closeAll();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
