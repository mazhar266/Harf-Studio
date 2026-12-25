import type { Point, Sample } from "@harf/domain";

/** The parts of a DOM PointerEvent the editor reads, so tests need no DOM. */
export interface PointerInput {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  button: number;
  buttons: number;
  clientX: number;
  clientY: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
  timeStamp: number;
  altKey: boolean;
  getCoalescedEvents?: () => PointerInput[];
}

/** Every hardware sample behind an event; the event itself where coalescing is missing. */
export function expandCoalesced(ev: PointerInput): PointerInput[] {
  const events = ev.getCoalescedEvents?.() ?? [];
  return events.length > 0 ? events : [ev];
}

/** Collects one gesture as raw samples in font units. It never filters or smooths. */
export class StrokeCapture {
  readonly samples: Sample[] = [];
  readonly #start: number;

  constructor(
    down: PointerInput,
    private readonly toFont: (ev: PointerInput) => Point,
  ) {
    this.#start = down.timeStamp;
    this.#push(down);
  }

  move(ev: PointerInput): void {
    for (const e of expandCoalesced(ev)) this.#push(e);
  }

  /** Pointer-up normally repeats the last position; keep it only when it is new. */
  end(ev: PointerInput): void {
    const p = this.toFont(ev);
    const last = this.samples.at(-1);
    if (!last || last.x !== p.x || last.y !== p.y) this.#push(ev);
  }

  #push(ev: PointerInput): void {
    const { x, y } = this.toFont(ev);
    const previous = this.samples.at(-1)?.t ?? 0;
    const sample: Sample = {
      x,
      y,
      t: Math.max(previous, ev.timeStamp - this.#start),
      pressure: ev.pressure,
    };
    if (ev.pointerType === "pen") {
      sample.tiltX = ev.tiltX;
      sample.tiltY = ev.tiltY;
    }
    this.samples.push(sample);
  }
}
