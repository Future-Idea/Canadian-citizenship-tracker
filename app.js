import {
  earliestDate,
  presenceOn,
  REQUIREMENT_DAYS,
  summarize,
  travelHint,
  tripDaysAway,
} from "./calc.js";
import { addDays, diffDays, formatDate, formatNumber, isISODate, todayLocal } from "./dates.js";
import { createStore, STORAGE_KEYS } from "./store.js";
import { validateDoc, validateTripForm } from "./validate.js";

const $ = (id) => document.getElementById(id);

let today = todayLocal();
let activeView = "home"; // "home" | "trips" | "plan" | "settings"
let previousView = "home";
let editingTripId = null;
let tripFormOpen = false;
let expandedTripId = null;
let previewBufferDays = null;
let bufferTimer = null;
let toastTimer = null;
let toastActionHandler = null;
let lastVisibilityLoad = 0;
let activeConflictId = null;

// Draft TR periods edited inside <details>
let trDraft = { p1: [], p2: [] };
let trDirty = false;

// Draft destination rows inside Add/Edit trip form
const COUNTRIES = [
  { code: "US", name: "USA", stripRe: /(?:,\s*|\s+)(?:u\.?s\.?a\.?|united states|u\.?s\.?)$/i, exactRe: /^(?:u\.?s\.?a\.?|united states|u\.?s\.?)$/i },
  { code: "IN", name: "India", stripRe: /(?:,\s*|\s+)india$/i, exactRe: /^india$/i },
  { code: "GB", name: "UK", stripRe: /(?:,\s*|\s+)(?:u\.?k\.?|united kingdom)$/i, exactRe: /^(?:u\.?k\.?|united kingdom)$/i },
  { code: "MX", name: "Mexico", stripRe: /(?:,\s*|\s+)mexico$/i, exactRe: /^mexico$/i },
  { code: "EU", name: "Europe", stripRe: /(?:,\s*|\s+)europe$/i, exactRe: /^europe$/i },
  { code: "AE", name: "UAE", stripRe: /(?:,\s*|\s+)(?:u\.?a\.?e\.?|united arab emirates)$/i, exactRe: /^(?:u\.?a\.?e\.?|united arab emirates)$/i },
  { code: "OTHER", name: "Other", stripRe: null, exactRe: null },
];
const COUNTRY_MAP = new Map(COUNTRIES.map((c) => [c.code, c]));
let destRows = [{ country: "", place: "" }];

function setView(view, { scrollTop = true } = {}) {
  if (view !== "settings") {
    previousView = view;
  }
  activeView = view;
  $("viewHome").classList.toggle("hidden", view !== "home");
  $("viewTrips").classList.toggle("hidden", view !== "trips");
  $("viewPlan").classList.toggle("hidden", view !== "plan");
  $("viewSettings").classList.toggle("hidden", view !== "settings");

  $("openSettingsBtn").classList.toggle("active", view === "settings");
  for (const btn of document.querySelectorAll(".nav-btn[data-nav]")) {
    btn.classList.toggle("active", btn.dataset.nav === view);
  }
  if (scrollTop) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function detectCountryCode(text) {
  const s = String(text || "");
  if (/\b(india|delhi|mumbai|bangalore|bengaluru|hyderabad|chennai|kolkata|punjab|gujarat|ahmedabad|jaipur|pune|goa|kerala|amritsar|chandigarh)\b/i.test(s)) {
    return "IN";
  }
  if (/\b(usa|u\.s\.a\.|u\.s\.|united states|america|new york|ny|southampton|st\.?\s*louis|missouri|florida|california|texas|seattle|boston|chicago|miami|jersey|atlanta|vegas|hawaii|dallas|houston|detroit|buffalo)\b/i.test(s)) {
    return "US";
  }
  if (/\b(uk|u\.k\.|england|london|britain|scotland|manchester)\b/i.test(s)) {
    return "GB";
  }
  if (/\b(mexico|cancun|cabo|puerto vallarta)\b/i.test(s)) {
    return "MX";
  }
  if (/\b(europe|france|paris|italy|rome|spain|germany|greece|switzerland|portugal|netherlands|amsterdam)\b/i.test(s)) {
    return "EU";
  }
  if (/\b(dubai|uae|abu dhabi)\b/i.test(s)) {
    return "AE";
  }
  return "OTHER";
}

function createFlagSvg(code) {
  const svg = svgEl("svg", {
    class: "flag-svg",
    viewBox: "0 0 22 15",
    "aria-hidden": "true",
  });

  if (code === "US") {
    svg.appendChild(svgEl("rect", { width: 22, height: 15, fill: "#ffffff" }));
    svg.appendChild(
      svgEl("path", {
        fill: "#b22234",
        d: "M0 0h22v1.15H0zm0 2.31h22v1.15H0zm0 2.31h22v1.15H0zm0 2.31h22v1.15H0zm0 2.31h22v1.15H0zm0 2.31h22v1.15H0zm0 2.3h22V15H0z",
      })
    );
    svg.appendChild(svgEl("rect", { width: 9.5, height: 8.08, fill: "#3c3b6e" }));
    const dots = [
      [2, 1.8], [4.7, 1.8], [7.4, 1.8],
      [3.35, 3.9], [6.05, 3.9],
      [2, 6], [4.7, 6], [7.4, 6],
    ];
    for (const [cx, cy] of dots) {
      svg.appendChild(svgEl("circle", { cx, cy, r: 0.6, fill: "#ffffff" }));
    }
    return svg;
  }

  if (code === "IN") {
    svg.appendChild(svgEl("rect", { width: 22, height: 5, fill: "#ff9933" }));
    svg.appendChild(svgEl("rect", { y: 5, width: 22, height: 5, fill: "#ffffff" }));
    svg.appendChild(svgEl("rect", { y: 10, width: 22, height: 5, fill: "#138808" }));
    svg.appendChild(
      svgEl("circle", { cx: 11, cy: 7.5, r: 1.8, fill: "none", stroke: "#000080", "stroke-width": 0.65 })
    );
    svg.appendChild(svgEl("circle", { cx: 11, cy: 7.5, r: 0.45, fill: "#000080" }));
    return svg;
  }

  if (code === "GB") {
    svg.appendChild(svgEl("rect", { width: 22, height: 15, fill: "#012169" }));
    svg.appendChild(svgEl("path", { d: "M0 0L22 15M22 0L0 15", stroke: "#ffffff", "stroke-width": 2.6 }));
    svg.appendChild(svgEl("path", { d: "M0 0L22 15M22 0L0 15", stroke: "#c8102e", "stroke-width": 1.2 }));
    svg.appendChild(svgEl("path", { d: "M11 0V15M0 7.5H22", stroke: "#ffffff", "stroke-width": 4 }));
    svg.appendChild(svgEl("path", { d: "M11 0V15M0 7.5H22", stroke: "#c8102e", "stroke-width": 2.2 }));
    return svg;
  }

  if (code === "MX") {
    svg.appendChild(svgEl("rect", { width: 7.34, height: 15, fill: "#006847" }));
    svg.appendChild(svgEl("rect", { x: 7.34, width: 7.32, height: 15, fill: "#ffffff" }));
    svg.appendChild(svgEl("rect", { x: 14.66, width: 7.34, height: 15, fill: "#ce1126" }));
    svg.appendChild(svgEl("circle", { cx: 11, cy: 7.5, r: 1.6, fill: "#8c6239" }));
    return svg;
  }

  if (code === "EU") {
    svg.appendChild(svgEl("rect", { width: 22, height: 15, fill: "#003399" }));
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      svg.appendChild(
        svgEl("circle", {
          cx: (11 + 4.3 * Math.cos(ang)).toFixed(2),
          cy: (7.5 + 4.3 * Math.sin(ang)).toFixed(2),
          r: 0.65,
          fill: "#ffcc00",
        })
      );
    }
    return svg;
  }

  if (code === "AE") {
    svg.appendChild(svgEl("rect", { width: 22, height: 5, fill: "#00732f" }));
    svg.appendChild(svgEl("rect", { y: 5, width: 22, height: 5, fill: "#ffffff" }));
    svg.appendChild(svgEl("rect", { y: 10, width: 22, height: 5, fill: "#000000" }));
    svg.appendChild(svgEl("rect", { width: 6, height: 15, fill: "#ff0000" }));
    return svg;
  }

  // Fallback globe badge
  svg.appendChild(svgEl("rect", { width: 22, height: 15, fill: "#e6dfd4" }));
  svg.appendChild(
    svgEl("circle", { cx: 11, cy: 7.5, r: 4.5, fill: "none", stroke: "#57534e", "stroke-width": 1.1 })
  );
  svg.appendChild(svgEl("path", { d: "M6.5 7.5h9M11 3v9", stroke: "#57534e", "stroke-width": 0.9 }));
  return svg;
}

