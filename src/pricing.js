/**
 * @fileoverview MODEL_PRICING table and cost helpers.
 * Audit against Google's live pricing page; see docs/maintainer/pricing.md.
 * Gemini INCLUDES cached tokens in promptTokenCount (opposite of ak-claude).
 */

import log from './logger.js';

/** Date the pricing table below was last verified against Google's pricing page. */
const MODEL_PRICING_AS_OF = '2026-11-20';

/** Context-window size at which tiered models switch to their higher rate. */
const TIER_THRESHOLD = 200_000;

/**
 * Model pricing per million tokens (Paid Tier Standard, base rate, as of MODEL_PRICING_AS_OF).
 * Source: https://ai.google.dev/gemini-api/docs/pricing
 *
 * Fields:
 * - `input` / `output` — standard per-1M rates (≤200k tier where a model is tiered).
 * - `cachedInput` — per-1M rate for tokens served from a context cache. Omitted when
 *   Google does not publish one; computeCost() then falls back to the full `input`
 *   rate, which OVERSTATES rather than understates cost.
 * - `inputAbove200k` / `outputAbove200k` / `cachedInputAbove200k` — >200k context tier.
 * - `intro: { input, output, cachedInput?, until }` — a promotional rate that applies
 *   up to and including `until` (end of day UTC), after which the base rate takes over.
 *   resolvePricing()/computeCost() accept an `at` option to price a past or future call.
 *
 * NOTES:
 * - Gemma models (e.g. Gemma 4) are intentionally excluded — they are open models with
 *   no paid per-token tier on the Gemini API (Vertex deployments bill by compute).
 * - Image-output tokens on Nano Banana models bill at $30/M (nano-banana-2.1), $60/M (3.1 Flash Image) or $120/M (3 Pro Image).
 *   Only text-input/text-output rates are modelled here; image-output cost is NOT included in estimateCost().
 * - Audio input is more expensive on most models — listed rate covers text/image/video input.
 * - TTS models: `output` IS the audio-output rate. The API reports audio as
 *   candidatesTokenCount (modality AUDIO, 25 tokens per second), so estimateCost()
 *   DOES model audio output for these rows (verified 2026-11-20).
 * - Cache STORAGE ($1.00/1M tokens/hour on Flash tiers, $4.50 on Pro) is time-based and
 *   NOT modelled here — estimatedCost only covers per-token charges.
 * - Vertex non-global endpoints cost 10% more. NOT modelled.
 * - A null result from resolvePricing()/computeCost() means UNKNOWN, not free.
 */
