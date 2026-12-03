import { promises as fs } from "node:fs";
import path from "node:path";
import type { EngineSnapshot } from "@screentime-guardian/shared-core";

export interface PersistedState {
  engine: EngineSnapshot | null;
  widget: { corner: string; scale: number; x?: number; y?: number };
}

export interface StateStore {
  load(): Promise<PersistedState | null>;
  save(state: PersistedState): Promise<void>;
}

/** Atomic JSON file store (write temp + rename) so a crash never corrupts state. */
export class FileStateStore implements StateStore {
  constructor(private readonly file: string) {}

  async load(): Promise<PersistedState | null> {
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw) as PersistedState;
      if (!parsed || typeof parsed !== "object") return null;
      return parsed;
    } catch {
      return null; // missing or corrupt -> start fresh
    }
  }

  async save(state: PersistedState): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state), "utf8");
    await fs.rename(tmp, this.file);
  }
}

export class MemoryStateStore implements StateStore {
  constructor(public data: PersistedState | null = null) {}
  async load() {
    return this.data;
  }
  async save(state: PersistedState) {
    this.data = structuredClone(state);
  }
}