function parseDestinationStops(dest) {
  const raw = String(dest || "").trim();
  if (!raw) {
    return [{ code: "OTHER", label: "Trip outside Canada" }];
  }
  const parts = raw
    .split(/\s*(?:&|\/|→|->|;|\band\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return [{ code: detectCountryCode(raw), label: raw }];
  }
  return parts.map((part) => ({
    code: detectCountryCode(part),
    label: part,
  }));
}

function formatTripRange(dep, ret) {
  if (!ret) return `${formatDate(dep)} – Still away`;
  if (dep === ret) return formatDate(dep);
  if (dep.slice(0, 4) === ret.slice(0, 4)) {
    return `${formatDate(dep, { year: false })} – ${formatDate(ret)}`;
  }
  return `${formatDate(dep)} – ${formatDate(ret)}`;
}

function formatEarliest(res, todayIso) {
  if (!res) return "—";
  if (res.status === "ok") {
    if (res.date === todayIso) return "You can apply today";
    return formatDate(res.date, { weekday: true });
  }
  if (res.status === "blocked") {
    return "Add expected return date";
  }
  return "Not reachable in 10 years";
}

function showToast(text, actionLabel = null, onAction = null) {
  if (toastTimer) clearTimeout(toastTimer);
  $("toastText").textContent = text;
  const btn = $("toastAction");
  toastActionHandler = onAction;
  if (actionLabel && onAction) {
    btn.textContent = actionLabel;
    btn.classList.remove("hidden");
  } else {
    btn.classList.add("hidden");
  }
  $("toast").classList.remove("hidden");
  toastTimer = setTimeout(() => {
    $("toast").classList.add("hidden");
    toastActionHandler = null;
  }, 8000);
}

function hideToast() {
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = null;
  toastActionHandler = null;
  $("toast").classList.add("hidden");
}

function pendingTripIdSet(pending) {
  const ids = new Set();
  for (const op of pending || []) {
    if (op.type === "addTrip" && op.payload?.trip?.id) ids.add(op.payload.trip.id);
    if (op.type === "updateTrip" && op.payload?.id) ids.add(op.payload.id);
    if (op.type === "deleteTrip" && op.payload?.id) ids.add(op.payload.id);
  }
  return ids;
}

function renderSyncPill(state) {
  const pill = $("syncPill");
  pill.className = "sync-pill";
  const n = state.pending.length;

  if (state.sync === "saving") {
    pill.textContent = "Saving…";
  } else if (state.sync === "loading") {
    pill.textContent = "Loading…";
  } else if (state.sync === "pending" || state.sync === "offline") {
    pill.textContent = `Not saved (${n})`;
    pill.classList.add("is-warn");
  } else if (state.sync === "no-token") {
    pill.textContent = "Saving off";
    pill.classList.add("is-warn");
  } else if (state.sync === "error") {
    pill.textContent = "Sync issue";
    pill.classList.add("is-error");
  } else {
    pill.textContent = "Saved ✓";
    pill.classList.add("is-saved");
  }
}

function renderBanners(state) {
  const host = $("banners");
  host.replaceChildren();

  if (state.message) {
    const div = document.createElement("div");
    div.className = `banner ${state.sync === "error" ? "error" : "warn"}`;
    const p = document.createElement("div");
    p.textContent = state.message;
    div.appendChild(p);

    if (state.sync === "no-token" || state.sync === "error") {
      const actions = document.createElement("div");
      actions.className = "banner-actions";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn";
      btn.textContent = "Open settings";
      btn.addEventListener("click", () => {
        setView("settings");
        $("device").scrollIntoView({ behavior: "smooth" });
      });
      actions.appendChild(btn);
      div.appendChild(actions);
    }
    host.appendChild(div);
  }

  const duePlanned = (state.doc?.trips || []).filter(
    (t) => t.status === "planned" && t.departure <= today
  );
  for (const t of duePlanned) {
    const div = document.createElement("div");
    div.className = "banner warn";
    const dest = t.destination || "outside Canada";
    const p = document.createElement("div");
    p.textContent = `Did the trip on ${formatDate(t.departure)} to ${dest} happen?`;
    div.appendChild(p);

    const actions = document.createElement("div");
    actions.className = "banner-actions";

    const yesBtn = document.createElement("button");
    yesBtn.type = "button";
    yesBtn.className = "btn primary";
    yesBtn.textContent = "Yes, it happened";
    yesBtn.addEventListener("click", () => {
      if (t.return && t.return <= today) {
        store.updateTrip(t.id, { status: "completed" });
      } else {
        store.updateTrip(t.id, {
          status: "ongoing",
          expectedReturn: t.return,
          return: null,
        });
      }
      showToast("Trip updated");
    });

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => startEditTrip(t));

    actions.append(yesBtn, editBtn);
    div.appendChild(actions);
    host.appendChild(div);
  }
}

