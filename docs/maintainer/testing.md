# Testing

Three tiers. The offline tier is free and safe any time. The live tier calls
Vertex AI (and the Gemini API, when a key exists) for real, costs a few cents,
and takes about 90 s. The e2e tier is the live tier plus slow multi-round
tests, and runs only on request.

Run jest through Node with VM modules. Plain `npx jest` fails on ESM:

```bash
node --no-warnings --experimental-vm-modules node_modules/jest/bin/jest.js <files>
```

## Scripts

| Script | Runs | Cost |
|---|---|---|
| `npm run test:offline` | The six offline suites | Free |
| `npm run coverage:offline` | The six offline suites, with coverage | Free |
| `npm run test:live` | The ten live suites, e2e tests skipped | Paid |
| `npm test` | Every suite (offline + live), e2e tests skipped | Paid |
| `npm run test:e2e` | Every suite with `AKG_E2E=1`, nothing skipped | Paid, slowest |
| `npm run coverage` | Every suite with coverage, e2e tests skipped | Paid |

Put file paths **before** any array flag such as `--coverageReporters`. Jest
reads every word after an array flag as another value, so
`--coverageReporters=text tests/a.test.js` drops the file filter and runs
**every** suite, live ones included.

## Offline tier (free)

These suites stub the SDK client on the instance or test pure functions. They
make no network calls.

| File | Covers |
|---|---|
| `tests/consumer-fixes.test.js` | Regression fixes from 2.5.0 onward: usage and cost, pricing table, effort and thinking capabilities, per-message labels config, the 2.7.0 defect sweep, 3.0.0 defaults and ADC, 429/503 retry |
| `tests/files.test.js` | `files.js` primitives: formats, `toParts()`, inline total, WAV helpers, the per-call `files` option, `RagAgent.remoteFiles`, `ImageGenerator.inputImages` |
| `tests/json-helpers.test.js` | `extractJSON`, `attemptJSONRecovery`, `isJSON` |
| `tests/seed-format.test.js` | `seed()` model-turn format and top-level sampling options |
| `tests/hardening-3.1.1.test.js` | 3.2.0 audit fixes C1, C3-C8 and D1-D4 (cache history, cache system prompt, max-rounds warning, tool-call lifecycle), using the real SDK `Chat` with stubbed `models.*` |
| `tests/coverage-gaps.test.js` | Behaviours the live tier alone used to cover: Transformer retry exhaustion and backoff, example sources, history lifecycle, payload types; Embedding calls and `similarity()`; Message unparseable structured output; RagAgent local context and `stream()`; `ImageGenerator.save()`; CodeAgent script execution (exit codes, timeout, truncation, artifacts), skills, `pythonPath`; base history guards and cache CRUD |

Run them after every change with `npm run test:offline`. A new offline suite
must not import `tests/auth-helper.js`; that import is what makes a suite live.
Add every new offline suite to `test:offline` and `coverage:offline` in
`package.json`.

## Live tier (paid)

Every file that imports `tests/auth-helper.js`: `base`, `chat`, `message`,
`transformer`, `tool-agent`, `code-agent`, `rag-agent`, `embedding`,
`image-generator`, `file-agent`.

- **Never run the live tier during development.** Use `npm run typecheck`,
  `npm run build:cjs` and the offline tier. Run the live tier once, at the end
  of a release round.
- One live file at a time is acceptable when you change that class and the
  offline tier cannot cover it.
- `image-generator` and `file-agent` bill image output ($30/M tokens on
  nano-banana-2.1) and TTS audio. They are the most expensive files, and hold
  the slowest single calls (about 13 s each).
- 429 and 503 errors make the suite flaky. Wait and re-run the failed file.
- Timeout is 30 s per test (`jest.config.js`). Jest runs files in parallel, so
  the whole tier takes about 90 s.

### E2E flag

