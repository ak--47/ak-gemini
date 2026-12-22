/**
 * @fileoverview BaseGemini class — shared foundation for all ak-gemini classes.
 * Handles authentication, client initialization, thinking config, log levels,
 * safety settings, token estimation, cost tracking, and chat session management.
 */

import dotenv from 'dotenv';
dotenv.config({ quiet: true });
const { NODE_ENV = "unknown", LOG_LEVEL = "" } = process.env;

import { GoogleGenAI, HarmCategory, HarmBlockThreshold } from '@google/genai';
import { GoogleAuth } from 'google-auth-library';
import log from './logger.js';
import { isJSON } from './json-helpers.js';
import { toParts } from './files.js';
import { EFFORT_LEVELS, THINKING_CAPABILITIES, THINKING_SUPPORTED_MODELS, NO_THINKING_MODELS, budgetToThinkingLevel, thinkingCapabilities, clampThinkingLevel } from './thinking.js';
import { MODEL_PRICING_AS_OF, MODEL_PRICING, MODEL_ALIASES, resolvePricing, computeCost } from './pricing.js';

// ── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_SAFETY_SETTINGS = [
	{ category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
	{ category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE }
];

const DEFAULT_THINKING_CONFIG = {
	thinkingBudget: 0
};

const DEFAULT_MAX_OUTPUT_TOKENS = 50_000;

/**
 * Default generative model (since 3.3.0; was gemini-3.8-flash). gemini-helium is
 * served on Vertex `global` (the SDK default location) and `us`, NOT on
 * `us-central1` (404, measured 2026-12-21) — region-pinned callers must pass `modelName` or
 * `location: 'global'`. It has implicit caching only: `createCache()` 400s.
 */
const DEFAULT_MODEL = 'gemini-helium';

/**
 * API version for the Gemini Developer API. @google/genai 3.0 moved its default
 * to `v1`, which has no explicit context caching (`caches.*` 404), no `-latest`
 * aliases and no `-preview` models. ak-gemini pins `v1beta` so those keep working.
 * Vertex is unaffected (SDK default `v1beta1`).
 */
const DEFAULT_GEMINI_API_VERSION = 'v1beta';


export { DEFAULT_SAFETY_SETTINGS, DEFAULT_THINKING_CONFIG, THINKING_SUPPORTED_MODELS, THINKING_CAPABILITIES, thinkingCapabilities, DEFAULT_MODEL, DEFAULT_GEMINI_API_VERSION, MODEL_PRICING, MODEL_PRICING_AS_OF, MODEL_ALIASES, DEFAULT_MAX_OUTPUT_TOKENS, EFFORT_LEVELS, resolvePricing, computeCost };

// ── BaseGemini Class ─────────────────────────────────────────────────────────

/**
 * @typedef {import('../types').BaseGeminiOptions} BaseGeminiOptions
 * @typedef {import('../types').UsageData} UsageData
 * @typedef {import('../types').TransformationExample} TransformationExample
 */

/**
 * Base class for all ak-gemini wrappers.
 * Provides shared initialization, authentication, chat session management,
 * token estimation, cost tracking, and usage reporting.
 *
 * Not typically instantiated directly — use Transformer, Chat, Message, ToolAgent, or CodeAgent.
 */
