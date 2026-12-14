import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import type { SQLiteDB } from './db/database.js';
import { RealtimeHub } from './realtime/wsHub.js';
import { attachRequestMeta, errorHandler } from './middleware/authMiddleware.js';
import { createAuthRouter } from './routes/auth.js';
import { createDriverRouter } from './routes/driver.js';
import { createTripsRouter } from './routes/trips.js';
import { createAdminRouter } from './routes/admin.js';
import { paymentProvider } from './services/paymentProvider.js';
import type { SmsSender } from './services/smsProvider.js';
import { ISTANBUL_REGIONS, VEHICLE_CATEGORIES, VEHICLE_REQUIREMENT_OPTIONS } from '../shared/contracts.js';

export interface CreateAppOptions {
  db: SQLiteDB;
  uploadDir?: string;
  smsSender?: SmsSender;
}

export function createMarketplaceApp(options: CreateAppOptions): {
  app: Express;
  hub: RealtimeHub;
} {
  const { db, uploadDir, smsSender } = options;
  const app = express();
  const hub = new RealtimeHub(db);

  app.disable('x-powered-by');
  app.set('etag', false);

  // Security & dynamic API cache-control headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  app.use(attachRequestMeta);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'ulasim-agi-pazaryeri',
      environmentMode: process.env.ALLOW_LIVE_COMMERCIAL === 'true' ? 'LIVE' : 'PILOT_TEST',
      paymentGateway: paymentProvider.getStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/meta/catalog', (_req, res) => {
    res.json({
      ok: true,
      regions: ISTANBUL_REGIONS,
      vehicleCategories: VEHICLE_CATEGORIES,
      vehicleRequirements: VEHICLE_REQUIREMENT_OPTIONS,
    });
  });

  app.use('/api/auth', createAuthRouter(db, smsSender));
  app.use('/api/driver', createDriverRouter(db, hub, uploadDir));
  app.use('/api/trips', createTripsRouter(db, hub));
  app.use('/api/admin', createAdminRouter(db, hub));

  // Catch-all for unknown /api routes
  app.use('/api/*', (_req, res) => {
    res.status(404).json({
      ok: false,
      error: {
        code: 'API_ROUTE_NOT_FOUND',
        message: 'İstenen API uç noktası bulunamadı.',
      },
    });
  });

  app.use(errorHandler);

  return { app, hub };
}
