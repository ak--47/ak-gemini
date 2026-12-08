/**
 * @fileoverview ToolAgent class — AI agent with user-provided tools.
 * Extends BaseGemini with automatic tool-use loops for both streaming
 * and non-streaming conversations.
 */

import BaseGemini from './base.js';
import log from './logger.js';

/**
 * @typedef {import('../types').ToolAgentOptions} ToolAgentOptions
 * @typedef {import('../types').AgentResponse} AgentResponse
 * @typedef {import('../types').AgentStreamEvent} AgentStreamEvent
 */

/**
 * Execute async task factories with a concurrency limit.
 * @param {Array<() => Promise<any>>} tasks
 * @param {number} concurrency - Infinity for unlimited, 1 for sequential
 * @returns {Promise<any[]>} Results in same order as tasks
 */
async function runWithConcurrency(tasks, concurrency) {
	if (concurrency === Infinity) return Promise.all(tasks.map(t => t()));
	if (concurrency === 1) {
		const results = [];
		for (const t of tasks) results.push(await t());
		return results;
	}
	const results = new Array(tasks.length);
	let next = 0;
	async function worker() {
		while (next < tasks.length) {
			const i = next++;
			results[i] = await tasks[i]();
		}
	}
	await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
	return results;
}

/**
 * AI agent that uses user-provided tools to accomplish tasks.
 * Automatically manages the tool-use loop: when the model decides to call
 * a tool, the agent executes it via your toolExecutor, sends the result back,
 * and continues until the model produces a final text response.
 *
 * Ships with zero built-in tools — you provide everything via the constructor.
 *
 * @example
 * ```javascript
 * import { ToolAgent } from 'ak-gemini';
 *
 * const agent = new ToolAgent({
 *   systemPrompt: 'You are a research assistant.',
 *   tools: [
 *     {
 *       name: 'http_get',
 *       description: 'Fetch a URL and return its contents',
 *       parametersJsonSchema: {
 *         type: 'object',
 *         properties: { url: { type: 'string', description: 'The URL to fetch' } },
 *         required: ['url']
 *       }
 *     }
 *   ],
 *   toolExecutor: async (toolName, args) => {
 *     if (toolName === 'http_get') {
 *       const res = await fetch(args.url);
 *       return { status: res.status, body: await res.text() };
 *     }
 *     throw new Error(`Unknown tool: ${toolName}`);
 *   }
 * });
 *
 * const result = await agent.chat('Fetch https://api.example.com/data and summarize it');
 * console.log(result.text);      // Agent's summary
 * console.log(result.toolCalls); // [{ name: 'http_get', args: {...}, result: {...} }]
 * ```
 */
class ToolAgent extends BaseGemini {
	/**
	 * @param {ToolAgentOptions} [options={}]
	 */
	constructor(options = {}) {
		if (options.systemPrompt === undefined) {
			options = { ...options, systemPrompt: 'You are a helpful AI assistant.' };
		}

		super(options);

		// ── Tools ──
		this.tools = options.tools || [];
		this.toolExecutor = options.toolExecutor || null;

		// Validate: if tools provided, executor is required (and vice versa)
		if (this.tools.length > 0 && !this.toolExecutor) {
			throw new Error("ToolAgent: tools provided without a toolExecutor. Provide a toolExecutor function to handle tool calls.");
		}
		if (this.toolExecutor && this.tools.length === 0) {
			throw new Error("ToolAgent: toolExecutor provided without tools. Provide tool declarations so the model knows what tools are available.");
		}

		// ── Parallel execution ──
		this.parallelToolCalls = options.parallelToolCalls ?? true;
		/** @private */
		this._concurrency = this.parallelToolCalls === true ? Infinity
			: this.parallelToolCalls === false ? 1
			: this.parallelToolCalls;

		// ── Tool loop config ──
		this.maxToolRounds = options.maxToolRounds ?? 10;
		this.onToolCall = options.onToolCall || null;
		this.onBeforeExecution = options.onBeforeExecution || null;
		this.onToolResult = options.onToolResult || null;
		this.writeDir = options.writeDir || null;
		this._stopped = false;

		// ── Apply tools to chat config ──
		if (this.tools.length > 0) {
			this.chatConfig.tools = [{ functionDeclarations: this.tools }];
			this.chatConfig.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
		}

		log.debug(`ToolAgent created with ${this.tools.length} tools`);
	}

	// ── Non-Streaming Chat ───────────────────────────────────────────────────