class BaseGemini {
	/**
	 * @param {BaseGeminiOptions} [options={}]
	 */
	constructor(options = {}) {
		// ── Model ──
		this.modelName = options.modelName || DEFAULT_MODEL;

		// ── System Prompt ──
		// Subclasses set their own default if options.systemPrompt is undefined
		if (options.systemPrompt !== undefined) {
			this.systemPrompt = options.systemPrompt;
		} else {
			this.systemPrompt = null; // subclasses override this default
		}

		// ── Auth ──
		this.vertexai = options.vertexai || false;
		this.project = options.project || process.env.GOOGLE_CLOUD_PROJECT || null;
		this.location = options.location || process.env.GOOGLE_CLOUD_LOCATION || undefined;
		this.googleAuthOptions = options.googleAuthOptions || null;
		this.apiKey = options.apiKey !== undefined && options.apiKey !== null ? options.apiKey : process.env.GEMINI_API_KEY;

		if (!this.vertexai && !this.apiKey) {
			throw new Error("Missing Gemini API key. Provide via options.apiKey or GEMINI_API_KEY env var. For Vertex AI, set vertexai: true with project and location.");
		}
		// Vertex without a project: resolved from Application Default Credentials
		// (metadata server inside GCP, gcloud config / credentials file locally) by
		// `_ensureClient()`, which every API path awaits. Fails there if ADC has no project.

		// ── API Version ──
		// Explicit option wins; then the SDK's own GOOGLE_GENAI_API_VERSION env var;
		// then ak-gemini's v1beta pin (Gemini API only — see DEFAULT_GEMINI_API_VERSION).
		this.apiVersion = options.apiVersion
			|| (!this.vertexai && !process.env.GOOGLE_GENAI_API_VERSION ? DEFAULT_GEMINI_API_VERSION : undefined);

		// ── Rate Limit Retry ──
		this.resourceExhaustedRetries = options.resourceExhaustedRetries ?? 5;
		this.resourceExhaustedDelay = options.resourceExhaustedDelay ?? 1000;

		// ── Health Check ──
		this.healthCheck = options.healthCheck ?? false;

		// ── Logging ──
		this._configureLogLevel(options.logLevel);

		// ── Labels ──
		this.labels = options.labels || {};

		// ── Grounding ──
		this.enableGrounding = options.enableGrounding || false;
		this.groundingConfig = options.groundingConfig || {};

		// ── Caching ──
		this.cachedContent = options.cachedContent || null;

		// ── Service Tier (Gemini API / Vertex AI 2026+) ──
		// Allowed values: 'STANDARD' | 'FLEX' | 'PRIORITY' — cost vs latency trade.
		this.serviceTier = options.serviceTier || null;

		// ── Server-Side Tool Invocation Visibility (1.46.0+) ──
		// When grounding is on, surface the server's tool calls (e.g. Google Search) in the response.
		this.includeServerSideToolInvocations = options.includeServerSideToolInvocations ?? false;

		// ── Store (@google/genai 2.31+, Gemini API only) ──
		this.store = options.store;

		// ── Chat Config ──
		this.chatConfig = {
			temperature: 0.7,
			topP: 0.95,
			topK: 64,
			safetySettings: DEFAULT_SAFETY_SETTINGS,
			...options.chatConfig
		};

		if (this.serviceTier) this.chatConfig['serviceTier'] = this.serviceTier;
		if (this.includeServerSideToolInvocations) this.chatConfig['includeServerSideToolInvocations'] = true;
		if (typeof this.store === 'boolean') {
			if (this.vertexai) log.warn('`store` is a Gemini API option; ignored on Vertex AI.');
			else this.chatConfig['store'] = this.store;
		}

		// ── Sampling Shortcuts ──
		// Top-level sugar for chatConfig sampling knobs; wins over chatConfig
		// (same precedence as the maxOutputTokens promotion below)
		for (const key of ['temperature', 'topP', 'topK']) {
			if (options[key] !== undefined) this.chatConfig[key] = options[key];
		}

		// Apply systemPrompt to chatConfig
		if (this.systemPrompt) {
			this.chatConfig.systemInstruction = this.systemPrompt;
		} else if (this.systemPrompt === null && options.systemPrompt === undefined) {
			// Subclass hasn't set a default yet — leave systemInstruction alone
			// (subclass constructor will handle it)
		} else if (options.systemPrompt === null || options.systemPrompt === false) {
			// Explicitly disabled
			delete this.chatConfig.systemInstruction;
		}

		// ── Max Output Tokens ──
		if (options.maxOutputTokens !== undefined) {
			if (options.maxOutputTokens === null) {
				delete this.chatConfig.maxOutputTokens;
			} else {
				this.chatConfig.maxOutputTokens = options.maxOutputTokens;
			}
		} else if (options.chatConfig?.maxOutputTokens !== undefined) {
			if (options.chatConfig.maxOutputTokens === null) {
				delete this.chatConfig.maxOutputTokens;
			}
			// else already set via spread above
		} else {
			this.chatConfig.maxOutputTokens = DEFAULT_MAX_OUTPUT_TOKENS;
		}

		// ── Thinking Config ──
		// `effort` is the cross-package option (same name in ak-claude); it maps to
		// Gemini's `thinkingConfig.thinkingLevel`.
		this.effort = this._normalizeEffort(options.effort);
		this._configureThinking(options.thinkingConfig);

		// ── GenAI Client ──
		// Built now when everything is known; deferred to _ensureClient() when a
		// Vertex project must be discovered from ADC (async).
		/** @type {GoogleGenAI|null} */
		this.genAIClient = null;
		if (!this.vertexai || this.project) this._createClient();

		// ── State ──
		this.chatSession = null;
		this.lastResponseMetadata = null;
		this.exampleCount = 0;
		this._cumulativeUsage = {
			promptTokens: 0,
			responseTokens: 0,
			thoughtsTokens: 0,
			cachedTokens: 0,
			totalTokens: 0,
			attempts: 0
		};

		log.debug(`${this.constructor.name} created with model: ${this.modelName}`);
	}

	// ── Initialization ───────────────────────────────────────────────────────

	/**
	 * Initializes the chat session. Idempotent unless force=true.
	 * Subclasses can override `_getChatCreateOptions()` to customize.
	 * @param {boolean} [force=false]
	 * @returns {Promise<void>}
	 */
	async init(force = false) {
		if (this.chatSession && !force) return;

		await this._ensureClient();
		log.debug(`Initializing ${this.constructor.name} chat session with model: ${this.modelName}...`);

		const chatOptions = this._getChatCreateOptions();
		this.chatSession = /** @type {GoogleGenAI} */ (this.genAIClient).chats.create(chatOptions);

		await this._healthCheckPing();

		log.debug(`${this.constructor.name}: Chat session initialized.`);
	}

	/**
	 * Builds the GoogleGenAI client from resolved auth options.
	 * @private
	 */
	_createClient() {
		/** @type {import("@google/genai").GoogleGenAIOptions} */
		const clientOptions = this.vertexai
			? {
				vertexai: true,
				project: this.project,
				...(this.location && { location: this.location }),
				...(this.googleAuthOptions && { googleAuthOptions: this.googleAuthOptions })
			}
			: { apiKey: this.apiKey };
		if (this.apiVersion) clientOptions.apiVersion = this.apiVersion;
		this.genAIClient = new GoogleGenAI(clientOptions);
	}

	/**
	 * Ensures `genAIClient` exists. On Vertex with no project configured, discovers
	 * the project from Application Default Credentials first — inside GCP that is
	 * the metadata server, so a Cloud Run / GKE / GCE service needs no env vars.
	 * Every method that calls the API awaits this.
	 * @returns {Promise<GoogleGenAI>}
	 * @protected
	 */
	async _ensureClient() {
		if (this.genAIClient) return this.genAIClient;
		if (!this._projectPromise) {
			this._projectPromise = this._discoverProject().then(p => {
				if (!p) throw new Error('ADC returned no project id');
				return p;
			}).catch(e => {
				this._projectPromise = null;
				throw new Error(`Vertex AI requires a project ID and none could be found. Provide options.project or GOOGLE_CLOUD_PROJECT, or run where Application Default Credentials expose one. Cause: ${e.message}`);
			});
		}
		const project = await this._projectPromise;
		if (!this.genAIClient) {
			this.project = project;
			log.debug(`Vertex AI project resolved from Application Default Credentials: ${project}`);
			this._createClient();
		}
		return /** @type {GoogleGenAI} */ (this.genAIClient);
	}

	/**
	 * Asks google-auth-library for the ADC project: GOOGLE_CLOUD_PROJECT-style env
	 * vars, the credentials file, gcloud config, then the GCE/Cloud Run metadata server.
	 * @returns {Promise<string>}
	 * @protected
	 */
	async _discoverProject() {
		const auth = new GoogleAuth({
			scopes: ['https://www.googleapis.com/auth/cloud-platform'],
			...(this.googleAuthOptions || {})
		});
		return auth.getProjectId();
	}

