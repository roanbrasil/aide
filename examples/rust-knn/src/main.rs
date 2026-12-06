use std::fs;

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
