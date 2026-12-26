"""Train and evaluate the category head, the abstention rule and the duplicate threshold.

    python -m training.train

A random split of these photos says 97% and is misleading: photos in one dataset
share a camera, a country and a style, so the model is examined on photos that
look like its homework. The honest question is how it does on a source it has
never seen. So every choice is made, and the headline is measured, by leaving
whole sources out. The shipped model is then trained on all of them.

That test also showed untrained zero-shot CLIP transferring better than a trained
head alone, which had learned dataset style. The final head is therefore the sum of
both: trained weights plus the text embeddings as a prior. A sum of two linear
layers is one linear layer, so serving costs nothing extra.
"""

import hashlib
import json
import random
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageEnhance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import confusion_matrix, f1_score

from app.clip import Clip, open_image

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
ARTIFACTS = ROOT.parent / "artifacts"
SEED = 42
NONE = "none"
NEAR_DUPLICATE = 0.95
TARGET_PRECISION = 0.9
HELD_OUT = ["bins", "grey", "india", "litter", "street", "streetview"]
PROMPTS = {
    "garbage": "a photo of garbage dumped on a street",
    "none": "a photo of a clean, ordinary street",
    "pothole": "a photo of a pothole in a road",
    "road_sign": "a photo of a damaged road sign",
    "vandalism": "a photo of graffiti and vandalism on a wall",
}


def source_of(path: Path) -> str:
    folder, label = path.parent.parent.name, path.parent.name
    if folder != "main":
        return folder.removeprefix("external_")
    return {"pothole": "street", NONE: "street", "garbage": "litter"}.get(label, "issues")


def second_view(image: Image.Image, rng: random.Random) -> Image.Image:
    """Imitate another person photographing the same thing: reframed, tilted, other light."""
    w, h = image.size
    keep = rng.uniform(0.7, 0.92)
    left, top = rng.uniform(0, 1 - keep) * w, rng.uniform(0, 1 - keep) * h
    view = image.rotate(rng.uniform(-8, 8), Image.Resampling.BILINEAR)
    view = view.crop((int(left), int(top), int(left + keep * w), int(top + keep * h)))
    view = ImageEnhance.Brightness(view).enhance(rng.uniform(0.65, 1.35))
    return ImageEnhance.Color(view).enhance(rng.uniform(0.7, 1.3))


def embed_all(clip: Clip):
    cache = DATA / "embeddings.npz"
    if cache.exists():
        z = np.load(cache)
        return z["x"], z["views"], z["y"], z["source"]
    files = sorted(DATA.glob("*/*/*.jpg"))

    def work(path: Path):
        try:
            image = open_image(path.read_bytes())
        except OSError:
            return None
        rng = random.Random(path.relative_to(DATA).as_posix())
        return clip.embed_image(image), clip.embed_image(second_view(image, rng))

    with ThreadPoolExecutor(4) as pool:
        done = [(p, r) for p, r in zip(files, pool.map(work, files), strict=True) if r]
    x = np.stack([r[0] for _, r in done])
    views = np.stack([r[1] for _, r in done])
    y = np.array([p.parent.name for p, _ in done])
    source = np.array([source_of(p) for p, _ in done])
    np.savez(cache, x=x, views=views, y=y, source=source)
    return x, views, y, source


def group_near_duplicates(x: np.ndarray) -> np.ndarray:
    """Union photos that look the same even though their file names differ."""
    parent = np.arange(len(x))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, j in np.argwhere(np.triu(x @ x.T >= NEAR_DUPLICATE, 1)):
        parent[find(i)] = find(j)
    return np.array([find(i) for i in range(len(x))])


def split(y: np.ndarray, groups: np.ndarray) -> np.ndarray:
    """60/20/20 by group within each class, so no group spans two splits."""
    rng = np.random.default_rng(SEED)
    part = np.empty(len(y), dtype="U5")
    assigned: dict[int, str] = {}
    for label in sorted(set(y)):
        members = groups[y == label]
        ids = rng.permutation(np.unique(members))
        sizes = np.cumsum([(members == g).sum() for g in ids]) / len(members)
        for g, s in zip(ids, sizes, strict=True):
            assigned.setdefault(int(g), "train" if s <= 0.6 else "val" if s <= 0.8 else "test")
    for i, g in enumerate(groups):
        part[i] = assigned[int(g)]
    return part