	/**
	 * Opt-in connectivity check via `models.list()` — runs only when
	 * `healthCheck: true`. Fails fast (no exponential backoff): a readiness probe
	 * should surface a bad config immediately, not after ~30s of 429 retries.
	 * @returns {Promise<void>}
	 * @protected
	 */
	async _healthCheckPing() {
		await this._ensureClient();
		if (!this.healthCheck) return;
		try {
			await this.genAIClient.models.list();
			log.debug(`${this.constructor.name}: API connection successful.`);
		} catch (e) {
			throw new Error(`${this.constructor.name} initialization failed: ${e.message}`, { cause: e });
		}
	}

	/**
	 * Builds the options object for `genAIClient.chats.create()`.
	 * Override in subclasses to add tools, grounding, etc.
	 * @returns {Object}
	 * @protected
	 */
	_getChatCreateOptions() {
		const opts = {
			model: this.modelName,
			config: {
				...this.chatConfig,
				...(this.vertexai && Object.keys(this.labels).length > 0 && { labels: this.labels }),
				...(this.cachedContent && { cachedContent: this.cachedContent })
			},
			history: []
		};

		// Merge grounding into tools (preserving existing tools like functionDeclarations)
		const tools = this._requestTools();
		if (tools.length > 0) opts.config.tools = tools;
		if (this.enableGrounding) log.debug('Search grounding ENABLED (WARNING: Gemini 3+ bills $14 per 1k search queries after the free tier)');

		// A cache carries its own systemInstruction, tools and toolConfig, and the
		// API rejects a request that also sets them (Vertex 400: "Tool config, tools
		// and system instruction should not be set in the request when using cached
		// content."). createCache() copies them into the cache. Strip them at
		// request-build time rather than mutating chatConfig, so detaching the
		// cache (deleteCache, or cachedContent = null) restores them.
		if (this.cachedContent) {
			this._warnCacheHidesTools();
			delete opts.config.systemInstruction;
			delete opts.config.tools;
			delete opts.config.toolConfig;
		}

		return opts;
	}

	/**
	 * Warns once per instance that an attached cache replaces the instance's
	 * tools (function declarations and grounding). Log only.
	 * @protected
	 */
	_warnCacheHidesTools() {
		if (this._warnedCacheHidesTools || this._requestTools().length === 0) return;
		this._warnedCacheHidesTools = true;
		log.warn('cachedContent is attached: tools are not sent with requests; they must be inside the cache (createCache() copies them)');
	}

	/**
	 * The `tools` array a request carries when no cache is attached: the
	 * instance's function declarations plus the Google Search grounding tool.
	 * @returns {Array<Object>}
	 * @protected
	 */
	_requestTools() {
		const tools = [...(this.chatConfig.tools || [])];
		if (this.enableGrounding) tools.push({ googleSearch: this.groundingConfig });
		return tools;
	}

	/**
	 * Recreates the chat session from the current config, KEEPING its history
	 * (seeded examples and conversation). Use after a config change (system
	 * prompt, grounding, cache) — `init(true)` starts an empty session.
	 * Creates the session when none exists yet.
	 * @returns {Promise<void>}
	 * @protected
	 */
	async _rebuildChatSession() {
		if (!this.chatSession) {
			await this.init();
			return;
		}
		this.chatSession = this._createChatSession(this.chatSession.getHistory());
	}

	/**
	 * Consumes one streamed round: yields a `text` event per text part, records
	 * the round's usage (track every chunk, commit at the end), and returns the
	 * round's text and function calls. Reading the stream to the end is also
	 * what makes `@google/genai` record the turn in history.
	 * @param {AsyncIterable<any>} streamResponse
	 * @returns {AsyncGenerator<{ type: 'text', text: string }, { text: string, functionCalls: Array<any> }, undefined>}
	 * @protected
	 */
	async *_streamRound(streamResponse) {
		const functionCalls = [];
		let text = '';
		const usage = this._streamUsage();
		// Text and function calls are NOT mutually exclusive per chunk — Gemini
		// routinely emits a preamble in the same chunk as the functionCall part —
		// so these are independent ifs, not an else-if.
		for await (const chunk of streamResponse) {
			usage.track(chunk);
			if (chunk.functionCalls) functionCalls.push(...chunk.functionCalls);
			for (const part of this._chunkTextParts(chunk)) {
				text += part;
				yield { type: 'text', text: part };
			}
		}
		usage.commit();
		return { text, functionCalls };
	}

	/**
	 * Builds the `config` for a per-message `chatSession.sendMessage()` /
	 * `sendMessageStream()` call.
	 *
	 * `@google/genai` resolves it as `config: params.config ?? this.config` —
	 * a per-message config REPLACES the create-time session config rather than
	 * merging with it. So anything passed per-message must carry the full
	 * create-time config forward, or `systemInstruction`, `responseSchema`,
	 * `responseMimeType`, `maxOutputTokens`, `thinkingConfig`, `tools` and
	 * `cachedContent` are all silently dropped for that request.
	 *
	 * Returns `undefined` when there is nothing to override, so the call site
	 * can omit `config` entirely and let the SDK fall through to the session
	 * config it already holds.
	 *
	 * @param {Record<string, string>} [perMessageLabels] - Per-message billing labels (Vertex only)
	 * @returns {Object|undefined}
	 * @protected
	 */
	_getSendConfig(perMessageLabels) {
		const hasOverride = this.vertexai && perMessageLabels && Object.keys(perMessageLabels).length > 0;
		if (!hasOverride) return undefined;

		const config = { ...this._getChatCreateOptions().config };
		config.labels = { ...(config.labels || {}), ...perMessageLabels };
		return config;
	}

