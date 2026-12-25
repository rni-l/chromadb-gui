import { describe, expect, it } from "vitest";
import { kmeans } from "./kmeans";

describe("kmeans", () => {
  it("separates well-defined clusters deterministically", () => {
    const pts = [
      [0, 0],
      [0.1, -0.1],
      [-0.1, 0.2],
      [10, 10],
      [10.2, 9.8],
      [9.9, 10.1],
      [-10, 10],
      [-9.8, 10.2],
      [-10.1, 9.9],
    ];
    const labels1 = kmeans(pts, 3);
    const labels2 = kmeans(pts, 3);
    expect(labels1).toEqual(labels2);
    expect(labels1[0]).toBe(labels1[1]);
    expect(labels1[0]).toBe(labels1[2]);
    expect(labels1[3]).toBe(labels1[4]);
    expect(labels1[3]).toBe(labels1[5]);
    expect(labels1[6]).toBe(labels1[7]);
    expect(labels1[6]).toBe(labels1[8]);
    expect(new Set([labels1[0], labels1[3], labels1[6]]).size).toBe(3);
  });

  it("handles empty and tiny inputs", () => {
    expect(kmeans([], 3)).toEqual([]);
    expect(kmeans([[1, 2]], 5)).toEqual([0]);
    expect(kmeans([[1, 1], [1, 1], [1, 1]], 3)).toHaveLength(3);
  });
});
