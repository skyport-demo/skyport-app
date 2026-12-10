/* SkyPort single-page front end: router, views and API wiring. */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const fmtMoney = (n) =>
  "EGP " +
  Number(n || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const fmtTime = (iso) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const fmtDay = (iso) =>
  new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const fmtDate = (iso) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dur = (m) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const initials = (name) =>
  (name || "?").trim().split(/\s+/).slice(0, 2).map((p) => p[0].toUpperCase()).join("");
const tomorrow = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
};

const ICON = {
  plane: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21.5 2.5 2.9 9.8c-.9.35-.87 1.6.05 1.9l4.9 1.55 1.6 4.95c.3.9 1.55.95 1.9.06L21.5 2.5Z"/><path d="M9.4 13.9 21.5 2.5 8.2 12.2l1.2 1.7Z" fill="#fff" opacity=".55"/></svg>`,
  arrow: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12.5 5 5L20 6.5"/></svg>`,
  card: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/></svg>`,
  wallet: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H18a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H5.5A2.5 2.5 0 0 1 3 17.5v-10Z"/><path d="M16 12.5h3"/></svg>`,
  bank: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 10 12 4l9 6"/><path d="M5 10v8M19 10v8M9 10v8M15 10v8"/><path d="M3 20h18"/></svg>`,
  chevron: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg>`,
  seat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h6a3 3 0 0 1 3 3v8H7z"/><path d="M7 15h11a2 2 0 0 1 2 2v3"/><path d="M4 20v-6"/></svg>`,
  ticket: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h13A2.5 2.5 0 0 1 21 8.5v1a2.5 2.5 0 0 0 0 5v1A2.5 2.5 0 0 1 18.5 18h-13A2.5 2.5 0 0 1 3 15.5v-1a2.5 2.5 0 0 0 0-5z"/><path d="M13 8v1M13 12v1M13 16v1"/></svg>`,
  refund: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/></svg>`,
  cabin: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18"/><path d="M6 7h4M6 12h4M6 17h4M14 7h4M14 12h4M14 17h4"/></svg>`,
};

let holdTimer = null;

