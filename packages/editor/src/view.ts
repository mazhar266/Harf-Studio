import type { Point } from "@harf/domain";

/**
 * Maps font units (Y up) to CSS pixels in the canvas (Y down):
 * `sx = tx + x * scale`, `sy = ty - y * scale`.
 * It only affects display; nothing in a glyph is ever stored in screen units.
 */
export interface View {
  scale: number;
  tx: number;
  ty: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const MIN_SCALE = 0.02;
export const MAX_SCALE = 20;

export function toScreen(view: View, p: Point): Point {
  return { x: view.tx + p.x * view.scale, y: view.ty - p.y * view.scale };
}

export function toFont(view: View, p: Point): Point {
  return { x: (p.x - view.tx) / view.scale, y: (view.ty - p.y) / view.scale };
}

/** Zoom so that the font point under `at` (screen) stays where it is. */
export function zoomAt(view: View, at: Point, factor: number): View {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
  const fixed = toFont(view, at);
  return { scale, tx: at.x - fixed.x * scale, ty: at.y + fixed.y * scale };
}

export function pan(view: View, dx: number, dy: number): View {
  return { ...view, tx: view.tx + dx, ty: view.ty + dy };
}

export function fitView(bounds: Bounds, size: Size, padding = 48): View {
  const width = Math.max(1, bounds.maxX - bounds.minX);
  const height = Math.max(1, bounds.maxY - bounds.minY);
  const pad = Math.min(padding, size.width / 4, size.height / 4);
  const scale = Math.min(
    MAX_SCALE,
    Math.max(MIN_SCALE, Math.min((size.width - 2 * pad) / width, (size.height - 2 * pad) / height)),
  );
  return {
    scale,
    tx: size.width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
    ty: size.height / 2 + ((bounds.minY + bounds.maxY) / 2) * scale,
  };
}

const FARTHEST = 500_000;

/** Keeps the canvas over coordinates a project file can store (within a million units). */
export function limitView(view: View): View {
  const reach = FARTHEST * view.scale;
  const clamp = (v: number) => Math.min(reach, Math.max(-reach, v));
  return { scale: view.scale, tx: clamp(view.tx), ty: clamp(view.ty) };
}
