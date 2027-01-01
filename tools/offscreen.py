#!/usr/bin/env python3
"""Tests `hark run` in a private niri that nobody sees, with a virtual microphone and a pretend keyboard.

    tools/offscreen.py <clips> kitty|brave    clips: a folder with en.wav, fr.wav and ar.wav (spoken, 16 kHz)

The two can run at the same time. Needs Xvfb, niri, kitty, Brave, wl-clipboard and PipeWire. Your own desktop, microphone and clipboard are not touched.
"""
import http.server
import os
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from pathlib import Path

HARK = Path(__file__).resolve().parent.parent / "build/hark"
CTRL, SHIFT, ALT, KEY_C, ESCAPE, ENTER = 97, 42, 56, 46, 1, 28
PAGE = """<!doctype html><meta charset=utf-8><textarea id=box></textarea><input id=secret type=password><script>
const log = x => fetch('/log?' + encodeURIComponent(x))
box.oninput = secret.oninput = e => log((e.isComposing ? 'preview ' : 'text ') + e.target.id + ' ' + e.target.value)
addEventListener('compositionend', e => log('text ' + e.target.id + ' ' + e.target.value))
box.onfocus = secret.onfocus = e => log('focus ' + e.target.id)
setInterval(async () => { const id = await (await fetch('/focus')).text(); document.activeElement.id != id && (id == 'none' ? document.activeElement.blur() : document.getElementById(id).focus()) }, 100)
</script>"""
TERMINAL = """import os, sys, time, tty
tty.setraw(0); log = open(sys.argv[1], "a", buffering=1)
while True:
    text = os.read(0, 9999).decode()
    log.write(f"{time.time()} {text!r}\\n")"""


class Page(http.server.BaseHTTPRequestHandler):
    focus, seen = "none", []

    def do_GET(self):
        body = PAGE if self.path == "/" else Page.focus
        if self.path.startswith("/log?"):
            Page.seen.append((time.time(), urllib.parse.unquote(self.path[5:])))
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(body.encode())

    def log_message(self, *_):
        pass


