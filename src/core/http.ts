export class UpstreamHttpError extends Error {
  readonly code: 'UPSTREAM_TIMEOUT' | 'UPSTREAM_RATE_LIMITED' | 'UPSTREAM_HTTP_ERROR' | 'UPSTREAM_NETWORK_ERROR';
  readonly status?: number;
  readonly url: string;
  readonly attempts: number;

  constructor(params: {
    code: UpstreamHttpError['code'];
    message: string;
    url: string;
    attempts: number;
    status?: number;
  }) {
    super(params.message);
    this.name = 'UpstreamHttpError';
    this.code = params.code;
    this.url = params.url;
    this.attempts = params.attempts;
    this.status = params.status;
  }
}

export interface FetchRetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
}

export interface FetchJsonResult<T> {
  data: T;
  status: number;
  headers: Headers;
  attempts: number;
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 15_000);
  }
  return undefined;
}

/**
 * Fetch JSON with per-attempt AbortController timeout and bounded retries for
 * transient upstream failures (429, 502, 503, 504, network errors, timeouts).
 */
export async function fetchJsonWithRetry<T>(
  url: string,
  options: FetchRetryOptions = {}
): Promise<FetchJsonResult<T>> {
  const {
    timeoutMs = 15_000,
    maxRetries = 2,
    baseDelayMs = 250,
    fetchImpl = fetch,
  } = options;

  let lastError: UpstreamHttpError | undefined;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchImpl(url, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });

      if (res.ok) {
        const data = (await res.json()) as T;
        return { data, status: res.status, headers: res.headers, attempts: attempt };
      }

      if (RETRYABLE_STATUSES.has(res.status)) {
        lastError = new UpstreamHttpError({
          code: res.status === 429 ? 'UPSTREAM_RATE_LIMITED' : 'UPSTREAM_HTTP_ERROR',
          status: res.status,
          url,
          attempts: attempt,
          message: `Upstream returned HTTP ${res.status} for ${url}`,
        });

        if (attempt <= maxRetries) {
          const retryAfter = parseRetryAfterMs(res.headers.get('retry-after'));
          const backoff = retryAfter ?? Math.min(baseDelayMs * 2 ** (attempt - 1), 4_000);
          clearTimeout(timer);
          await sleep(backoff);
          continue;
        }
        throw lastError;
      }

      throw new UpstreamHttpError({
        code: 'UPSTREAM_HTTP_ERROR',
        status: res.status,
        url,
        attempts: attempt,
        message: `Upstream returned non-retryable HTTP ${res.status} for ${url}`,
      });
    } catch (err) {
      if (err instanceof UpstreamHttpError) {
        if (err.code === 'UPSTREAM_HTTP_ERROR' && !RETRYABLE_STATUSES.has(err.status ?? 0)) {
          throw err;
        }
        lastError = err;
        if (attempt > maxRetries) throw err;
      } else if (err instanceof Error && err.name === 'AbortError') {
        lastError = new UpstreamHttpError({
          code: 'UPSTREAM_TIMEOUT',
          url,
          attempts: attempt,
          message: `Request timed out after ${timeoutMs}ms for ${url}`,
        });
        if (attempt <= maxRetries) {
          clearTimeout(timer);
          await sleep(Math.min(baseDelayMs * 2 ** (attempt - 1), 4_000));
          continue;
        }
        throw lastError;
      } else {
        lastError = new UpstreamHttpError({
          code: 'UPSTREAM_NETWORK_ERROR',
          url,
          attempts: attempt,
          message: `Network error fetching ${url}: ${err instanceof Error ? err.message : String(err)}`,
        });
        if (attempt <= maxRetries) {
          clearTimeout(timer);
          await sleep(Math.min(baseDelayMs * 2 ** (attempt - 1), 4_000));
          continue;
        }
        throw lastError;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw (
    lastError ??
    new UpstreamHttpError({
      code: 'UPSTREAM_NETWORK_ERROR',
      url,
      attempts: maxRetries + 1,
      message: `Failed to fetch ${url}`,
    })
  );
}
