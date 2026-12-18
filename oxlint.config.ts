import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
	extends: [cloudflare],
	env: cloudflare.env,
	ignorePatterns: [
		...cloudflare.ignorePatterns,
		'index.cjs',
		'coverage/**',
		'tmp/**',
		'scratch/**',
		'plans/**',
		'node_modules/**',
		// Vendored unchanged from setup-planning; edits there, not here.
		'scripts/check-memory-cap.mjs',
	],
	// typeCheck reports TypeScript 7 errors for linted files only. Keep running
	// `npm run typecheck` (tsc) too: it covers the whole tsconfig project.
	options: { typeAware: true, typeCheck: true },
	rules: {
		// checksConditionals is off: tsconfig runs without strictNullChecks, so a
		// `Promise | null` memo (base.js _projectPromise) collapses to `Promise` and
		// the `if (!this._projectPromise)` guard is reported (1 site).
		// checksVoidReturn stays on.
		'typescript/no-misused-promises': ['error', { checksConditionals: false }],

		// Preset options, plus ignoreRestSiblings (rest siblings drop a key from an
		// object copy) and caughtErrors 'none': the 6 json-helpers.js parse attempts
		// catch and fall through on purpose.
		'no-unused-vars': [
			'error',
			{
				args: 'none',
				caughtErrors: 'none',
				fix: { imports: 'safe-fix', variables: 'off' },
				ignoreRestSiblings: true,
				varsIgnorePattern: '^_',
			},
		],

		// `x == null` is this codebase's null-or-undefined check (5 sites). Allow
		// it; every other loose comparison still fails.
		eqeqeq: ['error', 'always', { null: 'ignore' }],

		// ── Kept off: changing these changes behavior or a public type ──────────
		// types.d.ts is the public type surface. Its 54 `any`, 38 `Record<string,
		// any>` config bags, 3 `Object` (responseSchema), 1 empty extending
		// interface and 1 `Promise<unknown>` validator return are what consumers
		// compile against. Narrowing them can break a consumer's build.
		'typescript/no-explicit-any': 'off',
		'quality/no-unsafe-dictionary-type': 'off',
		'typescript/no-wrapper-object-types': 'off',
		'typescript/no-empty-object-type': 'off',
		'quality/no-unknown-returns': 'off',
		// 2 sites in json-helpers.js: substring() swaps and clamps negative args,
		// slice() does not. Not equivalent.
		'unicorn/prefer-string-slice': 'off',
		// 7 JSDoc casts in loosely typed JS (strict: false). Each needs a real type.
		'typescript/no-unsafe-type-assertion': 'off',
		// 7 casts that look redundant only because strictNullChecks is off.
		'typescript/no-unnecessary-type-assertion': 'off',
		// 2 .catch(e => ...) handlers would need a JSDoc {unknown} plus narrowing
		// before reading e.message. No bug behind it with strict off.
		'typescript/use-unknown-in-catch-callback-variable': 'off',
		// 1 site: files.js checks `input instanceof Uint8Array` on caller input,
		// which is the correct narrowing. No cross-realm classes here.
		'@nkzw/no-instanceof': 'off',

		// ── Kept off: style only, no defect ─────────────────────────────────────
		// Single-line `if (x) return;` bodies are this codebase's style (200 sites).
		curly: 'off',
		// 60 sites, all `T[]` vs `Array<T>` in types.d.ts.
		'typescript/array-type': 'off',
		// 42 literals, 41 in tests. 1_000 vs 1000 is taste.
		'unicorn/numeric-separators-style': 'off',
		// 36 renames of catch params (e, err) to error.
		'unicorn/catch-error-name': 'off',
		// 24 helpers (20 in tests) would move out of the functions that use them.
		'unicorn/consistent-function-scoping': 'off',
		// 11 sites; .replace(/x/g, ...) is equivalent.
		'unicorn/prefer-string-replace-all': 'off',
		// 10 sites; 'utf-8' vs 'utf8'.
		'unicorn/text-encoding-identifier-case': 'off',
		// All 5 are the sleep idiom new Promise(r => setTimeout(r, ms)).
		'no-promise-executor-return': 'off',
		// 5 sites; arr[arr.length - 1] is equivalent to .at(-1).
		'unicorn/prefer-at': 'off',
		// 4 filter().map() chains read fine.
		'quality/no-array-filter-map': 'off',
		// 2 regex-escape test strings read clearer escaped.
		'unicorn/prefer-string-raw': 'off',
		// 1 site: two push() calls in base.js seed formatting.
		'unicorn/prefer-single-call': 'off',
		// 1 site: a 3-item constant list in json-helpers.js.
		'unicorn/prefer-set-has': 'off',
	},
	overrides: [
		{
			// no-console guards library code, which logs through pino. The CLI and
			// tests print on purpose.
			files: ['tests/**', 'scripts/**'],
			rules: { 'no-console': 'off' },
		},
		{
			// Tests run under jest with injected globals (describe, it, expect).
			files: ['tests/**'],
			env: { jest: true },
			rules: {
				// expect(obj.method) passes methods unbound on purpose (1 site).
				'typescript/unbound-method': 'off',
				// 5 empty blocks drain a stream or swallow an expected throw in a test.
				'no-empty': 'off',
			},
		},
		{
			// jest loads tests/jest-environment.cjs with require().
			files: ['**/*.cjs'],
			rules: { 'typescript/no-require-imports': 'off' },
		},
	],
});
