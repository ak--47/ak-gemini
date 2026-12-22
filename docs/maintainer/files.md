# Files design

The per-call `files` option (`src/files.js`) and `FileAgent`
(`src/file-agent.js`). The one entry point from a class is
`_buildUserParts()` ([helpers.md](helpers.md)).

## `toParts()` rules

- `toParts(files, client, opts)` returns `{ parts, uploaded }`. It classifies
  **every** input (stat, MIME) before any network call, so a missing path or
  a bad format throws before anything uploads.
- Strict: an unknown format throws `UnsupportedFormatError` listing the
  supported set. It never falls back, never relabels a MIME, never sends
  `application/octet-stream`.
- Text extensions become `{ text: '--- File: <name> ---\n<utf8>' }`, the same
  shape as `RagAgent.localFiles`. Binaries become `inlineData`, or `fileData`
  after upload.
- `INLINE_LIMIT_BYTES = { gemini: 100_000_000, vertex: 256_000_000 }` applies
  to the request total, counted in raw bytes. On the Gemini API the largest
  binaries upload until the rest fits. Vertex has no `files.upload()`, so an
  over-limit Vertex request throws and names `gs://`.
- Stateful classes on the Gemini API upload every binary, so history holds a
  small URI. On Vertex, inline bytes already in history
  (`_inlineBytesInHistory()`) count toward the limit.
- `gs://` throws on the Gemini API. `https://` works as `fileData` on both
  backends.
- A failed upload or poll throws with `err.uploaded`. ak-gemini never deletes
  uploads; the Files API expires them after 48 h.
- `{ data }` strings must be base64. Node's decoder never throws, so plain
  text would become garbage bytes.
- `LEGACY_MIME_TYPES` exists only for `RagAgent.remoteFiles`, which stays
  lenient (uploads unknown formats, warns once per path). Do not route it
  through `toParts()`. `remoteFiles` calls `files.upload()` and so fails on
  Vertex.
- `Transformer.send()` resolves files once, before its retry loop, so format
  errors are not retried. When attempt 0 fails before the model answers, the
  SDK records no turn, so the extraction-retry branch re-attaches the file
  parts. It uses `_rawSendMessage` there, not `rawSend` (which resets
  `_lastUploadedFiles`).
- `ImageGenerator.inputImages`: base64 `{ data, mimeType }` objects pass
  through; every other entry goes through one `toParts()` call.

## FileAgent routes

`FileAgent` routes by output format to three models:

| Route | Model option | Default | Notes |
|---|---|---|---|
| Text | `modelName` | `gemini-helium` | Appends a "file contents only" instruction; strips one wrapping code fence; `json` uses JSON mode and the error carries `.raw` on a parse failure. |
| Image | `imageModel` | `gemini-nano-banana-2.1` | Gemini API `generateContent` returns `image/jpeg` and the SDK rejects `outputMimeType`, so `.png` there goes through `interactions.create` (`response_format.mime_type`, `store: false`, SDK retries off) and `interactionToImageResponse` converts the result. Vertex sends `outputMimeType`; png and jpeg work, webp is a 400. Returned MIME differs from requested: throw, write nothing. |
| Audio | `speechModel` | `gemini-3.8-flash-tts`, voice `Kore` | 3.8 TTS returns a full `audio/wav`; 3.1 preview returns `audio/l16; rate=...`. Every part becomes PCM, then one `pcmToWav`. Multi-speaker needs `speechMetadata.speaker` on every text part. |

Format and path are validated before any call. `usage.model` names the model
that ran.

## Image options (`buildImageConfig`)

`ImageGenerator` and the `FileAgent` image route share `buildImageConfig()` in
`src/image-generator.js`. It passes `aspectRatio`, `imageSize`,
`personGeneration`, `background` and `task` through unvalidated. Measured
2026-12-08 (`@google/genai` 3.8): only `gemini-nano-banana-3` on the Gemini
API honours `background` and `task`; every other image model returns 400.
`task: 'UPSCALE'` rejects a text part, so `generate('')` sends none.
`FileAgent` strips `task`: UPSCALE needs no prompt, and SVG_LAYERING returns
an SVG first, which fails the MIME check. `speechConfig.textNormalization` is
not offered: every TTS model returned 400 on it.
