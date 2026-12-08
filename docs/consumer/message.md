# Message

Stateless one-off calls. Each `send()` is one `generateContent` request with no history. Safe to share one instance across concurrent requests; each result carries its own usage.

Use it for: classification, extraction, summarization, per-request generation in an API route, batch jobs over arrays.

Use something else for:
- conversations: [Chat](./chat.md)
- example-driven JSON mapping with validation and retry: [Transformer](./transformer.md)
- calling your functions: [ToolAgent](./tool-agent.md)

## Example: text

```javascript
import { Message } from 'ak-gemini';

const classifier = new Message({
  systemPrompt: 'Classify the sentiment as positive, negative or neutral. Reply with one word.',
  effort: 'low'
});

const r = await classifier.send('The checkout flow is broken again.');
r.text;                  // 'negative'
r.usage.estimatedCost;   // USD for this call only
```

## Example: structured JSON

```javascript
const extractor = new Message({
  systemPrompt: 'Extract the invoice fields.',
  responseSchema: {
    type: 'object',
    properties: {
      vendor: { type: 'string' },
      total: { type: 'number' },
      currency: { type: 'string', enum: ['USD', 'EUR', 'GBP'] }
    },
    required: ['vendor', 'total', 'currency']
  }
});

const r = await extractor.send('ACME Corp invoice, total due 1,240.50 EUR', { files: ['./invoice.pdf'] });
r.data;   // { vendor: 'ACME Corp', total: 1240.5, currency: 'EUR' }  or null if unparseable
r.text;   // the raw JSON string
```

## Options

Shared options: [shared-options.md](./shared-options.md). Default `systemPrompt`: none.

| Option | Type | Default | Note |
|---|---|---|---|
| `responseSchema` | object (OpenAPI-style schema) | none | Sent to the model. Sets `responseMimeType: 'application/json'` when you omit it. Not validated client-side |
| `responseMimeType` | string | none | `'application/json'` alone gives JSON mode without a schema and turns on `data` |

## Methods

| Method | Returns |
|---|---|
| `send(payload, { labels?, files? }?)` | `Promise<{ text, usage, data? }>` |

- `payload`: a string, or an object (sent as pretty JSON).
- `data`: present only when `responseSchema` or `responseMimeType: 'application/json'` is set. Parsed with `extractJSON`; `null` (with a warning) if parsing fails.
- `usage`: computed from this call's response, including `model` and `files`.

## Gotchas

- No `stream()`. Use [Chat](./chat.md) for streaming.
- `seed()` warns and does nothing; `getHistory()` returns `[]`; `estimate()` throws. For few-shot, put examples in `systemPrompt` or use [Transformer](./transformer.md).
- Check `r.data !== null` before use. If the shape matters, validate with `validateSchema(r.data, schema)` (returns `string[]` of errors).
- Construct the instance once (module scope), not per request. It holds no conversation, so reuse is free and safe.
