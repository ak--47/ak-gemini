# Transformer

JSON in, JSON out, learned from examples. Validates each output with your function and retries with the error fed back to the model.

Use it for: ETL and record normalization, API response mapping, enrichment (tags, categories, scores), any mapping you can show with 2-10 examples.

Use something else for:
- one-off extraction with a fixed schema and no examples: [Message](./message.md) + `responseSchema`
- free text answers: [Chat](./chat.md) or [Message](./message.md)

## Example

```javascript
import { Transformer } from 'ak-gemini';

const t = new Transformer({
  sourceKey: 'INPUT',
  targetKey: 'OUTPUT',
  asyncValidator: async (out) => {
    if (!out.segment) throw new Error('Missing segment');
  }
});

await t.seed([   // required before send(): seed() or init()
  { INPUT: { age: 25, spending: 'high', interests: ['tech'] }, OUTPUT: { segment: 'young-affluent-tech', confidence: 0.9 } },
  { INPUT: { age: 55, spending: 'medium', interests: ['gardening'] }, OUTPUT: { segment: 'mature-lifestyle', confidence: 0.85 } }
]);

const out = await t.send({ age: 30, spending: 'low', interests: ['books'] });
// { segment: '...', confidence: 0.8 }
console.log(t.getLastUsage().estimatedCost);
```

## Options

Shared options: [shared-options.md](./shared-options.md). Default `systemPrompt`: a built-in "JSON transformation engine" prompt. `responseMimeType` is always `'application/json'`.

| Option | Type | Default | Note |
|---|---|---|---|
| `promptKey` / `sourceKey` | string | `'PROMPT'` | Input key in examples |
| `answerKey` / `targetKey` | string | `'ANSWER'` | Output key. Must differ from the input key (throws) |
| `contextKey` | string | `'CONTEXT'` | Optional per-example context |
| `explanationKey` | string | `'EXPLANATION'` | Optional per-example explanation |
| `systemPromptKey` | string | `'SYSTEM'` | An example with this key replaces the system prompt |
| `examplesFile` | string | none | Path to a JSON array of examples, loaded by `seed()` with no arguments |
| `exampleData` | array | none | Examples used by `seed()` with no arguments when no file is set |
| `asyncValidator` | `async (output) => void` | none | Throw to reject. The return value is ignored |
| `maxRetries` | number | `3` | Attempts after the first. `0` allowed |
| `retryDelay` | number (ms) | `1000` | Doubles per attempt. `0` allowed |
| `responseSchema` | object | none | Sent to the model as `responseSchema`. Not checked client-side |
| `onlyJSON` | boolean | `true` | Only changes the error message for unparseable output |

## Methods

| Method | Returns | Note |
|---|---|---|
| `seed(examples?)` | `Promise<history[]>` | Falls back to `examplesFile`, then `exampleData` |
| `send(payload, opts?, validator?)` | `Promise<object>` | Throws unless `init()` or `seed()` ran. Third argument overrides `asyncValidator` for this call |
| `rawSend(payload, { labels?, files? }?)` | `Promise<object>` | One call, no validation, no retry |
| `rebuild(lastPayload, serverError, { labels? }?)` | `Promise<object>` | Ask the model to fix a payload your code rejected |
| `clearHistory()` | `Promise<void>` | Drops conversation, keeps seeded examples |
| `reset()` | `Promise<void>` | Drops everything, examples included |
| `updateSystemPrompt(text)` | `Promise<void>` | New system prompt; seeded examples are kept. Throws on an empty string |

`send()` options:

| Option | Note |
|---|---|
| `stateless: true` | One `generateContent` call with the seeded examples but none of the conversation; nothing is added to history. Use for batch loops |
| `maxRetries`, `retryDelay` | Override the instance values for this call |
| `enableGrounding`, `groundingConfig` | Grounding for this call only. Examples and history are kept. Has no effect while a context cache is attached (tools are not sent with a cache) |
| `labels` | Vertex billing labels |
| `files` | See [files.md](./files.md). Resolved once; format errors are not retried |

`payload` may be an object (sent as pretty JSON), a string, a number or a boolean. If the model returns `{ data: ... }`, `send()` unwraps it.

## Patterns

Repair after a downstream failure:

```javascript
try {
  await db.insert(out);
} catch (err) {
  const fixed = await t.rebuild(out, err.message);
  await db.insert(fixed);
}
```

Batch, keeping history small:

```javascript
for (const rec of records) {
  const clean = await t.send(rec, { stateless: true });
  await db.insert(clean);
}
```

Validate against a JSON Schema client-side:

```javascript
import { validateSchema } from 'ak-gemini';
const t = new Transformer({
  responseSchema: schema,
  asyncValidator: async (out) => {
    const errors = validateSchema(out, schema);  // string[]
    if (errors.length) throw new Error(errors.join('; '));
  }
});
```

## Gotchas

- Default `send()` is stateful: every call adds a turn, so prompts grow. Use `stateless: true` for independent records, or `clearHistory()` between batches.
- Do not run concurrent stateful `send()`s on one instance. Stateless sends are safe to run in parallel, but `getLastUsage()` then reflects whichever finished last; use [Message](./message.md) if you need per-call usage.
- Failure throws `Transformation failed after N attempts. Last error: ...` with `err.cause`. See [errors-and-retries.md](./errors-and-retries.md).
- `usage.attempts` counts every attempt, including repairs.
