"""A linear head over frozen CLIP embeddings that knows when to say nothing."""

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

HEAD = Path(__file__).resolve().parent.parent / "artifacts" / "head.json"


NONE = "none"  # Trained on undamaged streets. Never shown; it only silences a suggestion.


@dataclass(frozen=True)
class Prediction:
    scores: list[tuple[str, float]]
    accepted: bool


class Classifier:
    """Weights are plain JSON, so loading a model can never execute code as a pickle can."""

    def __init__(self, path: Path = HEAD) -> None:
        head = json.loads(path.read_text())
        self.version: str = head["version"]
        self.classes: list[str] = head["classes"]
        self._weights = np.array(head["weights"], dtype=np.float32)
        self._bias = np.array(head["bias"], dtype=np.float32)
        self._temperature: float = head["temperature"]
        self._centroids = np.array(head["centroids"], dtype=np.float32)
        self._min_confidence: float = head["min_confidence"]
        self._min_familiarity: float = head["min_familiarity"]

    def predict(self, embedding: np.ndarray) -> Prediction:
        logits = (self._weights @ embedding + self._bias) / self._temperature
        probs = np.exp(logits - logits.max())
        probs /= probs.sum()
        order = np.argsort(-probs)
        familiarity = float((self._centroids @ embedding).max())
        return Prediction(
            scores=[(self.classes[i], float(probs[i])) for i in order if self.classes[i] != NONE],
            accepted=bool(
                self.classes[order[0]] != NONE
                and probs[order[0]] >= self._min_confidence
                and familiarity >= self._min_familiarity
            ),
        )