	/**
	 * Builds the user turn for a send: the text prompt followed by resolved
	 * `files`. With no files it returns the text unchanged (a string), so 3.0.0
	 * calls send exactly what they sent before.
	 *
	 * Stateful (chat-session) classes pass `{ stateful: true }`: on the Gemini API
	 * every binary uploads, so history keeps a small fileData URI instead of
	 * re-sending inline bytes each turn; on Vertex (no uploads) bytes already in
	 * history count toward the inline limit.
	 *
	 * Records the uploads as `this._lastUploadedFiles` (surfaced as
	 * `getLastUsage().files`).
	 *
	 * @param {string} text
	 * @param {any} [files] - One file input or an array
	 * @param {{ stateful?: boolean }} [opts]
	 * @returns {Promise<{ message: string|any[], uploaded: Array<Object> }>}
	 * @protected
	 */
	async _buildUserParts(text, files, { stateful = false } = {}) {
		const list = files == null ? [] : (Array.isArray(files) ? files : [files]);
		if (list.length === 0) {
			this._lastUploadedFiles = [];
			return { message: text, uploaded: [] };
		}
		const client = await this._ensureClient();
		const { parts, uploaded } = await toParts(list, client, {
			vertexai: this.vertexai,
			alwaysUpload: stateful,
			inlineBytesUsed: stateful && this.vertexai ? this._inlineBytesInHistory() : 0,
			withRetry: fn => this._withRetry(fn)
		});
		this._lastUploadedFiles = uploaded;
		return { message: [{ text }, ...parts], uploaded };
	}

	/**
	 * Decoded byte count of every inlineData part in the chat history.
	 * @returns {number}
	 * @protected
	 */
	_inlineBytesInHistory() {
		const history = this.chatSession?.getHistory?.() ?? [];
		let total = 0;
		for (const turn of history) {
			for (const part of turn?.parts ?? []) {
				const data = part?.inlineData?.data;
				if (data) total += Math.floor(data.length * 3 / 4);
			}
		}
		return total;
	}

	// ── Chat Session Management ──────────────────────────────────────────────

	/**
	 * Creates a new chat session with the given history.
	 * Internal helper used by init, seed, clearHistory, reset.
	 * @param {Array} [history=[]]
	 * @returns {Object} The new chat session
	 * @protected
	 */
	_createChatSession(history = []) {
		const opts = this._getChatCreateOptions();
		opts.history = history;
		if (!this.genAIClient) throw new Error(`${this.constructor.name}: client not ready. Call init() first.`);
		return this.genAIClient.chats.create(opts);
	}

	/**
	 * Retrieves the current conversation history.
	 * @param {boolean} [curated=false]
	 * @returns {Array<Object>}
	 */
	getHistory(curated = false) {
		if (!this.chatSession) {
			log.warn("Chat session not initialized. No history available.");
			return [];
		}
		return this.chatSession.getHistory(curated);
	}

	/**
	 * Clears conversation history. Recreates chat session with empty history.
	 * Subclasses may override to preserve seeded examples.
	 * @returns {Promise<void>}
	 */
	async clearHistory() {
		if (!this.chatSession) {
			log.warn(`Cannot clear history: chat not initialized.`);
			return;
		}
		this.chatSession = this._createChatSession([]);
		this.lastResponseMetadata = null;
		this._cumulativeUsage = { promptTokens: 0, responseTokens: 0, thoughtsTokens: 0, cachedTokens: 0, totalTokens: 0, attempts: 0 };
		log.debug(`${this.constructor.name}: Conversation history cleared.`);
	}

	// ── Few-Shot Seeding ─────────────────────────────────────────────────────

	/**
	 * Seeds the chat session with example input/output pairs for few-shot learning.
	 * @param {TransformationExample[]} examples - Array of example objects
	 * @param {Object} [opts={}] - Key configuration
	 * @param {string} [opts.promptKey='PROMPT'] - Key for input data in examples
	 * @param {string} [opts.answerKey='ANSWER'] - Key for output data in examples
	 * @param {string} [opts.contextKey='CONTEXT'] - Key for optional context
	 * @param {string} [opts.explanationKey='EXPLANATION'] - Key for optional explanations
	 * @param {string} [opts.systemPromptKey='SYSTEM'] - Key for system prompt overrides in examples
	 * @param {'json'|'text'} [opts.format='json'] - Model-turn format: 'json' wraps answers in a {data} envelope (Transformer protocol); 'text' stores ANSWER verbatim (prose agents like Chat)
	 * @returns {Promise<Array>} The updated chat history
	 */
	async seed(examples, opts = {}) {
		await this._ensureClient();
		await this.init();

		if (!examples || !Array.isArray(examples) || examples.length === 0) {
			log.debug("No examples provided. Skipping seeding.");
			return this.getHistory();
		}

		const promptKey = opts.promptKey || 'PROMPT';
		const answerKey = opts.answerKey || 'ANSWER';
		const contextKey = opts.contextKey || 'CONTEXT';
		const explanationKey = opts.explanationKey || 'EXPLANATION';
		const systemPromptKey = opts.systemPromptKey || 'SYSTEM';
		const format = opts.format || 'json';

		// Check for system prompt override in examples
		const instructionExample = examples.find(ex => ex[systemPromptKey]);
		if (instructionExample) {
			log.debug(`Found system prompt in examples; reinitializing chat.`);
			this.systemPrompt = instructionExample[systemPromptKey];
			this.chatConfig.systemInstruction = /** @type {string} */ (this.systemPrompt);
			await this.init(true);
		}

		log.debug(`Seeding chat with ${examples.length} examples...`);
		const historyToAdd = [];

		for (const example of examples) {
			const contextValue = example[contextKey] || "";
			const promptValue = example[promptKey] || "";
			const answerValue = example[answerKey] || "";
			const explanationValue = example[explanationKey] || "";
			let userText = "";
			const modelResponse = {};

			if (contextValue) {
				const contextText = isJSON(contextValue) ? JSON.stringify(contextValue, null, 2) : contextValue;
				userText += `CONTEXT:\n${contextText}\n\n`;
			}

			if (promptValue) {
				const promptText = isJSON(promptValue) ? JSON.stringify(promptValue, null, 2) : promptValue;
				userText += promptText;
			}

			let modelText;
			if (format === 'text') {
				modelText = isJSON(answerValue) ? JSON.stringify(answerValue, null, 2) : String(answerValue || '');
				if (explanationValue) log.warn('seed(): EXPLANATION has no representation in text format; ignored.');
			} else {
				if (answerValue) modelResponse.data = answerValue;
				if (explanationValue) modelResponse.explanation = explanationValue;
				modelText = JSON.stringify(modelResponse, null, 2);
			}

			if (userText.trim().length && modelText.trim().length > 0) {
				historyToAdd.push({ role: 'user', parts: [{ text: userText.trim() }] });
				historyToAdd.push({ role: 'model', parts: [{ text: modelText.trim() }] });
			}
		}

		const currentHistory = this.chatSession?.getHistory() || [];
		log.debug(`Adding ${historyToAdd.length} items to chat history (${currentHistory.length} existing)...`);

		this.chatSession = this._createChatSession([...currentHistory, ...historyToAdd]);

		this.exampleCount = currentHistory.length + historyToAdd.length;

		const newHistory = this.chatSession.getHistory();
		log.debug(`Chat session now has ${newHistory.length} history items.`);
		return newHistory;
	}

