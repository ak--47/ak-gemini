# ak-gemini

A wrapper around Google's [`@google/genai`](https://www.npmjs.com/package/@google/genai)
SDK. Nine classes cover common Gemini tasks: JSON transformation, chat,
one-off messages, tool-using agents, a code-writing agent, document Q&A,
embeddings, image generation, and file read/write. All share one base class
that handles auth, retries on 429, 503 and 529, thinking config, token usage and
cost estimates.

```sh
npm install ak-gemini
```

Requires Node.js 22 or later. Ships ESM, CommonJS and TypeScript types.

## Auth

Gemini API: set an API key.

```sh
export GEMINI_API_KEY=your-key
```

Vertex AI: pass `vertexai: true`. The project comes from `project`,
`GOOGLE_CLOUD_PROJECT`, or Application Default Credentials.

```javascript
new Message({ vertexai: true, location: 'global' });
```

The default model, `gemini-3.8-flash`, is served on Vertex from `global` and
`us`, not `us-central1`. The default `Embedding` model, `gemini-embedding-001`,
is the reverse: `us-central1` only.

## Message: one stateless call

```javascript
import { Message } from 'ak-gemini';

const msg = new Message({
  systemPrompt: 'Extract the people and places as JSON.',
  responseSchema: {
    type: 'object',
    properties: {
      people: { type: 'array', items: { type: 'string' } },
      places: { type: 'array', items: { type: 'string' } }
    }
  }
});

const result = await msg.send('Alice flew from Paris to Tokyo to meet Bob.');
result.data;                // { people: ['Alice', 'Bob'], places: ['Paris', 'Tokyo'] }
result.usage.estimatedCost; // USD, or null when the model is not priced
```

## Transformer: JSON in, JSON out, from examples

```javascript
import { Transformer } from 'ak-gemini';

const t = new Transformer({ sourceKey: 'INPUT', targetKey: 'OUTPUT' });

await t.seed([
  { INPUT: { name: 'Alice' }, OUTPUT: { name: 'Alice', initials: 'A', length: 5 } },
  { INPUT: { name: 'Bob' },   OUTPUT: { name: 'Bob',   initials: 'B', length: 3 } }
]);

const out = await t.send({ name: 'Charlie' }, {}, async (o) => {
  if (o.length !== o.name.length) throw new Error('length is wrong');
});
// { name: 'Charlie', initials: 'C', length: 7 }
```

A validator that throws makes the Transformer ask the model to repair its
output and try again (3 retries by default).

## Classes

| Class | Use it for | Docs |
|---|---|---|
| `Transformer` | Few-shot JSON transformation with validation and retry | [transformer.md](docs/consumer/transformer.md) |
| `Chat` | Multi-turn text conversation with history | [chat.md](docs/consumer/chat.md) |
| `Message` | Stateless one-off calls, optional structured output | [message.md](docs/consumer/message.md) |
| `ToolAgent` | An agent loop over tools you provide | [tool-agent.md](docs/consumer/tool-agent.md) |
| `CodeAgent` | An agent that writes and runs JavaScript or Python, and runs shell commands | [code-agent.md](docs/consumer/code-agent.md) |
| `RagAgent` | Q&A over files and in-memory data placed in context | [rag-agent.md](docs/consumer/rag-agent.md) |
| `Embedding` | Vector embeddings and cosine similarity | [embedding.md](docs/consumer/embedding.md) |
| `ImageGenerator` | Image generation and editing (Nano Banana models) | [image-generator.md](docs/consumer/image-generator.md) |
| `FileAgent` | Write text, image or WAV files from a prompt; read files with a prompt | [file-agent.md](docs/consumer/file-agent.md) |

Import by name or through the default namespace:

```javascript
import { Chat, ToolAgent } from 'ak-gemini';
import AI from 'ak-gemini';            // AI.Chat, AI.ToolAgent, ...
const { Chat } = require('ak-gemini'); // CommonJS
```

The package also exports pricing helpers (`MODEL_PRICING`, `resolvePricing`,
`computeCost`), JSON helpers (`extractJSON`, `validateSchema`) and file
helpers (`UnsupportedFormatError`, `READ_FORMATS`, `WRITE_FORMATS`).

## Docs

- [docs/consumer/](docs/consumer/README.md): for coding agents that use
  ak-gemini in your app. Every class, option and gotcha. It also ships in
  `node_modules/ak-gemini/docs/consumer/`.
- [docs/maintainer/](docs/maintainer/): for contributors to ak-gemini.
  Architecture, testing, pricing audit, release checklist.
- [docs/history/](docs/history/): upgrade notes for older versions and the
  v1 to v2 migration guide.
- [CHANGELOG.md](CHANGELOG.md): changes per version.

## License

ISC
