# RagAgent

Q&A over a fixed set of documents and data. At `init()` it loads every source into the first turn of the conversation, then answers questions against it. No vector store and no retrieval step: the whole context is sent with every question.

Use it for: "chat with these docs", support answers from a policy set, analysis of a JSON export, a handful of PDFs.

Use something else for:
- hundreds of documents: rank them with [Embedding](./embedding.md) first, then pass the top few to RagAgent (pattern below)
- a single question about a file: [Message](./message.md) with `files`, or [FileAgent.read](./file-agent.md)

## Example

```javascript
import { RagAgent } from 'ak-gemini';

const rag = new RagAgent({
  localFiles: ['./docs/refunds.md', './docs/shipping.md'],
  localData: [{ name: 'plans', data: await db.plans.findAll() }],
  systemPrompt: 'Answer only from the provided documents. Name the source.'
});

const r = await rag.chat('Can I return a sale item after 30 days?');
console.log(r.text, r.usage.promptTokens);

for await (const ev of rag.stream('And for international orders?')) {
  if (ev.type === 'text') process.stdout.write(ev.text);
}
```

## Options

Shared options: [shared-options.md](./shared-options.md). Default `systemPrompt`: answer from the provided documents and name the source.

| Option | Type | Default | Note |
|---|---|---|---|
| `localFiles` | string[] | `[]` | Read from disk as UTF-8 text. Any text file (md, json, csv, yaml, txt, code) |
| `localData` | `{ name, data }[]` | `[]` | In-memory values; non-strings are serialized as JSON |
| `remoteFiles` | string[] | `[]` | Uploaded through the Files API (PDF, images, audio, video). **Gemini API only**; fails on Vertex. Unknown types upload with a warning |

Choosing:

| Your content | Use |
|---|---|
| text files on disk | `localFiles` |
| DB rows, API responses, objects | `localData` |
| PDFs, images, audio, video on the Gemini API | `remoteFiles`, or `files` per call |
| PDFs, images on Vertex | `files` per call with paths (inline) or `gs://` URIs. See [files.md](./files.md) |

## Methods

| Method | Returns |
|---|---|
| `chat(message, { labels?, files? }?)` | `Promise<{ text, usage }>` |
| `stream(message, { labels?, files? }?)` | `{ type: 'text', text }` events, then `{ type: 'done', fullText, usage }` |
| `addLocalFiles(paths)` / `addLocalData(entries)` / `addRemoteFiles(paths)` | `Promise<void>`; rebuilds the context |
| `getContext()` | `{ remoteFiles: [{ name, displayName, mimeType, sizeBytes, uri, originalPath }], localFiles: [{ name, path, size }], localData: [{ name, type }] }` |

## Pattern: embed, select, answer

```javascript
import { Embedding, RagAgent } from 'ak-gemini';
import fs from 'node:fs/promises';

const docs = new Embedding({ taskType: 'RETRIEVAL_DOCUMENT' });
const query = new Embedding({ taskType: 'RETRIEVAL_QUERY' });

const vectors = await docs.embedBatch(await Promise.all(paths.map(p => fs.readFile(p, 'utf8'))));
const q = await query.embed(question);
const top = vectors
  .map((v, i) => ({ path: paths[i], score: docs.similarity(q.values, v.values) }))
  .sort((a, b) => b.score - a.score)
  .slice(0, 3)
  .map(x => x.path);

const answer = await new RagAgent({ localFiles: top }).chat(question);
```

## Gotchas

- Every question resends all documents. Cost per question scales with total context size. Watch `usage.promptTokens`.
- `add*()` calls rebuild the context from scratch: conversation history is dropped and every `remoteFiles` entry uploads again.
- Explicit caching does not include the documents automatically; they live in history. See [caching.md](./caching.md).
- One instance is one conversation. Do not share it across concurrent users.
