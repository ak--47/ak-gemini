// ak-gemini type definitions.
// Docs for coding agents using this package: node_modules/ak-gemini/docs/consumer/README.md

import type { ThinkingLevel, HarmCategory, HarmBlockThreshold } from '@google/genai';

export { ThinkingLevel, HarmCategory, HarmBlockThreshold };

// ── Shared Types ─────────────────────────────────────────────────────────────

export interface ThinkingConfig {
  includeThoughts?: boolean;
  /** Token budget for thinking. 0 = disabled, -1 = automatic. Mutually exclusive with thinkingLevel. */
  thinkingBudget?: number;
  thinkingLevel?: ThinkingLevel;
}

/**
 * Cross-package reasoning-effort levels (same option name in ak-claude).
 * Gemini's wire field is `thinkingConfig.thinkingLevel`. Accepted levels vary by
 * model: a level the model rejects clamps to its nearest accepted level, and
 * `max` (ak-claude-only) maps to the model's highest level.
 */
export type EffortLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Per-million-token rates for a single model. */
export interface ModelPricing {
  input: number;
  output: number;
  /** Rate for tokens served from a context cache. Absent when Google publishes none — cost then falls back to `input` (overestimate). */
  cachedInput?: number;
  /** >200k-context tier rates, present only on tiered (Pro) models. */
  inputAbove200k?: number;
  outputAbove200k?: number;
  cachedInputAbove200k?: number;
  /** Promotional rates, applied up to and including `until` (YYYY-MM-DD, end of day UTC). */
  intro?: { input: number; output: number; cachedInput?: number; until: string };
}

/** ModelPricing decorated with the tier threshold and the table's verification date. */
export interface ResolvedPricing extends ModelPricing {
  /** Prompt-token count above which the *Above200k rates apply. */
  tierThreshold: number;
  /** ISO date the pricing table was last verified against Google's pricing page. */
  asOf: string;
  /** Set while an `intro` window is active (the base rates above are then the promo rates). */
  introUntil?: string;
}

export interface SafetySetting {
  category: HarmCategory;
  threshold: HarmBlockThreshold;
}

export interface ChatConfig {
  responseMimeType?: string;
  temperature?: number;
  topP?: number;
  topK?: number;
  maxOutputTokens?: number;
  systemInstruction?: string;
  safetySettings?: SafetySetting[];
  responseSchema?: Object;
  thinkingConfig?: ThinkingConfig;
  labels?: Record<string, string>;
  tools?: any[];
  toolConfig?: any;
  [key: string]: any;
}

export interface GroundingChunk {
  web?: { uri?: string; title?: string; domain?: string };
}

export interface GroundingSupport {
  segment?: any;
  groundingChunkIndices?: number[];
  confidenceScores?: number[];
}

export interface GroundingMetadata {
  groundingChunks?: GroundingChunk[];
  groundingSupports?: GroundingSupport[];
  webSearchQueries?: string[];
  searchEntryPoint?: { renderedContent?: string };
}

export interface ResponseMetadata {
  modelVersion: string | null;
  requestedModel: string;
  promptTokens: number;
  responseTokens: number;
  thoughtsTokens?: number;
  /** Cached-content tokens. A SUBSET of promptTokens, not an addition to it. */
  cachedTokens?: number;
  totalTokens: number;
  timestamp: number;
  groundingMetadata?: GroundingMetadata | null;
  modelStatus?: string | null;
  trafficType?: string | null;
  serviceTier?: string | null;
}

export interface UsageData {
  /** CUMULATIVE input tokens across all retry attempts */
  promptTokens: number;
  /** CUMULATIVE output tokens across all retry attempts */
  responseTokens: number;
  /** CUMULATIVE thinking ("thoughts") tokens; billed at the output rate. Included in totalTokens and estimatedCost. */
  thoughtsTokens?: number;
  /**
   * CUMULATIVE cached-content tokens (`usageMetadata.cachedContentTokenCount`).
   * NOTE: Gemini INCLUDES these in promptTokens — they are a subset, not an
   * addition. `estimatedCost` subtracts them from promptTokens and re-bills them
   * at the discounted cached rate. (ak-claude is the opposite: Anthropic's cache
   * tokens are excluded from input_tokens and added on top.)
   */
  cachedTokens?: number;
  /** CUMULATIVE total tokens across all retry attempts (includes thoughtsTokens) */
  totalTokens: number;
  /** API round-trips. Transformer: send attempts (2+ = retries). Agents: model rounds in the turn. */
  attempts: number;
  /** Actual model that responded (e.g., 'gemini-helium') */
  modelVersion: string | null;
  /** Model you requested (e.g., 'gemini-helium') */
  requestedModel: string;
  timestamp: number;
  groundingMetadata?: GroundingMetadata | null;
  /** Model lifecycle status from Google (e.g., 'DEPRECATED'). Surfaced from @google/genai 1.47+. */
  modelStatus?: string | null;
  /** Billing traffic type from `usageMetadata.trafficType` (e.g. 'ON_DEMAND', 'PROVISIONED_THROUGHPUT'). Last round's value. */
  trafficType?: string | null;
  /** Service tier that served the call, from `usageMetadata.serviceTier` (e.g. 'standard', 'flex', 'priority'). Gemini API only; null on Vertex. Last round's value. */
  serviceTier?: string | null;
  /**
   * Estimated USD cost from MODEL_PRICING (input + cached input + output + thoughts).
   * `null` means the model's pricing is UNKNOWN — it does NOT mean the call was free.
   * Cache STORAGE (per token-hour) and image-output tokens are not modelled.
   */
  estimatedCost?: number | null;
  /**
   * Files this call uploaded through the Files API (Gemini API only). ak-gemini
   * never deletes them; they expire after 48 h. Empty when nothing uploaded.
   */
  files?: UploadedFileInfo[];
  /** Model this call targeted. On per-call `result.usage` (Message, ImageGenerator, FileAgent, stateless Transformer); FileAgent sets its text, image or speech model. */
  model?: string;
}