/* ------------------------------------------------------------------ router */
function parseHash() {
  const raw = (location.hash || "#/").replace(/^#/, "");
  const [path, query] = raw.split("?");
  return { path: path || "/", params: new URLSearchParams(query || "") };
}

function setView(html) {
  $("#view").innerHTML = html;
}

function toast(message, kind = "") {
  const box = $("#toast");
  box.textContent = message;
  box.className = "toast show " + kind;
  clearTimeout(box._timer);
  box._timer = setTimeout(() => (box.className = "toast " + kind), 4200);
}

function hideToast() {
  const box = $("#toast");
  if (!box) return;
  clearTimeout(box._timer);
  box.className = "toast";
}

function go(hash) {
  location.hash = hash;
}

async function render() {
  hideToast();
  if (holdTimer) {
    clearInterval(holdTimer);
    holdTimer = null;
  }
  const { path, params } = parseHash();
  renderHeader(path);
  window.scrollTo({ top: 0 });
  setView('<div class="spinner"></div>');
  try {
    if (path === "/") return await viewHome();
    if (path === "/flights") return await viewFlights();
    if (path === "/results") return await viewResults(params);
    if (path.startsWith("/flight/")) return await viewFlight(path.split("/")[2], params);
    if (path.startsWith("/pay/")) return await viewPay(path.split("/")[2]);
    if (path.startsWith("/done/")) return await viewDone(path.split("/")[2]);
    if (path.startsWith("/ticket/")) return await viewTicket(path.split("/")[2]);
    if (path === "/bookings") return await viewBookings();
    if (path === "/admin") return await viewAdmin();
    if (path === "/login") return await viewLogin(params);
    if (path === "/register") return await viewRegister(params);
    setView(`<div class="wrap page"><div class="empty"><h3>Page not found</h3>
      <p>The page you asked for does not exist.</p><a class="btn-secondary" href="#/">Back to search</a></div></div>`);
  } catch (err) {
    setView(`<div class="wrap page"><div class="empty"><h3>Something went wrong</h3>
      <p>${esc(err.message)}</p><a class="btn-secondary" href="#/">Back to search</a></div></div>`);
  }
}

/* ------------------------------------------------------------------ header */
function renderHeader(path) {
  const user = API.user();
  const active = (p) => (path === p ? "active" : "");
  $("#topbar").innerHTML = `
    <div class="wrap topbar-inner">
      <a class="brand" href="#/">${ICON.plane}<span>SkyPort</span></a>
      <nav class="nav">
        <a href="#/" class="${active("/")}">Home</a>
        <a href="#/flights" class="${active("/flights")}">Flights</a>
        <a href="#/bookings" class="${active("/bookings")}">My Bookings</a>
        ${user && user.role === "ADMIN" ? `<a href="#/admin" class="${active("/admin")}">Admin</a>` : ""}
      </nav>
      <div class="topbar-right">
        ${
          user
            ? `<div class="user-chip"><span class="avatar">${initials(user.full_name)}</span><span class="chip-name">${esc(user.full_name.split(" ")[0])}</span></div>
               <button class="link-quiet" id="sign-out">Sign out</button>`
            : `<a class="btn-ghost" href="#/login">Login / Sign Up</a>`
        }
      </div>
    </div>`;
  const out = $("#sign-out");
  if (out) {
    out.addEventListener("click", () => {
      API.clearSession();
      toast("Signed out");
      go("#/");
      renderHeader("/");
    });
  }
}

/* ------------------------------------------------------------------ home */
async function viewHome() {
  const airports = await API.request("/airports");
  const options = (selected) =>
    airports
      .map((a) => `<option value="${a.airport_code}" ${a.airport_code === selected ? "selected" : ""}>${esc(a.city)} (${a.airport_code})</option>`)
      .join("");

  const routes = [
    ["CAI", "DXB", "Cairo to Dubai"],
    ["CAI", "JED", "Cairo to Jeddah"],
    ["CAI", "IST", "Cairo to Istanbul"],
    ["CAI", "LHR", "Cairo to London"],
  ];
  // lowest real fare per route for the next 10 days (the cards used to show one
  // fixed number for every route, which was wrong for anything but the cheapest)
  const routeFares = await Promise.all(
    routes.map(([o, d]) =>
      API.request(`/flights?origin=${o}&destination=${d}&seat_class=ECONOMY`)
        .then((data) => data.flights || [])
        .catch(() => [])
    )
  );

  setView(`
    <section class="hero">
      <div class="wrap">
        <div class="hero-copy">
          <h1>Book Flights Seamlessly<br/>Across the Globe</h1>
          <p>Search live availability, pick your seat and pay in one short flow, on the SkyPort network.</p>
        </div>
        <div class="search-shell">
          <form class="search-card" id="search-form">
            <div class="search-grid">
              <div class="field"><label for="from">From</label><select id="from">${options("CAI")}</select></div>
              <div class="field"><label for="to">To</label><select id="to">${options("DXB")}</select></div>
              <div class="field"><label for="date">Departure</label><input type="date" id="date" value="${tomorrow()}" min="${tomorrow()}"/></div>
              <div class="field"><label for="pax">Passengers</label>
                <select id="pax">${[1, 2, 3, 4].map((n) => `<option value="${n}">${n} adult${n > 1 ? "s" : ""}</option>`).join("")}</select>
              </div>
              <div class="field"><label for="cabin">Cabin</label>
                <select id="cabin">
                  <option value="ECONOMY">Economy</option>
                  <option value="BUSINESS">Business</option>
                  <option value="FIRST">First</option>
                </select>
              </div>
              <button class="btn-search" type="submit">Search Flights</button>
            </div>
          </form>
        </div>
        <div class="feature-row">
          <a class="feature-card" href="#/flights">
            <span class="fc-icon">${ICON.seat}</span>
            <span><span class="fc-title">Live seat map</span><span class="fc-text">Every flight shows its real seat map, cabin by cabin.</span></span>
          </a>
          <a class="feature-card" href="#/bookings">
            <span class="fc-icon">${ICON.ticket}</span>
            <span><span class="fc-title">Instant e-ticket</span><span class="fc-text">Boarding pass and e-ticket issue as soon as payment clears.</span></span>
          </a>
          <a class="feature-card" href="#/bookings">
            <span class="fc-icon">${ICON.refund}</span>
            <span><span class="fc-title">Refunds by fare rule</span><span class="fc-text">Cancel 72h ahead for 90% back, 50% inside 72h, none inside 24h.</span></span>
          </a>
          <a class="feature-card" href="#/flights">
            <span class="fc-icon">${ICON.cabin}</span>
            <span><span class="fc-title">Three cabins</span><span class="fc-text">Economy, business and first, each priced per class.</span></span>
          </a>
        </div>
      </div>
    </section>

    <section class="wrap section">
      <div class="section-head">
        <h2>Popular routes</h2>
        <p>One-way fares, taxes added at checkout</p>
      </div>
      <div class="routes-grid">
        ${routes
          .map(([o, d, label], index) => {
            const cheapest = routeFares[index].reduce(
              (min, f) => (!min || f.price_per_seat < min.price_per_seat ? f : min),
              null
            );
            return `
          <a class="route-card" href="#/results?origin=${o}&destination=${d}&date=${tomorrow()}&class=ECONOMY&pax=1">
            <span class="rc-code">${o} ${ICON.arrow} ${d}</span>
            <span class="rc-city">${label}</span>
            <span class="rc-fare">${cheapest ? "From " + fmtMoney(cheapest.price_per_seat) : "See fares"}</span>
            <span class="rc-meta">${cheapest ? dur(cheapest.duration_minutes) + " non-stop" : "Daily departures"}</span>
          </a>`;
          })
          .join("")}
      </div>
    </section>
  `);

  $("#search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const from = $("#from").value;
    const to = $("#to").value;
    const date = $("#date").value;
    const pax = $("#pax").value;
    const cabin = $("#cabin").value;
    if (from === to) return toast("Choose two different airports", "error");
    if (!date) return toast("Pick a departure date", "error");
    sessionStorage.setItem("skyport_last_search", JSON.stringify({ origin: from, destination: to, date, pax, cabin }));
    go(`#/results?origin=${from}&destination=${to}&date=${date}&class=${cabin}&pax=${pax}`);
  });
}

/* ------------------------------------------------------------------ flights shortcut */
async function viewFlights() {
  let last = null;
  try {
    last = JSON.parse(sessionStorage.getItem("skyport_last_search") || "null");
  } catch (err) {
    last = null;
  }
  const s = last || { origin: "CAI", destination: "DXB", date: tomorrow(), pax: 1, cabin: "ECONOMY" };
  go(`#/results?origin=${s.origin}&destination=${s.destination}&date=${s.date}&class=${s.cabin}&pax=${s.pax}`);
}

/* ------------------------------------------------------------------ results */
const filterState = { maxPrice: 0, windows: new Set(), sort: "departure" };
let currentFlights = [];

