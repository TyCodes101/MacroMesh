type ConnectionFailure = 'offline' | 'timeout' | 'network';

export class ConnectionError extends Error {
  constructor(readonly kind: ConnectionFailure) {
    super(kind === 'offline' ? 'You’re offline. Reconnect and try again.'
      : kind === 'timeout' ? 'The connection took too long. Try again in a moment.'
      : 'The connection dropped. Try again in a moment.');
  }
}

/** Reading a meal can take the AI and food databases a while; the iPhone app waits this long too. */
export const MEAL_REPLY_TIMEOUT_MS = 45_000;

export async function appFetch(input: string, options: RequestInit = {}, timeoutMs = 14_000) {
  const read = (options.method ?? 'GET').toUpperCase() === 'GET';
  for (let attempt = 0; ; attempt++) {
    if (options.signal?.aborted) throw options.signal.reason;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const response = await fetch(input, { ...options, signal }).catch((error: unknown) => {
      if (options.signal?.aborted) throw error;
      return new ConnectionError(timeout.aborted ? 'timeout'
        : typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'network');
    });
    const retry = read && attempt === 0 && (response instanceof ConnectionError
      ? response.kind !== 'offline' : [502, 503, 504].includes(response.status));
    if (retry) {
      if (response instanceof Response) void response.body?.cancel().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 150 + Math.random() * 200));
      continue;
    }
    if (response instanceof ConnectionError) throw response;
    return response;
  }
}

export function connectionCopy(error: unknown, fallback: string) {
  return error instanceof ConnectionError ? error.message : fallback;
}
