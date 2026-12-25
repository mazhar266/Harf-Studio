import { expect, test, type Page } from "@playwright/test";
import { Artist, bowl, line } from "./support/artist";
import { exportArchive, exportDrawnGlyphs, exportStrokes, readGlyphs } from "./support/archive";

async function importFile(page: Page, buffer: Buffer): Promise<void> {
  await page.getByTestId("import-project").setInputFiles({
    name: "test.mushafstudio",
    mimeType: "application/zip",
    buffer,
  });
}

test("work survives a reload once the app says it is saved", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl((p) => ({ pressure: 0.2 + 0.6 * p, tiltX: 15 })));
  await artist.pen([{ x: 0.5, y: 0.68 }]);
  await artist.expectStrokes(2);
  await artist.expectSaved();
  const drawn = await exportStrokes(page);

  await page.reload();
  await artist.ready();
  await artist.expectStrokes(2);
  expect(await exportStrokes(page)).toEqual(drawn);
});

test("an undo is saved as well", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl());
  await artist.pen([{ x: 0.5, y: 0.68 }]);
  await artist.expectStrokes(2);
  await artist.expectSaved();
  await page.getByTestId("undo").click();
  await artist.expectStrokes(1);
  await artist.expectSaved();
  await page.reload();
  await artist.ready();
  await artist.expectStrokes(1);
});

test("an exported project re-imports with identical raw samples", async ({ page, browser }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl((p) => ({ pressure: 0.1 + 0.8 * p, tiltX: -20, tiltY: 35 })));
  await artist.pen([{ x: 0.5, y: 0.68, pressure: 0.7 }]);
  await page.getByTestId("glyph-item").nth(1).click();
  await artist.expectStrokes(0);
  await artist.pen(line({ x: 0.5, y: 0.3 }, { x: 0.5, y: 0.6 }));
  await artist.expectStrokes(1);
  const archive = await exportArchive(page);
  const exported = readGlyphs(archive).filter((g) => g.strokes.length > 0);
  expect(exported.map((g) => g.strokes.length).sort()).toEqual([1, 2]);

  // A clean browser profile: nothing can come from local storage.
  const context = await browser.newContext();
  const other = await Artist.open(await context.newPage());
  await importFile(other.page, archive);
  await expect.poll(async () => (await exportDrawnGlyphs(other.page)).length).toBe(2);
  const imported = await exportDrawnGlyphs(other.page);
  const samples = (glyphs: typeof exported) =>
    glyphs.map((g) => [g.glyphKey, g.strokes.map((s) => s.samples)]);
  expect(samples(imported)).toEqual(samples(exported));
  expect(imported.map((g) => g.strokes)).toEqual(exported.map((g) => g.strokes));
  await context.close();
});

for (const [name, corrupt] of [
  ["random bytes", () => Buffer.from("this is not a project archive")],
  ["a truncated archive", (good: Buffer) => good.subarray(0, good.length / 2)],
  ["an empty file", () => Buffer.alloc(0)],
] as const) {
  test(`importing ${name} shows an error and keeps the work`, async ({ page }) => {
    const artist = await Artist.open(page);
    await artist.pen(bowl());
    await artist.expectStrokes(1);
    await artist.expectSaved();
    const drawn = await exportStrokes(page);
    const good = await exportArchive(page);

    await importFile(page, corrupt(good));
    await expect(page.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
    await artist.expectStrokes(1);
    expect(await exportStrokes(page)).toEqual(drawn);

    await page.reload();
    await artist.ready();
    await artist.expectStrokes(1);
    expect(await exportStrokes(page)).toEqual(drawn);
  });
}

test("each glyph keeps its own strokes", async ({ page }) => {
  const artist = await Artist.open(page);
  const items = page.getByTestId("glyph-item");
  await artist.pen(bowl());
  await artist.expectStrokes(1);
  await items.nth(1).click();
  await artist.expectStrokes(0);
  await items.nth(0).click();
  await artist.expectStrokes(1);
});

test("glyphs can be chosen with the keyboard alone", async ({ page }) => {
  const artist = await Artist.open(page);
  await artist.pen(bowl());
  await artist.expectStrokes(1);

  const focusedKey = () =>
    page.evaluate(
      () =>
        document.activeElement
          ?.closest("[data-testid=glyph-item]")
          ?.getAttribute("data-glyph-key") ?? null,
    );
  const tabToList = async () => {
    for (let i = 0; i < 60 && (await focusedKey()) === null; i++) {
      await page.keyboard.press("Tab");
    }
    expect(await focusedKey()).not.toBeNull();
  };
  /** Arrow keys or Tab are both acceptable ways to move within the list. */
  const moveFrom = async (key: string | null, arrow: string, tab: string) => {
    await page.keyboard.press(arrow);
    if ((await focusedKey()) === key) await page.keyboard.press(tab);
    expect(await focusedKey()).not.toBe(key);
    expect(await focusedKey()).not.toBeNull();
    await page.keyboard.press("Enter");
  };

  await tabToList();
  const start = await focusedKey();
  await moveFrom(start, "ArrowDown", "Tab");
  await artist.expectStrokes(0);
  await moveFrom(await focusedKey(), "ArrowUp", "Shift+Tab");
  expect(await focusedKey()).toBe(start);
  await artist.expectStrokes(1);
});
