import type { GlyphRecord, GlyphStatus } from "@harf/domain";
import { type Editor, glyphFrame, glyphOutline, type Guides } from "@harf/editor";
import { outlineToSvgPath } from "@harf/geometry";
import { type KeyboardEvent, memo, useCallback, useDeferredValue } from "react";
import { useEditor, useStudio } from "../hooks.ts";
import { glyphHint, glyphLabel } from "../practice.ts";
import type { Studio } from "../studio.ts";

export const STATUS_LABELS: Record<GlyphStatus, string> = {
  not_started: "Not started",
  draft: "Draft",
  needs_review: "Needs review",
  approved: "Approved",
};

function Thumbnail({ glyph, guides }: { glyph: GlyphRecord; guides: Guides }) {
  if (glyph.strokes.length === 0) {
    return (
      <span className="hint" lang="ar" aria-hidden="true">
        {glyphHint(glyph.glyphKey)}
      </span>
    );
  }
  const f = glyphFrame(glyph, guides);
  return (
    <svg
      className="thumbnail"
      viewBox={`${f.minX} ${-f.maxY} ${f.maxX - f.minX} ${f.maxY - f.minY}`}
      aria-hidden="true"
    >
      <path transform="scale(1 -1)" d={outlineToSvgPath(glyphOutline(glyph.strokes).outline)} />
    </svg>
  );
}

const Item = memo(function Item(props: {
  glyph: GlyphRecord;
  guides: Guides;
  current: boolean;
  onOpen: (key: string) => void;
}) {
  const { glyph, guides, current } = props;
  return (
    <li>
      <button
        type="button"
        className="glyph"
        data-testid="glyph-item"
        data-glyph-key={glyph.glyphKey}
        aria-current={current || undefined}
        tabIndex={current ? 0 : -1}
        onClick={() => props.onOpen(glyph.glyphKey)}
      >
        <Thumbnail glyph={glyph} guides={guides} />
        <span className="glyph-name">{glyphLabel(glyph.glyphKey)}</span>
        <span className="glyph-status" data-status={glyph.status}>
          {STATUS_LABELS[glyph.status]}
        </span>
      </button>
    </li>
  );
});

/** Arrow keys move focus through the grid; Enter or Space opens the focused glyph. */
function moveFocus(ev: KeyboardEvent<HTMLUListElement>): void {
  const items = [...ev.currentTarget.querySelectorAll<HTMLElement>("button")];
  const at = items.indexOf(ev.target as HTMLElement);
  if (at < 0) return;
  const columns = getComputedStyle(ev.currentTarget).gridTemplateColumns.split(" ").length;
  const to = {
    ArrowLeft: at - 1,
    ArrowRight: at + 1,
    ArrowUp: at - columns,
    ArrowDown: at + columns,
    Home: 0,
    End: items.length - 1,
  }[ev.key];
  if (to === undefined) return;
  ev.preventDefault();
  items[to]?.focus();
}

export function GlyphList({ studio, editor }: { studio: Studio; editor: Editor }) {
  const project = useStudio(studio, (s) => s.project);
  const currentKey = useEditor(editor, (s) => s.glyph.glyphKey);
  const open = useCallback((key: string) => studio.openGlyph(key), [studio]);
  // Thumbnails may lag behind the pen; the canvas may not.
  const glyphs = useDeferredValue(project.glyphs);
  const practice = project.manifest.sourceId === "synthetic";
  const drawn = glyphs.filter((g) => g.strokes.length > 0).length;
  return (
    <>
      <header className="panel-heading">
        <h2>{practice ? "Practice glyphs" : "Glyphs"}</h2>
        <span className="quiet">
          {drawn} of {glyphs.length} drawn
        </span>
      </header>
      {practice && (
        <p className="quiet note">Generic letters and marks for trying the pen. Not Mushaf text.</p>
      )}
      <ul className="glyph-grid" data-testid="glyph-list" data-arrow-keys onKeyDown={moveFocus}>
        {glyphs.map((glyph) => (
          <Item
            key={glyph.glyphKey}
            glyph={glyph}
            guides={editor.guides}
            current={glyph.glyphKey === currentKey}
            onOpen={open}
          />
        ))}
      </ul>
    </>
  );
}
