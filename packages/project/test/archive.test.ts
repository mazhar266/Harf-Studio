import type { GlyphRecord, Project } from "@harf/domain";
import * as fc from "fast-check";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { describe, expect, it } from "vitest";
// eslint-disable-next-line no-restricted-imports -- test data only; not part of the public API
import { glyphKey, glyphRecord, projectManifest } from "../../domain/test/arbitraries.ts";
import {
  createProject,
  decodeGlyphKey,
  encodeGlyphKey,
  packProject,
  ProjectError,
  unpackProject,
} from "../src/index.ts";
import { readZip } from "../src/zip.ts";

const project = fc.record(
  {
    manifest: projectManifest,
    glyphs: fc.uniqueArray(glyphRecord, { maxLength: 4, selector: (g) => g.glyphKey }),
  },
  { noNullPrototype: true },
);

const glyph = (key = "synthetic:Dot.1"): GlyphRecord => ({
  schemaVersion: 1,
  glyphKey: key,
  strokes: [],
  metrics: { advanceWidth: 500 },
  anchors: [],
  status: "draft",
  revision: 1,
});
const sampleProject = (): Project => ({
  ...createProject({ name: "مشروع" }),
  glyphs: [glyph(), glyph("synthetic:dot.1")],
});

async function errorOf(promise: Promise<unknown>): Promise<ProjectError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProjectError);
  return error as ProjectError;
}
const codeOf = async (bytes: Uint8Array) => (await errorOf(unpackProject(bytes))).code;

type Files = Record<string, Uint8Array>;
/** Unzips, edits and rezips; `rehash` makes the checksums agree with the edit. */
async function tampered(edit: (files: Files) => void, rehash = false): Promise<Uint8Array> {
  const files = unzipSync(await packProject(sampleProject()));
  edit(files);
  if (rehash) {
    const records = [];
    for (const [path, data] of Object.entries(files)) {
      if (path === "checksums.json") continue;
      const digest = await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>);
      records.push({ path, size: data.length, sha256: Buffer.from(digest).toString("hex") });
    }
    files["checksums.json"] = strToU8(
      JSON.stringify({ format: "mushafstudio", formatVersion: 1, files: records }),
    );
  }
  return zipSync(files as Zippable);
}
function editJson(files: Files, path: string, edit: (json: Record<string, unknown>) => void) {
  const json = JSON.parse(strFromU8(files[path]!)) as Record<string, unknown>;
  edit(json);
  files[path] = strToU8(JSON.stringify(json));
}

const DOT = "glyphs/synthetic_3a_44ot_2e1.json";

