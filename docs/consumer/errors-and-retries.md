# Errors and retries

## What is retried automatically

| Error | Retried? | Control |
|---|---|---|
| 429 `RESOURCE_EXHAUSTED` | yes | `resourceExhaustedRetries` (default `5`), `resourceExhaustedDelay` (default `1000` ms) |
| 503 `UNAVAILABLE` ("model is experiencing high demand") | yes, same budget | same options |
| 529 (overloaded) | yes, same budget | same options |
| 400, 403, 404, 500, network errors | no; thrown at once | |

Backoff: `resourceExhaustedDelay * 2^attempt` plus up to 500 ms jitter. With defaults the waits are about 1, 2, 4, 8 and 16 s, so a call can spend about 31 s retrying before it throws. Each retry logs a warning: `Rate limited (429). Retrying in 1234ms (attempt 1/5)...` or `Model unavailable (503). Retrying in ...` (`(529)` for a 529). Set `resourceExhaustedRetries: 0` to fail fast (for example in a request handler with its own timeout).

The SDK's own errors pass through unchanged. Read `err.status` for the HTTP code.

## Transformer validation retries (separate)

`Transformer.send()` also retries when the model's output fails your validator or is not JSON:

| Option | Default | Note |
|---|---|---|
| `maxRetries` | `3` | Extra attempts after the first. `0` is honoured (one attempt) |
| `retryDelay` | `1000` ms | Doubles each attempt. `0` is honoured |

Validator failure: the next attempt sends the failing output and the validator's message to `rebuild()`. Unparseable output: the next attempt re-sends the task with a JSON-format reminder. After the last attempt it throws:

```javascript
try {
  await t.send(payload);
} catch (err) {
  err.message;        // 'Transformation failed after 4 attempts. Last error: ...'
  err.cause;          // the last underlying error (validator error, or wrapped SDK error)
  err.cause?.cause;   // the SDK error, when the API call itself failed (err.cause.cause.status)
}
```

Each 429/503/529 inside an attempt is retried by the transport layer first; it does not use up a validation attempt.

## Agent limits

| Class | Option | Default | Effect at the limit |
|---|---|---|---|
| ToolAgent | `maxToolRounds` | `10` | If the model still asks for tools: `chat()` result and `done` carry `warning: 'Max tool rounds reached'`; `text` can be empty. `stream()` yields the final reply first |
| CodeAgent | `maxRounds` | `10` | same, `warning: 'Max tool rounds reached'` |
| CodeAgent | `maxRetries` | `3` consecutive failed executions | the model is told to stop and explain; `done` carries `warning: 'Retry limit reached'` (`chat()` has no warning) |
| CodeAgent | `timeout` | `30000` ms per execution | child process killed. `0` means no timeout |

A tool executor that throws does not fail the turn. The model receives `{ error: message }` as the tool result.

## Error types and messages

| Thrown | When | Extra fields |
|---|---|---|
| `UnsupportedFormatError` | unsupported `files` format; `FileAgent.write` format the backend cannot write | `format`, `direction` (`'read'`/`'write'`), `supported`, `backend` |
| `Error` with `err.uploaded` | a Files API upload or processing step failed | array of uploads made so far |
| `Error` with `err.raw` | `FileAgent.write` to `.json` got invalid JSON | the raw model text |
| `Missing Gemini API key...` | constructor, no key, not Vertex | |
| `Vertex AI requires a project ID and none could be found...` | first call on Vertex | |
| `<Class> initialization failed: ...` | `init()` with `healthCheck: true` | `err.cause` |
| `Invalid effort "x"...` | constructor | |
| `Chat session not initialized. Please call init() first.` | `Transformer.send()` before `init()`/`seed()` | |
| `Source and target keys cannot be the same...` | Transformer constructor | |
| `ToolAgent: tools provided without a toolExecutor...` (and the reverse) | ToolAgent constructor | |
| `... is stateless — ...` / `... does not support token estimation` | `estimate()` on Message, Embedding, ImageGenerator, FileAgent | |
| `Vectors must be non-null and have the same length` | `Embedding.similarity()` | |
| `gs:// URIs work only on Vertex AI ...` | `files` on the Gemini API | |
| `Inline files total N bytes ... over the Vertex inline limit ...` | `files` on Vertex | |
| `FileAgent: the image model returned no image ...` | `FileAgent.write` image route | |

Safety blocks are not errors on text classes: `text` comes back empty. `ImageGenerator.generate()` returns `images: []` and logs a warning.
