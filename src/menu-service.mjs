/*/Fabian Berisha/*/
import { DomainError } from "./domain.mjs";

export class MenuService {
  constructor(store) {
    this.store = store;
  }

  setAvailability(itemId, available) {
    if (typeof available !== "boolean") {
      throw new DomainError("Availability must be true or false.");
    }
    return this.store.transaction((state) => {
      const item = state.menu.find((candidate) => candidate.id === itemId);
      if (!item) throw new DomainError("Meal not found.", 404);
      item.available = available;
      return item;
    });
  }
}
/*/Fabian Berisha/*/