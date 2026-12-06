import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { verifyToken } from './auth.js';
import type { UserRole, WsServerEvent } from '../../shared/types.js';

interface ConnectedClient {
  ws: WebSocket;
  userId: string;
  role: UserRole;
}

export interface WsManager {
  broadcastToDriversAndAdmins: (event: WsServerEvent) => void;
  broadcastToAdmins: (event: WsServerEvent) => void;
  sendToUser: (userId: string, event: WsServerEvent) => void;
  closeAll: () => void;
  getConnectedCount: () => number;
}

export function createWsManager(server: HttpServer): WsManager {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clientsByUser = new Map<string, Set<ConnectedClient>>();

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '', 'http://localhost');
    const token = url.searchParams.get('token');

    if (!token) {
      ws.close(4001, 'Unauthorized: missing token');
      return;
    }

    const payload = verifyToken(token);
    if (!payload) {
      ws.close(4001, 'Unauthorized: invalid token');
      return;
    }

    const client: ConnectedClient = {
      ws,
      userId: payload.userId,
      role: payload.role,
    };

    let userSet = clientsByUser.get(payload.userId);
    if (!userSet) {
      userSet = new Set();
      clientsByUser.set(payload.userId, userSet);
    }
    userSet.add(client);

    const welcomeEvent: WsServerEvent = {
      type: 'CONNECTED',
      payload: { userId: payload.userId, role: payload.role },
    };
    ws.send(JSON.stringify(welcomeEvent));

    ws.on('close', () => {
      const set = clientsByUser.get(payload.userId);
      if (set) {
        set.delete(client);
        if (set.size === 0) {
          clientsByUser.delete(payload.userId);
        }
      }
    });

    ws.on('error', () => {
      const set = clientsByUser.get(payload.userId);
      if (set) {
        set.delete(client);
        if (set.size === 0) {
          clientsByUser.delete(payload.userId);
        }
      }
    });
  });

  function sendJson(ws: WebSocket, event: WsServerEvent): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }

  return {
    broadcastToDriversAndAdmins(event: WsServerEvent) {
      for (const set of clientsByUser.values()) {
        for (const client of set) {
          if (client.role === 'DRIVER' || client.role === 'ADMIN') {
            sendJson(client.ws, event);
          }
        }
      }
    },

    broadcastToAdmins(event: WsServerEvent) {
      for (const set of clientsByUser.values()) {
        for (const client of set) {
          if (client.role === 'ADMIN') {
            sendJson(client.ws, event);
          }
        }
      }
    },

    sendToUser(userId: string, event: WsServerEvent) {
      const set = clientsByUser.get(userId);
      if (!set) return;
      for (const client of set) {
        sendJson(client.ws, event);
      }
    },

    closeAll() {
      for (const set of clientsByUser.values()) {
        for (const client of set) {
          client.ws.terminate();
        }
      }
      clientsByUser.clear();
      wss.close();
    },

    getConnectedCount() {
      let count = 0;
      for (const set of clientsByUser.values()) {
        count += set.size;
      }
      return count;
    },
  };
}
