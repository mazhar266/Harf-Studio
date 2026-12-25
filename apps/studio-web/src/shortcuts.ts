import type { Tool, ViewMode } from "@harf/editor";
import type { Studio } from "./studio.ts";

export const TOOLS: readonly { tool: Tool; label: string; key: string }[] = [
  { tool: "pen", label: "Pen", key: "P" },
  { tool: "select", label: "Select", key: "V" },
  { tool: "pan", label: "Pan", key: "H" },
  { tool: "erase", label: "Erase", key: "E" },
];

export const MODES: readonly { mode: ViewMode; label: string; key: string }[] = [
  { mode: "ink", label: "Ink", key: "1" },
  { mode: "outline", label: "Outline", key: "2" },
  { mode: "centerline", label: "Centerline", key: "3" },
];

/** Listed in the help dialog; `handleKey` below implements them. */
export const SHORTCUTS: readonly [keys: string, action: string][] = [
  ["P  V  H  E", "Pen, select, pan, erase"],
  ["Space (hold)", "Pan with any tool"],
  ["Ctrl/⌘ Z", "Undo"],
  ["Ctrl/⌘ Shift Z, Ctrl Y", "Redo"],
  ["1  2  3", "Ink, outline, centerline view"],
  ["+  −  0", "Zoom in, zoom out, fit"],
  ["Ctrl/⌘ wheel", "Zoom at the pointer"],
  ["[  ]", "Thinner or wider nib (Shift: by 10)"],
  ["Arrow keys", "Move the selection by 1 unit (Shift: by 10)"],
  ["Alt drag", "Move one handle without its opposite"],
  ["Delete", "Remove the selected stroke or anchor"],
  ["Page Up, Page Down", "Previous or next glyph"],
  ["Esc", "Cancel the gesture, or clear the selection"],
  ["?", "Show this list"],
];

export const ZOOM_STEP = 1.25;

let session = 0;
/** Groups one run of related small changes into a single undo step. */
export const newMergeKey = (what: string) => `${what}#${++session}`;

let nudge: { target: string; key: string; at: number } | undefined;
function nudgeKey(target: string): string {
  const now = performance.now();
  if (nudge?.target !== target || now - nudge.at > 800) {
    nudge = { target, key: newMergeKey(target), at: now };
  }
  nudge.at = now;
  return nudge.key;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};

/** Returns true when the key did something and its default should be prevented. */
export function handleKey(ev: KeyboardEvent, studio: Studio, showHelp: () => void): boolean {
  const { editor, project } = studio.getState();
  const target = ev.target instanceof Element ? ev.target : undefined;
  if (target?.closest("input, select, textarea, dialog")) return false;

  const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  if (ev.ctrlKey || ev.metaKey) {
    if (key === "z") {
      if (ev.shiftKey) editor.redo();
      else editor.undo();
    } else if (key === "y") editor.redo();
    else return false;
    return true;
  }
  if (ev.altKey) return false;

  const tool = TOOLS.find((t) => t.key.toLowerCase() === key);
  if (tool) {
    editor.setTool(tool.tool);
    return true;
  }
  const mode = MODES.find((m) => m.key === key);
  if (mode) {
    editor.setMode(mode.mode);
    return true;
  }
  const arrow = ARROWS[key];
  if (arrow) {
    const { selection, anchor, glyph } = editor.getState();
    if (target?.closest("[data-arrow-keys]") || (!selection && anchor === undefined)) return false;
    const step = ev.shiftKey ? 10 : 1;
    const what = JSON.stringify([glyph.glyphKey, selection, anchor]);
    editor.nudge(arrow[0] * step, arrow[1] * step, nudgeKey(what));
    return true;
  }

  switch (key) {
    case "+":
    case "=":
      editor.zoom(ZOOM_STEP);
      return true;
    case "-":
      editor.zoom(1 / ZOOM_STEP);
      return true;
    case "0":
      editor.fit();
      return true;
    case "[":
    case "]":
    case "{":
    case "}": {
      const width = editor.selectedStroke?.nib.width ?? editor.getState().nib.width;
      const step = (ev.shiftKey ? 10 : 1) * (key === "[" || key === "{" ? -1 : 1);
      const next = Math.min(project.manifest.unitsPerEm, Math.max(1, width + step));
      studio.setNibWidth(next, nudgeKey(`nib ${editor.selectedStroke?.id}`));
      return true;
    }
    case "Delete":
    case "Backspace":
      editor.deleteSelection();
      return true;
    case "Escape":
      editor.escape();
      return true;
    case "PageUp":
    case "PageDown": {
      const at = project.glyphs.findIndex((g) => g.glyphKey === editor.getState().glyph.glyphKey);
      const next = project.glyphs[at + (key === "PageUp" ? -1 : 1)];
      if (next) studio.openGlyph(next.glyphKey);
      return true;
    }
    case "?":
      showHelp();
      return true;
    default:
      return false;
  }
}