/** Offsets of each entry's directory record. */
function directory(bytes: Uint8Array): { view: DataView; records: number[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const records: number[] = [];
  for (let at = view.getUint32(end + 16, true); at < end;) {
    records.push(at);
    at += 46 + view.getUint16(at + 28, true);
  }
  return { view, records };
}

describe("glyph key file names", () => {
  it("round-trip, stay portable and never collide case-insensitively", async () => {
    await fc.assert(
      fc.property(glyphKey, glyphKey, (a, b) => {
        const name = encodeGlyphKey(a);
        expect(name).toMatch(/^[a-z0-9_-]+$/);
        expect(`${name}.json`.length).toBeLessThanOrEqual(255);
        expect(decodeGlyphKey(name)).toBe(a);
        expect(name.toLowerCase() === encodeGlyphKey(b).toLowerCase()).toBe(a === b);
      }),
    );
  });

  it.each(["", "a_", "a_4", "a_3A", "a_61", "a.b", "A", "../a", "a_ff"])(
    "does not decode the non-canonical name %j",
    (name) => {
      expect(decodeGlyphKey(name)).toBeUndefined();
    },
  );
});

describe("round trip", () => {
  it("preserves every value exactly, including glyph order and -0", async () => {
    await fc.assert(
      fc.asyncProperty(project, async (p) => {
        // toStrictEqual uses Object.is, so it distinguishes 0 from -0.
        expect(await unpackProject(await packProject(p))).toStrictEqual(p);
      }),
    );
  });

  it("is deterministic, whatever the key order and time zone", async () => {
    const p = sampleProject();
    const reordered = {
      glyphs: p.glyphs,
      manifest: Object.fromEntries(Object.entries(p.manifest).reverse()),
    } as unknown as Project;
    const first = await packProject(p);
    const zone = process.env["TZ"];
    try {
      process.env["TZ"] = "Asia/Riyadh";
      expect(await packProject(reordered)).toStrictEqual(first);
    } finally {
      if (zone === undefined) delete process.env["TZ"];
      else process.env["TZ"] = zone;
    }
  });

  it("uses the documented layout", async () => {
    const files = unzipSync(await packProject(sampleProject()));
    expect(Object.keys(files)).toEqual([
      "checksums.json",
      "manifest.json",
      DOT,
      "glyphs/synthetic_3adot_2e1.json",
    ]);
  });

  it("opens an archive that another tool stored without compression", async () => {
    const files = unzipSync(await packProject(sampleProject()));
    const { glyphs } = await unpackProject(zipSync(files, { level: 0 }));
    expect(glyphs).toHaveLength(2);
  });

  it("refuses to pack an invalid project", async () => {
    const p = sampleProject();
    p.glyphs[0]!.metrics.advanceWidth = NaN;
    expect((await errorOf(packProject(p))).code).toBe("invalid_project");
    const twice = { ...sampleProject(), glyphs: [glyph(), glyph()] };
    expect((await errorOf(packProject(twice))).code).toBe("invalid_project");
  });
});

describe("damaged and malicious archives", () => {
  it("rejects input that is not a ZIP, or is truncated anywhere", async () => {
    expect(await codeOf(new Uint8Array())).toBe("invalid_archive");
    expect(await codeOf(strToU8("not a zip file, but longer than an end record"))).toBe(
      "invalid_archive",
    );
    const bytes = await packProject(sampleProject());
    for (let length = 0; length < bytes.length; length += 7) {
      await errorOf(unpackProject(bytes.slice(0, length)));
    }
    expect(await codeOf(new Uint8Array([...bytes, 0]))).toBe("invalid_archive");
  });

  it("never returns altered artwork after a bit flip", async () => {
    const p = sampleProject();
    const bytes = await packProject(p);
    await fc.assert(
      fc.asyncProperty(fc.nat(bytes.length - 1), fc.nat(7), async (at, bit) => {
        const damaged = bytes.slice();
        damaged[at]! ^= 1 << bit;
        try {
          // Harmless if only unused metadata such as a timestamp changed.
          expect(await unpackProject(damaged)).toStrictEqual(p);
        } catch (error) {
          expect(error).toBeInstanceOf(ProjectError);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("detects content that does not match its hash", async () => {
    const bytes = await tampered((f) => editJson(f, DOT, (g) => (g["revision"] = 2)));
    expect(await errorOf(unpackProject(bytes))).toMatchObject({
      code: "corrupt_entry",
      entry: DOT,
    });
  });

  it.each([
    "../evil.json",
    "glyphs/../../evil.json",
    "/etc/passwd",
    "C:/evil",
    "glyphs\\evil.json",
    "glyphs//a.json",
    "./manifest.json",
    "glyphs/",
    "a\u0000b",
  ])("rejects the unsafe path %j", async (path) => {
    expect(await codeOf(await tampered((f) => (f[path] = strToU8("{}"))))).toBe("unsafe_path");
  });

  it("rejects duplicate entries", async () => {
    const bytes = await tampered((f) => (f["manifest.jsoX"] = strToU8("{}")));
    const { view, records } = directory(bytes);
    const at = records.at(-1)!;
    expect(bytes[at + 46 + 12]).toBe("X".charCodeAt(0));
    bytes[at + 46 + 12] = "n".charCodeAt(0);
    bytes[view.getUint32(at + 42, true) + 30 + 12] = "n".charCodeAt(0);
    expect(await codeOf(bytes)).toBe("duplicate_entry");
  });

  it("rejects entries that are unlisted, unknown or missing", async () => {
    const extra = (f: Files) => (f["notes.txt"] = strToU8("hi"));
    expect(await codeOf(await tampered(extra))).toBe("unexpected_entry");
    expect(await codeOf(await tampered(extra, true))).toBe("unexpected_entry");
    expect(await codeOf(await tampered((f) => delete f[DOT]))).toBe("missing_entry");
    expect(await codeOf(await tampered((f) => delete f["manifest.json"], true))).toBe(
      "missing_entry",
    );
    expect(await codeOf(await tampered((f) => delete f["checksums.json"]))).toBe("missing_entry");
  });

  it("rejects a glyph stored under another glyph's name", async () => {
    const bytes = await tampered(
      (f) => editJson(f, DOT, (g) => (g["glyphKey"] = "synthetic:other")),
      true,
    );
    expect(await codeOf(bytes)).toBe("invalid_project");
  });

  it("rejects invalid JSON, UTF-8 and records", async () => {
    for (const content of [strToU8("{"), new Uint8Array([0xff]), strToU8("[]")]) {
      expect(await codeOf(await tampered((f) => (f[DOT] = content), true))).toBe("invalid_project");
    }
  });

  it("rejects newer versions, even with unknown entries", async () => {
    const newerFormat = await tampered((f) => {
      editJson(f, "checksums.json", (c) => (c["formatVersion"] = 2));
      f["reviews/1.json"] = strToU8("{}");
    });
    expect(await codeOf(newerFormat)).toBe("unsupported_version");
    for (const path of ["manifest.json", DOT]) {
      const bytes = await tampered((f) => editJson(f, path, (j) => (j["schemaVersion"] = 2)), true);
      expect(await codeOf(bytes)).toBe("unsupported_version");
    }
  });

  it("rejects an oversize entry before inflating it", async () => {
    const bytes = await tampered((f) => (f[DOT] = new Uint8Array(33 * 1024 * 1024)));
    expect(bytes.length).toBeLessThan(100_000);
    expect(await codeOf(bytes)).toBe("too_large");
  });

  it("stops inflating when an entry lies about its size", async () => {
    const bytes = await tampered((f) => (f["manifest.json"] = new Uint8Array(33 * 1024 * 1024)));
    const { view, records } = directory(bytes);
    for (const at of records) {
      if (view.getUint32(at + 24, true) > 1_000_000) view.setUint32(at + 24, 100, true);
    }
    expect(await codeOf(bytes)).toBe("corrupt_entry");
  });

  it("enforces total, archive and entry-count limits", async () => {
    const bytes = await packProject(sampleProject());
    const limits = { archiveBytes: 1e6, entryBytes: 1e6, totalBytes: 1e6, entries: 10 };
    expect(readZip(bytes, limits).size).toBe(4);
    for (const lower of [{ archiveBytes: 100 }, { totalBytes: 600 }, { entries: 3 }]) {
      expect(() => readZip(bytes, { ...limits, ...lower })).toThrow(
        expect.objectContaining({ code: "too_large" }),
      );
    }
  });

  it("rejects overlapping, encrypted and unsupported entries", async () => {
    const edit = async (change: (view: DataView, records: number[]) => void) => {
      const bytes = await tampered(() => undefined);
      const { view, records } = directory(bytes);
      change(view, records);
      return codeOf(bytes);
    };
    expect(await edit((v, [first]) => v.setUint16(first! + 8, 1, true))).toBe(
      "unsupported_archive",
    );
    expect(await edit((v, [first]) => v.setUint16(first! + 10, 14, true))).toBe(
      "unsupported_archive",
    );
    // Stretch the first entry's data over the second.
    expect(
      await edit((v, [first]) =>
        v.setUint32(first! + 20, v.getUint32(first! + 20, true) + 40, true),
      ),
    ).toBe("invalid_archive");
  });
});