async function viewResults(params) {
  const origin = (params.get("origin") || "CAI").toUpperCase();
  const destination = (params.get("destination") || "DXB").toUpperCase();
  const date = params.get("date") || tomorrow();
  const cabin = params.get("class") || "ECONOMY";
  const pax = Number(params.get("pax") || 1);

  const data = await API.request(
    `/flights?origin=${origin}&destination=${destination}&date=${date}&seat_class=${cabin}`
  );
  currentFlights = data.flights || [];
  filterState.windows = new Set();
  filterState.sort = "departure";
  const prices = currentFlights.map((f) => f.price_per_seat);
  filterState.maxPrice = prices.length ? Math.max(...prices) : 0;

  const windowCounts = {
    morning: currentFlights.filter((f) => new Date(f.departure_time).getHours() < 12).length,
    afternoon: currentFlights.filter((f) => {
      const h = new Date(f.departure_time).getHours();
      return h >= 12 && h < 18;
    }).length,
    evening: currentFlights.filter((f) => new Date(f.departure_time).getHours() >= 18).length,
  };

  const sample = currentFlights[0];
  const cityOf = (code) => {
    if (!sample) return code;
    if (sample.origin.code === code) return sample.origin.city;
    if (sample.destination.code === code) return sample.destination.city;
    return code;
  };

  setView(`
    <div class="wrap page">
      <div class="crumbs"><a href="#/">Home</a> / Flight results</div>
      <div class="page-head">
        <h1>${esc(cityOf(origin))} <span style="color:#9aa9bd">to</span> ${esc(cityOf(destination))}</h1>
        <p>${fmtDay(date)} - ${pax} passenger${pax > 1 ? "s" : ""} - ${cabin.charAt(0) + cabin.slice(1).toLowerCase()} class</p>
      </div>

      <div class="results-layout">
        <aside class="panel filter-card">
          <div class="filter-block">
            <div class="filter-title"><span>Price range</span><span id="price-cap">${fmtMoney(filterState.maxPrice)}</span></div>
            <input type="range" id="price-range" min="0" max="${filterState.maxPrice || 1}" value="${filterState.maxPrice}" step="100"/>
            <div class="range-labels"><span>${fmtMoney(0)}</span><span>${fmtMoney(filterState.maxPrice)}</span></div>
          </div>
          <div class="filter-block">
            <div class="filter-title"><span>Cabin class</span></div>
            ${["ECONOMY", "BUSINESS", "FIRST"]
              .map(
                (c) => `<label class="check"><input type="radio" name="cabin" value="${c}" ${c === cabin ? "checked" : ""}/> ${c.charAt(0) + c.slice(1).toLowerCase()}</label>`
              )
              .join("")}
          </div>
          <div class="filter-block">
            <div class="filter-title"><span>Departure</span></div>
            <label class="check"><input type="checkbox" value="morning" class="win"/> Morning (before 12)<span class="count">${windowCounts.morning}</span></label>
            <label class="check"><input type="checkbox" value="afternoon" class="win"/> Afternoon (12-18)<span class="count">${windowCounts.afternoon}</span></label>
            <label class="check"><input type="checkbox" value="evening" class="win"/> Evening (after 18)<span class="count">${windowCounts.evening}</span></label>
          </div>
          <div class="filter-block">
            <button class="btn-secondary" id="clear-filters" style="width:100%">Clear filters</button>
          </div>
        </aside>

        <section>
          <div class="result-bar">
            <div class="count"><b id="result-count">${currentFlights.length}</b> flights available</div>
            <select id="sort">
              <option value="departure">Sort: departure time</option>
              <option value="price">Sort: lowest price</option>
              <option value="duration">Sort: shortest trip</option>
            </select>
          </div>
          <div class="flight-list" id="flight-list"></div>
        </section>
      </div>
    </div>
  `);

  const paint = () => {
    let list = currentFlights.slice();
    if (filterState.maxPrice) list = list.filter((f) => f.price_per_seat <= filterState.maxPrice);
    if (filterState.windows.size) {
      list = list.filter((f) => {
        const h = new Date(f.departure_time).getHours();
        const slot = h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
        return filterState.windows.has(slot);
      });
    }
    if (filterState.sort === "price") list.sort((a, b) => a.price_per_seat - b.price_per_seat);
    else if (filterState.sort === "duration") list.sort((a, b) => a.duration_minutes - b.duration_minutes);
    else list.sort((a, b) => new Date(a.departure_time) - new Date(b.departure_time));

    $("#result-count").textContent = list.length;
    $("#flight-list").innerHTML = list.length
      ? list
          .map(
            (f) => `
        <article class="flight-card">
          <div class="airline-mark">${ICON.plane}</div>
          <div class="flight-main">
            <div class="times"><span>${fmtTime(f.departure_time)}</span><span class="times-arrow">&#8594;</span><span>${fmtTime(f.arrival_time)}</span></div>
            <div class="flight-meta">
              <span>Non-stop</span><span class="dot">&middot;</span><span>${dur(f.duration_minutes)}</span><span class="dot">&middot;</span><span>${f.flight_number}</span><span class="dot">&middot;</span><span>${f.seats_left} seats left</span>
              <span class="pill">${f.seat_class.charAt(0).toUpperCase() + f.seat_class.slice(1).toLowerCase()}</span>
            </div>
          </div>
          <div class="flight-price">
            <div class="amount">${fmtMoney(f.price_per_seat)}</div>
            <div class="per">per passenger, before tax</div>
          </div>
          <button class="btn-select btn-chev" data-flight="${f.flight_id}" aria-label="Select this flight">${ICON.chevron}</button>
        </article>`
          )
          .join("")
      : `<div class="empty"><h3>No flights match these filters</h3><p>Widen the price range or clear the filters.</p></div>`;

    $$(".btn-select").forEach((btn) =>
      btn.addEventListener("click", () => {
        go(`#/flight/${btn.dataset.flight}?class=${cabin}&pax=${pax}`);
      })
    );
  };

  $("#price-range").addEventListener("input", (e) => {
    filterState.maxPrice = Number(e.target.value);
    $("#price-cap").textContent = fmtMoney(filterState.maxPrice);
    paint();
  });
  $$(".win").forEach((box) =>
    box.addEventListener("change", () => {
      if (box.checked) filterState.windows.add(box.value);
      else filterState.windows.delete(box.value);
      paint();
    })
  );
  $("#sort").addEventListener("change", (e) => {
    filterState.sort = e.target.value;
    paint();
  });
  $("#clear-filters").addEventListener("click", () => {
    filterState.maxPrice = prices.length ? Math.max(...prices) : 0;
    filterState.windows = new Set();
    filterState.sort = "departure";
    $("#price-range").value = filterState.maxPrice;
    $("#price-cap").textContent = fmtMoney(filterState.maxPrice);
    $$(".win").forEach((b) => (b.checked = false));
    $("#sort").value = "departure";
    paint();
  });
  $$('input[name="cabin"]').forEach((radio) =>
    radio.addEventListener("change", (e) => {
      go(`#/results?origin=${origin}&destination=${destination}&date=${date}&class=${e.target.value}&pax=${pax}`);
    })
  );

  paint();
}

