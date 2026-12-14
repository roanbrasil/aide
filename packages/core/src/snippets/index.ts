// Ready-made algorithm implementations, so common starting points cost no model tokens.
// Convention: data/train.csv and data/test.csv have a header, numeric features and the target in the last column.
import fs from "node:fs";
import path from "node:path";
import { resolveInProject } from "../harness/files.js";

export interface Snippet {
  id: string;
  category: string;
  name: string;
  file: string;
  requires: string[];
  code: string;
}

const LOAD = `import csv


def load(path):
    with open(path, newline="") as handle:
        rows = list(csv.reader(handle))[1:]
    return [[float(v) for v in r[:-1]] for r in rows], [float(r[-1]) for r in rows]
`;

const sklearn = (imports: string, model: string, report: string) => `${imports}
import pandas as pd

train, test = pd.read_csv("data/train.csv"), pd.read_csv("data/test.csv")
x_train, y_train = train.iloc[:, :-1], train.iloc[:, -1]
x_test, y_test = test.iloc[:, :-1], test.iloc[:, -1]

model = ${model}
model.fit(x_train, y_train)
predicted = model.predict(x_test)
${report}
`;
const CLASS_REPORT = `print(classification_report(y_test, predicted))
print(confusion_matrix(y_test, predicted))`;
const REG_REPORT = `print("MAE", mean_absolute_error(y_test, predicted))
print("R2", r2_score(y_test, predicted))`;

