import type { Editor, EditorState } from "@harf/editor";
import { useSyncExternalStore } from "react";
import type { Studio, StudioState } from "./studio.ts";

/** Re-renders only when the selected value changes, so select existing values, not new objects. */
export function useEditor<T>(editor: Editor, select: (state: EditorState) => T): T {
  return useSyncExternalStore(editor.subscribe, () => select(editor.getState()));
}

export function useStudio<T>(studio: Studio, select: (state: StudioState) => T): T {
  return useSyncExternalStore(studio.subscribe, () => select(studio.getState()));
}
