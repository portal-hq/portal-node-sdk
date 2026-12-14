const MAX_MESSAGE_LENGTH = 500;

/**
 * An HTTP error response from any Portal API. Aborts and timeouts are not `PortalApiError`s: they reject with the
 * platform's `DOMException` (`AbortError`, `TimeoutError`).
 */
export class PortalApiError extends Error {
  /** HTTP status code. */
  readonly status: number;
  /** Stable error identifier to branch on (for example `SESSION_EXPIRED`), when the API sends one. */
  readonly code: string | undefined;
  /** Extra detail the API sent with the error. */
  readonly details: unknown;
  /** Portal's request or trace ID for this call. Include it when contacting Portal support. */
  readonly requestId: string | undefined;

  constructor(init: { status: number; message: string; code?: string | undefined; details?: unknown; requestId?: string | undefined }) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.requestId = init.requestId;
  }

  static {
    Object.defineProperty(this.prototype, 'name', { value: 'PortalApiError', writable: true, configurable: true });
  }
}

type ErrorBody = { error?: unknown; message?: unknown; id?: unknown; code?: unknown; details?: unknown };

/**
 * Reads an error response. Handles the Custodian API's `{ error, id, code, details }`, the Enclave MPC API's
 * `{ id, message, code }` (also wrapped as `{ error: {...} }`) and plain-text bodies such as its 401.
 */
export function errorFromResponse(res: Response, text: string): PortalApiError {
  const requestId = res.headers.get('x-portal-request-id') ?? res.headers.get('x-trace-id') ?? undefined;
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {}

  const fallback = `Portal API request failed with status ${res.status}`;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    let b = body as ErrorBody;
    if (b.error && typeof b.error === 'object') b = b.error as ErrorBody;
    const message = typeof b.error === 'string' ? b.error : typeof b.message === 'string' ? b.message : fallback;
    const code = typeof b.id === 'string' ? b.id : typeof b.code === 'string' ? b.code : undefined;
    return new PortalApiError({ status: res.status, message: shorten(message), code, details: b.details, requestId });
  }
  const message = typeof body === 'string' && body.trim() ? shorten(body.trim()) : fallback;
  return new PortalApiError({ status: res.status, message, requestId });
}

const shorten = (s: string) => (s.length > MAX_MESSAGE_LENGTH ? `${s.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : s);