function createRingSvg(total, eligible) {
  const ns = "http://www.w3.org/2000/svg";
  const r = 56;
  const circ = 2 * Math.PI * r;
  const ratio = Math.max(0, Math.min(1, total / REQUIREMENT_DAYS));
  const dash = circ * ratio;

  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 132 132");
  svg.setAttribute("aria-hidden", "true");

  const track = document.createElementNS(ns, "circle");
  track.setAttribute("cx", "66");
  track.setAttribute("cy", "66");
  track.setAttribute("r", String(r));
  track.setAttribute("fill", "none");
  track.setAttribute("stroke", "#efe9e0");
  track.setAttribute("stroke-width", "11");

  const arc = document.createElementNS(ns, "circle");
  arc.setAttribute("cx", "66");
  arc.setAttribute("cy", "66");
  arc.setAttribute("r", String(r));
  arc.setAttribute("fill", "none");
  arc.setAttribute("stroke", eligible ? "#166534" : "#c81e32");
  arc.setAttribute("stroke-width", "11");
  arc.setAttribute("stroke-linecap", "round");
  arc.setAttribute("stroke-dasharray", `${dash.toFixed(1)} ${circ.toFixed(1)}`);

  svg.append(track, arc);
  return svg;
}

function createHeroBlock(title, personSummary, bufferDays) {
  const block = document.createElement("div");
  block.className = "hero-block";

  const eyebrow = document.createElement("div");
  eyebrow.className = "eyebrow";
  eyebrow.textContent = title;
  block.appendChild(eyebrow);

  const ringRow = document.createElement("div");
  ringRow.className = "ring-row";

  const ringWrap = document.createElement("div");
  ringWrap.className = "ring-wrap";
  ringWrap.appendChild(createRingSvg(personSummary.today.total, personSummary.today.eligible));

  const ringCenter = document.createElement("div");
  ringCenter.className = "ring-center";
  const ringNum = document.createElement("div");
  ringNum.className = "ring-num tabular";
  ringNum.textContent = formatNumber(personSummary.today.total);
  const ringSub = document.createElement("div");
  ringSub.className = "ring-sub tabular";
  ringSub.textContent = "of 1,095";
  ringCenter.append(ringNum, ringSub);
  ringWrap.appendChild(ringCenter);

  const meta = document.createElement("div");
  meta.className = "ring-meta";

  const pct = Math.min(100, Math.round((personSummary.today.total / REQUIREMENT_DAYS) * 100));
  const pill = document.createElement("div");
  pill.className = `pct-pill tabular${personSummary.today.eligible ? " is-done" : ""}`;
  pill.textContent = personSummary.today.eligible ? "100% · Ready ✓" : `${pct}% complete`;

  const rem = document.createElement("div");
  rem.className = `remaining-big tabular${personSummary.today.eligible ? " is-done" : ""}`;
  rem.textContent = personSummary.today.eligible
    ? "Requirement met ✓"
    : `${formatNumber(personSummary.today.shortBy)} days to go`;

  const win = document.createElement("p");
  win.className = "window-mini";
  win.textContent = `5-year window: ${formatDate(personSummary.today.windowStart)} – ${formatDate(
    personSummary.today.windowEnd
  )}. Travel days count as in Canada.`;

  meta.append(pill, rem, win);
  ringRow.append(ringWrap, meta);
  block.appendChild(ringRow);

  const grid = document.createElement("div");
  grid.className = "dates-grid";

  const earlyTile = document.createElement("div");
  earlyTile.className = "date-tile";
  const earlyLbl = document.createElement("span");
  earlyLbl.className = "date-tile-label";
  earlyLbl.textContent = "Earliest date to apply";
  const earlyVal = document.createElement("div");
  earlyVal.className = "date-tile-val tabular";
  earlyVal.textContent = formatEarliest(personSummary.earliest, today);
  earlyTile.append(earlyLbl, earlyVal);
  grid.appendChild(earlyTile);

  if (bufferDays > 0 && personSummary.recommended) {
    const safeTile = document.createElement("div");
    safeTile.className = "date-tile is-safe";
    const safeLbl = document.createElement("span");
    safeLbl.className = "date-tile-label";
    safeLbl.textContent = `Safe target (+${bufferDays}-day buffer)`;
    const safeVal = document.createElement("div");
    safeVal.className = "date-tile-val tabular";
    safeVal.textContent = formatEarliest(personSummary.recommended, today);
    safeTile.append(safeLbl, safeVal);
    grid.appendChild(safeTile);
  }

  block.appendChild(grid);
  return block;
}

function renderSummary(state) {
  const blocksEl = $("summaryBlocks");
  if (!state.doc) {
    blocksEl.textContent = "Loading trips…";
    $("summaryBasis").textContent = "";
    return;
  }

  const effectiveBuffer =
    previewBufferDays !== null ? previewBufferDays : state.doc.settings.bufferDays;
  const docForView =
    effectiveBuffer === state.doc.settings.bufferDays
      ? state.doc
      : { ...state.doc, settings: { ...state.doc.settings, bufferDays: effectiveBuffer } };

  const sum = summarize(docForView, today);
  blocksEl.replaceChildren();

  if (sum.identical) {
    blocksEl.appendChild(createHeroBlock("Applicant & Spouse", sum.people[0], effectiveBuffer));
  } else {
    for (const p of sum.people) {
      blocksEl.appendChild(createHeroBlock(p.name, p, effectiveBuffer));
    }
    const both = document.createElement("div");
    both.className = "both-ready tabular";
    let text = `Both ready to apply: ${
      sum.bothReady ? formatDate(sum.bothReady, { weekday: true }) : "Not yet determined"
    }`;
    if (effectiveBuffer > 0 && sum.bothReadyRecommended) {
      text += ` · Safe (+${effectiveBuffer}d): ${formatDate(sum.bothReadyRecommended, {
        weekday: true,
      })}`;
    }
    both.textContent = text;
    blocksEl.appendChild(both);
  }

  const bufInput = $("bufferInput");
  if (document.activeElement !== bufInput && previewBufferDays === null) {
    bufInput.value = String(effectiveBuffer);
  }
  for (const btn of $("bufferPresets").querySelectorAll("button")) {
    const v = Number(btn.dataset.buffer);
    btn.classList.toggle("active", v === effectiveBuffer);
  }

  const n = sum.plannedCount;
  const word = n === 1 ? "trip" : "trips";
  if (sum.basis === "planned-included") {
    $("summaryBasis").textContent = `Includes ${n} planned ${word}.`;
  } else if (sum.basis === "planned-excluded") {
    $("summaryBasis").textContent = `${n} planned ${word} not included.`;
  } else {
    $("summaryBasis").textContent = "No planned trips: based on trips already taken.";
  }

  renderDatePresets(sum);
}

