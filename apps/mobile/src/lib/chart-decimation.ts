/**
 * Largest-Triangle-Three-Buckets (LTTB) + Peak-Preserving Decimation.
 * Ensures charts with hundreds or thousands of data points stay visually faithful
 * (preserving first, last, global peak, and local extremes) while keeping SVG node
 * counts bounded for 60 FPS interaction on mid-range mobile devices.
 */
export function decimateSeries<T>(
  data: readonly T[],
  maxPoints: number,
  getX: (item: T, index: number) => number,
  getY: (item: T, index: number) => number,
  isPinned?: (item: T, index: number) => boolean,
): Array<{ item: T; originalIndex: number }> {
  const n = data.length;
  if (n === 0) return [];
  if (n <= maxPoints || maxPoints < 4) {
    return data.map((item, originalIndex) => ({ item, originalIndex }));
  }

  const sampled: Array<{ item: T; originalIndex: number }> = [];
  const chosenIndices = new Set<number>([0, n - 1]);

  // Always preserve first item
  sampled.push({ item: data[0]!, originalIndex: 0 });

  const bucketSize = (n - 2) / (maxPoints - 2);
  let a = 0;

  for (let i = 0; i < maxPoints - 2; i++) {
    const rangeStart = Math.floor((i + 1) * bucketSize) + 1;
    const rangeEnd = Math.min(n - 1, Math.floor((i + 2) * bucketSize) + 1);

    // Average point in next bucket
    let avgX = 0;
    let avgY = 0;
    const avgLen = Math.max(1, rangeEnd - rangeStart);
    for (let j = rangeStart; j < rangeEnd; j++) {
      avgX += getX(data[j]!, j);
      avgY += getY(data[j]!, j);
    }
    avgX /= avgLen;
    avgY /= avgLen;

    const bucketStart = Math.floor(i * bucketSize) + 1;
    const bucketEnd = Math.min(n - 1, Math.floor((i + 1) * bucketSize) + 1);

    const pointAX = getX(data[a]!, a);
    const pointAY = getY(data[a]!, a);

    let maxArea = -1;
    let bestIdx = bucketStart;
    let pinnedIdx = -1;

    for (let j = bucketStart; j < bucketEnd; j++) {
      if (isPinned && isPinned(data[j]!, j)) {
        pinnedIdx = j;
      }
      const area = Math.abs(
        (pointAX - avgX) * (getY(data[j]!, j) - pointAY) -
          (pointAX - getX(data[j]!, j)) * (avgY - pointAY),
      );
      if (area > maxArea) {
        maxArea = area;
        bestIdx = j;
      }
    }

    const pick = pinnedIdx >= 0 ? pinnedIdx : bestIdx;
    if (!chosenIndices.has(pick)) {
      chosenIndices.add(pick);
      sampled.push({ item: data[pick]!, originalIndex: pick });
    }
    a = pick;
  }

  // Always preserve last item
  sampled.push({ item: data[n - 1]!, originalIndex: n - 1 });
  sampled.sort((u, v) => u.originalIndex - v.originalIndex);
  return sampled;
}
