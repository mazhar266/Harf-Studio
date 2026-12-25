import { expect, type CDPSession, type Page } from "@playwright/test";

/** A position as a fraction of the canvas, plus optional pen state. */
export interface PenPoint {
  x: number;
  y: number;
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Evenly spaced points from a to b, inclusive. */
export function line(
  a: ScreenPoint,
  b: ScreenPoint,
  count = 20,
  pen: (progress: number) => Omit<PenPoint, "x" | "y"> = () => ({}),
): PenPoint[] {
  return Array.from({ length: count }, (_, i) => {
    const p = i / (count - 1);
    return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, ...pen(p) };
  });
}

/** A shallow bowl, the gesture under many Arabic base shapes. */
export function bowl(
  pen: (progress: number) => Omit<PenPoint, "x" | "y"> = () => ({}),
  count = 40,
): PenPoint[] {
  return Array.from({ length: count }, (_, i) => {
    const p = i / (count - 1);
    return {
      x: 0.65 - 0.3 * p,
      y: 0.45 + 0.15 * Math.sin(Math.PI * p),
      ...pen(p),
    };
  });
}

/**
 * Drives the canvas with browser-level input over CDP. Unlike events made in
 * the page, these are trusted, so pointer capture behaves as it does for a
 * real device. They are still synthetic: they say nothing about drivers,
 * Windows Ink, latency or how the pen feels.
 */
export class Artist {
  private constructor(
    readonly page: Page,
    private readonly cdp: CDPSession,
  ) {}

  static async open(page: Page): Promise<Artist> {
    // Accept any "replace the current project?" question on import.
    page.on("dialog", (dialog) => void dialog.accept().catch(() => undefined));
    const artist = new Artist(page, await page.context().newCDPSession(page));
    await page.goto("/");
    await artist.ready();
    return artist;
  }

  async ready(): Promise<void> {
    await expect(this.page.getByTestId("canvas")).toBeVisible();
    await expect(this.page.getByTestId("glyph-item").first()).toBeVisible();
    await expect(this.page.getByTestId("stroke-count")).toHaveText(/\d/);
  }

  async at(p: ScreenPoint): Promise<ScreenPoint> {
    const box = await this.page.getByTestId("canvas").boundingBox();
    if (!box) throw new Error("The canvas is not visible");
    return { x: box.x + box.width * p.x, y: box.y + box.height * p.y };
  }

  private async penEvent(
    type: "mousePressed" | "mouseMoved" | "mouseReleased",
    p: PenPoint,
    down = true,
  ): Promise<void> {
    await this.cdp.send("Input.dispatchMouseEvent", {
      type,
      ...(await this.at(p)),
      button: down ? "left" : "none",
      buttons: down && type !== "mouseReleased" ? 1 : 0,
      clickCount: type === "mouseMoved" ? 0 : 1,
      force: type === "mouseReleased" || !down ? 0 : (p.pressure ?? 0.5),
      tiltX: p.tiltX ?? 0,
      tiltY: p.tiltY ?? 0,
      pointerType: "pen",
    });
  }

  async penHover(p: PenPoint): Promise<void> {
    await this.penEvent("mouseMoved", p, false);
  }

  /** Puts the pen down and moves it, without lifting. */
  async penDown(points: PenPoint[]): Promise<void> {
    const [first, ...rest] = points;
    if (!first) throw new Error("A stroke needs a point");
    await this.penHover(first);
    await this.penEvent("mousePressed", first);
    for (const p of rest) await this.penEvent("mouseMoved", p);
  }

  /** Continues a stroke begun with penDown. */
  async penMove(p: PenPoint): Promise<void> {
    await this.penEvent("mouseMoved", p);
  }

  async penUp(p: PenPoint): Promise<void> {
    await this.penEvent("mouseReleased", p);
  }

  async pen(points: PenPoint[]): Promise<void> {
    await this.penDown(points);
    await this.penUp(points[points.length - 1]!);
  }

  /**
   * Moves faster than the page renders, as a 200 Hz tablet does on a 60 Hz
   * display, so the browser merges the moves into coalesced events.
   */
  async penBurst(points: PenPoint[]): Promise<void> {
    const [first, ...rest] = points;
    if (!first) throw new Error("A stroke needs a point");
    await this.penHover(first);
    await this.penEvent("mousePressed", first);
    await Promise.all(rest.map((p) => this.penEvent("mouseMoved", p)));
    await this.penUp(points[points.length - 1]!);
  }

  async mouse(points: ScreenPoint[]): Promise<void> {
    const [first, ...rest] = points;
    if (!first) throw new Error("A stroke needs a point");
    const start = await this.at(first);
    await this.page.mouse.move(start.x, start.y);
    await this.page.mouse.down();
    for (const p of rest) {
      const s = await this.at(p);
      await this.page.mouse.move(s.x, s.y);
    }
    await this.page.mouse.up();
  }

  async touchStart(p: ScreenPoint): Promise<void> {
    await this.touch("touchStart", [p]);
  }

  async touchCancel(): Promise<void> {
    await this.touch("touchCancel", []);
  }

  async finger(points: ScreenPoint[], lift = true): Promise<void> {
    const [first, ...rest] = points;
    if (!first) throw new Error("A stroke needs a point");
    await this.touchStart(first);
    for (const p of rest) await this.touch("touchMove", [p]);
    if (lift) await this.touch("touchEnd", []);
  }

  private async touch(
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    points: ScreenPoint[],
  ): Promise<void> {
    await this.cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: await Promise.all(points.map((p) => this.at(p))),
    });
  }

  async tool(name: "pen" | "select" | "pan" | "erase"): Promise<void> {
    await this.page.getByTestId(`tool-${name}`).click();
  }

  async expectStrokes(count: number): Promise<void> {
    await expect.poll(() => this.strokeCount()).toBe(count);
  }

  async strokeCount(): Promise<number> {
    const text = await this.page.getByTestId("stroke-count").textContent();
    return Number(text?.match(/\d+/)?.[0] ?? Number.NaN);
  }

  async expectSaved(): Promise<void> {
    await expect(this.page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  }

  /** Pixels in a small square around a canvas position. */
  async look(p: ScreenPoint, size = 6): Promise<Buffer> {
    const s = await this.at(p);
    return this.page.screenshot({
      clip: {
        x: Math.round(s.x - size / 2),
        y: Math.round(s.y - size / 2),
        width: size,
        height: size,
      },
    });
  }
}
