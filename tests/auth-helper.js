/**
 * Shared auth helper for live tests.
 *
 * Default backend is Vertex AI. Requires GOOGLE_CLOUD_PROJECT in .env and
 * Application Default Credentials (`gcloud auth application-default login`).
 *
 * Captures env at module load, then deletes from process.env so library code
 * can't fall back to implicit env lookup — tests must pass auth explicitly
 * via BASE_OPTIONS (Vertex) or API_KEY_OPTIONS (Gemini API).
 *
 * GEMINI_API_KEY is captured before deletion. Tests that need the Gemini API
 * (API-key auth, the Files API) use describeIfApiKey / itIfApiKey; they skip
 * with a named reason when no key exists.
 *
 * End-to-end tests (>20 s, or multi-round agent flows) use itE2E /
 * describeE2E; they run only when AKG_E2E is set (`npm run test:e2e`).
 */
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

const capturedProject = process.env.GOOGLE_CLOUD_PROJECT;
const capturedLocation = process.env.GOOGLE_CLOUD_LOCATION;
const capturedApiKey = process.env.GEMINI_API_KEY;

if (!capturedProject) {
	throw new Error(
		"Tests require GOOGLE_CLOUD_PROJECT in .env (Vertex AI mode). " +
		"Also requires Application Default Credentials: `gcloud auth application-default login`."
	);
}

// Force tests to pass auth explicitly via BASE_OPTIONS / API_KEY_OPTIONS
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_CLOUD_PROJECT;
delete process.env.GOOGLE_CLOUD_LOCATION;

export const GOOGLE_CLOUD_PROJECT = capturedProject;
export const GOOGLE_CLOUD_LOCATION = capturedLocation || 'global';

/** GEMINI_API_KEY from .env, or undefined. Never present in process.env during tests. */
export const GEMINI_API_KEY_FOR_TESTS = capturedApiKey || undefined;
export const HAS_API_KEY = Boolean(GEMINI_API_KEY_FOR_TESTS);

export const BASE_OPTIONS = {
	vertexai: true,
	project: capturedProject,
	location: GOOGLE_CLOUD_LOCATION,
	logLevel: 'warn'
};

/** Gemini API (API-key) options. Only meaningful when HAS_API_KEY. */
export const API_KEY_OPTIONS = {
	apiKey: GEMINI_API_KEY_FOR_TESTS,
	logLevel: 'warn'
};

/** describe/it that skip when GEMINI_API_KEY is absent from .env. */
export const describeIfApiKey = HAS_API_KEY ? describe : describe.skip;
export const itIfApiKey = HAS_API_KEY ? it : it.skip;

/** End-to-end tests: run only with AKG_E2E set. */
export const E2E = Boolean(process.env.AKG_E2E);
export const describeE2E = E2E ? describe : describe.skip;
export const itE2E = E2E ? it : it.skip;

if (!global.__AK_GEMINI_AUTH_LOGGED) {
	console.log(`\n[auth-helper] Vertex AI mode — project=${capturedProject} location=${GOOGLE_CLOUD_LOCATION}; Gemini API key ${HAS_API_KEY ? 'present' : 'ABSENT (API-key tests skip)'}; e2e ${E2E ? 'ON' : 'off (set AKG_E2E=1)'}\n`);
	global.__AK_GEMINI_AUTH_LOGGED = true;
}
