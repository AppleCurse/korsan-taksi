import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { SQLiteDB } from '../db/database.js';
import type { RealtimeEventPayload, UserRole } from '../../shared/contracts.js';
import { sha256 } from '../services/security.js';
import { evaluateDriverCompliance, toPublicPoolTripDTO } from '../services/privacyGuard.js';
import { runImmediateTransaction } from '../db/database.js';

interface ConnectedClient {
  ws: WebSocket;
  userId: string;
  role: UserRole;
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      out[k] = v;
    }
  }
  return out;
}

export class RealtimeHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ConnectedClient>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(private readonly db: SQLiteDB) {}

  public attach(server: HttpServer): void {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req: IncomingMessage, socket, head) => {
      const urlObj = new URL(req.url ?? '/', 'http://localhost');
      if (urlObj.pathname !== '/api/ws') {
        // Leave other upgrade paths (e.g., /__vite_hmr in dev mode) untouched
        return;
      }

      const authUser = this.authenticateUpgrade(req, urlObj);
      if (!authUser) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        const client: ConnectedClient = {
          ws,
          userId: authUser.userId,
          role: authUser.role,
        };
        this.clients.add(client);

        this.sendRaw(ws, {
          type: 'connected',
          timestamp: new Date().toISOString(),
          data: { userId: authUser.userId, role: authUser.role },
        });

        ws.on('close', () => {
          this.clients.delete(client);
        });
        ws.on('error', () => {
          this.clients.delete(client);
        });
      });
    });

    this.sweepTimer = setInterval(() => {
      try {
        this.sweepExpiredTrips();
      } catch {
        // ignore background sweep error
      }
    }, 10_000);
    this.sweepTimer.unref();
  }

  public close(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const c of this.clients) {
      try {
        c.ws.close();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
  }

  private authenticateUpgrade(
    req: IncomingMessage,
    urlObj: URL
  ): { userId: string; role: UserRole } | null {
    const queryToken = urlObj.searchParams.get('token');
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = queryToken || cookies['ua_session'];
    if (!rawToken) return null;

    const tokenHash = sha256(rawToken);
    const row = this.db
      .prepare(
        `SELECT s.user_id, s.expires_at, s.revoked_at, u.role, u.status
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as Record<string, unknown> | undefined;

    if (!row) return null;
    if (row.revoked_at) return null;
    if (Date.parse(String(row.expires_at)) <= Date.now()) return null;
    if (row.status === 'SUSPENDED') return null;

    return {
      userId: String(row.user_id),
      role: String(row.role) as UserRole,
    };
  }

  private sendRaw<T>(ws: WebSocket, payload: RealtimeEventPayload<T>): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  public sendToUser<T>(userId: string, type: RealtimeEventPayload<T>['type'], data: T): void {
    const payload: RealtimeEventPayload<T> = {
      type,
      timestamp: new Date().toISOString(),
      data,
    };
    for (const client of this.clients) {
      if (client.userId === userId) {
        this.sendRaw(client.ws, payload);
      }
    }
  }

  public sendToRole<T>(role: UserRole, type: RealtimeEventPayload<T>['type'], data: T): void {
    const payload: RealtimeEventPayload<T> = {
      type,
      timestamp: new Date().toISOString(),
      data,
    };
    for (const client of this.clients) {
      if (client.role === role) {
        this.sendRaw(client.ws, payload);
      }
    }
  }

  /**
   * Broadcasts a Live Job Pool event STRICTLY with anonymized `PublicPoolTripDTO`
   * and ONLY to compliant/approved `DRIVER` clients and `ADMIN` operators.
   */
  public broadcastPoolTrip(
    eventType: 'pool:trip_created' | 'pool:trip_updated',
    tripId: string
  ): void {
    const row = this.db
      .prepare('SELECT * FROM trip_requests WHERE id = ?')
      .get(tripId) as Record<string, unknown> | undefined;
    if (!row) return;

    const countRow = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM trip_applications WHERE trip_request_id = ? AND status = 'PENDING'"
      )
      .get(tripId) as Record<string, unknown>;
    const appCount = Number(countRow?.cnt ?? 0);

    const publicDto = toPublicPoolTripDTO(row, appCount, null);
    const payload: RealtimeEventPayload<typeof publicDto> = {
      type: eventType,
      timestamp: new Date().toISOString(),
      data: publicDto,
    };

    for (const client of this.clients) {
      if (client.role === 'ADMIN') {
        this.sendRaw(client.ws, payload);
      } else if (client.role === 'DRIVER') {
        const compliance = evaluateDriverCompliance(this.db, client.userId);
        if (compliance.eligible) {
          this.sendRaw(client.ws, payload);
        }
      }
    }
  }

  public broadcastPoolRemoval(
    eventType: 'pool:trip_removed' | 'pool:trip_expired',
    tripId: string
  ): void {
    const payload: RealtimeEventPayload<{ tripId: string }> = {
      type: eventType,
      timestamp: new Date().toISOString(),
      data: { tripId },
    };
    for (const client of this.clients) {
      if (client.role === 'ADMIN' || client.role === 'DRIVER') {
        this.sendRaw(client.ws, payload);
      }
    }
  }

  /**
   * Atomically transitions expired OPEN trip requests to EXPIRED and notifies listeners.
   */
  public sweepExpiredTrips(): string[] {
    const nowIso = new Date().toISOString();
    const expiredIds = runImmediateTransaction(this.db, () => {
      const rows = this.db
        .prepare("SELECT id, passenger_id FROM trip_requests WHERE status = 'OPEN' AND expires_at <= ?")
        .all(nowIso) as Array<Record<string, unknown>>;

      const ids: Array<{ id: string; passengerId: string }> = [];
      for (const r of rows) {
        const id = String(r.id);
        const res = this.db
          .prepare(
            "UPDATE trip_requests SET status = 'EXPIRED', version = version + 1, updated_at = ? WHERE id = ? AND status = 'OPEN'"
          )
          .run(nowIso, id);
        if (res.changes > 0) {
          this.db
            .prepare(
              "UPDATE trip_applications SET status = 'NOT_SELECTED', updated_at = ? WHERE trip_request_id = ? AND status = 'PENDING'"
            )
            .run(nowIso, id);
          ids.push({ id, passengerId: String(r.passenger_id) });
        }
      }
      return ids;
    });

    for (const item of expiredIds) {
      this.broadcastPoolRemoval('pool:trip_expired', item.id);
      this.sendToUser(item.passengerId, 'pool:trip_expired', { tripId: item.id });
    }

    return expiredIds.map((x) => x.id);
  }
}
