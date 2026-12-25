import { beforeEach, describe, expect, it } from "vitest";
import {
  checkRateLimit,
  resetRateLimitsForTests,
  safeDownloadFilename,
  sanitizeErrorMessage,
  validateFileMagicBytes,
} from "@/lib/security";
import { runLocalStyleAudit } from "@/lib/style/sentence-audit";
import { parseDocument } from "@/lib/parsing";

describe("security hardening", () => {
  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it("redacts API keys and bearer tokens from error messages", () => {
    const err = new Error(
      "Upstream failed with AQ.Ab8RN6FAKEKEY1234567890 and AIzaSyA1234567890123456789012345 and Bearer eyJhbGciOiJIUzI1NiJ9.secret",
    );
    const clean = sanitizeErrorMessage(err);
    expect(clean).not.toContain("AQ.Ab8RN6FAKEKEY");
    expect(clean).not.toContain("AIzaSyA1234567890");
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).toContain("[REDACTED_KEY]");
    expect(clean).toContain("Bearer [REDACTED]");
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
});
