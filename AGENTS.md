# Hark

`README.md` says what it does. This file only adds what a change needs.

## Commands

| Task | Command |
| --- | --- |
| Fetch the engine and packs | `./setup.py` (pinned commit, revision and checksums; skips what is there) |
| Build the engine | `cargo build --release --manifest-path engine/Cargo.toml` (after a new pin, or a change in `engine/`) |
| Build, test | `mkdir -p build && blood build hark.main -o build/hark`, `blood check`, `blood test --all-reaching`, `blood lint` |
| Test the service | `tools/offscreen.py <clips> kitty` and `... brave`, together: a private niri, virtual microphone, pretend keyboard |
| Use a new build | `systemctl --user restart hark` |
| Measure | `build/hark score` (needs recordings; run it alone, it times itself) |

## Layout

The service: `src/service.blood` decides (one loop, one channel), `src/input.blood` waits for the desktop and the keyboards,
`src/keys.blood` is the hotkey, `src/wayland.blood` the text box (the few Wayland messages Hark needs, written by hand),
`src/take.blood` one dictation (recording, preview, final text, the loaded packs). Shared: `src/dictation.blood` is TinyASR's
full pass, `src/audio.blood` the microphone. The read-aloud test: `src/compare.blood`, `src/screen.blood`, `src/main.blood`.

TinyASR is a Rust library: `engine/` turns it into C functions, `src/engine.blood` calls them. Its own C API would not do: it
takes no list of phrases and rounds word times to 10 ms.

## Rules

- A `fork` borrows for its whole scope, so the three workers in `service.blood` live as long as the service and get each
  dictation through a channel. What they share is a plain `struct`; a `linear struct` cannot be shared.
- Blood has no condition variable: a channel with room for one is the bell beside a mutex (`take.blood`).
- The typed text comes from TinyASR's full pass (`Full`, TinyASR's `Transcription`), fed while the person speaks. Its live
  `Session` loses first words at 39021c5 (its issues 30 and 33), so it is the preview, and `hark.dictation.fill` takes
  from it only what the
  full pass left out.
- On hard speech (an accent, another language) the full pass and the last step of `Session` can both come back empty. Words
  that were on screen must be typed. Clean synthetic voices never show this: test with the wrong language's clips.
- A key pressed after the first words must not throw the dictation away, except Escape.
- The crates.io package 0.1.0 has no word list. Stay on the pinned Git commit; a new pin means a new score run.
- The word list works only with a beam above 1, and skips phrases the pack knows as a single piece.
- One language per dictation. The packs: `en-ru-uk`, `fr-de`, `ar`. French and Arabic know no English.
- espeak voices give an empty text in every pack, so they cannot test anything. Utter's voices work for English and French.
- To test recording without a person: `pactl load-module module-null-sink`, `paplay` into it, `--mic <name>.monitor`.
  An ALSA "Loopback" source only gives silence.
- `recordings/` is a person's voice: never commit, copy or upload it. Do not commit `runtime/`.
- When the sound ends in mid-sentence the text ends in "..."; the service drops that.
- Never log, store or print which key was pressed or what was dictated. `hark.keys.parse` is the only place that sees key codes.
- Brave reports the text before the cursor up to a second late, and repeats `done` without it: only a new report counts.
- niri 26.04 has no release binds; when a release has them, `keys.blood` can become a niri bind calling Hark.
