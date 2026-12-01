/*/Fabian Berisha/*/
import {
  DomainError,
  SLOTS,
  AvailabilityService,
  ReservationBuilder,
  validateVisit,
  restaurantClock,
} from "./domain.mjs";
import { BookingEvents } from "./booking-events.mjs";

function civilMinutes(date, time) {
  return Date.parse(`${date}T${time}:00Z`) / 60000;
}

// Optional observers receive kitchen fields, never contact details or management keys.
function eventFor(type, { id, date, slot, status, lines }) {
  return { type, bookingId: id, booking: { id, date, slot, status, lines } };
}

export class BookingService {
  constructor(
    store,
    availability = new AvailabilityService(),
    events = new BookingEvents(),
    now = () => new Date(),
    builderFactory = () => new ReservationBuilder(),
  ) {
    Object.assign(this, { store, availability, events, now, builderFactory });
  }
  availabilityFor(date, partySize) {
    const now = this.now(),
      state = this.store.read();
    return SLOTS.map((slot) => {
      try {
        validateVisit(date, slot, partySize, now);
      } catch {
        return { slot, available: false, suitableTables: 0 };
      }
      return {
        slot,
        available: Boolean(
          this.availability.select(state, date, slot, partySize),
        ),
        suitableTables: this.availability
          .freeTables(state, date, slot)
          .filter((t) => t.seats >= partySize).length,
      };
    });
  }
  menuFor(date, slot) {
    const state = this.store.read();
    return state.menu.map((item) => ({
      ...item,
      remaining: this.availability.remaining(state, item, date, slot),
    }));
  }
  create(input) {
    const booking = this.store.transaction((state) => {
      // Read time after acquiring the write lock, including any wait for it.
      const now = this.now();
      validateVisit(input.date, input.slot, input.partySize, now);
      const table = this.availability.select(
        state,
        input.date,
        input.slot,
        input.partySize,
      );
      if (!table)
        throw new DomainError(
          "That seating just filled up. Choose another time.",
          409,
        );
      if (!Array.isArray(input.items) || input.items.length > 20)
        throw new DomainError("Provide a valid preorder.");
      if (input.items.length) {
        const clock = restaurantClock(now);
        if (
          civilMinutes(input.date, input.slot) -
            civilMinutes(clock.date, clock.time) <
          60
        )
          throw new DomainError(
            "Meal preorders close 60 minutes before seating. You can still reserve a table.",
          );
      }
      const seen = new Set();
      const lines = input.items.map((line) => {
        if (!line || typeof line.itemId !== "string" || seen.has(line.itemId))
          throw new DomainError("Each meal must appear once.");
        seen.add(line.itemId);
        const item = state.menu.find((m) => m.id === line.itemId);
        if (!item || !item.available)
          throw new DomainError("A selected meal is unavailable.", 409);
        if (
          !Number.isInteger(line.quantity) ||
          line.quantity < 1 ||
          line.quantity > 12
        )
          throw new DomainError("Meal quantity must be between 1 and 12.");
        if (
          this.availability.remaining(state, item, input.date, input.slot) <
          line.quantity
        )
          throw new DomainError(
            `${item.name} has insufficient portions left.`,
            409,
          );
        return {
          itemId: item.id,
          name: item.name,
          englishName: item.englishName,
          containsPork: item.containsPork,
          unitPriceCents: item.priceCents,
          quantity: line.quantity,
        };
      });
      const result = this.builderFactory()
        .forGuest(input.name, input.email)
        .forVisit(input.date, input.slot, input.partySize, table.id)
        .withPreorder(lines)
        .build(now);
      state.bookings.push(result);
      return result;
    });
    this.events.publish(eventFor("booking.created", booking));
    return booking;
  }
  listForStaff() {
    return this.store
      .read()
      .bookings.map(({ manageToken, ...booking }) => booking)
      .sort((a, b) => (a.date + a.slot).localeCompare(b.date + b.slot));
  }
  get(id, token) {
    const booking = this.store
      .read()
      .bookings.find((b) => b.id === id && b.manageToken === token);
    if (!booking)
      throw new DomainError(
        "Reservation not found. Check your reference and management key.",
        404,
      );
    return booking;
  }
  cancel(id, token) {
    let changed = false;
    const result = this.store.transaction((state) => {
      const booking = state.bookings.find(
        (b) => b.id === id && b.manageToken === token,
      );
      if (!booking) throw new DomainError("Reservation not found.", 404);
      if (booking.status === "cancelled") return booking;
      const clock = restaurantClock(this.now());
      if (
        booking.status !== "confirmed" ||
        `${booking.date} ${booking.slot}` <= `${clock.date} ${clock.time}`
      )
        throw new DomainError(
          "Only a confirmed reservation before seating can be cancelled.",
          409,
        );
      booking.status = "cancelled";
      changed = true;
      return booking;
    });
    if (changed) this.events.publish(eventFor("booking.cancelled", result));
    return result;
  }
  transition(id, next) {
    const result = this.store.transaction((state) => {
      const booking = state.bookings.find((b) => b.id === id);
      if (!booking) throw new DomainError("Reservation not found.", 404);
      const clock = restaurantClock(this.now());
      if (`${booking.date} ${booking.slot}` > `${clock.date} ${clock.time}`)
        throw new DomainError(
          "Check-in starts at the reserved seating time.",
          409,
        );
      const allowed = { confirmed: ["seated"], seated: ["completed"] };
      if (!allowed[booking.status]?.includes(next))
        throw new DomainError(
          "That reservation status change is not allowed.",
          409,
        );
      booking.status = next;
      return booking;
    });
    this.events.publish(eventFor("booking.statusChanged", result));
    return result;
  }
}
/*/Fabian Berisha/*/