def softmax(z):
    e = np.exp(z - z.max(axis=1, keepdims=True))
    return e / e.sum(axis=1, keepdims=True)


def bootstrap_ci(y, pred, n=1000):
    rng = np.random.default_rng(SEED)
    scores = []
    for _ in range(n):
        idx = rng.integers(0, len(y), len(y))
        scores.append(f1_score(y[idx], pred[idx], average="macro"))
    return [round(float(q), 3) for q in np.percentile(scores, [2.5, 97.5])]


def fit(x, y, c):
    return LogisticRegression(alpha=1 / c, class_weight="balanced", max_iter=5000).fit(x, y)


def make_centroids(x, y, real):
    m = np.stack([x[y == k].mean(0) for k in real])
    return m / np.linalg.norm(m, axis=1, keepdims=True)


def pick_threshold(conf, right, top):
    """Lowest confidence at which spoken suggestions are right often enough."""
    for t in np.arange(0.4, 0.991, 0.01):
        speaks = (top != NONE) & (conf >= t)
        if speaks.sum() >= 30 and right[speaks].mean() >= TARGET_PRECISION:
            return float(t)
    return 0.99


def leave_source_out(x, y, source, classes, c):
    """Logits for each held-out source from a model that never saw that source."""
    out = np.full((len(x), len(classes)), np.nan)
    familiarity = np.full(len(x), np.nan)
    real = [k for k in classes if k != NONE]
    for held in HELD_OUT:
        test, train = source == held, source != held
        model = fit(x[train], y[train], c)
        out[test] = x[test] @ model.coef_.T + model.intercept_
        familiarity[test] = (x[test] @ make_centroids(x[train], y[train], real).T).max(1)
    return out, familiarity


