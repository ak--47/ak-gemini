# Base-class helpers and the agent tool loop

These protected helpers are the only correct way to do each job. A subclass
method that skips one has a bug, even if the happy path works. File map and
class hierarchy: [architecture.md](architecture.md). SDK traps:
[gotchas.md](gotchas.md).

## BaseGemini helpers

### `_ensureClient()`
Returns the `GoogleGenAI` client, creating it on first use. On Vertex with no
`project` and no `GOOGLE_CLOUD_PROJECT`, it discovers the project from
Application Default Credentials first, so `genAIClient` is `null` until then.
**Every method that calls the API awaits it first**, directly or as
`this._withRetry(async () => (await this._ensureClient()).models...)`.
`_createChatSession()` throws "Call init() first" when the client is not ready.

### `_withRetry(fn)`
Retries `fn` on 429 `RESOURCE_EXHAUSTED`, 503 `UNAVAILABLE` ("model is
experiencing high demand") and 529 (overloaded). Budget: `resourceExhaustedRetries`
(default 5, `0` disables) with delay `resourceExhaustedDelay * 2^attempt` plus
up to 500 ms jitter. Every other status throws at once. The SDK retries
nothing, because ak-gemini passes no `httpOptions.retryOptions`. A failed chat
send records no history turn, so a retry is safe. This is separate from
`Transformer`'s validation retries (`maxRetries`).

### `_resetUsage()` / `_accumulateUsage(response)`
Call `_resetUsage()` once at the top of any method that makes API calls. Call
`_accumulateUsage(response)` after **every** round-trip. Assigning
`_cumulativeUsage` from the final response reports only the last round of a
multi-round agent turn. `usage.attempts` means API round-trips.

### `_usageFromResponse(response, attempts, modelName)`
Builds a per-call usage object synchronously from one response. Stateless
classes return it as `result.usage`, so concurrent `send()` calls on one
instance each get their own numbers. `getLastUsage()` is last-call-wins.

### `_streamUsage()`
Per-round accumulator for streams: `track(chunk)` on every chunk, `commit()`
when the round's stream is exhausted. Grounding metadata can arrive on any
chunk; `track` keeps it. A `stream()` that skips this yields `usage: null` or
stale numbers.

### `_chunkTextParts(chunk)`
Returns every text part of a chunk and skips `thought` parts. Never index
`parts[0]`. Never make text and `functionCalls` exclusive with `else if`:
Gemini emits both in one chunk.

### `_streamRound(streamResponse)`
Async generator that consumes one streamed round in the agent classes. It
yields a `text` event per text part, tracks and commits the round's usage via
`_streamUsage()`, and returns `{ text, functionCalls }`. Reading the stream to
the end is also what makes the SDK record the turn in history. Use
`yield* this._streamRound(...)` for every `sendMessageStream()` in an agent
loop, including the last one after the round limit.

### `_getChatCreateOptions()` and `_getSendConfig(perMessageLabels)`
`_getChatCreateOptions()` builds the full `chats.create()` options: spread
`chatConfig`, Vertex-only `labels`, `cachedContent`, grounding merged into
`tools`. Subclasses override it to add their tools. With a cache attached it
strips the fields the API forbids beside `cachedContent` (see
[gotchas.md](gotchas.md#cached-content-forbids-tools-toolconfig-and-systeminstruction)).

`_requestTools()` returns the `tools` array a request carries with no cache
attached (subclass tools plus grounding). `createCache()` uses it as the
default for the cache's tools.

`_getSendConfig()` builds the per-message config for `sendMessage()` /
`sendMessageStream()`. It returns `undefined` when there is nothing to
override, so the SDK uses the session config. Otherwise it returns the full
create-time config with labels merged on top. Never pass a bare
`{ config: { labels } }`: the SDK replaces the session config with it.

### `_rebuildChatSession()`
Recreates the chat session from the current config and **keeps** its history
(seeded examples and conversation). Use it after a config change: system
prompt, grounding, `useCache()`, `deleteCache()`. `init(true)` starts an empty
session; calling it after a config change wipes seeded examples and leaves
`exampleCount` stale.

### `_buildUserParts(text, files, { stateful })`
The one path for the per-call `files` option on every send method. No files:
returns the text string unchanged, so a call without files sends the same
request as 3.0.0. With files it calls `toParts()` and records uploads in
`this._lastUploadedFiles` (surfaced as `getLastUsage().files`). Chat-session
classes pass `stateful: true`.

## Agent tool lifecycle

`ToolAgent` and `CodeAgent` run every tool call, built-in or custom, through
`_runToolCall(name, args)`, on both `chat()` and `stream()`:

1. `_notify('onToolCall', ...)`: not awaited; a sync throw or a rejection is
   logged at warn and never reaches the loop.
2. Gate: `onBeforeExecution`. `false` or a throw denies. ToolAgent calls
   `(name, args)` inside `_runToolCall`. CodeAgent calls `_gate(content, name,
   args)` inside the executing handlers (`_executeCode`, `_executeBash`, the
   custom-tool branch with `JSON.stringify(args)`); `write_code` and
   `use_skill` are not gated.
3. Run, or build the denial result.
4. `_notify('onToolResult', ...)` with the result (CodeAgent: the
   `ToolCallResult` entry), also after a denial.

`onCodeExecution` stays a CodeAgent-only hook after each code or bash run.
`warning: 'Max tool rounds reached'` is set only when the final response still
has function calls; a text answer at the limit is complete.
