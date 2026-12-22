# ImageGenerator

Text (and optional input images) to images. Returns base64 image data.

Use it for: generated illustrations, product mockups, image edits and compositions from input images.

Use something else for:
- writing the image straight to a file with format checks: [FileAgent](./file-agent.md) `write(prompt, { path: 'out.jpg' })`
- describing or analysing an image: [Message](./message.md) with `files`

## Example

```javascript
import { ImageGenerator } from 'ak-gemini';

const gen = new ImageGenerator({ aspectRatio: '16:9', imageSize: '2K' });

const r = await gen.generate('A watercolor lighthouse at dawn');
r.images;   // [{ data: '<base64>', mimeType: 'image/png' }]
gen.save(r, './out/lighthouse.png');   // returns the written paths

// Edit: pass input images (paths, URLs, { data, mimeType })
const edited = await gen.generate('Make the sky stormy', { inputImages: ['./out/lighthouse.png'] });
```

## Options

Shared options: [shared-options.md](./shared-options.md). Default `modelName`: `'gemini-nano-banana-2.1'`. No system prompt. Sampling, safety and `labels` are not sent to image models. `effort` is sent as `thinkingLevel` on `gemini-nano-banana-3` and `gemini-nano-banana-2.1` only: they accept `minimal`, `medium` and `high`; `low` becomes `medium` ([models-and-effort.md](./models-and-effort.md)). These models think by default; thinking tokens bill and show in `usage.thoughtsTokens`.

| Option | Type | Default | Note |
|---|---|---|---|
| `aspectRatio` | `'1:1'` `'1:4'` `'4:1'` `'1:8'` `'8:1'` `'2:3'` `'3:2'` `'3:4'` `'4:3'` `'4:5'` `'5:4'` `'9:16'` `'16:9'` `'21:9'` | model default | Support depends on the model; not validated |
| `imageSize` | `'512'` `'1K'` `'2K'` `'4K'` `'8K'` or `'<w>x<h>'` | model default | Support depends on the model. A custom size cannot combine with `aspectRatio` |
| `personGeneration` | `'ALLOW_ALL'`\|`'ALLOW_ADULT'`\|`'ALLOW_NONE'` | model default | |
| `background` | `'AUTO'`\|`'TRANSPARENT'`\|`'OPAQUE'` | model default | See "Background and task" |
| `task` | `'UPSCALE'`\|`'SVG_LAYERING'` | none | See "Background and task" |
| `includeText` | boolean | `false` | Also ask for text alongside the image |

## Methods

| Method | Returns |
|---|---|
| `generate(prompt, { aspectRatio?, imageSize?, personGeneration?, background?, task?, includeText?, inputImages? }?)` | `Promise<{ images: [{ data, mimeType }], text, usage }>` |
| `save(result, path)` | `string[]` of written paths. Several images get `_0`, `_1`, ... before the extension. No extension: `.png` |

- `inputImages` accepts everything the `files` option accepts ([files.md](./files.md)). A `{ data: '<base64>', mimeType }` object passes through unchanged. Uploads appear in `usage.files`.
- `text` is `null` unless the model returned text.
- `mimeType` defaults to `'image/png'` when the API omits it.
- An empty prompt (`generate('')`) sends no text part. With no `inputImages` either, `generate()` throws before any call.

## Background and task

Both are model-dependent. Measured 2026-12-08: only `gemini-nano-banana-3` on the Gemini API honours them. The default model and the other image models return 400 ("not supported by this model"); Vertex `gemini-2.5-flash-image` accepts and ignores them. Measured 2026-12-21: Vertex `gemini-nano-banana-3` now honours `background` too (`TRANSPARENT` returns an RGBA PNG). ak-gemini passes them through and lets the API error surface.

```javascript
const gen = new ImageGenerator({ modelName: 'gemini-nano-banana-3' });
await gen.generate('A fox sticker', { background: 'TRANSPARENT' });       // RGBA image/png
await gen.generate('', { task: 'UPSCALE', imageSize: '2K', inputImages: ['./small.png'] });
await gen.generate('A flat city skyline', { task: 'SVG_LAYERING' });      // image/svg+xml, then a PNG
```

- `UPSCALE` rejects any text part: pass `''` as the prompt. `imageSize` must be `'2K'`, `'4K'` or `'8K'`.
- `SVG_LAYERING` returns two images; check each `mimeType` before `save()`.
- `gemini-nano-banana-3` has no published price: `usage.estimatedCost` is `null`.
- `gemini-nano-banana-3` returns `image/jpeg` unless `background: 'TRANSPARENT'` is set. For a PNG on any backend, use [FileAgent](./file-agent.md) with a `.png` path.

## Gotchas

- Zero images (safety filter or refusal) is not an error: `images` is `[]` and a warning is logged. Check `r.images.length`.
- `save()` writes bytes under the path you give, whatever the real `mimeType` is. Pick the extension from `r.images[0].mimeType`, or use [FileAgent](./file-agent.md), which refuses a mismatch.
- `usage.estimatedCost` covers text tokens only. Image output bills at $30 per 1M tokens on `gemini-nano-banana-2.1` and is not included.
- Stateless: `seed()` does nothing, `estimate()` throws, `cachedContent` is ignored.
