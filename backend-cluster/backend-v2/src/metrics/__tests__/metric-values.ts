import type { Counter, Histogram } from "prom-client";

/**
 * The total a counter holds over the label sets that include `labels`, as
 * Prometheus would sum it. Each test file has its own registry, so a file
 * resets it with `register.resetMetrics()` between tests.
 */
export async function counted(
  metric: Counter<string>,
  labels: Record<string, string> = {},
): Promise<number> {
  const { values } = await metric.get();
  return values
    .filter((value) =>
      Object.entries(labels).every(
        ([name, wanted]) => String(value.labels[name]) === wanted,
      ),
    )
    .reduce((sum, value) => sum + value.value, 0);
}

/** How many observations, and their sum, a histogram holds for `labels`. */
export async function observed(
  metric: Histogram<string>,
  labels: Record<string, string> = {},
): Promise<{ count: number; sum: number }> {
  const { values } = await metric.get();
  const matching = values.filter((value) =>
    Object.entries(labels).every(
      ([name, wanted]) => String(value.labels[name]) === wanted,
    ),
  );
  const total = (suffix: string) =>
    matching
      .filter((value) => value.metricName?.endsWith(suffix))
      .reduce((sum, value) => sum + value.value, 0);
  return { count: total("_count"), sum: total("_sum") };
}
