export interface QueueOptions {
  concurrency?: number;
  minIntervalMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function extractStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const e = err as Record<string, unknown>;
  if (typeof e.status === "number") return e.status;
  if (typeof e.statusCode === "number") return e.statusCode;
  if (typeof e.code === "number") return e.code;
  const msg = typeof e.message === "string" ? e.message : "";
  const match = msg.match(/\b(429|500|502|503|504|400|401|403|404)\b/);
  return match ? Number.parseInt(match[1], 10) : undefined;
}

export function isRateLimitOrTransientError(err: unknown): boolean {
  const status = extractStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /RESOURCE_EXHAUSTED|rate[\s_-]?limit|too many requests|quota|overloaded|UNAVAILABLE|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
    msg,
  );
}

export function parseRetryAfterMs(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const e = err as Record<string, unknown>;

  // Explicit numeric header value if attached
  if (typeof e.retryAfterMs === "number" && Number.isFinite(e.retryAfterMs) && e.retryAfterMs > 0) {
    return e.retryAfterMs;
  }

  const msg = e instanceof Error ? e.message : typeof e.message === "string" ? e.message : "";
  // Match Gemini retryDelay like "retryDelay":"12s" or "Please retry in 8.4s"
  const secMatch = msg.match(/retry(?:\s+in|Delay["']?\s*[:=]\s*["']?)\s*(\d+(?:\.\d+)?)\s*s/i);
  if (secMatch) {
    return Math.ceil(Number.parseFloat(secMatch[1]) * 1000);
  }
  const msMatch = msg.match(/retryDelay["']?\s*[:=]\s*["']?(\d+)\s*ms/i);
  if (msMatch) {
    return Number.parseInt(msMatch[1], 10);
  }
  return undefined;
}

/**
 * Concurrency-limited FIFO queue with spacing and exponential backoff + jitter
 * on 429 / transient rate-limit errors.
 */
export class RequestQueue {
  private readonly concurrency: number;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly randomFn: () => number;
  private readonly onRetry?: QueueOptions["onRetry"];

  private active = 0;
  private lastStartAt = 0;
  private queue: Array<() => void> = [];

  constructor(options: QueueOptions = {}) {
    this.concurrency = Math.max(1, options.concurrency ?? 1);
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 600);
    this.maxRetries = Math.max(0, options.maxRetries ?? 4);
    this.baseDelayMs = Math.max(1, options.baseDelayMs ?? 1200);
    this.maxDelayMs = Math.max(this.baseDelayMs, options.maxDelayMs ?? 30000);
    this.sleepFn = options.sleep ?? defaultSleep;
    this.randomFn = options.random ?? Math.random;
    this.onRetry = options.onRetry;
  }

  private async acquire(): Promise<void> {
    if (this.active >= this.concurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    if (this.minIntervalMs > 0 && this.lastStartAt > 0) {
      const wait = this.minIntervalMs - (Date.now() - this.lastStartAt);
      if (wait > 0) {
        await this.sleepFn(wait);
      }
    }
    this.lastStartAt = Date.now();
  }

  private release(): void {
    this.active -= 1;
    const next = this.queue.shift();
    if (next) next();
  }

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = async () => {
        try {
          await this.acquire();
          try {
            let attempt = 0;
            while (true) {
              try {
                const value = await task();
                resolve(value);
                return;
              } catch (err) {
                if (attempt >= this.maxRetries || !isRateLimitOrTransientError(err)) {
                  reject(err);
                  return;
                }
                const hintMs = parseRetryAfterMs(err);
                const expDelay = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** attempt);
                const jitter = Math.floor(this.randomFn() * Math.max(1, Math.round(expDelay * 0.25)));
                const delayMs = hintMs ? Math.min(this.maxDelayMs, hintMs + jitter) : expDelay + jitter;
                attempt += 1;
                this.onRetry?.({ attempt, delayMs, error: err });
                await this.sleepFn(delayMs);
              }
            }
          } finally {
            this.release();
          }
        } catch (outerErr) {
          reject(outerErr);
        }
      };
      void run();
    });
  }
}
