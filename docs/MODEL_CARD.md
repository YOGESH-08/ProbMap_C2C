# Model card: photo category suggestion

**What it does.** Looks at a report photo and suggests one of four categories (pothole, garbage, road sign, vandalism), or stays silent. It fills in a form field the person can change. It never files, rejects, closes or prioritises anything.

**How it works.** Frozen CLIP ViT-B/32 image embeddings (ONNX, int8, CPU) feed one linear layer. The layer's weights are a logistic regression added to CLIP's own text embeddings of the category names. The same embedding drives duplicate detection and photo search.

It is silent when the top class is "ordinary street", when confidence is under the threshold, or when the photo is unlike anything it was trained on.

## Results on sources it never saw

Each row is a whole dataset left out of training. Every setting used on it was also chosen without it.

| Held-out source | Photos of problems | Answers | Correct when it answers | Ordinary streets left alone |
| --- | ---: | ---: | ---: | ---: |
| India potholes | 194 | 73% | 100% | 94% of 49 |
| Web potholes and roads | 326 | 92% | 99.7% | 72% of 347 |
| Greyscale potholes | 200 | 42% | 100% | |
| Overflowing bins | 200 | 36% | 100% | |
| Street litter | 291 | 23% | 100% | |
| Street view frames | 0 | | | 84% of 200 |

It is precise and often silent, which is the right trade for pre-filling a form. The full output is in [`metrics.json`](../services/ml/artifacts/metrics.json).

## How it got here

1. **First model: 0.89 macro-F1, and useless.** Looking at the photos showed why. The dataset stored every pothole in greyscale and every other class in colour, so "grey" was enough to answer "pothole". Most "garbage" photos had no garbage in them. It also held many augmented copies of the same photo, which a random split would have leaked into the test set.
2. **Second model: 0.97 macro-F1 on a random split of clean data.** On other datasets it was right 61 to 82% of the time when it answered, and it flagged most ordinary streets. It had learned what each dataset looks like.
3. **Leave-one-source-out testing** then showed that *untrained* zero-shot CLIP beat the trained layer on unseen problem photos (84% against 36% on street litter).
4. **Final model: the two added together.** The random-split score fell to 0.89, and precision on unseen sources rose to nearly 100%.

## Limits

- Road sign and vandalism photos came from one source each, so how well they transfer is **not measured**.
- Road damage, street light, water leak and drainage have no usable training photos. People choose those by hand.
- The duplicate check was tuned on simulated second views (crop, tilt, lighting), not real repeat reports: recall 82%, and 1.2% of different photos of the same category match. A duplicate must also be within 60 m, and a person always confirms it.
- Face blurring uses YuNet and **was not benchmarked here**. Small, turned or covered faces can be missed. Number plates are not blurred.

## Data

| Source (Hugging Face) | Used for | Licence |
| --- | --- | --- |
| Programmer-RD-AI/road-issues-detection-dataset | signs, vandalism, greyscale potholes, street view | CC0-1.0 as declared |
| tuklu/potholes_garbage | potholes, ordinary roads | MIT as declared |
| Shynuaa/Street-garbage | street litter | MIT |
| Arpitraj01/Pothole_classification | potholes in India | MIT |
| Akhila-9849/Garbage_Bin_overflow_images | overflowing bins | CC-BY-4.0 |

Photos are downloaded by script and never committed, apart from a few demo photos.
