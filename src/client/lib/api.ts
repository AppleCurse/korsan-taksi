const TOKEN_STORAGE_KEY = 'ulasim_agi_session_token';

export function getStoredSessionToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredSessionToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly payload: Record<string, unknown>;

  constructor(status: number, code: string, message: string, payload: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export async function apiRequest<T = Record<string, unknown>>(
  endpoint: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    isFormData?: boolean;
  } = {}
): Promise<T> {
  const token = getStoredSessionToken();
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let bodyInit: BodyInit | undefined;
  if (options.isFormData && options.body instanceof FormData) {
    bodyInit = options.body;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyInit = JSON.stringify(options.body);
  }

  const res = await fetch(endpoint, {
    method: options.method ?? 'GET',
    headers,
    body: bodyInit,
    credentials: 'include',
    cache: 'no-store',
  });

  const contentType = res.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json')
    ? ((await res.json()) as Record<string, unknown>)
    : ({ rawText: await res.text() } as Record<string, unknown>);

  if (!res.ok) {
    const errObj = (data.error as Record<string, unknown> | undefined) ?? {};
    throw new ApiClientError(
      res.status,
      String(errObj.code ?? 'API_ERROR'),
      String(errObj.message ?? `İstek başarısız oldu (${res.status})`),
      data
    );
  }

  return data as T;
}

export function buildAuthenticatedUrl(endpoint: string): string {
  const token = getStoredSessionToken();
  if (!token) return endpoint;
  const sep = endpoint.includes('?') ? '&' : '?';
  return `${endpoint}${sep}token=${encodeURIComponent(token)}`;
}
