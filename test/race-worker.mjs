/*/Fabian Berisha/*/
import { SqliteStore } from "../src/sqlite-store.mjs";
import { BookingService } from "../src/booking-service.mjs";
const store = new SqliteStore(process.argv[2]);
const transaction = store.transaction.bind(store);
store.transaction = (operation) =>
  transaction((state) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
    return operation(state);
  });
const service = new BookingService(
  store,
  undefined,
  undefined,
  () => new Date("2026-11-29T10:00:00Z"),
);
process.on("message", (input) => {
  try {
    process.send({ ok: true, booking: service.create(input) });
  } catch (error) {
    process.send({ ok: false, status: error.status, message: error.message });
  } finally {
    store.close();
    process.disconnect();
  }
});
process.send({ ready: true });
/*/Fabian Berisha/*/