# Our final Part 2 UML

The PNG files are the diagram images included in our report. SVG files support zooming; `.puml` files are the editable sources. The diagrams directly under `docs/uml/` remain our Part 1 baseline.

- `architecture`: module boundaries and injected services.
- `domain`: reservation class and persisted record shapes. A `record` stereotype means a plain JavaScript object, not an implemented class. Catalog description/category/diet/allergen fields are omitted for readability.
- `patterns`: implemented Strategy, Builder and Observer participants. `BookingObserver` is a structural contract, not a JavaScript interface declaration.
- `booking-sequence`: successful booking, validation rollback and post-commit notification.

`SqliteStore` stores the aggregate as a JSON payload inside SQLite and locks before reading. There is no normalized booking table or database allocation uniqueness index. All writers must use the store transaction contract. `HttpAdapter.createServer()` returns the Node HTTP server; routing runs in its request callback.

Render with a local PlantUML installation, for example:

```sh
java -jar /path/to/plantuml.jar -tpng docs/uml/part2/*.puml
java -jar /path/to/plantuml.jar -tsvg docs/uml/part2/*.puml
```

Observer snapshots contain reference and kitchen fields only. `BookingService.listForStaff()` filters private tokens; the HTTP boundary delegates listing and queries `KitchenBoard.pending()` for the kitchen read model. The architecture diagram includes that separate query arrow. Creation reads its clock after acquiring the storage lock.
