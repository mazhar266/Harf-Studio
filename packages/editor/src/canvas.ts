import type { Point } from "@harf/domain";
import type { Editor } from "./editor.ts";
import { renderScene, type Theme } from "./render.ts";

export interface CanvasStats {
  /** Time spent drawing the latest frame, in milliseconds. */
  drawMs: number;
  /** Time between the latest two frames of a stroke in progress. */
  frameMs: number | undefined;
}

export interface CanvasHandle {
  readonly stats: CanvasStats;
  setTheme(theme: Theme): void;
  detach(): void;
}

/**
 * Connects an editor to a canvas: pointer events in, frames out. While a stroke
 * is drawn, everything behind it comes from a cached bitmap, so the cost of a
 * frame does not grow with the glyph.
 */
export function attachCanvas(
  canvas: HTMLCanvasElement,
  editor: Editor,
  initialTheme: Theme,
  isPanKeyHeld: () => boolean = () => false,
): CanvasHandle {
  const context = canvas.getContext("2d");
  const backdrop = document.createElement("canvas");
  const backdropContext = backdrop.getContext("2d");
  if (!context || !backdropContext) throw new Error("This browser cannot provide a 2D canvas.");
  const ctx = context;
  const backdropCtx = backdropContext;

  let theme = initialTheme;
  let dpr = 1;
  let frame = 0;
  let backdropFor: unknown;
  let lastLiveFrame: number | undefined;
  const stats: CanvasStats = { drawMs: 0, frameMs: undefined };

  function paint(time: number): void {
    frame = 0;
    const size = editor.size;
    if (size.width === 0 || size.height === 0) return;
    const started = performance.now();
    const live = editor.live;
    if (!live) {
      renderScene(ctx, editor.scene(), size, dpr, theme);
      backdropFor = undefined;
      lastLiveFrame = undefined;
    } else {
      const state = editor.getState();
      if (backdropFor !== state) {
        backdrop.width = canvas.width;
        backdrop.height = canvas.height;
        renderScene(backdropCtx, editor.scene(), size, dpr, theme);
        backdropFor = state;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(backdrop, 0, 0);
      live.live.render(ctx, live.capture.samples, live.nib, state.view, dpr, theme.ink);
      if (lastLiveFrame !== undefined) stats.frameMs = time - lastLiveFrame;
      lastLiveFrame = time;
    }
    stats.drawMs = performance.now() - started;
  }

  function schedule(): void {
    if (frame === 0) frame = requestAnimationFrame(paint);
  }

  function resize(): void {
    const { width, height } = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    backdropFor = undefined;
    editor.resize({ width, height });
    // Changing the backing size clears it, so draw now rather than show a blank frame.
    cancelAnimationFrame(frame);
    paint(performance.now());
  }

  const origin = (): Point => {
    const r = canvas.getBoundingClientRect();
    return { x: r.left, y: r.top };
  };

  const onDown = (ev: PointerEvent) => {
    canvas.focus({ preventScroll: true });
    if (!editor.pointerDown(ev, origin(), isPanKeyHeld())) return;
    ev.preventDefault();
    try {
      canvas.setPointerCapture(ev.pointerId);
    } catch {
      // The pointer is already gone; its up or cancel event still ends the gesture.
    }
  };
  const onMove = (ev: PointerEvent) => editor.pointerMove(ev, origin());
  const onUp = (ev: PointerEvent) => editor.pointerUp(ev, origin());
  const onCancel = (ev: PointerEvent) => editor.pointerCancel(ev.pointerId);
  // Also fires after every normal up, when the gesture is already over.
  const onLost = (ev: PointerEvent) => editor.pointerLost(ev.pointerId);
  const onWheel = (ev: WheelEvent) => {
    ev.preventDefault();
    const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? editor.size.height : 1;
    if (ev.ctrlKey || ev.metaKey) {
      const o = origin();
      const step = Math.max(-60, Math.min(60, ev.deltaY * unit));
      editor.zoom(Math.exp(-step * 0.008), { x: ev.clientX - o.x, y: ev.clientY - o.y });
    } else editor.pan(-ev.deltaX * unit, -ev.deltaY * unit);
  };
  const prevent = (ev: Event) => ev.preventDefault();

  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onCancel);
  canvas.addEventListener("lostpointercapture", onLost);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("contextmenu", prevent);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  // Moving to a display with another pixel ratio, or browser zoom, need not change the CSS size.
  window.addEventListener("resize", resize);
  const unsubscribe = editor.onPaint(schedule);
  resize();

  return {
    stats,
    setTheme(next) {
      theme = next;
      backdropFor = undefined;
      schedule();
    },
    detach() {
      cancelAnimationFrame(frame);
      unsubscribe();
      observer.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("lostpointercapture", onLost);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", prevent);
    },
  };
}
