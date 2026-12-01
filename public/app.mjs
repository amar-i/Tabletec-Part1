const $ = (id) => document.getElementById(id);
const money = (cents) =>
  new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(
    cents / 100,
  );
const state = {
  slot: null,
  menu: [],
  cart: new Map(),
  staffKey: "",
  loading: false,
  menuLoading: false,
  course: "All",
};
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const courseLabel = (course) =>
  ({
    All: "All",
    Antipasti: "Starters",
    Primi: "Pasta & risotto",
    Secondi: "Main courses",
    Dolci: "Desserts",
    Bevande: "Drinks",
  })[course] || course;
const porkLabel = (item) =>
  item.containsPork === true
    ? '<span class="pork-icon" role="img" aria-label="Contains pork" title="Contains pork"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 8 3.5 3.5 10 5.5M18.5 8l2-4.5L14 5.5"/><path d="M20 12.5c0 5-3.2 8-8 8s-8-3-8-8 3.2-7 8-7 8 2 8 7Z"/><ellipse cx="12" cy="15" rx="4.5" ry="3"/><path d="M10.5 14.5v1M13.5 14.5v1"/><circle cx="8" cy="10" r=".7" fill="currentColor" stroke="none"/><circle cx="16" cy="10" r=".7" fill="currentColor" stroke="none"/></svg></span>'
    : "";
const lineDescription = (line) =>
  `${escape(line.name)} ${porkLabel(line)}${line.englishName ? `<br><small>${escape(line.englishName)}</small>` : ""}`;
let messageTimer;
function message(text, error = false) {
  $("message").textContent = text;
  $("message").classList.toggle("error", error);
  $("message").hidden = false;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => ($("message").hidden = true), 9000);
}
async function api(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await res.json();
  if (!res.ok) {
    const error = new Error(data.error);
    error.status = res.status;
    throw error;
  }
  return data;
}
const scrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)")
  .matches
  ? "auto"
  : "smooth";
function view(name, scroll = true) {
  for (const id of ["guest", "manage", "staff"])
    $(id + "-view").hidden = id !== name;
  if (scroll) window.scrollTo({ top: 0, behavior: scrollBehavior });
}
function navigateTo(id) {
  const returning = $("guest-view").hidden;
  view("guest", false);
  if (returning) refresh();
  $(id).scrollIntoView({ behavior: scrollBehavior });
}
$("reserve-nav").onclick = () => navigateTo("booking");
$("story-nav").onclick = () => navigateTo("cucina");
$("menu-nav").onclick = () => navigateTo("menu-start");
$("manage-nav").onclick = $("footer-manage").onclick = () => view("manage");
$("staff-nav").onclick = () => {
  view("staff");
  if (state.staffKey)
    loadStaff().catch((error) => message(error.message, true));
};
for (const button of document.querySelectorAll("[data-scroll]"))
  button.onclick = () => navigateTo(button.dataset.scroll);
