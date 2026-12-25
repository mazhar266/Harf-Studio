import {
  parseProjectManifest,
  type GlyphRecord,
  type Project,
  type ProjectManifest,
} from "@harf/domain";
import { ProjectError } from "./errors.ts";
import { parseWith, validateProject } from "./project.ts";

/**
 * Saves are atomic: after a failed or interrupted save the previous version is
 * still there, whole. Projects are validated and copied on the way in and out.
 * The store never edits a project; callers maintain `updatedAt` and `revision`.
 * All methods reject with ProjectError.
 */
export interface ProjectStore {
  /** Most recently updated first. */
  list(): Promise<ProjectManifest[]>;
  load(id: string): Promise<Project | undefined>;
  save(p: Project): Promise<void>;
  /** Does nothing if the project does not exist. */
  remove(id: string): Promise<void>;
}

function newestFirst(manifests: ProjectManifest[]): ProjectManifest[] {
  return manifests.sort(
    (a, b) =>
      Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || (a.projectId < b.projectId ? -1 : 1),
  );
}

export function createMemoryStore(): ProjectStore {
  const projects = new Map<string, Project>();
  return {
    async list() {
      return newestFirst(
        [...projects.values()].map((p) => parseWith(parseProjectManifest, p.manifest)),
      );
    },
    async load(id) {
      const project = projects.get(id);
      return project && validateProject(project);
    },
    async save(p) {
      const copy = validateProject(p);
      projects.set(copy.manifest.projectId, copy);
    },
    async remove(id) {
      projects.delete(id);
    },
  };
}

export interface IndexedDbStoreOptions {
  databaseName?: string;
  /** Defaults to the global indexedDB. */
  factory?: IDBFactory;
}

const DB_VERSION = 1;
/** Manifests are separate so listing projects does not read their artwork. */
const MANIFESTS = "manifests";
const GLYPHS = "glyphs";

export function createIndexedDbStore(options: IndexedDbStoreOptions = {}): ProjectStore {
  const databaseName = options.databaseName ?? "harf-studio";
  let opening: Promise<IDBDatabase> | undefined;

  function open(): Promise<IDBDatabase> {
    const forget = () => {
      opening = undefined;
    };
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = (options.factory ?? indexedDB).open(databaseName, DB_VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(MANIFESTS);
        request.result.createObjectStore(GLYPHS);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        // Let another tab upgrade or delete the database; the next call reopens it.
        db.onversionchange = () => {
          db.close();
          forget();
        };
        db.onclose = forget;
        resolve(db);
      };
    }).catch((cause: unknown) => {
      forget();
      throw cause;
    });
    return opening;
  }

  /** Resolves only once the transaction has committed. */
  async function transact<T>(
    mode: IDBTransactionMode,
    run: (manifests: IDBObjectStore, glyphs: IDBObjectStore) => () => T,
  ): Promise<T> {
    try {
      const db = await open();
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction([MANIFESTS, GLYPHS], mode, { durability: "strict" });
        tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
        try {
          const result = run(tx.objectStore(MANIFESTS), tx.objectStore(GLYPHS));
          tx.oncomplete = () => resolve(result());
        } catch (cause) {
          reject(cause);
          tx.abort();
        }
      });
    } catch (cause) {
      const name = cause instanceof Error || cause instanceof DOMException ? cause.name : "";
      if (name === "VersionError") {
        throw new ProjectError("unsupported_version", "projects were saved by a newer version", {
          cause,
        });
      }
      throw new ProjectError(
        "storage_failed",
        name === "QuotaExceededError" ? "browser storage is full" : "browser storage failed",
        { cause },
      );
    }
  }

  return {
    async list() {
      const stored = await transact("readonly", (manifests) => {
        const request = manifests.getAll() as IDBRequest<unknown[]>;
        return () => request.result;
      });
      return newestFirst(stored.map((m) => parseWith(parseProjectManifest, m)));
    },
    async load(id) {
      const stored = await transact("readonly", (manifests, glyphs) => {
        const manifest = manifests.get(id) as IDBRequest<ProjectManifest | undefined>;
        const records = glyphs.get(id) as IDBRequest<GlyphRecord[]>;
        return () => ({ manifest: manifest.result, glyphs: records.result });
      });
      if (stored.manifest === undefined) return undefined;
      return validateProject({ manifest: stored.manifest, glyphs: stored.glyphs });
    },
    async save(p) {
      const { manifest, glyphs } = validateProject(p);
      await transact("readwrite", (manifestStore, glyphStore) => {
        manifestStore.put(manifest, manifest.projectId);
        glyphStore.put(glyphs, manifest.projectId);
        return () => undefined;
      });
    },
    async remove(id) {
      await transact("readwrite", (manifests, glyphs) => {
        manifests.delete(id);
        glyphs.delete(id);
        return () => undefined;
      });
    },
  };
}
