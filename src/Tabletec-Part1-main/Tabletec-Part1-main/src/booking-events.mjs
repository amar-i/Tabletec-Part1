/*/Fabian Berisha/*/
import { ACTIVE } from "./domain.mjs";

// JavaScript structural contract: an observer provides notify(event).
export class BookingEvents {
  constructor(
    onError = (error) =>
      console.error("Booking observer failed:", error.message),
  ) {
    this.listeners = new Set();
    this.onError = onError;
  }
  subscribe(listener) {
    if (typeof listener?.notify !== "function")
      throw new TypeError("A booking observer must provide notify(event).");
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  publish(event) {
    const report = (error) => {
      try {
        this.onError(error);
      } catch {
        /* Reporting cannot undo a committed booking. */
      }
    };
    for (const listener of [...this.listeners]) {
      try {
        const result = listener.notify(structuredClone(event));
        // A future asynchronous observer is still best-effort, but its rejection
        // must not become an unhandled error after the HTTP response is sent.
        if (result && typeof result.then === "function")
          Promise.resolve(result).catch(report);
      } catch (error) {
        report(error);
      }
    }
  }
}

export class BookingLogListener {
  constructor(write = (line) => console.log(line)) {
    this.write = write;
  }
  notify(event) {
    this.write(`${event.type}: ${event.bookingId}`);
  }
}

export class KitchenBoard {
  constructor(store) {
    this.store = store;
    this.bookings = new Map();
    this.rebuild();
  }
  rebuild() {
    this.bookings = new Map(
      this.store
        .read()
        .bookings.filter((b) => ACTIVE.has(b.status))
        .map((b) => [b.id, b]),
    );
  }
  notify(event) {
    if (ACTIVE.has(event.booking.status))
      this.bookings.set(event.bookingId, structuredClone(event.booking));
    else this.bookings.delete(event.bookingId);
  }
  pending() {
    // Reconcile on reads after a restart, a missed event or a second local writer.
    this.rebuild();
    const portions = new Map();
    for (const b of this.bookings.values())
      for (const line of b.lines) {
        const key = `${b.date}/${b.slot}/${line.itemId}`;
        const row = portions.get(key) || {
          date: b.date,
          slot: b.slot,
          itemId: line.itemId,
          name: line.name,
          englishName: line.englishName,
          containsPork: line.containsPork,
          quantity: 0,
        };
        row.quantity += line.quantity;
        portions.set(key, row);
      }
    return [...portions.values()].sort((a, b) =>
      (a.date + a.slot + a.name).localeCompare(b.date + b.slot + b.name),
    );
  }
}
/*/Fabian Berisha/*/