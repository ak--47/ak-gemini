# Google Search grounding

The model searches Google and cites sources. Works on every text class via one constructor option.

```javascript
import { Chat } from 'ak-gemini';

const chat = new Chat({ enableGrounding: true });
const r = await chat.send('Who won the most recent Tour de France?');

for (const c of r.usage.groundingMetadata?.groundingChunks ?? []) {
  if (c.web) console.log(c.web.title, c.web.uri);
}
console.log(r.usage.groundingMetadata?.webSearchQueries);
```

**Cost.** Gemini 3+ bills $14 per 1,000 search queries after 5,000 free per month (Gemini 2.5: $35 per 1,000 grounded prompts). ak-gemini does not add this to `estimatedCost`.

## Options

| Option | Default | Note |
|---|---|---|
| `enableGrounding` | `false` | Adds `{ googleSearch: groundingConfig }` to the request tools |
| `groundingConfig` | `{}` | Passed to the SDK's `googleSearch` tool unchanged |
| `includeServerSideToolInvocations` | `false` | Surface the server's search calls in the response. Works on the Gemini API and Vertex |

SDK `googleSearch` fields differ by backend: `excludeDomains: ['reddit.com']` is Vertex only; `timeRangeFilter: { startTime, endTime }` is Gemini API only.

## With other features

- **ToolAgent / CodeAgent**: the search tool is merged with your function tools. The model can search and call your tools in one turn.
- **Transformer per call**: `t.send(payload, { enableGrounding: true, groundingConfig })` turns grounding on for one call. Seeded examples and history are kept. The instance setting is restored afterwards.
- **Message, stateless Transformer, FileAgent.read**: grounding applies to these one-shot calls too.
- **Caching**: while a cache is attached, request `tools` are not sent. See [caching.md](./caching.md).
- `groundingMetadata` is on `result.usage`, the stream `done` event's `usage`, and `getLastUsage()`.

Use grounding for current events, prices, recent releases and fact checks. Leave it off for tasks that need only the prompt: every grounded call can trigger billed searches.
