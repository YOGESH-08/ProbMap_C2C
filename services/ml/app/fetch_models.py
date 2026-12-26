"""Download the pinned CLIP and YuNet (face detection) weights and verify them.

Weights are not committed (150 MB); the Docker build and local setup both call
this script, so every environment runs byte-identical models.
"""

import hashlib
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"
LOCK = MODELS_DIR / "models.lock.json"
CLIP = "Xenova/clip-vit-base-patch32"
YUNET = "opencv/face_detection_yunet"
FILES = {
    "vision.onnx": (CLIP, "onnx/vision_model_quantized.onnx"),
    "text.onnx": (CLIP, "onnx/text_model_quantized.onnx"),
    "tokenizer.json": (CLIP, "tokenizer.json"),
    "faces.onnx": (YUNET, "face_detection_yunet_2023mar.onnx"),
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def fetch(name: str, revisions: dict[str, str], expected: str | None) -> tuple[str, str]:
    target = MODELS_DIR / name
    if not (target.exists() and expected and sha256(target) == expected):
        repo, path = FILES[name]
        url = f"https://huggingface.co/{repo}/resolve/{revisions[repo]}/{path}"
        tmp = target.with_suffix(target.suffix + ".part")
        with urllib.request.urlopen(url, timeout=60) as src, tmp.open("wb") as dst:
            while chunk := src.read(1 << 20):
                dst.write(chunk)
        tmp.replace(target)
    actual = sha256(target)
    if expected and actual != expected:
        target.unlink()
        raise RuntimeError(f"checksum mismatch for {name}: {actual}")
    return name, actual


def main() -> None:
    MODELS_DIR.mkdir(exist_ok=True)
    if LOCK.exists() and "--write-lock" not in sys.argv:
        lock = json.loads(LOCK.read_text())
    else:
        lock = {"revisions": {}, "sha256": {}}
        for repo in (CLIP, YUNET):
            with urllib.request.urlopen(f"https://huggingface.co/api/models/{repo}", timeout=30) as r:
                lock["revisions"][repo] = json.load(r)["sha"]
    with ThreadPoolExecutor() as pool:
        jobs = [pool.submit(fetch, n, lock["revisions"], lock["sha256"].get(n)) for n in FILES]
        lock["sha256"] = dict(job.result() for job in jobs)
    LOCK.write_text(json.dumps(lock, indent=2) + "\n")
    print("models ready")


if __name__ == "__main__":
    main()
