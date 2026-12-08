# Embedding

Text to vectors, plus a local cosine-similarity helper.

Use it for: semantic search, deduplication, clustering, choosing relevant documents or few-shot examples before another call. Code for the last three: [recipes-batch-and-embedding.md](./recipes-batch-and-embedding.md#embedding--another-class).

Use something else for: generating text, any question answering ([Message](./message.md), [RagAgent](./rag-agent.md)).

## Example

```javascript
import { Embedding } from 'ak-gemini';

const docEmbedder = new Embedding({ taskType: 'RETRIEVAL_DOCUMENT', outputDimensionality: 768 });
const queryEmbedder = new Embedding({ taskType: 'RETRIEVAL_QUERY', outputDimensionality: 768 });

const docVecs = await docEmbedder.embedBatch(['Reset your password from Settings.', 'Invoices are emailed monthly.']);
const q = await queryEmbedder.embed('how do I change my password?');

const scores = docVecs.map(d => docEmbedder.similarity(q.values, d.values));
// higher score = closer match; the first document wins here
```

## Options

Shared options: [shared-options.md](./shared-options.md). Default `modelName`: `'gemini-embedding-001'`. No system prompt.

**Vertex location differs from the generative models** (measured 2026-12-08): `gemini-embedding-001` is served from `us-central1` only (`global` and `us` return 404). `gemini-embedding-2` is served from `global` and `us` (`us-central1` returns 404). So on Vertex, either pass `location: 'us-central1'` to the default embedding model, or keep `location: 'global'` and set `modelName: 'gemini-embedding-2'`. The Gemini API (API key) has no location.

| Option | Type | Default | Note |
|---|---|---|---|
| `taskType` | `'RETRIEVAL_DOCUMENT'` \| `'RETRIEVAL_QUERY'` \| `'SEMANTIC_SIMILARITY'` \| `'CLUSTERING'` \| `'CLASSIFICATION'` \| `'QUESTION_ANSWERING'` \| `'FACT_VERIFICATION'` | none | Use `RETRIEVAL_DOCUMENT` for stored content and `RETRIEVAL_QUERY` for the search text |
| `title` | string | none | Document title; applies to `RETRIEVAL_DOCUMENT` |
| `outputDimensionality` | number | none (model default) | Smaller vectors save storage at some accuracy cost |
| `autoTruncate` | boolean | `true` | Vertex only. Not sent on the Gemini API (the SDK rejects it there) |

## Methods

| Method | Returns | Note |
|---|---|---|
| `embed(text, { taskType?, title?, outputDimensionality? }?)` | `Promise<{ values: number[], ... }>` | Per-call config overrides the constructor |
| `embedBatch(texts, config?)` | `Promise<Array<{ values: number[], ... }>>` | One API request for the whole array; results in input order |
| `similarity(a, b)` | number in `[-1, 1]` | Pure math, no API call. Throws when lengths differ; `0` for a zero vector |

Rough similarity bands: above 0.8 very similar, 0.5 to 0.8 related, below 0.5 different topics. Calibrate on your own data.

## Gotchas

- No usage tracking: `getLastUsage()` stays `null` and results carry no `usage`. Price is `$0.15` per 1M input tokens for `gemini-embedding-001` (`MODEL_PRICING`).
- Compare only vectors from the same model and the same `outputDimensionality`.
- `seed()`, `getHistory()`, `clearHistory()` do nothing; `estimate()` throws.
- `embedBatch()` sends every text in one request. Chunk very large arrays yourself.
