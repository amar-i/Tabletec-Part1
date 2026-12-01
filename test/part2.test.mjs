/*/Fabian Berisha/*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { SqliteStore } from "../src/sqlite-store.mjs";
import { seedState } from "../src/catalog.mjs";
import { BookingService } from "../src/booking-service.mjs";
import {
  BookingEvents,
  BookingLogListener,
  KitchenBoard,
} from "../src/booking-events.mjs";
import { MenuService } from "../src/menu-service.mjs";
import { HttpAdapter } from "../src/http-adapter.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "tabletec-p2-"));
  const file = path.join(dir, "test.sqlite"),
    store = new SqliteStore(file);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const clock = { now: new Date("2026-11-29T10:00:00Z") };
  const events = new BookingEvents(() => {}),
    kitchen = new KitchenBoard(store);
  events.subscribe(kitchen);
  const service = new BookingService(store, undefined, events, () => clock.now);
  const input = {
    name: "Demo Guest",
    email: "guest@example.test",
    date: "2026-11-30",
    slot: "18:00",
    partySize: 2,
    items: [],
  };
  return { dir, file, store, clock, events, kitchen, service, input };
}
test("SQLite persists authoritative price snapshots and cancellation releases capacity", (t) => {
  const { file, store, service, input } = fixture(t);
  const b = service.create({
    ...input,
    partySize: 6,
    items: [{ itemId: "risotto", quantity: 3, unitPriceCents: 1 }],
  });
  const second = new SqliteStore(file);
  try {
    assert.equal(second.read().bookings[0].totalCents, 6600);
  } finally {
    second.close();
  }
  assert.throws(() => service.create({ ...input, partySize: 6 }), /filled up/);
  service.cancel(b.id, b.manageToken);
  assert.equal(
    service.menuFor(input.date, input.slot).find((m) => m.id === "risotto")
      .remaining,
    10,
  );
  assert.equal(service.create({ ...input, partySize: 6 }).tableId, "T5");
  assert.equal(store.read().bookings.length, 2);
});
test("SQLite rolls back invalid input and portions without publishing or consuming a table", (t) => {
  const { store, service, input, events } = fixture(t);
  let notifications = 0;
  events.subscribe({
    notify() {
      notifications++;
    },
  });
  service.create({ ...input, items: [{ itemId: "aubergine", quantity: 7 }] });
  const before = store.read();
  for (const patch of [
    { name: "" },
    { date: "2026-02-30" },
    { partySize: 9 },
    { slot: "18:15" },
    { items: null },
    { items: [{ itemId: "aubergine", quantity: 2 }] },
  ])
    assert.throws(() => service.create({ ...input, ...patch }));
  assert.deepEqual(store.read(), before);
  assert.equal(notifications, 1);
  assert.equal(service.create(input).tableId, "T2");
});
test("SQLite rejects asynchronous operations and uncloneable results before commit", (t) => {
  const { store } = fixture(t),
    before = store.read();
  assert.throws(
    () =>
      store.transaction((state) => {
        state.bookings = [];
        return Promise.resolve();
      }),
    /synchronous/,
  );
  assert.throws(() =>
    store.transaction((state) => {
      state.tables = [];
      return () => {};
    }),
  );
  assert.deepEqual(store.read(), before);
});
test("a database write failure rolls back the booking and emits no observer event", (t) => {
  const { store, service, input, events } = fixture(t);
  let calls = 0;
  events.subscribe({
    notify() {
      calls++;
    },
  });
  store.db.exec(
    "CREATE TRIGGER fail_save BEFORE UPDATE ON restaurant_state BEGIN SELECT RAISE(ABORT, 'disk simulation'); END",
  );
  assert.throws(() => service.create(input), /disk simulation/);
  assert.equal(store.read().bookings.length, 0);
  assert.equal(calls, 0);
  store.db.exec("DROP TRIGGER fail_save");
  assert.equal(service.create(input).tableId, "T1");
});
test("legacy JSON imports once without altering source or losing receipts", (t) => {
  const { dir } = fixture(t),
    legacy = path.join(dir, "legacy.json"),
    file = path.join(dir, "import.sqlite");
  const state = seedState();
  state.schemaVersion = 1;
  state.menu = [{ id: "risotto", available: false }];
  state.bookings = [
    {
      id: "legacy",
      lines: [{ name: "Original receipt", unitPriceCents: 1000 }],
      totalCents: 1000,
    },
  ];
  writeFileSync(legacy, JSON.stringify(state));
  const before = readFileSync(legacy, "utf8");
  let store = new SqliteStore(file, { importFrom: legacy });
  assert.equal(store.read().bookings[0].totalCents, 1000);
  assert.equal(
    store.read().menu.find((m) => m.id === "risotto").available,
    false,
  );
  store.close();
  assert.equal(readFileSync(legacy, "utf8"), before);
  writeFileSync(legacy, JSON.stringify(seedState()));
  store = new SqliteStore(file, { importFrom: legacy });
  assert.equal(store.read().bookings[0].id, "legacy");
  store.close();
  assert.match(before, /Original receipt/);
});
test("observer snapshots isolate mutation, tolerate failure and unsubscribe", () => {
  const errors = [],
    events = new BookingEvents((e) => errors.push(e.message)),
    received = [];
  assert.throws(() => events.subscribe(() => {}), /notify/);
  events.subscribe({
    notify: (e) => {
      e.booking.status = "broken";
      throw new Error("offline");
    },
  });
  const off = events.subscribe({ notify: (e) => received.push(e) });
  const event = {
    type: "booking.created",
    bookingId: "test",
    booking: { status: "confirmed" },
  };
  events.publish(event);
  off();
  events.publish(event);
  assert.equal(received.length, 1);
  assert.equal(received[0].booking.status, "confirmed");
  assert.equal(event.booking.status, "confirmed");
  assert.equal(errors.length, 2);
});
test("kitchen observes lifecycle once; terminal bookings leave pending queue without restoring consumed portions", (t) => {
  const { service, input, events, kitchen, clock } = fixture(t),
    types = [];
  events.subscribe({ notify: (e) => types.push(e.type) });
  const b = service.create({
    ...input,
    items: [{ itemId: "risotto", quantity: 2 }],
  });
  assert.equal(kitchen.bookings.get(b.id).lines[0].quantity, 2);
  const cancelled = service.create({
    ...input,
    items: [{ itemId: "risotto", quantity: 1 }],
  });
  service.cancel(cancelled.id, cancelled.manageToken);
  service.cancel(cancelled.id, cancelled.manageToken);
  assert.equal(types.filter((type) => type === "booking.cancelled").length, 1);
  assert.equal(kitchen.pending()[0].quantity, 2);
  clock.now = new Date("2026-11-30T17:00:00Z");
  service.transition(b.id, "seated");
  service.transition(b.id, "completed");
  assert.equal(kitchen.pending().length, 0);
  assert.equal(
    service.menuFor(input.date, input.slot).find((m) => m.id === "risotto")
      .remaining,
    8,
  );
  assert.equal(
    types.filter((type) => type === "booking.statusChanged").length,
    2,
  );
});
test("kitchen reconciles missed events and another local connection on read", (t) => {
  const { file, service, input, kitchen, store } = fixture(t);
  const other = new SqliteStore(file);
  try {
    const b = new BookingService(
      other,
      undefined,
      undefined,
      () => new Date("2026-11-29T10:00:00Z"),
    ).create({ ...input, items: [{ itemId: "burrata", quantity: 2 }] });
    assert.equal(kitchen.pending()[0].quantity, 2);
    other.transaction((s) => {
      s.bookings.find((x) => x.id === b.id).status = "cancelled";
    });
    assert.equal(new KitchenBoard(store).pending().length, 0);
    assert.equal(kitchen.pending().length, 0);
  } finally {
    other.close();
  }
});
test("observer log excludes guest details and private management tokens", (t) => {
  const { service, input, events } = fixture(t),
    lines = [];
  events.subscribe(new BookingLogListener((line) => lines.push(line)));
  const b = service.create(input);
  assert.deepEqual(lines, [`booking.created: ${b.id}`]);
  assert.ok(!lines[0].includes(b.manageToken));
  assert.ok(!lines[0].includes(input.email));
});
async function race(t, file, input) {
  const workers = [0, 1].map(() =>
    fork(path.join(root, "test/race-worker.mjs"), [file], {
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    }),
  );
  t.after(() => workers.forEach((w) => w.kill()));
  await Promise.all(
    workers.map(async (w) => {
      const [message] = await once(w, "message");
      assert.equal(message.ready, true);
    }),
  );
  const replies = workers.map((w) =>
    once(w, "message").then(([message]) => message),
  );
  workers.forEach((w) => w.send(input));
  return Promise.all(replies);
}
test("two separate processes competing for the last table produce one booking and one conflict", async (t) => {
  const { file, store, input } = fixture(t);
  const results = await race(t, file, { ...input, partySize: 6 });
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(results.find((r) => !r.ok).status, 409);
  assert.equal(store.read().bookings.length, 1);
});
test("two separate processes cannot oversell the last kitchen portions", async (t) => {
  const { file, store, input } = fixture(t);
  const results = await race(t, file, {
    ...input,
    items: [{ itemId: "aubergine", quantity: 5 }],
  });
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.match(results.find((r) => !r.ok).message, /insufficient portions/);
  assert.equal(store.read().bookings.length, 1);
});
test("HTTP workflow enforces credentials, hides private tokens and updates the kitchen board", async (t) => {
  const { store, service, input, kitchen } = fixture(t);
  const server = new HttpAdapter({
    bookingService: service,
    menuService: new MenuService(store),
    kitchen,
    staffKey: "test-key",
    root,
  }).createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (url, options = {}) => fetch(base + url, options);
  assert.equal((await request("/")).status, 200);
  assert.equal((await request("/api/staff/kitchen")).status, 401);
  assert.equal(
    (await request("/api/bookings", { method: "POST", body: "bad" })).status,
    400,
  );
  const response = await request("/api/bookings", {
    method: "POST",
    body: JSON.stringify({
      ...input,
      items: [{ itemId: "burrata", quantity: 2 }],
    }),
  });
  assert.equal(response.status, 201);
  const b = await response.json();
  assert.equal(b.totalCents, 2800);
  assert.equal(
    (
      await request(`/api/bookings/${b.id}`, {
        headers: { "x-booking-token": "wrong" },
      })
    ).status,
    404,
  );
  const headers = { "x-staff-key": "test-key" };
  const bookings = await (
    await request("/api/staff/bookings", { headers })
  ).json();
  assert.equal(bookings[0].manageToken, undefined);
  const board = await (await request("/api/staff/kitchen", { headers })).json();
  assert.equal(board[0].quantity, 2);
  assert.equal(board[0].guest, undefined);
  assert.equal(
    (
      await request(`/api/staff/bookings/${b.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ status: "seated" }),
      })
    ).status,
    409,
  );
  const cancelled = await request(`/api/bookings/${b.id}/cancel`, {
    method: "POST",
    headers: { "x-booking-token": b.manageToken },
  });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(
    await (await request("/api/staff/kitchen", { headers })).json(),
    [],
  );
  assert.equal(
    (
      await request("/api/staff/menu/burrata", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ available: false }),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request("/api/bookings", {
        method: "POST",
        body: JSON.stringify({
          ...input,
          items: [{ itemId: "burrata", quantity: 1 }],
        }),
      })
    ).status,
    409,
  );
});

test("booking rules use the clock after acquiring the storage lock", (t) => {
  const { store, service, input, clock, events } = fixture(t);
  const transaction = store.transaction.bind(store);
  let afterLock = new Date("2026-11-30T16:01:00Z"),
    notifications = 0;
  events.subscribe({
    notify() {
      notifications++;
    },
  });
  store.transaction = (operation) =>
    transaction((state) => {
      clock.now = afterLock;
      return operation(state);
    });
  clock.now = new Date("2026-11-30T15:59:00Z");
  assert.throws(
    () =>
      service.create({ ...input, items: [{ itemId: "risotto", quantity: 1 }] }),
    /60 minutes/,
  );
  clock.now = new Date("2026-11-30T16:59:00Z");
  afterLock = new Date("2026-11-30T17:00:00Z");
  assert.throws(() => service.create(input), /future seating/);
  assert.equal(store.read().bookings.length, 0);
  assert.equal(notifications, 0);
});

test("staff listing hides management keys, sorts visits and owns its response", (t) => {
  const { service, input } = fixture(t);
  service.create({ ...input, slot: "21:00" });
  const first = service.create(input);
  const list = service.listForStaff();
  assert.equal(list[0].id, first.id);
  assert.ok(list.every((booking) => !Object.hasOwn(booking, "manageToken")));
  list[0].guest.name = "Changed response";
  assert.equal(service.get(first.id, first.manageToken).guest.name, input.name);
});

test("post-commit events contain only reference and kitchen fields", (t) => {
  const { service, input, events } = fixture(t),
    received = [];
  events.subscribe({ notify: (event) => received.push(event) });
  const booking = service.create({
    ...input,
    items: [{ itemId: "burrata", quantity: 1 }],
  });
  service.cancel(booking.id, booking.manageToken);
  assert.equal(received.length, 2);
  for (const event of received) {
    assert.deepEqual(Object.keys(event.booking).sort(), [
      "date",
      "id",
      "lines",
      "slot",
      "status",
    ]);
    assert.ok(!JSON.stringify(event).includes(input.email));
    assert.ok(!JSON.stringify(event).includes(booking.manageToken));
  }
});

test("asynchronous observer rejection is reported without blocking later listeners", async () => {
  const errors = [],
    events = new BookingEvents((error) => errors.push(error.message));
  let calls = 0;
  events.subscribe({
    async notify() {
      throw new Error("remote offline");
    },
  });
  events.subscribe({
    notify() {
      calls++;
    },
  });
  events.publish({ type: "booking.created", bookingId: "example" });
  assert.equal(calls, 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(errors, ["remote offline"]);
});

test("guest contact is normalized without allowing malformed addresses", (t) => {
  const { service, input } = fixture(t);
  const booking = service.create({
    ...input,
    name: "  Demo Guest  ",
    email: "  guest@example.test  ",
  });
  assert.deepEqual(booking.guest, {
    name: "Demo Guest",
    email: "guest@example.test",
  });
  for (const email of [
    null,
    "",
    "a@",
    "a b@example.test",
    "a".repeat(151) + "@example.test",
  ]) {
    assert.throws(() => service.create({ ...input, email }), /valid email/);
  }
});

test("HTTP parsing preserves split UTF-8 names and rejects oversized bodies", async (t) => {
  const { store, service, input, kitchen } = fixture(t);
  const server = new HttpAdapter({
    bookingService: service,
    menuService: new MenuService(store),
    kitchen,
    staffKey: "test-key",
    root,
  }).createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const { request } = await import("node:http");
  const bytes = Buffer.from(JSON.stringify({ ...input, name: "Nicolò Rossi" }));
  const split = bytes.indexOf(Buffer.from("ò")) + 1;
  const result = await new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port: server.address().port,
        path: "/api/bookings",
        method: "POST",
        headers: { "Content-Type": "application/json" },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, data: JSON.parse(body) }),
        );
      },
    );
    req.on("error", reject);
    req.write(bytes.subarray(0, split));
    setImmediate(() => req.end(bytes.subarray(split)));
  });
  assert.equal(result.status, 201);
  assert.equal(result.data.guest.name, "Nicolò Rossi");
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/bookings`,
    {
      method: "POST",
      body: JSON.stringify({ ...input, name: "x".repeat(17000) }),
    },
  );
  assert.equal(response.status, 413);
  assert.match((await response.json()).error, /too large/);
  assert.equal(store.read().bookings.length, 1);
});
/*/Fabian Berisha/*/