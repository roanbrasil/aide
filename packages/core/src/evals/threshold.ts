/** Decide from counts so presentation rounding cannot turn a failure into a pass. */
export function meetsEvalThreshold(passed: number, total: number, threshold: number): boolean {
  return total > 0 && passed / total >= threshold;
}
