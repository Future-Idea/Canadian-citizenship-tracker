import {
  earliestDate,
  presenceOn,
  REQUIREMENT_DAYS,
  summarize,
  travelHint,
  tripDaysAway,
} from "./calc.js";
import { diffDays, formatDate, formatNumber, isISODate, todayLocal } from "./dates.js";
import { createStore, STORAGE_KEYS } from "./store.js";
import { validateDoc, validateTripForm } from "./validate.js";

const $ = (id) => document.getElementById(id);

let today = todayLocal();
let editingTripId = null;
let previewBufferDays = null;
let bufferTimer = null;
let toastTimer = null;
let toastActionHandler = null;
let lastVisibilityLoad = 0;
let activeConflictId = null;

// Draft TR periods edited inside <details>
let trDraft = { p1: [], p2: [] };
let trDirty = false;

function formatEarliest(res, todayIso) {
  if (!res) return "—";
  if (res.status === "ok") {
    if (res.date === todayIso) return "You can sign today";
    return formatDate(res.date, { weekday: true });
  }
  if (res.status === "blocked") {
    return "Add the expected return date for the current trip to see this date.";
  }
  return "Not reachable in the next 10 years with these trips.";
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
    pill.textContent = `Not saved yet (${n})`;
    pill.classList.add("is-warn");
  } else if (state.sync === "no-token") {
    pill.textContent = "Saving off";
    pill.classList.add("is-warn");
  } else if (state.sync === "error") {
    pill.textContent = "Problem: see message";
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
        $("device").scrollIntoView({ behavior: "smooth" });
      });
      actions.appendChild(btn);
      div.appendChild(actions);
    }
    host.appendChild(div);
  }

  // Prompt for planned trips whose departure <= today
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

function createSummaryBlock(title, personSummary, bufferDays) {
  const block = document.createElement("div");
  block.className = "summary-block";

  const h = document.createElement("div");
  h.className = "summary-title";
  h.textContent = title;
  block.appendChild(h);

  const big = document.createElement("div");
  big.className = "stat-big";
  big.textContent = `${formatNumber(personSummary.today.total)} of 1,095 days`;
  block.appendChild(big);

  const sub = document.createElement("div");
  sub.className = `stat-sub${personSummary.today.eligible ? " good" : ""}`;
  sub.textContent = personSummary.today.eligible
    ? "Requirement met ✓"
    : `Still needed: ${formatNumber(personSummary.today.shortBy)} days`;
  block.appendChild(sub);

  const prog = document.createElement("progress");
  prog.max = REQUIREMENT_DAYS;
  prog.value = Math.min(REQUIREMENT_DAYS, personSummary.today.total);
  block.appendChild(prog);

  const grid = document.createElement("div");
  grid.className = "dates-grid";

  const earlyBox = document.createElement("div");
  earlyBox.className = "date-box";
  const earlyLbl = document.createElement("span");
  earlyLbl.className = "date-box-label";
  earlyLbl.textContent = "Earliest date to sign";
  const earlyVal = document.createElement("div");
  earlyVal.className = "date-box-value";
  earlyVal.textContent = formatEarliest(personSummary.earliest, today);
  earlyBox.append(earlyLbl, earlyVal);
  grid.appendChild(earlyBox);

  if (bufferDays > 0 && personSummary.recommended) {
    const recBox = document.createElement("div");
    recBox.className = "date-box";
    const recLbl = document.createElement("span");
    recLbl.className = "date-box-label";
    recLbl.textContent = `Recommended date (+${bufferDays}-day buffer)`;
    const recVal = document.createElement("div");
    recVal.className = "date-box-value";
    recVal.textContent = formatEarliest(personSummary.recommended, today);
    recBox.append(recLbl, recVal);
    grid.appendChild(recBox);
  }

  block.appendChild(grid);
  return block;
}

