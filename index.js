/**
 * @fileoverview ak-gemini — wrappers on @google/genai.
 *
 * Docs for coding agents using this package in an app:
 *   node_modules/ak-gemini/docs/consumer/README.md
 *
 * Exports (classes):
 * - Transformer — JSON transformation via few-shot examples, validation, retry
 * - Chat — multi-turn text conversation
 * - Message — stateless one-off calls, optional structured output
 * - ToolAgent — agent loop over user-provided tools
 * - CodeAgent — agent that writes and runs code (6 built-in tools)
 * - RagAgent — Q&A over remote files, local files and in-memory data
 * - Embedding — vector embeddings
 * - ImageGenerator — image generation and editing
 * - FileAgent — write text/image/WAV files from a prompt; read files with a prompt
 * - BaseGemini — base class for custom wrappers
 *
 * @example
 * ```javascript
 * import { Transformer, Chat, Message, ToolAgent } from 'ak-gemini';
 * // or
 * import AI from 'ak-gemini';
 * const t = new AI.Transformer({ ... });
 * ```
 */

// ── Named Exports ──

export { default as Transformer } from './src/transformer.js';
export { default as Chat } from './src/chat.js';
export { default as Message } from './src/message.js';
export { default as ToolAgent } from './src/tool-agent.js';
export { default as CodeAgent } from './src/code-agent.js';
export { default as RagAgent } from './src/rag-agent.js';
export { default as Embedding } from './src/embedding.js';
export { default as ImageGenerator } from './src/image-generator.js';
export { default as FileAgent } from './src/file-agent.js';
export { default as BaseGemini } from './src/base.js';
export { MODEL_PRICING, MODEL_PRICING_AS_OF, MODEL_ALIASES, EFFORT_LEVELS, THINKING_CAPABILITIES, THINKING_SUPPORTED_MODELS, thinkingCapabilities, DEFAULT_MODEL, DEFAULT_GEMINI_API_VERSION, resolvePricing, computeCost } from './src/base.js';
export { default as log } from './src/logger.js';
export { ThinkingLevel, HarmCategory, HarmBlockThreshold } from '@google/genai';
export { extractJSON, attemptJSONRecovery, validateSchema } from './src/json-helpers.js';
export { UnsupportedFormatError, READ_FORMATS, WRITE_FORMATS, writeFormatsFor, pcmToWav } from './src/files.js';

// ── Default Export (namespace object) ──

import Transformer from './src/transformer.js';
import Chat from './src/chat.js';
import Message from './src/message.js';
import ToolAgent from './src/tool-agent.js';
import CodeAgent from './src/code-agent.js';
import RagAgent from './src/rag-agent.js';
import Embedding from './src/embedding.js';
import ImageGenerator from './src/image-generator.js';
import FileAgent from './src/file-agent.js';

export default { Transformer, Chat, Message, ToolAgent, CodeAgent, RagAgent, Embedding, ImageGenerator, FileAgent };
