export const MAX_FILE_BYTES = 500 * 1024 * 1024; // 500 MB (streamed/parsed in browser)

export type Tone = "academic" | "professional" | "casual";

export type RewriteMode = "standard" | "deep_pivot" | "reconstruct";

export type RewriteStrength = "balanced" | "deep" | "maximum";

export type BlockType = "heading" | "paragraph" | "list_item" | "table" | "code";

export interface DocBlock {
  id: string;
  type: BlockType;
  text: string;
  level?: number; // 1..6 for heading
  ordered?: boolean; // for list_item
  listIndex?: number; // 1-based for ordered list items
  listDepth?: number; // 0-based indentation depth
  rows?: string[][]; // for table
  hasHeaderRow?: boolean; // for table
  language?: string; // for code
  sectionIndex: number;
  rewritable: boolean;
}

export interface ParsedDocument {
  filename: string;
  format: "docx" | "pdf" | "txt" | "md";
  blocks: DocBlock[];
  wordCount: number;
  charCount: number;
  pageCount?: number;
  warnings: string[];
}

export type PlaceholderKind =
  | "code"
  | "url"
  | "email"
  | "equation"
  | "citation"
  | "quote"
  | "date"
  | "id"
  | "name"
  | "number";

export interface PlaceholderEntry {
  token: string;
  original: string;
  kind: PlaceholderKind;
}

export interface PlaceholderLockResult {
  protectedText: string;
  entries: PlaceholderEntry[];
  prefix: string;
}

export interface PlaceholderValidationResult {
  ok: boolean;
  missing: string[];
  duplicated: string[];
  unknownTokens: string[];
  restoredText: string;
}

export interface RewriteUnit {
  key: string;
  blockId: string;
  rowIndex?: number;
  colIndex?: number;
  text: string;
}

export interface Chunk {
  id: string;
  index: number;
  sectionIndex: number;
  units: RewriteUnit[];
  wordCount: number;
  previousContext: string;
}

export interface HygieneCheckResult {
  ok: boolean;
  issues: string[];
  hiddenChars: string[];
  homoglyphs: string[];
}

export interface StyleMetrics {
  wordCount: number;
  sentenceCount: number;
  avgSentenceLength: number;
  sentenceLengthStdDev: number;
  burstinessCV: number; // stdDev / mean
  shortSentencePct: number; // <= 10 words
  mediumSentencePct: number; // 11..22 words
  longSentencePct: number; // >= 23 words
  openingVariety: number; // unique first words / sentences (0..1)
  repeatedOpenings: { word: string; count: number }[];
  typeTokenRatio: number; // unique words / total words
  fleschReadingEase: number;
  fleschKincaidGrade: number;
  passiveVoicePct: number;
  clicheHits: { phrase: string; count: number }[];
  tripletHits: string[];
}

export interface MeaningVerification {
  meaningPreserved: boolean;
  droppedFacts: string[];
  addedFacts: string[];
  alteredTerms: string[];
  reason: string;
}

export interface ChunkVerificationResult {
  ok: boolean;
  meaning: MeaningVerification;
  placeholderChecks: { key: string; result: PlaceholderValidationResult }[];
  hygieneChecks: { key: string; result: HygieneCheckResult }[];
  styleWarnings: string[];
  failureReasons: string[];
}

export type BlockStatus =
  | "pending"
  | "ok"
  | "retried"
  | "flagged_original"
  | "locked"
  | "edited";

export interface ProcessedBlock extends DocBlock {
  originalText: string;
  originalRows?: string[][];
  rewrittenText: string;
  rewrittenRows?: string[][];
  status: BlockStatus;
  attempts: number;
  flagReason?: string;
  verification?: {
    meaningPreserved: boolean;
    droppedFacts: string[];
    addedFacts: string[];
    alteredTerms: string[];
    reason: string;
    styleWarnings: string[];
  };
}

export interface PipelineSummary {
  totalChunks: number;
  completedChunks: number;
  okChunks: number;
  retriedChunks: number;
  flaggedChunks: number;
  lockedPlaceholders: number;
  beforeMetrics: StyleMetrics;
  afterMetrics: StyleMetrics;
}

export type PipelineProgressEvent =
  | {
      type: "start";
      totalChunks: number;
      model: string;
      lockedPlaceholders: number;
    }
  | {
      type: "chunk_start";
      chunkIndex: number;
      totalChunks: number;
      wordCount: number;
    }
  | {
      type: "chunk_retry";
      chunkIndex: number;
      attempt: number;
      reasons: string[];
    }
  | {
      type: "chunk_done";
      chunkIndex: number;
      totalChunks: number;
      status: "ok" | "retried" | "flagged_original";
      attempts: number;
      updatedBlocks: ProcessedBlock[];
      flagReason?: string;
      styleWarnings: string[];
      verification: MeaningVerification;
    }
  | {
      type: "complete";
      blocks: ProcessedBlock[];
      summary: PipelineSummary;
    }
  | {
      type: "error";
      message: string;
    };

export type DetectorProvider = "gptzero" | "sapling";

export interface DetectorSentenceScore {
  sentence: string;
  score: number;
}

export interface DetectorResult {
  provider: DetectorProvider;
  configured: boolean;
  isEstimate: true;
  label: string;
  estimatedAiScore?: number; // 0..100 percentage, ONLY when returned by a real API
  verdict?: string;
  modelVersion?: string;
  sentenceScores?: DetectorSentenceScore[];
  error?: string;
}

export interface DetectorStatus {
  gptzero: boolean;
  sapling: boolean;
  geminiConfigured: boolean;
  geminiModel: string;
  crossFamilyProvider?: string;
  crossFamilyModel?: string;
}

export interface DiffSegment {
  value: string;
  added?: boolean;
  removed?: boolean;
}
