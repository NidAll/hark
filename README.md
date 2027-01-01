# Hark

Local dictation for Linux, tuned for [TinyASR](https://github.com/dkaraush/tinyasr): speech becomes text on the
processor, from language packs of about 40 MB, with nothing sent anywhere.

Hold **Right Ctrl**, speak, let go: the text is written where your cursor is. While you speak, a preview shows in the text
box.

| Hold | Language |
| --- | --- |
| Right Ctrl | English |
| Right Ctrl + Shift | French |
| Right Ctrl + Alt | Arabic |

You can add Shift or Alt until the first words appear. Before that, any other key cancels, so shortcuts with Right Ctrl
still work. After that, it ends the dictation and the text is written; only Escape throws it away. Without an active
text box the text goes to the clipboard and a notice says so. Hark never writes in a box marked as a password.

## Supported systems

Hark runs on **Linux with a Wayland desktop** that lets a program be its input method (`zwp_input_method_v2`). The desktop
decides, not the distribution.

| System | Hark |
| --- | --- |
| Linux with niri | Works; tested on 26.04 |
| Linux with Sway, Hyprland, COSMIC, river, labwc, MangoWM, Jay, Treeland or Phosh | Should work, not tested: they have what Hark needs |
| Linux with GNOME, KDE Plasma, Cinnamon or Weston | Does not work: they don't offer `zwp_input_method_v2` |
| Linux with an X11 desktop | Does not work |
| Windows, macOS, BSD | Does not work |

- **Distribution:** any 64-bit one with glibc, such as Arch, Debian, Ubuntu, Fedora or openSUSE. Not Alpine, which uses
  musl. Tested on an Arch-based one.
- **Processor:** x86-64 with AVX2 (since about 2013) is tested. 64-bit ARM should work, not tested. No graphics card is needed.

Desktop support as listed by [Wayland Explorer](https://wayland.app/protocols/input-method-unstable-v2) in December 2026.

## Install

Hark is written in [Blood](https://github.com/anomalyco/blood). Needs Blood 0.0.30 with Clang 16 or newer, Rust 1.91 or
newer for TinyASR itself, Git, Python 3, PipeWire (`pactl`, `parec`), `wl-copy`, `notify-send`, and a user in the `input`
group, to read the key. Only one input method can run, so not together with Fcitx or IBus.

```bash
git clone https://github.com/NidAll/hark ~/AI/hark && cd ~/AI/hark
./setup.py                                                # TinyASR's code and the three packs, about 95 MB to download
cargo build --release --manifest-path engine/Cargo.toml     # TinyASR, as a library
mkdir -p build && blood build hark.main -o build/hark
systemctl --user enable --now ~/AI/hark/hark.service      # start now and at login; edit the path in it if yours differs
```

The service starts with `graphical-session.target`. If your desktop doesn't start that (Sway and Hyprland may not), or you
don't use systemd, let the desktop run `build/hark run` at startup instead.

`systemctl --user stop hark` pauses it, `disable --now` removes it from login, `journalctl --user -u hark` shows problems.
It uses your default microphone, or the first real one when the default is not a microphone.

## What it keeps

Nothing you dictate is saved or sent. Hark reads the keyboards to see Right Ctrl, Shift, Alt and Escape; of every other key it
only learns that one was pressed. The language packs load when you speak and leave memory after five minutes.

## Test your voice

```bash
./build/hark read en      # or fr, ar: read the sentences aloud
./build/hark score        # results for everything recorded
./build/hark say en       # say anything; nothing is saved
```

- `sentences/<language>.txt`: what you read. Replace the lines with things you really say. Words in (brackets) are
  spoken but should not appear in the text.
- `words/<language>.txt`: names and terms to expect, 64 at most. The service reads it again at every dictation.
- `recordings/`: your voice. It stays on this computer; Git ignores it.

A word counts as wrong when it is missing, added or different. Capitals and punctuation don't count.

## Licence

GPL-3.0-or-later, like TinyASR and its models. The voice detection is Silero VAD (MIT).