	// ── Response Metadata ────────────────────────────────────────────────────

	/**
	 * Captures response metadata (model version, token counts) from an API response.
	 * @param {Object} response - The API response object
	 * @protected
	 */
	_captureMetadata(response) {
		const modelStatus = response?.modelStatus || null;
		const promptTokens = response.usageMetadata?.promptTokenCount || 0;
		const responseTokens = response.usageMetadata?.candidatesTokenCount || 0;
		const thoughtsTokens = response.usageMetadata?.thoughtsTokenCount || 0;
		// NB: promptTokenCount INCLUDES cachedContentTokenCount — see computeCost().
		const cachedTokens = response.usageMetadata?.cachedContentTokenCount || 0;
		this.lastResponseMetadata = {
			modelVersion: response.modelVersion || null,
			requestedModel: this.modelName,
			promptTokens,
			responseTokens,
			thoughtsTokens,
			cachedTokens,
			// totalTokenCount includes thoughts; fall back to summing the parts.
			totalTokens: response.usageMetadata?.totalTokenCount || (promptTokens + responseTokens + thoughtsTokens),
			timestamp: Date.now(),
			groundingMetadata: response.candidates?.[0]?.groundingMetadata || null,
			modelStatus,
			trafficType: response.usageMetadata?.trafficType || null,
			serviceTier: response.usageMetadata?.serviceTier || null
		};
		if (modelStatus === 'DEPRECATED' && !this._deprecationWarned) {
			log.warn(`Model "${this.modelName}" is marked DEPRECATED by Google. Plan migration.`);
			this._deprecationWarned = true;
		}
	}

	/**
	 * Zeroes the cumulative usage counters. Call once at the start of any method
	 * that makes one or more API round-trips, before the first `_accumulateUsage()`.
	 * @protected
	 */
	_resetUsage() {
		this._cumulativeUsage = {
			promptTokens: 0, responseTokens: 0, thoughtsTokens: 0,
			cachedTokens: 0, totalTokens: 0, attempts: 0
		};
	}

	/**
	 * Captures metadata from `response` and ADDS its token counts to the running
	 * cumulative total. Call once per API round-trip.
	 *
	 * Multi-round methods (agent tool loops, Transformer retries) make several
	 * calls per turn; assigning from the final response only — as the tool loops
	 * used to — reports the last round and undercounts the turn several-fold,
	 * because `promptTokens` grows with the accumulated history so the final
	 * round looks plausibly large on its own.
	 *
	 * `attempts` becomes the number of API round-trips in the turn.
	 *
	 * @param {Object} response - A single API response (or a stream's final chunk)
	 * @protected
	 */
	_accumulateUsage(response) {
		this._captureMetadata(response);
		if (!this._cumulativeUsage) this._resetUsage();

		const meta = this.lastResponseMetadata;
		const cumulative = this._cumulativeUsage;
		cumulative.promptTokens += meta.promptTokens || 0;
		cumulative.responseTokens += meta.responseTokens || 0;
		cumulative.thoughtsTokens += meta.thoughtsTokens || 0;
		cumulative.cachedTokens += meta.cachedTokens || 0;
		cumulative.totalTokens += meta.totalTokens || 0;
		cumulative.attempts += 1;
	}

	/**
	 * Creates a per-round usage accumulator for a streamed response.
	 *
	 * `stream()` used to yield `usage: this.getLastUsage()` without ever reading
	 * `usageMetadata` off the stream — so the `done` event carried `null` on a
	 * fresh instance, or stale numbers from an unrelated earlier call on a reused
	 * one. `@google/genai` emits `usageMetadata` on stream chunks holding the
	 * running totals for that round, so the LAST chunk carrying it has the round's
	 * final counts. Grounding metadata can arrive on any chunk.
	 *
	 * Call `track(chunk)` for every chunk, then `commit()` once the round's stream
	 * is exhausted.
	 *
	 * @returns {{ track: (chunk: any) => void, commit: () => void }}
	 * @protected
	 */
	_streamUsage() {
		let usageChunk = null;
		let groundingMetadata = null;
		return {
			track: (chunk) => {
				if (chunk?.usageMetadata) usageChunk = chunk;
				const grounding = chunk?.candidates?.[0]?.groundingMetadata;
				if (grounding) groundingMetadata = grounding;
			},
			commit: () => {
				if (!usageChunk) return;
				this._accumulateUsage(groundingMetadata
					? { ...usageChunk, candidates: [{ groundingMetadata }] }
					: usageChunk);
			}
		};
	}

	/**
	 * Extracts the user-visible text parts of a stream chunk.
	 *
	 * Reads EVERY part, not just `parts[0]` — a chunk can split text across parts,
	 * or carry a thought summary followed by answer text, and indexing `[0]`
	 * silently truncates the rest. `thought` parts are skipped: thought summaries
	 * must not be concatenated into the answer.
	 *
	 * @param {any} chunk
	 * @returns {string[]}
	 * @protected
	 */
	_chunkTextParts(chunk) {
		const parts = chunk?.candidates?.[0]?.content?.parts;
		if (!Array.isArray(parts)) return [];
		return parts.filter(p => p?.text && !p.thought).map(p => p.text);
	}

