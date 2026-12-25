import type { CanvasHandle } from "@harf/editor";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SaveState } from "./autosave.ts";
import { CanvasView } from "./components/CanvasView.tsx";
import { Diagnostics } from "./components/Diagnostics.tsx";
import { GlyphList } from "./components/GlyphList.tsx";
import { Icon, type IconName } from "./components/icons.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { NumberField } from "./components/NumberField.tsx";
import { useEditor, useStudio } from "./hooks.ts";
import { handleKey, MODES, newMergeKey, SHORTCUTS, TOOLS, ZOOM_STEP } from "./shortcuts.ts";
import type { OutputFile, Studio } from "./studio.ts";

function download(file: OutputFile | undefined): void {
  if (!file) return;
  const url = URL.createObjectURL(new Blob([file.data], { type: file.type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function IconButton(props: {
  icon: IconName;
  label: string;
  hint?: string;
  testId?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      data-testid={props.testId}
      aria-label={props.label}
      aria-pressed={props.pressed}
      title={props.hint ? `${props.label} (${props.hint})` : props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Icon name={props.icon} />
    </button>
  );
}

const SAVE_LABELS: Record<SaveState["kind"], string> = {
  saved: "Saved on this device",
  dirty: "Unsaved changes",
  saving: "Saving…",
  error: "Not saved",
};

function SaveStatus({ studio }: { studio: Studio }) {
  const save = useStudio(studio, (s) => s.save);
  return (
    <div className="save">
      <span
        data-testid="save-state"
        data-state={save.kind}
        title={save.kind === "error" ? save.message : undefined}
      >
        {SAVE_LABELS[save.kind]}
      </span>
      {save.kind === "error" && (
        <>
          <span role="alert" className="visually-hidden">
            Your latest changes are not saved: {save.message}
          </span>
          <button type="button" onClick={() => studio.retrySave()}>
            Try again
          </button>
        </>
      )}
    </div>
  );
}

function ProjectName({ studio }: { studio: Studio }) {
  const projects = useStudio(studio, (s) => s.projects);
  const current = useStudio(studio, (s) => s.project.manifest);
  if (projects.length < 2) return <h1 className="project-name">{current.name}</h1>;
  return (
    <select
      className="project-name"
      aria-label="Project"
      value={current.projectId}
      onChange={(ev) => void studio.openProject(ev.target.value)}
    >
      {projects.map((p) => (
        <option key={p.projectId} value={p.projectId}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

function NibControl({ studio }: { studio: Studio }) {
  const editor = useStudio(studio, (s) => s.editor);
  const upm = useStudio(studio, (s) => s.project.manifest.unitsPerEm);
  const nib = useEditor(editor, (s) => s.nib);
  const selectedId = useEditor(editor, (s) => s.selection?.strokeId);
  const strokes = useEditor(editor, (s) => s.glyph.strokes);
  const selected = strokes.find((s) => s.id === selectedId);
  const width = (selected?.nib ?? nib).width;
  const mergeKey = useRef("");
  const startMerge = () => {
    mergeKey.current = newMergeKey("nib");
  };
  return (
    <div className="nib" role="group" aria-label="Nib">
      <NumberField
        // A half-typed width must not carry over from one stroke to another.
        key={selectedId ?? "new"}
        label={selected ? "Stroke nib" : "Nib"}
        testId="nib-width"
        value={width}
        min={1}
        max={upm}
        onChange={(w, key) => studio.setNibWidth(w, key)}
      />
      <input
        type="range"
        aria-label={selected ? "Nib width of the selected stroke" : "Nib width for new strokes"}
        min={Math.round(upm * 0.01)}
        max={Math.round(upm * 0.2)}
        value={width}
        onPointerDown={startMerge}
        onFocus={startMerge}
        onChange={(ev) => studio.setNibWidth(Number(ev.target.value), mergeKey.current)}
      />
    </div>
  );
}

function NoticeBar({ studio }: { studio: Studio }) {
  const notice = useStudio(studio, (s) => s.notice);
  useEffect(() => {
    if (notice?.kind !== "info") return;
    const timer = setTimeout(() => studio.notify(undefined), 7000);
    return () => clearTimeout(timer);
  }, [notice, studio]);
  if (!notice) return null;
  return (
    <div className="notice" data-kind={notice.kind}>
      <span role={notice.kind === "error" ? "alert" : "status"}>{notice.text}</span>
      <IconButton icon="close" label="Dismiss" onClick={() => studio.notify(undefined)} />
    </div>
  );
}

export function App({ studio }: { studio: Studio }) {
  const editor = useStudio(studio, (s) => s.editor);
  const tool = useEditor(editor, (s) => s.tool);
  const mode = useEditor(editor, (s) => s.mode);
  const scale = useEditor(editor, (s) => s.view.scale);
  const undoLabel = useEditor(editor, (s) => s.undoLabel);
  const redoLabel = useEditor(editor, (s) => s.redoLabel);
  const strokeCount = useEditor(editor, (s) => s.glyph.strokes.length);

  // Narrow tablets start with the canvas; the panels are one tap away.
  const [showGlyphs, setShowGlyphs] = useState(() => window.innerWidth >= 900);
  const [showDetails, setShowDetails] = useState(() => window.innerWidth >= 1200);
  const [panning, setPanning] = useState(false);
  const panKey = useRef(false);
  const canvas = useRef<CanvasHandle>(undefined);
  const help = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);

  const isPanKeyHeld = useCallback(() => panKey.current, []);
  const onHandle = useCallback((h: CanvasHandle | undefined) => {
    canvas.current = h;
  }, []);
  const stats = useCallback(() => canvas.current?.stats, []);

  useEffect(() => {
    const holdPan = (held: boolean) => {
      panKey.current = held;
      setPanning(held);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target instanceof Element ? ev.target : undefined;
      if (ev.key === " " && !target?.closest("button, input, select, summary, dialog")) {
        holdPan(true);
        ev.preventDefault();
      } else if (handleKey(ev, studio, () => help.current?.showModal())) ev.preventDefault();
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.key === " ") holdPan(false);
    };
    const onBlur = () => holdPan(false);
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      if (studio.getState().save.kind !== "saved") ev.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [studio]);

  const importFile = async (input: HTMLInputElement) => {
    const chosen = input.files?.[0];
    if (!chosen) return;
    await studio.importProject(chosen);
    // Lets the same file be chosen again.
    input.value = "";
  };

  return (
    <div className="app">
      <header className="top">
        <div className="identity">
          <span className="product">Harf Studio</span>
          <ProjectName studio={studio} />
        </div>
        <SaveStatus studio={studio} />
        <div className="top-tools">
          <IconButton
            icon="undo"
            testId="undo"
            label={undoLabel ? `Undo ${undoLabel.toLowerCase()}` : "Undo"}
            hint="Ctrl Z"
            disabled={!undoLabel}
            onClick={() => editor.undo()}
          />
          <IconButton
            icon="redo"
            testId="redo"
            label={redoLabel ? `Redo ${redoLabel.toLowerCase()}` : "Redo"}
            hint="Ctrl Shift Z"
            disabled={!redoLabel}
            onClick={() => editor.redo()}
          />
          <NibControl studio={studio} />
        </div>
        <div className="top-end">
          <input
            ref={file}
            type="file"
            className="visually-hidden"
            data-testid="import-project"
            aria-label="Import a .mushafstudio project"
            accept=".mushafstudio"
            tabIndex={-1}
            onChange={(ev) => void importFile(ev.currentTarget)}
          />
          <button type="button" onClick={() => file.current?.click()}>
            Import
          </button>
          <button
            type="button"
            data-testid="export-project"
            onClick={() => void studio.exportProject().then(download)}
          >
            Export
          </button>
          <IconButton
            icon="glyphs"
            label="Glyph list"
            pressed={showGlyphs}
            onClick={() => setShowGlyphs(!showGlyphs)}
          />
          <IconButton
            icon="details"
            label="Glyph details"
            pressed={showDetails}
            onClick={() => setShowDetails(!showDetails)}
          />
        </div>
      </header>

      <div className="body">
        <nav className="panel glyph-panel" aria-label="Glyphs" hidden={!showGlyphs}>
          <GlyphList studio={studio} editor={editor} />
        </nav>
        <main className="stage" data-panning={panning || undefined}>
          <CanvasView editor={editor} isPanKeyHeld={isPanKeyHeld} onHandle={onHandle} />
          <div className="tools" role="group" aria-label="Tools">
            {TOOLS.map((t) => (
              <IconButton
                key={t.tool}
                icon={t.tool}
                label={t.label}
                hint={t.key}
                testId={`tool-${t.tool}`}
                pressed={tool === t.tool}
                onClick={() => editor.setTool(t.tool)}
              />
            ))}
          </div>
          <NoticeBar studio={studio} />
          <footer className="bottom">
            <div className="modes" role="group" aria-label="View">
              {MODES.map((m) => (
                <button
                  key={m.mode}
                  type="button"
                  aria-pressed={mode === m.mode}
                  title={`${m.label} (${m.key})`}
                  onClick={() => editor.setMode(m.mode)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="quiet count">
              <span data-testid="stroke-count">{strokeCount}</span>{" "}
              {strokeCount === 1 ? "stroke" : "strokes"}
            </span>
            <div className="zoom" role="group" aria-label="Zoom">
              <IconButton
                icon="minus"
                testId="zoom-out"
                label="Zoom out"
                hint="−"
                onClick={() => editor.zoom(1 / ZOOM_STEP)}
              />
              <output className="quiet">{Math.round(scale * 100)}%</output>
              <IconButton
                icon="plus"
                testId="zoom-in"
                label="Zoom in"
                hint="+"
                onClick={() => editor.zoom(ZOOM_STEP)}
              />
              <IconButton
                icon="fit"
                testId="zoom-fit"
                label="Fit glyph"
                hint="0"
                onClick={() => editor.fit()}
              />
            </div>
          </footer>
        </main>
        <aside className="panel details-panel" aria-label="Glyph details" hidden={!showDetails}>
          <Inspector editor={editor} onExportSvg={() => download(studio.exportGlyphSvg())} />
          <Diagnostics editor={editor} stats={stats} />
          <button type="button" className="help-link" onClick={() => help.current?.showModal()}>
            Keyboard shortcuts
          </button>
        </aside>
      </div>

      <dialog ref={help} aria-labelledby="help-title">
        <h2 id="help-title">Keyboard shortcuts</h2>
        <dl className="shortcuts">
          {SHORTCUTS.map(([keys, action]) => (
            <div key={keys}>
              <dt>{keys}</dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>
        <form method="dialog">
          <button type="submit">Close</button>
        </form>
      </dialog>
    </div>
  );
}
