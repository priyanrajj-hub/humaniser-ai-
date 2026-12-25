const SECRET_PATTERNS = [
  /AQ\.[A-Za-z0-9._-]{12,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /sk-(?:proj-|or-v1-|or-)?[A-Za-z0-9_-]{20,}/g,
  /(?:gsk|csk)[_-][A-Za-z0-9_-]{16,}/g,
  /(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi,
  /((?:api[_-]?key|key|token)\s*[:=]\s*["']?)[A-Za-z0-9._-]{12,}/gi,
];

export function sanitizeErrorMessage(err: unknown, fallback = "Request failed."): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : fallback;
  let cleaned = raw.replace(/[\r\n]+/g, " ").trim();
  cleaned = cleaned.replace(SECRET_PATTERNS[0], "[REDACTED_KEY]");
  cleaned = cleaned.replace(SECRET_PATTERNS[1], "[REDACTED_KEY]");
  cleaned = cleaned.replace(SECRET_PATTERNS[2], "[REDACTED_KEY]");
  cleaned = cleaned.replace(SECRET_PATTERNS[3], "[REDACTED_KEY]");
  cleaned = cleaned.replace(SECRET_PATTERNS[4], "$1[REDACTED]");
  cleaned = cleaned.replace(SECRET_PATTERNS[5], "$1[REDACTED]");
  return cleaned.slice(0, 320) || fallback;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "local";
}

interface BucketEntry {
  timestamps: number[];
}

const buckets = new Map<string, BucketEntry>();
const MAX_BUCKETS = 2000;

export function checkRateLimit(params: {
  ip: string;
  bucket: string;
  maxRequests: number;
  windowMs: number;
  now?: number;
}): { allowed: boolean; retryAfterSec: number; remaining: number } {
  const now = params.now ?? Date.now();
  const key = `${params.bucket}:${params.ip}`;
  const cutoff = now - params.windowMs;

  if (buckets.size > MAX_BUCKETS) {
    for (const [k, v] of buckets.entries()) {
      const kept = v.timestamps.filter((t) => t > cutoff);
      if (kept.length === 0) buckets.delete(k);
      else v.timestamps = kept;
    }
  }

  const entry = buckets.get(key) ?? { timestamps: [] };
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

  if (entry.timestamps.length >= params.maxRequests) {
    const oldest = entry.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + params.windowMs - now) / 1000));
    buckets.set(key, entry);
    return { allowed: false, retryAfterSec, remaining: 0 };
  }

  entry.timestamps.push(now);
  buckets.set(key, entry);
  return {
    allowed: true,
    retryAfterSec: 0,
    remaining: Math.max(0, params.maxRequests - entry.timestamps.length),
  };
}

export function resetRateLimitsForTests(): void {
  buckets.clear();
}

export function validateFileMagicBytes(
  bytes: Uint8Array,
  format: "docx" | "pdf" | "txt" | "md",
): void {
  if (format === "docx") {
    // OOXML .docx must start with a ZIP local file header (PK\x03\x04)
    const isZip =
      bytes.byteLength >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
      (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08);
    if (!isZip) {
      throw new Error("Invalid .docx file: missing OOXML/ZIP header signature.");
    }
    return;
  }

  if (format === "pdf") {
    // Allow optional leading whitespace before %PDF-
    const headLen = Math.min(1024, bytes.byteLength);
    let head = "";
    for (let i = 0; i < headLen; i++) {
      head += String.fromCharCode(bytes[i]);
    }
    if (!head.includes("%PDF-")) {
      throw new Error("Invalid .pdf file: missing %PDF- header signature.");
    }
    return;
  }

  // .txt / .md: reject binary payloads containing NUL bytes
  const sampleLen = Math.min(8192, bytes.byteLength);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0x00) {
      throw new Error("Invalid text file: binary content detected.");
    }
  }
}

export function safeDownloadFilename(raw: string | undefined, ext: "docx" | "txt"): string {
  const cleaned = (raw ?? `humanized.${ext}`)
    .replace(/[\r\n"\\/:*?<>|]/g, "_")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._]+/, "")
    .slice(0, 120);
  const stem = cleaned.replace(/\.(docx|txt)$/i, "") || "humanized";
  return `${stem}.${ext}`;
}

/**
 * Allows only public HTTPS endpoints so user-supplied OpenAI-compatible URLs
 * cannot trigger SSRF against loopback, link-local metadata, or private networks.
 */
export function isSafePublicHttpsUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  // Reject IPv6 loopback, link-local, unique-local, or IPv4-mapped addresses
  if (host.includes(":")) {
    if (
      host === "::1" ||
      host === "::" ||
      /^fe[89ab][0-9a-f]:/.test(host) ||
      /^f[cd][0-9a-f]{2}:/.test(host) ||
      host.startsWith("::ffff:")
    ) {
      return false;
    }
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }
  return host.includes(".");
}
