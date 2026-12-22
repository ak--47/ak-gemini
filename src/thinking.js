/**
 * @fileoverview Thinking / effort capability table and mapping helpers.
 * Measured per model family; the API 400s on a level or budget a model rejects.
 * When Google ships a new model family, probe it and add a row to THINKING_CAPABILITIES.
 */

/**
 * Effort levels accepted by the cross-package `effort` option.
 * Gemini's wire field is `thinkingConfig.thinkingLevel`. Which levels a model
 * accepts varies per model (see THINKING_CAPABILITIES); `max` is ak-claude-only
 * and maps to the highest level the model accepts.
 */
const EFFORT_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** Gemini thinking levels, lowest to highest. */
const THINKING_LEVEL_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh'];

const LEVELS_LOW_HIGH = ['low', 'medium', 'high'];
const LEVELS_LOW_XHIGH = ['low', 'medium', 'high', 'xhigh'];
const LEVELS_MINIMAL_HIGH = ['minimal', 'low', 'medium', 'high'];
const LEVELS_MINIMAL_XHIGH = ['minimal', 'low', 'medium', 'high', 'xhigh'];
// Nano Banana 3 / 2.1: `low` and `xhigh` return 400 (measured 2026-12-21, both backends).
const LEVELS_IMAGE = ['minimal', 'medium', 'high'];

/**
 * Per-model thinking support, first match wins.
 * - `levels`: thinkingLevel values the model accepts (null = no thinkingLevel; budget only)
 * - `budget`: whether the model accepts thinkingBudget
 *
 * Measured live on Vertex 2026-11-19: the API returns a 400 for a level or a
 * budget the model does not accept ("Thinking level is unsupported",
 * "Thinking budget is not supported for this model"). Helium and the Nano
 * Banana 3 / 2.1 rows were measured on both backends 2026-12-21. Other image,
 * live and tts variants are intentionally excluded.
 * @type {Array<{ pattern: RegExp, levels: string[]|null, budget: boolean }>}
 */
const THINKING_CAPABILITIES = [
	{ pattern: /^gemini-(4-)?helium$/, levels: LEVELS_MINIMAL_XHIGH, budget: false },
	{ pattern: /^gemini-nano-banana-(3|2\.1)$/, levels: LEVELS_IMAGE, budget: false },
	{ pattern: /^gemini-4-(neon|hydrogen)$/, levels: LEVELS_LOW_XHIGH, budget: false },
	{ pattern: /^gemini-4-(carbon|argon)$/, levels: LEVELS_LOW_HIGH, budget: false },
	{ pattern: /^gemini-3\.[78]-flash$/, levels: LEVELS_LOW_HIGH, budget: true },
	{ pattern: /^gemini-3(\.\d+)?-pro(-preview)?$/, levels: LEVELS_LOW_HIGH, budget: true },
	{ pattern: /^gemini-3(\.\d+)?-flash(-preview)?$/, levels: LEVELS_MINIMAL_HIGH, budget: true },
	{ pattern: /^gemini-3(\.\d+)?-flash-lite(-preview)?$/, levels: LEVELS_MINIMAL_HIGH, budget: true },
	{ pattern: /^gemini-2\.5-pro/, levels: null, budget: true },
	{ pattern: /^gemini-2\.5-flash(-preview)?$/, levels: null, budget: true },
	{ pattern: /^gemini-2\.5-flash-lite(-preview)?$/, levels: null, budget: true },
	{ pattern: /^gemini-2\.0-flash$/, levels: null, budget: true }
];

/**
 * Translates a legacy thinkingBudget to a thinkingLevel, for models that accept
 * only levels. 0 means "as little thinking as possible"; a negative budget
 * (-1 = dynamic) means "model default", so no level is sent.
 * @param {number} budget
 * @returns {string|undefined}
 */
function budgetToThinkingLevel(budget) {
	if (budget < 0) return undefined;
	if (budget === 0) return 'minimal'; // clamped to the model's lowest level
	if (budget <= 2048) return 'low';
	if (budget <= 8192) return 'medium';
	return 'high';
}

/** Model families that reject thinkingConfig on generateContent (image, audio, embedding). */
const NO_THINKING_MODELS = /(image|banana|tts|live|transcribe|embedding|omni)/;

/** Models that support thinking features. Derived from THINKING_CAPABILITIES; kept as an export for compatibility. */
const THINKING_SUPPORTED_MODELS = THINKING_CAPABILITIES.map(c => c.pattern);

/**
 * Returns the thinking capability entry for a model, or null if the model is not in the table.
 * @param {string} modelName
 * @returns {{ pattern: RegExp, levels: string[]|null, budget: boolean }|null}
 */
function thinkingCapabilities(modelName) {
	return THINKING_CAPABILITIES.find(c => c.pattern.test(modelName)) || null;
}

/**
 * Maps a requested thinking level (or `max`) to one the model accepts.
 * A level below the model's range clamps up to its lowest level; a level above
 * clamps down to its highest; a level inside the range that the model skips
 * (`low` on Nano Banana 3) moves up to the next accepted level. `max` always
 * means the highest accepted level.
 * @param {string} requested - an EFFORT_LEVELS value
 * @param {string[]|null} accepted - levels the model accepts; null = unknown model, pass through
 * @returns {string}
 */
function clampThinkingLevel(requested, accepted) {
	if (!accepted) return requested === 'max' ? 'high' : requested;
	if (requested === 'max') return accepted[accepted.length - 1];
	if (accepted.includes(requested) || !THINKING_LEVEL_ORDER.includes(requested)) return requested;
	const idx = THINKING_LEVEL_ORDER.indexOf(requested);
	return accepted.find(l => THINKING_LEVEL_ORDER.indexOf(l) > idx) ?? accepted[accepted.length - 1];
}

export { EFFORT_LEVELS, THINKING_LEVEL_ORDER, THINKING_CAPABILITIES, THINKING_SUPPORTED_MODELS, NO_THINKING_MODELS, budgetToThinkingLevel, thinkingCapabilities, clampThinkingLevel };