	/**
	 * Send a message and get a complete response (non-streaming).
	 * Automatically handles the tool-use loop.
	 *
	 * @param {string} message - The user's message
	 * @param {Object} [opts={}] - Per-message options
	 * @param {Record<string, string>} [opts.labels] - Per-message billing labels
	 * @param {import('../types').FileInput|import('../types').FileInput[]} [opts.files] - Files sent after the message (strict)
	 * @returns {Promise<AgentResponse>} Response with text, toolCalls, and usage
	 */
	async chat(message, opts = {}) {
		if (!this.chatSession) await this.init();
		this._stopped = false;

		const allToolCalls = [];
		// undefined unless there are per-message label overrides; see _getSendConfig()
		const sendConfig = this._getSendConfig(opts.labels);
		const { message: userMessage } = await this._buildUserParts(message, opts.files, { stateful: true });

		this._resetUsage();
		let response = await this._withRetry(() => this.chatSession.sendMessage({
			message: userMessage,
			...(sendConfig && { config: sendConfig })
		}));
		this._accumulateUsage(response);

		for (let round = 0; round < this.maxToolRounds; round++) {
			if (this._stopped) break;

			const functionCalls = response.functionCalls;
			if (!functionCalls || functionCalls.length === 0) break;

			const tasks = functionCalls.map(call => async () => {
				const result = await this._runToolCall(call.name, call.args);
				return { id: call.id, name: call.name, args: call.args, result };
			});

			const toolResults = await runWithConcurrency(tasks, this._concurrency);
			for (const r of toolResults) allToolCalls.push({ name: r.name, args: r.args, result: r.result });

			// Send function responses back to the model
			response = await this._withRetry(() => this.chatSession.sendMessage({
				message: toolResults.map(r => ({
					functionResponse: {
						id: r.id,
						name: r.name,
						response: { output: r.result }
					}
				})),
				...(sendConfig && { config: sendConfig })
			}));
			this._accumulateUsage(response);
		}

		// The loop also ends at maxToolRounds. Warn only when the model still
		// wanted tools; a final text answer at the limit is a complete reply.
		const hitLimit = !this._stopped && (response.functionCalls?.length ?? 0) > 0;
		if (hitLimit) log.warn(`ToolAgent: max tool rounds (${this.maxToolRounds}) reached with tool calls pending`);

		return {
			// Not response.text: the SDK getter console.warns when functionCall parts remain.
			text: this._chunkTextParts(response).join(''),
			toolCalls: allToolCalls,
			usage: this.getLastUsage(),
			...(hitLimit && { warning: 'Max tool rounds reached' })
		};
	}

	// ── Streaming ────────────────────────────────────────────────────────────

