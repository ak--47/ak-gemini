# Files: the per-call `files` option

Attach documents, images, audio or video to a prompt. One option, same rules on every text class.

```javascript
const msg = new Message();
const r = await msg.send('Summarize the contract and describe the chart.', {
  files: ['./contract.pdf', './chart.png']
});
```

Where it is accepted:

| Method | How |
|---|---|
| `Chat.send/stream`, `Message.send`, `Transformer.send/rawSend`, `ToolAgent.chat/stream`, `CodeAgent.chat/stream`, `RagAgent.chat/stream` | `{ files }` in the options argument |
| `FileAgent.read(files, prompt)` | first argument |
| `FileAgent.write(prompt, { files })` | options (not with a speech-turn array) |
| `ImageGenerator.generate(prompt, { inputImages })` | `inputImages` takes the same inputs |

## Input forms

| Input | Example | Note |
|---|---|---|
| local path | `'./report.pdf'` | missing file throws `ENOENT` before any network call |
| `https://` URL | `'https://example.com/a.png'` | sent as a file URI on both backends; MIME from the extension |
| `gs://` URI | `'gs://bucket/video.mp4'` | Vertex only; throws on the Gemini API |
| URI with explicit MIME | `{ uri, mimeType: 'application/pdf' }` | for URLs without an extension |
| bytes | `{ data: buffer, mimeType: 'image/png', name?: 'scan.png' }` | `data` is a Buffer, Uint8Array, or base64 string |

A bare Buffer throws (no MIME). A string in `data` must be base64; for plain text use `Buffer.from(text)`, and strip any `data:...;base64,` prefix.

## Formats

`READ_FORMATS` lists every accepted extension.

- **Text** (read as UTF-8, sent as `--- File: <name> ---` text): `.txt .md .csv .json .yaml .yml .xml .html .htm .js .mjs .ts .css .py .rb .sh .svg`
- **Binary** (sent inline or uploaded): `.pdf`; images `.png .jpg .jpeg .webp .heic .heif`; audio `.wav .mp3 .aiff .aac .ogg .flac`; video `.mp4 .mpeg .mpg .mov .avi .flv .webm .wmv .3gp`

Anything else throws `UnsupportedFormatError` (fields `format`, `direction: 'read'`, `supported`, `backend`). No fallback, no MIME guessing. Every input is checked before the first upload. Convert `.docx`, `.xlsx`, `.gif` yourself.

## Size limits and uploads

Limit on the total inline bytes in one request: Gemini API 100,000,000 bytes; Vertex 256,000,000 bytes.

| Backend | Over the limit | Stateful classes (`Chat`, `Transformer`, agents, `RagAgent`) |
|---|---|---|
| Gemini API | the largest files upload through the Files API until the rest fits | every binary uploads, so history holds a small URI instead of bytes |
| Vertex | throws, naming `gs://` as the fix (Vertex has no Files API) | inline bytes already in the conversation count toward the limit |

Uploads:
- Each upload is listed in `usage.files` (`[{ name, uri, mimeType, displayName, sizeBytes }]`) and in `getLastUsage().files`.
- ak-gemini never deletes uploads. Google expires them after 48 hours.
- A failed upload or a file stuck in processing (60 s timeout) throws with `err.uploaded`: every upload made so far, so you can delete them.
- Transformer resolves files once, before its retry loop. A format error is not retried.

## RagAgent.remoteFiles is different

`RagAgent.remoteFiles` predates `files`. It uploads every path (any extension, warning on unknown types) through the Files API, so it fails on Vertex. Prefer `localFiles`, `localData`, or `files` per call. See [rag-agent.md](./rag-agent.md).
