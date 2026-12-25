import { attachCanvas, type CanvasHandle, type Editor, type Theme } from "@harf/editor";
import { useEffect, useRef } from "react";
import { useEditor } from "../hooks.ts";
import { glyphLabel } from "../practice.ts";

/** The canvas palette lives in styles.css with every other colour. */
function readTheme(element: Element): Theme {
  const style = getComputedStyle(element);
  const color = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    desk: color("desk"),
    sheet: color("sheet"),
    ink: color("ink"),
    inkPale: color("ink-pale"),
    guide: color("guide"),
    guideStrong: color("guide-strong"),
    label: color("quiet"),
    accent: color("accent"),
    danger: color("danger"),
  };
}

interface Props {
  editor: Editor;
  isPanKeyHeld: () => boolean;
  onHandle: (handle: CanvasHandle | undefined) => void;
}

export function CanvasView({ editor, isPanKeyHeld, onHandle }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tool = useEditor(editor, (s) => s.tool);
  const glyph = useEditor(editor, (s) => s.glyph);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const handle = attachCanvas(canvas, editor, readTheme(canvas), isPanKeyHeld);
    onHandle(handle);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const recolor = () => handle.setTheme(readTheme(canvas));
    scheme.addEventListener("change", recolor);
    return () => {
      scheme.removeEventListener("change", recolor);
      handle.detach();
      onHandle(undefined);
    };
  }, [editor, isPanKeyHeld, onHandle]);

  const count = glyph.strokes.length;
  return (
    <canvas
      ref={ref}
      data-testid="canvas"
      data-tool={tool}
      tabIndex={0}
      role="application"
      aria-label={`Drawing canvas, ${glyphLabel(glyph.glyphKey)}, ${count} ${count === 1 ? "stroke" : "strokes"}`}
    />
  );
}