	/**
	 * Returns structured usage data from the last API call for billing verification.
	 * Includes CUMULATIVE token counts across all retry attempts.
	 * @returns {UsageData|null} Usage data or null if no API call has been made.
	 */
	getLastUsage() {
		if (!this.lastResponseMetadata) return null;

		const meta = this.lastResponseMetadata;
		const cumulative = this._cumulativeUsage || { promptTokens: 0, responseTokens: 0, totalTokens: 0, thoughtsTokens: 0, cachedTokens: 0, attempts: 1 };
		const useCumulative = cumulative.attempts > 0;

		const promptTokens = useCumulative ? cumulative.promptTokens : meta.promptTokens;
		const responseTokens = useCumulative ? cumulative.responseTokens : meta.responseTokens;
		const thoughtsTokens = useCumulative ? (cumulative.thoughtsTokens || 0) : (meta.thoughtsTokens || 0);
		const totalTokens = useCumulative ? cumulative.totalTokens : meta.totalTokens;
		// Cached tokens accumulate across retries when tracked; otherwise fall back
		// to the last response's value (single-call classes).
		const cachedTokens = useCumulative && cumulative.cachedTokens !== undefined
			? cumulative.cachedTokens
			: (meta.cachedTokens || 0);

		return {
			promptTokens,
			responseTokens,
			thoughtsTokens,
			cachedTokens,
			totalTokens,
			attempts: useCumulative ? cumulative.attempts : 1,
			modelVersion: meta.modelVersion,
			requestedModel: meta.requestedModel,
			timestamp: meta.timestamp,
			groundingMetadata: meta.groundingMetadata || null,
			modelStatus: meta.modelStatus || null,
			trafficType: meta.trafficType || null,
			serviceTier: meta.serviceTier || null,
			estimatedCost: this._estimatedCost(meta.modelVersion, promptTokens, responseTokens, thoughtsTokens, cachedTokens),
			files: this._lastUploadedFiles || []
		};
	}

	/**
	 * Estimated USD cost, preferring the model id the API echoed (`modelVersion`)
	 * and falling back to the requested model when that build isn't priced.
	 * @param {string|null|undefined} modelVersion
	 * @param {number} promptTokens
	 * @param {number} responseTokens
	 * @param {number} [thoughtsTokens=0]
	 * @param {number} [cachedTokens=0] - Cached-content tokens (a SUBSET of promptTokens)
	 * @param {string} [fallbackModel] - Model to price when modelVersion is unpriced (default: this.modelName)
	 * @returns {number|null}
	 * @protected
	 */
	_estimatedCost(modelVersion, promptTokens, responseTokens, thoughtsTokens = 0, cachedTokens = 0, fallbackModel = this.modelName) {
		return computeCost(modelVersion, promptTokens, responseTokens, thoughtsTokens, cachedTokens)
			?? computeCost(fallbackModel, promptTokens, responseTokens, thoughtsTokens, cachedTokens);
	}

	/**
	 * Builds a usage object directly from a single API response, WITHOUT reading
	 * mutable instance state (`lastResponseMetadata`/`_cumulativeUsage`). Safe to
	 * call under concurrent send() calls on a shared instance — unlike
	 * getLastUsage(), which reflects whichever call most recently mutated the
	 * instance and can cross-talk between concurrent sends.
	 * @param {Object} response - A single generateContent() response
	 * @param {number} [attempts=1] - Attempts this call consumed
	 * @param {string} [modelName] - Model this call targeted (default: this.modelName). FileAgent passes its image/speech model.
	 * @returns {UsageData}
	 * @protected
	 */
	_usageFromResponse(response, attempts = 1, modelName = this.modelName) {
		const promptTokens = response?.usageMetadata?.promptTokenCount || 0;
		const responseTokens = response?.usageMetadata?.candidatesTokenCount || 0;
		const thoughtsTokens = response?.usageMetadata?.thoughtsTokenCount || 0;
		const cachedTokens = response?.usageMetadata?.cachedContentTokenCount || 0;
		const totalTokens = response?.usageMetadata?.totalTokenCount || (promptTokens + responseTokens + thoughtsTokens);
		const modelVersion = response?.modelVersion || null;
		return {
			promptTokens,
			responseTokens,
			thoughtsTokens,
			cachedTokens,
			totalTokens,
			attempts,
			modelVersion,
			requestedModel: modelName,
			model: modelName,
			timestamp: Date.now(),
			groundingMetadata: response?.candidates?.[0]?.groundingMetadata || null,
			modelStatus: response?.modelStatus || null,
			trafficType: response?.usageMetadata?.trafficType || null,
			serviceTier: response?.usageMetadata?.serviceTier || null,
			estimatedCost: this._estimatedCost(modelVersion, promptTokens, responseTokens, thoughtsTokens, cachedTokens, modelName)
		};
	}

	// ── Token Estimation ─────────────────────────────────────────────────────

	/**
	 * Estimates INPUT token count for a payload before sending.
	 * Includes system prompt + chat history + your new message.
	 * @param {Object|string} nextPayload - The next message to estimate
	 * @returns {Promise<{ inputTokens: number }>}
	 */
	async estimate(nextPayload) {
		const contents = [];

		if (this.systemPrompt) {
			contents.push({ parts: [{ text: this.systemPrompt }] });
		}

		if (this.chatSession && typeof this.chatSession.getHistory === "function") {
			const history = this.chatSession.getHistory();
			if (Array.isArray(history) && history.length > 0) {
				contents.push(...history);
			}
		}

		const nextMessage = typeof nextPayload === "string"
			? nextPayload
			: JSON.stringify(nextPayload, null, 2);

		contents.push({ parts: [{ text: nextMessage }] });

		const client = await this._ensureClient();
		const resp = await this._withRetry(() => client.models.countTokens({
			model: this.modelName,
			contents,
		}));

		return { inputTokens: resp.totalTokens };
	}

	/**
	 * Estimates the INPUT cost of sending a payload based on model pricing.
	 * @param {Object|string} nextPayload - The next message to estimate
	 * @returns {Promise<Object>} Cost estimation
	 */
	async estimateCost(nextPayload) {
		const tokenInfo = await this.estimate(nextPayload);
		const pricing = resolvePricing(this.modelName);

		return {
			inputTokens: tokenInfo.inputTokens,
			model: this.modelName,
			pricing,
			estimatedInputCost: pricing ? (tokenInfo.inputTokens / 1_000_000) * pricing.input : null,
			note: pricing
				? 'Cost is for input tokens only; output cost depends on response length'
				: `No pricing known for model "${this.modelName}"; estimatedInputCost is null`
		};
	}

