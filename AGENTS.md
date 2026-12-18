# AGENTS.md

Guidance for coding agents that change ak-gemini itself.

## What this is

ak-gemini is an npm package that wraps Google's `@google/genai` SDK in nine
declarative classes: `Transformer`, `Chat`, `Message`, `ToolAgent`,
`CodeAgent`, `RagAgent`, `Embedding`, `ImageGenerator`, `FileAgent`. All
extend `BaseGemini` (`src/base.js`), which owns auth (Gemini API key or Vertex
AI with ADC), the chat session, thinking config, retry, usage and cost. ESM
source in `src/`, a generated CJS bundle (`index.cjs`), hand-written public
types (`types.d.ts`). It keeps a public API that matches its sibling
wrappers; before adding a public option, check `CLAUDE.md` in a sibling
checkout of ak-ai-wrappers, if present.

## Three audiences, three doc sets

| Audience | Reads | Location |
|---|---|---|
| Builders: agents changing ak-gemini | this file, then the maintainer docs | `AGENTS.md`, `docs/maintainer/` |
| Consumers: agents using ak-gemini in another app | per-class and topic pages; ships in the npm tarball | `docs/consumer/` (entry: `docs/consumer/README.md`) |
| Humans: people on GitHub or npm | overview, install, two examples, links | `README.md` |

Old upgrade notes live in `docs/history/`. Write each fact once, in the doc
set for the audience that needs it. Keep every page in `docs/consumer/` and
`docs/maintainer/` under 160 lines and ~2,000 tokens (bytes / 4), and this
file under 160 lines; split a page rather than grow it.

## Commands

```bash
npm run typecheck   # tsc --noEmit, then oxlint (type-aware + TS7 check)
npm run lint        # oxlint only;  npm run lint:fix applies safe fixes
npm run build:cjs   # regenerate index.cjs with esbuild
npm run test:offline  # memory cap check + the offline suites, free
npm test            # EVERY suite, including the paid live tier
```

Plain `npx jest` fails on ESM. Use the `node ... jest.js` form
([testing.md](docs/maintainer/testing.md) lists every script).

## Hard rules

- **Never run the live tests during development.** They call Vertex AI, cost
  money and take minutes. Verify with `npm run typecheck`, `npm run build:cjs`
  and the offline tier, which is free and safe any time. Run the live suite
  once per release ([testing.md](docs/maintainer/testing.md)).
- **Every method that calls the API awaits `this._ensureClient()` first.** On
  Vertex with ADC the client is `null` until the project is discovered.
- **Record usage with `_resetUsage()` once per method and
  `_accumulateUsage(response)` after every round-trip.** Streams use
  `_streamUsage()`. Assigning usage from the final response under-reports
  multi-round turns.
- **Build every per-message config with `_getSendConfig()`.** The SDK
  replaces the session config with a per-message config; a bare
  `{ config: { labels } }` drops the system prompt, schema and tools.
- **Wrap API calls in `_withRetry()`.** It retries 429, 503 and 529 only.
- **Drain every `sendMessageStream()` result**, in agents via
  `yield* this._streamRound(...)`. The SDK records history only when the
  stream is consumed.
- **Run every agent tool call through `_runToolCall()`.** It owns the
  `onToolCall` → `onBeforeExecution` → run → `onToolResult` lifecycle; a
  throwing gate denies.
- **Rebuild a live session with `_rebuildChatSession()`**, not `init(true)`,
  after a config change. `init(true)` drops history and seeded examples.
- **Keep `types.d.ts` and `docs/consumer/` in sync with the code.** Any change
  to an option, default, model, method or export updates both in the same
  change.
- New source files go in `src/`. The `exports` map exposes only `"."`, so
  files under `src/` are private.

The contract behind each helper is in
[helpers.md](docs/maintainer/helpers.md). The measured SDK traps
behind these rules are in [gotchas.md](docs/maintainer/gotchas.md).

## Linting and types

Run `npm run typecheck` before you call work done. It runs `tsc --noEmit` and
then `oxlint`.