/**
 * One file for the per-call `files` option:
 * - a local path (text extensions become labelled text parts; binaries go inline or upload)
 * - a `gs://` URI (Vertex only) or an `https://` URL, sent as fileData
 * - `{ uri, mimeType }` to give a URI's MIME type explicitly
 * - `{ data, mimeType, name? }` with a Buffer, Uint8Array or base64 string
 */
export type FileInput =
  | string
  | { uri: string; mimeType?: string }
  | { data: Buffer | Uint8Array | string; mimeType: string; name?: string };

/** A file uploaded through the Files API. */
export interface UploadedFileInfo {
  name: string;
  uri: string;
  mimeType: string;
  displayName: string;
  sizeBytes?: string;
}

/** Per-call options shared by every send method. */
export interface FilesOption {
  /** Files sent after the prompt in the user turn. Strict: an unsupported format throws UnsupportedFormatError. */
  files?: FileInput | FileInput[];
}

export interface TransformationExample {
  CONTEXT?: Record<string, unknown> | string;
  PROMPT?: Record<string, unknown>;
  ANSWER?: Record<string, unknown>;
  INPUT?: Record<string, unknown>;
  OUTPUT?: Record<string, unknown>;
  SYSTEM?: string;
  EXPLANATION?: string;
  [key: string]: any;
}

export interface GoogleAuthOptions {
  keyFilename?: string;
  keyFile?: string;
  credentials?: { client_email?: string; private_key?: string; [key: string]: any };
  scopes?: string | string[];
  projectId?: string;
  universeDomain?: string;
}

export interface CacheConfig {
  /** Model to cache for (defaults to instance modelName) */
  model?: string;
  /** Time-to-live duration (e.g., '3600s') */
  ttl?: string;
  /** Human-readable display name */
  displayName?: string;
  /** Content to cache */
  contents?: any[];
  /** System instruction to cache (defaults to the instance's request-time system instruction, e.g. CodeAgent's built prompt; falls back to systemPrompt) */
  systemInstruction?: string;
  /** Tools to cache (defaults to the instance's tools, including the grounding tool) */
  tools?: any[];
  /** Tool configuration to cache (defaults to the instance's toolConfig) */
  toolConfig?: any;
}

export interface CachedContentInfo {
  /** Server-generated resource name */
  name: string;
  /** User-provided display name */
  displayName?: string;
  /** Model this cache is for */
  model: string;
  /** Creation timestamp */
  createTime: string;
  /** Expiration timestamp */
  expireTime: string;
  /** Cache usage metadata */
  usageMetadata?: { totalTokenCount?: number };
}

export type AsyncValidatorFunction = (payload: Record<string, unknown>) => Promise<unknown>;
export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'none';
export type ServiceTier = 'STANDARD' | 'FLEX' | 'PRIORITY';

// ── Constructor Options ──────────────────────────────────────────────────────

export interface BaseGeminiOptions {
  /** Gemini model to use (default: 'gemini-helium' since 3.3.0, was 'gemini-3.8-flash'; on Vertex served from `global`/`us`, not `us-central1`) */
  modelName?: string;
  /** System prompt for the model (null or false to disable) */
  systemPrompt?: string | null | false;
  /** Chat session configuration overrides */
  chatConfig?: Partial<ChatConfig>;
  /** Thinking features configuration */
  thinkingConfig?: ThinkingConfig | null;
  /**
   * Reasoning effort (cross-package option; same name in ak-claude). Maps to
   * `thinkingConfig.thinkingLevel` and wins over an explicit thinkingLevel /
   * thinkingBudget. Throws on an unrecognized level.
   */
  effort?: EffortLevel | null;
  /** Maximum output tokens (default: 50000, null removes limit) */
  maxOutputTokens?: number | null;
  /** Sampling temperature (default 0.7; shorthand for chatConfig.temperature; wins over chatConfig) */
  temperature?: number;
  /** Nucleus sampling (default 0.95; shorthand for chatConfig.topP; wins over chatConfig) */
  topP?: number;
  /** Top-k sampling (default 64; shorthand for chatConfig.topK; wins over chatConfig) */
  topK?: number;
  /** Log level (default: based on NODE_ENV) */
  logLevel?: LogLevel;

  // Authentication
  /** API key for Gemini API */
  apiKey?: string;
  /** Use Vertex AI instead of Gemini API */
  vertexai?: boolean;
  /**
   * Google Cloud project ID for Vertex AI. Falls back to GOOGLE_CLOUD_PROJECT, then
   * to the project of the Application Default Credentials (the metadata server
   * inside GCP), resolved on the first API call.
   */
  project?: string;
  /** Google Cloud location/region (default: SDK default, `global`) */
  location?: string;
  /**
   * API version passed to `GoogleGenAI`. Default on the Gemini API: `'v1beta'`
   * (keeps context caching, `-latest` aliases and preview models working), unless
   * GOOGLE_GENAI_API_VERSION is set. Default on Vertex: the SDK's (`v1beta1`).
   */
  apiVersion?: string;
  /** Authentication options for Vertex AI */
  googleAuthOptions?: GoogleAuthOptions;

  /** Billing labels for cost segmentation. Vertex AI only: the Gemini API rejects labels (400), so ak-gemini does not send them there. */
  labels?: Record<string, string>;

  /** Enable Google Search grounding (WARNING: Gemini 3+ bills $14 per 1k search queries after 5k free/month; 2.5 bills $35 per 1k prompts) */
  enableGrounding?: boolean;
  /** Google Search grounding configuration (searchTypes, excludeDomains, timeRangeFilter) */
  groundingConfig?: Record<string, any>;

