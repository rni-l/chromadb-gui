// Lightweight deterministic K-Means++ over low-dimensional PCA scores for coloring unlabeled collections.

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sqDist(a: number[], b: number[]) {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return s;
}

/** Returns a cluster id (0..k-1) for each input point. */
export function kmeans(points: number[][], requestedK: number, maxIter = 30): number[] {
  const n = points.length;
  if (n === 0) return [];
  const k = Math.max(1, Math.min(requestedK, n));
  if (k === 1) return new Array(n).fill(0);

  const dim = points[0].length;
  const rand = mulberry32(42 + n * 31 + k);

  // K-Means++ initialization
  const centroids: number[][] = [points[Math.floor(rand() * n)].slice()];
  const dists = new Float64Array(n).fill(Infinity);
  for (let c = 1; c < k; c++) {
    const last = centroids[c - 1];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const d = sqDist(points[i], last);
      if (d < dists[i]) dists[i] = d;
      total += dists[i];
    }
    if (total === 0) {
      centroids.push(points[c % n].slice());
      continue;
    }
    let target = rand() * total;
    let picked = n - 1;
    for (let i = 0; i < n; i++) {
      target -= dists[i];
      if (target <= 0) {
        picked = i;
        break;
      }
    }
    centroids.push(points[picked].slice());
  }

  const labels = new Array<number>(n).fill(0);
  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = sqDist(points[i], centroids[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (labels[i] !== best) {
        labels[i] = best;
        changed = true;
      }
    }
    if (!changed) break;

    const sums = Array.from({ length: k }, () => new Float64Array(dim));
    const counts = new Int32Array(k);
    for (let i = 0; i < n; i++) {
      const c = labels[i];
      counts[c]++;
      const p = points[i];
      for (let j = 0; j < dim; j++) sums[c][j] += p[j];
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) {
        for (let j = 0; j < dim; j++) centroids[c][j] = sums[c][j] / counts[c];
      }
    }
  }

  // Order cluster labels by cluster size descending so colors stay stable and readable.
  const sizes = new Array<number>(k).fill(0);
  for (const l of labels) sizes[l]++;
  const order = sizes.map((sz, idx) => [sz, idx] as const).sort((a, b) => b[0] - a[0]);
  const remap = new Array<number>(k);
  order.forEach(([, oldIdx], newIdx) => (remap[oldIdx] = newIdx));
  return labels.map((l) => remap[l]);
}
