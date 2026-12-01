/*/Fabian Berisha/*/
import fs from "node:fs";
import path from "node:path";
import { seedState } from "./catalog.mjs";
export { seedState } from "./catalog.mjs";

export class JsonStore {
  constructor(file) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) this.write(seedState());
    const state = this.read();
    if ((state.schemaVersion || 1) < 6) {
      // Refresh the proposed catalog without rewriting confirmed receipt snapshots.
      state.menu = seedState().menu.map((item) => ({
        ...item,
        available:
          state.menu.find((old) => old.id === item.id)?.available ?? true,
      }));
      state.schemaVersion = 6;
      this.write(state);
    }
  }
  read() {
    return JSON.parse(fs.readFileSync(this.file, "utf8"));
  }
  write(state) {
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }
  transaction(operation) {
    // Synchronous read/check/write is indivisible in this one Node process.
    // A failed operation never writes its draft. Atomic rename avoids partial JSON.
    const draft = this.read();
    const result = operation(draft);
    if (result && typeof result.then === "function")
      throw new Error("Store transactions must be synchronous.");
    this.write(draft);
    return structuredClone(result);
  }
}
/*/Fabian Berisha/*/