`tests/auth-helper.js` exports `itE2E` and `describeE2E`. They run only when
`AKG_E2E` is set (`npm run test:e2e`), and skip otherwise. Use them for a test
that takes more than 20 s, or for an end-to-end flow that chains several
multi-round agent turns. Put the reason in the test name, for example
`(e2e: 3+ sequential sends, ~27s)`.

The e2e tests today, which are the only skips in a normal live run:

| File | Test |
|---|---|
| `transformer.test.js` | `should throw after max retries exhausted (e2e: 2 sends + rebuild, ~11s)` |
| `transformer.test.js` | `should use exponential backoff (e2e: 3+ sequential sends, ~27s)` |
| `code-agent.test.js` | `should accumulate across multiple chat calls (e2e: two multi-round agent turns that execute code)` |

`coverage-gaps.test.js` G1 covers the retry and backoff logic of the two
Transformer tests offline.

### Environment

The live tier runs on Vertex AI by default.

- `.env` at the repo root with `GOOGLE_CLOUD_PROJECT=<project>` and
  `GOOGLE_CLOUD_LOCATION=global`.
- Application Default Credentials: `gcloud auth application-default login`.
- `tests/auth-helper.js` reads the vars at load, then deletes
  `GEMINI_API_KEY`, `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION` from
  `process.env`, so every test passes auth explicitly via `BASE_OPTIONS`
  (Vertex) or `API_KEY_OPTIONS` (Gemini API).
- Use `global` (or `us`). The default model `gemini-3.8-flash` returns 404 on
  `us-central1`.

### Gemini API key

Some behaviour exists only on the Gemini API: API-key auth and the Files API
(`RagAgent.remoteFiles`, the upload path of the `files` option). Vertex has
no Files API.

- Put `GEMINI_API_KEY=<key>` in `.env`. `auth-helper.js` captures it before it
  deletes it, and exports it as `GEMINI_API_KEY_FOR_TESTS`, with `HAS_API_KEY`
  and `API_KEY_OPTIONS`.
- Use `describeIfApiKey` / `itIfApiKey` for a test that needs a real key. With
  no key, the test skips, and its name says `needs GEMINI_API_KEY in .env`.
- A test that checks only a constructor error (missing or empty key) needs no
  key and runs always. A test that checks a rejected key uses a fake key with
  `healthCheck: true`, and also runs always.
- The startup line `[auth-helper] ...` says whether the key is present and
  whether e2e is on.

## Coverage

`collectCoverageFrom` in `jest.config.js` is `src/**/*.js`, so every library
file appears in the table, also a file no test loads.

```bash
npm run coverage:offline                                     # text table + ./coverage/
npm run coverage:offline -- --coverageReporters=text-summary # totals only
```

- Read `% Lines` and `% Branch` per file. `Uncovered Line #s` points at the
  code; map it to a behaviour before you write a test.
- The offline number is the one to track. It is free to re-measure, and a
  behaviour covered only by the live tier is untested in practice.
- Measured 2026-12-08: offline 88.3 % lines / 76.6 % branches; all suites
  (live + offline) 93.1 % lines / 83.2 % branches.
- Lowest offline files: `code-agent.js` (the tool-loop paths need live model
  turns or scripted `functionCall` responses) and `tool-agent.js`.
- `./coverage/` holds the HTML report (`coverage/lcov-report/index.html`).

## Probes and repros

Throwaway scripts that call the live API (probes, repros, demos) go in
`./scratch/`, which is gitignored and persistent. Import the package as
`../index.js` and run from the repo root (`node scratch/chat.mjs`) so dotenv
finds `.env`. Do not use `./tmp/` for them: `npm run prune` empties it and
CodeAgent writes artifacts there.

## Writing tests

- Offline tests for fix logic go in `consumer-fixes.test.js` or a new
  `*.test.js` that stubs `instance.genAIClient.models.*` after `init()`.
  `hardening-3.1.1.test.js` and `coverage-gaps.test.js` show how to keep the
  real SDK `Chat` (so history recording is the SDK's own) while scripting
  responses.
- Live tests assert shapes and ranges, not exact model text.
- Every bug fix gets an offline test that fails before the fix.
