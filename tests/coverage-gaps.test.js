/**
 * @fileoverview Offline (mocked) tests for consumer-facing behaviours that only
 * the live tier exercised before. No network: the REAL @google/genai Chat is
 * kept (history recording is the SDK's own) and `genAIClient.models.*` /
 * `genAIClient.caches.*` are replaced with stubs on the instance after init().
 *
 * Out of scope here (tested by their owners): onToolCall, onBeforeExecution,
 * onToolResult, background, task, textNormalization, serviceTier.
 */

import { jest } from '@jest/globals';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GenerateContentResponse } from '@google/genai';
import { Transformer, Message, Embedding, ImageGenerator, RagAgent, CodeAgent, Chat, log } from '../index.js';

const KEY = { apiKey: 'test-key', logLevel: 'silent' };

function resp(text, prompt = 10, candidates = 5) {
	return Object.assign(new GenerateContentResponse(), {
		candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
		modelVersion: 'gemini-2.5-flash',
		usageMetadata: { promptTokenCount: prompt, candidatesTokenCount: candidates, totalTokenCount: prompt + candidates }
	});
}

/** Every generateContent call returns `make(callIndex)`; records each request. */
function stubGenerate(instance, make) {
	const requests = [];
	instance.genAIClient.models.generateContent = jest.fn(async (params) => {
		requests.push(params);
		return make(requests.length - 1);
	});
	instance.genAIClient.models.generateContentStream = jest.fn(async (params) => {
		requests.push(params);
		const r = make(requests.length - 1);
		const chunks = Array.isArray(r) ? r : [r];
		return (async function* () { for (const c of chunks) yield c; })();
	});
	return requests;
}

function tmp(prefix) {
	return mkdtempSync(join(tmpdir(), `akg-gaps-${prefix}-`));
}

