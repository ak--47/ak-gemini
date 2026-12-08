# ak-gemini consumer docs (3.2.0)

ak-gemini wraps Google's `@google/genai` SDK in nine task-shaped classes: JSON transformation, chat, one-off messages, tool-calling agents, a code-running agent, document Q&A, embeddings, image generation, and file read/write. Every class handles auth, retries on 429, 503 and 529, usage accounting and cost estimates. Read this page, pick a class, then read only that class's page and the topic pages it links.

## Install

```bash
npm install ak-gemini
```

Node `>=22`. ESM and CommonJS both work:

```javascript
import { Message, Chat, Transformer } from 'ak-gemini';   // ESM
const { Message } = require('ak-gemini');                  // CJS
```

## Auth in four lines

```javascript
new Message();                                   // Gemini API: reads GEMINI_API_KEY (or pass apiKey)
new Message({ vertexai: true, location: 'global' }); // Vertex: project from GOOGLE_CLOUD_PROJECT or ADC
```

A missing API key throws in the constructor. On Vertex, set `location: 'global'` (or `GOOGLE_CLOUD_LOCATION=global`): the default model `gemini-3.8-flash` returns 404 in `us-central1`. `Embedding` is the exception: its default model needs `us-central1` ([embedding.md](./embedding.md)). A `.env` file is loaded on import. Details: [auth.md](./auth.md).

## Pick a class

| Task | Class | Page |
|---|---|---|
| One prompt in, text or JSON out; no memory; high-volume or concurrent | `Message` | [message.md](./message.md) |
| Extract structured JSON with a schema | `Message` + `responseSchema` | [message.md](./message.md), [recipes-batch-and-embedding.md](./recipes-batch-and-embedding.md) |
| Map input JSON to output JSON from examples, with validation and retry | `Transformer` | [transformer.md](./transformer.md) |
| Multi-turn conversation with history | `Chat` | [chat.md](./chat.md) |
| Model calls your functions (DB lookup, API call, send email) | `ToolAgent` | [tool-agent.md](./tool-agent.md) |
| Model writes and runs JavaScript or Python, runs shell commands | `CodeAgent` | [code-agent.md](./code-agent.md) |
| Q&A over a fixed set of documents or in-memory data | `RagAgent` | [rag-agent.md](./rag-agent.md) |
| Vectors for search, clustering, similarity | `Embedding` | [embedding.md](./embedding.md) |
| Generate or edit images (base64 out) | `ImageGenerator` | [image-generator.md](./image-generator.md) |
| Produce a file (text, JSON, PNG/JPEG, WAV speech) or ask about files | `FileAgent` | [file-agent.md](./file-agent.md) |
| Attach a PDF, image, audio or video to any prompt | the `files` option | [files.md](./files.md) |
| Answers grounded in live Google Search | `enableGrounding: true` | [grounding.md](./grounding.md) |

## Rules agents get wrong

- `Transformer.send()` throws `Chat session not initialized` unless `init()` or `seed()` ran first. Every other class initializes itself.
- `Transformer.send()` returns the transformed object only. Read usage with `getLastUsage()`.
- Under concurrency, read the per-call `result.usage` from `Message`, `ImageGenerator` and `FileAgent`. On `Chat` and the agents, `result.usage` is a snapshot of instance state: give each concurrent conversation its own instance.
- `usage.estimatedCost === null` means the model is not in the price table. It does not mean free.
- `usage.cachedTokens` is a subset of `usage.promptTokens`. Do not add them together.
- `responseSchema` is sent to the model. ak-gemini does not validate the output against it. Validate with `validateSchema()` or a Transformer `asyncValidator`.
- `labels` work on Vertex only. The Gemini API rejects them, so ak-gemini drops them there.
- Gemini 4 models (`gemini-4-*`) have no explicit context caching. `createCache()` returns a 400. On `CodeAgent`, call `createCache()` after `init()`.
- `effort` is ignored (with a warning) on `gemini-2.5-*`. Use `thinkingConfig: { thinkingBudget }` there. An unknown `effort` value throws.
- Agent tool calls run `onToolCall` → `onBeforeExecution` → the tool → `onToolResult`. `onBeforeExecution` denies when it returns `false` or throws. ToolAgent calls it as `(toolName, args)`; CodeAgent as `(content, toolName, args)`, also for custom tools.
- An agent result has `warning: 'Max tool rounds reached'` only when the model still wanted tools at the round limit.
- `RagAgent.remoteFiles` uploads through the Files API, which Vertex does not have. On Vertex use `localFiles`, `localData`, or the per-call `files` option with `gs://` URIs.
- `seed()` does nothing on `Message`, `Embedding`, `ImageGenerator` and `FileAgent`. `estimate()` throws on those four.
- `Embedding` records no usage: `getLastUsage()` stays `null`.
- On the Gemini API, `FileAgent` writes images as `.jpg`/`.jpeg` only. `.png` throws `UnsupportedFormatError` unless `vertexai: true`.
- On Vertex, the default `Embedding` model (`gemini-embedding-001`) needs `location: 'us-central1'`; `global` returns 404. Or use `modelName: 'gemini-embedding-2'` with `global`.
- `logLevel` sets one shared logger. The last instance constructed wins for all instances.

## Page index

Classes:
[transformer.md](./transformer.md) ·
[chat.md](./chat.md) ·
[message.md](./message.md) ·
[tool-agent.md](./tool-agent.md) ·
[code-agent.md](./code-agent.md) ·
[rag-agent.md](./rag-agent.md) ·
[embedding.md](./embedding.md) ·
[image-generator.md](./image-generator.md) ·
[file-agent.md](./file-agent.md)

Topics:
[shared-options.md](./shared-options.md) (options and methods on every class) ·
[auth.md](./auth.md) ·
[models-and-effort.md](./models-and-effort.md) ·
[usage-and-cost.md](./usage-and-cost.md) ·
[caching.md](./caching.md) ·
[files.md](./files.md) ·
[grounding.md](./grounding.md) ·
[errors-and-retries.md](./errors-and-retries.md) ·
[recipes-web.md](./recipes-web.md) ·
[recipes-batch-and-embedding.md](./recipes-batch-and-embedding.md)

## Exports

```javascript
import {
  Transformer, Chat, Message, ToolAgent, CodeAgent, RagAgent, Embedding, ImageGenerator, FileAgent, BaseGemini,
  MODEL_PRICING, MODEL_PRICING_AS_OF, MODEL_ALIASES, EFFORT_LEVELS, THINKING_CAPABILITIES, THINKING_SUPPORTED_MODELS,
  thinkingCapabilities, DEFAULT_MODEL, DEFAULT_GEMINI_API_VERSION, resolvePricing, computeCost,
  log, ThinkingLevel, HarmCategory, HarmBlockThreshold,
  extractJSON, attemptJSONRecovery, validateSchema,
  UnsupportedFormatError, READ_FORMATS, WRITE_FORMATS, writeFormatsFor, pcmToWav
} from 'ak-gemini';

import AI from 'ak-gemini'; // default export: the nine classes only
new AI.Chat();
```

TypeScript types ship in `types.d.ts`.