def main() -> None:
    clip = Clip()
    x, views, y, source = embed_all(clip)
    classes = sorted(set(y))
    real = [k for k in classes if k != NONE]
    labels = np.array(classes)
    target = np.array([classes.index(k) for k in y])
    held = np.isin(source, HELD_OUT)
    text = np.stack([clip.embed_text(PROMPTS[c]) for c in classes])

    def loss(z, t, mask):
        return float(-np.log(softmax(z[mask] / t)[np.arange(mask.sum()), target[mask]] + 1e-12).mean())

    # Regularisation, weight of the zero-shot prior, temperature: whatever transfers best to unseen sources.
    prior = x @ text.T
    with ThreadPoolExecutor(4) as pool:
        options = (0.3, 1, 3, 10)
        fits = pool.map(lambda c: leave_source_out(x, y, source, classes, c), options)
        trials = dict(zip(options, fits, strict=True))

    def choose(sources):
        return min(
            ((c, a, t) for c in trials for a in (0, 10, 20, 40, 60, 80, 100) for t in (0.5, 0.7, 0.85, 1, 1.25, 1.5, 2)),
            key=lambda o: np.mean([loss(trials[o[0]][0] + o[1] * prior, o[2], source == s) for s in sources]),
        )

    def predict(option, mask):
        c, a, t = option
        p = softmax((trials[c][0][mask] + a * prior[mask]) / t)
        return labels[p.argmax(1)], p.max(1)

    unseen = {}
    for s in HELD_OUT:
        mask, others = source == s, held & (source != s)
        # Every setting used on a source is chosen without looking at that source.
        option = choose([o for o in HELD_OUT if o != s])
        familiarity = trials[option[0]][1]
        top, conf = np.full(len(x), "", dtype=labels.dtype), np.zeros(len(x))
        top[held], conf[held] = predict(option, held)
        right = top == y
        trained_only = labels[np.nan_to_num(trials[option[0]][0]).argmax(1)] == y
        t = pick_threshold(conf[others], right[others], top[others])
        f_min = float(np.quantile(familiarity[others & (y != NONE)], 0.02))
        speaks = (top != NONE) & (conf >= t) & (familiarity >= f_min)
        problem, street = mask & (y != NONE), mask & (y == NONE)
        row = {"photos": int(mask.sum())}
        if problem.any():
            row["problems"] = {
                "n": int(problem.sum()),
                "blended_accuracy": round(float(right[problem].mean()), 3),
                "trained_only_accuracy": round(float(trained_only[problem].mean()), 3),
                "zero_shot_accuracy": round(float((labels[(x[problem] @ text.T).argmax(1)] == y[problem]).mean()), 3),
                "answered": round(float(speaks[problem].mean()), 3),
                "correct_when_answered": round(float(right[problem & speaks].mean()), 3) if speaks[problem].any() else None,
            }
        if street.any():
            row["ordinary_streets"] = {"n": int(street.sum()), "left_alone": round(float((~speaks[street]).mean()), 3)}
        unseen[s] = row

    c, prior_weight, temperature = choose(HELD_OUT)
    familiarity = trials[c][1][held]
    top, conf = predict((c, prior_weight, temperature), held)
    min_confidence = pick_threshold(conf, top == y[held], top)
    min_familiarity = float(np.quantile(familiarity[y[held] != NONE], 0.02))

    # For contrast: the flattering number a random split gives.
    groups = group_near_duplicates(x)
    part = split(y, groups)
    tr, te = part == "train", part == "test"
    assert not set(groups[tr]) & set(groups[te]), "leak between train and test"
    contrast = fit(x[tr], y[tr], c)
    random_split = labels[(x[te] @ contrast.coef_.T + contrast.intercept_ + prior_weight * prior[te]).argmax(1)]

    # Duplicates: a simulated second view should match; other photos of that class should not.
    def duplicate_scores(mask):
        mask = mask & (y != NONE)
        sims = x[mask] @ views[mask].T
        different = (y[mask][:, None] == y[mask][None]) & (groups[mask][:, None] != groups[mask][None])
        return (x[mask] * views[mask]).sum(1), sims[different]

    duplicate_threshold = round(float(np.quantile(duplicate_scores(part == "val")[1], 0.99)), 2)
    same, different = duplicate_scores(te)

    model = fit(x, y, c)
    weights = (model.coef_ + prior_weight * text).round(5).tolist()
    version = "head-" + hashlib.sha256(json.dumps(weights).encode()).hexdigest()[:10]
    metrics = {
        "version": version,
        "training_photos": {
            f"{s}/{k}": int(((source == s) & (y == k)).sum()) for s, k in sorted(set(zip(source, y, strict=True)))
        },
        "chosen": {
            "how": "leave-one-source-out",
            "C": c,
            "zero_shot_prior_weight": prior_weight,
            "temperature": round(temperature, 2),
            "target_precision": TARGET_PRECISION,
            "min_confidence": round(min_confidence, 2),
            "min_familiarity": round(min_familiarity, 3),
            "duplicate_similarity": duplicate_threshold,
        },
        "unseen_sources": unseen,
        "random_split_for_contrast": {
            "n": int(te.sum()),
            "macro_f1": round(f1_score(y[te], random_split, average="macro"), 3),
            "macro_f1_95ci": bootstrap_ci(y[te], random_split),
            "zero_shot_macro_f1": round(f1_score(y[te], labels[(x[te] @ text.T).argmax(1)], average="macro"), 3),
            "confusion": {"labels": classes, "rows_true": confusion_matrix(y[te], random_split, labels=classes).tolist()},
        },
        "not_measured": "road_sign and vandalism come from one source each, so their transfer is unknown.",
        "duplicates": {
            "note": "Positives are simulated second views, not real repeat reports.",
            "recall": round(float((same >= duplicate_threshold).mean()), 3),
            "false_match_rate_same_class": round(float((different >= duplicate_threshold).mean()), 4),
        },
    }
    ARTIFACTS.mkdir(exist_ok=True)
    head = {
        "version": version,
        "classes": classes,
        "weights": weights,
        "bias": model.intercept_.round(5).tolist(),
        "temperature": temperature,
        "centroids": make_centroids(x, y, real).round(5).tolist(),
        "min_confidence": min_confidence,
        "min_familiarity": min_familiarity,
    }
    (ARTIFACTS / "head.json").write_text(json.dumps(head) + "\n")
    (ARTIFACTS / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n")
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