def wait(what, ready, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        if value := ready():
            return value
        time.sleep(0.01)
    raise SystemExit(f"FAIL: waited {seconds} s for {what}; the page saw {[s for _, s in Page.seen][-12:]}")


def main(clips, app, work):
    failed = []
    sink = f"hark_test_{app}"

    def check(name, ok, detail=""):
        print("ok  " if ok else "FAIL", name, detail, flush=True)
        if not ok:
            failed.append(name)

    env = {k: v for k, v in os.environ.items() if k not in ("WAYLAND_DISPLAY", "NIRI_SOCKET", "DBUS_SESSION_BUS_ADDRESS")}
    pulse = f"unix:{os.environ['XDG_RUNTIME_DIR']}/pulse/native"
    (work / "bin").mkdir()
    (work / "run").mkdir(mode=0o700)
    notices = work / "notices"
    notices.touch()
    fake = work / "bin/notify-send"
    fake.write_text(f'#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\necho "$2: $3" >> {notices}\necho 7\n')
    fake.chmod(0o755)
    env |= {"XDG_RUNTIME_DIR": str(work / "run"), "PULSE_SERVER": pulse, "HOME": str(work), "LIBGL_ALWAYS_SOFTWARE": "1"}
    env["PATH"] = f"{work / 'bin'}:{env['PATH']}"
    (work / "niri.kdl").write_text("hotkey-overlay { skip-at-startup; }\nbinds { Mod+T { spawn \"true\"; } }\n")
    (work / "terminal.py").write_text(TERMINAL)
    running = []

    def start(*command, log="log", **more):
        out = open(work / log, "a")
        running.append(subprocess.Popen([str(c) for c in command], env=env, stdout=out, stderr=out, **more))
        return running[-1]

    def speak(lang, *with_keys, late=False, slip=None):
        """Holds the keys, plays a clip, lets go; returns when that was. `slip`: a key pressed just before letting go."""
        for k in (*(() if late else with_keys), CTRL):
            key(k, 1)
        time.sleep(0.4)
        if late:
            [key(k, 1) for k in with_keys]
        subprocess.run(["paplay", f"--device={sink}", clips / f"{lang}.wav"], check=True)
        if slip:
            key(slip, 1), time.sleep(0.03), key(slip, 0), time.sleep(0.03)
        for k in (CTRL, *with_keys):
            key(k, 0)
        return time.time()

    def terminal():
        typed = work / "typed"
        typed.touch()
        lines = lambda: [(float(a), eval(b)) for a, b in (l.split(" ", 1) for l in typed.read_text().splitlines())]
        start("kitty", "--config", "NONE", "python3", work / "terminal.py", typed)
        time.sleep(3)
        for n, (lang, keys, late) in enumerate([("en", (), False), ("fr", (SHIFT,), False), ("ar", (ALT,), True)], 1):
            let_go = speak(lang, *keys, late=late)
            wait(f"{lang} text in kitty", lambda: len(lines()) >= n)
            at, text = lines()[-1]
            check(f"kitty, {lang}", len(text) > 20 and text.startswith(" ") == (n > 1), f"{1000 * (at - let_go):.0f} ms after letting go: {text!r}")
        key(CTRL, 1), time.sleep(0.5), key(KEY_C, 1), key(KEY_C, 0), key(CTRL, 0), time.sleep(0.6)
        check("a shortcut writes nothing", len(lines()) == 3)
        speak("en", slip=ESCAPE), time.sleep(0.8)
        check("Escape writes nothing", len(lines()) == 3)
        for name, clip, slip in [("Enter pressed too early", "en", ENTER), ("Shift pressed too late", "en", SHIFT), ("speech in another language", "fr", None)]:
            n = len(lines())
            speak(clip, slip=slip)
            wait(f"text after {name}", lambda: len(lines()) > n)
            text = lines()[-1][1]
            check(f"{name} loses nothing", len(text.split()) > 2 and (clip == "fr" or text.strip() == lines()[0][1]), repr(text))

    def browser():
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Page)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        start("brave", f"--user-data-dir={work / 'brave'}", "--no-first-run", "--ozone-platform=wayland", "--disable-gpu", "--password-store=basic", f"http://127.0.0.1:{server.server_port}/", log="brave.log")
        said = lambda kind: [(t, s.split(" ", 2)[-1]) for t, s in Page.seen if s.startswith(kind)]
        Page.focus = "box"
        wait("the page", lambda: said("focus box"), 20)
        time.sleep(1)
        begin = time.time()
        let_go = speak("en")
        at, first = wait("text in Brave", lambda: [x for x in said("text box") if x[0] > let_go])[-1]
        previews = said("preview box")
        words = [x for x in previews if x[1] not in ("", "…")]
        check("Brave shows a preview", len(words) > 3, f"{len(words)} steps, first words {words[0][0] - begin:.1f} s after pressing" if words else "")
        check("Brave", len(first) > 20 and "…" not in first, f"{1000 * (at - let_go):.0f} ms after letting go: {first!r}")
        let_go = speak("en")
        both = wait("more text in Brave", lambda: [x for x in said("text box") if x[0] > let_go])[-1][1]
        check("the next dictation follows after a space", both == f"{first} {first}", repr(both[len(first) - 5 : len(first) + 8]))

        Page.focus = "secret"
        wait("the password box", lambda: said("focus secret"))
        time.sleep(0.5)
        speak("en"), time.sleep(1)
        check("nothing goes in a password box", not said("text secret") and not said("preview secret") and "passwords" in notices.read_text())

        Page.focus = "none"
        time.sleep(1)
        speak("en")
        wait("the clipboard notice", lambda: "Copied" in notices.read_text())
        pasted = subprocess.run(["wl-paste", "--no-newline"], env=env, capture_output=True, text=True, timeout=5).stdout
        check("without a text box: the clipboard", pasted == first, repr(pasted))

    module = subprocess.run(["pactl", "load-module", "module-null-sink", f"sink_name={sink}"], capture_output=True, text=True, check=True).stdout.strip()
    try:
        start("niri", "-c", work / "niri.kdl")
        sockets = lambda: [p.name for p in (work / "run").glob("wayland-*") if p.name.removeprefix("wayland-").isdigit()]  # niri adds a restricted one
        env["WAYLAND_DISPLAY"] = wait("niri", sockets)[0]
        os.mkfifo(work / "keyboard")
        hark = start(HARK, "run", "--mic", f"{sink}.monitor", "--keyboard", work / "keyboard", log="hark")
        keyboard = open(work / "keyboard", "wb", buffering=0)
        key = lambda code, down: keyboard.write(struct.pack("=qqHHi", 0, 0, 1, code, down))
        wait("hark", lambda: "Ready" in (work / "hark").read_text())

        (terminal if app == "kitty" else browser)()
        check("hark still runs", hark.poll() is None)
        memory = dict(l.split(":", 1) for l in Path(f"/proc/{hark.pid}/status").read_text().splitlines())
        print("     memory:", memory["VmRSS"].strip(), "| peak", memory["VmHWM"].strip())
        print("     hark said:", (work / "hark").read_text().strip())
    finally:
        print("     notices:", notices.read_text().split("\n")[:-1])
        for p in reversed(running):
            p.kill()
        subprocess.run(["pactl", "unload-module", module], check=True)
    raise SystemExit(f"{len(failed)} failed" if failed else None)


if __name__ == "__main__":
    if "HARK_DISPLAY" not in os.environ:
        os.environ["HARK_DISPLAY"] = "1"
        first = "120" if sys.argv[2] == "kitty" else "140"  # two started together must not share a screen
        os.execvp("xvfb-run", ["xvfb-run", "-a", "-n", first, "-s", "-screen 0 1280x800x24", sys.executable, *sys.argv])
    with tempfile.TemporaryDirectory(prefix="hark-", ignore_cleanup_errors=True) as folder:
        main(Path(sys.argv[1]).resolve(), sys.argv[2], Path(folder))