describe('coverage gaps (offline)', () => {

	// ── G1: Transformer retry exhaustion and backoff ──
	describe('G1 Transformer.send() exhausts retries with exponential backoff', () => {
		it('throws "failed after N attempts" with the last validation error as cause', async () => {
			const tf = new Transformer({ ...KEY, retryDelay: 1 });
			await tf.init();
			const requests = stubGenerate(tf, () => resp('{"data":{"x":1}}'));
			const validator = jest.fn(() => { throw new Error('Always fails'); });

			const err = await tf.send({ a: 1 }, { maxRetries: 2 }, validator).catch(e => e);
			expect(err).toBeInstanceOf(Error);
			expect(err.message).toMatch(/Transformation failed after 3 attempts\. Last error: Always fails/);
			expect(err.cause.message).toBe('Always fails');
			expect(validator).toHaveBeenCalledTimes(3);
			expect(requests).toHaveLength(3); // attempt 0 + two rebuilds
		});

		it('waits retryDelay * 2^attempt between attempts', async () => {
			const tf = new Transformer({ ...KEY, retryDelay: 40 });
			await tf.init();
			stubGenerate(tf, () => resp('{"data":{"x":1}}'));
			let calls = 0;
			const validator = () => { if (++calls < 3) throw new Error('retry'); };

			const start = Date.now();
			const out = await tf.send({ a: 1 }, { maxRetries: 3 }, validator);
			expect(out).toEqual({ x: 1 });
			expect(Date.now() - start).toBeGreaterThanOrEqual(40 + 80 - 5);
			expect(tf.getLastUsage().attempts).toBe(3);
		});
	});

	// ── G2: Transformer example sources ──
	describe('G2 Transformer.seed() example sources', () => {
		it('loads examples from examplesFile when called with no examples', async () => {
			const dir = tmp('examples');
			const file = join(dir, 'examples.json');
			writeFileSync(file, JSON.stringify([{ PROMPT: { x: 1 }, ANSWER: { y: 2 } }]));
			const tf = new Transformer({ ...KEY, examplesFile: file });
			await tf.seed();
			expect(tf.getHistory()).toHaveLength(2);
			expect(tf.exampleCount).toBe(2);
		});

		it('throws a named error when examplesFile is missing or invalid JSON', async () => {
			const tf = new Transformer({ ...KEY, examplesFile: join(tmp('missing'), 'nope.json') });
			await expect(tf.seed()).rejects.toThrow(/Could not load examples from file: .*nope\.json/);

			const dir = tmp('badjson');
			const bad = join(dir, 'bad.json');
			writeFileSync(bad, '{not json');
			const tf2 = new Transformer({ ...KEY, examplesFile: bad });
			await expect(tf2.seed()).rejects.toThrow(/Could not load examples from file/);
		});

		it('uses exampleData, and rejects non-array exampleData', async () => {
			const tf = new Transformer({ ...KEY, exampleData: [{ PROMPT: 'a', ANSWER: { b: 1 } }] });
			await tf.seed();
			expect(tf.getHistory()).toHaveLength(2);

			const tf2 = new Transformer({ ...KEY, exampleData: { PROMPT: 'a' } });
			await expect(tf2.seed()).rejects.toThrow(/Expected an array of examples/);
		});
	});

	// ── G3: Transformer history lifecycle ──
	describe('G3 Transformer clearHistory / reset / updateSystemPrompt', () => {
		async function seeded() {
			const tf = new Transformer({ ...KEY });
			await tf.seed([{ PROMPT: { x: 1 }, ANSWER: { y: 2 } }]);
			stubGenerate(tf, () => resp('{"data":{"y":3}}'));
			await tf.send({ x: 2 });
			expect(tf.getHistory()).toHaveLength(4);
			return tf;
		}

		it('clearHistory() keeps the seeded examples and resets usage', async () => {
			const tf = await seeded();
			await tf.clearHistory();
			expect(tf.getHistory()).toHaveLength(2);
			expect(tf.getHistory()[0].role).toBe('user');
			expect(tf.lastResponseMetadata).toBeNull();
		});

		it('reset() drops examples too', async () => {
			const tf = await seeded();
			await tf.reset();
			expect(tf.getHistory()).toHaveLength(0);
			expect(tf.exampleCount).toBe(0);
		});

		it('updateSystemPrompt() validates input and keeps history', async () => {
			const tf = await seeded();
			await expect(tf.updateSystemPrompt('')).rejects.toThrow(/non-empty string/);
			await expect(tf.updateSystemPrompt(/** @type {any} */ (42))).rejects.toThrow(/non-empty string/);
			await tf.updateSystemPrompt('  Be terse.  ');
			expect(tf.systemPrompt).toBe('Be terse.');
			expect(tf.chatConfig.systemInstruction).toBe('Be terse.');
			expect(tf.getHistory()).toHaveLength(4);
		});

		it('reset() and clearHistory() before init warn and do not throw', async () => {
			const tf = new Transformer({ ...KEY });
			await expect(tf.reset()).resolves.toBeUndefined();
			await expect(tf.clearHistory()).resolves.toBeUndefined();
		});
	});

	// ── G4: Transformer payload normalisation ──
	describe('G4 Transformer payload normalisation', () => {
		it('sends numbers, booleans and null as strings; rejects other types before any call', async () => {
			const tf = new Transformer({ ...KEY });
			await tf.init();
			const requests = stubGenerate(tf, () => resp('{"data":{"ok":true}}'));

			await tf.send(7);
			await tf.send(true);
			await tf.send(null);
			const sent = requests.map(r => r.contents.at(-1).parts[0].text);
			expect(sent).toEqual(['7', 'true', '{}']);

			await expect(tf.send(/** @type {any} */ (() => 1))).rejects.toThrow(/Invalid source payload/);
			expect(requests).toHaveLength(3);
		});
	});

	// ── G5: Embedding API calls and similarity ──
	describe('G5 Embedding embed / embedBatch / similarity', () => {
		it('embed() sends model, text and per-call config; returns the first embedding', async () => {
			const e = new Embedding({ ...KEY, taskType: 'RETRIEVAL_DOCUMENT', outputDimensionality: 8 });
			await e.init();
			const embedContent = jest.fn(async () => ({ embeddings: [{ values: [1, 2, 3] }] }));
			e.genAIClient.models.embedContent = embedContent;

			const out = await e.embed('hello', { taskType: 'RETRIEVAL_QUERY' });
			expect(out).toEqual({ values: [1, 2, 3] });
			const params = embedContent.mock.calls[0][0];
			expect(params.model).toBe('gemini-embedding-001');
			expect(params.contents).toBe('hello');
			expect(params.config.taskType).toBe('RETRIEVAL_QUERY');
			expect(params.config.outputDimensionality).toBe(8);
		});

		it('embedBatch() sends all texts in one call and returns every embedding', async () => {
			const e = new Embedding({ ...KEY });
			await e.init();
			const embedContent = jest.fn(async () => ({ embeddings: [{ values: [1] }, { values: [2] }] }));
			e.genAIClient.models.embedContent = embedContent;

			const out = await e.embedBatch(['a', 'b']);
			expect(out).toEqual([{ values: [1] }, { values: [2] }]);
			expect(embedContent).toHaveBeenCalledTimes(1);
			expect(embedContent.mock.calls[0][0].contents).toEqual(['a', 'b']);
		});

		it('retries embedContent on 429', async () => {
			const e = new Embedding({ ...KEY, resourceExhaustedDelay: 1 });
			await e.init();
			let n = 0;
			e.genAIClient.models.embedContent = jest.fn(async () => {
				if (n++ === 0) throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
				return { embeddings: [{ values: [9] }] };
			});
			expect(await e.embed('x')).toEqual({ values: [9] });
			expect(e.genAIClient.models.embedContent).toHaveBeenCalledTimes(2);
		});

		it('similarity() handles identical, orthogonal, zero and mismatched vectors', () => {
			const e = new Embedding({ ...KEY });
			expect(e.similarity([1, 2], [1, 2])).toBeCloseTo(1);
			expect(e.similarity([1, 0], [0, 1])).toBeCloseTo(0);
			expect(e.similarity([0, 0], [1, 1])).toBe(0);
			expect(() => e.similarity([1], [1, 2])).toThrow(/same length/);
			expect(() => e.similarity(null, [1])).toThrow(/same length/);
		});

		it('estimate() throws; seed() and history methods are no-ops', async () => {
			const e = new Embedding({ ...KEY });
			await expect(e.estimate('x')).rejects.toThrow(/does not support token estimation/);
			expect(await e.seed()).toEqual([]);
			expect(e.getHistory()).toEqual([]);
		});
	});

	// ── G6: Message structured output failure and stateless guards ──
	describe('G6 Message structured output and stateless guards', () => {
		it('returns data: null (not a throw) when structured output is unparseable', async () => {
			const msg = new Message({ ...KEY, responseMimeType: 'application/json' });
			await msg.init();
			stubGenerate(msg, () => resp('this is not json at all'));
			const out = await msg.send('hi');
			expect(out.text).toBe('this is not json at all');
			expect(out.data).toBeNull();
			expect(out.usage.promptTokens).toBe(10);
		});

		it('parses structured output into data', async () => {
			const msg = new Message({ ...KEY, responseSchema: { type: 'object' } });
			await msg.init();
			stubGenerate(msg, () => resp('{"a":1}'));
			expect((await msg.send('hi')).data).toEqual({ a: 1 });
		});

		it('estimate() throws; seed(), getHistory(), clearHistory() are no-ops', async () => {
			const msg = new Message({ ...KEY });
			await expect(msg.estimate('x')).rejects.toThrow(/stateless/);
			expect(await msg.seed()).toEqual([]);
			expect(msg.getHistory()).toEqual([]);
			await expect(msg.clearHistory()).resolves.toBeUndefined();
		});
	});

	// ── G7: RagAgent local context lifecycle and stream ──
	describe('G7 RagAgent localFiles / localData / add* / getContext / stream', () => {
		it('seeds local files and data as labelled parts; add* re-seeds; getContext reports them', async () => {
			const dir = tmp('rag');
			const a = join(dir, 'a.md');
			const b = join(dir, 'b.txt');
			writeFileSync(a, '# Alpha\nThe timeout is 42 seconds.');
			writeFileSync(b, 'Bravo content');
			const agent = new RagAgent({ ...KEY, localFiles: [a], localData: [{ name: 'cfg', data: { port: 8080 } }] });
			await agent.init();

			const seededText = () => agent.getHistory()[0].parts.map(p => p.text).join('\n');
			expect(seededText()).toContain('--- File: a.md ---\n# Alpha');
			expect(seededText()).toContain('--- Data: cfg ---\n{\n  "port": 8080\n}');

			await agent.addLocalFiles([b]);
			await agent.addLocalData([{ name: 'note', data: 'plain string' }]);
			expect(seededText()).toContain('--- File: b.txt ---\nBravo content');
			expect(seededText()).toContain('--- Data: note ---\nplain string');

			const ctx = agent.getContext();
			expect(ctx.localFiles.map(f => f.name)).toEqual(['a.md', 'b.txt']);
			expect(ctx.localFiles[1].size).toBe('Bravo content'.length);
			expect(ctx.localData.map(d => d.name)).toEqual(['cfg', 'note']);
			expect(ctx.remoteFiles).toEqual([]);
		});

		it('init() rejects when a local file does not exist', async () => {
			const agent = new RagAgent({ ...KEY, localFiles: [join(tmp('rag-missing'), 'gone.md')] });
			await expect(agent.init()).rejects.toThrow(/ENOENT/);
		});

		it('stream() yields every text chunk then done with summed usage', async () => {
			const agent = new RagAgent({ ...KEY, localData: [{ name: 'd', data: { k: 1 } }] });
			await agent.init();
			stubGenerate(agent, () => [resp('Hello ', 7, 2), resp('world', 7, 3)]);
			const events = [];
			for await (const ev of agent.stream('q')) events.push(ev);
			expect(events.filter(e => e.type === 'text').map(e => e.text)).toEqual(['Hello ', 'world']);
			const done = events.at(-1);
			expect(done.type).toBe('done');
			expect(done.fullText).toBe('Hello world');
			expect(done.usage).toBeTruthy();
			expect(done.usage.responseTokens).toBeGreaterThan(0);
		});
	});

	// ── G8: ImageGenerator.save ──
	describe('G8 ImageGenerator.save()', () => {
		const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');

		it('writes one image to the exact path', () => {
			const g = new ImageGenerator({ ...KEY });
			const out = join(tmp('img1'), 'cat.png');
			expect(g.save({ images: [{ data: png, mimeType: 'image/png' }] }, out)).toEqual([out]);
			expect(readFileSync(out)).toEqual(Buffer.from(png, 'base64'));
		});

		it('suffixes _N for several images and defaults the extension to .png', () => {
			const g = new ImageGenerator({ ...KEY });
			const dir = tmp('imgN');
			const imgs = { images: [{ data: png, mimeType: 'image/png' }, { data: png, mimeType: 'image/png' }] };
			expect(g.save(imgs, join(dir, 'x.jpg'))).toEqual([join(dir, 'x_0.jpg'), join(dir, 'x_1.jpg')]);
			expect(g.save(imgs, join(dir, 'noext'))).toEqual([join(dir, 'noext_0.png'), join(dir, 'noext_1.png')]);
		});

		it('returns [] and writes nothing when there are no images', () => {
			const g = new ImageGenerator({ ...KEY });
			const dir = tmp('img0');
			expect(g.save({ images: [] }, join(dir, 'none.png'))).toEqual([]);
			expect(g.save(/** @type {any} */ (null), join(dir, 'none.png'))).toEqual([]);
			expect(readdirSync(dir)).toEqual([]);
		});
	});

	// ── G9: CodeAgent code execution sandbox ──
	describe('G9 CodeAgent._executeCode()', () => {
		function agent(opts = {}) {
			const dir = tmp('code');
			return new CodeAgent({ ...KEY, workingDirectory: dir, ...opts });
		}

		it('captures stdout and exit 0, records the execution, and deletes the script', async () => {
			const a = agent();
			const r = await a._executeCode('console.log("hi")', 'say hi');
			expect(r).toEqual({ stdout: 'hi\n', stderr: '', exitCode: 0 });
			expect(a.dump()).toHaveLength(1);
			expect(a.dump()[0].tool).toBe('execute_code');
			expect(readdirSync(a.writeDir).filter(f => f.endsWith('.mjs'))).toEqual([]);
		});

		it('captures stderr and the non-zero exit code of a failing script', async () => {
			const a = agent();
			const r = await a._executeCode('console.error("bad"); process.exit(3)', 'fail');
			expect(r.exitCode).toBe(3);
			expect(r.stderr).toContain('bad');
		});

		it('kills a script that exceeds timeout and marks it timed out', async () => {
			const a = agent({ timeout: 300 });
			const r = await a._executeCode('setTimeout(() => {}, 10_000)', 'hang');
			expect(r.exitCode).not.toBe(0);
			expect(r.stderr).toContain('[EXECUTION TIMED OUT]');
		});

		it('truncates very large output', async () => {
			const a = agent();
			const r = await a._executeCode('process.stdout.write("x".repeat(80_000))', 'big');
			expect(r.stdout.endsWith('...[OUTPUT TRUNCATED]')).toBe(true);
			expect(r.stdout.length).toBeLessThan(80_000);
		});

		it('keepArtifacts: true leaves the script on disk and reports its path', async () => {
			const a = agent({ keepArtifacts: true });
			await a._executeCode('console.log(1)', 'keep me');
			const { filePath } = a.dump()[0];
			expect(filePath).toBeTruthy();
			expect(existsSync(filePath)).toBe(true);
		});

		it('returns without running after stop()', async () => {
			const a = agent();
			a._stopped = true;
			const r = await a._executeCode('console.log("never")', 'stopped');
			expect(r).toEqual({ stdout: '', stderr: 'Agent was stopped', exitCode: -1 });
			expect(a.dump()).toHaveLength(0);
		});
	});

	// ── G10: CodeAgent skills and Python resolution errors ──
	describe('G10 CodeAgent skills loading and pythonPath validation', () => {
		it('names skills from frontmatter or filename and skips unreadable paths', async () => {
			const dir = tmp('skills');
			const withFm = join(dir, 'ignored-name.md');
			const plain = join(dir, 'plain-skill.md');
			writeFileSync(withFm, '---\nname: fancy\ndescription: x\n---\nBody A');
			writeFileSync(plain, 'Body B');
			const a = new CodeAgent({ ...KEY, workingDirectory: dir, skills: [withFm, plain, join(dir, 'missing.md')] });
			await a._loadSkills();
			expect([...a._skillRegistry.keys()].sort((x, y) => x.localeCompare(y))).toEqual(['fancy', 'plain-skill']);
			expect(a._skillRegistry.get('fancy').content).toContain('Body A');
		});

		it('throws a named error when pythonPath is not a Python 3 binary', async () => {
			const dir = tmp('py');
			const a = new CodeAgent({ ...KEY, workingDirectory: dir, language: 'python', pythonPath: join(dir, 'no-python') });
			await expect(a._resolvePython()).rejects.toThrow(/pythonPath ".*no-python" is not a valid Python 3 binary/);
		});
	});

	// ── G11: base session guards and cache CRUD plumbing ──
	describe('G11 BaseGemini history guards and cache CRUD', () => {
		it('getHistory() before init returns []; clearHistory() before init does not throw', async () => {
			const chat = new Chat({ ...KEY });
			expect(chat.getHistory()).toEqual([]);
			await expect(chat.clearHistory()).resolves.toBeUndefined();
		});

		it('clearHistory() empties history and zeroes cumulative usage', async () => {
			const chat = new Chat({ ...KEY });
			await chat.init();
			stubGenerate(chat, () => resp('hey'));
			await chat.send('hi');
			expect(chat.getHistory().length).toBe(2);
			await chat.clearHistory();
			expect(chat.getHistory()).toEqual([]);
			expect(chat._cumulativeUsage.totalTokens).toBe(0);
		});

		it('getCache / listCaches / updateCache call the SDK with the right shape; listCaches drains the pager', async () => {
			const chat = new Chat({ ...KEY });
			await chat.init();
			const caches = {
				get: jest.fn(async ({ name }) => ({ name })),
				list: jest.fn(async () => (async function* () { yield { name: 'c1' }; yield { name: 'c2' }; })()),
				update: jest.fn(async (p) => p)
			};
			chat.genAIClient.caches = /** @type {any} */ (caches);

			expect(await chat.getCache('cachedContents/abc')).toEqual({ name: 'cachedContents/abc' });
			expect(await chat.listCaches()).toEqual([{ name: 'c1' }, { name: 'c2' }]);
			const upd = await chat.updateCache('cachedContents/abc', { ttl: '7200s' });
			expect(upd.name).toBe('cachedContents/abc');
			expect(upd.config.ttl).toBe('7200s');
		});

		it('maxOutputTokens: null removes the default limit; logLevel "none" silences the logger', () => {
			const before = log.level;
			try {
				const chat = new Chat({ apiKey: 'test-key', logLevel: 'none', maxOutputTokens: null });
				expect(chat.chatConfig.maxOutputTokens).toBeUndefined();
				expect(log.level).toBe('silent');
			} finally {
				log.level = before;
			}
		});
	});
});
