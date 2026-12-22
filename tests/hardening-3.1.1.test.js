/**
 * @fileoverview Offline (mocked) regression tests for the 3.1.1 hardening audit.
 * No network: the REAL @google/genai Chat class is used (so history recording is
 * the SDK's own), but `genAIClient.models.generateContent` / `generateContentStream`
 * are replaced with stubs on the instance.
 */

import { jest } from '@jest/globals';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GenerateContentResponse } from '@google/genai';
import { Transformer, ToolAgent, CodeAgent, Chat, Embedding, ImageGenerator, FileAgent, log } from '../index.js';

const KEY = { apiKey: 'test-key', logLevel: 'silent' };

function resp(parts) {
	return Object.assign(new GenerateContentResponse(), {
		candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
		modelVersion: 'gemini-2.5-flash',
		usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 }
	});
}
const fc = (name, args, id) => ({ functionCall: { name, args, id } });

/** Scripted responses; records every request's `contents`. */
function stubModels(instance, script) {
	const requests = [];
	let i = 0;
	const next = () => {
		const r = script[i++];
		if (!r) throw new Error(`stub: no scripted response for call ${i}`);
		return r;
	};
	instance.genAIClient.models.generateContent = jest.fn(async (params) => {
		requests.push(structuredClone(params.contents));
		return next();
	});
	instance.genAIClient.models.generateContentStream = jest.fn(async (params) => {
		requests.push(structuredClone(params.contents));
		const r = next();
		return (async function* () { yield r; })();
	});
	return requests;
}

/** Every model turn with a functionCall must be followed by a user turn of functionResponses. */
function danglingCalls(contents) {
	const bad = [];
	contents.forEach((turn, idx) => {
		const hasCall = turn.role === 'model' && (turn.parts || []).some(p => p.functionCall);
		if (!hasCall) return;
		const nextTurn = contents[idx + 1];
		const answered = nextTurn && (nextTurn.parts || []).some(p => p.functionResponse);
		if (!answered) bad.push(idx);
	});
	return bad;
}

async function collect(gen) {
	const events = [];
	for await (const e of gen) events.push(e);
	return events;
}

