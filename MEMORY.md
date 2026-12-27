# MEMORY

Why this repo is the way it is. Git has what changed; never repeat it here. Newest first in each section. The rules
are in the Memory section of `AGENTS.md`.

Entry shape: `- <yyyy-mm-dd>: <what was decided or learned>. Why: <the reason>. Rejected: <what, and why not>.`

## Decisions

- 2026-12-27: `plans/` stays out of git; `MEMORY.md` and `TODO.md` stay in (AK). Why: this repo is public, and plans can
  hold private working notes.
- 2026-12-21: The default model is `gemini-helium` (AK). 3.8 Flash and Hydrogen stay supported. Why: Google lists Helium
  as the upgrade for both, at the same price from 2027-01-01. The cost: no explicit caching on the default model. See
  CHANGELOG 3.3.0.
- 2026-12-21: `cacheControl` is not exposed. Why: too low level. ak-gemini never turns implicit caching off.
- 2026-12-21: The default image model stays Nano Banana 2.1. Why: not recorded.
- 2026-12-08: 503 and 529 are retried like 429 (AK). Why: a "high demand" 503 failed a whole run at once during the
  caching probe. 500 still throws at once; why: not recorded.
- 2026-12-08: Agent hooks only grow; old signatures keep working. Rejected: one unified-object signature, because it
  breaks callers and needs a 4.0.0.

## Learned

- 2026-12-08: `SpeechConfig.textNormalization` is not supported. Why: every TTS model returned 400 in the SDK 3.8 probe.
- 2026-12-08: Labels work on Vertex only. Why: the Gemini API rejects `labels` with a 400.

Archive: [2026-12-before-v2.md](memory-archive/2026-12-before-v2.md)
