import { expect, test } from "@playwright/test";
import { Artist, bowl, line } from "./support/artist";
import { exportStrokes } from "./support/archive";

test("a pen stroke keeps its pressure, tilt and path", async ({ page }) => {
  const artist = await Artist.open(page);
  const sent = bowl((p) => ({
    pressure: 0.1 + 0.8 * p,
    tiltX: Math.round(-30 + 60 * p),
    tiltY: 25,
  }));
  await artist.pen(sent);
  await artist.expectStrokes(1);

  const [stroke] = await exportStrokes(page);
  const samples = stroke!.samples;
  const first = samples[0]!;
  const last = samples[samples.length - 1]!;

  const a = await artist.at(sent[0]!);
  const b = await artist.at(sent[sent.length - 1]!);
  // Drawn right to left, so x falls. Both axes must share this one scale.
  const scale = (last.x - first.x) / (b.x - a.x);
  expect(scale).toBeGreaterThan(0);
  for (const p of sent) {
    const s = await artist.at(p);
    const want = {
      x: first.x + (s.x - a.x) * scale,
      // Screen Y points down, font units point up.
      y: first.y - (s.y - a.y) * scale,
    };
    const nearest = Math.min(...samples.map((q) => Math.hypot(q.x - want.x, q.y - want.y)));
    // The browser may round a position to a whole screen pixel.
    expect(nearest).toBeLessThan(scale * 1.5);
  }

  const pressures = samples.map((s) => s.pressure ?? Number.NaN);
  expect(pressures[0]).toBeCloseTo(0.1, 2);
  expect(Math.max(...pressures)).toBeCloseTo(0.9, 2);
  expect(first.tiltX).toBe(-30);
  expect(Math.max(...samples.map((s) => s.tiltX ?? Number.NaN))).toBe(30);
  expect(first.tiltY).toBe(25);

  const times = samples.map((s) => s.t);
  expect(times).toEqual([...times].sort((x, y) => x - y));
});

test("fast pen movement keeps every coalesced sample", async ({ page }) => {
  const artist = await Artist.open(page);
  const sent = bowl(() => ({ pressure: 0.4 }), 120);
  await artist.penBurst(sent);
  await artist.expectStrokes(1);
  const [stroke] = await exportStrokes(page);
  const samples = stroke!.samples;
  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  const a = await artist.at(sent[0]!);
  const b = await artist.at(sent[sent.length - 1]!);
  const scale = (last.x - first.x) / (b.x - a.x);
  const missing = [];
  for (const p of sent) {
    const s = await artist.at(p);
    const x = first.x + (s.x - a.x) * scale;
    const y = first.y - (s.y - a.y) * scale;
    if (!samples.some((q) => Math.hypot(q.x - x, q.y - y) < scale * 1.5)) {
      missing.push(p);
    }
  }
  expect(missing).toEqual([]);
});

test("varying pressure gives the same outline as steady pressure", async ({ browser }) => {
  const draw = async (pen: (p: number) => { pressure: number }) => {
    const page = await browser.newPage();
    const artist = await Artist.open(page);
    await artist.pen(bowl(pen));
    await artist.expectStrokes(1);
    // Pointer moved away, so only the artwork is compared.
    await artist.penHover({ x: 0.5, y: 0.85 });
    const canvas = await artist.page.getByTestId("canvas").boundingBox();
    const picture = await page.screenshot({
      clip: {
        x: canvas!.x + canvas!.width * 0.3,
        y: canvas!.y + canvas!.height * 0.4,
        width: canvas!.width * 0.4,
        height: canvas!.height * 0.25,
      },
    });
    const [stroke] = await exportStrokes(page);
    await page.close();
    return { stroke: stroke!, picture };
  };
  const steady = await draw(() => ({ pressure: 0.5 }));
  const varying = await draw((p) => ({
    pressure: 0.05 + 0.95 * Math.abs(Math.sin(6 * p)),
  }));

  const pressures = varying.stroke.samples.map((s) => s.pressure!);
  expect(Math.max(...pressures) - Math.min(...pressures)).toBeGreaterThan(0.5);
  // The outline is derived from exactly these two.
  expect(varying.stroke.centerline).toEqual(steady.stroke.centerline);
  expect(varying.stroke.nib).toEqual(steady.stroke.nib);
  expect(varying.picture.equals(steady.picture)).toBe(true);
});

test("mouse and touch can draw too", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.mouse(line({ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.4 }));
  await artist.expectStrokes(1);
  await artist.finger(line({ x: 0.4, y: 0.6 }, { x: 0.6, y: 0.6 }));
  await artist.expectStrokes(2);
});

