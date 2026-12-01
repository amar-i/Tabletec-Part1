/*/Fabian Berisha/*/
import { BookingService } from "../src/booking-service.mjs";
import { BookingEvents } from "../src/booking-events.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { JsonStore, seedState } from "../src/store.mjs";
import { MenuService } from "../src/menu-service.mjs";
import {
  AvailabilityService,
  SmallestSuitableTable,
  FirstSuitableTable,
  ReservationBuilder,
} from "../src/domain.mjs";

function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "tabletec-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new JsonStore(path.join(dir, "state.json"));
  const clock = { now: new Date("2026-10-25T10:00:00Z") };
  const events = new BookingEvents();
  const service = new BookingService(store, undefined, events, () => clock.now);
  const input = {
    name: "Demo Guest",
    email: "guest@example.test",
    date: "2026-10-26",
    slot: "18:00",
    partySize: 2,
    items: [],
  };
  return { store, clock, events, service, input };
}
test("smallest suitable table preserves larger tables for larger parties", (t) => {
  const { service, input } = fixture(t);
  assert.equal(service.create(input).tableId, "T1");
  assert.equal(service.create(input).tableId, "T2");
  assert.equal(service.create({ ...input, partySize: 6 }).tableId, "T5");
  assert.throws(() => service.create({ ...input, partySize: 6 }), /filled up/);
});
test("same table can serve different fixed seatings, never the same active seating twice", (t) => {
  const { service, input } = fixture(t);
  assert.equal(service.create({ ...input, partySize: 6 }).tableId, "T5");
  assert.equal(
    service.create({ ...input, partySize: 6, slot: "19:30" }).tableId,
    "T5",
  );
  assert.throws(() => service.create({ ...input, partySize: 6 }), /filled up/);
});
test("stale availability does not permit a second booking of the last table", async (t) => {
  const { service, input } = fixture(t);
  assert.equal(service.availabilityFor(input.date, 6)[0].available, true);
  const results = await Promise.allSettled([
    Promise.resolve().then(() => service.create({ ...input, partySize: 6 })),
    Promise.resolve().then(() => service.create({ ...input, partySize: 6 })),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
});
test("portion limit, server prices and failed booking rollback remain consistent", (t) => {
  const { service, store, input } = fixture(t);
  const first = service.create({
    ...input,
    items: [{ itemId: "aubergine", quantity: 7, unitPriceCents: 1 }],
  });
  assert.equal(first.totalCents, 12600);
  assert.throws(
    () =>
      service.create({
        ...input,
        items: [{ itemId: "aubergine", quantity: 2 }],
      }),
    /insufficient portions/,
  );
  assert.equal(store.read().bookings.length, 1);
  assert.equal(
    service.create({ ...input, items: [{ itemId: "aubergine", quantity: 1 }] })
      .tableId,
    "T2",
  );
});
test("cancellation restores table and portions, preserves receipt and rejects the wrong key", (t) => {
  const { service, input } = fixture(t);
  const b = service.create({
    ...input,
    partySize: 6,
    items: [{ itemId: "risotto", quantity: 3 }],
  });
  assert.throws(() => service.cancel(b.id, "wrong"), /not found/);
  assert.equal(
    service.menuFor(input.date, input.slot).find((m) => m.id === "risotto")
      .remaining,
    7,
  );
  service.cancel(b.id, b.manageToken);
  assert.equal(
    service.menuFor(input.date, input.slot).find((m) => m.id === "risotto")
      .remaining,
    10,
  );
  assert.equal(service.create({ ...input, partySize: 6 }).tableId, "T5");
  assert.equal(service.get(b.id, b.manageToken).totalCents, 6600);
  assert.equal(service.cancel(b.id, b.manageToken).status, "cancelled");
});
test("menu disablement blocks new preorders while earlier price snapshots stay unchanged", (t) => {
  const { service, store, input } = fixture(t);
  const b = service.create({
    ...input,
    items: [{ itemId: "risotto", quantity: 1 }],
  });
  store.transaction((s) => {
    s.menu.find((m) => m.id === "risotto").available = false;
    s.menu.find((m) => m.id === "risotto").priceCents = 9999;
  });
  assert.throws(
    () =>
      service.create({ ...input, items: [{ itemId: "risotto", quantity: 1 }] }),
    /unavailable/,
  );
  assert.equal(service.get(b.id, b.manageToken).totalCents, 2200);
});
test("untrusted input cannot bypass calendar, slot, guest, or item validation", (t) => {
  const { service, input } = fixture(t);
  for (const patch of [
    { date: "2026-02-30" },
    { date: "2026-12-25" },
    { date: "2026-10-24" },
    { slot: "18:15" },
    { partySize: 2.5 },
    { partySize: 7 },
    { email: "invalid" },
    { name: "" },
    { items: null },
    { items: [{ itemId: "risotto", quantity: -1 }] },
    {
      items: [
        { itemId: "risotto", quantity: 1 },
        { itemId: "risotto", quantity: 1 },
      ],
    },
  ])
    assert.throws(() => service.create({ ...input, ...patch }));
});
test("preorders close 60 minutes before seating while table-only reservations stay open", (t) => {
  const { service, input, clock } = fixture(t);
  clock.now = new Date("2026-10-26T16:00:00Z"); // 17:00 restaurant time after DST ends.
  service.create({ ...input, items: [{ itemId: "risotto", quantity: 1 }] });
  clock.now = new Date("2026-10-26T16:01:00Z");
  assert.throws(
    () =>
      service.create({ ...input, items: [{ itemId: "risotto", quantity: 1 }] }),
    /60 minutes/,
  );
  service.create(input);
});
test("status transitions and cancellation obey seating time and terminal state", (t) => {
  const { service, input, clock } = fixture(t);
  const b = service.create(input);
  assert.throws(() => service.transition(b.id, "seated"), /starts/);
  clock.now = new Date("2026-10-26T17:00:00Z");
  assert.throws(() => service.cancel(b.id, b.manageToken), /before seating/);
  assert.throws(() => service.transition(b.id, "completed"), /not allowed/);
  assert.equal(service.transition(b.id, "seated").status, "seated");
  assert.equal(service.transition(b.id, "completed").status, "completed");
  assert.throws(() => service.transition(b.id, "seated"), /not allowed/);
});
test("observer failures do not undo persistence or skip independent observers", (t) => {
  const { service, input, store, events } = fixture(t);
  const received = [];
  events.onError = () => {};
  events.subscribe({
    notify() {
      throw new Error("Notification unavailable");
    },
  });
  events.subscribe({ notify: (e) => received.push(e) });
  const b = service.create(input);
  assert.equal(store.read().bookings.length, 1);
  assert.equal(received[0].bookingId, b.id);
});
test("bookings survive a fresh store instance and failed writes do not change stored state", (t) => {
  const { service, input, store } = fixture(t);
  service.create(input);
  assert.equal(new JsonStore(store.file).read().bookings.length, 1);
  const before = store.read();
  assert.throws(() =>
    store.transaction((s) => {
      s.bookings = [];
      throw new Error("abort");
    }),
  );
  assert.deepEqual(store.read(), before);
});
test("allocation policy can change without modifying booking workflow", (t) => {
  const { store, input, clock } = fixture(t);
  store.transaction((s) => {
    s.tables.reverse();
  });
  const service = new BookingService(
    store,
    new AvailabilityService(new FirstSuitableTable()),
    undefined,
    () => clock.now,
  );
  assert.equal(service.create(input).tableId, "T5");
});
test("both allocation strategies satisfy the same contract without mutating candidates", () => {
  const tables = [
    { id: "large", seats: 6 },
    { id: "small", seats: 2 },
  ];
  for (const policy of [
    new SmallestSuitableTable(),
    new FirstSuitableTable(),
  ]) {
    const before = structuredClone(tables);
    assert.equal(policy.select([], 2), null);
    assert.equal(policy.select(tables, 7), null);
    assert.ok(policy.select(tables, 2).seats >= 2);
    assert.deepEqual(tables, before);
  }
});
test("a built reservation owns its snapshots independently of builder reuse", () => {
  const lines = [
    {
      itemId: "risotto",
      name: "Risotto allo zafferano",
      unitPriceCents: 2200,
      quantity: 1,
    },
  ];
  const builder = new ReservationBuilder()
    .forGuest("Demo Guest", "guest@example.test")
    .forVisit("2026-10-26", "18:00", 2, "T1")
    .withPreorder(lines);
  const b = builder.build(new Date("2026-10-25T10:00:00Z"));
  lines[0].quantity = 8;
  builder.forGuest("Other Guest", "other@example.test");
  assert.equal(b.lines[0].quantity, 1);
  assert.equal(b.guest.name, "Demo Guest");
  assert.equal(b.totalCents, 2200);
});
test("reservation construction can be injected at the composition boundary", (t) => {
  const { store, input, clock } = fixture(t);
  let creations = 0;
  const service = new BookingService(
    store,
    undefined,
    undefined,
    () => clock.now,
    () => {
      creations++;
      return new ReservationBuilder();
    },
  );
  service.create(input);
  assert.equal(creations, 1);
  assert.equal(store.read().bookings.length, 1);
});
test("menu availability changes are validated independently from the HTTP layer", (t) => {
  const { store } = fixture(t);
  const menu = new MenuService(store);
  assert.throws(
    () => menu.setAvailability("burrata", "false"),
    /true or false/,
  );
  assert.throws(() => menu.setAvailability("missing", false), /not found/);
  assert.equal(menu.setAvailability("burrata", false).available, false);
  assert.equal(
    store.read().menu.find((item) => item.id === "burrata").available,
    false,
  );
});
test("catalog migration preserves bookings, receipt snapshots and staff availability choices", (t) => {
  const { store, service, input } = fixture(t);
  const booking = service.create({
    ...input,
    items: [{ itemId: "risotto", quantity: 1 }],
  });
  const old = store.read();
  delete old.schemaVersion;
  old.menu = [
    { id: "risotto", name: "Old risotto", priceCents: 1400, available: false },
  ];
  old.bookings[0].lines[0].name = "Old risotto";
  old.bookings[0].lines[0].unitPriceCents = 1400;
  old.bookings[0].totalCents = 1400;
  store.write(old);
  const migrated = new JsonStore(store.file).read();
  assert.equal(migrated.schemaVersion, 6);
  assert.equal(migrated.menu.length, seedState().menu.length);
  assert.equal(
    migrated.menu.find((item) => item.id === "risotto").available,
    false,
  );
  assert.equal(migrated.bookings[0].id, booking.id);
  assert.equal(migrated.bookings[0].totalCents, 1400);
  assert.equal(migrated.bookings[0].lines[0].name, "Old risotto");
});
test("the Italian menu includes translations, steaks, a full drinks list and an accurate carbonara flag", (t) => {
  const { store } = fixture(t);
  const menu = store.read().menu;
  assert.ok(
    menu.every(
      (item) =>
        typeof item.englishName === "string" && item.englishName.length > 0,
    ),
  );
  assert.deepEqual(
    menu.filter((item) => item.containsPork).map((item) => item.id),
    ["carbonara"],
  );
  assert.ok(menu.filter((item) => item.category === "Bevande").length >= 16);
  assert.ok(
    ["fiorentina", "tagliata"].every((id) =>
      menu.some((item) => item.id === id),
    ),
  );
  assert.match(
    menu.find((item) => item.id === "carbonara").description,
    /guanciale/,
  );
  assert.match(
    menu.find((item) => item.id === "pannacotta").description,
    /bovine gelatine/,
  );
});
test("confirmed lines retain translated names and pork information as catalog snapshots", (t) => {
  const { store, service, input } = fixture(t);
  store.transaction((state) => {
    state.menu.find((item) => item.id === "burrata").containsPork = true;
  });
  const b = service.create({
    ...input,
    items: [{ itemId: "burrata", quantity: 1 }],
  });
  store.transaction((state) => {
    state.menu.find((item) => item.id === "burrata").containsPork = false;
  });
  const saved = service.get(b.id, b.manageToken);
  assert.equal(saved.lines[0].containsPork, true);
  assert.equal(saved.lines[0].englishName, "Burrata with tomatoes");
});
/*/Fabian Berisha/*/