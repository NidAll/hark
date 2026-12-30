# How the film is made

One WebGL2 page draws every frame as a pure function of time; Python writes the timeline and the score. Apart from
the voices, every sound is synthesised.

| Folder | What is in it |
| --- | --- |
| `engine/film.rs` | Runs a 16 kHz recording through Hark's own passes and prints the text. Copy it to `src/bin/` to build it |
| `voice/` | The four voices and what Hark typed for each |
| `muse/` | The paper reliefs from Muse Image 2, some with the mouth open and closed |
| `film/` | `timeline.py` (when everything happens), `relief.py` (picture to height field), `gl.js` (renderer), `scene.js` (the film) |
| `music/` | `synth.py` (instruments), `melody.py` (pitch of each syllable), `score.py` (arrangement and mix) |

## Build it again

Needs ffmpeg with rubberband, Node with Playwright and Chromium, Python with numpy, scipy and soundfile, and for the reliefs
also torch, transformers and opencv.

```bash
python film/timeline.py && python music/melody.py && python music/score.py
mkdir -p film/tex && python film/relief.py muse film/tex
node film/run.js still look.png 16 1280 720 4.1 14 23      # a look at three moments
node film/run.js clip film/out 32 1920 1080 0 735          # about an hour on four cores; carries on where it stopped
./assemble.sh
```

`film/cast.json` holds the takes, key presses and beats. Change a time there and picture and sound both follow.

## Where things come from

- Voices: synthetic, made on a local machine with VoxCPM2 (Apache-2.0). They imitate nobody.
- Heights: Depth Anything V2 Small (Apache-2.0).
- Type: Kufam (OFL, `film/kufam-LICENSE.txt`).
