import {
  parseGlyphRecord,
  parseProjectManifest,
  type GlyphRecord,
  type Project,
} from "@harf/domain";
import { zipSync, type Zippable } from "fflate";
import { ProjectError } from "./errors.ts";
import { decodeGlyphKey, encodeGlyphKey } from "./glyph-path.ts";
import { canonicalJson } from "./json.ts";
import { MAX_GLYPHS, parseWith, validateProject } from "./project.ts";
import { readZip, type ZipEntry, type ZipLimits } from "./zip.ts";

/*
 * .mushafstudio layout, format version 1 (docs/adr/0004-project-format.md):
 *   checksums.json      format version, then size and SHA-256 of every other entry
 *   manifest.json       ProjectManifest
 *   glyphs/<name>.json  GlyphRecord, named by encodeGlyphKey
 */
const FORMAT = "mushafstudio";
const FORMAT_VERSION = 1;
const CHECKSUMS = "checksums.json";
const MANIFEST = "manifest.json";

const LIMITS: ZipLimits = {
  archiveBytes: 256 * 1024 * 1024,
  entryBytes: 32 * 1024 * 1024,
  totalBytes: 512 * 1024 * 1024,
  entries: MAX_GLYPHS + 2,
};

interface FileRecord {
  path: string;
  sha256: string;
  size: number;
}

const glyphPath = (key: string) => `glyphs/${encodeGlyphKey(key)}.json`;

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The same project always gives the same bytes.
 * @throws {ProjectError} if the project is invalid or too large to be opened again.
 */
export async function packProject(project: Project): Promise<Uint8Array> {
  const { manifest, glyphs } = validateProject(project);
  const encoder = new TextEncoder();
  const contents: [path: string, bytes: Uint8Array][] = [
    [MANIFEST, encoder.encode(canonicalJson(manifest))],
  ];
  let total = 0;
  for (const glyph of glyphs) {
    const path = glyphPath(glyph.glyphKey);
    const bytes = encoder.encode(canonicalJson(glyph));
    total += bytes.length;
    if (bytes.length > LIMITS.entryBytes || total > LIMITS.totalBytes) {
      throw new ProjectError("too_large", "project is over the archive size limit", {
        entry: path,
      });
    }
    contents.push([path, bytes]);
  }

  // Listed in project order, which is how unpackProject restores glyph order.
  const files: FileRecord[] = [];
  for (const [path, bytes] of contents) {
    files.push({ path, sha256: await sha256(bytes), size: bytes.length });
  }
  const checksums = canonicalJson({ format: FORMAT, formatVersion: FORMAT_VERSION, files });

  const zippable: Zippable = { [CHECKSUMS]: encoder.encode(checksums) };
  for (const [path, bytes] of contents) zippable[path] = bytes;
  // ZIP stores local time, so a local date gives the same bytes in every time zone.
  const archive = zipSync(zippable, { level: 6, mtime: new Date(1980, 0, 1) });
  readZip(archive, LIMITS); // never hand out an archive that cannot be opened again
  return archive;
}

/**
 * Opens an untrusted archive. Nothing is written to disk and nothing is repaired:
 * any unexpected, missing, damaged or newer content is rejected.
 * @throws {ProjectError}
 */
export async function unpackProject(bytes: Uint8Array): Promise<Project> {
  const entries = readZip(bytes, LIMITS);

  // The version comes first: a newer format may legitimately contain other entries.
  const files = parseChecksums(readJson(requireEntry(entries, CHECKSUMS).read(), CHECKSUMS));
  const listed = new Set(files.map((f) => f.path));
  if (listed.size !== files.length) {
    throw new ProjectError("invalid_project", "a path is listed twice", { entry: CHECKSUMS });
  }
  for (const name of entries.keys()) {
    if (name !== CHECKSUMS && !listed.has(name)) {
      throw new ProjectError("unexpected_entry", "not listed in checksums.json", { entry: name });
    }
  }

  const readVerified = async (file: FileRecord): Promise<unknown> => {
    const content = requireEntry(entries, file.path).read();
    if (content.length !== file.size || (await sha256(content)) !== file.sha256) {
      throw new ProjectError("corrupt_entry", "SHA-256 does not match", { entry: file.path });
    }
    return readJson(content, file.path);
  };

  const manifestFile = files.find((f) => f.path === MANIFEST);
  if (!manifestFile) throw new ProjectError("missing_entry", "not found", { entry: MANIFEST });
  const manifest = parseWith(parseProjectManifest, await readVerified(manifestFile), MANIFEST);

  const glyphs: GlyphRecord[] = [];
  for (const file of files) {
    if (file === manifestFile) continue;
    const name = /^glyphs\/([^/]+)\.json$/.exec(file.path)?.[1];
    const key = name === undefined ? undefined : decodeGlyphKey(name);
    if (key === undefined) {
      // Dropping it silently could lose someone's work.
      throw new ProjectError("unexpected_entry", "not part of the format", { entry: file.path });
    }
    const glyph = parseWith(parseGlyphRecord, await readVerified(file), file.path);
    if (glyph.glyphKey !== key) {
      throw new ProjectError("invalid_project", `contains glyph ${glyph.glyphKey}`, {
        entry: file.path,
      });
    }
    glyphs.push(glyph);
  }
  return { manifest, glyphs };
}

function requireEntry(entries: Map<string, ZipEntry>, name: string): ZipEntry {
  const entry = entries.get(name);
  if (!entry) throw new ProjectError("missing_entry", "not found", { entry: name });
  return entry;
}

function readJson(bytes: Uint8Array, entry: string): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch (cause) {
    throw new ProjectError("invalid_project", "not valid UTF-8 JSON", { entry, cause });
  }
}

function parseChecksums(u: unknown): FileRecord[] {
  const bad = (message: string) =>
    new ProjectError("invalid_project", message, { entry: CHECKSUMS });
  if (!isRecord(u) || u["format"] !== FORMAT) throw bad("not a .mushafstudio project");
  const version = u["formatVersion"];
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) {
    throw bad("invalid formatVersion");
  }
  if (version > FORMAT_VERSION) {
    throw new ProjectError(
      "unsupported_version",
      `archive format ${version} is newer than the supported format ${FORMAT_VERSION}`,
      { entry: CHECKSUMS },
    );
  }
  const files = u["files"];
  if (!Array.isArray(files) || !hasOnly(u, 3)) throw bad("invalid structure");
  return files.map((file: unknown) => {
    if (
      !isRecord(file) ||
      !hasOnly(file, 3) ||
      typeof file["path"] !== "string" ||
      typeof file["size"] !== "number" ||
      typeof file["sha256"] !== "string"
    ) {
      throw bad("invalid file record");
    }
    return { path: file["path"], size: file["size"], sha256: file["sha256"] };
  });
}

/** With every expected field already checked, a matching count means no unknown fields. */
const hasOnly = (o: object, count: number) => Object.keys(o).length === count;

const isRecord = (u: unknown): u is Record<string, unknown> =>
  typeof u === "object" && u !== null && !Array.isArray(u);
