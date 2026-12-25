import type { GlyphRecord, GlyphStatus } from "@harf/domain";

/** The undoable part of a glyph. Values are immutable and shared between entries. */
export type GlyphContent = Pick<GlyphRecord, "strokes" | "metrics" | "anchors">;

interface Command {
  label: string;
  before: GlyphContent;
  after: GlyphContent;
  /** Consecutive commands with the same key collapse into one undo step. */
  mergeKey: string | undefined;
}

const contentOf = (g: GlyphRecord): GlyphContent => ({
  strokes: g.strokes,
  metrics: g.metrics,
  anchors: g.anchors,
});

/**
 * Artwork changes never keep an approval, and undo does not bring one back:
 * the reviewed revision is gone either way.
 */
function statusAfterChange(status: GlyphStatus, content: GlyphContent): GlyphStatus {
  if (status === "approved" || status === "needs_review") return "needs_review";
  return content.strokes.length > 0 ? "draft" : "not_started";
}

/** One glyph with its undo history. The revision only ever goes up. */
export class GlyphDocument {
  #glyph: GlyphRecord;
  #undo: Command[] = [];
  #redo: Command[] = [];

  constructor(glyph: GlyphRecord) {
    this.#glyph = glyph;
  }

  get glyph(): GlyphRecord {
    return this.#glyph;
  }

  get undoLabel(): string | undefined {
    return this.#undo.at(-1)?.label;
  }

  get redoLabel(): string | undefined {
    return this.#redo.at(-1)?.label;
  }

  apply(label: string, change: Partial<GlyphContent>, mergeKey?: string): void {
    const before = contentOf(this.#glyph);
    const after = { ...before, ...change };
    const last = this.#undo.at(-1);
    if (last && mergeKey !== undefined && last.mergeKey === mergeKey) last.after = after;
    else this.#undo.push({ label, before, after, mergeKey });
    this.#redo = [];
    this.#set(after);
  }

  undo(): boolean {
    const command = this.#undo.pop();
    if (!command) return false;
    // A later edit must not merge into a step the user has already stepped past.
    command.mergeKey = undefined;
    const previous = this.#undo.at(-1);
    if (previous) previous.mergeKey = undefined;
    this.#redo.push(command);
    this.#set(command.before);
    return true;
  }

  redo(): boolean {
    const command = this.#redo.pop();
    if (!command) return false;
    this.#undo.push(command);
    this.#set(command.after);
    return true;
  }

  /** Workflow state is not artwork: no new revision and no undo step. */
  setStatus(status: GlyphStatus): void {
    this.#glyph = { ...this.#glyph, status };
  }

  #set(content: GlyphContent): void {
    this.#glyph = {
      ...this.#glyph,
      ...content,
      status: statusAfterChange(this.#glyph.status, content),
      revision: this.#glyph.revision + 1,
    };
  }
}
