import type { CanvasStats, Editor, PenReadings } from "@harf/editor";
import { useEffect, useState } from "react";

const REFRESH_MS = 150;

interface Props {
  editor: Editor;
  stats: () => CanvasStats | undefined;
}

/** Live input readings, for checking a tablet and its driver. Nothing here affects the artwork. */
export function Diagnostics({ editor, stats }: Props) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<{
    pen: PenReadings | undefined;
    canvas: CanvasStats | undefined;
  }>();

  useEffect(() => {
    if (!open) return;
    const read = () => {
      const canvas = stats();
      setNow({ pen: editor.readings, canvas: canvas && { ...canvas } });
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => clearInterval(timer);
  }, [open, editor, stats]);

  const pen = now?.pen;
  const canvas = now?.canvas;
  const ms = (v: number | undefined) => (v === undefined ? "–" : `${v.toFixed(1)} ms`);
  const rows: [string, string][] = [
    ["Pointer", pen?.pointerType || "–"],
    ["Pressure", pen ? pen.pressure.toFixed(3) : "–"],
    ["Tilt X, Y", pen ? `${pen.tiltX}°, ${pen.tiltY}°` : "–"],
    ["Coalesced samples", pen ? String(pen.coalesced) : "–"],
    ["Event rate", pen ? `${Math.round(pen.eventRate)} per second` : "–"],
    ["Frame time (stroke)", ms(canvas?.frameMs)],
    ["Draw time", ms(canvas?.drawMs)],
  ];
  return (
    <details
      className="section"
      data-testid="pen-diagnostics"
      open={open}
      onToggle={(ev) => setOpen(ev.currentTarget.open)}
    >
      <summary>Pen diagnostics</summary>
      <dl className="readings">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="quiet note">
        Pressure and tilt are recorded with each stroke but never change its width. Once a pen has
        been used, touch moves the canvas instead of drawing.
      </p>
    </details>
  );
}