  /** Cached content resource name to use for this session. While attached, requests omit systemInstruction, tools and toolConfig (the API rejects them alongside a cache); create the cache with createCache() so it carries them. */
  cachedContent?: string;

  /** Max retry attempts for 429 RESOURCE_EXHAUSTED and 503 UNAVAILABLE errors (default: 5) */
  resourceExhaustedRetries?: number;
  /** Initial backoff delay in ms for 429/503 retries, doubles each attempt (default: 1000) */
  resourceExhaustedDelay?: number;

  /** Run models.list() health check during init() (default: false) */
  healthCheck?: boolean;

  /** Service tier for generateContent (STANDARD | FLEX | PRIORITY). @google/genai 1.47+ */
  serviceTier?: ServiceTier;

  /** Surface server-side tool invocations (e.g. Google Search) in the response. @google/genai 1.46+ */
  includeServerSideToolInvocations?: boolean;

  /** Whether Google may store the request/response (`GenerateContentConfig.store`). Gemini API only; ignored on Vertex. */
  store?: boolean;
}

export interface TransformerOptions extends BaseGeminiOptions {
  /** Path to JSON file containing transformation examples */
  examplesFile?: string;
  /** Inline examples to seed the transformer */
  exampleData?: TransformationExample[];
  /** Key for source/input data in examples (default: 'PROMPT') */
  sourceKey?: string;
  /** Alias for sourceKey */
  promptKey?: string;
  /** Key for target/output data in examples (default: 'ANSWER') */
  targetKey?: string;
  /** Alias for targetKey */
  answerKey?: string;
  /** Key for context data in examples (default: 'CONTEXT') */
  contextKey?: string;
  /** Key for explanation data in examples (default: 'EXPLANATION') */
  explanationKey?: string;
  /** Key for system prompt overrides in examples (default: 'SYSTEM') */
  systemPromptKey?: string;
  /** Maximum retry attempts for validation failures (default: 3) */
  maxRetries?: number;
  /** Initial retry delay in milliseconds (default: 1000) */
  retryDelay?: number;
  /** Schema for validating model responses */
  responseSchema?: Object;
  /** If true, only JSON responses are allowed (default: true) */
  onlyJSON?: boolean;
  /** Global async validator function for response validation */
  asyncValidator?: AsyncValidatorFunction;
  /** Enable Google Search grounding (WARNING: Gemini 3+ bills $14 per 1k search queries after 5k free/month; 2.5 bills $35 per 1k prompts) */
  enableGrounding?: boolean;
  /** Additional grounding configuration */
  groundingConfig?: Record<string, any>;
}

export interface ChatOptions extends BaseGeminiOptions {
  // Chat uses base options only — no additional fields needed
}

export interface MessageOptions extends BaseGeminiOptions {
  /** Schema for structured output validation */
  responseSchema?: Object;
  /** MIME type for responses (e.g., 'application/json' for structured output) */
  responseMimeType?: string;
}

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' | 'SEMANTIC_SIMILARITY' | 'CLUSTERING' | 'CLASSIFICATION' | 'QUESTION_ANSWERING' | 'FACT_VERIFICATION';

export interface EmbeddingOptions extends BaseGeminiOptions {
  /** Embedding task type (affects how embeddings are optimized) */
  taskType?: EmbeddingTaskType;
  /** Title for the document being embedded (only with RETRIEVAL_DOCUMENT) */
  title?: string;
  /** Output dimensionality for the embedding vector */
  outputDimensionality?: number;
  /** Whether to auto-truncate long inputs (default: true). Vertex AI only; ignored with a warning on the Gemini API. */
  autoTruncate?: boolean;
}

export interface EmbedConfig {
  /** Override task type for this call */
  taskType?: EmbeddingTaskType;
  /** Override title for this call */
  title?: string;
  /** Override output dimensionality for this call */
  outputDimensionality?: number;
}

export interface EmbeddingResult {
  /** The embedding vector */
  values?: number[];
  /** Embedding statistics (Vertex AI) */
  statistics?: { tokenCount?: number; truncated?: boolean };
}

// ── ImageGenerator ───────────────────────────────────────────────────────────

/** Values documented by @google/genai 3.8. Support depends on the model; ak-gemini does not validate. */
export type ImageAspectRatio = '1:1' | '1:4' | '4:1' | '1:8' | '8:1' | '2:3' | '3:2' | '3:4' | '4:3' | '4:5' | '5:4' | '9:16' | '16:9' | '21:9';
/** `512`, `1K`-`8K`, or custom `<width>x<height>` pixels (custom sizes cannot be combined with `aspectRatio`). Support depends on the model. */
export type ImageSize = '512' | '1K' | '2K' | '4K' | '8K' | `${number}x${number}`;
/** `ImageConfig.background` (@google/genai 3.8). `TRANSPARENT` needs PNG output. */
export type ImageBackground = 'AUTO' | 'TRANSPARENT' | 'OPAQUE';
/**
 * `ImageConfig.task` (@google/genai 3.8). Model-dependent. `UPSCALE` returns one image per input image at
 * `imageSize` (2K/4K/8K) and rejects a text part: call `generate('', { inputImages })`. `SVG_LAYERING`
 * returns an `image/svg+xml` image followed by a PNG.
 */
export type ImageTask = 'UPSCALE' | 'SVG_LAYERING';
export type PersonGeneration = 'ALLOW_ALL' | 'ALLOW_ADULT' | 'ALLOW_NONE';

