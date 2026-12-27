"""Build the photo sets. Each set has one job, and external sets never touch training.

Lessons from the first attempt, which scored well for the wrong reasons:

* The CC0 road-issues dataset stores every pothole photo in greyscale and every
  other class in colour, so a model can score highly by detecting "grey".
  Its potholes are now only an external stress test.
* Most of its "garbage" photos are street-view frames with no garbage in them.
  They are now an external test of ordinary streets.
* It is a Roboflow export: `<source>.rf.<hash>.jpg` files are augmented copies of
  one photo, so one copy is taken per source.
"""

import io
import json
import random
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

DATA = Path(__file__).resolve().parent / "data"
ISSUES = "Programmer-RD-AI/road-issues-detection-dataset"
STREET = "tuklu/potholes_garbage"
INDIA = "Arpitraj01/Pothole_classification"
MAX_FILE = 3_000_000


@dataclass(frozen=True)
class PhotoSet:
    name: str  # "main/<label>" or "external_<source>/<label>"
    repo: str
    folder: str
    pattern: str
    limit: int = 400


SETS = [
    PhotoSet("main/pothole", STREET, "images", r"/pothole_"),
    PhotoSet("main/none", STREET, "images", r"/normal_"),
    PhotoSet("main/garbage", "Shynuaa/Street-garbage", "yolo/test/images", r"."),
    PhotoSet("main/garbage", "Shynuaa/Street-garbage", "yolo/valid/images", r"."),
    PhotoSet("main/garbage", "Shynuaa/Street-garbage", "yolo/train/images", r"."),
    PhotoSet("main/road_sign", ISSUES, "data/Road Issues/Broken Road Sign Issues", r"."),
    PhotoSet("main/vandalism", ISSUES, "data/Public Cleanliness + Environmental Issues/Vandalism Issues", r"."),
    PhotoSet("external_india/pothole", INDIA, "datasets", r"/(medium|severe)/"),
    PhotoSet("external_india/none", INDIA, "datasets", r"/none/"),
    PhotoSet("external_bins/garbage", "Akhila-9849/Garbage_Bin_overflow_images", "", r"\.jpg$", 200),
    PhotoSet("external_grey/pothole", ISSUES, "data/Road Issues/Pothole Issues", r".", 200),
    PhotoSet(
        "external_streetview/none",
        ISSUES,
        "data/Public Cleanliness + Environmental Issues/Littering Garbage on Public Places Issues",
        r".",
        200,
    ),
]


def tree(repo: str, folder: str):
    path = f"/{urllib.parse.quote(folder)}" if folder else ""
    url = f"https://huggingface.co/api/datasets/{repo}/tree/main{path}?recursive=true&limit=1000"
    while url:
        with urllib.request.urlopen(url, timeout=60) as resp:
            for f in json.load(resp):
                if f["type"] == "file" and re.search(r"\.(jpe?g|png|webp)$", f["path"], re.I):
                    yield f["path"], f["size"]
            link = resp.headers.get("Link", "")
            url = link.split("<")[1].split(">")[0] if "next" in link else None


def choose(photo_set: PhotoSet) -> list[str]:
    sources: dict[str, list[str]] = defaultdict(list)
    for path, size in tree(photo_set.repo, photo_set.folder):
        if size <= MAX_FILE and re.search(photo_set.pattern, "/" + path):
            sources[path.split(".rf.")[0]].append(path)
    names = sorted(sources)
    random.Random(42).shuffle(names)
    return [min(sources[n]) for n in names[: photo_set.limit]]


def fetch(job: tuple[str, str, Path]) -> bool:
    repo, path, target = job
    if target.exists():
        return True
    url = f"https://huggingface.co/datasets/{repo}/resolve/main/{urllib.parse.quote(path)}"
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=40) as r:
                image = Image.open(io.BytesIO(r.read())).convert("RGB")
            image.thumbnail((800, 800))
            image.save(target, quality=90)
            return True
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(2**attempt)
    return False


def main() -> None:
    with ThreadPoolExecutor(8) as pool:
        chosen = list(pool.map(choose, SETS))
    jobs, counts = [], defaultdict(int)
    for photo_set, paths in zip(SETS, chosen, strict=True):
        folder = DATA / photo_set.name
        folder.mkdir(parents=True, exist_ok=True)
        for path in paths:
            if counts[photo_set.name] < photo_set.limit:
                jobs.append((photo_set.repo, path, folder / f"{counts[photo_set.name]:04d}.jpg"))
                counts[photo_set.name] += 1
    print(json.dumps(counts, indent=2), flush=True)
    with ThreadPoolExecutor(24) as pool:
        print(f"ready: {sum(pool.map(fetch, jobs))}/{len(jobs)}")


if __name__ == "__main__":
    main()