/* ------------------------------------------------------------------ flight + seat map */
async function viewFlight(flightId, params) {
  const cabin = params.get("class") || "ECONOMY";
  const pax = Number(params.get("pax") || 1);
  const [flight, seatData] = await Promise.all([
    API.request(`/flights/${flightId}?seat_class=${cabin}`),
    API.request(`/flights/${flightId}/seats`),
  ]);
  const seats = seatData.seats || [];
  const selected = new Map();
  const user = API.user();
  // seats picked before signing in survive the sign-in round trip
  const selKey = "skyport_selected_" + flightId;
  const savedSeats = (() => {
    try {
      const list = JSON.parse(sessionStorage.getItem(selKey) || "[]");
      return Array.isArray(list) ? list.map(String) : [];
    } catch (err) {
      return [];
    }
  })();
  const saveSelection = () =>
    sessionStorage.setItem(selKey, JSON.stringify(Array.from(selected.keys())));

  const seatBtn = (s) => {
    const cls = s.seat_class.toLowerCase();
    const isSelected = s.is_available && savedSeats.includes(String(s.seat_id));
    return `<button class="seat ${cls} ${s.is_available ? "" : "taken"} ${isSelected ? "selected" : ""}" data-seat="${s.seat_id}"
      data-number="${s.seat_number}" data-class="${s.seat_class}" ${s.is_available ? "" : "disabled"}
      title="${s.seat_number} - ${s.seat_class}">${s.seat_number}</button>`;
  };

  const rowsHtml = (() => {
    const byClass = {};
    seats.forEach((s) => (byClass[s.seat_class] = byClass[s.seat_class] || []).push(s));
    let html = '<div class="seat-map"><div class="seat-nose"></div>';
    ["FIRST", "BUSINESS", "ECONOMY"].forEach((cls) => {
      const list = byClass[cls];
      if (!list || !list.length) return;
      html += `<div class="cabin-label">${cls} cabin</div>`;
      const rows = {};
      list.forEach((s) => {
        const row = s.seat_number.replace(/[A-F]$/, "");
        (rows[row] = rows[row] || []).push(s);
      });
      Object.keys(rows)
        .sort((a, b) => Number(a) - Number(b))
        .forEach((row) => {
          html += '<div class="seat-row">';
          html += `<span class="seat-row-num">${row}</span>`;
          rows[row]
            .sort((a, b) => a.seat_number.localeCompare(b.seat_number))
            .forEach((s, index) => {
              // a 3-3 cabin layout: an aisle between the C and D seats
              if (index === 3) html += '<span class="aisle"></span>';
              html += seatBtn(s);
            });
          html += "</div>";
        });
    });
    return html + "</div>";
  })();

  setView(`
    <div class="wrap page">
      <div class="crumbs"><a href="#/">Home</a> / <a href="#/results?origin=${flight.origin.code}&destination=${flight.destination.code}&date=${flight.departure_time.slice(0, 10)}&class=${cabin}&pax=${pax}">Results</a> / Select seats</div>
      <div class="page-head">
        <h1>${esc(flight.origin.city)} to ${esc(flight.destination.city)}</h1>
        <p>${flight.flight_number} - ${fmtDay(flight.departure_time)}, ${fmtTime(flight.departure_time)} to ${fmtTime(flight.arrival_time)} - ${dur(flight.duration_minutes)}</p>
      </div>

      <div class="steps">
        <div class="step done"><span class="num">1</span> Choose flight</div><span class="sep"></span>
        <div class="step current"><span class="num">2</span> Seats and passenger</div><span class="sep"></span>
        <div class="step"><span class="num">3</span> Payment</div><span class="sep"></span>
        <div class="step"><span class="num">4</span> E-ticket</div>
      </div>

      <div class="booking-layout">
        <div class="panel">
          <div class="panel-head">Passenger information</div>
          <div class="panel-body">
            ${
              user
                ? `<div class="form-row"><label>Full name (on the ticket)</label>
                     <input id="pax-name" value="${esc(user.full_name)}"/></div>
                   <div class="form-row"><label>Email</label>
                     <input value="${esc(user.email)}" disabled/></div>
                   <div class="form-row"><label>Passport number</label>
                     <input value="${esc(user.passport_no || "Not on file")}" disabled/></div>
                   <div class="form-hint">These come from your SkyPort account.</div>`
                : `<p style="margin:0 0 12px;color:var(--muted);font-size:13.5px">Sign in to book these seats and keep the ticket in your account.</p>
                   <a class="btn-primary" style="display:block;text-align:center;text-decoration:none" href="#/login?next=${encodeURIComponent(location.hash)}">Sign in to continue</a>`
            }
          </div>
        </div>

        <div class="panel seat-panel">
          <div class="panel-head">Select your seat${pax > 1 ? "s" : ""} <span style="font-weight:400;font-size:12.5px">${pax} needed</span></div>
          <div class="seat-legend">
            <span><i class="legend-dot" style="background:#e8f1fe;border:1px solid #c3d6f2"></i>Available</span>
            <span><i class="legend-dot" style="background:#1b6cf0"></i>Selected</span>
            <span><i class="legend-dot" style="background:#eef2f7;border:1px solid #e2e8f0"></i>Taken</span>
            <span><i class="legend-dot" style="background:#e7e2fb;border:1px solid #c6baf0"></i>Business</span>
            <span><i class="legend-dot" style="background:#fdf0d5;border:1px solid #e8c98c"></i>First</span>
          </div>
          <div class="seat-map-scroll">${rowsHtml}</div>
        </div>

        <div class="side-col">
          <div class="panel">
            <div class="panel-head">Payment method</div>
            <div class="panel-body">
              <div class="pay-methods">
                <div class="pay-method active">${ICON.card} Credit card</div>
              </div>
              <div class="form-hint" style="margin-top:10px">Payment is simulated in this demo: the card goes through the SkyPort gateway.</div>
            </div>
          </div>
          <div class="panel">
            <div class="panel-head">Summary</div>
            <div class="panel-body">
              <div id="seat-chips" class="seat-chips">No seat selected yet</div>
              <div id="summary-lines"></div>
              <button class="btn-primary" id="continue" disabled>Continue to payment</button>
              <div class="form-hint" style="text-align:center;margin-top:10px">Seats are held for 15 minutes once you continue.</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `);

  const baseFare = (() => {
    const fare = (flight.fares || []).find((f) => f.seat_class === cabin);
    return flight.price_per_seat / (fare ? fare.multiplier : 1);
  })();
  const priceFor = (cls) => {
    const fare = (flight.fares || []).find((f) => f.seat_class === cls);
    return Math.round(baseFare * (fare ? fare.multiplier : 1) * 100) / 100;
  };

  const refreshSummary = () => {
    const chosen = Array.from(selected.values());
    const subtotal = chosen.reduce((sum, s) => sum + priceFor(s.cls), 0);
    const taxes = Math.round(subtotal * 0.14 * 100) / 100;
    const fees = 300 * chosen.length;
    const total = Math.round((subtotal + taxes + fees) * 100) / 100;
    $("#seat-chips").innerHTML = chosen.length
      ? chosen
          .map((s) => `<span class="seat-chip">${s.number}</span>`)
          .join("")
      : "No seat selected yet";
    $("#summary-lines").innerHTML = `
      <div class="summary-line"><span>Seat fare${chosen.length > 1 ? "s" : ""} (${chosen.length})</span><span>${fmtMoney(subtotal)}</span></div>
      <div class="summary-line"><span>Taxes (14%)</span><span>${fmtMoney(taxes)}</span></div>
      <div class="summary-line"><span>Service fee (300 x ${chosen.length})</span><span>${fmtMoney(fees)}</span></div>
      <div class="summary-line total"><span>Total</span><span>${fmtMoney(total)}</span></div>`;
    $("#continue").disabled = !API.user() || chosen.length === 0;
  };

  $$(".seat").forEach((btn) =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.seat;
      if (selected.has(id)) {
        selected.delete(id);
        btn.classList.remove("selected");
      } else {
        if (selected.size >= pax) {
          return toast(`You can pick ${pax} seat${pax > 1 ? "s" : ""} for ${pax} passenger${pax > 1 ? "s" : ""}`, "error");
        }
        selected.set(id, { number: btn.dataset.number, cls: btn.dataset.class });
        btn.classList.add("selected");
      }
      saveSelection();
      refreshSummary();
    })
  );

  seats.forEach((s) => {
    if (s.is_available && savedSeats.includes(String(s.seat_id)) && selected.size < pax) {
      selected.set(String(s.seat_id), { number: s.seat_number, cls: s.seat_class });
    }
  });

  refreshSummary();

  const cont = $("#continue");
  if (cont) {
    cont.addEventListener("click", async () => {
      if (!API.user()) return go(`#/login?next=${encodeURIComponent(location.hash)}`);
      if (!selected.size) return toast("Pick at least one seat", "error");
      cont.disabled = true;
      cont.textContent = "Holding your seats...";
      try {
        const booking = await API.request("/bookings", {
          method: "POST",
          auth: true,
          body: {
            flight_id: Number(flightId),
            seat_ids: Array.from(selected.keys()).map(Number),
            passenger_name: ($("#pax-name") && $("#pax-name").value.trim()) || null,
          },
        });
        go(`#/pay/${booking.booking_ref}`);
        sessionStorage.removeItem(selKey);
      } catch (err) {
        toast(err.message, "error");
        cont.disabled = false;
        cont.textContent = "Continue to payment";
      }
    });
  }
}