function renderDatePresets(sum) {
  const host = $("cPresets");
  host.replaceChildren();
  const baseDate = sum.bothReady || sum.people[0]?.earliest?.date;
  if (!baseDate) return;

  const candidates = [
    { label: formatDate(addDays(baseDate, -30)), iso: addDays(baseDate, -30) },
    { label: formatDate(addDays(baseDate, 30)), iso: addDays(baseDate, 30) },
    { label: formatDate(addDays(baseDate, 107)), iso: addDays(baseDate, 107) },
  ];

  const currentVal = $("cDate").value;
  for (const c of candidates) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn pill${currentVal === c.iso ? " active" : ""}`;
    btn.textContent = c.label;
    btn.addEventListener("click", () => {
      $("cDate").value = c.iso;
      renderSpecificDate(store.getState());
      renderDatePresets(sum);
    });
    host.appendChild(btn);
  }
}

function buildTripCard(trip, warningsByTrip, pendingIds, { compact = false } = {}) {
  const card = document.createElement("div");
  const isExpanded = !compact && expandedTripId === trip.id;
  card.className = `trip-card${compact ? " is-compact" : " is-interactive"}`;

  const top = document.createElement("div");
  top.className = "trip-top";

  const main = document.createElement("div");
  main.className = "trip-main";

  const chips = document.createElement("div");
  chips.className = "dest-chips";
  for (const stop of parseDestinationStops(trip.destination)) {
    const chip = document.createElement("span");
    chip.className = "dest-chip";
    chip.appendChild(createFlagSvg(stop.code));
    const lbl = document.createElement("span");
    lbl.textContent = stop.label;
    chip.appendChild(lbl);
    chips.appendChild(chip);
  }
  main.appendChild(chips);

  const datesEl = document.createElement("div");
  datesEl.className = "trip-dates tabular";
  let dateLine = formatTripRange(trip.departure, trip.return);
  if (trip.status === "ongoing" && trip.expectedReturn) {
    dateLine += ` · Expected back ${formatDate(trip.expectedReturn)}`;
  }
  const cleanNote =
    trip.notes &&
    trip.notes.trim().toLowerCase() !== (trip.destination || "").trim().toLowerCase()
      ? trip.notes.trim()
      : "";
  if (cleanNote) {
    dateLine += ` · ${cleanNote}`;
  }
  datesEl.textContent = dateLine;
  main.appendChild(datesEl);

  const badges = document.createElement("div");
  badges.className = "trip-badges";

  if (trip.travellers.length === 1) {
    const b = document.createElement("span");
    b.className = "badge";
    b.textContent = trip.travellers[0] === "p1" ? "Applicant only" : "Spouse only";
    badges.appendChild(b);
  }

  if (pendingIds.has(trip.id)) {
    const b = document.createElement("span");
    b.className = "badge pending";
    b.textContent = "Not saved yet";
    badges.appendChild(b);
  }

  for (const w of warningsByTrip.get(trip.id) || []) {
    const b = document.createElement("span");
    b.className = "badge warn";
    b.textContent = `⚠ ${w.message}`;
    badges.appendChild(b);
  }

  if (badges.childElementCount > 0) {
    main.appendChild(badges);
  }

  const right = document.createElement("div");
  right.className = "trip-right";

  const away = tripDaysAway(trip, today);
  const dayWord = away === 1 ? "day" : "days";
  const pill = document.createElement("span");
  pill.className = `days-pill tabular${
    trip.status === "planned" ? " is-planned" : trip.status === "ongoing" ? " is-ongoing" : ""
  }`;
  if (trip.status === "planned") {
    pill.textContent = `Planned · ${away} ${dayWord}`;
  } else if (trip.status === "ongoing") {
    pill.textContent = `${away} ${dayWord} so far`;
  } else {
    pill.textContent = `${away} ${dayWord}`;
  }
  right.appendChild(pill);

  if (!compact) {
    const chev = document.createElement("span");
    chev.className = "trip-chevron";
    chev.textContent = isExpanded ? "Hide ▴" : "Edit ▾";
    right.appendChild(chev);
  }

  top.append(main, right);
  card.appendChild(top);

  if (!compact) {
    card.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      expandedTripId = expandedTripId === trip.id ? null : trip.id;
      renderTripLists(store.getState());
    });

    if (isExpanded) {
      const expand = document.createElement("div");
      expand.className = "trip-expand";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn";
      editBtn.textContent = "Edit dates";
      editBtn.addEventListener("click", () => startEditTrip(trip));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn danger";
      delBtn.textContent = "Delete trip";
      delBtn.addEventListener("click", () => {
        const retLabel = trip.return ? formatDate(trip.return) : "Still away";
        if (!window.confirm(`Delete the trip ${formatDate(trip.departure)} → ${retLabel}?`)) {
          return;
        }
        if (editingTripId === trip.id) closeTripForm();
        expandedTripId = null;
        const removed = store.deleteTrip(trip.id);
        if (removed) {
          showToast("Trip deleted", "Undo", () => {
            store.restoreTrip(removed);
            hideToast();
            showToast("Trip restored");
          });
        }
      });

      expand.append(editBtn, delBtn);
      card.appendChild(expand);
    }
  }

  return card;
}

function renderTripLists(state) {
  const upcomingSection = $("upcomingSection");
  const upcomingList = $("upcomingList");
  const historyList = $("historyList");
  const homeUpcomingSection = $("homeUpcomingSection");
  const homeUpcomingList = $("homeUpcomingList");
  const homeRecentList = $("homeRecentList");

  if (!state.doc) {
    upcomingSection.classList.add("hidden");
    homeUpcomingSection.classList.add("hidden");
    historyList.textContent = "Loading…";
    homeRecentList.textContent = "Loading…";
    return;
  }

  const totalCount = state.doc.trips.length;
  $("navTripsLabel").textContent = `Trips (${totalCount})`;
  $("tripsSubtitle").textContent = `${totalCount} ${
    totalCount === 1 ? "trip" : "trips"
  } · Tap any trip to edit or delete`;
  $("homeSeeAllTripsBtn").textContent = `See all ${totalCount} →`;

  const { warnings } = validateDoc(state.doc);
  const warningsByTrip = new Map();
  for (const w of warnings) {
    if (!warningsByTrip.has(w.tripId)) warningsByTrip.set(w.tripId, []);
    warningsByTrip.get(w.tripId).push(w);
  }
  const pendingIds = pendingTripIdSet(state.pending);

  const ongoing = state.doc.trips
    .filter((t) => t.status === "ongoing")
    .sort((a, b) => a.departure.localeCompare(b.departure));
  const planned = state.doc.trips
    .filter((t) => t.status === "planned")
    .sort((a, b) => a.departure.localeCompare(b.departure));
  const completed = state.doc.trips
    .filter((t) => t.status === "completed")
    .sort((a, b) => {
      const cmp = b.departure.localeCompare(a.departure);
      return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
    });

  const upcoming = [...ongoing, ...planned];
  upcomingList.replaceChildren();
  homeUpcomingList.replaceChildren();
  if (upcoming.length === 0) {
    upcomingSection.classList.add("hidden");
    homeUpcomingSection.classList.add("hidden");
  } else {
    upcomingSection.classList.remove("hidden");
    homeUpcomingSection.classList.remove("hidden");
    for (const t of upcoming) {
      upcomingList.appendChild(buildTripCard(t, warningsByTrip, pendingIds));
      homeUpcomingList.appendChild(buildTripCard(t, warningsByTrip, pendingIds, { compact: true }));
    }
  }

  historyList.replaceChildren();
  homeRecentList.replaceChildren();
  if (completed.length === 0) {
    const p1 = document.createElement("p");
    p1.className = "muted";
    p1.textContent = "No completed trips recorded yet.";
    historyList.appendChild(p1);
    const p2 = p1.cloneNode(true);
    homeRecentList.appendChild(p2);
  } else {
    for (const t of completed) {
      historyList.appendChild(buildTripCard(t, warningsByTrip, pendingIds));
    }
    for (const t of completed.slice(0, 3)) {
      homeRecentList.appendChild(buildTripCard(t, warningsByTrip, pendingIds, { compact: true }));
    }
  }
}

function renderSettings(state) {
  if (!state.doc) return;
  $("sIncludePlanned").checked = Boolean(state.doc.settings.includePlannedTrips);

  const [p1, p2] = state.doc.people;
  const splitBox = $("sPrSplit");
  const isDifferent = p1.prDate !== p2.prDate;

  if (
    document.activeElement !== $("sPrBoth") &&
    document.activeElement !== $("sPrP1") &&
    document.activeElement !== $("sPrP2")
  ) {
    if (isDifferent && !splitBox.checked) {
      splitBox.checked = true;
    }
    $("sPrBoth").value = p1.prDate;
    $("sPrP1").value = p1.prDate;
    $("sPrP2").value = p2.prDate;
  }
  syncPrSplitVisibility();

  if (!trDirty) {
    trDraft = {
      p1: (p1.temporaryResidentPeriods || []).map((x) => ({ ...x })),
      p2: (p2.temporaryResidentPeriods || []).map((x) => ({ ...x })),
    };
    renderTrPeriods();
  }
}

function syncPrSplitVisibility() {
  const split = $("sPrSplit").checked;
  $("sPrBothWrap").classList.toggle("hidden", split);
  $("sPrSplitWrap").classList.toggle("hidden", !split);
}

function renderTrPeriods() {
  const host = $("trPeriodsContainer");
  host.replaceChildren();

  for (const person of [
    { id: "p1", name: "Applicant" },
    { id: "p2", name: "Spouse" },
  ]) {
    const wrap = document.createElement("div");
    wrap.style.marginTop = "14px";
    const h = document.createElement("h3");
    h.textContent = person.name;
    wrap.appendChild(h);

    const list = trDraft[person.id];
    if (list.length === 0) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "No pre-PR periods.";
      wrap.appendChild(p);
    }

    list.forEach((period, idx) => {
      const row = document.createElement("div");
      row.className = "period-row";

      const fWrap = document.createElement("div");
      fWrap.className = "field";
      const fLbl = document.createElement("label");
      const fId = `tr_${person.id}_from_${idx}`;
      fLbl.htmlFor = fId;
      fLbl.textContent = "From";
      const fIn = document.createElement("input");
      fIn.id = fId;
      fIn.type = "date";
      fIn.value = period.from;
      fIn.addEventListener("change", () => {
        trDraft[person.id][idx].from = fIn.value;
        trDirty = true;
      });
      fWrap.append(fLbl, fIn);

      const tWrap = document.createElement("div");
      tWrap.className = "field";
      const tLbl = document.createElement("label");
      const tId = `tr_${person.id}_to_${idx}`;
      tLbl.htmlFor = tId;
      tLbl.textContent = "To";
      const tIn = document.createElement("input");
      tIn.id = tId;
      tIn.type = "date";
      tIn.value = period.to;
      tIn.addEventListener("change", () => {
        trDraft[person.id][idx].to = tIn.value;
        trDirty = true;
      });
      tWrap.append(tLbl, tIn);

      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "btn danger";
      rmBtn.textContent = "Remove";
      rmBtn.addEventListener("click", () => {
        trDraft[person.id].splice(idx, 1);
        trDirty = true;
        renderTrPeriods();
      });

      row.append(fWrap, tWrap, rmBtn);
      wrap.appendChild(row);
    });

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "btn";
    addBtn.style.marginTop = "10px";
    addBtn.textContent = `Add period for ${person.name}`;
    addBtn.addEventListener("click", () => {
      trDraft[person.id].push({ from: "", to: "" });
      trDirty = true;
      renderTrPeriods();
    });
    wrap.appendChild(addBtn);
    host.appendChild(wrap);
  }
}

function renderDevice(state) {
  const nameInput = $("dName");
  if (document.activeElement !== nameInput) {
    nameInput.value = localStorage.getItem(STORAGE_KEYS.device) || "";
  }
  const tokenInput = $("dToken");
  if (document.activeElement !== tokenInput) {
    tokenInput.value = localStorage.getItem(STORAGE_KEYS.token) || "";
  }
  $("dDiscard").disabled = state.pending.length === 0;

  if (state.lastSyncedAt) {
    const dt = new Date(state.lastSyncedAt);
    $("dLastSynced").textContent = `Last saved online: ${dt.toLocaleString("en-CA")}`;
  } else {
    $("dLastSynced").textContent = "Last saved online: Not synced yet";
  }
}

function renderConflicts(state) {
  const dlg = $("conflictDialog");
  const conflict = state.conflicts[0];
  if (!conflict) {
    activeConflictId = null;
    if (dlg.open) dlg.close();
    return;
  }
  if (activeConflictId === conflict.id && dlg.open) return;
  activeConflictId = conflict.id;
  const t = conflict.localTrip;
  const retStr = t.return ? formatDate(t.return) : "Still away";
  const actionWord = conflict.type === "deleted-remotely" ? "deleted" : "changed";
  $("conflictText").textContent = `This trip (${formatDate(
    t.departure
  )} → ${retStr}) was ${actionWord} on another phone.`;
  if (!dlg.open) dlg.showModal();
}

function renderSpecificDate(state) {
  const out = $("cResult");
  const val = $("cDate").value;
  out.className = "result-card";
  out.replaceChildren();
  if (!val || !isISODate(val) || !state.doc) return;

  const includePlanned = Boolean(state.doc.settings.includePlannedTrips);
  const results = state.doc.people.map((p) => ({
    name: p.name,
    r: presenceOn(p, state.doc.trips, val, { today, includePlanned }),
  }));

  const same =
    results[0].r.total === results[1].r.total &&
    results[0].r.windowStart === results[1].r.windowStart &&
    results[0].r.windowEnd === results[1].r.windowEnd;

  const allEligible = results.every((x) => x.r.eligible);
  out.classList.add(allEligible ? "is-good" : "is-short");

  const rows = same ? [{ name: null, r: results[0].r }] : results;
  rows.forEach((row, idx) => {
    const wrap = document.createElement("div");
    if (idx > 0) wrap.style.marginTop = "12px";

    const big = document.createElement("div");
    big.className = "result-big tabular";
    const prefix = row.name ? `${row.name}: ` : "";
    big.textContent = `${prefix}${formatNumber(row.r.total)} days in Canada`;

    const sub = document.createElement("div");
    sub.className = "result-sub";
    if (row.r.eligible) {
      const extra = row.r.total - REQUIREMENT_DAYS;
      sub.textContent =
        extra > 0
          ? `Meets 1,095 days (+${formatNumber(extra)} extra) ✓`
          : "Meets 1,095 days ✓";
    } else {
      sub.textContent = `${formatNumber(row.r.shortBy)} days short of 1,095`;
    }

    const win = document.createElement("div");
    win.className = "result-win";
    win.textContent = `5-year window: ${formatDate(row.r.windowStart)} – ${formatDate(
      row.r.windowEnd
    )}`;

    wrap.append(big, sub, win);
    out.appendChild(wrap);
  });
}

function renderAll(state) {
  today = todayLocal();
  renderSyncPill(state);
  renderBanners(state);
  renderSummary(state);
  renderTripLists(state);
  renderSettings(state);
  renderDevice(state);
  renderConflicts(state);
  renderSpecificDate(state);
}

// Trip form helpers
function clearTripErrors() {
  for (const id of [
    "fDepartureErr",
    "fReturnErr",
    "fExpectedReturnErr",
    "fDestinationErr",
    "fNotesErr",
    "fTravellersErr",
  ]) {
    $(id).textContent = "";
  }
}

function updateTripHint() {
  const dep = $("fDeparture").value;
  const stillAway = $("fStillAway").checked;
  const ret = stillAway ? $("fExpectedReturn").value : $("fReturn").value;
  if (isISODate(dep) && isISODate(ret) && ret >= dep) {
    $("fHint").textContent = travelHint(dep, ret);
  } else {
    $("fHint").textContent = "";
  }
}

function syncStillAwayVisibility() {
  const stillAway = $("fStillAway").checked;
  $("fReturnWrap").classList.toggle("hidden", stillAway);
  $("fExpectedReturnWrap").classList.toggle("hidden", !stillAway);
  updateTripHint();
}

function parseDestinationToRows(dest) {
  const raw = String(dest || "").trim();
  if (!raw) return [{ country: "", place: "" }];
  const stops = parseDestinationStops(raw);
  return stops.map(({ code, label }) => {
    const c = COUNTRY_MAP.get(code);
    if (!c || code === "OTHER") {
      return { country: "OTHER", place: label };
    }
    if (c.exactRe && c.exactRe.test(label)) {
      return { country: code, place: "" };
    }
    const stripped = c.stripRe ? label.replace(c.stripRe, "").trim() : label;
    return { country: code, place: stripped };
  });
}

function buildDestinationStopsFromRows(rows) {
  const out = [];
  for (const r of rows) {
    const place = (r.place || "").trim();
    const code = r.country || "";
    if (code && code !== "OTHER") {
      const name = COUNTRY_MAP.get(code)?.name || "";
      const label = place ? `${place}, ${name}` : name;
      if (label) out.push({ code, label });
    } else if (place) {
      out.push({ code: detectCountryCode(place), label: place });
    }
  }
  return out;
}

function formatRowsToDestination(rows) {
  return buildDestinationStopsFromRows(rows)
    .map((s) => s.label)
    .join(" & ");
}

function renderDestPreview() {
  const host = $("fDestPreview");
  host.replaceChildren();
  const stops = buildDestinationStopsFromRows(destRows);
  for (const stop of stops) {
    const chip = document.createElement("span");
    chip.className = "dest-chip";
    chip.appendChild(createFlagSvg(stop.code));
    const lbl = document.createElement("span");
    lbl.textContent = stop.label;
    chip.appendChild(lbl);
    host.appendChild(chip);
  }
}

function renderDestRows() {
  const host = $("fDestRows");
  host.replaceChildren();

  destRows.forEach((row, idx) => {
    const line = document.createElement("div");
    line.className = `dest-row${destRows.length === 1 ? " is-single" : ""}`;

    const sel = document.createElement("select");
    sel.setAttribute("aria-label", `Destination ${idx + 1} country`);
    const blankOpt = document.createElement("option");
    blankOpt.value = "";
    blankOpt.textContent = "Country…";
    sel.appendChild(blankOpt);
    for (const c of COUNTRIES) {
      const opt = document.createElement("option");
      opt.value = c.code;
      opt.textContent = c.name;
      if (row.country === c.code) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener("change", () => {
      destRows[idx].country = sel.value;
      placeInput.placeholder =
        sel.value === "OTHER" ? "Country / city" : "City (optional)";
      renderDestPreview();
    });

    const placeInput = document.createElement("input");
    placeInput.type = "text";
    placeInput.maxLength = 80;
    placeInput.value = row.place;
    placeInput.setAttribute("aria-label", `Destination ${idx + 1} city or place`);
    placeInput.placeholder =
      row.country === "OTHER" ? "Country / city" : "City (optional)";
    placeInput.addEventListener("input", () => {
      destRows[idx].place = placeInput.value;
      renderDestPreview();
    });

    line.append(sel, placeInput);

    if (destRows.length > 1) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "dest-remove";
      rm.textContent = "✕";
      rm.setAttribute("aria-label", `Remove destination ${idx + 1}`);
      rm.addEventListener("click", () => {
        destRows.splice(idx, 1);
        renderDestRows();
      });
      line.appendChild(rm);
    }

    host.appendChild(line);
  });

  $("fAddDest").classList.toggle("hidden", destRows.length >= 5);
  renderDestPreview();
}

function resetTripFormFields() {
  editingTripId = null;
  $("tripFormTitle").textContent = "Add a trip";
  $("fDeparture").value = "";
  $("fReturn").value = "";
  $("fStillAway").checked = false;
  $("fExpectedReturn").value = "";
  destRows = [{ country: "", place: "" }];
  renderDestRows();
  $("fNotes").value = "";
  $("fTravP1").checked = true;
  $("fTravP2").checked = true;
  clearTripErrors();
  syncStillAwayVisibility();
}

function openAddTripForm() {
  resetTripFormFields();
  tripFormOpen = true;
  $("tripFormSection").classList.remove("hidden");
  setView("trips");
  $("tripFormSection").scrollIntoView({ behavior: "smooth" });
}

function closeTripForm() {
  resetTripFormFields();
  tripFormOpen = false;
  $("tripFormSection").classList.add("hidden");
}

function startEditTrip(trip) {
  editingTripId = trip.id;
  tripFormOpen = true;
  $("tripFormSection").classList.remove("hidden");
  $("tripFormTitle").textContent = "Edit trip";
  $("fDeparture").value = trip.departure;
  $("fStillAway").checked = trip.status === "ongoing";
  $("fReturn").value = trip.return || "";
  $("fExpectedReturn").value = trip.expectedReturn || "";
  destRows = parseDestinationToRows(trip.destination);
  renderDestRows();
  $("fNotes").value = trip.notes || "";
  $("fTravP1").checked = trip.travellers.includes("p1");
  $("fTravP2").checked = trip.travellers.includes("p2");
  clearTripErrors();
  syncStillAwayVisibility();
  setView("trips");
  $("tripFormSection").scrollIntoView({ behavior: "smooth" });
}

// Buffer handler
function setBufferValue(rawValue, fromButton = false) {
  const errEl = $("bufferError");
  const str = String(rawValue).trim();
  const num = Number(str);
  if (str === "" || !Number.isInteger(num) || num < 0 || num > 120) {
    errEl.textContent = "Enter a number from 0 to 120.";
    return;
  }
  errEl.textContent = "";
  previewBufferDays = num;
  if (fromButton) {
    $("bufferInput").value = String(num);
  }
  renderSummary(store.getState());
  if (bufferTimer) clearTimeout(bufferTimer);
  bufferTimer = setTimeout(() => {
    bufferTimer = null;
    const toSave = previewBufferDays;
    previewBufferDays = null;
    const cur = store.getState().doc?.settings?.bufferDays;
    if (toSave !== null && toSave !== cur) {
      store.updateSettings({ bufferDays: toSave });
    }
  }, 800);
}

// Create store
const store = createStore({
  fetchImpl: window.fetch.bind(window),
  storage: window.localStorage,
  onChange: renderAll,
});

// Navigation bindings
$("brandHomeBtn").addEventListener("click", () => setView("home"));
$("openSettingsBtn").addEventListener("click", () => {
  setView(activeView === "settings" ? previousView : "settings");
});
$("settingsBackBtn").addEventListener("click", () => setView(previousView || "home"));

for (const btn of document.querySelectorAll(".nav-btn[data-nav]")) {
  btn.addEventListener("click", () => setView(btn.dataset.nav));
}

$("homeSeeAllTripsBtn").addEventListener("click", () => setView("trips"));
$("homeSeeUpcomingBtn").addEventListener("click", () => setView("trips"));
$("homeAddTripBtn").addEventListener("click", openAddTripForm);
$("toggleAddTripBtn").addEventListener("click", () => {
  if (tripFormOpen && !editingTripId) closeTripForm();
  else openAddTripForm();
});
$("fCloseTop").addEventListener("click", closeTripForm);
$("fCancel").addEventListener("click", closeTripForm);

$("syncPill").addEventListener("click", () => {
  const st = store.getState();
  if (st.sync === "no-token" || st.sync === "error") {
    setView("settings");
    $("device").scrollIntoView({ behavior: "smooth" });
  } else {
    store.load();
  }
});

// Buffer bindings
$("bufferMinus").addEventListener("click", () => {
  const cur = Number($("bufferInput").value) || 0;
  setBufferValue(Math.max(0, cur - 5), true);
});

$("bufferPlus").addEventListener("click", () => {
  const cur = Number($("bufferInput").value) || 0;
  setBufferValue(Math.min(120, cur + 5), true);
});

$("bufferInput").addEventListener("input", (e) => {
  setBufferValue(e.target.value, false);
});

$("bufferPresets").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-buffer]");
  if (!btn) return;
  setBufferValue(Number(btn.dataset.buffer), true);
});

// Trip form bindings
$("fDeparture").addEventListener("input", updateTripHint);
$("fReturn").addEventListener("input", updateTripHint);
$("fExpectedReturn").addEventListener("input", updateTripHint);
$("fStillAway").addEventListener("change", syncStillAwayVisibility);
$("fAddDest").addEventListener("click", () => {
  if (destRows.length >= 5) return;
  const used = new Set(destRows.map((r) => r.country));
  const nextCountry = used.has("US") && !used.has("IN") ? "IN" : used.has("IN") && !used.has("US") ? "US" : "";
  destRows.push({ country: nextCountry, place: "" });
  renderDestRows();
});

$("tripForm").addEventListener("submit", (e) => {
  e.preventDefault();
  clearTripErrors();
  today = todayLocal();
  const travellers = [];
  if ($("fTravP1").checked) travellers.push("p1");
  if ($("fTravP2").checked) travellers.push("p2");

  const { errors, trip } = validateTripForm(
    {
      departure: $("fDeparture").value,
      return: $("fReturn").value,
      stillAway: $("fStillAway").checked,
      expectedReturn: $("fExpectedReturn").value,
      destination: formatRowsToDestination(destRows),
      notes: $("fNotes").value,
      travellers,
    },
    today
  );

  if (!trip) {
    if (errors.departure) $("fDepartureErr").textContent = errors.departure;
    if (errors.return) $("fReturnErr").textContent = errors.return;
    if (errors.expectedReturn) $("fExpectedReturnErr").textContent = errors.expectedReturn;
    if (errors.destination) $("fDestinationErr").textContent = errors.destination;
    if (errors.notes) $("fNotesErr").textContent = errors.notes;
    if (errors.travellers) $("fTravellersErr").textContent = errors.travellers;
    return;
  }

  if (editingTripId) {
    store.updateTrip(editingTripId, trip);
  } else {
    store.addTrip(trip);
  }
  closeTripForm();
  showToast("Trip saved");
});

// What-if bindings
$("wCheck").addEventListener("click", () => {
  const st = store.getState();
  const errEl = $("wError");
  const resEl = $("wResult");
  errEl.textContent = "";
  resEl.replaceChildren();
  resEl.className = "result-card";
  if (!st.doc) return;

  const dep = $("wDeparture").value;
  const ret = $("wReturn").value;
  if (!isISODate(dep) || !isISODate(ret)) {
    errEl.textContent = "Enter both a leave date and return date.";
    return;
  }
  if (ret < dep) {
    errEl.textContent = "Return must be on or after the leave date.";
    return;
  }

  today = todayLocal();
  const hypStatus = ret < today ? "completed" : dep > today ? "planned" : "completed";
  const hypTrip = {
    id: "t_ffffffff",
    status: hypStatus,
    departure: dep,
    return: ret,
    expectedReturn: null,
    destination: "What-if",
    notes: "",
    travellers: ["p1", "p2"],
  };

  const bufferDays =
    previewBufferDays !== null ? previewBufferDays : st.doc.settings.bufferDays;
  const withTrip = [...st.doc.trips, hypTrip];

  const rows = st.doc.people.map((p) => {
    const baseEarly = earliestDate(p, st.doc.trips, { today, includePlanned: true, target: REQUIREMENT_DAYS });
    const nextEarly = earliestDate(p, withTrip, { today, includePlanned: true, target: REQUIREMENT_DAYS });
    const nextRec =
      bufferDays > 0
        ? earliestDate(p, withTrip, { today, includePlanned: true, target: REQUIREMENT_DAYS + bufferDays })
        : null;
    return { name: p.name, baseEarly, nextEarly, nextRec };
  });

  const same =
    rows[0].nextEarly.date === rows[1].nextEarly.date &&
    rows[0].nextEarly.status === rows[1].nextEarly.status &&
    rows[0].nextRec?.date === rows[1].nextRec?.date;

  const list = same ? [{ ...rows[0], name: null }] : rows;
  list.forEach((row, idx) => {
    const wrap = document.createElement("div");
    if (idx > 0) wrap.style.marginTop = "10px";

    let shiftStr = "";
    if (row.baseEarly.status === "ok" && row.nextEarly.status === "ok") {
      const delta = diffDays(row.baseEarly.date, row.nextEarly.date);
      if (delta === 0) shiftStr = "No change";
      else if (delta > 0) shiftStr = `+${delta} days later`;
      else shiftStr = `−${Math.abs(delta)} days earlier`;
    }

    const prefix = row.name ? `${row.name} — ` : "";
    const big = document.createElement("div");
    big.className = "result-big tabular";
    big.textContent = `${prefix}${formatEarliest(row.nextEarly, today)}`;

    const sub = document.createElement("div");
    sub.className = "result-sub";
    sub.textContent = shiftStr ? `Earliest apply date (${shiftStr})` : "Earliest apply date";

    wrap.append(big, sub);
    if (bufferDays > 0 && row.nextRec) {
      const win = document.createElement("div");
      win.className = "result-win tabular";
      win.textContent = `Safe target (+${bufferDays}d buffer): ${formatEarliest(
        row.nextRec,
        today
      )}`;
      wrap.appendChild(win);
    }
    resEl.appendChild(wrap);
  });
});

// Specific date bindings
$("cDate").addEventListener("change", () => renderAll(store.getState()));
$("cDate").addEventListener("input", () => renderSpecificDate(store.getState()));

// Settings bindings
$("sIncludePlanned").addEventListener("change", (e) => {
  store.updateSettings({ includePlannedTrips: e.target.checked });
});

$("sPrSplit").addEventListener("change", syncPrSplitVisibility);

$("sPrSave").addEventListener("click", () => {
  const errEl = $("sPrError");
  errEl.textContent = "";
  const split = $("sPrSplit").checked;
  const p1Date = split ? $("sPrP1").value : $("sPrBoth").value;
  const p2Date = split ? $("sPrP2").value : $("sPrBoth").value;

  if (!isISODate(p1Date) || !isISODate(p2Date)) {
    errEl.textContent = "Enter a valid PR date.";
    return;
  }
  if (!window.confirm("Change the PR date? This changes every calculation.")) {
    return;
  }
  store.updatePeople([
    { id: "p1", prDate: p1Date },
    { id: "p2", prDate: p2Date },
  ]);
  showToast("PR date updated");
});

$("trSave").addEventListener("click", () => {
  const errEl = $("trError");
  errEl.textContent = "";
  const st = store.getState();
  if (!st.doc) return;

  for (const person of st.doc.people) {
    for (const p of trDraft[person.id]) {
      if (!isISODate(p.from) || !isISODate(p.to)) {
        errEl.textContent = `Enter valid from and to dates for ${person.name}.`;
        return;
      }
      if (p.from > p.to) {
        errEl.textContent = `Period "to" date must be on or after "from" date (${person.name}).`;
        return;
      }
      if (!(p.to < person.prDate)) {
        errEl.textContent = `Pre-PR period must end before PR date (${person.prDate}) for ${person.name}.`;
        return;
      }
    }
  }

  trDirty = false;
  store.updatePeople([
    { id: "p1", temporaryResidentPeriods: trDraft.p1 },
    { id: "p2", temporaryResidentPeriods: trDraft.p2 },
  ]);
  showToast("Pre-PR periods saved");
});

// Device bindings
$("dName").addEventListener("change", (e) => {
  store.setDeviceName(e.target.value);
});

$("dToken").addEventListener("change", (e) => {
  store.setToken(e.target.value);
});

$("dTest").addEventListener("click", async () => {
  store.setDeviceName($("dName").value);
  store.setToken($("dToken").value);
  $("dTestResult").className = "result-card";
  $("dTestResult").textContent = "Testing…";
  const res = await store.testToken();
  $("dTestResult").className = `result-card ${res.ok ? "is-good" : "is-short"}`;
  $("dTestResult").textContent = res.message;
});

$("dRemove").addEventListener("click", () => {
  $("dToken").value = "";
  store.clearToken();
  $("dTestResult").className = "result-card";
  $("dTestResult").textContent = "Token removed from this phone.";
});

$("dDiscard").addEventListener("click", () => {
  if (!window.confirm("Discard all unsaved changes on this phone?")) return;
  store.discardPending();
  showToast("Unsaved changes discarded");
});

$("conflictMine").addEventListener("click", () => {
  if (activeConflictId) store.resolveConflict(activeConflictId, "mine");
});

$("conflictTheirs").addEventListener("click", () => {
  if (activeConflictId) store.resolveConflict(activeConflictId, "theirs");
});

$("toastAction").addEventListener("click", () => {
  if (toastActionHandler) toastActionHandler();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    const nowMs = Date.now();
    if (nowMs - lastVisibilityLoad >= 30000) {
      lastVisibilityLoad = nowMs;
      store.load();
    }
  }
});

window.addEventListener("online", () => {
  store.load();
});

lastVisibilityLoad = Date.now();
setView("home", { scrollTop: false });
renderDestRows();
renderAll(store.getState());
store.load();
