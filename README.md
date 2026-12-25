# Color Grading

Show it a few photos you like and give your own photos the same mood.

<p align="center">
  <a href="https://melihokur17.github.io/color_grading/"><img src="docs/open-app.svg" width="360" alt="Open the app in your browser"></a>
</p>
<p align="center">Phone or computer · No installation · No account</p>

<table>
  <tr>
    <th width="28%">1. The example</th>
    <th width="72%">2. Your photo, before and after</th>
  </tr>
  <tr>
    <td><img src="docs/example.webp" width="100%" alt="First example photo: a golden sunset over a hillside town"></td>
    <td rowspan="2"><img src="docs/before-after.webp" width="100%" alt="Two sliding before and after views of the same photo of Zurich. With the first example it turns golden, with the second one cool and green"></td>
  </tr>
  <tr>
    <td><img src="docs/example-2.webp" width="100%" alt="Second example photo: old houses and a church by the river in Zurich, under a cloudy sky with cool, green colors"></td>
  </tr>
</table>

*Same photo, two moods. Each look was learned from the one example next to it. Example photos: Tiago Aguiar (CC0) and G Da (CC BY-SA 3.0), [details](LICENSES.md).*

- **You don't need to know editing.** Pick one of three suggestions and fine-tune it with a tap.
- **Your photos and videos stay with you.** Everything runs on your own phone or computer, nothing is uploaded. After the first time it works without internet.
- **Your original stays untouched.** The app saves your edits as a separate file.

![The app: the example on the left, before and after in the middle, three suggestions on the right, looks at the bottom](docs/app.webp)

*The same example in the app.*

## Use it in your browser, on a phone or a computer

**[Open Color Grading](https://melihokur17.github.io/color_grading/)**. There is nothing to install and no account.

To use it like an app:

- **iPhone:** open the link in Safari, press Share, then **Add to Home Screen**. Do this before you add photos: the app on the home screen keeps its own list, and Safari can clear the list of a page you have not opened for a week.
- **Android:** open the link in Chrome, press the menu, then **Add to Home screen**.

The first visit downloads about 13 MB. After that it opens without internet. Your photos and looks are kept only in that browser. Both versions use the same looks.

Use a recent browser with WebGL 2. This version is for photos. For [video editing (beta)](#videos-beta), install the desktop version.

## Install it on a computer

Use Windows x64, Linux x64 or an Apple Silicon Mac running macOS 15 or later. On an Intel Mac, use the [browser version](https://melihokur17.github.io/color_grading/) for photos.

1. Press the green **Code** button on this page, then **Download ZIP**. Unpack the file into a folder.
2. Start the app:
   - **Windows:** double-click `start.bat`. If Windows blocks the script, you can still use the browser version for photos.
   - **Mac and Linux:** open the terminal, type `sh ` (with the space), drag the `start.sh` file into the window and press Enter.

The first start downloads uv if needed and installs Python dependencies in a local virtual environment. Depending on your internet speed it can take up to 10 minutes, and it needs about 1.5 GB. After that it opens much faster.

The app opens in your browser at `http://127.0.0.1:8130`. Close the terminal to stop it. The desktop app stores imported media and custom looks in `app/data/`. Back them up before deleting the installation folder. The web app keeps its own data in your browser.

## Use it

1. **Add a photo.** Its light is corrected automatically.
2. **Pick a look.** There are 12 built-in looks. For your own, press "New look" and add 3-5 examples with the same mood, for example by dragging them in.
3. **Pick one of the three suggestions.** Tap **Warmer** or another quick adjustment to fine-tune it. The dots on a button show how many of its 4 steps are used.
4. **Compare.** Press "Before / after" and drag the line, or jump to one side with the ← and → keys.
5. **Save.** You get a new JPEG. "Apply to all" gives all your photos the same setting.

Saved JPEGs can retain the original camera, date and GPS location. Check the metadata before sharing a photo.

For a good result:

- The examples should share one mood. If one is a blue night and one is a yellow desert, the result ends up in between.
- One example works, but 3-5 are clearly better.
- Screenshots are fine, the edges are cut off automatically.
- JPG, PNG, WebP and many RAW files work, including Fujifilm RAF, DJI DNG and Kodak KDC and DCR. The app uses the camera’s embedded JPEG if its long edge is at least 1,000 pixels. Otherwise it develops the sensor data with LibRaw. Colors may differ from the camera JPEG.
- Saving always creates a new JPEG. Resolution depends on the embedded preview and device memory. The browser halves both dimensions for sensor images over 50 MP, or over 24 MP on mobile and low-memory devices.

## Videos (beta)

> This part is new and has only been tried with a small number of videos. Your own file is never changed. If something looks wrong, please [tell us](https://github.com/melihokur17/color_grading/issues).

Videos need the [installed app](#install-it-on-a-computer). Press **Videos** at the top left. It works like the photo screen, and both screens share the same looks.

1. **Add your video.** You can pick the colors right away. To play it, the app first makes a small copy, which can take about as long as the video itself.
2. **Pick a look, or make one from a video you like.** Press "New look" and add that video: the app takes up to 8 pictures from it. Remove the ones that do not have the mood you want.
3. **Save.** You get a new MP4 in the original size, with its sound. You can keep working while it is being saved.

Good to know:

- The whole video gets one setting, so the colors never flicker. If it has very different scenes, cut it into pieces first.
- Saving one minute of video (30 frames per second) takes about 1-2 minutes in Full HD and about 5 minutes in 4K on a laptop.
- The app keeps its own copy of your video, up to 8 GB each. "Remove this video from the list" deletes that copy and frees the space. Your own file stays.
- HDR videos from new phones are saved in normal range (SDR).

## The 12 built-in looks

![The same photo of Zurich in all 12 built-in looks](docs/looks.webp)

## How does it work?

![Diagram in three steps. 1: the look model, with 3,266,372 parameters, turns 1 to 20 example photos into 3 color tables. 2: for your photo, the light model (241,255 parameters) gives 7 numbers, a shadow map shows the dark areas, and the face finder (53,100 parameters) finds the skin colors to protect. 3: every pixel goes through the light table, the shadow lift and the final color table.](docs/how-it-works.webp)

No model ever paints a pixel. The models only choose the numbers in the tables, and your own pixels go through them. RAW development can also apply camera rotation and lens corrections before grading.

For a video the app looks at 6 frames, finds one light setting that suits all of them, and applies one color table to every frame.

The three models take 20 MB together. The look and light models were trained for this project on a laptop, without a graphics card. The face finder is [YuNet](LICENSES.md).

| Folder | What is inside |
|---|---|
| `app/` | Server, interface, built-in looks. The photos and videos you add stay in `app/data/` |
| `engine/` | Light correction, learning a look, saving at full size |
| `browser/` | The version for the browser: the same engine written again in JavaScript, and what puts the page together |
| `models/` | The trained models |
| `experiments/` | Training, measurements and tests. Some experiments need local datasets that are not included. The smoke test uses the bundled covers. |

To check the installation: `.venv/bin/python experiments/smoke.py` (on Windows `.venv\Scripts\python experiments\smoke.py`).

Measurements, and how it compares to other open projects: [RESEARCH.md](RESEARCH.md)

## Something is wrong, or you have an idea?

Open an [issue](https://github.com/melihokur17/color_grading/issues). Please do not attach photos you do not want everyone to see.

## License

The original code, look model, light model and presets use the [MIT license](LICENSE). [Third-party notices](LICENSES.md) cover the photos, YuNet and the bundled LibRaw decoder.