export interface ImageGeneratorOptions extends BaseGeminiOptions {
  /**
   * Sent as `thinkingConfig.thinkingLevel` (nothing else from thinkingConfig) on
   * gemini-nano-banana-3 and gemini-nano-banana-2.1 only. They accept minimal,
   * medium and high: `low` becomes medium, `xhigh`/`max` become high. Ignored with
   * a warning on other image models.
   */
  effort?: EffortLevel | null;
  /** Default aspect ratio for generated images */
  aspectRatio?: ImageAspectRatio;
  /** Default output resolution (see ImageSize; support depends on the model) */
  imageSize?: ImageSize;
  /** Default people-generation policy */
  personGeneration?: PersonGeneration;
  /** Default background mode. Model-dependent: gemini-nano-banana-3 honours it on both backends (Vertex since 2026-12-21); other models 400 or ignore it. */
  background?: ImageBackground;
  /** Default image task. Model-dependent, same limits as `background`. */
  task?: ImageTask;
  /** Include text output alongside images (default: false) */
  includeText?: boolean;
}

export interface ImageGenerateOptions {
  aspectRatio?: ImageAspectRatio;
  imageSize?: ImageSize;
  personGeneration?: PersonGeneration;
  background?: ImageBackground;
  task?: ImageTask;
  includeText?: boolean;
  /** Images to edit or compose. Base64 `{ data, mimeType }` objects (3.0.0) or any FileInput (path, URI, Buffer object). */
  inputImages?: Array<FileInput>;
}

export interface GeneratedImage {
  /** Base64-encoded image data */
  data: string;
  /** MIME type (e.g. "image/png") */
  mimeType: string;
}

export interface ImageGenerationResult {
  /** One or more generated images */
  images: GeneratedImage[];
  /** Optional text response (only when includeText: true) */
  text: string | null;
  /** Token usage */
  usage: UsageData | null;
}

/** Tool declaration in @google/genai FunctionDeclaration format */
export interface ToolDeclaration {
  name: string;
  description: string;
  parametersJsonSchema: {
    type: string;
    properties: Record<string, any>;
    required?: string[];
    [key: string]: any;
  };
}

export interface ToolAgentOptions extends BaseGeminiOptions {
  /** Tool declarations for the model */
  tools?: ToolDeclaration[];
  /** Function to execute tool calls: (toolName, args) => result */
  toolExecutor?: (toolName: string, args: Record<string, any>) => Promise<any>;
  /** Max tool-use loop iterations (default: 10) */
  maxToolRounds?: number;
  /** Step 1 of each tool call: notify only. Not awaited; a throw or rejection is logged and ignored. */
  onToolCall?: (toolName: string, args: Record<string, any>) => void | Promise<void>;
  /** Step 2 of each tool call: gate. Return false to deny; a throw also denies. */
  onBeforeExecution?: (toolName: string, args: Record<string, any>) => Promise<boolean> | boolean;
  /** Step 3 of each tool call: fires after the tool ran or was denied (result is then the denied result). Not awaited; a throw or rejection is logged and ignored. */
  onToolResult?: (toolName: string, args: Record<string, any>, result: any) => void | Promise<void>;
  /** Directory for tool-written files (pass-through for toolExecutor use) */
  writeDir?: string;
  /** Parallel tool execution: false = sequential, true = unlimited parallel, number = concurrency limit (default: true) */
  parallelToolCalls?: boolean | number;
}

export interface LocalDataEntry {
  /** Label shown to the model (e.g. "users", "config") */
  name: string;
  /** Any JSON-serializable value */
  data: any;
}

export interface RagAgentOptions extends BaseGeminiOptions {
  /** Paths to files uploaded via Google Files API (PDFs, images, audio, video) */
  remoteFiles?: string[];
  /** Paths to local text files read from disk (md, json, csv, yaml, txt) */
  localFiles?: string[];
  /** In-memory data objects to include as context */
  localData?: LocalDataEntry[];
}

export interface CodeAgentOptions extends BaseGeminiOptions {
  /** Working directory for code execution (default: process.cwd()) */
  workingDirectory?: string;
  /** Programming language for code execution: 'javascript' (default) or 'python' */
  language?: 'javascript' | 'python';
  /** Path to the Python binary (only used when language is 'python'; default: auto-detect python3/python) */
  pythonPath?: string;
  /** Max code execution loop iterations (default: 10) */
  maxRounds?: number;
  /** Per-execution timeout in milliseconds (default: 30000) */
  timeout?: number;
  /** Step 1 of each tool call (built-in or custom): notify only. Not awaited; a throw or rejection is logged and ignored. */
  onToolCall?: (toolName: string, args: Record<string, any>) => void | Promise<void>;
  /**
   * Step 2: gate before anything runs. Return false to deny; a throw also denies.
   * `content` is the code (execute_code, write_and_run_code, fix_code with execute), the command (run_bash),
   * or JSON.stringify(args) (custom tools). Not called for write_code, use_skill, or fix_code without execute.
   */
  onBeforeExecution?: (content: string, toolName: string, args?: Record<string, unknown>) => Promise<boolean> | boolean;
  /** Step 3: fires after the tool ran or was denied, with the ToolCallResult entry. Not awaited; a throw or rejection is logged and ignored. */
  onToolResult?: (toolName: string, args: Record<string, any>, result: ToolCallResult) => void | Promise<void>;
  /** Notification callback after code/bash execution */
  onCodeExecution?: (code: string, output: { stdout: string; stderr: string; exitCode: number }) => void;
  /** Files whose contents are included in the system prompt for project context */
  importantFiles?: string[];
  /** Directory for writing script files (default: '{workingDirectory}/tmp') */
  writeDir?: string;
  /** Keep script files on disk after execution (default: false) */
  keepArtifacts?: boolean;
  /** Instruct model to write JSDoc comments in generated code (default: false) */
  comments?: boolean;
  /** Max consecutive failed executions before stopping (default: 3) */
  maxRetries?: number;
  /** Paths to skill files (markdown) loaded dynamically via the use_skill tool */
  skills?: string[];
  /** Plain text environment overview appended to the system prompt — describe the project, stack, conventions, etc. */
  envOverview?: string;
  /** Custom tool declarations to add alongside built-in CodeAgent tools. Accepts Gemini, Claude, or OpenAI tool formats (auto-mapped). */
  tools?: Array<{
    name: string;
    description: string;
    parametersJsonSchema?: any;
    parameters?: any;
    input_schema?: any;
    inputSchema?: any;
  }>;
  /** Function to execute custom tool calls: (toolName, args) => result */
  toolExecutor?: (toolName: string, args: Record<string, any>) => Promise<any>;
}

