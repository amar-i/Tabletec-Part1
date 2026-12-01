/*/Fabian Berisha/*/
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SqliteStore } from "./src/sqlite-store.mjs";
import { MenuService } from "./src/menu-service.mjs";
import { BookingService } from "./src/booking-service.mjs";
import {
  BookingEvents,
  BookingLogListener,
  KitchenBoard,
} from "./src/booking-events.mjs";
import {
  AvailabilityService,
  SmallestSuitableTable,
  ReservationBuilder,
} from "./src/domain.mjs";
import { HttpAdapter } from "./src/http-adapter.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const store = new SqliteStore(
  process.env.TABLETEC_DB || path.join(root, "data", "tabletec.sqlite"),
  {
    importFrom: process.env.TABLETEC_DB
      ? undefined
      : path.join(root, "data", "tabletec.json"),
  },
);
const events = new BookingEvents();
const kitchen = new KitchenBoard(store);
events.subscribe(new BookingLogListener());
events.subscribe(kitchen);
const bookingService = new BookingService(
  store,
  new AvailabilityService(new SmallestSuitableTable()),
  events,
  () => new Date(),
  () => new ReservationBuilder(),
);
const staffKey = process.env.TABLETEC_STAFF_KEY || "tabletec-local";
const server = new HttpAdapter({
  bookingService,
  menuService: new MenuService(store),
  kitchen,
  staffKey,
  root,
}).createServer();
const port = Number(process.env.PORT || 3400);
server.listen(port, "127.0.0.1", () =>
  console.log(
    `Tabletec local demo: http://127.0.0.1:${server.address().port}\nStaff demo key: ${staffKey === "tabletec-local" ? staffKey : "configured through environment"}\nSQLite local storage. No external services or email.`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () =>
    server.close(() => {
      store.close();
      process.exit(0);
    }),
  );
/*/Fabian Berisha/*/