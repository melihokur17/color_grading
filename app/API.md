# Contract between the interface and the server

The server runs at `http://127.0.0.1:8130`; the interface is served from `app/web/` under `/` (photos) and `/video` (videos). Error reply: a fitting HTTP code and `{"error": "Sentence to show to the user"}`.

## Recipe

Everything that will be applied to a photo. Missing fields get their default.

```json
{"option": 0, "strength": 1.0, "correction": 1.0, "warmth": 0, "tint": 0, "brightness": 0, "contrast": 0, "vibrance": 0, "fade": 0, "skin": 1.0, "grain": 0, "vignette": 0}
```

- `option` 0, 1, 2: which of the three suggestions. `strength` 0..1.5: strength of the look. `correction` 0..1: light correction. `skin` 0..1: skin protection.
- `warmth` (+ warm), `tint` (+ pink, - green), `brightness`, `contrast`, `vibrance`: -1..1. `fade`, `grain`, `vignette`: 0..1.

## Endpoints

| Endpoint | Request | Reply |
|---|---|---|
| `GET /api/status` | | `{"ready": true, "version": "1"}` |
| `GET /api/looks` | | `[Look]` |
| `POST /api/looks` | multipart: `files` (1-20), `name` (if empty, the server names the look after its appearance) | `Look` |
| `POST /api/looks/{id}/examples` | multipart: `files` | `Look` |
| `DELETE /api/looks/{id}/examples/{n}` | | `Look` |
| `PATCH /api/looks/{id}` | `{"name": "..."}` | `Look` |
| `DELETE /api/looks/{id}` | | `{}` |
| `GET /api/photos` | | `[Photo]`, newest first |
| `POST /api/photos` | multipart: `files` | `[Photo]` |
| `DELETE /api/photos/{id}` | | `{}` |
| `POST /api/options` | `{"photo", "look"}` | `{"options": [{"option", "name", "description", "url"}], "recipe": Recipe}` |
| `POST /api/covers` | `{"photo"}` | `{"covers": {look id: url}}`, a small version of the photo in every look |
| `POST /api/lut` | `{"photo", "look", "recipe"}` | binary: 33×33×33×4 bytes RGBA, red is the fastest changing axis |
| `POST /api/say` | `{"recipe", "text"}` | `{"recipe", "reply": "Done: a bit warmer.", "understood": true}` |
| `POST /api/save` | `{"photo", "look", "recipe"}` | `{"url", "name"}` full-size JPEG, downloadable |
| `POST /api/batch` | `{"photos": [id], "look", "recipe"}` | `{"job": id}` |
| `GET /api/job/{id}` | | `{"status": "running/done/error", "completed", "total", "zip": url, "results": [{"photo", "url"}], "error"}` |

| `GET /api/room?size=` | | `{}`, or an error if a video of that many bytes does not fit. Asked before an upload |
| `GET /api/videos` | | `[Video]`, newest first |
| `POST /api/videos?name=` | the file itself as the body | `Video`; the preview copy is made afterwards in the background |
| `GET /api/videos/{id}` | | `Video`, asked repeatedly until `preview` is there |
| `POST /api/videos/{id}` | | `Video`; tries a failed preview copy again |
| `DELETE /api/videos/{id}` | | `{}` |
| `POST /api/frames?name=` | an example video as the body | `{"frames": [base64 JPEG]}`, at most 8. The video is not kept |
| `POST /api/save-video` | `{"photo": video id, "look", "recipe"}` | `{"job": id}`; the job has `progress` 0..1 and `left` (seconds or null), at the end `results: [{"url", "name", "size"}]` |
| `DELETE /api/job/{id}` | | stops saving a video |

`options`, `covers` and `lut` also take the id of a video in the `photo` field.

The `look` field may be `null`: no look is applied, only the light is corrected.

```
Look:  {"id", "name", "preset": bool, "cover": url, "examples": [{"n", "url"}], "hint": null or "Your examples look quite different..."}
Photo: {"id", "name", "width", "height", "faces": int, "raw": url, "corrected": url, "thumb": url}
Video: a Photo (raw, corrected and thumb show one frame, the one at "second") with "duration", "second", "size": bytes, "preview": url or null, "progress": 0..1, "error"
```

Looks with `preset: true` ship with the app and cannot be changed or deleted.

## How is the preview drawn?

Two textures (`raw`, `corrected`, at most 1600 px, same size) and a 3D LUT. On sRGB values, in this order:

1. `c = mix(raw, corrected, recipe.correction)`
2. `c = LUT(c)`, trilinear sampling, `c * 32/33 + 0.5/33` for the sample centers
3. Vignette: `d = length((uv - 0.5) * vec2(width/long, height/long)) / 0.7071`, `c *= 1 - 0.55 * vignette * smoothstep(0.35, 1.05, d)` (`long` = long edge)
4. Grain: single-channel noise that depends on brightness, `c += noise * 0.09 * grain * (1 - abs(2*L - 1)*0.6)`; `noise` has mean 0 and spread 1, the grain size is 1/1400 of the long edge

The LUT already contains strength, warmth, tint, brightness, contrast, vibrance, fade and skin protection. When one of these changes, `/api/lut` is requested again. `correction`, `grain` and `vignette` are only used while drawing.

For a video there is one texture, the current frame of the preview copy (H.264, at most 1280 px). The light correction depends only on the color here, so it is inside the LUT: step 1 falls away and a change of `correction` asks for a new LUT. The grain changes with every frame. Saving (`app/video.py`) does the same steps with ffmpeg and a finer LUT (65).