- **oxlint runs type-aware rules and the TypeScript 7 type check**
  (`oxlint.config.ts`, `typeAware: true`, `typeCheck: true`) on every linted
  file. tsc stays because it covers the whole `tsconfig.json` project,
  including files oxlint ignores. `.claude/hooks/oxlint-on-edit.sh` lints each
  file Claude edits and reports findings back.
- **Fix the cause.** Do not add disable comments, `any`, `@ts-ignore` or
  `{Object}` to get past an error. A real defect found by lint gets a fix
  that names the defect.
- **TS7 reads JSDoc `{object}` as the real `object` type**, which has no
  properties. Describe the shape with a `@typedef` instead.
- Rules that are off carry their reasons (site count and why) in
  `oxlint.config.ts`. Read them before you turn one on or off. `types.d.ts`
  keeps its `any` and `Object` types: narrowing them can break a consumer's
  build.

## Planning & Artifacts

Specs, implementation plans, research notes, and working memory/context docs
live in `./plans/`. Write ALL new planning artifacts there, not as root-level
TODO/NOTES files or ad-hoc `docs/` subfolders.

- `./plans/` — active work (flat files, or one subfolder per larger effort:
  spec.md, handoff.md, research/, etc.)
- `./plans/completed/` — finished plans, moved here whole once shipped
- Other subfolders (`probes/`, `scripts/`, etc.) are fine per this repo's needs
- `./plans/` is gitignored (local-only) and never ships to npm.

## Scratch and tmp

`./plans/` holds specs and plans. `./scratch/` holds runnable probes.

- `./scratch/` is a gitignored, persistent folder for throwaway scripts that
  test or probe things: live API probes, repros, demos. Import the package as
  `../index.js` and run from the repo root (`node scratch/chat.mjs`) so dotenv
  finds `.env`.
- `./tmp/` is not for anything that must persist. `npm run prune` empties it,
  and CodeAgent writes its artifacts there by default.
- Neither folder ships to npm.

## Memory

**[MEMORY.md](MEMORY.md)** at the repo root is the running log of shipped
work and decisions. Newest first. Read it before you change behavior that a
past decision set, or when a task refers to earlier work. Update it every time
you ship: what shipped, what was decided, what broke and how it was fixed.
Open `memory-archive/` only when a task needs history older than the live file.

**MEMORY.md is capped at 5,000 words, and an entry is an index, not a
record** — date, what shipped or was decided, and a link to the spec,
deliverable, or plan carrying the real detail. Every agent that reads it pays
for its size, so a long entry means something didn't get written into the
right file. When the file passes 5,000 words, sweep it: promote anything
durable out of the entries about to leave, then move whole entries verbatim,
oldest first, into `memory-archive/YYYY-MM.md`. Archived entries are never
edited or rewritten — history moves, it doesn't get summarised.

`scripts/check-memory-cap.mjs` enforces the cap; it runs in
`npm run test:offline` (`npm run check:memory` alone).

## Doc map

Read the maintainer doc for the area before you change it.

| Doc | Read when |
|---|---|
| [docs/maintainer/architecture.md](docs/maintainer/architecture.md) | changing any class: file map, class hierarchy, CJS bundle |
| [docs/maintainer/helpers.md](docs/maintainer/helpers.md) | changing `BaseGemini` or an agent loop: protected helper contract, tool-call lifecycle |
| [docs/maintainer/files.md](docs/maintainer/files.md) | touching the `files` option, `FileAgent` or image options |
| [docs/maintainer/gotchas.md](docs/maintainer/gotchas.md) | touching config, caching, thinking, regions, labels, streams or retries |
| [docs/maintainer/testing.md](docs/maintainer/testing.md) | writing or running tests; live-suite env |
| [docs/maintainer/pricing.md](docs/maintainer/pricing.md) | adding a model or auditing `MODEL_PRICING` |
| [docs/maintainer/release.md](docs/maintainer/release.md) | publishing a version |
| [docs/consumer/README.md](docs/consumer/README.md) | checking what consumers are told, or updating it after an API change |
| `CHANGELOG.md` | finding when and why a behaviour changed |
