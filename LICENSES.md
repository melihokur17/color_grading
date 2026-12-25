# Sources and licenses

The original code, the look model, the light model and the 12 built-in looks were made in this project and are under the [MIT license](LICENSE).

## Inside the repo, made by others

| What | Source | License |
|---|---|---|
| Browser RAW decoder | [LibRaw 0.22.3 source](https://github.com/LibRaw/LibRaw/tree/cf02d66eb5c19d4e46df7aee0582e47a4918509a), unmodified, compiled with [build.sh](browser/raw/build.sh). Includes Emscripten runtime libraries. | [CDDL 1.0 and third-party notices](browser/raw/LibRaw.txt) |
| Face finder `models/yunet.onnx` | [OpenCV Zoo, YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet), Copyright (c) 2020 Shiqi Yu | [MIT](models/YuNet-LICENSE.txt) |
| Cover photo of the built-in looks (`app/presets/*/cover.jpg`), cropped and recolored | [Folsom Farm](https://commons.wikimedia.org/wiki/File:Folsom_Farm_(32814387960).jpg), Bureau of Land Management Oregon and Washington | Public domain in the US, also available under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| First example photo in the README (`docs/example.webp`, also visible in `docs/app.webp` and `docs/how-it-works.webp`), cropped | [Madeira Island rooftop](https://commons.wikimedia.org/wiki/File:Madeira_Island_rooftop_at_sunrise-or-sunset_(Unsplash).jpg), Tiago Aguiar | CC0 |
| Second example photo in the README (`docs/example-2.webp`), cropped. The crop is under the same license | [Cloudy Zurich](https://commons.wikimedia.org/wiki/File:Cloudy_Zurich_-_panoramio.jpg), G Da | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |

The photo of Zurich with the before and after views (`docs/before-after.webp`, `docs/app.webp`, `docs/looks.webp`, `docs/how-it-works.webp`) belongs to the author of this project. It is shown here as an example and is not under the MIT license.

## Downloaded by the installation, not in the repo

| What | License |
|---|---|
| [rawpy 0.28.0](https://github.com/letmaik/rawpy), local RAW decoder | MIT wrapper, bundled LibRaw under LGPL 2.1 (version 0.22.2 in the Linux wheel) |
| [ffmpeg](https://ffmpeg.org), opens and writes the videos. It comes with [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) (BSD 2) and runs as a separate program | GPL |
| [PyTorch](https://pytorch.org) | Apache 2.0, BSD 3 and others |
| [NumPy](https://numpy.org), [Starlette](https://www.starlette.io), [Uvicorn](https://www.uvicorn.org), [pillow-heif](https://github.com/bigcat88/pillow_heif) | BSD 3 |
| [OpenCV](https://opencv.org), [python-multipart](https://github.com/Kludex/python-multipart) | Apache 2.0 |
| [Pillow](https://python-pillow.github.io) | MIT-CMU |

## Training

| What | Source | License |
|---|---|---|
| Ordinary photos | [Open Images](https://storage.googleapis.com/openimages/web/index.html), only photos marked CC BY 2.0. The photos are not in the repo | CC BY 2.0 |
| Looks | Random formulas written in this project (`experiments/look_data.py`) | MIT |

No look, filter or preset made by anybody else was used for training. No personal photos either.

## Only for measuring

These were used to test the models. Nothing of them is in the repo or in the trained models.

| What | Source | License |
|---|---|---|
| Expert looks | [PST50](https://huggingface.co/datasets/zrgong/PST50) | CC BY 4.0 |
| Film looks | [RawTherapee Film Simulation](https://rawpedia.rawtherapee.com/Film_Simulation) | CC BY-SA 4.0 |
| Archive looks | [G'MIC color presets](https://gmic.eu/color_presets/) | Collected from different makers |
| Method for comparison | CanonCGT | Apache 2.0 |
