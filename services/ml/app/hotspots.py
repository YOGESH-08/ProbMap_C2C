"""DBSCAN over latitude/longitude, using real metres rather than degrees."""

import numpy as np

EARTH_RADIUS_M = 6_371_000


def cluster(points: np.ndarray, radius_m: float, min_points: int) -> list[int]:
    """Label each (lat, lng) row with a cluster id, or -1 for noise.

    O(n^2) memory; the API caps input at 5,000 points, which costs about 25 MB.
    """
    n = len(points)
    lat, lng = np.radians(points[:, 0]), np.radians(points[:, 1])
    adjacent = np.zeros((n, n), dtype=bool)
    for i in range(n):
        a = (
            np.sin((lat - lat[i]) / 2) ** 2
            + np.cos(lat[i]) * np.cos(lat) * np.sin((lng - lng[i]) / 2) ** 2
        )
        adjacent[i] = 2 * EARTH_RADIUS_M * np.arcsin(np.sqrt(a)) <= radius_m
    core = adjacent.sum(axis=1) >= min_points
    labels = np.full(n, -1)
    current = 0
    for seed in np.flatnonzero(core):
        if labels[seed] != -1:
            continue
        labels[seed] = current
        stack = [seed]
        while stack:
            for j in np.flatnonzero(adjacent[stack.pop()] & (labels == -1)):
                labels[j] = current
                if core[j]:
                    stack.append(j)
        current += 1
    return labels.tolist()
