# Recipes: web routes and scripts

Copy, then adjust prompts and models. Each recipe constructs instances once, at module scope. Batch jobs, schema extraction and embedding pipelines: [recipes-batch-and-embedding.md](./recipes-batch-and-embedding.md).

## Express API route (stateless)

```javascript
import express from 'express';
import { Message } from 'ak-gemini';

const classifier = new Message({
  systemPrompt: 'Classify the support ticket as billing, bug, feature or other. Reply with one word.',
  effort: 'low',
  resourceExhaustedRetries: 2          // fail faster than the default inside a request
});

const app = express();
app.use(express.json());

app.post('/classify', async (req, res) => {
  try {
    const r = await classifier.send(req.body.text);
    res.json({ label: r.text.trim(), costUsd: r.usage.estimatedCost });
  } catch (err) {
    res.status(err.status ?? 502).json({ error: err.message });
  }
});

app.listen(3000);
```

## Express chat with one Chat per session

```javascript
import { Chat } from 'ak-gemini';

const sessions = new Map();   // sessionId -> Chat; evict idle sessions in production

app.post('/chat/:id', async (req, res) => {
  let chat = sessions.get(req.params.id);
  if (!chat) sessions.set(req.params.id, chat = new Chat({ systemPrompt: 'You are Acme support.' }));

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  for await (const ev of chat.stream(req.body.message)) {
    if (ev.type === 'text') res.write(ev.text);
  }
  res.end();
});
```

## Next.js App Router route handler

```javascript
// app/api/summarize/route.js
import { Message } from 'ak-gemini';

export const runtime = 'nodejs';   // ak-gemini needs Node APIs (fs, child_process); not the Edge runtime

const summarizer = new Message({ systemPrompt: 'Summarize in 3 bullet points.' });

export async function POST(request) {
  const { text } = await request.json();
  const r = await summarizer.send(text);
  return Response.json({ summary: r.text, usage: r.usage });
}
```

Set `GEMINI_API_KEY` in the deployment environment, or `vertexai: true` plus ADC on GCP. Keep the key server-side.

## CLI script

```javascript
#!/usr/bin/env node
// summarize.mjs. Usage: node summarize.mjs report.pdf "What are the risks?"
import { Message } from 'ak-gemini';

const [file, question = 'Summarize this document.'] = process.argv.slice(2);
if (!file) { console.error('usage: summarize.mjs <file> [question]'); process.exit(1); }

const msg = new Message({ logLevel: 'warn' });
const r = await msg.send(question, { files: [file] });
console.log(r.text);
console.error(`tokens=${r.usage.totalTokens} cost=$${r.usage.estimatedCost?.toFixed(5) ?? 'unknown'}`);
```

