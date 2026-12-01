/*/Fabian Berisha/*/
import { randomUUID } from "node:crypto";
import { restaurant } from "./restaurant.mjs";

export class DomainError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export const SLOTS = restaurant.slots;
export const ACTIVE = new Set(["confirmed", "seated"]);
export const TIME_ZONE = restaurant.timeZone;

export function restaurantClock(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}
export function validateVisit(date, slot, partySize, now) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new DomainError("Choose a valid date.");
  const parsed = new Date(`${date}T00:00:00Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  )
    throw new DomainError("Choose a valid calendar date.");
  if (!SLOTS.includes(slot))
    throw new DomainError("Choose one of the restaurant seating times.");
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 6)
    throw new DomainError("Party size must be between 1 and 6.");
  const clock = restaurantClock(now);
  const days =
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${clock.date}T00:00:00Z`)) /
    86400000;
  if (days < 0 || days > 30 || (date === clock.date && slot <= clock.time))
    throw new DomainError(
      "Reserve a future seating within the next 30 calendar days.",
    );
}

export class TableSelectionStrategy {
  select() {
    throw new Error("A table selection strategy must implement select().");
  }
}
export class SmallestSuitableTable extends TableSelectionStrategy {
  select(tables, partySize) {
    return (
      tables
        .filter((t) => t.seats >= partySize)
        .sort((a, b) => a.seats - b.seats || a.id.localeCompare(b.id))[0] ??
      null
    );
  }
}
export class FirstSuitableTable extends TableSelectionStrategy {
  select(tables, partySize) {
    return tables.find((t) => t.seats >= partySize) ?? null;
  }
}
export class AvailabilityService {
  constructor(strategy = new SmallestSuitableTable()) {
    this.strategy = strategy;
  }
  freeTables(state, date, slot) {
    const busy = new Set(
      state.bookings
        .filter(
          (b) => b.date === date && b.slot === slot && ACTIVE.has(b.status),
        )
        .map((b) => b.tableId),
    );
    return state.tables.filter((t) => !busy.has(t.id));
  }
  select(state, date, slot, partySize) {
    return this.strategy.select(this.freeTables(state, date, slot), partySize);
  }
  remaining(state, item, date, slot) {
    const used = state.bookings
      .filter(
        (b) => b.date === date && b.slot === slot && b.status !== "cancelled",
      )
      .flatMap((b) => b.lines)
      .filter((l) => l.itemId === item.id)
      .reduce((n, l) => n + l.quantity, 0);
    return Math.max(0, item.limitPerSlot - used);
  }
}

export class Reservation {
  constructor(fields) {
    Object.assign(this, fields);
  }
}
export class ReservationBuilder {
  constructor() {
    this.fields = {};
  }
  forGuest(name, email) {
    if (
      typeof name !== "string" ||
      name.trim().length < 2 ||
      name.trim().length > 80
    )
      throw new DomainError("Enter a name between 2 and 80 characters.");
    const normalizedEmail = typeof email === "string" ? email.trim() : "";
    if (
      normalizedEmail.length > 150 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    )
      throw new DomainError("Enter a valid email address.");
    this.fields.guest = { name: name.trim(), email: normalizedEmail };
    return this;
  }
  forVisit(date, slot, partySize, tableId) {
    Object.assign(this.fields, { date, slot, partySize, tableId });
    return this;
  }
  withPreorder(lines) {
    this.fields.lines = lines;
    return this;
  }
  build(now) {
    if (
      !this.fields.guest ||
      !this.fields.tableId ||
      !Array.isArray(this.fields.lines)
    )
      throw new DomainError("Reservation is incomplete.");
    validateVisit(
      this.fields.date,
      this.fields.slot,
      this.fields.partySize,
      now,
    );
    // The reservation owns its snapshots, even if the caller reuses a builder.
    const fields = structuredClone(this.fields);
    return new Reservation({
      ...fields,
      id: randomUUID(),
      manageToken: randomUUID(),
      status: "confirmed",
      createdAt: now.toISOString(),
      totalCents: fields.lines.reduce(
        (sum, l) => sum + l.unitPriceCents * l.quantity,
        0,
      ),
    });
  }
}
/*/Fabian Berisha/*/