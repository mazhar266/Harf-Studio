import { createMemoryStore, type ProjectStore, unpackProject } from "@harf/project";
import { beforeEach, expect, test } from "vitest";
import { glyphToSvg } from "../src/svg.ts";
import { Studio } from "../src/studio.ts";

const ORIGIN = { x: 0, y: 0 };
function draw(studio: Studio): void {
  const { editor } = studio.getState();
  editor.resize({ width: 800, height: 600 });
  const at = (x: number) => ({
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons: 1,
    clientX: x,
    clientY: 300,
    pressure: 0.5,
    tiltX: 0,
    tiltY: 0,
    timeStamp: x,
    altKey: false,
  });
  editor.pointerDown(at(300), ORIGIN);
  editor.pointerMove(at(350), ORIGIN);
  editor.pointerUp(at(400), ORIGIN);
}
const saved = (studio: Studio) =>
  expect.poll(() => studio.getState().save.kind).toBe("saved") as Promise<void>;
const count = (studio: Studio) => studio.getState().editor.getState().glyph.strokes.length;

let store: ProjectStore;
beforeEach(() => {
  localStorage.clear();
  store = createMemoryStore();
});

test("the practice project is synthetic and reopens where it was left", async () => {
  const studio = await Studio.open(store);
  const { project } = studio.getState();
  expect(project.manifest.sourceId).toBe("synthetic");
  expect(project.glyphs.every((g) => g.glyphKey.startsWith("synthetic:"))).toBe(true);
  studio.openGlyph("synthetic:dot");
  draw(studio);
  await saved(studio);

  const again = await Studio.open(store);
  expect(again.getState().editor.getState().glyph.glyphKey).toBe("synthetic:dot");
  expect(count(again)).toBe(1);
  expect(await store.list()).toHaveLength(1);
});

test("a changed project is saved with a later date and a higher revision", async () => {
  const studio = await Studio.open(store);
  await saved(studio);
  const before = studio.getState().project.manifest;
  await new Promise((r) => setTimeout(r, 5));
  draw(studio);
  await saved(studio);
  const stored = await store.load(before.projectId);
  expect(Date.parse(stored!.manifest.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
  expect(stored!.glyphs[0]!.revision).toBe(1);
});

test("importing an older version adds a copy and keeps the current work", async () => {
  const studio = await Studio.open(store);
  draw(studio);
  const file = await studio.exportProject();
  const { projectId } = studio.getState().project.manifest;
  draw(studio);
  await saved(studio);

  await studio.importProject(new Blob([file!.data]));
  expect(studio.getState().project.manifest.projectId).not.toBe(projectId);
  expect(count(studio)).toBe(1);
  expect(studio.getState().projects).toHaveLength(2);
  await studio.openProject(projectId);
  expect(count(studio)).toBe(2);
});

test("importing the version already here does not duplicate it", async () => {
  const studio = await Studio.open(store);
  draw(studio);
  await saved(studio);
  const file = await studio.exportProject();
  expect((await unpackProject(file!.data as Uint8Array)).glyphs[0]!.strokes).toEqual(
    studio.getState().project.glyphs[0]!.strokes,
  );
  await studio.importProject(new Blob([file!.data]));
  expect(await store.list()).toHaveLength(1);
});

test("a bad file is reported and changes nothing", async () => {
  const studio = await Studio.open(store);
  draw(studio);
  const { project } = studio.getState();
  await studio.importProject(new Blob(["not a project"]));
  expect(studio.getState().notice?.kind).toBe("error");
  expect(studio.getState().project).toBe(project);
});

test("a failing store shows an error and keeps the drawing", async () => {
  const studio = await Studio.open(store);
  await saved(studio);
  store.save = () => Promise.reject(new Error("browser storage is full"));
  draw(studio);
  await expect.poll(() => studio.getState().save.kind).toBe("error");
  expect(count(studio)).toBe(1);
});

test("the SVG has the outline in font units with a flipped Y axis", async () => {
  const studio = await Studio.open(store);
  draw(studio);
  const { editor } = studio.getState();
  const svg = glyphToSvg(editor.getState().glyph, editor.guides);
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  const [, top, , height] = doc.documentElement.getAttribute("viewBox")!.split(" ").map(Number);
  expect([top, height]).toEqual([-800, 1200]);
  expect(doc.querySelector("path")!.getAttribute("transform")).toBe("scale(1 -1)");
  expect(doc.querySelector("path")!.getAttribute("d")).toMatch(/^M/);
});
