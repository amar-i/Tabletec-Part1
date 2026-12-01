# Our Part 2 design

## Project description and scope

Tabletec provides reservations and optional meal preorders for a restaurant. Brace e Vino is our example venue, not the name of the service. We preserve the dark evening design, Italian menu names with English translations, and English booking controls.

Our application supports availability, booking, receipt lookup, cancellation, menu availability, staff status changes and a pending kitchen board. We limit the model to five tables, three fixed 90-minute seatings, parties of 1-6 and a 30-day booking horizon. No payments, delivery, waitlists, table combinations, reservation edits or multi-restaurant onboarding are included.

## What changed from Part 1

| Part 1 baseline | Our final implementation | Reason |
| --- | --- | --- |
| JSON file with atomic replacement in one process | SQLite transaction locks before the capacity read | Separate local processes must not allocate the same remaining table or portions |
| HTTP routing and composition in `server.mjs` | Actual `HttpAdapter` class plus a small composition root | Match the UML boundary and keep HTTP out of business rules |
| Domain and application service in one module | `domain.mjs` and `booking-service.mjs` | Separate allocation/construction rules from use-case coordination |
| Function listeners; proposed observer classes only appeared in UML | Checked `notify(event)` contract, `BookingLogListener` and `KitchenBoard` | Make the Observer design concrete and useful |
| Creation and repeated-cancellation notifications only | Creation, first cancellation and successful status-change events | Avoid duplicate cancellation effects and maintain pending kitchen data |
| Advisory availability and post-save logs | Same rules plus independent-process, database failure and HTTP checks | Test behavior beyond one event loop |

We preserve the Part 1 PDF and diagram files. Our final class/component/sequence diagrams are under `docs/uml/part2/`. Plain-object shapes are explicitly marked `record`; they are not invented implementation classes.

## Three applied patterns and anticipated risks

### Strategy: capacity and allocation policy (Part 1 R1)

`AvailabilityService` receives a `TableSelectionStrategy`. `SmallestSuitableTable` minimizes unused seats and breaks ties by table ID; `FirstSuitableTable` uses candidate order. Both return one suitable free table or null without mutating the input. `BookingService` does not branch on concrete policy names. The composition root selects the default.

This addresses changes to allocation policy. It does not solve races. `SqliteStore.transaction()` starts `BEGIN IMMEDIATE`, reads the current aggregate, runs the callback and saves/commits only after all rules pass. Separate local processes use SQLite's writer lock. There is no normalized allocation table or unique allocation index; correctness depends on writers using this adapter and the booking rules. A larger system should normalize storage and add database constraints.

### Builder: optional preorder consistency (Part 1 R2)

`ReservationBuilder` collects the guest, visit and preorder, then builds a `Reservation`. Guest validation, completeness, visit validation, UUIDs, initial status, integer-cent total and owned snapshots belong to this construction step. A fresh builder is supplied per request. The application service validates table and kitchen capacity, quantities and catalog state before building.

Confirmed lines retain names, translations, pork flags and server-owned prices. Subsequent catalog edits do not rewrite the receipt. Invalid construction does not save a partial table booking because it runs inside the transaction. Builder adds steps; a validated factory could be simpler if the object stopped growing. The provider function in the composition root is a creation hook, not an additional GoF Factory Method implementation.

### Observer: independent kitchen and logging updates (Part 1 R3)

`BookingEvents` is the subject. `BookingLogListener` and `KitchenBoard` implement the structural `notify(event)` observer contract. Subscribers can unsubscribe. Each listener receives a clone; synchronous failures and rejected listener Promises are reported without stopping later listeners or undoing a committed booking. `publish()` does not await asynchronous observers. Creation, first cancellation and valid status changes publish after the transaction returns.

The kitchen board tracks confirmed/seated preorders and aggregates pending quantities by date, seating and menu item. Completed orders leave the pending board but still count against consumed portions for that seating. Cancelled orders release capacity. Startup and every board read rebuild from persisted bookings, recovering missed events or another local writer. The board is therefore a reconciled read model; Observer updates it immediately in this process, while reconciliation provides recovery. Removing observers does not block bookings.

These are best-effort in-process events, not guaranteed delivery. A crash between commit and publish can lose a log event. A transactional outbox, retries and idempotent consumers would be needed for email or an external kitchen integration.

