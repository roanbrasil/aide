import math
import csv


def load(path):
    with open(path, newline="") as handle:
        rows = list(csv.reader(handle))[1:]
    return [[float(v) for v in r[:-1]] for r in rows], [float(r[-1]) for r in rows]


def probability(weights, row):
    z = weights[0] + sum(w * v for w, v in zip(weights[1:], row))
    return 1 / (1 + math.exp(-max(-30, min(30, z))))


def fit(xs, ys, epochs=300, rate=0.1):
    weights = [0.0] * (len(xs[0]) + 1)
    for _ in range(epochs):
        for row, label in zip(xs, ys):
            error = probability(weights, row) - label
            weights[0] -= rate * error
            for i, value in enumerate(row):
                weights[i + 1] -= rate * error * value
    return weights


train_x, train_y = load("data/train.csv")
test_x, test_y = load("data/test.csv")
weights = fit(train_x, train_y)
hits = sum((probability(weights, row) >= 0.5) == bool(label) for row, label in zip(test_x, test_y))
print("weights:", [round(w, 3) for w in weights])
print(f"accuracy: {hits / len(test_y):.3f}")
