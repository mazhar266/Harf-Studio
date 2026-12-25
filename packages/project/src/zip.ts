import { Inflate } from "fflate";
import { ProjectError } from "./errors.ts";

/**
 * A small strict ZIP reader. fflate writes the archives and inflates the data,
 * but its unzip trusts declared sizes, ignores CRCs and lets the last of several
 * duplicate names win, so the directory is parsed here instead.
 */

export interface ZipLimits {
  archiveBytes: number;
  entryBytes: number;
  totalBytes: number;
  entries: number;
}

export interface ZipEntry {
  name: string;
  /** Uncompressed size. Declared by the archive, enforced by read(). */
  size: number;
  read(): Uint8Array;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END_SIZE = 22;
const FLAG_ENCRYPTED = 0x2041; // traditional, strong, and masked headers

const invalid = (message: string, entry?: string) =>
  new ProjectError("invalid_archive", message, entry === undefined ? {} : { entry });

function isSafePath(name: string): boolean {
  return (
    name.length <= 512 &&
    /^[!-~]+$/.test(name) &&
    !/[\\:]/.test(name) &&
    name.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  );
}

/** Finds the end record; it must close the file exactly, so nothing can hide after it. */
function findEnd(view: DataView): number {
  const last = view.byteLength - END_SIZE;
  for (let at = last; at >= 0 && at >= last - 0xffff; at--) {
    if (
      view.getUint32(at, true) === END &&
      at + END_SIZE + view.getUint16(at + 20, true) === view.byteLength
    ) {
      return at;
    }
  }
  throw invalid("not a ZIP archive, or it is truncated");
}

export function readZip(bytes: Uint8Array, limits: ZipLimits): Map<string, ZipEntry> {
  if (bytes.byteLength > limits.archiveBytes) {
    throw new ProjectError("too_large", `archive is over ${limits.archiveBytes} bytes`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEnd(view);
  const count = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  const directoryStart = view.getUint32(end + 16, true);
  if (count === 0xffff || directorySize === 0xffffffff || directoryStart === 0xffffffff) {
    throw new ProjectError("unsupported_archive", "ZIP64 archives are not supported");
  }
  if (
    view.getUint16(end + 4, true) !== 0 ||
    view.getUint16(end + 6, true) !== 0 ||
    view.getUint16(end + 8, true) !== count
  ) {
    throw new ProjectError("unsupported_archive", "multi-part archives are not supported");
  }
  if (count > limits.entries) {
    throw new ProjectError("too_large", `archive has more than ${limits.entries} entries`);
  }
  if (directoryStart + directorySize !== end) throw invalid("damaged ZIP directory");

  const entries = new Map<string, ZipEntry>();
  const ranges: [start: number, end: number][] = [];
  let total = 0;
  let at = directoryStart;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || view.getUint32(at, true) !== CENTRAL)
      throw invalid("damaged ZIP directory");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const localStart = view.getUint32(at + 42, true);
    const nameBytes = bytes.subarray(at + 46, at + 46 + nameLength);
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (at > end) throw invalid("damaged ZIP directory");

    const name = latin1(nameBytes);
    if (!isSafePath(name)) {
      throw new ProjectError(
        "unsafe_path",
        `unsafe entry name ${JSON.stringify(name.slice(0, 100))}`,
      );
    }
    if (entries.has(name))
      throw new ProjectError("duplicate_entry", "appears twice", { entry: name });
    if (flags & FLAG_ENCRYPTED) {
      throw new ProjectError("unsupported_archive", "encrypted entry", { entry: name });
    }
    if (method !== 0 && method !== 8) {
      throw new ProjectError("unsupported_archive", `compression method ${method}`, {
        entry: name,
      });
    }
    total += size;
    if (size > limits.entryBytes || total > limits.totalBytes) {
      throw new ProjectError("too_large", "uncompressed content is over the limit", {
        entry: name,
      });
    }

    // The local header must describe the same entry as the directory.
    if (localStart + 30 > directoryStart || view.getUint32(localStart, true) !== LOCAL) {
      throw invalid("damaged local header", name);
    }
    const localNameLength = view.getUint16(localStart + 26, true);
    const dataStart = localStart + 30 + localNameLength + view.getUint16(localStart + 28, true);
    const dataEnd = dataStart + packedSize;
    if (dataEnd > directoryStart) throw invalid("entry data is out of bounds", name);
    const localName = latin1(bytes.subarray(localStart + 30, localStart + 30 + localNameLength));
    if (localName !== name || view.getUint16(localStart + 8, true) !== method) {
      throw invalid("local header does not match the directory", name);
    }
    ranges.push([localStart, dataEnd]);

    const packed = bytes.subarray(dataStart, dataEnd);
    entries.set(name, {
      name,
      size,
      read() {
        const data = method === 0 ? packed : inflate(packed, size, name);
        if (data.byteLength !== size || crc32(data) !== crc) {
          throw new ProjectError("corrupt_entry", "size or CRC does not match", { entry: name });
        }
        return data;
      },
    });
  }
  if (at !== end) throw invalid("damaged ZIP directory");

  // Overlapping entries are how small archives expand to enormous ones.
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i]![0] < ranges[i - 1]![1]) throw invalid("entries overlap");
  }
  return entries;
}

/** Inflates in small steps, stopping as soon as output passes the declared size. */
function inflate(packed: Uint8Array, size: number, entry: string): Uint8Array {
  const out = new Uint8Array(size);
  let length = 0;
  const stream = new Inflate((chunk) => {
    if (length + chunk.length > size) {
      throw new ProjectError("corrupt_entry", "content is larger than declared", { entry });
    }
    out.set(chunk, length);
    length += chunk.length;
  });
  const step = 16 * 1024;
  try {
    for (let i = 0; i === 0 || i < packed.length; i += step) {
      stream.push(packed.subarray(i, i + step), i + step >= packed.length);
    }
  } catch (cause) {
    if (cause instanceof ProjectError) throw cause;
    throw new ProjectError("corrupt_entry", "compressed data is damaged", { entry, cause });
  }
  return out.subarray(0, length);
}

function latin1(bytes: Uint8Array): string {
  let s = "";
  for (const byte of bytes) s += String.fromCharCode(byte);
  return s;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
