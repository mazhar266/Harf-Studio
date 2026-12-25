import type { Anchor, Point, Stroke } from "@harf/domain";
import { hitTestCenterline } from "@harf/geometry";
import { type HandleRef, nodesOf } from "./centerline.ts";
import { toScreen, type View } from "./view.ts";

const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Topmost stroke whose ink, or a tolerance around its centerline, covers `p` (font units). */
export function hitStroke(
  strokes: readonly Stroke[],
  p: Point,
  tolerance: number,
): Stroke | undefined {
  return strokes.findLast(
    (s) => hitTestCenterline(s.centerline, p).distance <= Math.max(s.nib.width / 2, tolerance),
  );
}

export type ControlHit = { kind: "node"; node: number } | { kind: "handle"; handle: HandleRef };

/** Nearest node or handle of a stroke within `radius` screen pixels. Nodes win ties. */
export function hitControl(
  stroke: Stroke,
  at: Point,
  view: View,
  radius: number,
): ControlHit | undefined {
  let best: ControlHit | undefined;
  let bestDistance = radius;
  nodesOf(stroke.centerline).forEach((p, node) => {
    const d = near(toScreen(view, p), at);
    if (d <= bestDistance) {
      bestDistance = d;
      best = { kind: "node", node };
    }
  });
  stroke.centerline.segments.forEach((s, segment) => {
    for (const which of ["p1", "p2"] as const) {
      const d = near(toScreen(view, s[which]), at);
      if (d < bestDistance) {
        bestDistance = d;
        best = { kind: "handle", handle: { segment, which } };
      }
    }
  });
  return best;
}

export function hitAnchor(
  anchors: readonly Anchor[],
  at: Point,
  view: View,
  radius: number,
): number | undefined {
  const index = anchors.findLastIndex((a) => near(toScreen(view, a), at) <= radius);
  return index >= 0 ? index : undefined;
}
