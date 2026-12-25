import { useRef, useState } from "react";
import { newMergeKey } from "../shortcuts.ts";

interface Props {
  label: string;
  value: number;
  /** Values typed in one visit to the field share a merge key, so they undo together. */
  onChange: (value: number, mergeKey: string) => void;
  min?: number;
  max?: number;
  testId?: string;
}

/** Far beyond any glyph, and well inside what a project file can store. */
const LARGEST = 100_000;

/** Applies each valid value as it is typed; anything else is marked and never applied. */
export function NumberField(props: Props) {
  const { label, value, onChange, min = -LARGEST, max = LARGEST } = props;
  const [draft, setDraft] = useState<string>();
  const mergeKey = useRef("");
  const parse = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
  const valid = (n: number) => n >= min && n <= max;
  const invalid = draft !== undefined && !valid(parse(draft));
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        data-testid={props.testId}
        value={draft ?? String(Math.round(value * 10) / 10)}
        min={min}
        max={max}
        aria-invalid={invalid || undefined}
        onFocus={() => {
          mergeKey.current = newMergeKey(label);
        }}
        onChange={(ev) => {
          setDraft(ev.target.value);
          const n = parse(ev.target.value);
          if (valid(n) && n !== value) onChange(n, mergeKey.current);
        }}
        onBlur={() => setDraft(undefined)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") setDraft(undefined);
        }}
      />
    </label>
  );
}