	// ── Context Caching ─────────────────────────────────────────────────────

	/**
	 * Creates a cached content resource for cost reduction on repeated prompts.
	 * Auto-populates model and systemInstruction from this instance if not provided.
	 * @param {Object} [config={}] - Cache configuration
	 * @param {string} [config.model] - Model (defaults to this.modelName)
	 * @param {string} [config.ttl] - Time-to-live (e.g., '3600s')
	 * @param {string} [config.displayName] - Human-readable name
	 * @param {Array} [config.contents] - Content to cache
	 * @param {string} [config.systemInstruction] - System prompt to cache (defaults to the instance's
	 *   request-time system instruction, `chatConfig.systemInstruction`, e.g. CodeAgent's built prompt;
	 *   falls back to this.systemPrompt)
	 * @param {Array} [config.tools] - Tools to cache (defaults to this instance's tools, including grounding)
	 * @param {Object} [config.toolConfig] - Tool configuration to cache (defaults to this instance's toolConfig)
	 * @returns {Promise<Object>} The created cache resource
	 */
	async createCache(config = {}) {
		const cacheConfig = {};
		if (config.ttl) cacheConfig.ttl = config.ttl;
		if (config.displayName) cacheConfig.displayName = config.displayName;
		if (config.contents) cacheConfig.contents = config.contents;
		// Requests with a cache attached may not carry tools/toolConfig (see
		// _getChatCreateOptions), so the cache must hold the instance's own.
		const tools = config.tools ?? this._requestTools();
		if (tools.length > 0) cacheConfig.tools = tools;
		const toolConfig = config.toolConfig ?? this.chatConfig.toolConfig;
		if (toolConfig) cacheConfig.toolConfig = toolConfig;

		// Auto-populate systemInstruction from instance if not provided. Prefer the
		// one requests actually carry (chatConfig.systemInstruction): subclasses
		// such as CodeAgent build it from more than the raw systemPrompt option.
		const sysInstruction = config.systemInstruction !== undefined
			? config.systemInstruction
			: (this.chatConfig.systemInstruction ?? this.systemPrompt);
		if (sysInstruction) cacheConfig.systemInstruction = sysInstruction;

		const client = await this._ensureClient();
		const cached = await this._withRetry(() => client.caches.create({
			model: config.model || this.modelName,
			config: cacheConfig
		}));

		log.debug(`Cache created: ${cached.name}`);
		return cached;
	}

	/**
	 * Retrieves a cached content resource by name.
	 * @param {string} cacheName - Server-generated resource name
	 * @returns {Promise<Object>} The cached content resource
	 */
	async getCache(cacheName) {
		const client = await this._ensureClient();
		return await this._withRetry(() => client.caches.get({ name: cacheName }));
	}

	/**
	 * Lists all cached content resources.
	 * @returns {Promise<Object>} Pager of cached content resources
	 */
	async listCaches() {
		const client = await this._ensureClient();
		const pager = await this._withRetry(() => client.caches.list());
		const results = [];
		for await (const cache of pager) {
			results.push(cache);
		}
		return results;
	}

	/**
	 * Updates a cached content resource (TTL or expiration).
	 * @param {string} cacheName - Server-generated resource name
	 * @param {Object} [config={}] - Update config
	 * @param {string} [config.ttl] - New TTL (e.g., '7200s')
	 * @param {string} [config.expireTime] - New expiration (RFC 3339)
	 * @returns {Promise<Object>} The updated cache resource
	 */
	async updateCache(cacheName, config = {}) {
		const client = await this._ensureClient();
		return await this._withRetry(() => client.caches.update({
			name: cacheName,
			config: {
				...(config.ttl && { ttl: config.ttl }),
				...(config.expireTime && { expireTime: config.expireTime })
			}
		}));
	}

	/**
	 * Deletes a cached content resource.
	 * Clears this.cachedContent if it matches the deleted cache, and rebuilds the
	 * live chat session (history kept) without it.
	 * @param {string} cacheName - Server-generated resource name
	 * @returns {Promise<void>}
	 */
	async deleteCache(cacheName) {
		const client = await this._ensureClient();
		await this._withRetry(() => client.caches.delete({ name: cacheName }));
		log.debug(`Cache deleted: ${cacheName}`);
		if (this.cachedContent === cacheName) {
			this.cachedContent = null;
			// The live session still holds the deleted cache in its config. Rebuild
			// it (keeping history) so the next send restores systemInstruction/tools.
			if (this.chatSession) await this._rebuildChatSession();
		}
	}

	/**
	 * Sets the cached content for this instance and rebuilds the live session (history and seeded examples kept).
	 * @param {string} cacheName - Server-generated cache resource name
	 * @returns {Promise<void>}
	 */
	async useCache(cacheName) {
		this.cachedContent = cacheName;
		this._warnCacheHidesTools();
		// systemInstruction is stripped at request-build time by
		// _getChatCreateOptions() while a cache is attached — NOT deleted from
		// chatConfig, so detaching the cache restores the system prompt.
		// Rebuild (not init(true)) so history and seeded examples survive.
		if (this.chatSession) {
			await this._rebuildChatSession();
		}
		log.debug(`Using cache: ${cacheName}`);
	}

	// ── Rate Limit Retry ────────────────────────────────────────────────────

	/**
	 * Detects whether an error is a 429 / RESOURCE_EXHAUSTED rate-limit error.
	 * @param {Error} error
	 * @returns {boolean}
	 * @private
	 */
	_is429Error(error) {
		const /** @type {any} */ e = error;
		if (e.status === 429 || e.code === 429 || e.httpStatusCode === 429) return true;
		const msg = e.message || '';
		return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
	}

