import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createDatabase, type SQLiteDB } from '../../src/server/db/database.js';
import { createMarketplaceApp } from '../../src/server/app.js';
import type { RealtimeHub } from '../../src/server/realtime/wsHub.js';
import type { RealtimeEventPayload } from '../../src/shared/contracts.js';
import { globalRateLimiter } from '../../src/server/middleware/authMiddleware.js';

export interface RunningTestServer {
  db: SQLiteDB;
  hub: RealtimeHub;
  server: http.Server;
  baseUrl: string;
  wsBaseUrl: string;
  tempDir: string;
  cleanup: () => Promise<void>;
}

export async function startTestServer(): Promise<RunningTestServer> {
  globalRateLimiter.reset();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ulasim-agi-test-'));
  const dbPath = path.join(tempDir, 'test.sqlite');
  const uploadDir = path.join(tempDir, 'uploads');

  const db = createDatabase(dbPath);
  const { app, hub } = createMarketplaceApp({ db, uploadDir });
  const server = http.createServer(app);
  hub.attach(server);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral test server port');
  }

  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  return {
    db,
    hub,
    server,
    baseUrl,
    wsBaseUrl,
    tempDir,
    cleanup: async () => {
      hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

export function connectTestWs(
  wsBaseUrl: string,
  sessionToken: string
): Promise<{
  ws: WebSocket;
  events: RealtimeEventPayload[];
  waitForEvent: (type: RealtimeEventPayload['type'], timeoutMs?: number) => Promise<RealtimeEventPayload>;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const events: RealtimeEventPayload[] = [];
    const listeners = new Set<(ev: RealtimeEventPayload) => void>();
    const ws = new WebSocket(`${wsBaseUrl}/api/ws?token=${encodeURIComponent(sessionToken)}`);

    ws.on('message', (raw) => {
      const parsed = JSON.parse(String(raw)) as RealtimeEventPayload;
      events.push(parsed);
      for (const fn of listeners) fn(parsed);
      if (parsed.type === 'connected') {
        resolve({
          ws,
          events,
          waitForEvent: (type, timeoutMs = 5000) => {
            const existing = events.find((e) => e.type === type);
            if (existing) return Promise.resolve(existing);
            return new Promise((resEv, rejEv) => {
              const timer = setTimeout(() => {
                listeners.delete(handler);
                rejEv(new Error(`Timed out waiting for WebSocket event: ${type}`));
              }, timeoutMs);
              const handler = (ev: RealtimeEventPayload) => {
                if (ev.type === type) {
                  clearTimeout(timer);
                  listeners.delete(handler);
                  resEv(ev);
                }
              };
              listeners.add(handler);
            });
          },
          close: () => ws.close(),
        });
      }
    });

    ws.on('error', (err) => reject(err));
  });
}

export const SAMPLE_VALID_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n',
  'utf-8'
);
