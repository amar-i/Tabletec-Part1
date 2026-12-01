/*/Fabian Berisha/*/
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { restaurant } from "./restaurant.mjs";
import { DomainError, restaurantClock, SLOTS, TIME_ZONE } from "./domain.mjs";

function json(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(value));
}
async function body(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 16384) throw new DomainError("Request too large.", 413);
    chunks.push(chunk);
  }
  // Decode once so a UTF-8 character split across network chunks stays intact.
  const data = Buffer.concat(chunks).toString("utf8");
  try {
    const value = JSON.parse(data);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error();
    return value;
  } catch {
    throw new DomainError("Send a valid JSON object.");
  }
}
export class HttpAdapter {
  constructor({ bookingService, menuService, kitchen, staffKey, root }) {
    Object.assign(this, {
      bookingService,
      menuService,
      kitchen,
      staffKey,
      root,
    });
  }
  createServer() {
    const { bookingService, menuService, kitchen, staffKey, root } = this;
    const staff = (req) => {
      if (req.headers["x-staff-key"] !== staffKey)
        throw new DomainError("Enter the staff demo key.", 401);
    };
    const files = {
      "/": "index.html",
      "/app.mjs": "app.mjs",
      "/style.css": "style.css",
    };
    for (const name of ["dining-room", "table-setting", "tagliatelle-funghi"])
      files[`/assets/${name}.jpg`] = `assets/${name}.jpg`;
    return http.createServer(async (req, res) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
      try {
        const url = new URL(req.url, "http://localhost");
        if (req.method === "GET" && Object.hasOwn(files, url.pathname)) {
          const name = files[url.pathname],
            type = name.endsWith(".jpg")
              ? "image/jpeg"
              : name.endsWith(".css")
                ? "text/css"
                : name.endsWith(".mjs")
                  ? "text/javascript"
                  : "text/html";
          res.writeHead(200, {
            "Content-Type":
              type === "image/jpeg" ? type : `${type}; charset=utf-8`,
          });
          res.end(fs.readFileSync(path.join(root, "public", name)));
          return;
        }
        if (req.method === "GET" && url.pathname === "/api/config")
          return json(res, 200, {
            ...restaurantClock(),
            timeZone: TIME_ZONE,
            slots: SLOTS,
            restaurant,
            platform: "Tabletec",
            demo: true,
          });
        if (req.method === "GET" && url.pathname === "/api/availability")
          return json(
            res,
            200,
            bookingService.availabilityFor(
              url.searchParams.get("date"),
              Number(url.searchParams.get("partySize")),
            ),
          );
        if (req.method === "GET" && url.pathname === "/api/menu")
          return json(
            res,
            200,
            bookingService.menuFor(
              url.searchParams.get("date"),
              url.searchParams.get("slot"),
            ),
          );
        if (req.method === "POST" && url.pathname === "/api/bookings")
          return json(res, 201, bookingService.create(await body(req)));
        const bookingRoute = url.pathname.match(
          /^\/api\/bookings\/([a-z0-9-]+)(\/cancel)?$/,
        );
        if (bookingRoute && req.method === "GET" && !bookingRoute[2])
          return json(
            res,
            200,
            bookingService.get(bookingRoute[1], req.headers["x-booking-token"]),
          );
        if (bookingRoute && req.method === "POST" && bookingRoute[2])
          return json(
            res,
            200,
            bookingService.cancel(
              bookingRoute[1],
              req.headers["x-booking-token"],
            ),
          );
        if (url.pathname.startsWith("/api/staff/")) {
          staff(req);
          if (req.method === "GET" && url.pathname === "/api/staff/kitchen")
            return json(res, 200, kitchen.pending());
          if (req.method === "GET" && url.pathname === "/api/staff/bookings")
            return json(res, 200, bookingService.listForStaff());
          const menuRoute = url.pathname.match(
            /^\/api\/staff\/menu\/([a-z]+)$/,
          );
          if (req.method === "PATCH" && menuRoute) {
            const input = await body(req);
            return json(
              res,
              200,
              menuService.setAvailability(menuRoute[1], input.available),
            );
          }
          const statusRoute = url.pathname.match(
            /^\/api\/staff\/bookings\/([a-z0-9-]+)$/,
          );
          if (req.method === "PATCH" && statusRoute)
            return json(
              res,
              200,
              bookingService.transition(
                statusRoute[1],
                (await body(req)).status,
              ),
            );
        }
        throw new DomainError("Page or endpoint not found.", 404);
      } catch (error) {
        if (!(error instanceof DomainError)) console.error(error);
        json(res, error.status || 500, {
          error: error.status
            ? error.message
            : "Something went wrong. Please try again.",
        });
      }
    });
  }
}
/*/Fabian Berisha/*/