const MODEL_PRICING = {
	// Gemini 4 (GA Oct-Nov 2026). Explicit context caching is NOT supported
	// (`caches.create` returns a 400); cachedInput prices implicit cache hits.
	// Carbon/Argon intro is a lower list price on the Gemini API. Vertex bills the
	// full list price and returns 50% as credits, which this table does not model.
	'gemini-4-carbon': {
		input: 4.00, output: 20.00, cachedInput: 0.20,
		intro: { input: 2.00, output: 10.00, cachedInput: 0.10, until: '2026-11-30' }
	},
	'gemini-4-argon': {
		input: 4.00, output: 20.00, cachedInput: 0.20,
		intro: { input: 2.00, output: 10.00, cachedInput: 0.10, until: '2026-11-30' }
	},
	'gemini-4-neon': { input: 3.00, output: 15.00, cachedInput: 0.15 },
	'gemini-4-hydrogen': { input: 1.50, output: 7.50, cachedInput: 0.075 },
	// Gemini Helium (stable, Dec 2026). Google's upgrade path for 4-hydrogen and
	// 3.8/3.6 Flash. Implicit caching only; no prompt-size tiers. Read from the
	// model page 2026-12-21 (the rest of the table is as of MODEL_PRICING_AS_OF).
	'gemini-helium': { input: 1.50, output: 7.50, cachedInput: 0.075 },
	// Gemini 3.x stable
	// 3.8, 3.7 and 3.6 Flash share one rate card, including the promo window that
	// runs through 2026-12-31 before doubling on 2027-01-01.
	'gemini-3.8-flash': {
		input: 1.50, output: 7.50, cachedInput: 0.15,
		intro: { input: 0.75, output: 3.75, cachedInput: 0.075, until: '2026-12-31' }
	},
	'gemini-3.7-flash': {
		input: 1.50, output: 7.50, cachedInput: 0.15,
		intro: { input: 0.75, output: 3.75, cachedInput: 0.075, until: '2026-12-31' }
	},
	'gemini-3.6-flash': {
		input: 1.50, output: 7.50, cachedInput: 0.15,
		intro: { input: 0.75, output: 3.75, cachedInput: 0.075, until: '2026-12-31' }
	},
	'gemini-3.5-flash': { input: 1.50, output: 9.00, cachedInput: 0.15 },
	'gemini-3.5-flash-lite': { input: 0.30, output: 2.50, cachedInput: 0.03 },
	'gemini-3.1-flash-lite': { input: 0.25, output: 1.50, cachedInput: 0.025 },
	'gemini-nano-banana-2.1': { input: 1.50, output: 7.50 },        // text-only; image-output is $30/M
	'gemini-3.1-flash-image': { input: 0.50, output: 3.00 },        // text-only; image-output is $60/M
	'gemini-3.1-flash-lite-image': { input: 0.25, output: 1.50 },   // text-only; image-output billed separately
	'gemini-3-pro-image': { input: 2.00, output: 12.00 },           // text-only; image-output is $120/M
	// Text-to-speech. input = text input; output = AUDIO output (see NOTES).
	// Read from the live pricing page 2026-11-20.
	'gemini-3.8-flash-tts': {
		input: 1.00, output: 18.00,
		intro: { input: 0.50, output: 9.00, until: '2026-12-31' }
	},
	'gemini-3.8-flash-lite-tts': {
		input: 1.00, output: 12.00,
		intro: { input: 0.50, output: 6.00, until: '2026-12-31' }
	},
	'gemini-3.1-flash-tts-preview': { input: 1.00, output: 20.00 },
	'gemini-2.5-flash-preview-tts': { input: 0.50, output: 10.00 },
	'gemini-2.5-pro-preview-tts': { input: 1.00, output: 20.00 },
	// Gemini 3.x preview
	'gemini-3.1-pro-preview': {
		input: 2.00, output: 12.00, cachedInput: 0.20,
		inputAbove200k: 4.00, outputAbove200k: 18.00, cachedInputAbove200k: 0.40
	},
	'gemini-3-pro-preview': { input: 2.00, output: 12.00 },   // ≤200k tier; launch rate (superseded by 3.1, off the pricing page)
	'gemini-3-flash-preview': { input: 0.50, output: 3.00, cachedInput: 0.05 },
	'gemini-3.1-flash-lite-preview': { input: 0.25, output: 1.50, cachedInput: 0.025 },
	'gemini-3.1-flash-image-preview': { input: 0.50, output: 3.00 }, // text-only; image-output is $60/M
	'gemini-3-pro-image-preview': { input: 2.00, output: 12.00 },   // text-only; image-output is $120/M
	// Gemini 2.5 stable
	'gemini-2.5-flash': { input: 0.30, output: 2.50, cachedInput: 0.03 },
	'gemini-2.5-flash-lite': { input: 0.10, output: 0.40, cachedInput: 0.01 },
	'gemini-2.5-pro': {
		input: 1.25, output: 10.00, cachedInput: 0.125,
		inputAbove200k: 2.50, outputAbove200k: 15.00, cachedInputAbove200k: 0.25
	},
	'gemini-2.5-flash-image': { input: 0.30, output: 0 }, // image-output is ~$0.039/image (1290 tokens)
	// Deprecated but kept for back-compat (shut down June 2026)
	'gemini-2.0-flash': { input: 0.10, output: 0.40 },
	'gemini-2.0-flash-lite': { input: 0.02, output: 0.10 },
	// Embeddings
	'gemini-embedding-001': { input: 0.15, output: 0 },
	'gemini-embedding-2': { input: 0.20, output: 0 },         // text input; image/audio/video input not modelled
	'gemini-embedding-2-preview': { input: 0.20, output: 0 } // reroutes to gemini-embedding-2 since 2026-11-06
};

/**
 * Alias → canonical model id map for pricing resolution.
 * Google publishes floating `-latest` aliases that resolve server-side to a
 * concrete model; they never appear in MODEL_PRICING directly. Map them to the
 * canonical id whose rate they currently bill at so estimatedCost can resolve.
 *
 * These go stale whenever Google rotates an alias. Prefer the model id the API
 * ECHOES (`response.modelVersion`) over the alias you requested — `_estimatedCost`
 * already does this, and alias resolution is logged at debug level.
 */
const MODEL_ALIASES = {
	'gemini-flash-latest': 'gemini-3.8-flash',
	'gemini-pro-latest': 'gemini-3.1-pro-preview',
	'gemini-flash-lite-latest': 'gemini-3.5-flash-lite',
	// Gemini API only (Vertex 404s it); the API echoes `gemini-helium`.
	'gemini-4-helium': 'gemini-helium'
};

/**
 * Applies an active `intro` promotional window to a pricing entry.
 * The window is inclusive of `until`, compared at end-of-day UTC.
 * Mirrors ak-claude's `_applyIntroPricing`, plus `cachedInput` — Google discounts
 * the cached rate alongside input/output during a promo.
 * @param {any} entry
 * @param {Date|string|number} [at]
 * @returns {any}
 * @private
 */
