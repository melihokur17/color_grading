# Research notes (25 December 2026)

ΔE = color difference between the result and the right answer. Smaller is better, 0 means identical. All numbers were measured on this laptop, offline.

## 1. The real difficulty

If an example photo is orange, is that the photographer's look, or was it simply taken at sunset? One example cannot tell these apart. This is why ready-made tools are sometimes great and sometimes terrible.

## 2. Measuring ready-made methods

Data: [PST50](https://huggingface.co/datasets/zrgong/PST50) (CC BY 4.0). 50 photos, each with an example and the right answer made by an expert.

| Method | Mean ΔE | Worst 10% |
|---|---|---|
| Leaving the photo untouched | 10.07 | 17.03 |
| CanonCGT (CVPR 2026) | 10.60 | 16.84 |
| Matching the colors to the example (MKL, Lab) | 10.73 | 21.88 |
| Reinhard | 11.06 | 21.23 |

- On its own, none of them beat "leaving it untouched". Applying MKL at half strength brought it down to 7.91.
- MKL also copies the content of the example (it turned day into night and painted a white dress green). CanonCGT stays natural but transfers little of the look.
- Image: `experiments/results/comparison.jpg` (not in the repo)

## 3. Several examples and the "deviation" method

Idea: instead of matching the photo to the examples, find **how the examples differ from ordinary photos** and apply only that difference. With more examples, the differences in content cancel each other out.

Measured with real expert looks (25 looks, never used while choosing the setting):

| | 1 example | 3 examples | 5 examples | 10 examples |
|---|---|---|---|---|
| Untouched | 8.97 | 8.97 | 8.97 | 8.97 |
| Matching the examples | 20.05 | 17.25 | 16.11 | 15.41 |
| **Deviation**, strength = k/(k+4) | 8.05 | 6.88 | 6.23 | **5.36** |
| Deviation, if the best of three options is picked | | 5.87 | 5.42 | 4.86 |

- The error fell by 31% with 5 examples and by 40% with 10. With 10 examples it is better than doing nothing for 96% of the looks.
- Image (the look numbers were fixed in advance): `experiments/results/five_examples.jpg` (not in the repo)

**Weak side:** it is timid. With very distinct looks (everything purple, for example) it transfers little of the color.

**Tried, did not help:** setting the strength automatically from how well the examples agree. It was slightly worse than a fixed strength (6.56 against 6.23 with 5 examples).

## 4. The learning model (used now)

Because the deviation method was too timid, a model was trained. It looks at the example photos, works out the color map itself and gives three different suggestions.

It was trained on ordinary public photos and on looks that this project makes up with random formulas: tone curves, color shifts, and an imitation of how film reacts to light. No look, filter or preset made by anybody else was used, and no personal photos ([details](LICENSES.md)).

Exam: 3 examples were given and the result was measured on real phone photos (ΔE). The exam looks were made by other people, so the model had never seen anything from these collections.

| | Expert looks | Film looks | Archive looks |
|---|---|---|---|
| Untouched | 9.1 | 12.2 | 9.4 |
| Deviation | 6.93 | 8.69 | 7.58 |
| **Model** | **5.67** | **6.70** | **5.52** |
| Model, if the best of three suggestions is picked | 5.08 | 5.98 | 4.82 |
| An earlier model that also learned from film and archive filters (not published) | 5.94 | 5.82 | 5.35 |

The last row shows the price of using only our own looks: slightly better on expert looks, slightly worse on archive looks, about one point worse on film looks. That earlier model had an advantage: it had learned from other looks of the same film and archive collections.

Effect of the number of examples on the model:

| Examples | Expert | Film | Archive |
|---|---|---|---|
| 1 | 7.12 | 8.31 | 6.78 |
| 3 | 5.67 | 6.70 | 5.52 |
| 10 | 4.56 | 5.49 | 4.80 |

### Compared to other open projects

100 new cases: 40 expert, 30 film and 30 archive looks. Every method got the same photo and the same examples. Mean ΔE:

| Method | 1 example | 3 examples | 6 examples | Better than untouched (3 examples) |
|---|---|---|---|---|
| Untouched | 11.47 | 11.47 | 11.47 | |
| **This project** | **9.08** | **6.66** | **5.90** | **88%** |
| [LUTrep](https://github.com/luhcurry/LUTrep) | 11.23 | 8.79 | 8.23 | 72% |
| [lut-from-reference](https://github.com/Yangl-dev/lut-from-reference) | 13.97 | 10.98 | 10.62 | 50% |
| [CopyCat](https://github.com/jaegu504/copycat-lut) | 14.76 | 12.42 | 12.19 | 40% |
| Reinhard | 19.64 | 13.78 | 13.73 | 36% |
| [Reference Match](https://github.com/xrz1411/reference-match) | 19.06 | 15.21 | 15.54 | 31% |

Please read this table with care:

- It was made by the author of this project. The other tools ran with their default settings, on small images (128 x 128), in the versions of 25 December 2026.
- LUTrep accepts several examples. The others take a single picture, so the examples were joined into one.
- The right answer is always one color map applied to an ordinary photo. This suits our model. Some of the other tools were made for a different job, such as matching two shots of the same scene.

## 5. Blind comparison by eye

These tests were done on 24 December with the earlier model; the rules that came out of them are still used. Numbers do not measure beauty. So the results were shown to a separate AI judge with the names hidden and the order shuffled. **The judge was not a human**; a comparison by human eyes has not been done yet.

- **First test (16 pages):** the model beat deviation on 15 pages. Making the look 1.8 times stronger was too much. These rules came out of the judge's criticism: strengthen a weak look a little, limit the darkening, do not tint the whites.
- **Second test (16 new photos):** the version with the rules beat the one without on 15 pages. The setting in the app came first on 9 pages. The same setting 1.35 times stronger came first on 7 pages but last on 5, so it did not become the default.
- The judge found 14 of the 16 results good enough to share. The other two: a sunset where the skin came out too orange, and a photo of a screen that did not fit the examples at all.
- A rule for orange skin was added later: when skin gets darker, its color no longer grows because of the darkening. This last rule did not go through a blind test; it was checked side by side on nine photos.

## 6. Light and skin

- **Light correction:** on photos that were damaged on purpose, the error fell from 0.090 to 0.057. Night and sunset photos are left as they are.
- **Skin:** applying a look shifted the hue of skin by 62 degrees on average; with protection it is 10 degrees (measured with the earlier model). If colored light falls on a face (tail light, neon), protection turns off for that face.

## 7. What these numbers do not show

- ΔE measures color difference, not beauty.
- The gain of "three suggestions" assumes that you pick the best one every time.
- One color map is applied to the whole photo. There are no local edits, such as changing only the sky.
- If the examples do not fit the photo at all (desert examples, a photo of a screen), the result stays weak.

## 8. What was taken from papers

| Source | Lesson |
|---|---|
| [Neural Preset](https://arxiv.org/abs/2303.13511), [CanonCGT](https://arxiv.org/abs/2606.01638) | Neutralize the photo first, then apply the look |
| [3,193 Lightroom edits of one photographer](https://arxiv.org/abs/2611.29307) | For personal taste, a simple formula computed from 4-16 edits kept up with learning models |
| [Sequential Gallery](https://arxiv.org/abs/2005.04107), [Meta-PO](https://arxiv.org/abs/2507.15355) | Someone who knows no settings can reach a result just by choosing between options (about 6-8 rounds) |
| [ATune](https://arxiv.org/abs/2611.16236) | Light and color correction can be learned without expert data. I could not find its code |
| [RefRetouch](https://arxiv.org/abs/2602.17044) | With several examples, give more weight to the one whose content is similar to the new photo |

Published scores vary across evaluations. On the same test set, SA-LUT got 25.3 in its own paper, 21.6 in AceTone's and 19.1 in SemiNFT's. That is why everything is measured again here.

## 9. Licenses

- **Usable:** CanonCGT (Apache 2.0), AceTone (Apache 2.0), REFgrade (MIT).
- **Closed to commercial use:** SA-LUT (S-Lab), Hist2Style (Adobe Research, academic research only). They will not enter the system.
- **Code cannot be used:** GradeStudio (all rights reserved).

## The browser version

The engine was written a second time in JavaScript, with WebAssembly for the face finder and RAW decoder, so that it runs on a phone. Compared with the Python engine on 7 real photos:

- The color tables differ by 0.00/255 on average, and the same faces are found.
- The saved photos differ by 0.33/255 on average. That is the random fine noise that both versions add against color bands.
- The adjustment parser produced the same settings for all 180 test phrases. The interface now uses quick adjustment buttons.

On this laptop, in Chrome: adding a 13 megapixel photo takes 1.0 second, a new setting 0.02 seconds, saving at full size 1.7 seconds. The steps were tried in Chrome, Firefox and WebKit (the engine of Safari), on a computer with the screen size of a phone, **not yet on a real phone**.

## Running it again

The [installation smoke test](experiments/smoke.py) uses only the bundled covers. The research scripts below need additional datasets and development dependencies. Personal evaluation photos are excluded from the repository.

- Ready-made methods and deviation: `.venv/bin/python experiments/benchmark.py` (about 2 minutes), then `experiments/analysis.py`, `experiments/multi_ref2.py`, `experiments/show.py`.
- Exam of the model: `experiments/exam.py`. Pages of the blind test: `experiments/blind_test.py`.
- Browser version: `browser/build.py`, then `browser/test/page.mjs`. Same numbers as Python: `browser/test/dump.py`, then `browser/test/compare.mjs`.
- Training: `experiments/train.py` (look), `experiments/light_train.py` (light). The look model was trained in two rounds: `NAME=own1 STEPS=32000`, then `NAME=own2 WARMUP=own1.pt STEPS=18000 LR=1e-3`. The first round had fewer random looks and no film imitation.
