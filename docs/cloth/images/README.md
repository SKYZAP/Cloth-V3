# Image generation

The `generate_image` tool creates images with an image model on an OpenAI-compatible Images API or OpenRouter.
Images are saved in the data folder and shown inline in the chat.

## Code map

| File | Role |
|---|---|
| `src/main/images.ts` | `ImageService`: picks the model, generates (Images API or OpenRouter), stores the image and its metadata, `file(id)` |
| `src/main/agent/runtime.ts` | `imageTool()`, `imagesAvailable()` |
| `src/main/index.ts` | The `cloth-image://image/<id>` protocol, serving the files |
| `src/renderer/src/components/GeneratedImageCard.tsx` | Image card in the transcript, viewer, Save as, Open |

## When it's offered

All of these must hold:
- the chat's `imagesEnabled` switch is on;
- the agent is top level and in a chat;
- an image model exists (`defaultModel()`): Settings `imageModel`, else the first enabled provider model marked
  `image`. Models are marked automatically for known image ids (`isImageModelId`) or by OpenRouter's
  `output_modalities`, or by hand on the Models page.

## Generating (`generate`)

1. Refuse Anthropic providers (no image generation) and empty prompts.
2. Pick the route:
   - **OpenRouter** (`viaOpenRouter`): a chat completion asking for image output, reading the returned image data.
   - **Others** (`viaImagesApi`): `POST {baseUrl}/images/generations`.
     - Model and prompt, plus size when not `auto`. DALL·E gets `response_format: b64_json` and its own sizes:
       `1536x1024` becomes `1792x1024`.
     - 5-minute timeout.
     - A response with `b64_json` is decoded; a `url` is downloaded. `sniffMime` detects PNG, JPEG or WebP.
     - A 404 says the provider has no images endpoint.
3. Log usage (`tool('generate_image', model)`).
4. Save `<data>/images/img_<id>.<ext>` and `img_<id>.json`: prompt, revised prompt, size, width and height
   (`imageSize` reads the header), model, created.

## The tool

```
generate_image({ prompt, size?: 'auto' | '1024x1024' | '1536x1024' | '1024x1536' })
```

- While it runs, a partial result shows a "generating" card with the prompt (`GeneratedImage`, status
  `generating`).
- The result tells the model the image is shown to the user, so it shouldn't repeat a link, and includes any
  revised prompt.
- The trace's `image` holds the id, which the transcript loads as `cloth-image://image/<id>`.

## Serving

`protocol.handle('cloth-image')` looks up `images.file(id)`:
- the id must match `^img_[\w-]+$`, so there's no path traversal;
- the response is served with `cache-control: immutable`.

Phones get images as base64 through `remote.imageData`, because the custom protocol doesn't exist there.

## Tests

`images` (`tests/images.test.ts`).