export interface CodeExecution {
  /** The JavaScript code that was executed */
  code: string;
  /** Short slug describing the script's purpose */
  purpose?: string;
  /** stdout from the execution */
  output: string;
  /** stderr from the execution */
  stderr: string;
  /** Process exit code (0 = success) */
  exitCode: number;
}

export interface ToolCallResult {
  tool: 'write_code' | 'execute_code' | 'write_and_run_code' | 'fix_code' | 'run_bash' | 'use_skill' | string;
  code?: string;
  purpose?: string;
  language?: string;
  originalCode?: string;
  fixedCode?: string;
  explanation?: string;
  executed?: boolean;
  command?: string;
  skillName?: string;
  content?: string;
  found?: boolean;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  denied?: boolean;
  /** Custom tools: the arguments the model passed */
  args?: Record<string, any>;
  /** Custom tools: the toolExecutor return value */
  result?: any;
  /** Custom tools: error message when the tool threw or was denied */
  error?: string;
}

export interface CodeAgentResponse {
  /** The agent's final text response */
  text: string;
  /** Backward-compatible: only code executions (execute_code, write_and_run_code, fix_code with execute) */
  codeExecutions: CodeExecution[];
  /** All tool calls made during this chat turn */
  toolCalls: ToolCallResult[];
  /** Token usage data */
  usage: UsageData | null;
  /** Present only when the turn ended at maxRounds while the model still wanted tools: "Max tool rounds reached" */
  warning?: string;
}

export interface CodeAgentStreamEvent {
  type: 'text' | 'code' | 'output' | 'write' | 'fix' | 'bash' | 'skill' | 'tool' | 'done';
  text?: string;
  code?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  fullText?: string;
  codeExecutions?: CodeExecution[];
  toolCalls?: ToolCallResult[];
  usage?: UsageData | null;
  /** For 'done' events: "Agent was stopped", "Retry limit reached", or "Max tool rounds reached" when the last round still called tools */
  warning?: string;
  purpose?: string;
  language?: string;
  originalCode?: string;
  fixedCode?: string;
  explanation?: string;
  command?: string;
  skillName?: string;
  content?: string;
  found?: boolean;
  /** custom tool: tool name */
  toolName?: string;
  /** custom tool: arguments passed */
  args?: Record<string, any>;
  /** custom tool: result returned */
  result?: any;
  /** custom tool: error message (if failed) */
  error?: string;
  /** 'output' and 'tool' events: true when onBeforeExecution denied the call (absent otherwise) */
  denied?: boolean;
}

// ── Per-Message Options ──────────────────────────────────────────────────────

export interface SendOptions extends FilesOption {
  /** Per-message billing labels */
  labels?: Record<string, string>;
  /** Send without affecting chat history (Transformer only) */
  stateless?: boolean;
  /** Override max retries for this message */
  maxRetries?: number;
  /** Override retry delay for this message */
  retryDelay?: number;
  /** Override grounding setting for this message */
  enableGrounding?: boolean;
  /** Override grounding config for this message */
  groundingConfig?: Record<string, any>;
  /** @internal Used to restore grounding state after per-message override */
  _restoreGrounding?: () => Promise<void>;
  [key: string]: any;
}

// ── Response Types ───────────────────────────────────────────────────────────

export interface ChatResponse {
  /** The model's text response */
  text: string;
  /** Token usage data */
  usage: UsageData | null;
}

export interface ChatStreamEvent {
  type: 'text' | 'done';
  text?: string;
  fullText?: string;
  usage?: UsageData | null;
}

export interface MessageResponse {
  /** The model's text response */
  text: string;
  /** Parsed structured data (when responseSchema or responseMimeType is set) */
  data?: any;
  /** Token usage data */
  usage: UsageData | null;
}

export interface RagResponse {
  /** The model's text response */
  text: string;
  /** Token usage data */
  usage: UsageData | null;
}

export interface RagStreamEvent {
  type: 'text' | 'done';
  /** For 'text' events: the text chunk */
  text?: string;
  /** For 'done' events: complete accumulated text */
  fullText?: string;
  /** For 'done' events: token usage */
  usage?: UsageData | null;
}

export interface AgentResponse {
  /** The agent's final text response */
  text: string;
  /** All tool calls made during this interaction */
  toolCalls: Array<{ name: string; args: Record<string, any>; result: any }>;
  /** Token usage data */
  usage: UsageData | null;
  /** Present only when the turn ended at maxToolRounds while the model still wanted tools: "Max tool rounds reached" */
  warning?: string;
}

export interface AgentStreamEvent {
  type: 'text' | 'tool_call' | 'tool_result' | 'done';
  /** For 'text' events: the text chunk */
  text?: string;
  /** For 'tool_call' and 'tool_result' events */
  toolName?: string;
  /** For 'tool_call' events: the tool arguments */
  args?: Record<string, any>;
  /** For 'tool_result' events: the tool result */
  result?: any;
  /** For 'done' events: the complete accumulated text */
  fullText?: string;
  /** For 'done' events: token usage */
  usage?: UsageData | null;
  /** For 'done' events: "Agent was stopped", or "Max tool rounds reached" when the last round still called tools */
  warning?: string;
}

