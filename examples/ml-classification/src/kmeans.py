import random
import csv


def load(path):
    with open(path, newline="") as handle:
        rows = list(csv.reader(handle))[1:]
    return [[float(v) for v in r[:-1]] for r in rows], [float(r[-1]) for r in rows]


def kmeans(points, k=2, steps=50, seed=42):
    centers = random.Random(seed).sample(points, k)
    for _ in range(steps):
        groups = [[] for _ in range(k)]
        for p in points:
            best = min(range(k), key=lambda c: sum((a - b) ** 2 for a, b in zip(p, centers[c])))
            groups[best].append(p)
        centers = [[sum(col) / len(g) for col in zip(*g)] if g else centers[i] for i, g in enumerate(groups)]
    return centers, [len(g) for g in groups]


points, _ = load("data/train.csv")
centers, sizes = kmeans(points)
for center, size in zip(centers, sizes):
    print(size, "points around", [round(v, 3) for v in center])