function renderSummary(state) {
  const blocksEl = $("summaryBlocks");
  if (!state.doc) {
    blocksEl.textContent = "Loading trips…";
    $("summaryBasis").textContent = "";
    $("summaryWindow").textContent = "";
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
    blocksEl.appendChild(
      createSummaryBlock("Applicant & Spouse", sum.people[0], effectiveBuffer)
    );
  } else {
    for (const p of sum.people) {
      blocksEl.appendChild(createSummaryBlock(p.name, p, effectiveBuffer));
    }
    const both = document.createElement("div");
    both.className = "both-ready";
    let text = `Both ready to sign: ${
      sum.bothReady ? formatDate(sum.bothReady, { weekday: true }) : "Not yet determined"
    }`;
    if (effectiveBuffer > 0 && sum.bothReadyRecommended) {
      text += ` · Recommended (+${effectiveBuffer}-day buffer): ${formatDate(
        sum.bothReadyRecommended,
        { weekday: true }
      )}`;
    }
    both.textContent = text;
    blocksEl.appendChild(both);
  }

  // Keep buffer input synced unless user is actively typing in it
  const bufInput = $("bufferInput");
  if (document.activeElement !== bufInput && previewBufferDays === null) {
    bufInput.value = String(effectiveBuffer);
  }
  for (const btn of $("bufferPresets").querySelectorAll("button")) {
    const v = Number(btn.dataset.buffer);
    btn.classList.toggle("active", v === effectiveBuffer);
  }

  // Basis line
  const n = sum.plannedCount;
  const word = n === 1 ? "trip" : "trips";
  if (sum.basis === "planned-included") {
    $("summaryBasis").textContent = `Includes ${n} planned ${word}.`;
  } else if (sum.basis === "planned-excluded") {
    $("summaryBasis").textContent = `${n} planned ${word} not included.`;
  } else {
    $("summaryBasis").textContent = "No planned trips: based on trips already taken.";
  }

  const w = sum.people[0].today;
  $("summaryWindow").textContent = `Today's count covers ${formatDate(
    w.windowStart
  )} to ${formatDate(w.windowEnd)}. Leaving and return days count as days in Canada.`;
}

function buildTripRow(trip, warningsByTrip, pendingIds) {
  const row = document.createElement("div");
  row.className = "trip";

  const info = document.createElement("div");

  const datesEl = document.createElement("div");
  datesEl.className = "trip-dates";
  datesEl.textContent = `${formatDate(trip.departure)} → ${
    trip.return ? formatDate(trip.return) : "Still away"
  }`;
  info.appendChild(datesEl);

  const away = tripDaysAway(trip, today);
  const dayWord = away === 1 ? "day" : "days";
  let daysText;
  if (trip.status === "ongoing") {
    daysText = `${away} full ${dayWord} away so far`;
    if (trip.expectedReturn) {
      daysText += ` · Expected back ${formatDate(trip.expectedReturn)}`;
    }
  } else if (trip.status === "planned") {
    daysText = `Planned · ${away} ${dayWord} away`;
  } else {
    daysText = `${away} ${dayWord} away`;
  }

  const meta = document.createElement("div");
  meta.className = "trip-meta";
  meta.textContent = trip.destination ? `${trip.destination} · ${daysText}` : daysText;
  info.appendChild(meta);

  if (trip.notes && trip.notes !== trip.destination) {
    const notes = document.createElement("div");
    notes.className = "trip-notes";
    notes.textContent = trip.notes;
    info.appendChild(notes);
  }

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
    info.appendChild(badges);
  }

  const actions = document.createElement("div");
  actions.className = "trip-actions";

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "btn";
  editBtn.textContent = "Edit";
  editBtn.addEventListener("click", () => startEditTrip(trip));

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "btn danger";
  delBtn.textContent = "Delete";
  delBtn.addEventListener("click", () => {
    const retLabel = trip.return ? formatDate(trip.return) : "Still away";
    if (!window.confirm(`Delete the trip ${formatDate(trip.departure)} → ${retLabel}?`)) {
      return;
    }
    if (editingTripId === trip.id) resetTripForm();
    const removed = store.deleteTrip(trip.id);
    if (removed) {
      showToast("Trip deleted", "Undo", () => {
        store.restoreTrip(removed);
        hideToast();
        showToast("Trip restored");
      });
    }
  });

  actions.append(editBtn, delBtn);
  row.append(info, actions);
  return row;
}

