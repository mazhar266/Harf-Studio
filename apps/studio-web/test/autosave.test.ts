import { expect, test } from "vitest";
import { Autosaver, type SaveState } from "../src/autosave.ts";

function setup() {
  const writes: { resolve: () => void; reject: (e: Error) => void }[] = [];
  const states: SaveState["kind"][] = [];
  const saver = new Autosaver(
    () => new Promise<void>((resolve, reject) => writes.push({ resolve, reject })),
    (s) => states.push(s.kind),
  );
  return { writes, states, saver };
}
const settle = () => new Promise((r) => setTimeout(r));

test("a change made during a write is written too before 'saved' is shown", async () => {
  const { writes, states, saver } = setup();
  saver.changed();
  saver.changed();
  saver.changed();
  expect(writes).toHaveLength(1);
  writes[0]!.resolve();
  await settle();
  expect(writes).toHaveLength(2);
  expect(states).not.toContain("saved");
  writes[1]!.resolve();
  await saver.flush();
  expect(saver.state.kind).toBe("saved");
});

test("a failed write is reported, and can be retried", async () => {
  const { writes, saver } = setup();
  saver.changed();
  writes[0]!.reject(new Error("disk full"));
  await settle();
  expect(saver.state).toEqual({ kind: "error", message: "disk full" });
  void saver.flush();
  writes[1]!.resolve();
  await settle();
  expect(saver.state.kind).toBe("saved");
});

test("a change made the moment a write finishes is still written", async () => {
  let writes = 0;
  const saver = new Autosaver(
    async () => void writes++,
    (s) => {
      if (s.kind === "saved" && writes === 1) saver.changed();
    },
  );
  saver.changed();
  await settle();
  expect(writes).toBe(2);
  expect(saver.state.kind).toBe("saved");
});