// ── Seed Options ─────────────────────────────────────────────────────────────

export interface SeedOptions {
  promptKey?: string;
  answerKey?: string;
  contextKey?: string;
  explanationKey?: string;
  systemPromptKey?: string;
  /** Model-turn format: 'json' wraps answers in a {data} envelope (Transformer protocol); 'text' stores ANSWER verbatim (prose agents like Chat). Default: 'json' */
  format?: 'json' | 'text';
}

// ── Class Declarations ───────────────────────────────────────────────────────

export declare class BaseGemini {
  constructor(options?: BaseGeminiOptions);

  modelName: string;
  systemPrompt: string | null | false;
  chatConfig: ChatConfig;
  genAIClient: any;
  chatSession: any;
  lastResponseMetadata: ResponseMetadata | null;
  exampleCount: number;
  labels: Record<string, string>;
  vertexai: boolean;
  enableGrounding: boolean;
  groundingConfig: Record<string, any>;
  cachedContent: string | null;
  serviceTier: ServiceTier | null;
  includeServerSideToolInvocations: boolean;
  /** API version passed to the client; undefined = SDK default. */
  apiVersion: string | undefined;
  store: boolean | undefined;
  /** Normalized `effort` option; null when unset. */
  effort: EffortLevel | null;

  init(force?: boolean): Promise<void>;
  seed(examples?: TransformationExample[], opts?: SeedOptions): Promise<any[]>;
  getHistory(curated?: boolean): any[];
  clearHistory(): Promise<void>;
  getLastUsage(): UsageData | null;
  estimate(nextPayload: Record<string, unknown> | string): Promise<{ inputTokens: number }>;
  estimateCost(nextPayload: Record<string, unknown> | string): Promise<{
    inputTokens: number;
    model: string;
    pricing: ResolvedPricing | null;
    estimatedInputCost: number | null;
    note: string;
  }>;

  /** @internal Resolves the Vertex project from ADC if needed and returns the client. */
  protected _ensureClient(): Promise<any>;
  /** @internal Validates the `effort` option; throws on an unknown level. */
  protected _normalizeEffort(effort?: string | null): EffortLevel | null;

  // Context Caching
  createCache(config?: CacheConfig): Promise<CachedContentInfo>;
  getCache(cacheName: string): Promise<CachedContentInfo>;
  listCaches(): Promise<CachedContentInfo[]>;
  updateCache(cacheName: string, config?: { ttl?: string; expireTime?: string }): Promise<CachedContentInfo>;
  /** Deletes a cache. If it is the attached cache, detaches it and rebuilds the chat session (history kept). */
  deleteCache(cacheName: string): Promise<void>;
  useCache(cacheName: string): Promise<void>;
}

export declare class Transformer extends BaseGemini {
  constructor(options?: TransformerOptions);

  promptKey: string;
  answerKey: string;
  contextKey: string;
  explanationKey: string;
  onlyJSON: boolean;
  asyncValidator: AsyncValidatorFunction | null;
  maxRetries: number;
  retryDelay: number;
  seed(examples?: TransformationExample[]): Promise<any[]>;
  send(payload: Record<string, unknown> | string, opts?: SendOptions, validatorFn?: AsyncValidatorFunction | null): Promise<Record<string, unknown>>;
  rawSend(payload: Record<string, unknown> | string, messageOptions?: { labels?: Record<string, string> } & FilesOption): Promise<Record<string, unknown>>;
  rebuild(lastPayload: Record<string, unknown>, serverError: string, messageOptions?: { labels?: Record<string, string> }): Promise<Record<string, unknown>>;
  reset(): Promise<void>;
  /** Changes the system prompt and rebuilds the chat session, keeping seeded examples and history. */
  updateSystemPrompt(newPrompt: string): Promise<void>;
}

export declare class Chat extends BaseGemini {
  constructor(options?: ChatOptions);

  send(message: string, opts?: { labels?: Record<string, string> } & FilesOption): Promise<ChatResponse>;
  stream(message: string, opts?: { labels?: Record<string, string> } & FilesOption): AsyncGenerator<ChatStreamEvent, void, unknown>;
}

export declare class Message extends BaseGemini {
  constructor(options?: MessageOptions);

  init(force?: boolean): Promise<void>;
  send(payload: Record<string, unknown> | string, opts?: { labels?: Record<string, string> } & FilesOption): Promise<MessageResponse>;
}

export declare class ToolAgent extends BaseGemini {
  constructor(options?: ToolAgentOptions);

  tools: ToolDeclaration[];
  toolExecutor: ((toolName: string, args: Record<string, any>) => Promise<any>) | null;
  maxToolRounds: number;
  onToolCall: ((toolName: string, args: Record<string, any>) => void | Promise<void>) | null;
  onBeforeExecution: ((toolName: string, args: Record<string, any>) => Promise<boolean> | boolean) | null;
  onToolResult: ((toolName: string, args: Record<string, any>, result: any) => void | Promise<void>) | null;
  /** Directory for tool-written files (pass-through for toolExecutor use) */
  writeDir: string | null;
  parallelToolCalls: boolean | number;

  chat(message: string, opts?: { labels?: Record<string, string> } & FilesOption): Promise<AgentResponse>;
  stream(message: string, opts?: { labels?: Record<string, string> } & FilesOption): AsyncGenerator<AgentStreamEvent, void, unknown>;
  /** Stop the agent before the next tool execution round */
  stop(): void;
}

export declare class RagAgent extends BaseGemini {
  constructor(options?: RagAgentOptions);

  /** Paths to files uploaded via Google Files API */
  remoteFiles: string[];
  /** Paths to local text files read from disk */
  localFiles: string[];
  /** In-memory data objects */
  localData: LocalDataEntry[];

