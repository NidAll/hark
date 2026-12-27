#!/usr/bin/env python3
"""Fetches what Hark needs into runtime/: the TinyASR source at one commit, and its models, checked against checksums."""
import hashlib
import subprocess
import urllib.request
import zlib
from pathlib import Path

COMMIT = "39021c5372df"
REVISION = "7a22af6ecb5b28aab96afb92be6b528b079a4d7d"
MODELS = {  # SHA-256 of the compressed download
    "en-ru-uk.tzf": "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
    "fr-de.tzf": "bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226",
    "ar.tzf": "ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3",
    "silero_vad.onnx": "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
}
RUNTIME = Path(__file__).resolve().parent / "runtime"


def git(*args):
    subprocess.run(["git", *map(str, args)], check=True)


def source():
    repo = RUNTIME / "tinyasr"
    if not (repo / ".git").exists():  # the repository holds about 2 GB of models: take the code only
        git("clone", "--quiet", "--filter=blob:none", "--no-checkout", "https://github.com/dkaraush/tinyasr.git", repo)
        git("-C", repo, "sparse-checkout", "set", "--no-cone", "/src/", "/include/", "/Cargo.toml", "/LICENSE", "/README.md")
    git("-C", repo, "checkout", "--quiet", "--detach", COMMIT)


def model(name, checksum):
    target = RUNTIME / "models" / name
    if target.exists():
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    url = f"https://huggingface.co/TelegramMessenger/TinyASR/resolve/{REVISION}/models/{name}.gz"
    print("Downloading", name, flush=True)
    digest, gunzip = hashlib.sha256(), zlib.decompressobj(wbits=31)
    partial = target.with_suffix(".partial")  # only a checked file gets the real name
    with urllib.request.urlopen(url, timeout=60) as response, open(partial, "wb") as out:
        while chunk := response.read(1 << 20):
            digest.update(chunk)
            out.write(gunzip.decompress(chunk))
        out.write(gunzip.flush())
    if digest.hexdigest() != checksum or not gunzip.eof:
        raise SystemExit(f"{name}: the download does not match its checksum. Run setup.py again.")
    partial.replace(target)


if __name__ == "__main__":
    RUNTIME.mkdir(exist_ok=True)
    source()
    for item in MODELS.items():
        model(*item)
    print("Ready.")