/* ------------------------------------------------------------------ payment */
async function viewPay(ref) {
  if (!API.user()) return go(`#/login?next=${encodeURIComponent(location.hash)}`);
  const booking = await API.request(`/bookings/${ref}`, { auth: true });
  if (booking.status !== "PENDING") {
    return go(booking.status === "CONFIRMED" ? `#/done/${ref}` : `#/bookings`);
  }

  setView(`
    <div class="wrap page">
      <div class="crumbs"><a href="#/">Home</a> / Payment</div>
      <div class="page-head"><h1>Payment</h1><p>Booking ${booking.booking_ref} - ${booking.flight_number} - ${fmtDay(booking.departure_time)}</p></div>

      <div class="steps">
        <div class="step done"><span class="num">1</span> Choose flight</div><span class="sep"></span>
        <div class="step done"><span class="num">2</span> Seats and passenger</div><span class="sep"></span>
        <div class="step current"><span class="num">3</span> Payment</div><span class="sep"></span>
        <div class="step"><span class="num">4</span> E-ticket</div>
      </div>

      <div class="booking-layout pay-layout">
        <div class="panel">
          <div class="panel-head">Card details <span id="hold-timer" style="font-weight:400;font-size:12.5px"></span></div>
          <div class="panel-body">
            <div class="notice info">Demo gateway: no real money moves. Any card number is accepted, and a number ending in 0000 is declined on purpose.</div>
            <form id="pay-form">
              <div class="form-row"><label>Card number</label><input id="card" inputmode="numeric" placeholder="4111 1111 1111 1111" value="4111 1111 1111 1111"/></div>
              <div class="form-row"><label>Name on card</label><input id="holder" value="${esc(booking.passenger_name || API.user().full_name)}"/></div>
              <div class="form-grid">
                <div class="form-row"><label>Expiry</label><input id="exp" placeholder="MM/YY" value="12/28"/></div>
                <div class="form-row"><label>CVC</label><input id="cvc" placeholder="123" value="123"/></div>
              </div>
              <button class="btn-primary" id="pay-button" type="submit">Pay ${fmtMoney(booking.total_amount)}</button>
            </form>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">Booking summary</div>
          <div class="panel-body">
            <div class="summary-line"><span>Flight</span><span>${booking.flight_number}</span></div>
            <div class="summary-line"><span>Route</span><span>${booking.route || ""}</span></div>
            <div class="summary-line"><span>Date</span><span>${fmtDay(booking.departure_time)}</span></div>
            <div class="summary-line"><span>Seats</span><span>${booking.seats.map((s) => s.seat_number).join(", ")}</span></div>
            <div class="summary-line"><span>Passenger</span><span>${esc(booking.passenger_name || "")}</span></div>
            <div class="summary-line total"><span>Amount due</span><span>${fmtMoney(booking.total_amount)}</span></div>
          </div>
        </div>
      </div>
    </div>
  `);

  const expires = new Date(booking.expires_at).getTime();
  const tick = () => {
    const left = Math.max(0, expires - Date.now());
    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000);
    const el = $("#hold-timer");
    if (!el) return;
    el.textContent = left > 0 ? `Seats held for ${m}:${String(s).padStart(2, "0")}` : "Hold expired";
    if (left <= 0) clearInterval(holdTimer);
  };
  tick();
  holdTimer = setInterval(tick, 1000);

  $("#pay-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const card = $("#card").value.replace(/\s+/g, "");
    if (card.length < 12) return toast("Enter a card number", "error");
    const button = $("#pay-button");
    button.disabled = true;
    button.textContent = "Contacting the gateway...";
    try {
      await API.request(`/bookings/${ref}/pay`, {
        method: "POST",
        auth: true,
        body: { card_number: card, card_holder: $("#holder").value.trim() || "SkyPort Passenger", method: "CARD" },
      });
      go(`#/done/${ref}`);
    } catch (err) {
      toast(err.message, "error");
      button.disabled = false;
      button.textContent = `Pay ${fmtMoney(booking.total_amount)}`;
    }
  });
}

