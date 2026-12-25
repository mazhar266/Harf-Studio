import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@harf/domain";
import {
  createIndexedDbStore,
  createMemoryStore,
  createProject,
  type ProjectStore,
} from "../src/index.ts";

function sampleProject(name = "Test", updatedAt = "2026-01-01T00:00:00Z"): Project {
  const project = createProject({ name });
  project.manifest.updatedAt = updatedAt;
  project.glyphs.push({
    schemaVersion: 1,
    glyphKey: "synthetic:dot",
    strokes: [
      {
        id: "s1",
        samples: [{ x: 0.1 + 0.2, y: -0, t: 0, pressure: 0.123456789 }],
        centerline: { segments: [], closed: false },
        nib: { width: 80, cap: "round", join: "round" },
        edited: false,
      },
    ],
    metrics: { advanceWidth: 500 },
    anchors: [],
    status: "draft",
    revision: 1,
  });
  return project;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each<[string, () => ProjectStore]>([
  ["memory", createMemoryStore],
  ["IndexedDB", () => createIndexedDbStore({ factory: new IDBFactory() })],
])("%s store", (_, create) => {
  it("saves, loads, replaces and removes projects", async () => {
    const store = create();
    const project = sampleProject();
    const id = project.manifest.projectId;
    expect(await store.load(id)).toBeUndefined();
    await store.save(project);
    expect(await store.load(id)).toStrictEqual(project);
    project.glyphs = [];
    await store.save(project);
    expect((await store.load(id))!.glyphs).toEqual([]);
    await store.remove(id);
    await store.remove(id);
    expect(await store.load(id)).toBeUndefined();
    expect(await store.list()).toEqual([]);
  });

  it("lists manifests, most recently updated first", async () => {
    const store = create();
    await store.save(sampleProject("old", "2026-01-01T00:00:00Z"));
    await store.save(sampleProject("new", "2026-01-01T00:00:00.500Z"));
    expect((await store.list()).map((m) => m.name)).toEqual(["new", "old"]);
  });

  it("is isolated from later changes to saved or loaded objects", async () => {
    const store = create();
    const project = sampleProject();
    const id = project.manifest.projectId;
    await store.save(project);
    project.glyphs[0]!.strokes = [];
    (await store.load(id))!.glyphs[0]!.strokes = [];
    expect((await store.load(id))!.glyphs[0]!.strokes).toHaveLength(1);
  });

  it("keeps the previous version when a save is invalid", async () => {
    const store = create();
    const project = sampleProject();
    await store.save(project);
    const broken = structuredClone(project);
    broken.glyphs[0]!.strokes[0]!.samples[0]!.x = NaN;
    await expect(store.save(broken)).rejects.toMatchObject({ code: "invalid_project" });
    expect(await store.load(project.manifest.projectId)).toStrictEqual(project);
  });
});

describe("IndexedDB store", () => {
  it("persists across store instances", async () => {
    const factory = new IDBFactory();
    const project = sampleProject();
    await createIndexedDbStore({ factory }).save(project);
    const reopened = createIndexedDbStore({ factory });
    expect(await reopened.load(project.manifest.projectId)).toStrictEqual(project);
  });

  it("rolls back the whole save when one write fails", async () => {
    const store = createIndexedDbStore({ factory: new IDBFactory() });
    const project = sampleProject("before");
    await store.save(project);

    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (this.name === "glyphs") throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, args);
    });
    const changed = structuredClone(project);
    changed.manifest.name = "after";
    await expect(store.save(changed)).rejects.toMatchObject({
      code: "storage_failed",
      message: "browser storage is full",
    });
    vi.restoreAllMocks();
    expect(await store.load(project.manifest.projectId)).toStrictEqual(project);
  });

  it("reports a database from a newer version", async () => {
    const factory = new IDBFactory();
    await new Promise<void>((resolve) => {
      const request = factory.open("harf-studio", 99);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    const store = createIndexedDbStore({ factory });
    await expect(store.list()).rejects.toMatchObject({ code: "unsupported_version" });
  });

  it("reopens after another tab deletes the database", async () => {
    const factory = new IDBFactory();
    const store = createIndexedDbStore({ factory });
    await store.save(sampleProject());
    await new Promise<void>((resolve, reject) => {
      const request = factory.deleteDatabase("harf-studio");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    expect(await store.list()).toEqual([]);
  });
});

describe("createProject", () => {
  it("applies defaults and rejects bad input", () => {
    const { manifest, glyphs } = createProject({ name: "x" });
    expect(manifest).toMatchObject({ sourceId: "synthetic", unitsPerEm: 1000, schemaVersion: 1 });
    expect(glyphs).toEqual([]);
    expect(() => createProject({ name: "" })).toThrow(/name/);
  });
});
