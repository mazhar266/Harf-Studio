import { expect, test } from "@playwright/test";
import { Artist, bowl, line } from "./support/artist";
import { exportStrokes } from "./support/archive";

test("undo and redo restore strokes exactly", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl());
  await artist.pen([{ x: 0.5, y: 0.68 }]);
  await artist.expectStrokes(2);
  const drawn = await exportStrokes(page);

  await page.getByTestId("undo").click();
  await artist.expectStrokes(1);
  expect(await exportStrokes(page)).toEqual(drawn.slice(0, 1));
  await page.getByTestId("undo").click();
  await artist.expectStrokes(0);

  await page.getByTestId("redo").click();
  await page.getByTestId("redo").click();
  await artist.expectStrokes(2);
  expect(await exportStrokes(page)).toEqual(drawn);
});

test("Ctrl+Z undoes the last stroke", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl());
  await artist.expectStrokes(1);
  await page.keyboard.press("ControlOrMeta+z");
  await artist.expectStrokes(0);
});

test("erasing removes the touched stroke and nothing else", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(line({ x: 0.6, y: 0.4 }, { x: 0.4, y: 0.4 }));
  await artist.pen(line({ x: 0.6, y: 0.55 }, { x: 0.4, y: 0.55 }));
  await artist.pen([{ x: 0.5, y: 0.68 }]);
  await artist.expectStrokes(3);
  const [top, , dot] = await exportStrokes(page);

  await artist.tool("erase");
  await artist.pen([{ x: 0.5, y: 0.55 }]);
  await artist.expectStrokes(2);
  expect(await exportStrokes(page)).toEqual([top, dot]);

  // Tapping empty canvas erases nothing.
  await artist.pen([{ x: 0.5, y: 0.48 }]);
  await artist.expectStrokes(2);

  await page.getByTestId("undo").click();
  await artist.expectStrokes(3);
});

test("zooming and resizing leave stored coordinates alone", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl());
  await artist.pen([{ x: 0.5, y: 0.68 }]);
  await artist.expectStrokes(2);
  const drawn = await exportStrokes(page);

  await page.getByTestId("zoom-in").click();
  await page.getByTestId("zoom-in").click();
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.getByTestId("zoom-out").click();
  await page.getByTestId("zoom-fit").click();
  await artist.tool("pan");
  await artist.mouse(line({ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }));
  await artist.expectStrokes(2);
  expect(await exportStrokes(page)).toEqual(drawn);
});

test("a stroke drawn while zoomed in is stored smaller", async ({ page }) => {
  const artist = await Artist.open(page);
  const width = (s: { samples: { x: number }[] }) => {
    const xs = s.samples.map((p) => p.x);
    return Math.max(...xs) - Math.min(...xs);
  };
  await artist.pen(line({ x: 0.6, y: 0.45 }, { x: 0.4, y: 0.45 }));
  await artist.expectStrokes(1);
  await page.getByTestId("zoom-in").click();
  await page.getByTestId("zoom-in").click();
  await artist.pen(line({ x: 0.6, y: 0.55 }, { x: 0.4, y: 0.55 }));
  await artist.expectStrokes(2);
  const [normal, zoomed] = await exportStrokes(page);
  expect(width(zoomed!)).toBeLessThan(width(normal!) * 0.95);
});

test("an interrupted touch stroke does not leave the pen stuck", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl());
  await artist.expectStrokes(1);
  const [kept] = await exportStrokes(page);

  await artist.finger(line({ x: 0.6, y: 0.3 }, { x: 0.5, y: 0.3 }, 8), false);
  await artist.touchCancel();
  // The contract does not say whether the partial stroke stays.
  const after = await settledCount(artist);
  expect([1, 2]).toContain(after);
  test.info().annotations.push({
    type: "pointercancel",
    description: after === 2 ? "partial stroke kept" : "partial stroke dropped",
  });

  await artist.pen(line({ x: 0.6, y: 0.7 }, { x: 0.4, y: 0.7 }));
  await artist.expectStrokes(after + 1);
  expect((await exportStrokes(page))[0]).toEqual(kept);
});

test("pointercancel ends a pen stroke; hovering adds nothing", async ({ page }) => {
  const artist = await Artist.open(page);
  await page.getByTestId("canvas").evaluate((canvas) => {
    canvas.addEventListener("pointerdown", (e) => {
      (window as unknown as { penId: number }).penId = (e as PointerEvent).pointerId;
    });
  });
  await artist.penDown(line({ x: 0.6, y: 0.4 }, { x: 0.5, y: 0.4 }, 10));
  await page.getByTestId("canvas").evaluate((canvas) => {
    const pointerId = (window as unknown as { penId: number }).penId;
    canvas.dispatchEvent(
      new PointerEvent("pointercancel", {
        pointerId,
        pointerType: "pen",
        bubbles: true,
      }),
    );
  });
  const after = await settledCount(artist);
  expect([0, 1]).toContain(after);
  const strokes = await exportStrokes(page);

  await artist.penHover({ x: 0.5, y: 0.6 });
  await artist.penHover({ x: 0.4, y: 0.7 });
  await artist.expectStrokes(after);
  expect(await exportStrokes(page)).toEqual(strokes);

  await artist.pen(line({ x: 0.6, y: 0.6 }, { x: 0.4, y: 0.6 }));
  await artist.expectStrokes(after + 1);
});

/** Lets the app finish handling input before a count is read once. */
async function settledCount(artist: Artist): Promise<number> {
  await artist.page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return artist.strokeCount();
}
