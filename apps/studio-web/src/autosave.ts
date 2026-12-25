export type SaveState =
  { kind: "saved" } | { kind: "dirty" } | { kind: "saving" } | { kind: "error"; message: string };

/**
 * Saves after every change, one write at a time. "saved" is only reported once
 * the write that includes the latest change has finished.
 */
export class Autosaver {
  #state: SaveState = { kind: "saved" };
  #changes = 0;
  #writing = false;
  #run: Promise<void> = Promise.resolve();

  constructor(
    private readonly write: () => Promise<void>,
    private readonly onState: (state: SaveState) => void,
  ) {}

  get state(): SaveState {
    return this.#state;
  }

  changed(): void {
    this.#changes++;
    this.#set({ kind: "dirty" });
    void this.flush();
  }

  /** Resolves when nothing is left to write, or when a write has failed. Never rejects. */
  flush(): Promise<void> {
    if (!this.#writing && this.#state.kind !== "saved") this.#run = this.#writeAll();
    return this.#run;
  }

  async #writeAll(): Promise<void> {
    this.#writing = true;
    for (;;) {
      const writing = this.#changes;
      this.#set({ kind: "saving" });
      try {
        await this.write();
      } catch (error) {
        this.#writing = false;
        this.#set({
          kind: "error",
          message: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      if (writing === this.#changes) {
        this.#writing = false;
        this.#set({ kind: "saved" });
        return;
      }
    }
  }

  #set(state: SaveState): void {
    this.#state = state;
    this.onState(state);
  }
}
