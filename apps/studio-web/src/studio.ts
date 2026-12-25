import type { GlyphRecord, Project, ProjectManifest } from "@harf/domain";
import { defaultGuides, Editor } from "@harf/editor";
import { packProject, type ProjectStore, unpackProject } from "@harf/project";
import { Autosaver, type SaveState } from "./autosave.ts";
import { createPracticeProject } from "./practice.ts";
import { glyphToSvg } from "./svg.ts";

export interface Notice {
  kind: "error" | "info";
  text: string;
}

export interface StudioState {
  project: Project;
  editor: Editor;
  save: SaveState;
  /** Everything on this device, for switching between projects. */
  projects: ProjectManifest[];
  notice: Notice | undefined;
}

export interface OutputFile {
  name: string;
  type: string;
  data: Uint8Array<ArrayBuffer> | string;
}

const LAST_PROJECT = "harf:last-project";
const LAST_GLYPH = "harf:last-glyph";

// Remembering the last view is a convenience; storage may be blocked.
function recall(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}
function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The project opens at its first glyph next time.
  }
}

const fileName = (s: string) =>
  s.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[.-]+/, "") || "untitled";

/** One open project: the editor, its autosave, and moving projects in and out. */
export class Studio {
  #state: StudioState;
  #saver: Autosaver;
  #listeners = new Set<() => void>();
  #releaseLock: (() => void) | undefined;

