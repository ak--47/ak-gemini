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
file under 160 lines, not counting the `ak-repo-setup` blocks; split a page rather than grow it.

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

## Scratch and tmp

`./plans/` holds specs and plans. `./scratch/` holds runnable probes.

- `./scratch/` is a gitignored, persistent folder for throwaway scripts that
  test or probe things: live API probes, repros, demos. Import the package as
  `../index.js` and run from the repo root (`node scratch/chat.mjs`) so dotenv
  finds `.env`.
- `./tmp/` is not for anything that must persist. `npm run prune` empties it,
  and CodeAgent writes its artifacts there by default.
- None of these folders ships to npm.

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

<!-- ak-repo-setup:plans v5 -->
## Plans

Specs and plans for work on this repo go in `plans/`, not in root files or an ad-hoc `docs/` folder. Research and raw material go in
`research/`. One file (`<yyyy-mm-dd>-<desc>.md`) or one folder per effort. Move it whole when its state changes.

- `plans/active/`: work in progress. Parked work stays here, with `Parked <yyyy-mm-dd>: waits for <what>` at the top.
- `plans/completed/`: shipped. First move each open item to `TODO.md`: nobody reads a completed plan for work.
- `plans/abandoned/`: stopped. Add one line at the top: the date and why.
- The folder is the state. The top of a plan says only what comes next. Correct it in the commit that does the work: a
  stale "not started" makes a later session build it again.
- Code names a plan by its name (`2026-01-02-x.md` section 3), never by its path: comments and test titles too. The path changes when
  the plan moves, and that edit to a source file deploys the service.
- `plans/` is local only (gitignored).
<!-- /ak-repo-setup:plans -->

<!-- ak-repo-setup:research v5 -->
## Research

`research/` at the repo root is local only: git ignores it, always. Make the folder when you need it.

- **Put here:** anything sensitive (customer data, quotes, revenue, Slack or call text), raw files and exports, research notes, and scratch work.
- **Keep out of git:** never `git add -f` a file from it, and never copy sensitive text from it into a commit, a PR, `MEMORY.md` or `TODO.md`.
- Research that leads to work on this repo: write the plan in `plans/`, with no sensitive text.
  Nothing tracked may depend on a file in `research/`: another clone does not have it.
<!-- /ak-repo-setup:research -->

<!-- ak-repo-setup:todo v5 -->
## TODO

[TODO.md](TODO.md) holds small tasks for later: each fits in one session and needs no plan. Newest first, one
`## <task> (<priority>; noted <yyyy-mm-dd>)` section each. Remove a task when it ships. A task that needs a spec
becomes a plan in `plans/active/`.
<!-- /ak-repo-setup:todo -->

<!-- ak-repo-setup:memory v5 -->
## Memory

[MEMORY.md](MEMORY.md) says why this repo is the way it is. Git says what changed. Never write the same thing in both.
For what shipped and when, read `git log`, merged PRs and releases, not `MEMORY.md`.

- **Add** a decision and its reason (who made it, what was rejected), or something learned that the code does not show (a
  measured fact, an outside limit, a dead end). Never secrets or customer data.
- **Never add** what shipped, a release, files changed, versions, PR lists or test counts. Most commits and releases need no entry.
- **Read it** before you change behavior a past decision set. Never `@`-import it.
- **A reversed decision**: add a new entry that says what it replaces. Move the old one to the archive.
- **It archives itself** at 5,000 words: move whole entries word for word, oldest first, into
  `memory-archive/YYYY-MM.md`, and never edit them there. Look there for early choices. Run `node scripts/check-memory-cap.mjs`
  before each commit.
<!-- /ak-repo-setup:memory -->

<!-- ak-repo-setup:guardrails v5 -->
## Guardrails

- No AI attribution in any commit, tag, PR, issue or release: no Co-Authored-By trailer for an AI tool, no
  "Generated with" footer. `.claude/hooks/block-ai-attribution.sh` blocks it, and `.claude/settings.json` turns
  Claude Code's attribution off.
- oxlint lints each JS or TS file an agent writes (`.claude/hooks/oxlint-on-edit.sh`). Fix what it reports.
  Repo rules and overrides go in `oxlint.config.ts`; ak-repo-setup never rewrites that file.
- The hook files in `.claude/hooks/` come from ak-repo-setup. Do not edit them here. Change them in ak-repo-setup,
  then run its apply in this repo.
<!-- /ak-repo-setup:guardrails -->
