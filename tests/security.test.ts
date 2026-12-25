import { beforeEach, describe, expect, it } from "vitest";
import {
  checkRateLimit,
  isSafePublicHttpsUrl,
  resetRateLimitsForTests,
  safeDownloadFilename,
  sanitizeErrorMessage,
  validateFileMagicBytes,
} from "@/lib/security";
import { extractByokOptions } from "@/lib/llm/byok";
import { runLocalStyleAudit } from "@/lib/style/sentence-audit";
import {
  getGeminiApiKeys,
  isValidCrossFamilyBaseUrl,
} from "@/lib/llm/gemini";
import { parseDocument } from "@/lib/parsing";

describe("security hardening", () => {
  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it("redacts API keys and bearer tokens from error messages", () => {
    const err = new Error(
      "Upstream failed with AQ.Ab8RN6FAKEKEY1234567890 and AIzaSyA1234567890123456789012345 and sk-proj-FAKEOPENAIKEY123456789012345 and sk-or-v1-FAKEOPENROUTERKEY1234567890 and gsk_FAKEGROQKEY1234567890 and Bearer eyJhbGciOiJIUzI1NiJ9.secret",
    );
    const clean = sanitizeErrorMessage(err);
    expect(clean).not.toContain("AQ.Ab8RN6FAKEKEY");
    expect(clean).not.toContain("AIzaSyA1234567890");
    expect(clean).not.toContain("sk-proj-FAKEOPENAIKEY");
    expect(clean).not.toContain("sk-or-v1-FAKEOPENROUTERKEY");
    expect(clean).not.toContain("gsk_FAKEGROQKEY");
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).toContain("[REDACTED_KEY]");
    expect(clean).toContain("Bearer [REDACTED]");
  });

  it("requires HTTPS for custom cross-family LLM base URLs", () => {
    expect(isValidCrossFamilyBaseUrl("https://api.groq.com/openai/v1/chat/completions")).toBe(true);
    expect(isValidCrossFamilyBaseUrl("http://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isValidCrossFamilyBaseUrl("javascript:alert(1)")).toBe(false);
  });

  it("blocks private/loopback SSRF URLs and parses ephemeral BYOK headers safely", () => {
    expect(isSafePublicHttpsUrl("https://api.groq.com/openai/v1/chat/completions")).toBe(true);
    expect(isSafePublicHttpsUrl("http://api.groq.com/openai/v1/chat/completions")).toBe(false);
    expect(isSafePublicHttpsUrl("https://127.0.0.1:8000/v1/chat/completions")).toBe(false);
    expect(isSafePublicHttpsUrl("https://localhost/v1/chat/completions")).toBe(false);
    expect(isSafePublicHttpsUrl("https://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isSafePublicHttpsUrl("https://10.0.0.5/v1/chat/completions")).toBe(false);
    expect(isSafePublicHttpsUrl("https://192.168.1.10/v1/chat/completions")).toBe(false);
    expect(isSafePublicHttpsUrl("https://172.16.0.1/v1/chat/completions")).toBe(false);
    expect(isSafePublicHttpsUrl("https://[::1]/v1/chat/completions")).toBe(false);

    const groqReq = new Request("https://humanizedoc.vercel.app/api/humanize-chunk", {
      headers: { "x-humanize-gemini-key": "AQ.TEST", "x-humanize-compat-key": "gsk_TEST1234" },
    });
    const parsed = extractByokOptions(groqReq);
    expect(parsed.validationError).toBeUndefined();
    expect(parsed.apiKeys).toEqual(["AQ.TEST"]);
    expect(parsed.crossFamilyProvider?.name).toBe("groq");

    const ssrfReq = new Request("https://humanizedoc.vercel.app/api/humanize-chunk", {
      headers: { "x-humanize-compat-url": "https://169.254.169.254/v1/chat/completions", "x-humanize-compat-model": "x" },
    });
    expect(extractByokOptions(ssrfReq).validationError).toMatch(/public https/i);
  });

  it("rejects spoofed .docx, .pdf, and binary .txt files via magic bytes", async () => {
    expect(() => validateFileMagicBytes(Buffer.from("not a zip"), "docx")).toThrow(/OOXML\/ZIP/);
    expect(() => validateFileMagicBytes(Buffer.from("not a pdf"), "pdf")).toThrow(/%PDF-/);
    expect(() =>
      validateFileMagicBytes(Buffer.from([0x41, 0x00, 0x42]), "txt"),
    ).toThrow(/binary/i);

    await expect(parseDocument(Buffer.from("fake docx bytes"), "evil.docx")).rejects.toThrow(
      /OOXML\/ZIP/,
    );
    await expect(parseDocument(Buffer.from("<html>xss</html>"), "evil.pdf")).rejects.toThrow(
      /%PDF-/,
    );
  });

  it("sanitizes download filenames against CRLF injection and path traversal", () => {
    expect(safeDownloadFilename('../../etc/passwd"\r\nX-Injected: 1', "docx")).toBe(
      "etc_passwd___X-Injected__1.docx",
    );
    expect(safeDownloadFilename("...hidden", "txt")).toBe("hidden.txt");
    expect(safeDownloadFilename("my report.pdf", "docx")).toBe("my_report.pdf.docx");
  });

  it("enforces sliding-window per-IP rate limits", () => {
    const r1 = checkRateLimit({ ip: "1.2.3.4", bucket: "humanize", maxRequests: 2, windowMs: 1000, now: 100 });
    const r2 = checkRateLimit({ ip: "1.2.3.4", bucket: "humanize", maxRequests: 2, windowMs: 1000, now: 200 });
    const r3 = checkRateLimit({ ip: "1.2.3.4", bucket: "humanize", maxRequests: 2, windowMs: 1000, now: 300 });
    const rOther = checkRateLimit({ ip: "9.9.9.9", bucket: "humanize", maxRequests: 2, windowMs: 1000, now: 300 });
    const rAfter = checkRateLimit({ ip: "1.2.3.4", bucket: "humanize", maxRequests: 2, windowMs: 1000, now: 1200 });

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(rOther.allowed).toBe(true);
    expect(rAfter.allowed).toBe(true);
  });
});

describe("free local style audit", () => {
  it("flags AI-favored clichés, repeated openers, passive chains, and triplets without fake scores", () => {
    const text = [
      "Furthermore, this system utilizes robust indexing to improve speed, accuracy, and reliability.",
      "The array is sorted before binary search runs on the records.",
      "The pointer moves inward from both ends.",
      "The result is printed clearly.",
    ].join(" ");

    const audit = runLocalStyleAudit(text);
    expect(audit.totalSentences).toBe(4);
    expect(audit.flaggedCount).toBeGreaterThanOrEqual(2);
    expect(audit.sentences[0].severity).toBe("strong");
    expect(audit.sentences[0].reasons.join(" ")).toMatch(/utilizes|furthermore|robust/i);
    expect(audit.summaryNote).toMatch(/not a detector percentage/i);
  });

  it("collects and deduplicates multiple configured Gemini API keys", () => {
    const prev1 = process.env.GEMINI_API_KEY;
    const prev2 = process.env.GEMINI_API_KEY_2;
    const prevList = process.env.GEMINI_API_KEYS;
    try {
      process.env.GEMINI_API_KEY = "key-alpha";
      process.env.GEMINI_API_KEY_2 = "key-beta";
      process.env.GEMINI_API_KEYS = "key-beta, key-gamma";
      expect(getGeminiApiKeys()).toEqual(["key-beta", "key-gamma", "key-alpha"]);
    } finally {
      if (prev1 === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prev1;
      if (prev2 === undefined) delete process.env.GEMINI_API_KEY_2;
      else process.env.GEMINI_API_KEY_2 = prev2;
      if (prevList === undefined) delete process.env.GEMINI_API_KEYS;
      else process.env.GEMINI_API_KEYS = prevList;
    }
  });
});
