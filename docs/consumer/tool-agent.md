# ToolAgent

An agent that calls functions you provide. The model chooses a tool, ak-gemini runs your `toolExecutor`, sends the result back, and loops until the model answers in text or a limit is hit.

Use it for: support bots that look up orders, assistants that query your DB or APIs, any "do X with my system" feature.

Use something else for:
- the model writing and running code or shell commands: [CodeAgent](./code-agent.md)
- one fixed call with structured output: [Message](./message.md)

## Example

```javascript
import { ToolAgent } from 'ak-gemini';

const agent = new ToolAgent({
  systemPrompt: 'You are Acme support. Confirm before refunds.',
  tools: [
    {
      name: 'lookup_order',
      description: 'Look up an order by id',
      parametersJsonSchema: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] }
    },
    {
      name: 'issue_refund',
      description: 'Refund an order',
      parametersJsonSchema: {
        type: 'object',
        properties: { order_id: { type: 'string' }, amount: { type: 'number' } },
        required: ['order_id', 'amount']
      }
    }
  ],
  toolExecutor: async (name, args) => {
    if (name === 'lookup_order') return orders.get(args.order_id);
    if (name === 'issue_refund') return payments.refund(args);
    throw new Error(`Unknown tool ${name}`);
  },
  onBeforeExecution: async (name, args) => !(name === 'issue_refund' && args.amount > 100)
});

const r = await agent.chat('Refund order 42, it arrived broken.');
r.text;        // final answer
r.toolCalls;   // [{ name: 'lookup_order', args: {...}, result: {...} }, ...]
r.usage;       // summed over every round; usage.attempts = API round-trips
```

## Options

Shared options: [shared-options.md](./shared-options.md). Default `systemPrompt`: `'You are a helpful AI assistant.'`.

| Option | Type | Default | Note |
|---|---|---|---|
| `tools` | `{ name, description, parametersJsonSchema }[]` | `[]` | JSON Schema parameters. Requires `toolExecutor` |
| `toolExecutor` | `async (toolName, args) => any` | none | Requires `tools`. Return value goes to the model as `{ output: value }`. A throw sends `{ error: message }` instead |
| `maxToolRounds` | number | `10` | Tool round-trips per turn. `0` allowed |
| `parallelToolCalls` | `true` \| `false` \| number | `true` | `true`: run all calls of a round at once. `false`: one at a time. Number: concurrency cap |
| `onToolCall` | `(toolName, args) => void` | none | Step 1: notify. Not awaited; a throw is logged |
| `onBeforeExecution` | `async (toolName, args) => boolean` | none | Step 2: gate. Return `false` **or throw** to deny. The model gets `{ error: 'Execution denied by onBeforeExecution callback' }` |
| `onToolResult` | `(toolName, args, result) => void` | none | Step 3: after the tool ran or was denied (`result` is then the denial object). Not awaited; a throw is logged |
| `writeDir` | string | none | Stored; not used by ToolAgent |

Every tool call runs `onToolCall` → `onBeforeExecution` → `toolExecutor` (skipped on denial) → `onToolResult`. Tool mode is `AUTO`: the model may answer without calling a tool.

## Methods

| Method | Returns |
|---|---|
| `chat(message, { labels?, files? }?)` | `Promise<{ text, toolCalls: [{ name, args, result }], usage, warning? }>` |
| `stream(message, { labels?, files? }?)` | async generator of events (below) |
| `stop()` | stops before the next tool execution |

Stream events:

```javascript
{ type: 'text', text }
{ type: 'tool_call', toolName, args }
{ type: 'tool_result', toolName, result }
{ type: 'done', fullText, usage, warning? }   // warning: 'Max tool rounds reached' | 'Agent was stopped'
```

```javascript
for await (const ev of agent.stream('Where is order 42?')) {
  if (ev.type === 'text') res.write(ev.text);
  if (ev.type === 'tool_call') log.info({ tool: ev.toolName, args: ev.args });
  if (ev.type === 'done' && ev.warning) log.warn(ev.warning);
}
```

`warning: 'Max tool rounds reached'` appears on the `chat()` result and the `done` event only when the model still asked for tools after the last allowed round. A text answer at the limit is complete and carries no warning. `'Agent was stopped'` appears only on `done`. At the limit, `stream()` still reads and yields the model's final reply before `done`.

## Gotchas

- `onBeforeExecution` is the approval gate. It fails closed: a throw denies. Do the irreversible-action check there, not in `onToolCall`, which is not awaited.
- Use `onToolResult` for audit logs: it sees every result, including denials and `{ error }` results from a throwing executor.
- `stop()` can be called from inside a callback or from a timer. `chat()` then returns normally with no `warning`.
- When `chat()` returns `warning`, `text` may be empty. Raise `maxToolRounds` or check `toolCalls`.
- One instance is one conversation (history persists across `chat()` calls). Use one instance per user session.
- Grounding (`enableGrounding: true`) adds Google Search alongside your tools.
- With a cache attached, tools must be in the cache. See [caching.md](./caching.md).