function _applyIntroPricing(entry, at) {
	if (!entry?.intro) return entry;
	const now = at === undefined ? new Date() : new Date(at);
	const until = new Date(`${entry.intro.until}T23:59:59.999Z`);
	if (Number.isNaN(now.getTime()) || now > until) return entry;
	return {
		...entry,
		input: entry.intro.input,
		output: entry.intro.output,
		...(entry.intro.cachedInput !== undefined && { cachedInput: entry.intro.cachedInput }),
		introUntil: entry.intro.until
	};
}

/**
 * Resolves pricing for a model id, following `-latest` aliases.
 * A null result means pricing is UNKNOWN, not free.
 * @param {string|null|undefined} modelId
 * @param {Object} [opts={}]
 * @param {Date|string|number} [opts.at] - Point in time for promotional pricing. Defaults to now.
 * @returns {{ input: number, output: number, cachedInput?: number, inputAbove200k?: number, outputAbove200k?: number, cachedInputAbove200k?: number, intro?: Object, introUntil?: string, tierThreshold: number, asOf: string }|null}
 */
function resolvePricing(modelId, opts = {}) {
	const entry = _lookupPricing(modelId);
	if (!entry) return null;
	return { ..._applyIntroPricing(entry, opts.at), tierThreshold: TIER_THRESHOLD, asOf: MODEL_PRICING_AS_OF };
}

/**
 * Raw table lookup with alias + pinned-build fallback. No asOf/tier decoration.
 * @param {string|null|undefined} modelId
 * @returns {any|null}
 * @private
 */
function _lookupPricing(modelId) {
	if (!modelId) return null;
	const tryKey = (id) => {
		if (MODEL_PRICING[id]) return MODEL_PRICING[id];
		const alias = MODEL_ALIASES[id];
		if (alias && MODEL_PRICING[alias]) {
			log.debug(`Pricing: alias "${id}" resolved to "${alias}". If Google has rotated this alias the rate may be wrong — prefer the echoed modelVersion.`);
			return MODEL_PRICING[alias];
		}
		return null;
	};
	let hit = tryKey(modelId);
	if (hit) return hit;
	// The API echoes a pinned build in modelVersion (e.g. 'gemini-2.5-flash-001',
	// 'gemini-3-flash-preview-09-2025') even when you request the bare id. Peel
	// trailing '-<digits>' groups and retry until a priced id matches.
	let stripped = modelId;
	while (true) {
		const next = stripped.replace(/-\d{2,}$/, '');
		if (next === stripped) break;
		stripped = next;
		hit = tryKey(stripped);
		if (hit) return hit;
	}
	return null;
}

/**
 * Computes estimated USD cost from token counts using MODEL_PRICING.
 * Thinking ("thoughts") tokens are billed at the output rate.
 *
 * IMPORTANT: Gemini's `promptTokenCount` INCLUDES `cachedContentTokenCount`, so
 * cached tokens are SUBTRACTED from promptTokens and re-billed at the discounted
 * cached rate. (ak-claude is the opposite — Anthropic's `input_tokens` excludes
 * cache tokens and they are added on top. Do not "unify" these.)
 *
 * When a model has no published `cachedInput` rate, cached tokens bill at the full
 * input rate — an overestimate, never an underestimate.
 *
 * Cache STORAGE (per token-hour) is not modelled.
 *
 * @param {string|null|undefined} modelId
 * @param {number} promptTokens - Total prompt tokens as reported by the API (INCLUDES cached tokens)
 * @param {number} responseTokens
 * @param {number} [thoughtsTokens=0] - Thinking tokens (billed at output rate)
 * @param {number} [cachedTokens=0] - Tokens served from a context cache (subset of promptTokens)
 * @param {Object} [opts={}]
 * @param {Date|string|number} [opts.at] - Point in time for promotional pricing. Defaults to now.
 * @returns {number|null} Cost in USD, or null when pricing is UNKNOWN (not free).
 */
function computeCost(modelId, promptTokens, responseTokens, thoughtsTokens = 0, cachedTokens = 0, opts = {}) {
	const pricing = resolvePricing(modelId, { at: opts.at });
	if (!pricing) return null;

	const above = (promptTokens || 0) > TIER_THRESHOLD;
	const inputRate = (above && pricing.inputAbove200k) || pricing.input;
	const outputRate = (above && pricing.outputAbove200k) || pricing.output;
	const cachedRate = above
		? (pricing.cachedInputAbove200k ?? pricing.cachedInput ?? inputRate)
		: (pricing.cachedInput ?? inputRate);

	const cached = Math.max(0, Math.min(cachedTokens || 0, promptTokens || 0));
	const billablePrompt = Math.max(0, (promptTokens || 0) - cached);

	return (billablePrompt / 1_000_000) * inputRate
		+ (cached / 1_000_000) * cachedRate
		+ (((responseTokens || 0) + (thoughtsTokens || 0)) / 1_000_000) * outputRate;
}

export { MODEL_PRICING_AS_OF, TIER_THRESHOLD, MODEL_PRICING, MODEL_ALIASES, resolvePricing, computeCost };