function displayDate(date) {
  return date
    ? new Intl.DateTimeFormat("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "Europe/Belgrade",
      }).format(new Date(date + "T12:00:00Z"))
    : "";
}
function renderCart() {
  $("summary-visit").textContent = state.slot
    ? `${state.slot} / ${$("party").value} ${$("party").value === "1" ? "guest" : "guests"}`
    : "Choose a seating";
  $("summary-date").textContent = displayDate($("date").value);
  let total = 0;
  const rows = [];
  for (const item of state.menu) {
    const quantity = state.cart.get(item.id) || 0;
    if (quantity) {
      total += quantity * item.priceCents;
      rows.push(
        `<div class="cart-line"><span>${quantity} × ${lineDescription(item)}</span><span>${money(quantity * item.priceCents)}</span></div>`,
      );
    }
  }
  $("cart").innerHTML =
    rows.join("") ||
    '<p class="muted">No dishes selected. You can book the table on its own.</p>';
  $("total").textContent = money(total);
  $("confirm").disabled = !state.slot || state.loading || state.menuLoading;
}
function renderMenu() {
  const categories = [...new Set(state.menu.map((item) => item.category))];
  const subtitles = {
    Antipasti: "01 / To start",
    Primi: "02 / Pasta & rice",
    Secondi: "03 / Grill & kitchen",
    Dolci: "04 / To finish",
    Bevande: "05 / Bar & cellar",
  };
  $("menu-filters").innerHTML = ["All", ...categories]
    .map(
      (course) =>
        `<button class="menu-filter ${state.course === course ? "active" : ""}" data-course="${escape(course)}" aria-pressed="${state.course === course}">${escape(courseLabel(course))}</button>`,
    )
    .join("");
  const visible = state.menu.filter(
    (item) =>
      (state.course === "All" || item.category === state.course) &&
      (!$("available-only").checked || (item.available && item.remaining > 0)),
  );
  $("menu-count").textContent =
    `${visible.length} menu ${visible.length === 1 ? "item" : "items"}${state.course === "All" ? "" : ` / ${courseLabel(state.course)}`}`;
  let html = "";
  for (const category of categories) {
    const items = visible.filter((item) => item.category === category);
    if (!items.length) continue;
    html += `<div class="course-heading"><h4>${escape(courseLabel(category))}</h4><span>${escape(subtitles[category] || "")}</span></div>`;
    html += items
      .map((item) => {
        const quantity = state.cart.get(item.id) || 0;
        const disabled =
          !item.available ||
          !item.remaining ||
          !state.slot ||
          state.menuLoading;
        return `<article class="menu-item ${!item.available ? "unavailable" : ""}"><div><div class="dish-heading"><h4 lang="it">${escape(item.name)} ${porkLabel(item)}</h4><strong class="menu-price">${money(item.priceCents)}</strong></div><p class="dish-english">${escape(item.englishName || "")}</p><p>${escape(item.description)}</p><p class="dish-details">${item.available ? `${item.remaining} portions available` : "Unavailable for new orders"}${item.diet ? ` / ${escape(item.diet)}` : ""}<br>Allergens: ${escape(item.allergens)}</p></div><div class="quantity" role="group" aria-label="Quantity of ${escape(item.name)}"><button data-item="${item.id}" data-delta="-1" aria-label="Remove one ${escape(item.name)}" ${!quantity ? "disabled" : ""}>−</button><output aria-label="Selected portions of ${escape(item.name)}">${quantity}</output><button data-item="${item.id}" data-delta="1" aria-label="Add one ${escape(item.name)}" ${disabled || quantity >= Math.min(12, item.remaining) ? "disabled" : ""}>+</button></div></article>`;
      })
      .join("");
  }
  $("menu").innerHTML =
    html ||
    '<p class="muted">No dishes match this selection. Try another course or turn off the availability filter.</p>';
}
$("menu-filters").onclick = (event) => {
  const button = event.target.closest("[data-course]");
  if (!button) return;
  state.course = button.dataset.course;
  renderMenu();
  $("menu-filters")
    .querySelector(`[data-course="${state.course}"]`)
    ?.focus({ preventScroll: true });
};
$("available-only").onchange = renderMenu;
$("menu").onclick = (event) => {
  const button = event.target.closest("[data-item]");
  if (!button || button.disabled) return;
  const item = state.menu.find((item) => item.id === button.dataset.item);
  if (!item) return;
  const quantity = Math.max(
    0,
    Math.min(
      12,
      item.remaining,
      (state.cart.get(item.id) || 0) + Number(button.dataset.delta),
    ),
  );
  state.cart.set(item.id, quantity);
  const delta = button.dataset.delta;
  renderMenu();
  renderCart();
  $("menu")
    .querySelector(
      `[data-item="${item.id}"][data-delta="${delta}"]:not(:disabled)`,
    )
    ?.focus({ preventScroll: true });
};
let refreshVersion = 0;
async function refresh() {
  const version = ++refreshVersion,
    oldSlot = state.slot;
  ++menuVersion;
  state.slot = null;
  state.cart.clear();
  renderCart();
  renderMenu();
  $("slots").textContent = "Checking...";
  try {
    const slots = await api(
      `/api/availability?date=${encodeURIComponent($("date").value)}&partySize=${$("party").value}`,
    );
    if (version !== refreshVersion) return;
    state.slot =
      slots.find((s) => s.available && s.slot === oldSlot)?.slot ||
      slots.find((s) => s.available)?.slot ||
      null;
    $("slots").innerHTML = slots
      .map(
        (s) =>
          `<button class="slot ${state.slot === s.slot ? "active" : ""}" data-slot="${s.slot}" aria-pressed="${state.slot === s.slot}" ${s.available ? "" : "disabled"}>${s.slot}</button>`,
      )
      .join("");
    $("slot-help").textContent = state.slot
      ? "Availability is checked again when you confirm."
      : "No tables available for this date and party size. Try another date.";
    for (const button of $("slots").querySelectorAll("button"))
      button.onclick = () => {
        state.slot = button.dataset.slot;
        refreshMenu();
        for (const b of $("slots").querySelectorAll("button")) {
          b.classList.toggle("active", b === button);
          b.setAttribute("aria-pressed", String(b === button));
        }
      };
    await refreshMenu();
  } catch (error) {
    if (version === refreshVersion) {
      $("slots").textContent = "Availability could not load.";
      message(error.message, true);
    }
  }
}
let menuVersion = 0;
async function refreshMenu() {
  const version = ++menuVersion;
  state.menuLoading = true;
  state.cart.clear();
  renderCart();
  renderMenu();
  try {
    const menu = await api(
      `/api/menu?date=${encodeURIComponent($("date").value)}&slot=${state.slot || "18:00"}`,
    );
    if (version !== menuVersion) return;
    state.menu = menu;
    renderMenu();
    renderCart();
  } catch (error) {
    if (version === menuVersion) {
      state.menu = [];
      message(error.message, true);
    }
  } finally {
    if (version === menuVersion) {
      state.menuLoading = false;
      renderMenu();
      renderCart();
    }
  }
}
$("date").onchange = refresh;
$("party").onchange = refresh;
function reservationHTML(b, includeKey = false) {
  return `<article class="reservation-card"><p class="eyebrow">${escape(b.status.toUpperCase())}</p><h2>${escape(b.date)} at ${escape(b.slot)}</h2><p>${escape(b.guest.name)} / ${b.partySize} guests / Table ${escape(b.tableId)}</p><p>Reference <code>${escape(b.id)}</code></p>${includeKey ? `<p>Save this private management key. You need it to look up or cancel this reservation.</p><code class="management-code">${escape(b.manageToken)}</code>` : ""}<p>${b.lines.length ? b.lines.map((l) => `${l.quantity} × ${lineDescription(l)}`).join("<br>") : "Table reservation without a meal preorder."}</p><p>Meal estimate: <strong>${money(b.totalCents)}</strong>. Pay at the restaurant.</p>${b.status === "confirmed" ? '<button class="secondary" id="cancel-booking">Cancel reservation</button>' : ""}</article>`;
}
function showReservation(b, includeKey = false) {
  $("reservation-result").innerHTML = reservationHTML(b, includeKey);
  const cancel = $("cancel-booking");
  if (cancel)
    cancel.onclick = async () => {
      try {
        cancel.disabled = true;
        const result = await api(`/api/bookings/${b.id}/cancel`, {
          method: "POST",
          headers: { "x-booking-token": $("management-key").value },
        });
        showReservation(result, includeKey);
        message(
          "Reservation cancelled. Your table and meal portions are released.",
        );
      } catch (error) {
        cancel.disabled = false;
        message(error.message, true);
      }
    };
}
$("booking-form").onsubmit = async (event) => {
  event.preventDefault();
  if (state.loading || state.menuLoading || !state.slot) return;
  state.loading = true;
  renderCart();
  try {
    const form = new FormData(event.target);
    const booking = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        name: form.get("name"),
        email: form.get("email"),
        date: $("date").value,
        slot: state.slot,
        partySize: Number($("party").value),
        items: [...state.cart]
          .filter(([, q]) => q > 0)
          .map(([itemId, quantity]) => ({ itemId, quantity })),
      }),
    });
    $("reference").value = booking.id;
    $("management-key").value = booking.manageToken;
    showReservation(booking, true);
    view("manage");
    message(
      "Your table is reserved. Save the reference and private management key.",
    );
    state.cart.clear();
    await refresh();
  } catch (error) {
    message(error.message, true);
    // Capacity conflicts require a new selection; contact errors keep the order.
    if (error.status === 409) await refresh();
  } finally {
    state.loading = false;
    renderCart();
  }
};
$("lookup-form").onsubmit = async (event) => {
  event.preventDefault();
  try {
    const b = await api(
      `/api/bookings/${encodeURIComponent($("reference").value.trim())}`,
      { headers: { "x-booking-token": $("management-key").value.trim() } },
    );
    showReservation(b);
  } catch (error) {
    $("reservation-result").textContent = "";
    message(error.message, true);
  }
};
async function loadStaff() {
  const headers = { "x-staff-key": state.staffKey };
  const bookings = await api("/api/staff/bookings", { headers });
  const menu = await api("/api/menu?date=" + $("date").value + "&slot=18:00");
  const kitchen = await api("/api/staff/kitchen", { headers });
  $("staff-kitchen").innerHTML = kitchen.length
    ? kitchen
        .map(
          (row) =>
            `<p>${escape(row.date)} / ${escape(row.slot)} / ${row.quantity} × ${lineDescription(row)}</p>`,
        )
        .join("")
    : '<p class="muted">No pending preorders.</p>';
  $("staff-content").hidden = false;
  $("staff-bookings").innerHTML = bookings.length
    ? bookings
        .map(
          (b) =>
            `<article class="reservation-card"><h3>${escape(b.date)} / ${escape(b.slot)} / ${escape(b.tableId)}</h3><p>${escape(b.guest.name)} / ${b.partySize} guests / ${escape(b.status)}</p><p>${b.lines.map((l) => `${l.quantity} × ${lineDescription(l)}`).join(", ") || "No preorder"}</p>${["confirmed", "seated"].includes(b.status) ? `<button class="secondary" data-booking="${b.id}" data-status="${b.status === "confirmed" ? "seated" : "completed"}">${b.status === "confirmed" ? "Mark seated" : "Mark completed"}</button>` : ""}</article>`,
        )
        .join("")
    : '<p class="muted">No reservations yet.</p>';
  for (const button of $("staff-bookings").querySelectorAll("button"))
    button.onclick = async () => {
      try {
        await api(`/api/staff/bookings/${button.dataset.booking}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify({ status: button.dataset.status }),
        });
        await loadStaff();
      } catch (error) {
        message(error.message, true);
      }
    };
  $("staff-menu").innerHTML = menu
    .map(
      (item) =>
        `<div class="staff-menu-row"><span>${lineDescription(item)}</span><button class="secondary" data-menu="${item.id}" data-available="${!item.available}">${item.available ? "Mark unavailable" : "Make available"}</button></div>`,
    )
    .join("");
  for (const button of $("staff-menu").querySelectorAll("button"))
    button.onclick = async () => {
      try {
        await api(`/api/staff/menu/${button.dataset.menu}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            available: button.dataset.available === "true",
          }),
        });
        await loadStaff();
      } catch (error) {
        message(error.message, true);
      }
    };
}
$("staff-login").onsubmit = async (event) => {
  event.preventDefault();
  state.staffKey = $("staff-key").value;
  try {
    await loadStaff();
  } catch (error) {
    $("staff-content").hidden = true;
    message(error.message, true);
  }
};
$("staff-refresh").onclick = async () => {
  try {
    await loadStaff();
  } catch (error) {
    message(error.message, true);
  }
};
try {
  const config = await api("/api/config");
  for (const element of document.querySelectorAll("[data-restaurant-name]"))
    element.textContent = config.restaurant.name;
  const date = new Date(config.date + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  $("date").value = date.toISOString().slice(0, 10);
  $("date").min = config.date;
  date.setUTCDate(date.getUTCDate() + 29);
  $("date").max = date.toISOString().slice(0, 10);
  await refresh();
} catch (error) {
  message("Could not connect to the local Tabletec server.", true);
}