	/**
	 * Detects a 503 / UNAVAILABLE error ("model is experiencing high demand") or a
	 * 529 ("overloaded"; @google/genai 3.8 lists it as retryable from 2027-01-15).
	 * Both are transient: Google returns them under load, and the same request
	 * succeeds later.
	 * @param {Error} error
	 * @returns {boolean}
	 * @private
	 */
	_is503Error(error) {
		const /** @type {any} */ e = error;
		for (const code of [503, 529]) {
			if (e.status === code || e.code === code || e.httpStatusCode === code) return true;
		}
		return (e.message || '').includes('"UNAVAILABLE"');
	}

	/**
	 * Wraps an async function with automatic retry on 429 (RESOURCE_EXHAUSTED),
	 * 503 (UNAVAILABLE) and 529 (overloaded) errors. All are transient; the SDK retries nothing because
	 * ak-gemini passes no `httpOptions.retryOptions`. Uses exponential backoff with
	 * jitter. Every other error is rethrown immediately. A failed chat send records
	 * no history turn, so retrying it is safe.
	 * @param {() => Promise<T>} fn - The async function to execute
	 * @returns {Promise<T>}
	 * @template T
	 * @protected
	 */
	async _withRetry(fn) {
		const maxAttempts = this.resourceExhaustedRetries;
		for (let attempt = 0; attempt <= maxAttempts; attempt++) {
			try {
				return await fn();
			} catch (error) {
				const is429 = this._is429Error(error);
				if ((!is429 && !this._is503Error(error)) || attempt >= maxAttempts) throw error;
				const jitter = Math.random() * 500;
				const delay = this.resourceExhaustedDelay * Math.pow(2, attempt) + jitter;
				const reason = is429 ? 'Rate limited (429)' : `Model unavailable (${/** @type {any} */ (error).status ?? 503})`;
				log.warn(`${reason}. Retrying in ${Math.round(delay)}ms (attempt ${attempt + 1}/${maxAttempts})...`);
				await new Promise(r => setTimeout(r, delay));
			}
		}
	}

	// ── Private Helpers ──────────────────────────────────────────────────────

	/**
	 * Configures the log level based on options, env vars, or NODE_ENV.
	 * @param {string} [logLevel]
	 * @private
	 */
	_configureLogLevel(logLevel) {
		if (logLevel) {
			if (logLevel === 'none') {
				log.level = 'silent';
			} else {
				log.level = logLevel;
			}
		} else if (LOG_LEVEL) {
			log.level = LOG_LEVEL;
		} else if (NODE_ENV === 'dev') {
			log.level = 'debug';
		} else if (NODE_ENV === 'test') {
			log.level = 'warn';
		} else if (NODE_ENV.startsWith('prod')) {
			log.level = 'error';
		} else {
			log.level = 'info';
		}
	}

	/**
	 * Configures thinking settings based on model support.
	 * @param {Object|null|undefined} thinkingConfig
	 * @private
	 */
	_configureThinking(thinkingConfig) {
		if (thinkingConfig === undefined && this.effort === null) return;

		if (thinkingConfig === null) {
			delete this.chatConfig.thinkingConfig;
			log.debug(`thinkingConfig set to null - removed from configuration`);
			return;
		}

		// Unknown model (e.g. a family released after this table): send the config
		// as given and let the API accept or reject it. Dropping it silently is how
		// `effort` was lost on every Gemini 4 model in 2.7.x.
		const caps = thinkingCapabilities(this.modelName);
		if (!caps && NO_THINKING_MODELS.test(this.modelName)) {
			log.warn(`Model ${this.modelName} does not support thinking features. Ignoring thinkingConfig/effort.`);
			return;
		}
		if (!caps) {
			log.debug(`Model ${this.modelName} is not in THINKING_CAPABILITIES; sending thinking config unchanged.`);
		}

		// thinkingBudget: 0 is the long-standing default, but only for models that take a budget.
		const base = caps && !caps.budget ? {} : DEFAULT_THINKING_CONFIG;
		const config = { ...base, ...(thinkingConfig || {}) };

		// `effort` wins over an explicit thinkingLevel/thinkingBudget — it is the
		// cross-package knob and is set deliberately.
		if (this.effort !== null) {
			if (caps && !caps.levels) {
				// Budget-only model (2.x): no thinkingLevel on the wire.
				log.warn(`Model ${this.modelName} has no thinkingLevel; ignoring effort '${this.effort}'. Use thinkingConfig.thinkingBudget instead.`);
			} else {
				config.thinkingLevel = this.effort;
			}
		}

		// A budget on a level-only model (Gemini 4) is a 400. Translate it.
		if (caps && !caps.budget && config.thinkingBudget !== undefined) {
			if (config.thinkingLevel === undefined) {
				const translated = budgetToThinkingLevel(config.thinkingBudget);
				if (translated) config.thinkingLevel = translated;
				log.debug(`Model ${this.modelName} does not accept thinkingBudget; translated ${config.thinkingBudget} to thinkingLevel '${translated ?? '(model default)'}'.`);
			}
			delete config.thinkingBudget;
		}

		if (config.thinkingLevel !== undefined) {
			const requested = String(config.thinkingLevel).toLowerCase();
			const level = clampThinkingLevel(requested, caps ? caps.levels : null);
			if (level !== requested) {
				log.debug(`Thinking level '${requested}' is not accepted by ${this.modelName}; using '${level}'.`);
				config.thinkingLevel = level;
			}
			// thinkingLevel and thinkingBudget are mutually exclusive on the wire.
			delete config.thinkingBudget;
		}

		this.chatConfig.thinkingConfig = config;
		log.debug(`Thinking config applied: ${JSON.stringify(config)}`);
	}

	/**
	 * Validates the cross-package `effort` option.
	 * Throws rather than warns: this runs in the constructor before log levels are
	 * finalized, so a warning could be swallowed.
	 * @param {string|null|undefined} effort
	 * @returns {'minimal'|'low'|'medium'|'high'|'xhigh'|'max'|null}
	 * @protected
	 */
	_normalizeEffort(effort) {
		if (effort === undefined || effort === null) return null;
		const level = String(effort).toLowerCase();
		if (!EFFORT_LEVELS.includes(level)) {
			throw new Error(`Invalid effort "${effort}". Expected one of: ${EFFORT_LEVELS.join(', ')}.`);
		}
		return /** @type {any} */ (level);
	}
}

export default BaseGemini;
