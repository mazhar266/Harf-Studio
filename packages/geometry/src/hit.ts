import type { Centerline, CubicSegment, Point } from "@harf/domain";
import { derivativeAt, dist, dot, isUsable, pointAt, secondDerivativeAt, sub } from "./cubic.ts";

export interface CenterlineHit {
  /** Infinity when there is nothing to hit. */
  distance: number;
  /** -1 when there is nothing to hit. */
  segment: number;
  t: number;
}

const COARSE_STEPS = 24;

function nearestOnSegment(s: CubicSegment, p: Point): { distance: number; t: number } {
  let best = { distance: Infinity, t: 0 };
  const samples: number[] = [];
  for (let i = 0; i <= COARSE_STEPS; i++) samples.push(dist(pointAt(s, i / COARSE_STEPS), p));
  for (let i = 0; i <= COARSE_STEPS; i++) {
    const d = samples[i]!;
    if (d > (samples[i - 1] ?? Infinity) || d > (samples[i + 1] ?? Infinity)) continue;
    if (d < best.distance) best = { distance: d, t: i / COARSE_STEPS };
    let t = i / COARSE_STEPS;
    for (let k = 0; k < 8; k++) {
      const e = sub(pointAt(s, t), p);
      const d1 = derivativeAt(s, t);
      const curvature = dot(d1, d1) + dot(e, secondDerivativeAt(s, t));
      const slope = dot(d1, d1);
      const denominator = curvature > 0 ? curvature : slope;
      if (!(denominator > 0)) break;
      const next = Math.min(1, Math.max(0, t - dot(e, d1) / denominator));
      if (Math.abs(next - t) < 1e-12) break;
      t = next;
    }
    const refined = dist(pointAt(s, t), p);
    if (refined < best.distance) best = { distance: refined, t };
  }
  return best;
}

/** Nearest point on the centerline. Distance is to the centerline, not to the nib edge. */
export function hitTestCenterline(c: Centerline, p: Point): CenterlineHit {
  const best: CenterlineHit = { distance: Infinity, segment: -1, t: 0 };
  if (!isUsable(p)) return best;
  c.segments.forEach((s, segment) => {
    const hit = nearestOnSegment(s, p);
    if (hit.distance < best.distance) {
      best.distance = hit.distance;
      best.segment = segment;
      best.t = hit.t;
    }
  });
  return best;
}
