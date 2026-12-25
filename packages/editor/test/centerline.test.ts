import type { Centerline } from "@harf/domain";
import { expect, test } from "vitest";
import { moveHandle, moveNode, nodesOf } from "../src/index.ts";

const p = (x: number, y: number) => ({ x, y });
const smooth: Centerline = {
  closed: false,
  segments: [
    { p0: p(0, 0), p1: p(10, 0), p2: p(40, 0), p3: p(50, 0) },
    { p0: p(50, 0), p1: p(70, 0), p2: p(90, 0), p3: p(100, 0) },
  ],
};
const dot: Centerline = {
  closed: false,
  segments: [{ p0: p(5, 5), p1: p(5, 5), p2: p(5, 5), p3: p(5, 5) }],
};

test("moving a node keeps segments joined and carries its handles", () => {
  const c = moveNode(smooth, 1, p(50, 30));
  expect(c.segments[0]).toEqual({ p0: p(0, 0), p1: p(10, 0), p2: p(40, 30), p3: p(50, 30) });
  expect(c.segments[1]).toEqual({ p0: p(50, 30), p1: p(70, 30), p2: p(90, 0), p3: p(100, 0) });
});

test("the joint of a closed centerline is one node", () => {
  const closed = { ...smooth, closed: true };
  closed.segments = [smooth.segments[0]!, { ...smooth.segments[1]!, p3: p(0, 0) }];
  expect(nodesOf(closed)).toHaveLength(2);
  const c = moveNode(closed, 0, p(0, -10));
  expect(c.segments[0]!.p0).toEqual(p(0, -10));
  expect(c.segments[1]!.p3).toEqual(p(0, -10));
});

test("a handle turns its opposite at a smooth node, unless moved independently", () => {
  const ref = { segment: 1, which: "p1" } as const;
  const turned = moveHandle(smooth, ref, p(50, 20)).segments[0]!.p2;
  expect(turned.x).toBeCloseTo(50);
  expect(turned.y).toBeCloseTo(-10);
  expect(moveHandle(smooth, ref, p(50, 20), true).segments[0]).toEqual(smooth.segments[0]);
});

test("a dot has one node and stays a dot when moved", () => {
  expect(nodesOf(dot)).toEqual([p(5, 5)]);
  const s = moveNode(dot, 0, p(9, 1)).segments[0]!;
  expect([s.p0, s.p1, s.p2, s.p3]).toEqual([p(9, 1), p(9, 1), p(9, 1), p(9, 1)]);
});