describe('hardening 3.1.1 (offline)', () => {

	// ── C1: stream() drops the final answer after max rounds / retry limit ──
	describe('C1 stream() reads the response to its last tool-result send', () => {
		it('ToolAgent.stream at maxToolRounds yields the final answer and closes the turn', async () => {
			const agent = new ToolAgent({
				...KEY,
				maxToolRounds: 1,
				tools: [{ name: 'lookup', description: 'x', parametersJsonSchema: { type: 'object' } }],
				toolExecutor: async () => 'ok'
			});
			await agent.init();
			stubModels(agent, [
				resp([fc('lookup', {}, 'c1')]),
				resp([{ text: 'FINAL ANSWER' }])
			]);

			const events = await collect(agent.stream('go'));
			const done = events.find(e => e.type === 'done');

			expect(done.fullText).toContain('FINAL ANSWER');
			expect(danglingCalls(agent.getHistory(true))).toEqual([]);
		});

		it('CodeAgent.stream at the retry limit yields the [RETRY LIMIT REACHED] summary', async () => {
			const dir = mkdtempSync(join(tmpdir(), 'akg-hardening-'));
			const agent = new CodeAgent({ ...KEY, workingDirectory: dir, maxRetries: 1 });
			await agent.init();
			stubModels(agent, [
				resp([fc('run_bash', { command: 'exit 1', purpose: 'fail' }, 'c1')]),
				resp([{ text: 'SUMMARY: I could not do it' }])
			]);

			const events = await collect(agent.stream('go'));
			const done = events.find(e => e.type === 'done');

			expect(done.warning).toBe('Retry limit reached');
			expect(done.fullText).toContain('SUMMARY');
			expect(danglingCalls(agent.getHistory(true))).toEqual([]);
		});
	});

	// ── C3: onBeforeExecution that throws must deny, not allow ──
	describe('C3 approval gate fails closed', () => {
		it('ToolAgent.chat does not run the tool when onBeforeExecution throws', async () => {
			const toolExecutor = jest.fn(async () => 'ran');
			const agent = new ToolAgent({
				...KEY,
				tools: [{ name: 'rm_rf', description: 'x', parametersJsonSchema: { type: 'object' } }],
				toolExecutor,
				onBeforeExecution: async () => { throw new Error('approval service down'); }
			});
			await agent.init();
			stubModels(agent, [resp([fc('rm_rf', {}, 'c1')]), resp([{ text: 'done' }])]);

			await agent.chat('go');
			expect(toolExecutor).not.toHaveBeenCalled();
		});

		it('ToolAgent.stream does not run the tool when onBeforeExecution throws', async () => {
			const toolExecutor = jest.fn(async () => 'ran');
			const agent = new ToolAgent({
				...KEY,
				tools: [{ name: 'rm_rf', description: 'x', parametersJsonSchema: { type: 'object' } }],
				toolExecutor,
				onBeforeExecution: async () => { throw new Error('approval service down'); }
			});
			await agent.init();
			stubModels(agent, [resp([fc('rm_rf', {}, 'c1')]), resp([{ text: 'done' }])]);

			await collect(agent.stream('go'));
			expect(toolExecutor).not.toHaveBeenCalled();
		});

		it('CodeAgent does not run bash when onBeforeExecution throws', async () => {
			const dir = mkdtempSync(join(tmpdir(), 'akg-hardening-'));
			const agent = new CodeAgent({
				...KEY,
				workingDirectory: dir,
				onBeforeExecution: async () => { throw new Error('approval service down'); }
			});
			const result = await agent._executeBash('echo GATE_BYPASSED', 'probe');
			expect(result.stdout).not.toContain('GATE_BYPASSED');
			expect(result.denied).toBe(true);
		});

		it('CodeAgent does not run code when onBeforeExecution throws', async () => {
			const dir = mkdtempSync(join(tmpdir(), 'akg-hardening-'));
			const agent = new CodeAgent({
				...KEY,
				workingDirectory: dir,
				onBeforeExecution: async () => { throw new Error('approval service down'); }
			});
			const result = await agent._executeCode('console.log("GATE_BYPASSED")', 'probe', 'execute_code');
			expect(result.stdout).not.toContain('GATE_BYPASSED');
			expect(result.denied).toBe(true);
		});
	});

	// ── C4: grounding override / updateSystemPrompt wipe seeded examples ──
	describe('C4 Transformer keeps seeded examples', () => {
		const examples = [{ PROMPT: { x: 1 }, ANSWER: { y: 'EXAMPLE_ONE' } }];

		it('send(..., { enableGrounding: true }) still sends the seeded examples', async () => {
			const t = new Transformer({ ...KEY });
			await t.seed(examples);
			const requests = stubModels(t, [resp([{ text: '{"y":"ok"}' }])]);

			await t.send({ x: 2 }, { enableGrounding: true });
			expect(JSON.stringify(requests[0])).toContain('EXAMPLE_ONE');
		});

		it('updateSystemPrompt() keeps the seeded examples', async () => {
			const t = new Transformer({ ...KEY });
			await t.seed(examples);
			expect(t.getHistory()).toHaveLength(2);

			await t.updateSystemPrompt('New prompt.');
			expect(t.getHistory()).toHaveLength(2);
			expect(t.exampleCount).toBe(2);
			expect(t.chatSession.config.systemInstruction).toBe('New prompt.');
		});
	});

	// ── C5: deleteCache() must detach the cache from the live session ──
	describe('C5 deleteCache() rebuilds the live chat session', () => {
		it('next send carries no cachedContent and restores systemInstruction', async () => {
			const chat = new Chat({ ...KEY, systemPrompt: 'SYS' });
			await chat.init();
			chat.genAIClient.caches.delete = jest.fn(async () => ({}));
			await chat.useCache('cachedContents/abc');

			const seen = [];
			chat.genAIClient.models.generateContent = jest.fn(async (params) => {
				seen.push(params.config);
				return resp([{ text: 'hi' }]);
			});

			await chat.deleteCache('cachedContents/abc');
			await chat.send('hello');

			expect(seen[0].cachedContent).toBeUndefined();
			expect(seen[0].systemInstruction).toBe('SYS');
		});
	});

	// ── C6: with a cache attached, tools/toolConfig must not be sent ──
	describe('C6 cachedContent request carries no tools/toolConfig', () => {
		it('ToolAgent with cachedContent strips tools and toolConfig from the request config', () => {
			const agent = new ToolAgent({
				...KEY,
				cachedContent: 'cachedContents/abc',
				tools: [{ name: 'lookup', description: 'x', parametersJsonSchema: { type: 'object' } }],
				toolExecutor: async () => 'ok'
			});
			const { config } = agent._getChatCreateOptions();
			expect(config.cachedContent).toBe('cachedContents/abc');
			expect(config.systemInstruction).toBeUndefined();
			expect(config.tools).toBeUndefined();
			expect(config.toolConfig).toBeUndefined();
		});

		it('createCache() copies the instance tools, grounding and toolConfig when none are passed', async () => {
			const agent = new ToolAgent({
				...KEY,
				enableGrounding: true,
				tools: [{ name: 'lookup', description: 'x', parametersJsonSchema: { type: 'object' } }],
				toolExecutor: async () => 'ok'
			});
			let sent;
			agent.genAIClient.caches.create = jest.fn(async (params) => { sent = params; return { name: 'cachedContents/x' }; });
			await agent.createCache({ ttl: '60s' });
			expect(sent.config.tools).toEqual([
				{ functionDeclarations: agent.tools },
				{ googleSearch: {} }
			]);
			expect(sent.config.toolConfig).toEqual({ functionCallingConfig: { mode: 'AUTO' } });
		});
	});

	// ── C8: autoTruncate is Vertex-only ──
	describe('C8 Embedding autoTruncate', () => {
		it('is not sent on the Gemini API', () => {
			const e = new Embedding({ ...KEY, autoTruncate: false });
			expect(e._buildConfig()).not.toHaveProperty('autoTruncate');
		});

		it('is sent on Vertex', () => {
			const e = new Embedding({ vertexai: true, project: 'p', location: 'global', logLevel: 'silent', autoTruncate: false });
			expect(e._buildConfig().autoTruncate).toBe(false);
		});
	});

	// ── C7: 0 must be a legal value ──
	describe('C7 numeric options accept 0', () => {
		it('Transformer maxRetries: 0 and retryDelay: 0', () => {
			const t = new Transformer({ ...KEY, maxRetries: 0, retryDelay: 0 });
			expect(t.maxRetries).toBe(0);
			expect(t.retryDelay).toBe(0);
		});

		it('ToolAgent maxToolRounds: 0', () => {
			const a = new ToolAgent({
				...KEY, maxToolRounds: 0,
				tools: [{ name: 'lookup', description: 'x', parametersJsonSchema: { type: 'object' } }],
				toolExecutor: async () => 'ok'
			});
			expect(a.maxToolRounds).toBe(0);
		});

		it('CodeAgent maxRounds: 0 and timeout: 0', () => {
			const a = new CodeAgent({ ...KEY, maxRounds: 0, timeout: 0 });
			expect(a.maxRounds).toBe(0);
			expect(a.timeout).toBe(0);
		});
	});

	// ── Round 2 (3.2.0) ──

	const LOOKUP = [{ name: 'lookup', description: 'x', parametersJsonSchema: { type: 'object' } }];
	const tmp = () => mkdtempSync(join(tmpdir(), 'akg-hardening-'));

	// ── D1: useCache() keeps history and exampleCount ──
	describe('D1 useCache() keeps the session history', () => {
		it('Chat keeps its conversation', async () => {
			const chat = new Chat({ ...KEY });
			await chat.init();
			stubModels(chat, [resp([{ text: 'hi there' }])]);
			await chat.send('hello');
			expect(chat.getHistory()).toHaveLength(2);

			await chat.useCache('cachedContents/abc');
			expect(chat.getHistory()).toHaveLength(2);
			expect(chat.chatSession.config.cachedContent).toBe('cachedContents/abc');
		});

		it('Transformer keeps seeded examples and exampleCount', async () => {
			const t = new Transformer({ ...KEY });
			await t.seed([{ PROMPT: { x: 1 }, ANSWER: { y: 2 } }]);
			await t.useCache('cachedContents/abc');
			expect(t.getHistory()).toHaveLength(2);
			expect(t.exampleCount).toBe(2);
		});
	});

	// ── D2: createCache() caches the system instruction the requests use ──
	describe('D2 createCache() default systemInstruction', () => {
		it('CodeAgent caches the built system prompt, not the raw option', async () => {
			const agent = new CodeAgent({ ...KEY, workingDirectory: tmp(), systemPrompt: 'EXTRA RULES' });
			await agent.init();
			let sent;
			agent.genAIClient.caches.create = jest.fn(async (params) => { sent = params; return { name: 'cachedContents/x' }; });
			await agent.createCache({ ttl: '60s' });
			expect(sent.config.systemInstruction).toBe(agent.chatConfig.systemInstruction);
			expect(sent.config.systemInstruction).toContain('You are a coding agent');
			expect(sent.config.systemInstruction).toContain('EXTRA RULES');
		});

		it('Chat still caches its systemPrompt; an explicit value still wins', async () => {
			const chat = new Chat({ ...KEY, systemPrompt: 'SYS' });
			const sent = [];
			chat.genAIClient.caches.create = jest.fn(async (params) => { sent.push(params); return { name: 'cachedContents/x' }; });
			await chat.createCache({ ttl: '60s' });
			await chat.createCache({ ttl: '60s', systemInstruction: 'OTHER' });
			expect(sent[0].config.systemInstruction).toBe('SYS');
			expect(sent[1].config.systemInstruction).toBe('OTHER');
		});
	});

	// ── D3: max-rounds warning only when the final round still had function calls ──
	describe('D3 max-rounds warning', () => {
		const toolAgent = () => new ToolAgent({ ...KEY, maxToolRounds: 1, tools: LOOKUP, toolExecutor: async () => 'ok' });
		const codeAgent = () => new CodeAgent({ ...KEY, workingDirectory: tmp(), maxRounds: 1 });
		const writeCall = (id) => fc('write_code', { code: 'x', purpose: 'p' }, id);

		it('ToolAgent.chat: no warning when the last reply is text', async () => {
			const agent = toolAgent();
			await agent.init();
			stubModels(agent, [resp([fc('lookup', {}, 'c1')]), resp([{ text: 'FINAL' }])]);
			const result = await agent.chat('go');
			expect(result.text).toBe('FINAL');
			expect(result).not.toHaveProperty('warning');
		});

		it('ToolAgent.chat: warning when the last reply still calls tools', async () => {
			const agent = toolAgent();
			await agent.init();
			stubModels(agent, [resp([fc('lookup', {}, 'c1')]), resp([fc('lookup', {}, 'c2')])]);
			const result = await agent.chat('go');
			expect(result.warning).toBe('Max tool rounds reached');
		});

		it('ToolAgent.stream: warning only when the last round still calls tools', async () => {
			const a = toolAgent();
			await a.init();
			stubModels(a, [resp([fc('lookup', {}, 'c1')]), resp([{ text: 'FINAL' }])]);
			const doneA = (await collect(a.stream('go'))).find(e => e.type === 'done');
			expect(doneA).not.toHaveProperty('warning');

			const b = toolAgent();
			await b.init();
			stubModels(b, [resp([fc('lookup', {}, 'c1')]), resp([fc('lookup', {}, 'c2')])]);
			const doneB = (await collect(b.stream('go'))).find(e => e.type === 'done');
			expect(doneB.warning).toBe('Max tool rounds reached');
		});

		it('CodeAgent.chat: warning only when the last reply still calls tools', async () => {
			const a = codeAgent();
			await a.init();
			stubModels(a, [resp([writeCall('c1')]), resp([{ text: 'FINAL' }])]);
			expect(await a.chat('go')).not.toHaveProperty('warning');

			const b = codeAgent();
			await b.init();
			stubModels(b, [resp([writeCall('c1')]), resp([writeCall('c2')])]);
			expect((await b.chat('go')).warning).toBe('Max tool rounds reached');
		});

		it('CodeAgent.stream: warning only when the last round still calls tools', async () => {
			const a = codeAgent();
			await a.init();
			stubModels(a, [resp([writeCall('c1')]), resp([{ text: 'FINAL' }])]);
			const doneA = (await collect(a.stream('go'))).find(e => e.type === 'done');
			expect(doneA.fullText).toContain('FINAL');
			expect(doneA).not.toHaveProperty('warning');

			const b = codeAgent();
			await b.init();
			stubModels(b, [resp([writeCall('c1')]), resp([writeCall('c2')])]);
			const doneB = (await collect(b.stream('go'))).find(e => e.type === 'done');
			expect(doneB.warning).toBe('Max tool rounds reached');
		});
	});

	// ── D4: one tool-call lifecycle on both agents ──
	describe('D4 tool-call lifecycle: onToolCall -> onBeforeExecution -> run -> onToolResult', () => {
		/** Hooks that record every step into `log`. */
		function hooks(log, { deny = false } = {}) {
			return {
				onToolCall: (name, args) => { log.push(['call', name, args]); },
				onBeforeExecution: async (...a) => { log.push(['gate', ...a]); return !deny; },
				onToolResult: (name, args, result) => { log.push(['result', name, args, result]); }
			};
		}

		const twoCalls = () => [resp([fc('lookup', { q: 1 }, 'c1'), fc('lookup', { q: 2 }, 'c2')]), resp([{ text: 'done' }])];

		for (const parallelToolCalls of [false, true]) {
			for (const mode of ['chat', 'stream']) {
				it(`ToolAgent.${mode} (parallelToolCalls: ${parallelToolCalls}) runs the steps in order per call`, async () => {
					const log = [];
					const agent = new ToolAgent({
						...KEY, parallelToolCalls, tools: LOOKUP, ...hooks(log),
						toolExecutor: async (name, args) => { log.push(['exec', name, args]); return `r${args.q}`; }
					});
					await agent.init();
					stubModels(agent, twoCalls());
					if (mode === 'chat') await agent.chat('go'); else await collect(agent.stream('go'));

					for (const q of [1, 2]) {
						const mine = log.filter(e => JSON.stringify(e).includes(`"q":${q}`));
						expect(mine.map(e => e[0])).toEqual(['call', 'gate', 'exec', 'result']);
						expect(mine[1].slice(1)).toEqual(['lookup', { q }]);
						expect(mine[3].slice(1)).toEqual(['lookup', { q }, `r${q}`]);
					}
				});
			}
		}

		it('ToolAgent: a denial still fires onToolResult with the denied result', async () => {
			const log = [];
			const toolExecutor = jest.fn(async () => 'ran');
			const agent = new ToolAgent({ ...KEY, tools: LOOKUP, toolExecutor, ...hooks(log, { deny: true }) });
			await agent.init();
			stubModels(agent, [resp([fc('lookup', {}, 'c1')]), resp([{ text: 'done' }])]);
			await agent.chat('go');
			expect(toolExecutor).not.toHaveBeenCalled();
			expect(log.map(e => e[0])).toEqual(['call', 'gate', 'result']);
			expect(log[2][3]).toEqual({ error: 'Execution denied by onBeforeExecution callback' });
		});

		it('ToolAgent: throwing onToolCall / onToolResult (sync or async) are ignored', async () => {
			const agent = new ToolAgent({
				...KEY, tools: LOOKUP, toolExecutor: async () => 'ok',
				onToolCall: async () => { throw new Error('boom'); },
				onToolResult: () => { throw new Error('boom'); }
			});
			await agent.init();
			stubModels(agent, [resp([fc('lookup', {}, 'c1')]), resp([{ text: 'done' }])]);
			const result = await agent.chat('go');
			expect(result.toolCalls[0].result).toBe('ok');
		});

		it('CodeAgent: run_bash gets (content, toolName, args) and the full lifecycle', async () => {
			const log = [];
			const onCodeExecution = jest.fn();
			const agent = new CodeAgent({ ...KEY, workingDirectory: tmp(), ...hooks(log), onCodeExecution });
			await agent.init();
			const args = { command: 'echo LIFECYCLE', purpose: 'echo' };
			stubModels(agent, [resp([fc('run_bash', args, 'c1')]), resp([{ text: 'done' }])]);
			await agent.chat('go');

			expect(log.map(e => e[0])).toEqual(['call', 'gate', 'result']);
			expect(log[0].slice(1)).toEqual(['run_bash', args]);
			expect(log[1].slice(1)).toEqual(['echo LIFECYCLE', 'run_bash', args]);
			expect(log[2][3].stdout).toContain('LIFECYCLE');
			expect(onCodeExecution).toHaveBeenCalledTimes(1);
		});

		it('CodeAgent: write_code fires onToolCall and onToolResult but not the gate', async () => {
			const log = [];
			const agent = new CodeAgent({ ...KEY, workingDirectory: tmp(), ...hooks(log) });
			await agent.init();
			stubModels(agent, [resp([fc('write_code', { code: 'x' }, 'c1')]), resp([{ text: 'done' }])]);
			await agent.chat('go');
			expect(log.map(e => e[0])).toEqual(['call', 'result']);
		});

		it('CodeAgent: custom tools are gated with JSON args and emit the tool event', async () => {
			const log = [];
			const toolExecutor = jest.fn(async () => 'ran');
			const agent = new CodeAgent({
				...KEY, workingDirectory: tmp(), tools: LOOKUP, toolExecutor, ...hooks(log, { deny: true })
			});
			await agent.init();
			stubModels(agent, [resp([fc('lookup', { q: 1 }, 'c1')]), resp([{ text: 'done' }])]);
			const events = await collect(agent.stream('go'));

			expect(toolExecutor).not.toHaveBeenCalled();
			expect(log.map(e => e[0])).toEqual(['call', 'gate', 'result']);
			expect(log[1].slice(1)).toEqual([JSON.stringify({ q: 1 }), 'lookup', { q: 1 }]);
			const toolEvent = events.find(e => e.type === 'tool');
			expect(toolEvent).toMatchObject({ toolName: 'lookup', args: { q: 1 }, error: 'Execution denied by onBeforeExecution callback' });
			expect(log[2][3]).toMatchObject({ tool: 'lookup', denied: true });
		});

		it('CodeAgent: an allowed custom tool runs and reports its result', async () => {
			const log = [];
			const agent = new CodeAgent({
				...KEY, workingDirectory: tmp(), tools: LOOKUP, toolExecutor: async () => ({ ok: 1 }), ...hooks(log)
			});
			await agent.init();
			stubModels(agent, [resp([fc('lookup', { q: 1 }, 'c1')]), resp([{ text: 'done' }])]);
			const result = await agent.chat('go');
			expect(log.map(e => e[0])).toEqual(['call', 'gate', 'result']);
			expect(result.toolCalls[0]).toEqual({ tool: 'lookup', args: { q: 1 }, result: { ok: 1 } });
		});
	});
	// ── 3.2.0 final review ──
	describe('F4 CodeAgent.stream marks denied calls', () => {
		const deny = { onBeforeExecution: async () => false };

		it('built-in tool: the output event carries denied: true', async () => {
			const agent = new CodeAgent({ ...KEY, workingDirectory: tmp(), ...deny });
			await agent.init();
			stubModels(agent, [resp([fc('run_bash', { command: 'echo NO', purpose: 'p' }, 'c1')]), resp([{ text: 'done' }])]);
			const output = (await collect(agent.stream('go'))).find(e => e.type === 'output');
			expect(output).toMatchObject({ exitCode: -1, denied: true });
		});

		it('allowed built-in tool: the output event has no denied key', async () => {
			const agent = new CodeAgent({ ...KEY, workingDirectory: tmp() });
			await agent.init();
			stubModels(agent, [resp([fc('run_bash', { command: 'echo YES', purpose: 'p' }, 'c1')]), resp([{ text: 'done' }])]);
			const output = (await collect(agent.stream('go'))).find(e => e.type === 'output');
			expect(output.stdout).toContain('YES');
			expect(output).not.toHaveProperty('denied');
		});

		it('custom tool: the tool event carries denied: true', async () => {
			const agent = new CodeAgent({
				...KEY, workingDirectory: tmp(), ...deny, toolExecutor: async () => 'ran',
				tools: [{ name: 'lookup', description: 'x', parametersJsonSchema: { type: 'object' } }]
			});
			await agent.init();
			stubModels(agent, [resp([fc('lookup', {}, 'c1')]), resp([{ text: 'done' }])]);
			const toolEvent = (await collect(agent.stream('go'))).find(e => e.type === 'tool');
			expect(toolEvent).toMatchObject({ toolName: 'lookup', denied: true });
		});
	});

	describe('F5 warn once when a cache hides the instance tools', () => {
		const TOOLS = [{ name: 'lookup', description: 'x', parametersJsonSchema: { type: 'object' } }];
		const cacheWarns = (spy) => spy.mock.calls.filter(c => String(c[0]).includes('cachedContent is attached')).length;
		afterEach(() => jest.restoreAllMocks());

		it('init() with cachedContent and tools warns once per instance', async () => {
			const agent = new ToolAgent({ ...KEY, cachedContent: 'cachedContents/abc', tools: TOOLS, toolExecutor: async () => 'ok' });
			const warn = jest.spyOn(log, 'warn');
			await agent.init();
			agent._getChatCreateOptions();
			await agent.init(true);
			expect(cacheWarns(warn)).toBe(1);
		});

		it('useCache() on an instance with grounding warns', async () => {
			const chat = new Chat({ ...KEY, enableGrounding: true });
			await chat.init();
			const warn = jest.spyOn(log, 'warn');
			await chat.useCache('cachedContents/abc');
			expect(cacheWarns(warn)).toBe(1);
		});

		it('no warning without tools or grounding', async () => {
			const chat = new Chat({ ...KEY, cachedContent: 'cachedContents/abc' });
			const warn = jest.spyOn(log, 'warn');
			await chat.init();
			await chat.useCache('cachedContents/def');
			expect(cacheWarns(warn)).toBe(0);
		});
	});

	describe('F6 ImageGenerator.generate needs a prompt or inputImages', () => {
		for (const opts of [undefined, { inputImages: [] }]) {
			it(`generate('', ${JSON.stringify(opts)}) throws before any API call`, async () => {
				const g = new ImageGenerator({ ...KEY });
				g.genAIClient.models.generateContent = jest.fn();
				await expect(g.generate('', opts)).rejects.toThrow(/prompt or inputImages/);
				expect(g.genAIClient.models.generateContent).not.toHaveBeenCalled();
			});
		}
	});

	describe('F7 FileAgent background TRANSPARENT needs PNG', () => {
		it('Gemini API: TRANSPARENT with .jpg throws and names .png (png works since 3.3.0)', async () => {
			const a = new FileAgent({ ...KEY, background: 'TRANSPARENT' });
			a.genAIClient.models.generateContent = jest.fn();
			await expect(a.write('a fox', { format: 'jpg' })).rejects.toThrow("background 'TRANSPARENT' needs PNG output. Write .png, not .jpg.");
			expect(a.genAIClient.models.generateContent).not.toHaveBeenCalled();
		});

		it('Vertex: per-call TRANSPARENT with .jpeg throws and names .png', async () => {
			const a = new FileAgent({ vertexai: true, project: 'p', location: 'global', logLevel: 'silent' });
			a.genAIClient.models.generateContent = jest.fn();
			await expect(a.write('a fox', { path: join(tmp(), 'fox.jpeg'), background: 'TRANSPARENT' })).rejects.toThrow(/\.png/);
			expect(a.genAIClient.models.generateContent).not.toHaveBeenCalled();
		});
	});

	describe('F8 round-limit text read prints no SDK warning', () => {
		afterEach(() => jest.restoreAllMocks());
		const last = () => resp([{ text: 'PARTIAL' }, fc('lookup', {}, 'c2')]);

		it('ToolAgent.chat', async () => {
			const agent = new ToolAgent({
				...KEY, maxToolRounds: 1, toolExecutor: async () => 'ok',
				tools: [{ name: 'lookup', description: 'x', parametersJsonSchema: { type: 'object' } }]
			});
			await agent.init();
			stubModels(agent, [resp([fc('lookup', {}, 'c1')]), last()]);
			const warn = jest.spyOn(console, 'warn');
			const result = await agent.chat('go');
			expect(result.text).toBe('PARTIAL');
			expect(warn).not.toHaveBeenCalled();
		});

		it('CodeAgent.chat', async () => {
			const agent = new CodeAgent({ ...KEY, workingDirectory: tmp(), maxRounds: 1 });
			await agent.init();
			const write = (id) => fc('write_code', { code: 'x', purpose: 'p' }, id);
			stubModels(agent, [resp([write('c1')]), resp([{ text: 'PARTIAL' }, write('c2')])]);
			const warn = jest.spyOn(console, 'warn');
			const result = await agent.chat('go');
			expect(result.text).toBe('PARTIAL');
			expect(warn).not.toHaveBeenCalled();
		});
	});
});
