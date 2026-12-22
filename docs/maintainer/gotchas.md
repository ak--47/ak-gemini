# Gotchas

SDK and API traps found by live measurement. Each one shipped a bug or nearly
did. Read the section for the area you are changing. Dates are when the fact
was measured; re-measure before you rely on an old one.

## A per-message config replaces the session config

`@google/genai` resolves a chat send as `config: params.config ?? this.config`.
A per-message config **replaces** the create-time session config. It does not
merge. Passing `{ config: { labels } }` to `sendMessage()` silently drops
`systemInstruction`, `responseSchema`, `responseMimeType`, `maxOutputTokens`,
`thinkingConfig`, `tools` and `cachedContent` for that request (the 2.6.2 bug).

Build every per-message config with `_getSendConfig()`. `Message` calls
`models.generateContent()` directly and builds the full config inline, so it
never had this bug.

## The Gemini API is pinned to `v1beta`

`@google/genai` 3.0 moved the Gemini API default to `v1`. On `v1`, `caches.*`,
`-latest` aliases and `-preview` models return 404 (2026-11-19). ak-gemini
pins `v1beta` (`DEFAULT_GEMINI_API_VERSION`) unless the caller passes
`apiVersion` or sets `GOOGLE_GENAI_API_VERSION`. Vertex keeps the SDK default
(`v1beta1`).

## Vertex finds its project from ADC, so the client is lazy

`vertexai: true` with no `project` and no `GOOGLE_CLOUD_PROJECT` does not
throw. `genAIClient` stays `null` until `_ensureClient()` discovers the
project through `google-auth-library` (env, credentials file, gcloud config,
then the GCE / Cloud Run metadata server). Any new method that touches
`this.genAIClient` without awaiting `_ensureClient()` works with an explicit
project and crashes on ADC-only deployments.

## Thinking config is per model

