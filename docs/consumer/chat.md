# Chat

Multi-turn text conversation. The instance keeps the history and sends it with every turn.

Use it for: chatbots, assistants, interactive tutoring, any flow where turn N depends on turns 1..N-1.

Use something else for:
- independent prompts (classification, extraction, per-request generation): [Message](./message.md); no history cost, safe under concurrency
- calling your functions: [ToolAgent](./tool-agent.md)
- Q&A over documents: [RagAgent](./rag-agent.md)

## Example

```javascript
import { Chat } from 'ak-gemini';

const chat = new Chat({ systemPrompt: 'You are a concise JavaScript tutor.' });

const r1 = await chat.send('What is a closure?');
const r2 = await chat.send('Show one in 3 lines.');   // knows what "one" refers to
console.log(r2.text, r2.usage.estimatedCost);

for await (const ev of chat.stream('Now explain hoisting.')) {
  if (ev.type === 'text') process.stdout.write(ev.text);
  if (ev.type === 'done') console.log('\n', ev.usage.totalTokens);
}
```

## Options

No class-specific options. All options: [shared-options.md](./shared-options.md). Default `systemPrompt`: `'You are a helpful AI assistant.'`.

## Methods

| Method | Returns |
|---|---|
| `send(message, { labels?, files? }?)` | `Promise<{ text, usage }>` |
| `stream(message, { labels?, files? }?)` | async generator of `{ type: 'text', text }` then `{ type: 'done', fullText, usage }` |
| `seed(examples, opts?)` | few-shot pairs as `{ PROMPT, ANSWER }`; answers stored verbatim (`format: 'text'`) |
| `getHistory()` / `clearHistory()` | SDK history / start over (system prompt kept) |

`send()` and `stream()` initialize the session on first use.

Few-shot steering:

```javascript
const sql = new Chat({ systemPrompt: 'You are a SQL expert. Reply with SQL only.' });
await sql.seed([
  { PROMPT: 'Get all users', ANSWER: 'SELECT * FROM users;' },
  { PROMPT: 'Count orders by status', ANSWER: 'SELECT status, COUNT(*) FROM orders GROUP BY status;' }
]);
const r = await sql.send('Users who signed up in the last 7 days');
```

## Gotchas

- One instance is one conversation. In a server, keep one `Chat` per user session (for example in a `Map` keyed by session id). Do not share one instance across users or concurrent requests.
- Prompt tokens grow every turn because history is resent. Call `clearHistory()` or start a new instance when the topic changes.
- `result.usage` is the instance's usage after this call. It is exact only when calls on the instance do not overlap.
- No `data` field: Chat returns text. For JSON use [Message](./message.md) or [Transformer](./transformer.md).
