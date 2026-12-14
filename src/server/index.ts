import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { createDatabase } from './db/database.js';
import { bootstrapAdminFromEnv, seedPilotData } from './db/seed.js';
import { createMarketplaceApp } from './app.js';

async function bootstrap() {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  const isProd = process.env.NODE_ENV === 'production';

  const db = createDatabase();
  if (process.env.SKIP_SEED !== 'true') {
    seedPilotData(db);
  }
  bootstrapAdminFromEnv(db);

  const { app, hub } = createMarketplaceApp({ db });
  const server = http.createServer(app);
  hub.attach(server);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: {
          server,
          path: '/__vite_hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const clientDist = path.resolve(process.cwd(), 'dist/client');
    if (fs.existsSync(clientDist)) {
      app.use(express.static(clientDist));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(clientDist, 'index.html'));
      });
    }
  }

  server.listen(port, host, () => {
    console.log(
      `[UlaşımAğı] Dijital Ulaşım Pazaryeri çalışıyor -> http://${host}:${port} (Mod: ${
        isProd ? 'PRODUCTION' : 'PILOT_TEST_DEV'
      })`
    );
  });

  const shutdown = () => {
    hub.close();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[UlaşımAğı] Başlatma hatası:', err);
  process.exit(1);
});