  private constructor(
    private readonly store: ProjectStore,
    project: Project,
    projects: ProjectManifest[],
  ) {
    this.#saver = this.#createSaver();
    this.#state = {
      project,
      editor: this.#createEditor(project),
      save: this.#saver.state,
      projects,
      notice: undefined,
    };
    remember(LAST_PROJECT, project.manifest.projectId);
    this.#warnIfOpenElsewhere(project.manifest.projectId);
  }

  /**
   * Opens the project used last, or a new practice project on a device without
   * any. Rejects if existing work cannot be read, rather than starting afresh.
   */
  static async open(store: ProjectStore): Promise<Studio> {
    const projects = await store.list();
    const last = recall(LAST_PROJECT);
    const manifest = projects.find((p) => p.projectId === last) ?? projects[0];
    if (!manifest) {
      const project = createPracticeProject();
      const studio = new Studio(store, project, [project.manifest]);
      studio.#saver.changed();
      return studio;
    }
    const project = await store.load(manifest.projectId);
    if (!project)
      throw new Error(`The project "${manifest.name}" is listed but its data is missing.`);
    return new Studio(store, project, projects);
  }

  getState = (): StudioState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  openGlyph(glyphKey: string): void {
    const glyph = this.#state.project.glyphs.find((g) => g.glyphKey === glyphKey);
    if (!glyph) return;
    this.#state.editor.openGlyph(glyph);
    remember(LAST_GLYPH, this.#state.editor.getState().glyph.glyphKey);
  }

  /** Sets the nib of the selected stroke, or else the project's nib for new strokes. */
  setNibWidth(width: number, mergeKey?: string): void {
    const { editor, project } = this.#state;
    editor.setNibWidth(width, mergeKey);
    const { nib } = editor.getState();
    if (nib !== project.manifest.defaultNib) {
      this.#change({ ...project, manifest: { ...project.manifest, defaultNib: nib } });
    }
  }

  retrySave(): void {
    void this.#saver.flush();
  }

  notify(notice: Notice | undefined): void {
    this.#update({ notice });
  }

  async exportProject(): Promise<OutputFile | undefined> {
    const { project } = this.#state;
    try {
      const data = new Uint8Array(await packProject(project));
      const name = `${fileName(project.manifest.name)}.mushafstudio`;
      return { name, type: "application/zip", data };
    } catch (error) {
      this.#fail("The project could not be exported", error);
      return undefined;
    }
  }

  exportGlyphSvg(): OutputFile | undefined {
    const { glyph } = this.#state.editor.getState();
    try {
      const data = glyphToSvg(glyph, this.#state.editor.guides);
      return { name: `${fileName(glyph.glyphKey)}.svg`, type: "image/svg+xml", data };
    } catch (error) {
      this.#fail("The glyph could not be exported", error);
      return undefined;
    }
  }

  /**
   * Opens an archive. A project already on this device is never overwritten:
   * a differing version is added beside it as a copy.
   */
  async importProject(file: Blob): Promise<void> {
    try {
      let imported = await unpackProject(new Uint8Array(await file.arrayBuffer()));
      if (imported.glyphs.length === 0) throw new Error("The file contains no glyphs.");
      await this.#saver.flush();
      const existing = await this.store.load(imported.manifest.projectId);
      let text = `Opened "${imported.manifest.name}".`;
      if (existing && !sameVersion(existing, imported)) {
        const name = `${[...imported.manifest.name].slice(0, 180).join("")} (imported)`;
        imported = {
          ...imported,
          manifest: { ...imported.manifest, projectId: crypto.randomUUID(), name },
        };
        text = `Opened as "${name}". Your existing version of this project is unchanged.`;
      }
      if (!existing || imported.manifest.projectId !== existing.manifest.projectId) {
        await this.store.save(imported);
      }
      if (await this.#switchTo(imported)) this.notify({ kind: "info", text });
    } catch (error) {
      this.#fail("That file could not be imported. Your work is unchanged", error);
    }
  }

  async openProject(projectId: string): Promise<void> {
    if (projectId === this.#state.project.manifest.projectId) return;
    try {
      const project = await this.store.load(projectId);
      if (!project) throw new Error("It is no longer on this device.");
      await this.#switchTo(project);
    } catch (error) {
      this.#fail("The project could not be opened", error);
    }
  }

  async #switchTo(project: Project): Promise<boolean> {
    await this.#saver.flush();
    if (this.#saver.state.kind !== "saved" || this.#state.editor.busy) {
      throw new Error("The current project has unsaved changes. Export it first, or try again.");
    }
    const projects = await this.store.list();
    // Drawing may have resumed while the list was read.
    if (this.#saver.state.kind !== "saved") return this.#switchTo(project);
    this.#saver = this.#createSaver();
    this.#state.editor.onCommit = undefined;
    this.#update({
      project,
      editor: this.#createEditor(project),
      save: this.#saver.state,
      projects,
    });
    remember(LAST_PROJECT, project.manifest.projectId);
    this.#warnIfOpenElsewhere(project.manifest.projectId);
    return true;
  }

  /** Two tabs saving one project would overwrite each other's work, so say so. */
  #warnIfOpenElsewhere(projectId: string): void {
    this.#releaseLock?.();
    this.#releaseLock = undefined;
    if (!("locks" in navigator)) return;
    const hold = () =>
      new Promise<void>((release) => {
        this.#releaseLock = release;
      });
    // The wait lets a page that is being reloaded give up its lock first.
    navigator.locks
      .request(`harf:${projectId}`, { signal: AbortSignal.timeout(1500) }, hold)
      .catch(() => {
        if (this.#state.project.manifest.projectId !== projectId) return;
        const text =
          "This project is also open in another tab. Close one of them: the last to save replaces the other's work.";
        this.notify({ kind: "error", text });
      });
  }

  #createSaver(): Autosaver {
    return new Autosaver(
      () => this.store.save(this.#state.project),
      (save) => this.#update({ save }),
    );
  }

  #createEditor(project: Project): Editor {
    const last = recall(LAST_GLYPH);
    const glyph = project.glyphs.find((g) => g.glyphKey === last) ?? project.glyphs[0];
    if (!glyph) throw new Error(`The project "${project.manifest.name}" contains no glyphs.`);
    const editor = new Editor({
      glyph,
      guides: defaultGuides(project.manifest.unitsPerEm),
      nib: project.manifest.defaultNib,
    });
    editor.onCommit = (changed: GlyphRecord) => {
      const { project: current } = this.#state;
      const glyphs = current.glyphs.map((g) => (g.glyphKey === changed.glyphKey ? changed : g));
      this.#change({ ...current, glyphs });
    };
    editor.onNotice = (text) => this.notify({ kind: "info", text });
    return editor;
  }

  #change(project: Project): void {
    const manifest = { ...project.manifest, updatedAt: new Date().toISOString() };
    this.#update({ project: { ...project, manifest } });
    this.#saver.changed();
  }

  #fail(what: string, error: unknown): void {
    const why = error instanceof Error ? error.message : String(error);
    this.notify({ kind: "error", text: `${what}. (${why.replace(/\.$/, "")})` });
  }

  #update(change: Partial<StudioState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}

/** Every artwork change raises a revision and every change of any kind sets updatedAt. */
function sameVersion(a: Project, b: Project): boolean {
  return (
    a.manifest.updatedAt === b.manifest.updatedAt &&
    a.glyphs.length === b.glyphs.length &&
    a.glyphs.every((g) =>
      b.glyphs.some((h) => h.glyphKey === g.glyphKey && h.revision === g.revision),
    )
  );
}
