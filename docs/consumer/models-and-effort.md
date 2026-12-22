# Models, effort and thinking

## Default models

| Class | Default `modelName` | Other model options |
|---|---|---|
| Transformer, Chat, Message, ToolAgent, CodeAgent, RagAgent, FileAgent (text) | `gemini-helium` (`DEFAULT_MODEL`, since 3.3.0) | `gemini-3.8-flash` (the default before 3.3.0) |
| Embedding | `gemini-embedding-001` | |
| ImageGenerator | `gemini-nano-banana-2.1` | |
| FileAgent | `gemini-helium` for text | `imageModel: 'gemini-nano-banana-2.1'`, `speechModel: 'gemini-3.8-flash-tts'` |

On Vertex, `gemini-helium`, `gemini-3.8-flash` and the Gemini 4 models are served from `location: 'global'` and `'us'`. `us-central1` returns 404.

### Default changed in 3.3.0

Google lists `gemini-helium` as the upgrade for `gemini-3.8-flash`, `gemini-3.6-flash` and `gemini-4-hydrogen`. After 2026-12-31 it costs the same as 3.8-flash. Differences that can affect you:

- Helium has no explicit caching: `createCache()` and `cachedContent` return 400. Implicit caching works. To keep explicit caching, pass `modelName: 'gemini-3.8-flash'` ([caching.md](./caching.md)).
- Helium takes no `thinkingBudget`. ak-gemini translates a budget to a level (below).
- With no `effort`, Helium thinks at its default level, `high`.

## Common model ids

Rates are USD per 1M tokens from `MODEL_PRICING` (verified `MODEL_PRICING_AS_OF` = 2026-11-20). Read the live table with `resolvePricing(id)`.

| Model | Input / output | Note |
|---|---|---|
| `gemini-helium` | $1.50 / $7.50 ($0.075 cached) | Default. Implicit caching only. `gemini-4-helium` is a Gemini API alias |
| `gemini-3.8-flash` | $0.75 / $3.75 through 2026-12-31, then $1.50 / $7.50 | Explicit caching works |
| `gemini-3.7-flash`, `gemini-3.6-flash` | same as 3.8-flash | |
| `gemini-3.5-flash-lite` | $0.30 / $2.50 | Cheap classification and extraction |
| `gemini-3.1-flash-lite` | $0.25 / $1.50 | |
| `gemini-3.1-pro-preview` | $2 / $12 (≤200k prompt), $4 / $18 above | |
| `gemini-4-hydrogen` | $1.50 / $7.50 | No explicit caching |
| `gemini-4-neon` | $3 / $15 | No explicit caching |
| `gemini-4-carbon`, `gemini-4-argon` | $4 / $20 (intro $2 / $10 ended 2026-11-30) | No explicit caching. Carbon is slow |
| `gemini-2.5-flash` | $0.30 / $2.50 | Budget-only thinking |
| `gemini-2.5-pro` | $1.25 / $10 (≤200k), $2.50 / $15 above | Budget-only thinking |

Aliases (`MODEL_ALIASES`): `gemini-flash-latest` → `gemini-3.8-flash`, `gemini-pro-latest` → `gemini-3.1-pro-preview`, `gemini-flash-lite-latest` → `gemini-3.5-flash-lite`. Google can rotate an alias; cost estimates price the `modelVersion` the API echoes first.

## effort

`effort` is the one knob for reasoning depth. It maps to `thinkingConfig.thinkingLevel`.

```javascript
new Chat({ effort: 'high' });          // gemini-helium → thinkingLevel: 'high'
new Chat({ modelName: 'gemini-4-neon', effort: 'max' }); // → 'xhigh'
```

Values: `minimal`, `low`, `medium`, `high`, `xhigh`, `max` (`EFFORT_LEVELS`). Anything else throws `Invalid effort "..."` in the constructor.

Each model accepts a subset. A level below the range clamps up to the lowest accepted level; above, down to the highest. A level the model skips inside its range moves up to the next accepted level. `max` always means the highest accepted level.

| Model pattern | Accepted levels | `thinkingBudget` |
|---|---|---|
| `gemini-helium` | minimal, low, medium, high, xhigh | rejected by Vertex; ak-gemini translates it to a level |
| `gemini-4-neon`, `gemini-4-hydrogen` | low, medium, high, xhigh | rejected by the API; ak-gemini translates it to a level |
| `gemini-4-carbon`, `gemini-4-argon` | low, medium, high | rejected; translated |
| `gemini-3.8-flash`, `gemini-3.7-flash` | low, medium, high | accepted |
| `gemini-3-pro*`, `gemini-3.1-pro-preview` (any 3.x Pro) | low, medium, high | accepted |
| other 3.x Flash and Flash-Lite (`gemini-3.5-flash`, `gemini-3.1-flash-lite`, `gemini-3-flash-preview`) | minimal, low, medium, high | accepted |
| `gemini-2.5-*`, `gemini-2.0-flash` | none: `effort` is ignored with a warning | accepted |
| `gemini-nano-banana-3`, `gemini-nano-banana-2.1` (ImageGenerator) | minimal, medium, high (`low` → medium) | not sent |

The table is exported as `THINKING_CAPABILITIES`; `thinkingCapabilities(modelName)` returns the row or `null`.

- A model not in the table gets the thinking config unchanged (`max` becomes `high`). The API decides.
- Other model names containing `image`, `banana`, `tts`, `live`, `transcribe`, `embedding` or `omni` drop thinking config with a warning.

## thinkingConfig (raw)

```javascript
new Chat({ modelName: 'gemini-2.5-flash', thinkingConfig: { thinkingBudget: 1024 } });
```

- With neither `effort` nor `thinkingConfig`, ak-gemini sends no thinking config. The model's own default applies.
- When you pass `thinkingConfig` to a budget-capable model, ak-gemini starts from `{ thinkingBudget: 0 }` and spreads yours over it. `thinkingConfig: { includeThoughts: true }` alone therefore sends budget 0.
- `effort` wins over `thinkingLevel` and `thinkingBudget`. `thinkingLevel` and `thinkingBudget` are never sent together.
- On Gemini 4 and Helium, a budget becomes a level: `0` → lowest level, `≤2048` → low, `≤8192` → medium, larger → high, negative → model default.
- `thinkingConfig: null` removes any thinking config.

Thinking tokens bill at the output rate and appear as `usage.thoughtsTokens`. `stream()` skips thought parts when it yields text.
