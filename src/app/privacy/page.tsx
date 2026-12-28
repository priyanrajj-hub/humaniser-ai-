import Link from "next/link";

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-12 text-ink">
      <Link
        href="/"
        className="text-xs font-medium text-accent underline underline-offset-2"
      >
        ← Back to HumanizeDoc
      </Link>
      <h1 className="mt-4 font-serif text-3xl font-medium tracking-tight">
        Privacy Policy
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-ink-muted">
        HumanizeDoc has no database, no user accounts, and no server-side document storage.
      </p>
      <ul className="mt-6 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink-muted">
        <li>
          <strong className="text-ink">File parsing &amp; export:</strong>{" "}
          <code>.docx</code>, <code>.pdf</code>, <code>.txt</code>, and{" "}
          <code>.md</code> files are parsed and patched directly inside your
          browser memory. Embedded images, signatures, and raw files never leave
          your device.
        </li>
        <li>
          <strong className="text-ink">Free HF 12B Space mode:</strong> When
          selected, extracted prose chunks are sent directly from your browser
          to the public{" "}
          <code>jialinyyzz/humanizer</code> Hugging Face Space (zero server
          proxy). Per that Space&apos;s published notice, it stores anonymized
          drafts and rewrites (with emails, phone numbers, and links stripped)
          to improve the model. Optional <code>hf_...</code> tokens stay in tab
          memory only and go straight to Hugging Face. Use Local Ollama for
          confidential documents.
        </li>
        <li>
          <strong className="text-ink">Local Ollama mode:</strong> When
          connected to your own loopback Ollama server (
          <code>http://127.0.0.1:11434</code>), text stays strictly on your
          machine.
        </li>
        <li>
          <strong className="text-ink">Cloud API mode:</strong> Only extracted
          prose chunks sent for rewriting or verification transit the server
          route to the configured LLM provider (Gemini or your optional
          cross-family endpoint). Nothing is persisted after the response
          finishes.
        </li>
        <li>
          <strong className="text-ink">Bring-your-own API keys:</strong>{" "}
          Optional visitor keys (Gemini, Groq, OpenRouter, Cerebras, or custom
          public HTTPS OpenAI-compatible endpoints) stay strictly in browser tab
          memory and pass per request in ephemeral HTTPS headers. They are never
          saved to <code>localStorage</code>, cookies, databases, or logs, and
          private/loopback endpoint URLs are rejected server-side.
        </li>
        <li>
          <strong className="text-ink">External detectors:</strong> Free style
          heatmaps and the in-browser ONNX model run locally. Optional
          GPTZero/Sapling checks run only when explicitly configured and
          triggered.
        </li>
      </ul>
    </main>
  );
}
