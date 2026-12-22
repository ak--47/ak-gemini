/**
 * @fileoverview Offline tests for 3.3.0: gemini-helium as the default model,
 * Nano Banana 3 / 2.1 thinking levels, and the Interactions helpers behind
 * Gemini API PNG writes. Capabilities were measured live on 2026-12-21
 * (scratch/helium-probe.mjs, scratch/nb3-png-probe.mjs). No network.
 */

import { jest } from '@jest/globals';
import { Message, ImageGenerator, FileAgent, DEFAULT_MODEL, resolvePricing, computeCost, MODEL_ALIASES, thinkingCapabilities } from '../index.js';
import { clampThinkingLevel } from '../src/thinking.js';
import { partToInteractionContent, buildImageInteraction, interactionToImageResponse } from '../src/image-generator.js';

const KEY = { apiKey: 'test-key', logLevel: 'silent' };
const level = (modelName, effort, thinkingConfig) =>
	new Message({ ...KEY, modelName, effort, thinkingConfig }).chatConfig.thinkingConfig;

describe('gemini-helium', () => {
	it('is the default model, also for FileAgent text', () => {
		expect(DEFAULT_MODEL).toBe('gemini-helium');
		expect(new FileAgent(KEY).modelName).toBe('gemini-helium');
	});

	it('accepts every level from minimal to xhigh', () => {
		for (const l of ['minimal', 'low', 'medium', 'high', 'xhigh']) {
			expect(level('gemini-helium', l)).toEqual({ thinkingLevel: l });
		}
		expect(level('gemini-helium', 'max')).toEqual({ thinkingLevel: 'xhigh' });
		expect(level('gemini-4-helium', 'minimal')).toEqual({ thinkingLevel: 'minimal' });
	});

	it('never sends thinkingBudget (Vertex 400s it); a budget becomes a level', () => {
		expect(thinkingCapabilities('gemini-helium')).toMatchObject({ budget: false });
		expect(level('gemini-helium', undefined, {})).toEqual({});
		expect(level('gemini-helium', undefined, { thinkingBudget: 0 })).toEqual({ thinkingLevel: 'minimal' });
		expect(level('gemini-helium', undefined, { thinkingBudget: 1024 })).toEqual({ thinkingLevel: 'low' });
		expect(level('gemini-helium', undefined, { thinkingBudget: -1 })).toEqual({});
	});

	it('sends no thinking config when neither effort nor thinkingConfig is set', () => {
		expect(new Message(KEY).chatConfig.thinkingConfig).toBeUndefined();
	});

	it('is priced at $1.50 / $7.50 / $0.075 cached, and gemini-4-helium aliases to it', () => {
		expect(resolvePricing('gemini-helium')).toMatchObject({ input: 1.50, output: 7.50, cachedInput: 0.075 });
		expect(MODEL_ALIASES['gemini-4-helium']).toBe('gemini-helium');
		expect(computeCost('gemini-4-helium', 1e6, 1e6)).toBeCloseTo(9.00, 6);
	});
});

