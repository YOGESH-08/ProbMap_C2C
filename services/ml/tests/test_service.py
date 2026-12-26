import io

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.classifier import Classifier
from app.faces import FaceBlurrer
from app.hotspots import cluster
from app.main import app


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


def png(image: Image.Image) -> bytes:
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


def test_analyze_returns_unit_embedding_and_public_categories(client):
    r = client.post("/v1/images/analyze", files={"file": png(Image.new("RGB", (400, 300), "gray"))})
    body = r.json()
    assert r.status_code == 200
    assert np.linalg.norm(body["embedding"]) == pytest.approx(1, abs=1e-3)
    assert "none" not in [s["category"] for s in body["scores"]]
    assert 0 <= sum(s["confidence"] for s in body["scores"]) <= 1.001


def test_abstains_on_a_blank_image(client):
    r = client.post("/v1/images/analyze", files={"file": png(Image.new("RGB", (300, 300), "white"))})
    assert r.json()["accepted"] is False


def test_rejects_bytes_that_are_not_an_image(client):
    assert client.post("/v1/images/analyze", files={"file": b"<?php"}).status_code == 422


def test_text_and_image_share_a_space(client):
    def embed(text):
        return np.array(client.post("/v1/text/embed", json={"text": text}).json()["embedding"])

    red = client.post("/v1/images/analyze", files={"file": png(Image.new("RGB", (300, 300), "red"))})
    image = np.array(red.json()["embedding"])
    assert image @ embed("a plain red square") > image @ embed("a dog on a beach")


def test_face_region_is_destroyed_and_the_rest_untouched(monkeypatch):
    rng = np.random.default_rng(0)
    image = Image.fromarray(rng.integers(0, 255, (200, 200, 3), dtype=np.uint8))
    blurrer = FaceBlurrer()
    monkeypatch.setattr(blurrer, "detect", lambda _: [(50, 50, 110, 110)])
    before, (after, count) = np.asarray(image).astype(int), blurrer.blur(image)
    after = np.asarray(after).astype(int)
    assert count == 1
    assert after[50:110, 50:110].std() < before[50:110, 50:110].std() / 3
    assert (after[:50] == before[:50]).all()


def test_classifier_abstains_far_from_training_data():
    clf = Classifier()
    v = np.random.default_rng(1).normal(size=512)
    assert not clf.predict((v / np.linalg.norm(v)).astype(np.float32)).accepted


def test_hotspots_separate_clusters_from_noise():
    a = np.array([[13.08, 80.27]]) + np.linspace(0, 0.001, 5)[:, None]
    b = np.array([[13.00, 80.20]]) + np.linspace(0, 0.001, 5)[:, None]
    labels = cluster(np.vstack([a, b, [[12.9, 80.1]]]), radius_m=300, min_points=4)
    assert labels == [0] * 5 + [1] * 5 + [-1]


def test_hotspot_input_is_bounded(client):
    body = {"points": [{"lat": 0, "lng": 0}] * 5001, "radius_m": 100, "min_points": 3}
    assert client.post("/v1/hotspots", json=body).status_code == 422