/* ------------------------------------------------------------------ confirmation */
async function viewDone(ref) {
  const booking = await API.request(`/bookings/${ref}`, { auth: true });
  setView(`
    <div class="wrap page">
      <div class="confirm-hero">
        <div class="tick">${ICON.check}</div>
        <h1>You are booked</h1>
        <p>Booking <b>${booking.booking_ref}</b> is confirmed and the e-ticket is in your account.</p>
      </div>
      ${boardingPass(booking, booking.seats[0], booking.tickets[0] ? booking.tickets[0].ticket_no : "")}
      <div class="cta-row">
        <a class="btn-secondary" href="#/bookings">My bookings</a>
        <a class="btn-select" href="#/ticket/${booking.booking_ref}">View e-ticket ${ICON.chevron}</a>
      </div>
    </div>
  `);
}

function boardingPass(booking, seat, ticketNo) {
  const pnr = booking.booking_ref || "------";
  const cells = Array.from({ length: 81 }, (_, i) => {
    const seed = pnr.charCodeAt(i % pnr.length) * (i + 7);
    return `<i class="${seed % 3 === 0 ? "off" : ""}"></i>`;
  }).join("");
  const [origin, destination] = (booking.route || "--").split("-");
  return `
    <div class="pass">
      <div class="pass-main">
        <div class="pass-head">
          <div class="pass-brand">${ICON.plane} SkyPort</div>
          <span class="status ${booking.status.toLowerCase()}">${booking.status}</span>
        </div>
        <div class="pass-route">
          <div><div class="code">${origin}</div><div class="city">${esc(booking.origin_city || "Departure")}</div></div>
          <div class="line">${ICON.plane}</div>
          <div style="text-align:right"><div class="code">${destination}</div><div class="city">${esc(booking.destination_city || "Arrival")}</div></div>
        </div>
        <div class="pass-grid">
          <div><div class="k">Passenger</div><div class="v">${esc(booking.passenger_name || "")}</div></div>
          <div><div class="k">Flight</div><div class="v">${booking.flight_number}</div></div>
          <div><div class="k">Date</div><div class="v">${fmtDate(booking.departure_time)}</div></div>
          <div><div class="k">Boarding</div><div class="v">${fmtTime(booking.departure_time)}</div></div>
          <div><div class="k">Seat</div><div class="v">${seat ? seat.seat_number : "-"}</div></div>
          <div><div class="k">Class</div><div class="v">${seat ? seat.seat_class : "-"}</div></div>
          <div><div class="k">Gate</div><div class="v">B${(pnr.charCodeAt(0) % 9) + 1}</div></div>
          <div><div class="k">Terminal</div><div class="v">${(pnr.charCodeAt(1) % 3) + 1}</div></div>
        </div>
      </div>
      <div class="pass-stub">
        <div class="qr">${cells}</div>
        <div class="pnr">PNR<b>${pnr}</b></div>
        ${ticketNo ? `<div class="pnr" style="font-size:10.5px">Ticket ${ticketNo}</div>` : ""}
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ ticket */
async function viewTicket(ref) {
  const booking = await API.request(`/bookings/${ref}`, { auth: true });
  setView(`
    <div class="wrap page">
      <div class="crumbs"><a href="#/">Home</a> / <a href="#/bookings">My bookings</a> / E-ticket</div>
      <div class="page-head"><h1>E-ticket</h1><p>${booking.tickets.length} ticket${booking.tickets.length > 1 ? "s" : ""} for booking ${booking.booking_ref}</p></div>
      ${booking.seats
        .map((seat, index) => boardingPass(booking, seat, booking.tickets[index] ? booking.tickets[index].ticket_no : ""))
        .join("")}
      <div class="cta-row">
        <a class="btn-secondary" href="#/bookings">Back to my bookings</a>
      </div>
    </div>
  `);
}

/* ------------------------------------------------------------------ my bookings */
async function viewBookings() {
  if (!API.user()) return go(`#/login?next=${encodeURIComponent("#/bookings")}`);
  const bookings = await API.request("/bookings", { auth: true });
  setView(`
    <div class="wrap page">
      <div class="page-head"><h1>My bookings</h1><p>Every booking on this account, with its current status.</p></div>
      ${
        bookings.length
          ? bookings
              .map(
                (b) => `
        <div class="booking-row">
          <div>
            <div class="ref">${b.booking_ref}</div>
            <span class="status ${b.status.toLowerCase()}">${b.status}</span>
          </div>
          <div>
            <div class="route">${b.route || b.flight_number}</div>
            <div class="sub">${b.flight_number} - ${fmtDay(b.departure_time)} - seats ${b.seats.map((s) => s.seat_number).join(", ")}</div>
          </div>
          <div>
            <div style="font-weight:700">${fmtMoney(b.total_amount)}</div>
            <div class="sub">${b.tickets.length} e-ticket${b.tickets.length === 1 ? "" : "s"}</div>
          </div>
          <div class="actions">
            ${b.status === "CONFIRMED" ? `<a class="btn-secondary" href="#/ticket/${b.booking_ref}">E-ticket</a>` : ""}
            ${b.status === "PENDING" ? `<a class="btn-secondary" href="#/pay/${b.booking_ref}">Pay</a>` : ""}
            ${b.status === "PENDING" || b.status === "CONFIRMED" ? `<button class="btn-danger" data-cancel="${b.booking_ref}">Cancel</button>` : ""}
          </div>
        </div>`
              )
              .join("")
          : `<div class="empty"><h3>No bookings yet</h3><p>Search a flight and your first booking shows up here.</p>
             <a class="btn-select" href="#/" style="display:inline-flex">Search flights ${ICON.arrow}</a></div>`
      }
    </div>
  `);

  $$("[data-cancel]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const ref = btn.dataset.cancel;
      if (!confirm(`Cancel booking ${ref}? Refund follows the fare rules: 90% at 72h or more before departure, 50% within 72h, 0% within 24h.`)) return;
      btn.disabled = true;
      try {
        const result = await API.request(`/bookings/${ref}/cancel`, {
          method: "POST",
          auth: true,
          body: { reason: "Cancelled from the web app" },
        });
        toast(
          result.refund_amount > 0
            ? `Booking ${ref} cancelled. Refund of ${fmtMoney(result.refund_amount)} is pending approval.`
            : `Booking ${ref} cancelled. No refund applies for this fare.`
        );
        render();
      } catch (err) {
        toast(err.message, "error");
        btn.disabled = false;
      }
    })
  );
}

