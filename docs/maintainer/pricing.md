# Pricing

How cost estimation works and how to audit it. All of it lives in
`src/pricing.js` (re-exported by `src/base.js`).

## The pieces

| Name | What it is |
|---|---|
| `MODEL_PRICING` | Per-model USD rates per 1M tokens, Paid Tier Standard. Source: <https://ai.google.dev/gemini-api/docs/pricing>. |
| `MODEL_PRICING_AS_OF` | The date the whole table was last checked against the live page. `resolvePricing()` returns it as `asOf`. |
| `MODEL_ALIASES` | `-latest` alias to the concrete id it bills as. Goes stale when Google rotates an alias. |
| `TIER_THRESHOLD` | 200,000 prompt tokens. Returned as `tierThreshold`. |
| `resolvePricing(id, { at })` | Rates for one model, or `null`. |
| `computeCost(id, prompt, response, thoughts, cached, { at })` | USD for one call, or `null`. |

`null` means **unknown**, never free. Do not turn it into `0`.

## Entry fields

- `input`, `output`: base rates (the at-or-below-200k tier for tiered models).
- `cachedInput`: rate for tokens served from a cache. When Google publishes
  none, cached tokens bill at `input`. That overstates cost; it never
  understates it.
- `inputAbove200k`, `outputAbove200k`, `cachedInputAbove200k`: Pro-model rates
  used when the prompt exceeds `TIER_THRESHOLD`.
- `intro: { input, output, cachedInput?, until }`: a promotional window.
  It applies up to and including `until` (end of day UTC). `resolvePricing()`
  returns the promo rates plus `introUntil` while it is active. Pass `at` to
  price a past or future call.
- TTS rows: `output` is the audio-output rate. Audio bills as
  `candidatesTokenCount`, so `estimatedCost` covers it.

## How a cost is computed

1. Look up the id. Try the exact key, then `MODEL_ALIASES`, then strip trailing
   `-<digits>` groups (the API echoes pinned builds such as
   `gemini-2.5-flash-001`).
2. Apply the `intro` window if `at` (default now) falls inside it.
3. Pick the tier from `promptTokens`.
4. Subtract cached tokens from `promptTokens` and bill them at the cached
   rate. Gemini's `promptTokenCount` **includes** cached tokens. ak-claude
   does the opposite; see [gotchas.md](gotchas.md#cache-token-math-is-the-opposite-of-ak-claude).
5. Bill response tokens plus thinking tokens at the output rate.

Usage objects price the model id the API **echoes** (`modelVersion`), not the
requested alias.

## Not modelled

- Cache storage (per token-hour).
- Image-output tokens ($30/M nano-banana-2.1, $60/M 3.1 Flash Image, $120/M
  3 Pro Image). `ImageGenerator` and the `FileAgent` image route under-report.
- Vertex regional endpoints (10% more than `global`).
- Vertex credits on the Gemini 4 carbon/argon promo.
- `gemini-nano-banana-3`: Google publishes no rate, so it has no row and
  `estimatedCost` is `null`.
- Grounding search fees.
- `estimateCost()` prices input only and ignores caching.

## Auditing the table

Published rates change in both directions without notice. Between 2026-07-28
and 2026-08-24 Google halved one Flash rate and changed 2.5 Flash output.

1. Open the live pricing page: <https://ai.google.dev/gemini-api/docs/pricing>.
   **Read the page. Never fill a rate from memory, an older table, or a
   sibling package.**
2. Check every row in `MODEL_PRICING`, not only the one you came for: `input`,
   `output`, `cachedInput`, the above-200k tier, and any promo end date.
3. Add rows for new models the package can call. A model missing from the
   table gives `estimatedCost: null` on every call.
4. Check `MODEL_ALIASES` against what each `-latest` alias currently serves.
5. Set `MODEL_PRICING_AS_OF` to today's date, even when no rate changed.
6. Update the pricing assertions in `tests/consumer-fixes.test.js` and run the
   offline tier.
7. Record each changed rate (was / now) in `CHANGELOG.md`.
8. Update `docs/consumer/` wherever it quotes a rate or a promo date.
