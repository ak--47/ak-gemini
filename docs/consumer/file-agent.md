# FileAgent

Produce a file from a prompt, or ask a question about files. It picks the model by output format: text formats use `modelName`, images use `imageModel`, `.wav` uses `speechModel`.

Use it for: generating a CSV/JSON/Markdown/HTML file, a JPEG/PNG, spoken audio (single or multi-speaker), or reading PDFs/images/audio with a prompt.

Use something else for:
- base64 images with no file semantics: [ImageGenerator](./image-generator.md)
- a conversation about files: [Chat](./chat.md) with `files`

## Example

```javascript
import { FileAgent } from 'ak-gemini';

const fa = new FileAgent();

await fa.write('A CSV of the 10 largest US cities with population', { path: './out/cities.csv' });
await fa.write('A minimalist logo of a fox', { path: './out/logo.jpg' });
await fa.write('Welcome to Acme. Your order has shipped.', { path: './out/notice.wav', voice: 'Kore' });

const r = await fa.read(['./invoice.pdf'], 'What is the total and due date?');
r.text;
```

Multi-speaker speech:

```javascript
await fa.write(
  [
    { speaker: 'Ana', text: 'Did the deploy finish?' },
    { speaker: 'Ben', text: 'Yes, ten minutes ago.', style: 'cheerful' }
  ],
  { path: './out/dialog.wav', speakers: [{ speaker: 'Ana', voice: 'Kore' }, { speaker: 'Ben', voice: 'Puck' }] }
);
```

## Options

Shared options: [shared-options.md](./shared-options.md). No system prompt by default.

| Option | Type | Default | Note |
|---|---|---|---|
| `imageModel` | string | `'gemini-nano-banana-2.1'` | Image route |
| `speechModel` | string | `'gemini-3.8-flash-tts'` | `.wav` route |
| `voice` | string | `'Kore'` | Prebuilt voice name |
| `languageCode` | string | none | Speech language, e.g. `'en-US'` |
| `aspectRatio`, `imageSize`, `personGeneration`, `background` | see [image-generator.md](./image-generator.md) | none | Image route defaults |

## Methods

`write(prompt, opts)` returns `Promise<{ data: Buffer, mimeType, format, path, text, usage }>`.

| `write` option | Note |
|---|---|
| `format` or `path` | One is required. Both: the extension must match (`jpg` equals `jpeg`). With `path`, parent directories are created and the file is overwritten |
| `files` | Input files for context ([files.md](./files.md)); not allowed with a speech-turn array |
| `responseSchema` | `.json` only |
| `voice`, `languageCode`, `speakers: [{ speaker, voice }]` | `.wav` only |
| `aspectRatio`, `imageSize`, `personGeneration`, `background` | images only |
| `labels` | Vertex only |

`read(files, prompt, { responseSchema?, responseMimeType?, labels? }?)` returns `Promise<{ text, data?, usage }>`. `data` is set when a schema or `responseMimeType: 'application/json'` is given; `null` if parsing fails.

Writable formats (`writeFormatsFor(vertexai)`):

| Kind | Gemini API | Vertex |
|---|---|---|
| text | `txt md csv json yaml yml html xml svg` | same |
| image | `png jpg jpeg` | same |
| audio | `wav` | `wav` |

Anything else throws `UnsupportedFormatError` before any API call.

## Gotchas

- On the Gemini API, image models return JPEG from `generateContent`. Since 3.3.0, a `.png` write there goes through Google's Interactions API, which can return PNG. It sends `store: false` and uses the same retry policy. `personGeneration` returns a 400 on the Gemini API.
- If the image model returns a different MIME type than requested, or no image, `write()` throws and writes nothing.
- `background` is model-dependent (see [image-generator.md](./image-generator.md#background-and-task)). `background: 'TRANSPARENT'` needs PNG, so `write()` throws before the call for a `.jpg`/`.jpeg` target. Write `.png` on either backend (measured with `gemini-nano-banana-3`). `task` is not offered on `FileAgent`; use `ImageGenerator`.
- Text output: the model is told to reply with file contents only, and one wrapping code fence is stripped. `.json` output that does not parse throws with `err.raw` holding the text.
- `usage.model` names the model that ran. `getLastUsage()` returns the last call's usage. Speech cost is modelled; image-output cost is not.
- Stateless: `seed()` warns and does nothing, `estimate()` throws. Image and speech routes ignore `cachedContent`.
