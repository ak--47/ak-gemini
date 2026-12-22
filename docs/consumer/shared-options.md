# Shared options and methods

Every class extends `BaseGemini`. These constructor options and methods exist on all nine classes unless a class page says otherwise. Class-specific options live on each class page.

## Constructor options

| Option | Type | Default | Note |
|---|---|---|---|
| `modelName` | string | `'gemini-helium'` (3.3.0; was `'gemini-3.8-flash'`) | `Embedding`: `'gemini-embedding-001'`. `ImageGenerator`: `'gemini-nano-banana-2.1'`. See [models-and-effort.md](./models-and-effort.md) |
| `systemPrompt` | string \| null \| false | per class | `null` or `false` sends no system instruction. Defaults are listed on each class page |
| `apiKey` | string | `GEMINI_API_KEY` | Gemini API only. Missing and not Vertex: the constructor throws |
| `vertexai` | boolean | `false` | Use Vertex AI. See [auth.md](./auth.md) |
| `project` | string | `GOOGLE_CLOUD_PROJECT`, else discovered from ADC on the first call | Vertex only |
| `location` | string | `GOOGLE_CLOUD_LOCATION`, else the SDK default | Vertex only. Use `'global'` for the default model |
| `googleAuthOptions` | object | none | Passed to the SDK and to project discovery (`keyFilename`, `credentials`, ...) |
| `apiVersion` | string | Gemini API: `'v1beta'`; Vertex: SDK default | `GOOGLE_GENAI_API_VERSION` env also overrides the pin |
| `temperature` | number | `0.7` | Wins over `chatConfig.temperature` |
| `topP` | number | `0.95` | |
| `topK` | number | `64` | |
| `maxOutputTokens` | number \| null | `50000` | `null` sends no limit |
| `effort` | `'minimal'`\|`'low'`\|`'medium'`\|`'high'`\|`'xhigh'`\|`'max'` | none | Maps to `thinkingConfig.thinkingLevel`, clamped per model. Unknown value throws. See [models-and-effort.md](./models-and-effort.md) |
| `thinkingConfig` | object \| null | none (model default) | Raw SDK thinking config. `effort` wins over it |
| `chatConfig` | object | `{ temperature: 0.7, topP: 0.95, topK: 64, safetySettings }` | Raw SDK `GenerateContentConfig`, spread over the defaults |
| `enableGrounding` | boolean | `false` | Google Search grounding. Billed per query. See [grounding.md](./grounding.md) |
| `groundingConfig` | object | `{}` | Passed as the `googleSearch` tool config |
| `cachedContent` | string | none | Attach an existing cache by name. See [caching.md](./caching.md) |
| `labels` | `Record<string,string>` | `{}` | Billing labels. Vertex only; dropped on the Gemini API |
| `resourceExhaustedRetries` | number | `5` | Retries on 429, 503 and 529. `0` disables. See [errors-and-retries.md](./errors-and-retries.md) |
| `resourceExhaustedDelay` | number (ms) | `1000` | Backoff base: `delay * 2^attempt` plus up to 500 ms jitter |
| `healthCheck` | boolean | `false` | `init()` calls `models.list()` and throws on failure |
| `serviceTier` | `'STANDARD'`\|`'FLEX'`\|`'PRIORITY'` | none | Cost vs latency trade. The tier that served a call is `usage.serviceTier` |
| `includeServerSideToolInvocations` | boolean | `false` | With grounding, surface the server's search calls in the response. Gemini API and Vertex |
| `store` | boolean | none | Gemini API only; warned and ignored on Vertex |
| `logLevel` | `'trace'`\|`'debug'`\|`'info'`\|`'warn'`\|`'error'`\|`'fatal'`\|`'none'` | from `LOG_LEVEL`, then `NODE_ENV` | Sets the one shared logger for every instance |

Default safety settings: `HARM_CATEGORY_HARASSMENT` and `HARM_CATEGORY_DANGEROUS_CONTENT` at `BLOCK_NONE`. Override with `chatConfig.safetySettings`. `ImageGenerator` and the `FileAgent` image and speech routes send no `chatConfig` at all (no sampling, safety, or thinking settings).

Log level without `logLevel`: `LOG_LEVEL` wins; else `NODE_ENV=dev` gives `debug`, `test` gives `warn`, `prod*` gives `error`, anything else `info`. When `NODE_ENV !== 'production'`, logs go through `pino-pretty`.

## Methods on every class

| Method | Returns | Note |
|---|---|---|
| `init(force?)` | `Promise<void>` | Creates the client and (stateful classes) the chat session. Most methods call it for you; `Transformer.send()` does not |
| `seed(examples, opts?)` | `Promise<history[]>` | Few-shot examples as `{ PROMPT, ANSWER, CONTEXT?, EXPLANATION? }`. No-op on `Message`, `Embedding`, `ImageGenerator`, `FileAgent` |
| `getHistory(curated?)` | `any[]` | SDK `Content[]`. `[]` before `init()` and on stateless classes |
| `clearHistory()` | `Promise<void>` | New empty session. Transformer keeps its seeded examples |
| `getLastUsage()` | `UsageData \| null` | Usage of this instance's last call. See [usage-and-cost.md](./usage-and-cost.md) |
| `estimate(payload)` | `Promise<{ inputTokens }>` | Calls the API's `countTokens` on system prompt + history + payload. Throws on stateless classes |
| `estimateCost(payload)` | `Promise<{ inputTokens, model, pricing, estimatedInputCost, note }>` | Input cost only |
| `createCache(config?)` / `useCache(name)` / `getCache(name)` / `listCaches()` / `updateCache(name, { ttl?, expireTime? })` / `deleteCache(name)` | see [caching.md](./caching.md) | |

`seed()` options: `promptKey` (`'PROMPT'`), `answerKey` (`'ANSWER'`), `contextKey` (`'CONTEXT'`), `explanationKey` (`'EXPLANATION'`), `systemPromptKey` (`'SYSTEM'`; an example carrying it replaces the system prompt), `format` (`'json'` wraps answers as `{ data }`; `'text'` stores the answer verbatim; `Chat` defaults to `'text'`).

## Per-call options

The send methods of `Chat`, `Message`, `Transformer`, `ToolAgent`, `CodeAgent` and `RagAgent` accept `{ labels?, files? }` as their options argument. `FileAgent`, `ImageGenerator` and `Embedding` have their own shapes (see their pages). `files` attaches documents and media: see [files.md](./files.md). Transformer adds more: see [transformer.md](./transformer.md).
