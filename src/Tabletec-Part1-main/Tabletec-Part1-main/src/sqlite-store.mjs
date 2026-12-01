/*/Fabian Berisha/*/
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { seedState } from "./catalog.mjs";

// Store contract: read() returns an owned snapshot; transaction(fn) commits
// synchronously or rolls back. A single aggregate keeps this five-table demo small.
export class SqliteStore {
  constructor(file, { importFrom } = {}) {
    if (file !== ":memory:")
      fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA busy_timeout = 5000");
    try {
      this.db.exec("BEGIN IMMEDIATE");
      this.db.exec(
        "CREATE TABLE IF NOT EXISTS restaurant_state (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL CHECK (json_valid(payload)))",
      );
      if (
        !this.db.prepare("SELECT id FROM restaurant_state WHERE id = 1").get()
      ) {
        let state = seedState();
        if (importFrom && fs.existsSync(importFrom)) {
          state = JSON.parse(fs.readFileSync(importFrom, "utf8"));
          if (
            !Array.isArray(state.bookings) ||
            !Array.isArray(state.tables) ||
            !Array.isArray(state.menu)
          )
            throw new Error(
              "Invalid legacy state; original file was not changed.",
            );
          if ((state.schemaVersion || 1) < 6) {
            state.menu = seedState().menu.map((item) => ({
              ...item,
              available:
                state.menu.find((old) => old.id === item.id)?.available ?? true,
            }));
            state.schemaVersion = 6;
          }
        }
        this.db
          .prepare("INSERT INTO restaurant_state (id, payload) VALUES (1, ?)")
          .run(JSON.stringify(state));
      }
      this.db.exec("COMMIT");
      if (file !== ":memory:") fs.chmodSync(file, 0o600);
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      this.db.close();
      throw error;
    }
  }
  read() {
    return JSON.parse(
      this.db.prepare("SELECT payload FROM restaurant_state WHERE id = 1").get()
        .payload,
    );
  }
  transaction(operation) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const draft = this.read();
      const result = operation(draft);
      if (result && typeof result.then === "function")
        throw new TypeError("Store transactions must be synchronous.");
      // Clone before saving so an uncloneable result cannot commit and then fail.
      const ownedResult = structuredClone(result);
      this.db
        .prepare("UPDATE restaurant_state SET payload = ? WHERE id = 1")
        .run(JSON.stringify(draft));
      this.db.exec("COMMIT");
      return ownedResult;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }
  close() {
    this.db.close();
  }
}
/*/Fabian Berisha/*/