# CodeAgent

An agent that writes and runs JavaScript (or Python) and shell commands on the host, inside `workingDirectory`. It reads a file tree and package list of that directory at `init()` so its code fits the project.

Use it for: data analysis scripts, file transformations, repo chores, report generation, "figure it out with code" tasks in trusted environments.

Use something else for:
- calling your own functions with no code execution: [ToolAgent](./tool-agent.md)
- untrusted user input with no sandbox: do not expose CodeAgent. It runs code with your process's permissions and environment.

## Example

```javascript
import { CodeAgent } from 'ak-gemini';

const agent = new CodeAgent({
  workingDirectory: '/srv/reports',
  importantFiles: ['package.json'],
  timeout: 60_000,
  onBeforeExecution: async (content, toolName, args) => {
    if (toolName === 'run_bash' && /\brm\s+-rf\b/.test(content)) return false;  // deny
    return true;
  },
  onToolResult: (toolName, args, result) => audit.log({ toolName, exitCode: result.exitCode, denied: result.denied })
});

const r = await agent.chat('Count rows per region in data/sales.csv and print a table.');
r.text;             // final answer; r.warning only if the round limit cut the turn short
r.codeExecutions;   // [{ code, purpose, output, stderr, exitCode }]
r.toolCalls;        // every tool call, each with a `tool` field
agent.dump();       // [{ fileName, purpose, script, filePath, tool }]
```

## Built-in tools

| Tool | What it does | Gated by `onBeforeExecution` |
|---|---|---|
| `write_code` | returns code without running it | no |
| `execute_code` | runs given code | yes |
| `write_and_run_code` | writes and runs new code in one step | yes |
| `fix_code` | records original/fixed/explanation; runs the fix when `execute: true` | yes, when it runs |
| `run_bash` | runs a shell command (`bash -c`) in `workingDirectory` | yes |
| `use_skill` | loads a skill file by name; present only when `skills` is set | no |
| your `tools` | dispatched to `toolExecutor(toolName, args)` | yes; `content` is `JSON.stringify(args)` |

Every tool call, built-in or custom, runs one lifecycle:

1. `onToolCall(toolName, args)`: notify. Not awaited; a throw is logged.
2. `onBeforeExecution(content, toolName, args)`: gate, for the tools marked "yes". Return `false` **or throw** to deny.
3. The tool runs (skipped on denial).
4. `onToolResult(toolName, args, result)`: `result` is the `toolCalls` entry, also after a denial (`denied: true`). Not awaited; a throw is logged.

Since 3.2.0 custom tools pass through the gate. An `onBeforeExecution` that allows only some built-in tool names now also decides custom tools.

## Options

Shared options: [shared-options.md](./shared-options.md). Default `systemPrompt`: `''`; your text is appended to the built-in agent prompt.

| Option | Type | Default | Note |
|---|---|---|---|
| `workingDirectory` | string | `process.cwd()` | Where code and commands run |
| `language` | `'javascript'` \| `'python'` | `'javascript'` | JS runs as `.mjs` (ES modules, top-level await). Python runs in a venv at `{writeDir}/.venv` |
| `pythonPath` | string | auto-detect | Python 3 binary |
| `maxRounds` | number | `10` | Tool rounds per turn. `0` allowed |
| `timeout` | number (ms) | `30000` | Per execution. `0` = no timeout |
| `maxRetries` | number | `3` | Consecutive failed executions before the model is told to stop and explain |
| `onToolCall` | `(toolName, args) => void` | none | Lifecycle step 1 |
| `onBeforeExecution` | `async (content, toolName, args) => boolean` | none | Lifecycle step 2. `content`: the code, the command, or `JSON.stringify(args)` for custom tools |
| `onToolResult` | `(toolName, args, result) => void` | none | Lifecycle step 4 |
| `onCodeExecution` | `(code, { stdout, stderr, exitCode }) => void` | none | After each code or bash execution (not denials, not custom tools) |
| `importantFiles` | string[] | `[]` | File contents put in the system prompt (partial path match) |
| `writeDir` | string | `{workingDirectory}/tmp` | Where scripts are written |
| `keepArtifacts` | boolean | `false` | Keep script files after running |
| `comments` | boolean | `false` | Ask the model to comment its code (costs tokens) |
| `skills` | string[] | `[]` | Paths to markdown skill files; name from `name:` frontmatter or file name |
| `envOverview` | string | `''` | Extra environment description for the prompt |
| `tools` | `{ name, description, parametersJsonSchema \| parameters \| input_schema \| inputSchema }[]` | `[]` | Custom tools. Requires `toolExecutor` |
| `toolExecutor` | `async (toolName, args) => any` | none | For custom tools |

## Methods

| Method | Returns |
|---|---|
| `init(force?)` | loads skills, sets up Python, reads the file tree (up to 500 lines) and dependencies. Called on first `chat()`/`stream()` |
| `chat(message, { labels?, files? }?)` | `Promise<{ text, codeExecutions, toolCalls, usage, warning? }>` |
| `stream(message, { labels?, files? }?)` | async generator of events (below) |
| `dump()` | every script and command run so far |
| `stop()` | stops the loop and sends SIGTERM to a running child process |

Stream events:

```javascript
{ type: 'text', text }
{ type: 'write', code, purpose, language }
{ type: 'fix', originalCode, fixedCode, explanation }
{ type: 'bash', command }
{ type: 'code', code }                                  // before execute_code / write_and_run_code
{ type: 'output', code, stdout, stderr, exitCode, denied? }  // after any execution; denied: true when the gate denied it
{ type: 'skill', skillName, content, found }
{ type: 'tool', toolName, args, result, error, denied? } // custom tools
{ type: 'done', fullText, codeExecutions, toolCalls, usage, warning? }
// warning: 'Max tool rounds reached' | 'Retry limit reached' | 'Agent was stopped'
```

`bash` and `code` events fire before `onBeforeExecution`, so they also appear for calls the gate then denies.

`warning: 'Max tool rounds reached'` (on the `chat()` result and `done`) appears only when the model still asked for tools after the last allowed round. `'Retry limit reached'` and `'Agent was stopped'` appear only on `done`. At either limit, `stream()` yields the model's final reply (including its failure summary) before `done`.

## Gotchas

- Child processes inherit the full `process.env`, secrets included. Run CodeAgent with a trimmed environment or in a container.
- Output per execution is capped at 50,000 characters before it goes back to the model.
- `onBeforeExecution` receives `(content, toolName, args)`. ToolAgent's is `(toolName, args)`.
- `codeExecutions` lists only code runs (`execute_code`, `write_and_run_code`, executed `fix_code`). Use `toolCalls` for everything, including `run_bash`.
- For explicit caching, call `createCache()` after `init()`: it caches the system prompt `init()` builds. Before `init()` it caches only your `systemPrompt`.