The API returns a 400 for a thinking level or budget the model does not accept
("Thinking level is unsupported", "Thinking budget is not supported for this
model"), measured on Vertex 2026-11-19. `THINKING_CAPABILITIES` in
`src/thinking.js` maps each model family to its accepted levels and whether it
takes a budget.

- `effort` maps to `thinkingConfig.thinkingLevel` and wins over an explicit
  `thinkingLevel` or `thinkingBudget`.
- A rejected level clamps to the nearest accepted one. `max` means the highest
  accepted level.
- `minimal` is a 400 on 3.7/3.8-flash and every Gemini 4 model. Nano Banana 3/2.1 take minimal, medium, high only.
- `xhigh` is native only on `gemini-helium`, `gemini-4-neon` and `gemini-4-hydrogen`.
- A model not in the table gets the config unchanged, except names matching
  `image|banana|tts|live|transcribe|embedding|omni`, which drop it.
- When Google ships a new model family, probe it and add a row. The 2.6/2.7
  rule "clamp `xhigh` to `high` everywhere" is gone.

## Gemini 4 limits

`gemini-4-carbon`, `-argon`, `-neon`, `-hydrogen`:

- Reject `thinkingBudget` with any value. ak-gemini translates a budget to a
  level and never sends it.
- Reject explicit context caching: `caches.create` returns 400 on both
  backends (2026-12-08). Implicit hits are sporadic; do not rely on them.
- Reject `minimal` effort; only neon and hydrogen accept `xhigh`.

## Vertex region: `global` or `us`, not `us-central1`

`gemini-helium` (the default model), 3.8-flash and all Gemini 4 models are served from
Vertex `global` and `us` only. `us-central1` returns 404. ak-gemini sends no
location unless the caller sets `location` or `GOOGLE_CLOUD_LOCATION`, so the
SDK default applies. `tests/auth-helper.js` defaults the live tests to `global`.

Embeddings are the exception (measured 2026-12-08): `gemini-embedding-001`
(the `Embedding` default) is served from `us-central1` only, and
`gemini-embedding-2` from `global` and `us` only. `tests/embedding.test.js`
pins `us-central1`.

## Cache-token math is the opposite of ak-claude

Gemini's `promptTokenCount` **includes** `cachedContentTokenCount`.
`computeCost()` subtracts cached tokens from the prompt count and bills them
at `cachedInput`. Anthropic's `input_tokens` excludes cache tokens, so
ak-claude adds them on top. Both `computeCost()` implementations carry a
comment saying so. Keep them separate. See [pricing.md](pricing.md).

## Cached content forbids tools, toolConfig and systemInstruction

With `cachedContent` set, Vertex returns 400: "Tool config, tools and system
instruction should not be set in the request when using cached content"
(2026-12-08). A cache carries its own system instruction and tools.

- `_getChatCreateOptions()` strips all three at request-build time. It never
  deletes them from `chatConfig`, so detaching the cache restores them. The
  older `useCache()` deleted `chatConfig.systemInstruction`, which was
  one-way.
- Because the request cannot carry tools, the cache must. `createCache()`
  defaults `tools` to the instance's request tools (`_requestTools()`,
  grounding included), `toolConfig` to `chatConfig.toolConfig`, and
  `systemInstruction` to `chatConfig.systemInstruction ?? systemPrompt`
  (CodeAgent's built prompt, after `init()`). It does not copy seeded history
  or RagAgent documents.
- `useCache()` and `deleteCache()` of the attached cache call
  `_rebuildChatSession()`, which keeps history and `exampleCount`.

Measured cache savings: `docs/consumer/caching.md`.

## Labels are Vertex-only

The Gemini API rejects `labels` with 400 "Unknown name labels" (live,
2026-12-08). ak-gemini sends labels only when `vertexai` is true, on every
path. On the Gemini API they are dropped without a warning. Any doc that says
labels work on both backends is wrong.

## The SDK records chat history only when a stream is consumed

`chat.sendMessageStream()` appends the user turn and the model turn to history
only after the caller drains the returned stream. A send whose stream is never
read leaves history ending on the previous turn, and its answer and usage are
lost. Before 3.2.0, the agent `stream()` methods sent tool results at the
round limit and never read the reply. Drain every `sendMessageStream()`.

A failed send (non-stream or stream) records no turn at all. That is why
`_withRetry` can retry a chat send safely.

## Approval gates fail closed

`onBeforeExecution` on ToolAgent and CodeAgent is a security gate. A throw from
the callback is a denial, the same as returning `false`. Before 3.2.0 a throw
was logged and the tool ran anyway, and CodeAgent custom tools skipped the
gate. Every new tool path goes through `_runToolCall()`
([helpers.md](helpers.md#agent-tool-lifecycle)).

## Numeric options use `??`, not `||`

`maxRetries`, `retryDelay`, `maxToolRounds`, `maxRounds` and `timeout` accept
`0`. With `||`, a caller's `0` became the default. Use `??` for every numeric
default.

## Wrapped errors keep the cause

When ak-gemini wraps an SDK error in its own message (Transformer retries,
`rebuild()`, the health check), it passes `{ cause: err }` so the caller can
read the original status. Keep that on any new wrapper.

## SDK 3.8 surface (measured 2026-12-08)

- `usage.serviceTier` is `'standard'` on the Gemini API and `null` on Vertex
  (Vertex reports `trafficType: 'ON_DEMAND'` instead).
- `includeServerSideToolInvocations` with grounding works on Vertex too.
- `background` / `task` work only on `gemini-nano-banana-3` (Gemini API); see
  [files.md](files.md#image-options-buildimageconfig).

## Smaller traps

- `Embedding` sends `autoTruncate` on Vertex only: the SDK throws when it is
  set on the Gemini API, so ak-gemini warns once and drops it there.
- `logLevel` mutates the one shared pino logger for every instance.
- `_is429Error` matches any message containing the substring `429`. Low-risk
  false positive, known and not fixed.
- `RagAgent.add*()` calls `init(true)`, which re-uploads every remote file and
  drops the conversation.
