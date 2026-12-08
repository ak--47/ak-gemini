# Usage and cost

## Where usage comes from

| Class | Per-call `result.usage` | Concurrency-safe? |
|---|---|---|
| `Message`, `ImageGenerator`, `FileAgent` | computed from that call's response | yes |
| `Chat`, `ToolAgent`, `CodeAgent`, `RagAgent` (`result.usage`, `done.usage`) | snapshot of instance state at return | only one call at a time per instance |
| `Transformer` | none; `send()` returns the object | call `getLastUsage()` after `send()` |
| `Embedding` | none; usage is not recorded | `getLastUsage()` stays `null` |

`getLastUsage()` reports the instance's last call. Two concurrent calls on one instance overwrite each other. For parallel work, use `Message` and sum `result.usage`, or one instance per worker.

## UsageData fields

```javascript
{
  promptTokens: 1200,        // input tokens, INCLUDING cachedTokens
  responseTokens: 300,
  thoughtsTokens: 0,         // thinking tokens, billed at the output rate
  cachedTokens: 0,           // subset of promptTokens served from a cache
  totalTokens: 1500,
  attempts: 1,               // API round-trips in this call (agents: one per tool round; Transformer: retries)
  modelVersion: 'gemini-3.8-flash',  // what the API says it ran
  requestedModel: 'gemini-3.8-flash',
  timestamp: 1765200000000,
  groundingMetadata: null,   // set when grounding is on
  modelStatus: null,         // e.g. 'DEPRECATED'; ak-gemini warns once
  trafficType: null,        // e.g. 'ON_DEMAND' on Vertex
  serviceTier: 'standard',   // tier that served the call; Gemini API only, null on Vertex
  estimatedCost: 0.00201,    // USD, or null when the model is unpriced
  files: []                  // Files API uploads made by this call
}
```

Per-call `result.usage` from `Message`, `ImageGenerator` and `FileAgent` also has `model`: the model that ran (for `FileAgent`, the text, image or speech model).

Multi-round turns (agent tool loops, Transformer retries) sum every round. `attempts` counts the round-trips.

## estimatedCost

- `null` means **unknown** (model not in `MODEL_PRICING`). It never means free.
- Prices the echoed `modelVersion` first (trailing build suffixes stripped), then falls back to `modelName`.
- Cached tokens are a **subset** of `promptTokens`: they are subtracted and re-billed at the `cachedInput` rate. Do not add `cachedTokens` to `promptTokens`. A model with no `cachedInput` rate bills cached tokens at the full input rate (an overestimate).
- Tiered models (`gemini-3.1-pro-preview`, `gemini-2.5-pro`) switch to the higher rate above 200,000 prompt tokens.
- Date-windowed intro rates apply automatically by today's date. `gemini-3.8-flash`, `3.7-flash`, `3.6-flash` bill at half rate through 2026-12-31.

Not modelled:
- Context-cache storage (per token-hour; about $1.00 per 1M tokens per hour on Flash, $4.50 on Pro).
- Image-output tokens: $30/M on `gemini-nano-banana-2.1`, $60/M on 3.1 Flash Image, $120/M on 3 Pro Image. `ImageGenerator` cost is understated. `gemini-nano-banana-3` has no published price, so its `estimatedCost` is `null`.
- Grounding search fees ($14 per 1,000 queries on Gemini 3+ after 5,000 free per month).
- The 10% surcharge on Vertex non-global endpoints, and Vertex intro credits.

TTS models are the exception for media: the speech model's `output` rate is the audio rate, so `FileAgent` `.wav` cost is modelled.

## Before a call

```javascript
const chat = new Chat();
await chat.estimate('How long is a piece of string?');
// { inputTokens: 21 }
await chat.estimateCost('How long is a piece of string?');
// { inputTokens: 21, model: 'gemini-3.8-flash', pricing: {...}, estimatedInputCost: 0.0000158, note: 'Cost is for input tokens only; output cost depends on response length' }
```

Both call the API's `countTokens` over system prompt + history + payload. They throw on `Message`, `Embedding`, `ImageGenerator`, `FileAgent`. `estimateCost()` ignores caching.

## Pricing helpers

```javascript
import { resolvePricing, computeCost, MODEL_PRICING_AS_OF } from 'ak-gemini';

resolvePricing('gemini-3.8-flash');
// { input: 0.75, output: 3.75, cachedInput: 0.075, intro: {...}, introUntil: '2026-12-31', tierThreshold: 200000, asOf: '2026-11-20' }
resolvePricing('gemini-3.8-flash', { at: '2027-02-01' }); // input 1.50 ...

computeCost('gemini-3.8-flash', promptTokens, responseTokens, thoughtsTokens, cachedTokens); // USD or null
computeCost('gemini-3.8-flash', 1e6, 0, 0, 0, { at: '2027-02-01' });                       // 1.5
```

Prices change. `MODEL_PRICING_AS_OF` is the date the table was last checked against Google's pricing page.
