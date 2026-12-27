"""FixMyJilla model service. Internal only: the API is its single client."""

import io
from contextlib import asynccontextmanager
from typing import Annotated

import numpy as np
from fastapi import FastAPI, HTTPException, Request, Response, UploadFile
from PIL import Image, UnidentifiedImageError
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from pydantic import BaseModel, Field

from .classifier import Classifier
from .clip import Clip, open_image
from .faces import FaceBlurrer
from .hotspots import cluster

MAX_BYTES = 10 * 1024 * 1024
LATENCY = Histogram("ml_inference_seconds", "Inference time", ["task"])
PREDICTIONS = Counter("ml_predictions_total", "Top class, or 'abstained'", ["category"])
FACES = Counter("ml_faces_blurred_total", "Faces blurred before publishing")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.clip = Clip()
    app.state.classifier = Classifier()
    app.state.faces = FaceBlurrer()
    yield


app = FastAPI(title="FixMyJilla ML", version="2.0.0", lifespan=lifespan)


class Score(BaseModel):
    category: str
    confidence: float


class Analysis(BaseModel):
    embedding: list[float]
    scores: list[Score]
    accepted: bool
    model_version: str


class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=300)


class Point(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class HotspotsIn(BaseModel):
    points: list[Point] = Field(max_length=5000)
    radius_m: float = Field(gt=0, le=5000)
    min_points: int = Field(ge=2, le=100)


def read_image(file: UploadFile) -> Image.Image:
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "image too large")
    try:
        return open_image(data)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as err:
        raise HTTPException(422, "not a readable image") from err


# Plain `def` handlers run in FastAPI's thread pool, so inference never blocks the event loop.
@app.post("/v1/images/analyze")
def analyze(file: Annotated[UploadFile, ...], request: Request) -> Analysis:
    image = read_image(file)
    with LATENCY.labels("analyze").time():
        embedding = request.app.state.clip.embed_image(image)
        prediction = request.app.state.classifier.predict(embedding)
    PREDICTIONS.labels(prediction.scores[0][0] if prediction.accepted else "abstained").inc()
    return Analysis(
        embedding=embedding.tolist(),
        scores=[Score(category=c, confidence=p) for c, p in prediction.scores],
        accepted=prediction.accepted,
        model_version=request.app.state.classifier.version,
    )


@app.post("/v1/images/blur-faces")
def blur_faces(file: Annotated[UploadFile, ...], request: Request) -> Response:
    image = read_image(file)
    with LATENCY.labels("faces").time():
        blurred, count = request.app.state.faces.blur(image)
    FACES.inc(count)
    out = io.BytesIO()
    blurred.save(out, "WEBP", quality=82)
    return Response(out.getvalue(), media_type="image/webp", headers={"x-faces": str(count)})


@app.post("/v1/text/embed")
def embed_text(body: TextIn, request: Request) -> dict[str, list[float]]:
    with LATENCY.labels("text").time():
        return {"embedding": request.app.state.clip.embed_text(body.text).tolist()}


@app.post("/v1/hotspots")
def hotspots(body: HotspotsIn) -> dict[str, list[int]]:
    if not body.points:
        return {"labels": []}
    points = np.array([(p.lat, p.lng) for p in body.points])
    return {"labels": cluster(points, body.radius_m, body.min_points)}


@app.get("/healthz")
def healthz(request: Request) -> dict[str, str]:
    return {"status": "ok", "model": request.app.state.classifier.version}


@app.get("/metrics")
def metrics() -> Response:
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