export const SNIPPETS: Snippet[] = [
  {
    id: "knn",
    category: "Classification",
    name: "k-nearest neighbours (no dependencies)",
    file: "knn.py",
    requires: [],
    code: `${LOAD}

def predict(train_x, train_y, row, k=5):
    nearest = sorted(zip(train_x, train_y), key=lambda p: sum((a - b) ** 2 for a, b in zip(p[0], row)))[:k]
    votes = [label for _, label in nearest]
    return max(set(votes), key=votes.count)


train_x, train_y = load("data/train.csv")
test_x, test_y = load("data/test.csv")
hits = sum(predict(train_x, train_y, row) == label for row, label in zip(test_x, test_y))
print(f"accuracy: {hits / len(test_y):.3f}")
`,
  },
  {
    id: "logistic",
    category: "Classification",
    name: "Logistic regression (no dependencies)",
    file: "logistic_regression.py",
    requires: [],
    code: `import math
${LOAD}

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
`,
  },
  {
    id: "random-forest",
    category: "Classification",
    name: "Random forest (scikit-learn)",
    file: "random_forest.py",
    requires: ["scikit-learn", "pandas"],
    code: sklearn(
      "from sklearn.ensemble import RandomForestClassifier\nfrom sklearn.metrics import classification_report, confusion_matrix",
      "RandomForestClassifier(n_estimators=200, random_state=42)",
      CLASS_REPORT
    ),
  },
  {
    id: "svm",
    category: "Classification",
    name: "Support vector machine (scikit-learn)",
    file: "svm.py",
    requires: ["scikit-learn", "pandas"],
    code: sklearn(
      "from sklearn.pipeline import make_pipeline\nfrom sklearn.preprocessing import StandardScaler\nfrom sklearn.svm import SVC\nfrom sklearn.metrics import classification_report, confusion_matrix",
      'make_pipeline(StandardScaler(), SVC(kernel="rbf", C=1.0))',
      CLASS_REPORT
    ),
  },
  {
    id: "linear-regression",
    category: "Regression",
    name: "Linear regression (scikit-learn)",
    file: "linear_regression.py",
    requires: ["scikit-learn", "pandas"],
    code: sklearn(
      "from sklearn.linear_model import LinearRegression\nfrom sklearn.metrics import mean_absolute_error, r2_score",
      "LinearRegression()",
      REG_REPORT
    ),
  },
  {
    id: "gradient-boosting",
    category: "Regression",
    name: "Gradient boosting (scikit-learn)",
    file: "gradient_boosting.py",
    requires: ["scikit-learn", "pandas"],
    code: sklearn(
      "from sklearn.ensemble import HistGradientBoostingRegressor\nfrom sklearn.metrics import mean_absolute_error, r2_score",
      "HistGradientBoostingRegressor(random_state=42)",
      REG_REPORT
    ),
  },
  {
    id: "kmeans",
    category: "Clustering",
    name: "k-means (no dependencies)",
    file: "kmeans.py",
    requires: [],
    code: `import random
${LOAD}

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
`,
  },
  {
    id: "mlp-numpy",
    category: "Neural networks",
    name: "Neural network from scratch (NumPy)",
    file: "mlp_numpy.py",
    requires: ["numpy"],
    code: `"""One hidden layer, backpropagation written out by hand."""
import numpy as np

train = np.loadtxt("data/train.csv", delimiter=",", skiprows=1)
test = np.loadtxt("data/test.csv", delimiter=",", skiprows=1)
x, y = train[:, :-1], train[:, -1:]

rng = np.random.default_rng(42)
w1, b1 = rng.normal(0, 0.5, (x.shape[1], 16)), np.zeros(16)
w2, b2 = rng.normal(0, 0.5, (16, 1)), np.zeros(1)


def forward(data):
    hidden = np.tanh(data @ w1 + b1)
    return hidden, 1 / (1 + np.exp(-(hidden @ w2 + b2)))


for epoch in range(2000):
    hidden, out = forward(x)
    d_out = (out - y) / len(x)
    d_hidden = (d_out @ w2.T) * (1 - hidden**2)
    w2 -= 0.5 * hidden.T @ d_out
    b2 -= 0.5 * d_out.sum(0)
    w1 -= 0.5 * x.T @ d_hidden
    b1 -= 0.5 * d_hidden.sum(0)
    if epoch % 400 == 0:
        loss = -np.mean(y * np.log(out + 1e-9) + (1 - y) * np.log(1 - out + 1e-9))
        print(f"epoch {epoch:5d}  loss {loss:.4f}")

accuracy = np.mean((forward(test[:, :-1])[1] >= 0.5) == test[:, -1:])
print(f"test accuracy: {accuracy:.3f}")
`,
  },
  {
    id: "mlp-torch",
    category: "Deep learning",
    name: "Multilayer perceptron (PyTorch)",
    file: "mlp_torch.py",
    requires: ["torch", "numpy"],
    code: `import numpy as np
import torch
from torch import nn

torch.manual_seed(42)
device = "cuda" if torch.cuda.is_available() else "cpu"


def load(path):
    data = torch.tensor(np.loadtxt(path, delimiter=",", skiprows=1), dtype=torch.float32, device=device)
    return data[:, :-1], data[:, -1:]


x, y = load("data/train.csv")
test_x, test_y = load("data/test.csv")
model = nn.Sequential(nn.Linear(x.shape[1], 32), nn.ReLU(), nn.Linear(32, 32), nn.ReLU(), nn.Linear(32, 1)).to(device)
optimizer = torch.optim.AdamW(model.parameters(), lr=1e-2)
loss_fn = nn.BCEWithLogitsLoss()

for epoch in range(300):
    optimizer.zero_grad()
    loss = loss_fn(model(x), y)
    loss.backward()
    optimizer.step()
    if epoch % 50 == 0:
        print(f"epoch {epoch:4d}  loss {loss.item():.4f}")

with torch.no_grad():
    accuracy = ((model(test_x) > 0).float() == test_y).float().mean().item()
print(f"test accuracy on {device}: {accuracy:.3f}")
`,
  },
  {
    id: "cnn-torch",
    category: "Deep learning",
    name: "Convolutional network skeleton (PyTorch)",
    file: "cnn_torch.py",
    requires: ["torch"],
    code: `"""Image classifier skeleton. Replace the random tensors with your dataset."""
import torch
from torch import nn
from torch.utils.data import DataLoader, TensorDataset

torch.manual_seed(42)
device = "cuda" if torch.cuda.is_available() else "cpu"
loader = DataLoader(TensorDataset(torch.randn(256, 1, 28, 28), torch.randint(0, 10, (256,))), batch_size=32, shuffle=True)

model = nn.Sequential(
    nn.Conv2d(1, 16, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
    nn.Conv2d(16, 32, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
    nn.Flatten(), nn.Linear(32 * 7 * 7, 10),
).to(device)
optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3)

for epoch in range(3):
    total = 0.0
    for images, labels in loader:
        optimizer.zero_grad()
        loss = nn.functional.cross_entropy(model(images.to(device)), labels.to(device))
        loss.backward()
        optimizer.step()
        total += loss.item()
    print(f"epoch {epoch}  loss {total / len(loader):.4f}")
`,
  },
  {
    id: "split",
    category: "Data",
    name: "Split a CSV into train and test",
    file: "split_data.py",
    requires: [],
    code: `import csv
import os
import random
import sys

input_path = sys.argv[1] if len(sys.argv) > 1 else "data/all.csv"
if not os.path.exists(input_path):
    print(f"Input CSV not found: '{input_path}'. Create it or pass a path: python {sys.argv[0]} path/to/file.csv")
    sys.exit(1)

with open(input_path, newline="") as handle:
    header, *rows = list(csv.reader(handle))
random.Random(42).shuffle(rows)
cut = int(len(rows) * 0.8)
out_dir = os.path.dirname(input_path) or "."
for name, part in (("train", rows[:cut]), ("test", rows[cut:])):
    out_path = os.path.join(out_dir, f"{name}.csv")
    with open(out_path, "w", newline="") as handle:
        csv.writer(handle).writerows([header, *part])
    print(out_path, len(part))
`,
  },
  {
    id: "rust-knn",
    category: "Rust",
    name: "k-nearest neighbours (std only)",
    file: "knn.rs",
    requires: [],
    code: `use std::fs;

fn load(path: &str) -> Vec<(Vec<f64>, f64)> {
    fs::read_to_string(path)
        .expect("cannot read the data file")
        .lines()
        .skip(1)
        .map(|line| {
            let mut values: Vec<f64> = line.split(',').map(|v| v.trim().parse().expect("number")).collect();
            let label = values.pop().expect("empty row");
            (values, label)
        })
        .collect()
}

fn predict(train: &[(Vec<f64>, f64)], row: &[f64], k: usize) -> f64 {
    let mut by_distance: Vec<(f64, f64)> = train
        .iter()
        .map(|(x, y)| (x.iter().zip(row).map(|(a, b)| (a - b).powi(2)).sum(), *y))
        .collect();
    by_distance.sort_by(|a, b| a.0.total_cmp(&b.0));
    let positives = by_distance.iter().take(k).filter(|(_, y)| *y > 0.5).count();
    f64::from(u8::from(positives * 2 > k))
}

fn main() {
    let train = load("data/train.csv");
    let test = load("data/test.csv");
    let hits = test.iter().filter(|(x, y)| predict(&train, x, 5) == *y).count();
    println!("accuracy: {:.3}", hits as f64 / test.len() as f64);
}
`,
  },
];

/** Writes a snippet into a project folder. Never overwrites. Returns the new relative path. */
export function addSnippet(projectDir: string, id: string, folder = "src"): string {
  const snippet = SNIPPETS.find((s) => s.id === id);
  if (!snippet) throw new Error(`Unknown snippet "${id}". Available: ${SNIPPETS.map((s) => s.id).join(", ")}`);
  const { name, ext } = path.parse(snippet.file);
  for (let n = 1; ; n++) {
    const relPath = path.posix.join(folder, `${name}${n > 1 ? `_${n}` : ""}${ext}`);
    const target = resolveInProject(projectDir, relPath);
    if (fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, snippet.code, { encoding: "utf8", flag: "wx" });
    const reqs = path.join(projectDir, "requirements.txt");
    const present = fs.existsSync(reqs) ? fs.readFileSync(reqs, "utf8") : "";
    const missing = snippet.requires.filter((r) => !new RegExp(`^${r}\\b`, "m").test(present));
    if (missing.length) fs.writeFileSync(reqs, `${present.replace(/\n*$/, present ? "\n" : "")}${missing.join("\n")}\n`);
    return relPath;
  }
}