## SOLID and GRASP in our code

- **SRP / high cohesion:** HTTP translates requests; application services coordinate use cases; availability owns capacity calculations; the builder constructs; the store persists; observers handle optional effects. `BookingService` still coordinates several booking use cases, which is acceptable at this scale.
- **OCP / polymorphism / protected variations:** another table policy or observer can be injected without changing `BookingService.create()`.
- **LSP:** both selection policies accept the same inputs, return a suitable table or null and preserve candidate input. Shared-contract tests check those obligations.
- **ISP:** callers need a small `select()` policy, `notify()` observer, or synchronous `read()/transaction()` store contract. `close()` belongs to infrastructure lifecycle handling.
- **DIP / low coupling:** the composition root injects storage, clock, allocation, events and a fresh builder provider. The service does not import SQLite or HTTP. These JavaScript contracts are structural; an asynchronous database cannot be substituted without changing the synchronous application contract.
- **GRASP Controller:** `BookingService` receives reservation use cases; `MenuService` receives menu administration.
- **Information Expert:** `AvailabilityService` derives free tables and remaining portions from the aggregate. **Creator:** the builder owns coherent reservation construction. **Pure Fabrication / Indirection:** the persistence adapter and event subject keep technical concerns out of reservation objects.

## Invariants and transaction boundaries

Only confirmed/seated bookings occupy tables. Every non-cancelled preorder consumes portions; completing a visit must not replenish stock already served. Cancellation is allowed only while confirmed and before seating; repeating a completed cancellation returns the saved result without another event. Check-in starts at the reserved time; only confirmed -> seated -> completed is allowed. Management keys are required for guest lookup/cancel and are excluded from staff listing responses. The kitchen response contains quantities, not guest details or keys. `BookingService.listForStaff()` owns the private-key filtering and visit sorting, so the HTTP adapter only delegates. Observer events contain the booking reference and date/seating/status/line snapshots; contact details and management keys stay out of the event payload.

Availability displayed earlier is advisory. Creation reads its clock and validates again after acquiring the write lock. A request that waits across the preorder cutoff or seating boundary is checked against the new time, not its earlier arrival time. A validation, builder or database-write failure rolls back. Events execute only after commit. Transactions must be synchronous; returning a Promise is rejected before saving. Database busy/IO failures fail the request rather than bypass the lock.

## Evaluation and limitations

`npm test`: **37 passed, 0 failed**, checked locally on November 29, 2026 with Node 24.10.0. Nineteen baseline tests cover domain rules, snapshots, policy substitution and JSON compatibility. Eighteen Part 2 tests cover SQLite persistence and rollback, rejected async callbacks, forced write failure, safe one-time import, observer behavior, kitchen lifecycle/reconciliation, log privacy, two independent-process races and the end-to-end HTTP workflow. Additional regression checks exercise lock-wait clock boundaries, staff list privacy and ownership, minimal event payloads, asynchronous observer failure, normalized contact details, split UTF-8 requests and oversized bodies. Each race produces one saved booking and one conflict. These are functional checks, not a load benchmark or a proof for arbitrary external writers.

We use a single JSON aggregate in SQLite, synchronous local IO, fixed seatings and a shared staff demonstration key. We do not claim production authentication, horizontal scalability, exactly-once notifications or real email delivery. The frontend remains a small view script; a full MVC framework is unnecessary for the current scope. Our server uses layered responsibilities, not a claim of complete textbook MVC.

## Sources

Course requirements: Valon Raca's November 15 update, the revised section calendar, the Part 2 submission folder, and the SWEN-383 syllabus. Technical references: Node.js v24.10.0 SQLite documentation and SQLite transaction documentation, linked in the report. Our previous report is the design baseline.


## Guest interaction refinements

Contact validation errors keep the selected meals so the guest can correct their details. A 409 capacity or availability conflict reloads choices for review. Meal quantities and confirmation wait for the current menu request; stale request errors do not overwrite the latest request's display. Request parsing counts bytes and decodes UTF-8 once, preserving names such as Nicolò when a network chunk splits an accented character. Persistent booking-request idempotency remains outside scope: an uncertain network result requires care before retrying.
