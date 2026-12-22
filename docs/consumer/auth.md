# Auth

Two backends. Pick one per instance with `vertexai`.

## Gemini API (API key)

```javascript
import { Chat } from 'ak-gemini';

const chat = new Chat();                       // reads GEMINI_API_KEY
const chat2 = new Chat({ apiKey: 'AIza...' }); // explicit key wins
```

No key and no `vertexai: true`: the constructor throws `Missing Gemini API key. Provide via options.apiKey or GEMINI_API_KEY env var...`.

ak-gemini calls `dotenv.config()` on import, so a `.env` file in the working directory is read.

## Vertex AI (Application Default Credentials)

```javascript
const chat = new Chat({ vertexai: true, location: 'global' });
```

- **Project.** Order: `project` option, `GOOGLE_CLOUD_PROJECT`, then discovery from ADC on the first API call (gcloud config, credentials file, or the GCE / Cloud Run / GKE metadata server). The constructor does not throw when no project is set. The first call throws `Vertex AI requires a project ID and none could be found...` if discovery fails.
- **Location.** Order: `location` option, `GOOGLE_CLOUD_LOCATION`, then the SDK default. Set `'global'`. `gemini-helium` (the default model), `gemini-3.8-flash` and the Gemini 4 models are served from `global` and `us` only; `us-central1` returns 404. Exception: the default `Embedding` model `gemini-embedding-001` is served from `us-central1` only; see [embedding.md](./embedding.md).
- **Credentials locally.** Run `gcloud auth application-default login`. On GCP, the attached service account is used.
- **Service-account key.** Pass `googleAuthOptions`:

```javascript
new Chat({
  vertexai: true,
  location: 'global',
  googleAuthOptions: { keyFilename: './sa.json' }   // or { credentials: { client_email, private_key } }
});
```

## Backend differences that change code

| Feature | Gemini API | Vertex |
|---|---|---|
| `labels` (billing) | rejected by the API; ak-gemini drops them | sent |
| Files API uploads (large `files`, `RagAgent.remoteFiles`) | yes | no. Over-limit inline files throw; use `gs://` URIs |
| `gs://` URIs in `files` | throws | yes |
| `store` option | sent | warned and ignored |
| `FileAgent` image formats | `jpg`, `jpeg` | `png`, `jpg`, `jpeg` |
| `Embedding` `autoTruncate` | not sent (the SDK rejects it) | sent |
| API version | `v1beta` pinned (needed for caching and `-latest` aliases) | SDK default |

## Environment variables read

| Variable | Effect |
|---|---|
| `GEMINI_API_KEY` | default `apiKey` |
| `GOOGLE_CLOUD_PROJECT` | default `project` |
| `GOOGLE_CLOUD_LOCATION` | default `location` |
| `GOOGLE_GENAI_API_VERSION` | stops the `v1beta` pin; the SDK reads it |
| `LOG_LEVEL` | logger level |
| `NODE_ENV` | log level fallback; pretty logs unless `production` |

## Readiness check

`init()` makes no network call by default. For a startup probe, set `healthCheck: true`; `init()` then calls `models.list()` once, with no retry, and throws `<Class> initialization failed: ...` with the SDK error as `err.cause`. Note that `models.list()` needs a different IAM permission than generation on Vertex.