test("a palm resting on the tablet does not draw during a pen stroke", async ({ page }) => {
  const artist = await Artist.open(page);
  const stroke = line({ x: 0.6, y: 0.4 }, { x: 0.4, y: 0.4 });
  await artist.penDown(stroke.slice(0, 10));
  await artist.finger(line({ x: 0.6, y: 0.65 }, { x: 0.62, y: 0.67 }, 4));
  for (const p of stroke.slice(10)) await artist.penMove(p);
  await artist.penUp(stroke[stroke.length - 1]!);
  await artist.expectStrokes(1);

  const [kept] = await exportStrokes(page);
  const ys = kept!.samples.map((s) => s.y);
  const xs = kept!.samples.map((s) => s.x);
  // The line was level; a palm sample would pull it far off.
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(
    (Math.max(...xs) - Math.min(...xs)) * 0.05,
  );
});

test("tapping places a visible dot", async ({ page }) => {
  const artist = await Artist.open(page);
  const spot = { x: 0.5, y: 0.6 };
  const before = await artist.look(spot);
  await artist.pen([{ ...spot, pressure: 0.3 }]);
  await artist.expectStrokes(1);
  await artist.penHover({ x: 0.7, y: 0.3 });
  expect((await artist.look(spot)).equals(before)).toBe(false);

  const [dot] = await exportStrokes(page);
  expect(dot!.samples.length).toBeGreaterThan(0);
  expect(dot!.centerline.segments).toHaveLength(1);
  const { p0, p1, p2, p3 } = dot!.centerline.segments[0]!;
  expect([p1, p2, p3]).toEqual([p0, p0, p0]);
});

test("a tap that drifts slightly is still a round dot", async ({ page }) => {
  const artist = await Artist.open(page);
  const start = await artist.at({ x: 0.5, y: 0.6 });
  const box = (await page.getByTestId("canvas").boundingBox())!;
  // One screen pixel of travel, as a hand makes while pressing down.
  await artist.pen(
    [0, 0.5, 1].map((px) => ({
      x: (start.x + px - box.x) / box.width,
      y: 0.6,
      pressure: 0.2 + 0.3 * px,
    })),
  );
  await artist.expectStrokes(1);
  const [dot] = await exportStrokes(page);
  expect(dot!.centerline.segments).toHaveLength(1);
  const { p0, p3 } = dot!.centerline.segments[0]!;
  expect(p3).toEqual(p0);
});

test("disconnected marks stay separate strokes", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl());
  await artist.pen([{ x: 0.47, y: 0.68 }]);
  await artist.pen([{ x: 0.53, y: 0.68 }]);
  await artist.pen(line({ x: 0.53, y: 0.36 }, { x: 0.47, y: 0.38 }));
  await artist.expectStrokes(4);

  const strokes = await exportStrokes(page);
  expect(strokes).toHaveLength(4);
  expect(new Set(strokes.map((s) => s.id)).size).toBe(4);
  expect(strokes.every((s) => s.samples.length > 0)).toBe(true);
});

for (const deviceScaleFactor of [1, 2]) {
  test(`ink lands under the pen at pixel ratio ${deviceScaleFactor}`, async ({ browser }) => {
    const page = await browser.newPage({
      deviceScaleFactor,
      viewport: { width: 1440, height: 900 },
    });
    const artist = await Artist.open(page);
    const on = { x: 0.52, y: 0.42 };
    const off = { x: 0.52, y: 0.62 };
    const before = [await artist.look(on), await artist.look(off)];
    await artist.pen(line({ x: 0.64, y: 0.42 }, { x: 0.4, y: 0.42 }));
    await artist.expectStrokes(1);
    await artist.penHover({ x: 0.7, y: 0.3 });
    expect((await artist.look(on)).equals(before[0]!)).toBe(false);
    expect((await artist.look(off)).equals(before[1]!)).toBe(true);
    await page.close();
  });
}

test("ink is visible before the pen lifts", async ({ page }) => {
  const artist = await Artist.open(page);
  const spot = { x: 0.52, y: 0.42 };
  const before = await artist.look(spot);
  const stroke = line({ x: 0.64, y: 0.42 }, { x: 0.4, y: 0.42 });
  await artist.penDown(stroke);
  await expect.poll(async () => (await artist.look(spot)).equals(before)).toBe(false);
  await artist.penUp(stroke[stroke.length - 1]!);
});

test("the nib width setting applies to new strokes only", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(line({ x: 0.6, y: 0.4 }, { x: 0.4, y: 0.4 }));
  await artist.expectStrokes(1);
  await page.getByTestId("nib-width").fill("60");
  await page.getByTestId("nib-width").press("Enter");
  await artist.pen(line({ x: 0.6, y: 0.6 }, { x: 0.4, y: 0.6 }));
  await artist.expectStrokes(2);
  const strokes = await exportStrokes(page);
  expect(strokes[1]!.nib.width).toBe(60);
  expect(strokes[0]!.nib.width).not.toBe(60);
});