function renderTripLists(state) {
  const upcomingSection = $("upcomingSection");
  const upcomingList = $("upcomingList");
  const historyList = $("historyList");

  if (!state.doc) {
    upcomingSection.classList.add("hidden");
    historyList.textContent = "Loading…";
    return;
  }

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
  if (upcoming.length === 0) {
    upcomingSection.classList.add("hidden");
  } else {
    upcomingSection.classList.remove("hidden");
    for (const t of upcoming) {
      upcomingList.appendChild(buildTripRow(t, warningsByTrip, pendingIds));
    }
  }

  historyList.replaceChildren();
  if (completed.length === 0) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "No completed trips recorded yet.";
    historyList.appendChild(p);
  } else {
    for (const t of completed) {
      historyList.appendChild(buildTripRow(t, warningsByTrip, pendingIds));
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
    const stored = localStorage.getItem(STORAGE_KEYS.device) || "";
    nameInput.value = stored;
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
  if (!val || !isISODate(val) || !state.doc) {
    out.textContent = "";
    return;
  }
  const includePlanned = Boolean(state.doc.settings.includePlannedTrips);
  const results = state.doc.people.map((p) => ({
    name: p.name,
    r: presenceOn(p, state.doc.trips, val, { today, includePlanned }),
  }));

  const same =
    results[0].r.total === results[1].r.total &&
    results[0].r.windowStart === results[1].r.windowStart &&
    results[0].r.windowEnd === results[1].r.windowEnd;

  out.replaceChildren();
  const rows = same ? [{ name: null, r: results[0].r }] : results;
  for (const row of rows) {
    const p = document.createElement("p");
    p.style.margin = "4px 0";
    const status = row.r.eligible
      ? "Meets requirement ✓"
      : `Short by ${formatNumber(row.r.shortBy)} days`;
    const prefix = row.name ? `${row.name}: ` : "";
    p.textContent = `${prefix}${formatNumber(row.r.total)} days in the 5 years from ${formatDate(
      row.r.windowStart
    )} to ${formatDate(row.r.windowEnd)}: ${status}`;
    out.appendChild(p);
  }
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

function resetTripForm() {
  editingTripId = null;
  $("tripFormTitle").textContent = "Add a trip";
  $("fDeparture").value = "";
  $("fReturn").value = "";
  $("fStillAway").checked = false;
  $("fExpectedReturn").value = "";
  $("fDestination").value = "";
  $("fNotes").value = "";
  $("fTravP1").checked = true;
  $("fTravP2").checked = true;
  $("fCancel").classList.add("hidden");
  clearTripErrors();
  syncStillAwayVisibility();
}

function startEditTrip(trip) {
  editingTripId = trip.id;
  $("tripFormTitle").textContent = "Edit trip";
  $("fDeparture").value = trip.departure;
  $("fStillAway").checked = trip.status === "ongoing";
  $("fReturn").value = trip.return || "";
  $("fExpectedReturn").value = trip.expectedReturn || "";
  $("fDestination").value = trip.destination || "";
  $("fNotes").value = trip.notes || "";
  $("fTravP1").checked = trip.travellers.includes("p1");
  $("fTravP2").checked = trip.travellers.includes("p2");
  $("fCancel").classList.remove("hidden");
  clearTripErrors();
  syncStillAwayVisibility();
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

// Event bindings
$("syncPill").addEventListener("click", () => {
  const st = store.getState();
  if (st.sync === "no-token" || st.sync === "error") {
    $("device").scrollIntoView({ behavior: "smooth" });
  } else {
    store.load();
  }
});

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

$("fDeparture").addEventListener("input", updateTripHint);
$("fReturn").addEventListener("input", updateTripHint);
$("fExpectedReturn").addEventListener("input", updateTripHint);
$("fStillAway").addEventListener("change", syncStillAwayVisibility);
$("fCancel").addEventListener("click", resetTripForm);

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
      destination: $("fDestination").value,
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
  resetTripForm();
  showToast("Trip saved");
});

$("wCheck").addEventListener("click", () => {
  const st = store.getState();
  const errEl = $("wError");
  const resEl = $("wResult");
  errEl.textContent = "";
  resEl.replaceChildren();
  if (!st.doc) return;

  const dep = $("wDeparture").value;
  const ret = $("wReturn").value;
  if (!isISODate(dep) || !isISODate(ret)) {
    errEl.textContent = "Enter both a departure and return date.";
    return;
  }
  if (ret < dep) {
    errEl.textContent = "Return must be on or after departure.";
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
  for (const row of list) {
    const p = document.createElement("p");
    p.style.margin = "4px 0";
    let shiftStr = "";
    if (row.baseEarly.status === "ok" && row.nextEarly.status === "ok") {
      const delta = diffDays(row.baseEarly.date, row.nextEarly.date);
      if (delta === 0) shiftStr = " (no change)";
      else if (delta > 0) shiftStr = ` (+${delta} days)`;
      else shiftStr = ` (−${Math.abs(delta)} days)`;
    }
    const prefix = row.name ? `${row.name} — ` : "";
    let line = `${prefix}With this trip, earliest date: ${formatEarliest(
      row.nextEarly,
      today
    )}${shiftStr}.`;
    if (bufferDays > 0 && row.nextRec) {
      line += ` Recommended: ${formatEarliest(row.nextRec, today)}.`;
    }
    p.textContent = line;
    resEl.appendChild(p);
  }
});

$("cDate").addEventListener("change", () => renderSpecificDate(store.getState()));
$("cDate").addEventListener("input", () => renderSpecificDate(store.getState()));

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

$("dName").addEventListener("change", (e) => {
  store.setDeviceName(e.target.value);
});

$("dToken").addEventListener("change", (e) => {
  store.setToken(e.target.value);
});

$("dTest").addEventListener("click", async () => {
  store.setDeviceName($("dName").value);
  store.setToken($("dToken").value);
  $("dTestResult").textContent = "Testing…";
  const res = await store.testToken();
  $("dTestResult").textContent = res.message;
});

$("dRemove").addEventListener("click", () => {
  $("dToken").value = "";
  store.clearToken();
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

// Auto-refresh on visibility (at most once per 30s) and online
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

// Initial load
lastVisibilityLoad = Date.now();
renderAll(store.getState());
store.load();
