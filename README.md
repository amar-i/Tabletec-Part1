# Tabletec

Our SWEN-383 project: table reservations and optional meal preorders for **Brace e Vino**, our example Italian restaurant. **Tabletec** is the service behind the restaurant website.

## Run locally

We use Node.js **24.10 or later**. No third-party application packages or external services are needed.

```sh
npm start
```

Open http://127.0.0.1:3400. Staff access is in the footer; the local demonstration key is `tabletec-local`. To use another key, set `TABLETEC_STAFF_KEY` before starting. This is a localhost demonstration with a shared staff key, not a public service.

```sh
npm test
```

Our 37 automated checks cover domain rules, persistence, rollback, independent-process contention, observers and the HTTP workflow. Tests use temporary data. Node 24.10 may print an experimental warning for its built-in SQLite module.

## Reports and UML

- [Part 2 report](deliverables/SWEN383_P2_Tabletec.pdf)
- [Final Part 2 UML: sources, PNG and SVG](docs/uml/part2/README.md)
- [Part 2 design notes](docs/part2-design.md)
- [Part 1 report](deliverables/SWEN383_P1_Tabletec.pdf)
- [Part 1 design baseline](docs/part1-design.md)
- [Photography and menu sources](docs/menu-and-visual-sources.md)

## Scope

Guests choose a date, party size and seating, optionally preorder dishes, then book with a name and email. A reference and private management key allow lookup and cancellation before seating. Staff see reservations and pending kitchen quantities, change menu availability, and mark guests seated or completed. Contact validation errors preserve the guest's meal selection; capacity conflicts reload the available choices.

We model one restaurant, five tables, parties of 1-6, and 90-minute seatings at 18:00, 19:30 and 21:00. Reservations cover the next 30 calendar days in Europe/Belgrade time. Meal preorders close 60 minutes before seating. Prices are server-owned integer cents; confirmed lines retain their original names, translations, ingredient flags and prices. We exclude payments, delivery, table combinations, waitlists, booking edits and multi-restaurant onboarding.

## Design

We apply **Strategy** to table allocation, **Builder** to reservation construction, and **Observer** to post-commit logging and kitchen updates. Allocation, construction and optional side effects can change separately from the booking workflow. Capacity checks and saving happen in the same SQLite transaction; Strategy alone does not prevent double bookings.

`server.mjs` wires the application together. `src/http-adapter.mjs` handles HTTP. `src/booking-service.mjs` coordinates booking use cases; `src/menu-service.mjs` handles menu availability. `src/domain.mjs` holds allocation and construction rules. `src/booking-events.mjs` contains the subject and observers. `src/sqlite-store.mjs` implements the synchronous snapshot/transaction contract.

## Storage and limits

The default database is `data/tabletec.sqlite`. If it is new and our older `data/tabletec.json` exists, we import that JSON once without changing the original file. Set `TABLETEC_DB` to use an isolated database; a custom path starts with the demonstration catalog and does not auto-import. `PORT` changes the listening port.

SQLite stores one JSON aggregate. `BEGIN IMMEDIATE` locks before reading, so concurrent local processes using this adapter cannot both claim stale capacity. Every writer must follow this contract; there is no database constraint on individual table allocations. We serialize writes and rewrite the aggregate, which suits our small example rather than a large service. The older JSON adapter remains for baseline comparisons and regression tests.

Observers run in memory after commit. Kitchen data is rebuilt at startup and reconciled from saved bookings on each desk refresh. Logs are not a durable notification queue. Real email delivery would need an outbox and retry handling. Public deployment would also need individual accounts, authorization, TLS and rate limiting.

## Rebuild the report

With Python and the packages in `tools/requirements-artifacts.txt` installed, run `python3 tools/build_part2.py`. It embeds the current final PNG diagrams and checks for five pages without overflowing the layout. To edit the diagrams, use the PlantUML commands in their README and then rebuild the report. The application itself needs only Node.js.
