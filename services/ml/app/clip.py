"""CLIP ViT-B/32 on ONNX Runtime: images and text in one embedding space, on CPU."""

import io
import os
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from tokenizers import Tokenizer

MODELS = Path(__file__).resolve().parent.parent / "models"
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
SIZE = 224
MAX_TOKENS = 77


def _session(name: str) -> ort.InferenceSession:
    options = ort.SessionOptions()
    options.intra_op_num_threads = int(os.environ.get("ORT_THREADS", "2"))
    return ort.InferenceSession(
        str(MODELS / name), options, providers=["CPUExecutionProvider"]
    )


def open_image(data: bytes) -> Image.Image:
    return ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")


def preprocess(image: Image.Image) -> np.ndarray:
    scale = SIZE / min(image.size)
    image = image.resize(
        (max(SIZE, round(image.width * scale)), max(SIZE, round(image.height * scale))),
        Image.Resampling.BICUBIC,
    )
    left, top = (image.width - SIZE) // 2, (image.height - SIZE) // 2
    image = image.crop((left, top, left + SIZE, top + SIZE))
    pixels = np.asarray(image, dtype=np.float32) / 255
    return ((pixels - MEAN) / STD).transpose(2, 0, 1)


def _unit(v: np.ndarray) -> np.ndarray:
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


class Clip:
    def __init__(self) -> None:
        self._vision = _session("vision.onnx")
        self._text = _session("text.onnx")
        self._tokenizer = Tokenizer.from_file(str(MODELS / "tokenizer.json"))
        self._tokenizer.enable_truncation(MAX_TOKENS)

    def embed_image(self, image: Image.Image) -> np.ndarray:
        # One image per run: dynamic quantisation picks its scale per batch, so
        # batching would make an embedding depend on its neighbours.
        batch = preprocess(image)[None]
        return _unit(self._vision.run(["image_embeds"], {"pixel_values": batch})[0])[0]

    def embed_text(self, text: str) -> np.ndarray:
        ids = np.array([self._tokenizer.encode(text).ids], dtype=np.int64)
        names = {i.name for i in self._text.get_inputs()}
        feed = {"input_ids": ids}
        if "attention_mask" in names:
            feed["attention_mask"] = np.ones_like(ids)
        return _unit(self._text.run(["text_embeds"], feed)[0])[0]
