"""Blur faces before a photo is published. YuNet finds them; the pixels are destroyed, not covered."""

import cv2
import numpy as np
from PIL import Image

from .clip import MODELS

DETECT_SIDE = 960


class FaceBlurrer:
    def __init__(self, threshold: float = 0.6) -> None:
        self._threshold = threshold

    def detect(self, image: Image.Image) -> list[tuple[int, int, int, int]]:
        scale = min(1.0, DETECT_SIDE / max(image.size))
        small = image.resize((max(1, int(image.width * scale)), max(1, int(image.height * scale))))
        # The detector keeps its input size as state, so each call gets its own.
        detector = cv2.FaceDetectorYN.create(
            str(MODELS / "faces.onnx"), "", small.size, self._threshold
        )
        _, found = detector.detect(cv2.cvtColor(np.asarray(small), cv2.COLOR_RGB2BGR))
        boxes = []
        for x, y, w, h in [] if found is None else found[:, :4] / scale:
            pad_x, pad_y = w * 0.2, h * 0.2
            left, top = max(0, int(x - pad_x)), max(0, int(y - pad_y))
            right = min(image.width, int(x + w + pad_x))
            bottom = min(image.height, int(y + h + pad_y))
            if right > left and bottom > top:
                boxes.append((left, top, right, bottom))
        return boxes

    def blur(self, image: Image.Image) -> tuple[Image.Image, int]:
        boxes = self.detect(image)
        out = image.copy()
        for left, top, right, bottom in boxes:
            region = image.crop((left, top, right, bottom))
            # Averaging to a 6x6 mosaic discards the detail; a light blur can be reversed.
            mosaic = region.resize((6, 6), Image.Resampling.BOX)
            out.paste(mosaic.resize(region.size, Image.Resampling.BICUBIC), (left, top))
        return out, len(boxes)
