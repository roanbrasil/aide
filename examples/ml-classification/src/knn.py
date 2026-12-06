import csv


def load(path):
    with open(path, newline="") as handle:
        rows = list(csv.reader(handle))[1:]
    return [[float(v) for v in r[:-1]] for r in rows], [float(r[-1]) for r in rows]


def predict(train_x, train_y, row, k=5):
    nearest = sorted(zip(train_x, train_y), key=lambda p: sum((a - b) ** 2 for a, b in zip(p[0], row)))[:k]
    votes = [label for _, label in nearest]
    return max(set(votes), key=votes.count)


train_x, train_y = load("data/train.csv")
test_x, test_y = load("data/test.csv")
hits = sum(predict(train_x, train_y, row) == label for row, label in zip(test_x, test_y))
print(f"accuracy: {hits / len(test_y):.3f}")
