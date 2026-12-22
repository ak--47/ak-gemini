# Prompt caching

Two kinds. Both show up as `usage.cachedTokens` and both are priced into `estimatedCost` at the `cachedInput` rate.

| | Explicit | Implicit |
|---|---|---|
| How | `createCache()` + `useCache()` (or `cachedContent`) | automatic; nothing to call |
| Models | Gemini 3.x and 2.5. **Not Gemini 4 or `gemini-helium`** (the default since 3.3.0): `createCache()` returns a 400 | wherever Google applies it. ak-gemini never turns it off: it does not send `cacheControl` |
| Guaranteed? | yes, until the TTL expires | no |
| Extra cost | storage per token-hour (not modelled by ak-gemini) | none |

## Measured 2026-12-08

~14,300-token system prompt, repeated calls.

| Model | Backend | Result |
|---|---|---|
| `gemini-3.8-flash`, explicit | Gemini API and Vertex `global` | promptTokens 14,302, cachedTokens 14,291, $0.00140 per call vs about $0.0110 uncached (8x cheaper) |
| `gemini-4-hydrogen`, explicit | both | 400 "Explicit caching is not supported" |
| `gemini-3.8-flash`, implicit | both | 0 cached tokens on 6 repeat calls |
| `gemini-4-hydrogen`, implicit | both | one run: about 12,250 cached tokens per call ($0.0028 vs $0.0221); another run: 0 |
| `gemini-helium`, explicit (2026-12-21) | Vertex: 400 "does not support explicit context caching"; Gemini API: 404 | |

For a dependable discount on a large repeated prefix, use explicit caching on a 3.x model: pass `modelName: 'gemini-3.8-flash'`, because the default model has no explicit caching. Treat implicit hits as a bonus.

## Explicit caching

```javascript
import { Chat } from 'ak-gemini';

const chat = new Chat({ systemPrompt: longPolicyText, location: 'global', vertexai: true });

const cache = await chat.createCache({ ttl: '3600s', displayName: 'policy-v3' });
await chat.useCache(cache.name);          // attach; history and seeded examples are kept

const r = await chat.send('Is a 45-day refund allowed?');
r.usage.cachedTokens;                     // most of the prompt
// later
await chat.deleteCache(cache.name);       // detaches and restores the system prompt
```

`createCache(config?)` fields: `model` (default: the instance's `modelName`), `ttl` (string ending in `s`, e.g. `'3600s'`), `displayName`, `contents` (SDK `Content[]` to cache, e.g. documents), `systemInstruction` (default: the system instruction requests carry, `chatConfig.systemInstruction`, else `systemPrompt`), `tools` (default: the instance's tools), `toolConfig`. It returns the cache resource (`name`, `model`, `expireTime`, `usageMetadata.totalTokenCount`, ...). It does not attach the cache.

Rules:
- The cache's `model` must match the instance's `modelName`.
- While a cache is attached, ak-gemini does **not** send `systemInstruction`, `tools` or `toolConfig` on requests. The API rejects them alongside a cache. Everything the model needs must be in the cache. `createCache()` copies the instance's system prompt and tools for you. When the instance has tools or grounding, ak-gemini logs one warning per instance about this.
- `useCache(name)` rebuilds the chat session and keeps its history, seeded examples and `exampleCount`. You can attach a cache mid-conversation.
- `cachedContent: 'cachedContents/...'` in the constructor attaches an existing cache at construction.
- `deleteCache(name)` on the attached cache detaches it and rebuilds the session, so the next send carries the system prompt again.
- `RagAgent` documents and seeded examples live in chat history, not in the cache. To cache documents, pass them in `contents`.
- `CodeAgent` builds its full system prompt in `init()`. Call `await agent.init()` before `createCache()` so the cache holds that prompt.
- `ImageGenerator` and the `FileAgent` image and speech routes ignore `cachedContent`.
- On the Gemini API, caching needs the `v1beta` API version, which ak-gemini pins by default. Setting `apiVersion: 'v1'` breaks `caches.*`.

Management:

```javascript
await chat.listCaches();                              // array of cache resources
await chat.getCache(name);
await chat.updateCache(name, { ttl: '7200s' });       // or { expireTime: '2026-12-31T00:00:00Z' }
await chat.deleteCache(name);
```

## Reading cache hits

```javascript
const { promptTokens, cachedTokens, estimatedCost } = r.usage;
const uncachedPrompt = promptTokens - cachedTokens;   // cachedTokens is INSIDE promptTokens
```
