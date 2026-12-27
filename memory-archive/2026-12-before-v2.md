# MEMORY

Running log of shipped work + decisions. Newest first. Update every
session: what shipped, what was decided, what broke and how it was
fixed. An entry is an index, not a record: date, what, and a link to
the file carrying the detail. Capped at 5,000 words; see AGENTS.md.

## decisions

- 2026-12-21 — Default model → `gemini-helium` (AK's call); 3.8-flash and Hydrogen stay supported. Default image model stays NB2.1; `.png` on the Gemini API goes through the Interactions API instead. `cacheControl` not exposed (too low level); ak-gemini never turns implicit caching off. See CHANGELOG 3.3.0, plans/helium-nb3-sdk312.md.
- 2026-12-18 — MEMORY.md cap is 5,000 words (was ~8,000) and it is read on demand, not at session start. `scripts/check-memory-cap.mjs` runs in `npm run test:offline`.
- 2026-12-08 — Docs split by audience: README (people), docs/consumer/ (agents using ak-gemini; ships in the tarball), AGENTS.md + docs/maintainer/ (agents building it), docs/history/. Source lives in src/. plans/ is local-only; scratch/ holds persistent gitignored probes; tmp/ gets purged.
- 2026-12-08 — 503 UNAVAILABLE and 529 are retried like 429 (AK's call). 500 is not retried.
- 2026-12-08 — Agent hooks stay additive (old signatures work); a breaking unified-object signature would need 4.0.0.
- 2026-12-08 — SpeechConfig.textNormalization not bound: every TTS model returned 400 (sdk-3.8 probe).
- 2026-12-08 — Labels stay Vertex-only: the Gemini API rejects `labels` with a 400 (measured).

## shipped

- 2026-12-22 — 3.3.0 ready, not published: Helium default + thinking row + pricing, FileAgent Gemini API PNG via Interactions, ImageGenerator `effort` on NB3/NB2.1, clamp gap fix, @google/genai 3.12. Offline 329 green; live 771 pass / 3 e2e skip. Probes: scratch/helium-*.mjs, scratch/nb3-*.mjs. CHANGELOG 3.3.0.
- 2026-12-08 — 3.2.0 (3.1.1 was never published; folded in): agent lifecycle onToolCall → onBeforeExecution → onToolResult, @google/genai 3.8 + google-auth-library 11, background/task/serviceTier, 503/529 retry, test tiers + coverage. Base: oxlint + TS7 check + edit hook, full tsconfig coverage, src/ layout, doc overhaul, 9 bug fixes (see CHANGELOG.md 3.1.1). Caching measured: explicit works on 3.x, none on Gemini 4, implicit is best effort (docs/consumer/caching.md).