  init(force?: boolean): Promise<void>;
  chat(message: string, opts?: { labels?: Record<string, string> } & FilesOption): Promise<RagResponse>;
  stream(message: string, opts?: { labels?: Record<string, string> } & FilesOption): AsyncGenerator<RagStreamEvent, void, unknown>;
  /** Add remote files uploaded via Files API (triggers reinitialize) */
  addRemoteFiles(paths: string[]): Promise<void>;
  /** Add local text files read from disk (triggers reinitialize) */
  addLocalFiles(paths: string[]): Promise<void>;
  /** Add in-memory data entries (triggers reinitialize) */
  addLocalData(entries: LocalDataEntry[]): Promise<void>;
  /** Returns metadata about all context sources */
  getContext(): {
    remoteFiles: Array<{ name: string; displayName: string; mimeType: string; sizeBytes: string; uri: string; originalPath: string }>;
    localFiles: Array<{ name: string; path: string; size: number }>;
    localData: Array<{ name: string; type: string }>;
  };
}

export declare class CodeAgent extends BaseGemini {
  constructor(options?: CodeAgentOptions);

  workingDirectory: string;
  language: 'javascript' | 'python';
  pythonPath: string | null;
  maxRounds: number;
  timeout: number;
  onToolCall: ((toolName: string, args: Record<string, any>) => void | Promise<void>) | null;
  onBeforeExecution: ((content: string, toolName: string, args?: Record<string, unknown>) => Promise<boolean> | boolean) | null;
  onToolResult: ((toolName: string, args: Record<string, any>, result: ToolCallResult) => void | Promise<void>) | null;
  onCodeExecution: ((code: string, output: { stdout: string; stderr: string; exitCode: number }) => void) | null;
  importantFiles: string[];
  writeDir: string;
  keepArtifacts: boolean;
  comments: boolean;
  maxRetries: number;
  skills: string[];
  envOverview: string;
  customTools: Array<{ name: string; description: string; parametersJsonSchema: any }>;
  toolExecutor: ((toolName: string, args: Record<string, any>) => Promise<any>) | null;

  init(force?: boolean): Promise<void>;
  chat(message: string, opts?: { labels?: Record<string, string> } & FilesOption): Promise<CodeAgentResponse>;
  stream(message: string, opts?: { labels?: Record<string, string> } & FilesOption): AsyncGenerator<CodeAgentStreamEvent, void, unknown>;
  dump(): Array<{ fileName: string; purpose: string | null; script: string; filePath: string | null; tool: string }>;
  stop(): void;
}

export declare class Embedding extends BaseGemini {
  constructor(options?: EmbeddingOptions);

  taskType: EmbeddingTaskType | null;
  title: string | null;
  outputDimensionality: number | null;
  autoTruncate: boolean;

  init(force?: boolean): Promise<void>;
  /** Embed a single text string */
  embed(text: string, config?: EmbedConfig): Promise<EmbeddingResult>;
  /** Embed multiple text strings in a single API call */
  embedBatch(texts: string[], config?: EmbedConfig): Promise<EmbeddingResult[]>;
  /** Compute cosine similarity between two embedding vectors (-1 to 1) */
  similarity(a: number[], b: number[]): number;
}

export declare class ImageGenerator extends BaseGemini {
  constructor(options?: ImageGeneratorOptions);

  aspectRatio: ImageAspectRatio | null;
  imageSize: ImageSize | null;
  personGeneration: PersonGeneration | null;
  background: ImageBackground | null;
  task: ImageTask | null;
  includeText: boolean;

  init(force?: boolean): Promise<void>;
  /** Generate one or more images from a text prompt. Supports optional reference images for editing. An empty prompt sends no text part (needed for `task: 'UPSCALE'`). */
  generate(prompt: string, opts?: ImageGenerateOptions): Promise<ImageGenerationResult>;
  /** Write generated images to disk (suffixes `_N` before extension if >1 image) */
  save(result: ImageGenerationResult, filePath: string): string[];
}

// ── FileAgent ────────────────────────────────────────────────────────────────

export interface FileAgentOptions extends BaseGeminiOptions {
  /**
   * Image model for .png/.jpg/.jpeg (default: 'gemini-nano-banana-2.1'). On the Gemini API a
   * .png write goes through the Interactions API (store: false), because generateContent
   * there returns JPEG only.
   */
  imageModel?: string;
  /** TTS model for .wav (default: 'gemini-3.8-flash-tts') */
  speechModel?: string;
  /** Default prebuilt voice for .wav (default: 'Kore') */
  voice?: string;
  /** Default speech language code (e.g. 'en-US') */
  languageCode?: string;
  aspectRatio?: ImageAspectRatio;
  imageSize?: ImageSize;
  personGeneration?: PersonGeneration;
  background?: ImageBackground;
}

/** One line of a multi-speaker .wav script. */
export interface SpeechTurn {
  /** Must match a `speakers[].speaker` name */
  speaker: string;
  text: string;
  /** Delivery instruction, e.g. 'excited, fast-paced' */
  style?: string;
}

export interface FileWriteOptions extends FilesOption {
  /** Output format (extension without the dot). Required unless `path` is given. */
  format?: string;
  /** Write here. The format comes from the extension. Parent folders are created; an existing file is overwritten. */
  path?: string;
  /** JSON Schema for `format: 'json'` */
  responseSchema?: Record<string, any>;
  /** Prebuilt voice for .wav */
  voice?: string;
  /** Speech language code for .wav */
  languageCode?: string;
  /** Multi-speaker .wav: voice per speaker. Pass the prompt as SpeechTurn[]. */
  speakers?: Array<{ speaker: string; voice: string }>;
  aspectRatio?: ImageAspectRatio;
  imageSize?: ImageSize;
  personGeneration?: PersonGeneration;
  background?: ImageBackground;
  /** Per-call billing labels (Vertex) */
  labels?: Record<string, string>;
}

