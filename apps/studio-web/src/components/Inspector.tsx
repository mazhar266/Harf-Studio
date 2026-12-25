import { type Anchor, type GlyphStatus, LIMITS } from "@harf/domain";
import { type Editor, glyphOutline, nodesOf, outlineBounds } from "@harf/editor";
import { useDeferredValue, useMemo, useState } from "react";
import { useEditor } from "../hooks.ts";
import { glyphLabel } from "../practice.ts";
import { STATUS_LABELS } from "./GlyphList.tsx";
import { Icon } from "./icons.tsx";
import { NumberField } from "./NumberField.tsx";

const round = (n: number) => Math.round(n * 10) / 10;

function GlyphSection({ editor, onExportSvg }: { editor: Editor; onExportSvg: () => void }) {
  const glyph = useEditor(editor, (s) => s.glyph);
  return (
    <section className="section">
      <h2>{glyphLabel(glyph.glyphKey)}</h2>
      <p className="quiet key">{glyph.glyphKey}</p>
      <label className="field">
        <span>Status</span>
        <select
          value={glyph.status}
          onChange={(ev) => editor.setStatus(ev.target.value as GlyphStatus)}
        >
          {(Object.keys(STATUS_LABELS) as GlyphStatus[]).map((s) => (
            // Approval is recorded by a reviewer, not chosen while drawing.
            <option key={s} value={s} disabled={s === "approved"}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="wide"
        disabled={glyph.strokes.length === 0}
        onClick={onExportSvg}
      >
        Export glyph as SVG
      </button>
    </section>
  );
}

function MetricsSection({ editor }: { editor: Editor }) {
  const advance = useEditor(editor, (s) => s.glyph.metrics.advanceWidth);
  const strokes = useDeferredValue(useEditor(editor, (s) => s.glyph.strokes));
  const { bounds, diagnostics } = useMemo(() => {
    const result = glyphOutline(strokes);
    return { bounds: outlineBounds(result.outline), diagnostics: result.diagnostics };
  }, [strokes]);
  return (
    <>
      <section className="section">
        <h3>Metrics</h3>
        <NumberField
          label="Advance"
          value={advance}
          min={0}
          onChange={(v, key) => editor.setAdvanceWidth(v, key)}
        />
        <dl className="readings">
          <div>
            <dt>Left bearing</dt>
            <dd>{bounds ? round(bounds.minX) : "–"}</dd>
          </div>
          <div>
            <dt>Right bearing</dt>
            <dd>{bounds ? round(advance - bounds.maxX) : "–"}</dd>
          </div>
        </dl>
      </section>
      {diagnostics.length > 0 && (
        <section className="section">
          <h3>Outline checks</h3>
          <ul className="checks">
            {diagnostics.map((d, i) => (
              <li key={i} data-severity={d.severity}>
                {d.message}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function AnchorName(props: { anchors: Anchor[]; index: number; onRename: (name: string) => void }) {
  const current = props.anchors[props.index]?.name ?? "";
  const [draft, setDraft] = useState<string>();
  const name = (draft ?? current).trim();
  const taken = props.anchors.some((a, i) => i !== props.index && a.name === name);
  const invalid = name === "" || taken;
  const finish = () => {
    if (!invalid && name !== current) props.onRename(name);
    setDraft(undefined);
  };
  return (
    <input
      type="text"
      aria-label={`Name of anchor ${props.index + 1}`}
      aria-invalid={invalid || undefined}
      title={taken ? "Another anchor has this name" : undefined}
      maxLength={LIMITS.anchorNameLength}
      value={draft ?? current}
      onChange={(ev) => setDraft(ev.target.value)}
      onBlur={finish}
      onKeyDown={(ev) => {
        if (ev.key === "Enter") finish();
      }}
    />
  );
}

function AnchorSection({ editor }: { editor: Editor }) {
  const anchors = useEditor(editor, (s) => s.glyph.anchors);
  const selected = useEditor(editor, (s) => s.anchor);
  const advance = useEditor(editor, (s) => s.glyph.metrics.advanceWidth);
  const change = (index: number, value: Partial<Anchor>, label: string, key?: string) =>
    editor.setAnchors(
      label,
      anchors.map((a, i) => (i === index ? { ...a, ...value } : a)),
      key,
    );
  const add = () => {
    let n = 1;
    while (anchors.some((a) => a.name === `anchor${n}`)) n++;
    editor.setAnchors("Add anchor", [
      ...anchors,
      { name: `anchor${n}`, x: Math.round(advance / 2), y: 0 },
    ]);
  };
  return (
    <section className="section">
      <div className="section-heading">
        <h3>Anchors</h3>
        <button type="button" disabled={anchors.length >= LIMITS.anchorsPerGlyph} onClick={add}>
          Add anchor
        </button>
      </div>
      {anchors.length === 0 && <p className="quiet">None yet.</p>}
      {anchors.map((a, i) => (
        <div
          key={i}
          className="anchor"
          role="group"
          aria-label={`Anchor ${a.name}`}
          data-selected={selected === i || undefined}
        >
          <AnchorName
            anchors={anchors}
            index={i}
            onRename={(name) => change(i, { name }, "Rename anchor")}
          />
          <button
            type="button"
            className="icon-button"
            aria-label={`Remove anchor ${a.name}`}
            onClick={() =>
              editor.setAnchors(
                "Remove anchor",
                anchors.filter((_, j) => j !== i),
              )
            }
          >
            <Icon name="close" />
          </button>
          <NumberField
            label="X"
            value={a.x}
            onChange={(x, key) => change(i, { x }, "Move anchor", key)}
          />
          <NumberField
            label="Y"
            value={a.y}
            onChange={(y, key) => change(i, { y }, "Move anchor", key)}
          />
        </div>
      ))}
    </section>
  );
}

function StrokeSection({ editor }: { editor: Editor }) {
  const strokes = useEditor(editor, (s) => s.glyph.strokes);
  const selection = useEditor(editor, (s) => s.selection);
  const stroke = strokes.find((s) => s.id === selection?.strokeId);
  const nodes = stroke ? nodesOf(stroke.centerline) : [];
  const point = editor.selectionPoint();

  const pick = (id: string) => {
    editor.setTool("select");
    editor.select(id === selection?.strokeId ? undefined : { strokeId: id });
  };
  return (
    <section className="section">
      <h3>Strokes</h3>
      {strokes.length === 0 && <p className="quiet">Draw on the canvas to begin.</p>}
      <ol className="strokes">
        {strokes.map((s, i) => (
          <li key={s.id}>
            <button type="button" aria-pressed={s.id === stroke?.id} onClick={() => pick(s.id)}>
              <span>Stroke {i + 1}</span>
              <span className="quiet">
                {s.edited ? "edited, " : ""}
                {s.samples.length} {s.samples.length === 1 ? "sample" : "samples"}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {stroke && (
        <div className="stroke-editor" role="group" aria-label="Selected stroke">
          <label className="field">
            <span>Point</span>
            <select
              value={selection?.handle ? "handle" : (selection?.node ?? "")}
              onChange={(ev) => {
                const v = ev.target.value;
                editor.select({ strokeId: stroke.id, ...(v === "" ? {} : { node: Number(v) }) });
              }}
            >
              <option value="">Whole stroke</option>
              {selection?.handle && <option value="handle">Handle</option>}
              {nodes.map((_, i) => (
                <option key={i} value={i}>
                  {i + 1} of {nodes.length}
                </option>
              ))}
            </select>
          </label>
          {point && (
            <div className="pair" key={JSON.stringify(selection)}>
              <NumberField
                label="X"
                value={point.x}
                onChange={(x, key) => editor.moveSelectionTo({ x, y: point.y }, key)}
              />
              <NumberField
                label="Y"
                value={point.y}
                onChange={(y, key) => editor.moveSelectionTo({ x: point.x, y }, key)}
              />
            </div>
          )}
          <button type="button" className="wide" onClick={() => editor.deleteSelection()}>
            Delete stroke
          </button>
        </div>
      )}
    </section>
  );
}

export function Inspector({ editor, onExportSvg }: { editor: Editor; onExportSvg: () => void }) {
  // Fields hold half-typed text, so they start fresh for each glyph.
  const glyphKey = useEditor(editor, (s) => s.glyph.glyphKey);
  return (
    <div key={glyphKey}>
      <GlyphSection editor={editor} onExportSvg={onExportSvg} />
      <MetricsSection editor={editor} />
      <AnchorSection editor={editor} />
      <StrokeSection editor={editor} />
    </div>
  );
}
