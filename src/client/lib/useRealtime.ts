import { useEffect, useRef, useState } from 'react';
import type { RealtimeEventPayload } from '../../shared/contracts.js';
import { getStoredSessionToken } from './api.js';

export function useRealtime(
  enabled: boolean,
  onEvent: (event: RealtimeEventPayload) => void
): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      setConnected(false);
      return;
    }

    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimeout: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (!active) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getStoredSessionToken();
      const query = token ? `?token=${encodeURIComponent(token)}` : '';
      const wsUrl = `${proto}//${window.location.host}/api/ws${query}`;

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setConnected(false);
        return;
      }

      ws.onopen = () => {
        if (active) setConnected(true);
      };

      ws.onmessage = (msg) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(String(msg.data)) as RealtimeEventPayload;
          callbackRef.current(parsed);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setConnected(false);
        reconnectTimeout = setTimeout(connect, 3000);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      setConnected(false);
    };
  }, [enabled]);

  return { connected };
}
