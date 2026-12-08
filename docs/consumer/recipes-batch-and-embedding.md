# Recipes: batch, extraction and embedding pipelines

Copy, then adjust prompts and models. Each recipe constructs instances once, at module scope. Web routes and CLI scripts: [recipes-web.md](./recipes-web.md).

## Batch an array with bounded concurrency

`Message` is safe to share across concurrent calls, and each result has its own `usage`.

```javascript
import { Message } from 'ak-gemini';

const tagger = new Message({
  systemPrompt: 'Return 1-3 topic tags for the review.',
  responseSchema: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } } }, required: ['tags'] }
});

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const results = await mapLimit(reviews, 8, async (review) => {
  try {
    const r = await tagger.send(review.text);
    return { id: review.id, tags: r.data?.tags ?? null, usage: r.usage };
  } catch (err) {
    return { id: review.id, error: err.message };   // keep going; report failures at the end
  }
});

const cost = results.reduce((s, r) => s + (r.usage?.estimatedCost ?? 0), 0);
const unpriced = results.some(r => r.usage && r.usage.estimatedCost === null);
console.log({ done: results.length, failed: results.filter(r => r.error).length, cost, unpriced });
```

429, 503 and 529 responses are retried per call. If many calls exhaust their retries, lower the concurrency.

## Structured JSON extraction with a schema

```javascript
import { Message, validateSchema } from 'ak-gemini';

const schema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    email: { type: 'string' },
    company: { type: 'string' },
    intent: { type: 'string', enum: ['buy', 'support', 'partnership', 'other'] }
  },
  required: ['name', 'email', 'intent']
};

const extractor = new Message({ systemPrompt: 'Extract the lead from the email.', responseSchema: schema });

export async function extractLead(emailBody) {
  const r = await extractor.send(emailBody);
  if (r.data === null) throw new Error('Model returned unparseable JSON');
  const errors = validateSchema(r.data, schema);
  if (errors.length) throw new Error(`Schema violations: ${errors.join('; ')}`);
  return r.data;
}
```

For example-driven mapping with automatic retry on validation failure, use [Transformer](./transformer.md) with `asyncValidator` instead.

## Embedding + another class

Rank with [Embedding](./embedding.md), then send only the best matches to a generative class. This keeps prompts small.

Shared helper:

```javascript
import { Embedding } from 'ak-gemini';

const docEmbedder = new Embedding({ taskType: 'RETRIEVAL_DOCUMENT' });
const queryEmbedder = new Embedding({ taskType: 'RETRIEVAL_QUERY' });

// Returns the k items whose text is closest to the query.
async function topK(items, vectors, query, k = 3) {
  const q = await queryEmbedder.embed(query);
  return vectors
    .map((v, i) => ({ item: items[i], score: docEmbedder.similarity(q.values, v.values) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map(r => r.item);
}
```

Pick documents for a [RagAgent](./rag-agent.md) instead of loading the whole library:

```javascript
import fs from 'node:fs/promises';
import { RagAgent } from 'ak-gemini';

const paths = ['./kb/auth.md', './kb/billing.md', './kb/api.md', './kb/faq.md'];
const texts = await Promise.all(paths.map(p => fs.readFile(p, 'utf8')));
const vectors = await docEmbedder.embedBatch(texts);

const question = 'How do I rotate my API keys?';
const best = await topK(paths, vectors, question, 2);
const rag = new RagAgent({ localFiles: best, systemPrompt: 'Answer only from the documents. Name the source file.' });
const { text } = await rag.chat(question);
```

Semantic search as a [ToolAgent](./tool-agent.md) tool:

```javascript
import { ToolAgent } from 'ak-gemini';

const articles = [{ title: 'SSO setup', body: 'To configure SAML SSO...' }, { title: 'Rate limits', body: 'Free tier: 100 req/min...' }];
const articleVectors = await docEmbedder.embedBatch(articles.map(a => a.body));

const agent = new ToolAgent({
  systemPrompt: 'You are a support agent. Search the knowledge base before you answer.',
  tools: [{
    name: 'search_kb',
    description: 'Find knowledge-base articles relevant to a query',
    parametersJsonSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }
  }],
  toolExecutor: async (toolName, args) => topK(articles, articleVectors, args.query, 3)
});
const { text } = await agent.chat('A customer asks how to set up single sign-on');
```

Choose few-shot examples per input for a [Transformer](./transformer.md):

```javascript
import { Embedding, Transformer } from 'ak-gemini';

const library = [
  { INPUT: { type: 'blog', title: 'AI News' }, OUTPUT: { slug: 'ai-news', category: 'tech' } },
  { INPUT: { type: 'recipe', title: 'Pasta' }, OUTPUT: { slug: 'pasta', category: 'food' } }
  // ... hundreds more
];
const sim = new Embedding({ taskType: 'SEMANTIC_SIMILARITY' });
const exampleVectors = await sim.embedBatch(library.map(e => JSON.stringify(e.INPUT)));

async function transform(input) {
  const v = await sim.embed(JSON.stringify(input));
  const examples = exampleVectors
    .map((ev, i) => ({ ex: library[i], score: sim.similarity(v.values, ev.values) }))
    .sort((a, b) => b.score - a.score).slice(0, 3).map(r => r.ex);
  const t = new Transformer({ promptKey: 'INPUT', answerKey: 'OUTPUT' });
  await t.seed(examples);
  return t.send(input);
}
```

On Vertex, remember the embedding location rule in [embedding.md](./embedding.md).