/* ------------------------------------------------------------------ auth */
async function viewLogin(params) {
  const next = params.get("next") || "#/";
  setView(`
    <div class="wrap auth-wrap">
      <div class="panel auth-card">
        <h1>Welcome back</h1>
        <p class="lead">Sign in to book seats and keep your e-tickets.</p>
        <form id="login-form">
          <div class="form-row"><label>Email</label><input id="email" type="email" autocomplete="username" required/></div>
          <div class="form-row"><label>Password</label><input id="password" type="password" autocomplete="current-password" required/></div>
          <button class="btn-primary" type="submit">Sign in</button>
        </form>
        <div class="switch">New to SkyPort? <a href="#/register?next=${encodeURIComponent(next)}">Create an account</a></div>
        <div class="form-hint" style="text-align:center;margin-top:14px">Demo passenger: kareem@skyport.com / Test@12345</div>
      </div>
    </div>
  `);

  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const data = await API.request("/auth/login", {
        method: "POST",
        body: { email: $("#email").value.trim(), password: $("#password").value },
      });
      API.setSession(data.token, data.user);
      toast(`Welcome, ${data.user.full_name.split(" ")[0]}`);
      go(next);
    } catch (err) {
      toast(err.message, "error");
    }
  });
}

async function viewRegister(params) {
  const next = params.get("next") || "#/";
  setView(`
    <div class="wrap auth-wrap">
      <div class="panel auth-card">
        <h1>Create your account</h1>
        <p class="lead">One account keeps your bookings, seats and e-tickets together.</p>
        <form id="register-form">
          <div class="form-row"><label>Full name</label><input id="name" required/></div>
          <div class="form-row"><label>Email</label><input id="email" type="email" required/></div>
          <div class="form-row"><label>Password</label><input id="password" type="password" minlength="8" required/>
            <div class="form-hint">At least 8 characters.</div></div>
          <div class="form-grid">
            <div class="form-row"><label>Passport number</label><input id="passport" placeholder="A12345678"/></div>
            <div class="form-row"><label>Phone</label><input id="phone" placeholder="+20..."/></div>
          </div>
          <button class="btn-primary" type="submit">Create account</button>
        </form>
        <div class="switch">Already registered? <a href="#/login?next=${encodeURIComponent(next)}">Sign in</a></div>
      </div>
    </div>
  `);

  $("#register-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const email = $("#email").value.trim();
      const password = $("#password").value;
      await API.request("/auth/register", {
        method: "POST",
        body: {
          full_name: $("#name").value.trim(),
          email,
          password,
          passport_no: $("#passport").value.trim() || null,
          phone: $("#phone").value.trim() || null,
        },
      });
      const data = await API.request("/auth/login", { method: "POST", body: { email, password } });
      API.setSession(data.token, data.user);
      toast("Account created");
      go(next);
    } catch (err) {
      toast(err.message, "error");
    }
  });
}