	/**
	 * Send a message and stream the response as events.
	 * Automatically handles the tool-use loop between streamed rounds.
	 *
	 * Event types:
	 * - `text` — A chunk of the agent's text response
	 * - `tool_call` — The agent is about to call a tool
	 * - `tool_result` — A tool finished executing
	 * - `done` — The agent finished
	 *
	 * @param {string} message - The user's message
	 * @param {Object} [opts={}] - Per-message options
	 * @yields {AgentStreamEvent}
	 */
	async *stream(message, opts = {}) {
		if (!this.chatSession) await this.init();
		this._stopped = false;

		const allToolCalls = [];
		let fullText = '';
		// undefined unless there are per-message label overrides; see _getSendConfig()
		const sendConfig = this._getSendConfig(opts.labels);
		const { message: userMessage } = await this._buildUserParts(message, opts.files, { stateful: true });

		this._resetUsage();
		let streamResponse = await this._withRetry(() => this.chatSession.sendMessageStream({
			message: userMessage,
			...(sendConfig && { config: sendConfig })
		}));

		for (let round = 0; round < this.maxToolRounds; round++) {
			if (this._stopped) break;

			const { text, functionCalls } = yield* this._streamRound(streamResponse);
			streamResponse = null;
			fullText += text;

			// No tool calls — we're done
			if (functionCalls.length === 0) {
				yield {
					type: 'done',
					fullText,
					usage: this.getLastUsage()
				};
				return;
			}

			// Execute tools and yield events
			const toolResults = [];
			if (this._concurrency === 1) {
				// Sequential: yield tool_call, execute, yield tool_result for each
				for (const call of functionCalls) {
					if (this._stopped) break;

					yield { type: 'tool_call', toolName: call.name, args: call.args };

					const result = await this._runToolCall(call.name, call.args);

					allToolCalls.push({ name: call.name, args: call.args, result });
					yield { type: 'tool_result', toolName: call.name, result };

					toolResults.push({ id: call.id, name: call.name, result });
				}
			} else {
				// Parallel: yield all tool_call events, execute all, yield all tool_result events
				for (const call of functionCalls) {
					yield { type: 'tool_call', toolName: call.name, args: call.args };
				}

				const tasks = functionCalls.map(call => async () => {
					const result = await this._runToolCall(call.name, call.args);
					return { id: call.id, name: call.name, args: call.args, result };
				});

				const results = await runWithConcurrency(tasks, this._concurrency);
				for (const r of results) {
					allToolCalls.push({ name: r.name, args: r.args, result: r.result });
					yield { type: 'tool_result', toolName: r.name, result: r.result };
					toolResults.push({ id: r.id, name: r.name, result: r.result });
				}
			}

			// Gemini requires exactly one functionResponse per functionCall in the
			// preceding turn. A stop() partway through the sequential branch above
			// leaves toolResults short, and sending a partial set is a 400. Bail out
			// of the round before the send — matches CodeAgent.stream().
			if (this._stopped) break;

			// Send function responses back and get next stream
			streamResponse = await this._withRetry(() => this.chatSession.sendMessageStream({
				message: toolResults.map(r => ({
					functionResponse: {
						id: r.id,
						name: r.name,
						response: { output: r.result }
					}
				})),
				...(sendConfig && { config: sendConfig })
			}));
		}

		// The loop can exit with a sent-but-unread stream (round limit, or stop()
		// after the send). Read it like any round: the SDK records the turn only
		// once the stream is consumed, and its text and usage belong to this turn.
		let pendingCalls = false;
		if (streamResponse) {
			const { text, functionCalls } = yield* this._streamRound(streamResponse);
			fullText += text;
			pendingCalls = functionCalls.length > 0;
		}

		// Stopped, or maxToolRounds reached. At the limit, warn only when the
		// model still wanted tools; a final text answer is a complete reply.
		let warning = null;
		if (this._stopped) warning = 'Agent was stopped';
		else if (pendingCalls) {
			warning = 'Max tool rounds reached';
			log.warn(`ToolAgent: max tool rounds (${this.maxToolRounds}) reached with tool calls pending`);
		}

		yield {
			type: 'done',
			fullText,
			usage: this.getLastUsage(),
			...(warning && { warning })
		};
	}

	// ── Tool Call Lifecycle ─────────────────────────────────────────────────

	/**
	 * Runs one tool call through the lifecycle every path shares:
	 * 1. `onToolCall(name, args)` — notify only; not awaited, errors logged.
	 * 2. `onBeforeExecution(name, args)` — gate; `false` or a throw denies.
	 * 3. `toolExecutor(name, args)` — skipped on denial; a throw becomes `{ error }`.
	 * 4. `onToolResult(name, args, result)` — after the run or the denial; not awaited, errors logged.
	 * @private
	 * @param {string} name
	 * @param {Record<string, any>} args
	 * @returns {Promise<any>} The tool result (or the denied / error result)
	 */
	async _runToolCall(name, args) {
		this._notify('onToolCall', this.onToolCall, name, args);

		let denied = false;
		if (this.onBeforeExecution) {
			// A throwing gate is a denial: an approval check that fails must not run the tool.
			try {
				denied = (await this.onBeforeExecution(name, args)) === false;
			} catch (e) {
				log.warn(`onBeforeExecution callback error, denying ${name}: ${e.message}`);
				denied = true;
			}
		}

		let result;
		if (denied) {
			result = { error: 'Execution denied by onBeforeExecution callback' };
		} else {
			try {
				result = await this.toolExecutor(name, args);
			} catch (err) {
				log.warn(`Tool ${name} failed: ${err.message}`);
				result = { error: err.message };
			}
		}

		this._notify('onToolResult', this.onToolResult, name, args, result);
		return result;
	}

	/**
	 * Calls a notify-only hook. Neither a sync throw nor an async rejection
	 * reaches the agent loop; both are logged at warn.
	 * @private
	 * @param {string} label - Hook name for the log line
	 * @param {Function|null} fn
	 * @param {...any} args
	 */
	_notify(label, fn, ...args) {
		if (!fn) return;
		try {
			const ret = fn(...args);
			if (ret && typeof ret.then === 'function') {
				ret.then(undefined, (e) => log.warn(`${label} callback error: ${e?.message ?? e}`));
			}
		} catch (e) {
			log.warn(`${label} callback error: ${e.message}`);
		}
	}
	// ── Stop ────────────────────────────────────────────────────────────────

	/**
	 * Stop the agent before the next tool execution round.
	 * If called during a chat() or stream() loop, the agent will finish
	 * the current round and then stop.
	 */
	stop() {
		this._stopped = true;
		log.info('ToolAgent stopped');
	}
}

export default ToolAgent;