describe('Nano Banana thinking levels', () => {
	it('accepts minimal, medium and high on NB3 and NB2.1; low moves up, xhigh/max clamp down', () => {
		for (const m of ['gemini-nano-banana-3', 'gemini-nano-banana-2.1']) {
			expect(level(m, 'minimal')).toEqual({ thinkingLevel: 'minimal' });
			expect(level(m, 'low')).toEqual({ thinkingLevel: 'medium' });
			expect(level(m, 'xhigh')).toEqual({ thinkingLevel: 'high' });
			expect(level(m, 'max')).toEqual({ thinkingLevel: 'high' });
		}
	});

	it('clampThinkingLevel keeps its old results on gap-free ranges', () => {
		expect(clampThinkingLevel('minimal', ['low', 'medium', 'high'])).toBe('low');
		expect(clampThinkingLevel('xhigh', ['low', 'medium', 'high'])).toBe('high');
		expect(clampThinkingLevel('medium', ['low', 'medium', 'high'])).toBe('medium');
		expect(clampThinkingLevel('max', ['minimal', 'low', 'medium', 'high'])).toBe('high');
	});

	it('ImageGenerator sends effort as thinkingLevel only, and nothing without effort', async () => {
		const gen = new ImageGenerator({ ...KEY, modelName: 'gemini-nano-banana-3', effort: 'low', thinkingConfig: { includeThoughts: true } });
		const generateContent = jest.fn(async () => ({ candidates: [{ content: { parts: [] } }], usageMetadata: {} }));
		gen.genAIClient.models.generateContent = generateContent;
		await gen.generate('a dot');
		expect(generateContent.mock.calls[0][0].config.thinkingConfig).toEqual({ thinkingLevel: 'medium' });

		const plain = new ImageGenerator(KEY);
		plain.genAIClient.models.generateContent = generateContent;
		await plain.generate('a dot');
		expect(generateContent.mock.calls[1][0].config.thinkingConfig).toBeUndefined();
	});
});

describe('Interactions helpers', () => {
	it('maps text, inline and file parts by MIME type', () => {
		expect(partToInteractionContent({ text: 'hi' })).toEqual({ type: 'text', text: 'hi' });
		expect(partToInteractionContent({ inlineData: { data: 'AA', mimeType: 'image/png' } })).toEqual({ type: 'image', data: 'AA', mime_type: 'image/png' });
		expect(partToInteractionContent({ fileData: { fileUri: 'https://u/x', mimeType: 'application/pdf' } })).toEqual({ type: 'document', uri: 'https://u/x', mime_type: 'application/pdf' });
		expect(partToInteractionContent({ fileData: { fileUri: 'https://u/v', mimeType: 'video/mp4' } }).type).toBe('video');
		expect(partToInteractionContent({ inlineData: { data: 'AA', mimeType: 'audio/wav' } }).type).toBe('audio');
		expect(() => partToInteractionContent({ functionCall: {} })).toThrow(/functionCall/);
	});

	it('builds params with per-call overrides winning and person_generation passed through', () => {
		const params = buildImageInteraction(
			{ aspectRatio: '1:1', imageSize: '1K', personGeneration: 'ALLOW_ADULT', background: null },
			{ aspectRatio: '4:1', background: 'OPAQUE' },
			{ model: 'gemini-nano-banana-3', message: 'a tree', mimeType: 'image/png' }
		);
		expect(params).toEqual({
			model: 'gemini-nano-banana-3', store: false, input: [{ type: 'text', text: 'a tree' }],
			response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '4:1', image_size: '1K', background: 'opaque' },
			generation_config: { image_config: { person_generation: 'ALLOW_ADULT' } }
		});
	});

	it('converts an interaction to the generateContent shape, including text and status', () => {
		const r = interactionToImageResponse({
			status: 'incomplete', model: 'gemini-nano-banana-3', output_text: 'note',
			output_image: { data: 'AA', mime_type: 'image/png' },
			usage: { total_input_tokens: 3, total_output_tokens: 1120, total_cached_tokens: 1, total_tokens: 1124 }
		});
		expect(r.modelVersion).toBe('gemini-nano-banana-3');
		expect(r.candidates[0]).toEqual({
			content: { role: 'model', parts: [{ inlineData: { data: 'AA', mimeType: 'image/png' } }, { text: 'note' }] },
			finishReason: 'INCOMPLETE'
		});
		expect(r.usageMetadata).toEqual({ promptTokenCount: 3, candidatesTokenCount: 1120, thoughtsTokenCount: 0, cachedContentTokenCount: 1, totalTokenCount: 1124, serviceTier: null });
		expect(interactionToImageResponse({ status: 'completed' }).candidates[0]).toEqual({ content: { role: 'model', parts: [] } });
	});
});