/* ------------------------------------------------------------------ admin */
async function viewAdmin() {
  const user = API.user();
  if (!user) return go(`#/login?next=${encodeURIComponent("#/admin")}`);
  if (user.role !== "ADMIN") {
    setView(`<div class="wrap page"><div class="empty"><h3>Staff area</h3>
      <p>This page is for admin accounts. You are signed in as ${esc(user.email)}.</p>
      <a class="btn-secondary" href="#/">Back to search</a></div></div>`);
    return;
  }

  const [report, refunds, bookings, airports, aircraft] = await Promise.all([
    API.request("/admin/reports/sales", { auth: true }),
    API.request("/admin/refunds", { auth: true }),
    API.request("/admin/bookings", { auth: true }),
    API.request("/airports"),
    API.request("/aircraft"),
  ]);

  const pending = refunds.filter((r) => r.status === "PENDING");
  const airportOptions = (selected) =>
    airports
      .map(
        (a) =>
          `<option value="${a.airport_code}" ${a.airport_code === selected ? "selected" : ""}>${esc(a.city)} (${a.airport_code})</option>`
      )
      .join("");

  setView(`
    <div class="wrap page">
      <div class="page-head"><h1>Admin</h1><p>Sales, refunds, bookings and new flights on the SkyPort network.</p></div>

      <div class="stat-grid">
        <div class="stat-card"><div class="k">Payments</div><div class="v">${report.payments}</div></div>
        <div class="stat-card"><div class="k">Gross revenue</div><div class="v">${fmtMoney(report.gross_revenue)}</div></div>
        <div class="stat-card"><div class="k">Refunded</div><div class="v">${fmtMoney(report.refunded)}</div></div>
        <div class="stat-card"><div class="k">Net revenue</div><div class="v">${fmtMoney(report.net_revenue)}</div></div>
      </div>

      <div class="admin-layout">
        <div>
          <div class="panel" style="margin-bottom:20px">
            <div class="panel-head">Refunds waiting for approval <span style="font-weight:400;font-size:12.5px">${pending.length} pending</span></div>
            <div class="panel-body">
              ${
                pending.length
                  ? `<div class="table-scroll"><table class="data-table">
                      <thead><tr><th>Booking</th><th>Amount</th><th>Reason</th><th>Requested</th><th></th></tr></thead>
                      <tbody>${pending
                        .map(
                          (r) => `<tr>
                          <td>${esc(r.booking_ref)}</td>
                          <td>${fmtMoney(r.amount)}</td>
                          <td>${esc(r.reason || "")}</td>
                          <td>${fmtDate(r.requested_at)}</td>
                          <td style="text-align:right"><button class="btn-secondary" data-approve="${r.refund_id}">Approve</button></td>
                        </tr>`
                        )
                        .join("")}</tbody>
                    </table></div>`
                  : `<div class="form-hint" style="margin:0">No refund is waiting. Cancellations that earn a refund land here.</div>`
              }
            </div>
          </div>

          <div class="panel">
            <div class="panel-head">Latest bookings <span style="font-weight:400;font-size:12.5px">${bookings.length} total</span></div>
            <div class="panel-body">
              ${
                bookings.length
                  ? `<div class="table-scroll"><table class="data-table">
                      <thead><tr><th>Ref</th><th>Passenger</th><th>Flight</th><th>Departure</th><th>Amount</th><th>Status</th></tr></thead>
                      <tbody>${bookings
                        .slice(0, 25)
                        .map(
                          (b) => `<tr>
                          <td>${esc(b.booking_ref)}</td>
                          <td>${esc(b.full_name)}</td>
                          <td>${esc(b.flight_number)}</td>
                          <td>${fmtDay(b.departure_time)} ${fmtTime(b.departure_time)}</td>
                          <td>${fmtMoney(b.total_amount)}</td>
                          <td><span class="status ${b.status.toLowerCase()}">${b.status}</span></td>
                        </tr>`
                        )
                        .join("")}</tbody>
                    </table></div>`
                  : `<div class="form-hint" style="margin:0">No bookings yet.</div>`
              }
            </div>
          </div>
        </div>

        <div>
          <div class="panel" style="margin-bottom:20px">
            <div class="panel-head">Revenue by route</div>
            <div class="panel-body">
              ${
                report.by_route.length
                  ? `<table class="data-table"><tbody>${report.by_route
                      .map(
                        (r) => `<tr><td>${esc(r.route)}</td><td>${r.bookings} booked</td>
                        <td style="text-align:right">${fmtMoney(r.revenue)}</td></tr>`
                      )
                      .join("")}</tbody></table>`
                  : `<div class="form-hint" style="margin:0">No paid bookings yet.</div>`
              }
            </div>
          </div>

          <div class="panel">
            <div class="panel-head">Add a flight</div>
            <div class="panel-body">
              <form id="flight-form">
                <div class="form-row"><label>Flight number</label><input id="f-number" placeholder="SP900" required/></div>
                <div class="form-grid">
                  <div class="form-row"><label>From</label><select id="f-origin">${airportOptions("CAI")}</select></div>
                  <div class="form-row"><label>To</label><select id="f-dest">${airportOptions("DXB")}</select></div>
                </div>
                <div class="form-row"><label>Aircraft</label><select id="f-aircraft">${aircraft
                  .map((a) => `<option value="${a.aircraft_id}">${esc(a.model)} (${a.total_seats} seats)</option>`)
                  .join("")}</select></div>
                <div class="form-row"><label>Departure</label><input id="f-depart" type="datetime-local" required/></div>
                <div class="form-row"><label>Arrival</label><input id="f-arrive" type="datetime-local" required/></div>
                <div class="form-row"><label>Base fare (EGP)</label><input id="f-fare" type="number" min="1" step="1" value="5400" required/></div>
                <button class="btn-primary" type="submit">Create flight</button>
                <div class="form-hint">New flights get economy, business and first fares and a full seat map automatically.</div>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  `);

  $$("[data-approve]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await API.request(`/admin/refunds/${btn.dataset.approve}/approve`, { method: "POST", auth: true });
        await render();
        toast("Refund approved");
      } catch (err) {
        toast(err.message, "error");
        btn.disabled = false;
      }
    })
  );

  $("#flight-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const origin = $("#f-origin").value;
    const destination = $("#f-dest").value;
    if (origin === destination) return toast("Choose two different airports", "error");
    const depart = $("#f-depart").value;
    const arrive = $("#f-arrive").value;
    if (!depart || !arrive) return toast("Set the departure and arrival times", "error");
    if (new Date(arrive) <= new Date(depart)) return toast("Arrival must be after departure", "error");
    const button = event.target.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const created = await API.request("/admin/flights", {
        method: "POST",
        auth: true,
        body: {
          flight_number: $("#f-number").value.trim().toUpperCase(),
          origin_code: origin,
          dest_code: destination,
          aircraft_id: Number($("#f-aircraft").value),
          departure_time: new Date(depart).toISOString(),
          arrival_time: new Date(arrive).toISOString(),
          base_fare: Number($("#f-fare").value),
        },
      });
      await render();
      toast(`Flight ${created.flight_number} created`);
    } catch (err) {
      toast(err.message, "error");
      button.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ boot */
window.addEventListener("hashchange", render);
render();