export interface FileWriteResult {
  /** The file bytes */
  data: Buffer;
  mimeType: string;
  /** Format written (extension without the dot) */
  format: string;
  /** Path written, or null in bytes mode */
  path: string | null;
  /** Text output: the file text for text formats, any accompanying text otherwise */
  text: string | null;
  usage: UsageData;
}

export interface FileReadOptions {
  responseSchema?: Record<string, any>;
  responseMimeType?: string;
  labels?: Record<string, string>;
}

export declare class FileAgent extends BaseGemini {
  constructor(options?: FileAgentOptions);
  imageModel: string;
  speechModel: string;
  voice: string;
  languageCode: string | null;
  aspectRatio: ImageAspectRatio | null;
  imageSize: ImageSize | null;
  personGeneration: PersonGeneration | null;
  background: ImageBackground | null;
  init(force?: boolean): Promise<void>;
  /** Produce a file. Unsupported formats throw UnsupportedFormatError before any API call. */
  write(prompt: string | SpeechTurn[], opts: FileWriteOptions): Promise<FileWriteResult>;
  /** Read files with a prompt (one stateless call). */
  read(files: FileInput | FileInput[], prompt: string, opts?: FileReadOptions): Promise<{ text: string; data?: any; usage: UsageData }>;
}

/** Thrown when a file format cannot be read or written. */
export declare class UnsupportedFormatError extends Error {
  constructor(format: string, direction: 'read' | 'write', opts?: { vertexai?: boolean; who?: string });
  /** Extension without the dot ('' for none), or a MIME type */
  format: string;
  direction: 'read' | 'write';
  /** Every supported format for this direction and backend */
  supported: string[];
  backend: 'vertex' | 'gemini';
}

/** Extensions the strict `files` option reads (with the dot). */
export declare const READ_FORMATS: readonly string[];
/** Formats FileAgent writes, per kind; images depend on the backend. */
export declare const WRITE_FORMATS: {
  readonly text: readonly string[];
  readonly image: { readonly vertex: readonly string[]; readonly gemini: readonly string[] };
  readonly audio: readonly string[];
};
/** Flat list of formats FileAgent writes on one backend. */
export declare function writeFormatsFor(vertexai: boolean): string[];
/** Wrap 16-bit little-endian PCM in a 44-byte WAV header. */
export declare function pcmToWav(pcm: Buffer, fmt: { sampleRate: number; channels?: number; bitsPerSample?: number }): Buffer;

// ── Module Exports ───────────────────────────────────────────────────────────

export declare function extractJSON(text: string): any;
export declare function attemptJSONRecovery(text: string, maxAttempts?: number): any | null;
/** Validates a parsed value against a subset of JSON Schema. Returns error strings ([] means valid). */
export declare function validateSchema(data: any, schema: Record<string, any>, path?: string): string[];

/** Per-million-token pricing keyed by model id. */
export declare const MODEL_PRICING: Record<string, ModelPricing>;
/** ISO date the pricing table was last verified against Google's published rates. */
export declare const MODEL_PRICING_AS_OF: string;
/** Floating `-latest` alias → canonical model id, for pricing resolution. */
export declare const MODEL_ALIASES: Record<string, string>;
/** Per-model thinking support: accepted thinkingLevel values and whether thinkingBudget is accepted. */
export interface ThinkingCapability {
  pattern: RegExp;
  /** Accepted thinkingLevel values, lowest first; null = budget-only model. */
  levels: string[] | null;
  budget: boolean;
}
/** Measured per-model thinking support, first match wins. */
export declare const THINKING_CAPABILITIES: readonly ThinkingCapability[];
/** Regexes of models that support thinking (derived from THINKING_CAPABILITIES). */
export declare const THINKING_SUPPORTED_MODELS: readonly RegExp[];
/** Returns the THINKING_CAPABILITIES entry for a model, or null if unknown. */
export declare function thinkingCapabilities(modelName: string): ThinkingCapability | null;
/** Default generative model id. */
export declare const DEFAULT_MODEL: string;
/** API version ak-gemini pins on the Gemini API ('v1beta'). */
export declare const DEFAULT_GEMINI_API_VERSION: string;
/** Valid values for the `effort` option. */
export declare const EFFORT_LEVELS: readonly EffortLevel[];
/** Resolves pricing for a model id (follows -latest aliases). `null` means UNKNOWN, not free. */
export declare function resolvePricing(modelId: string | null | undefined, opts?: { at?: Date | string | number }): ResolvedPricing | null;
/**
 * Estimated USD cost from token counts. `null` means UNKNOWN, not free.
 * `cachedTokens` is a SUBSET of `promptTokens` (Gemini includes them) and is
 * subtracted before billing at the cached rate. Thinking tokens bill at the
 * output rate. Tier is selected from `promptTokens` vs 200k.
 */
export declare function computeCost(
  modelId: string | null | undefined,
  promptTokens: number,
  responseTokens: number,
  thoughtsTokens?: number,
  cachedTokens?: number,
  /** `at`: point in time for date-windowed promotional pricing (default: now). */
  opts?: { at?: Date | string | number }
): number | null;

declare const _default: {
  Transformer: typeof Transformer;
  Chat: typeof Chat;
  Message: typeof Message;
  ToolAgent: typeof ToolAgent;
  CodeAgent: typeof CodeAgent;
  RagAgent: typeof RagAgent;
  Embedding: typeof Embedding;
  ImageGenerator: typeof ImageGenerator;
  FileAgent: typeof FileAgent;
};

export default _default;
