import { validateDoc } from "./validate.js";

export const STORAGE_KEYS = {
  cache: "cct.v1.cache",
  pending: "cct.v1.pending",
  token: "cct.v1.token",
  device: "cct.v1.device",
};

export const utf8ToB64 = (s) => {
  const b = new TextEncoder().encode(s);
  let x = "";
  for (const c of b) x += String.fromCharCode(c);
  return btoa(x);
};

export const b64ToUtf8 = (s) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0))
  );

function normalizeTrip(t) {
  return {
    id: t.id,
    status: t.status,
    departure: t.departure,
    return: t.return ?? null,
    expectedReturn: t.expectedReturn ?? null,
    destination: t.destination ?? "",
    notes: t.notes ?? "",
    travellers: [...(t.travellers || [])],
  };
}

function normalizeDoc(doc) {
  const trips = (doc.trips || []).map(normalizeTrip).sort((a, b) => {
    const cmp = a.departure.localeCompare(b.departure);
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  });
  return {
    schemaVersion: doc.schemaVersion,
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy,
    settings: {
      bufferDays: doc.settings.bufferDays,
      includePlannedTrips: doc.settings.includePlannedTrips,
    },
    people: (doc.people || []).map((p) => ({
      id: p.id,
      name: p.name,
      prDate: p.prDate,
      temporaryResidentPeriods: (p.temporaryResidentPeriods || []).map((x) => ({
        from: x.from,
        to: x.to,
      })),
    })),
    trips,
  };
}

export function serialize(doc) {
  return JSON.stringify(normalizeDoc(doc), null, 2) + "\n";
}

function clone(v) {
  return v == null ? v : JSON.parse(JSON.stringify(v));
}

function sameTrip(a, b) {
  if (!a || !b) return false;
  return JSON.stringify(normalizeTrip(a)) === JSON.stringify(normalizeTrip(b));
}

function makeUuid() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateTripId(existingTrips = []) {
  const used = new Set(existingTrips.map((t) => t.id));
  for (let attempt = 0; attempt < 100; attempt++) {
    const id = "t_" + makeUuid().replace(/-/g, "").slice(0, 8);
    if (!used.has(id)) return id;
  }
  throw new Error("Could not generate a unique trip id");
}

function replayOps(baseDoc, ops) {
  if (!baseDoc) return { doc: null, conflicts: [] };
  const doc = normalizeDoc(clone(baseDoc));
  const conflicts = [];

  for (const op of ops) {
    if (op.type === "addTrip") {
      const trip = normalizeTrip(op.payload.trip);
      if (!doc.trips.some((t) => t.id === trip.id)) {
        doc.trips.push(trip);
      }
    } else if (op.type === "updateTrip") {
      const { id, before, after } = op.payload;
      const idx = doc.trips.findIndex((t) => t.id === id);
      if (idx === -1) {
        conflicts.push({
          id: op.opId,
          opId: op.opId,
          type: "deleted-remotely",
          opType: op.type,
          tripId: id,
          localTrip: normalizeTrip(after),
          remoteTrip: null,
        });
      } else if (!sameTrip(doc.trips[idx], before)) {
        conflicts.push({
          id: op.opId,
          opId: op.opId,
          type: "changed-remotely",
          opType: op.type,
          tripId: id,
          localTrip: normalizeTrip(after),
          remoteTrip: normalizeTrip(doc.trips[idx]),
        });
      } else {
        doc.trips[idx] = normalizeTrip(after);
      }
    } else if (op.type === "deleteTrip") {
      const { id, before } = op.payload;
      const idx = doc.trips.findIndex((t) => t.id === id);
      if (idx === -1) {
        continue;
      }
      if (!sameTrip(doc.trips[idx], before)) {
        conflicts.push({
          id: op.opId,
          opId: op.opId,
          type: "changed-remotely",
          opType: op.type,
          tripId: id,
          localTrip: normalizeTrip(before),
          remoteTrip: normalizeTrip(doc.trips[idx]),
        });
      } else {
        doc.trips.splice(idx, 1);
      }
    } else if (op.type === "updateSettings") {
      doc.settings = {
        ...doc.settings,
        ...op.payload.fields,
      };
    } else if (op.type === "updatePeople") {
      const updates = new Map(op.payload.people.map((p) => [p.id, p]));
      doc.people = doc.people.map((p) => {
        const u = updates.get(p.id);
        if (!u) return p;
        return {
          ...p,
          prDate: u.prDate ?? p.prDate,
          temporaryResidentPeriods: u.temporaryResidentPeriods
            ? u.temporaryResidentPeriods.map((x) => ({ from: x.from, to: x.to }))
            : p.temporaryResidentPeriods,
        };
      });
    }
  }

  return { doc: normalizeDoc(doc), conflicts };
}

function buildCommitMessage(ops, nextDoc, device, isCreate) {
  if (isCreate) {
    return `Create data.json (${device})`;
  }
  if (ops.length > 1) {
    return `Save ${ops.length} changes (${device})`;
  }
  const op = ops[0];
  if (op.type === "addTrip") {
    const t = op.payload.trip;
    return `Add trip ${t.departure} → ${t.return || "still away"} (${device})`;
  }
  if (op.type === "updateTrip") {
    const t = op.payload.after;
    return `Edit trip ${t.departure} → ${t.return || "still away"} (${device})`;
  }
  if (op.type === "deleteTrip") {
    const t = op.payload.before;
    return `Delete trip ${t.departure} → ${t.return || "still away"} (${device})`;
  }
  if (op.type === "updateSettings") {
    return `Update settings: buffer ${nextDoc.settings.bufferDays} days, planned trips ${
      nextDoc.settings.includePlannedTrips ? "on" : "off"
    } (${device})`;
  }
  if (op.type === "updatePeople") {
    return `Update PR dates (${device})`;
  }
  return `Save changes (${device})`;
}

export function createStore({
  fetchImpl = globalThis.fetch?.bind(globalThis),
  storage,
  owner = "Future-Idea",
  repo = "Canadian-citizenship-tracker",
  path = "data.json",
  branch = "main",
  now = () => new Date(),
  onChange = () => {},
  saveDelayMs = 1500,
  retryDelayMs = 60000,
} = {}) {
  const apiBase = `https://api.github.com/repos/${owner}/${repo}`;
  const contentsUrl = `${apiBase}/contents/${path}`;

  let remoteDoc = null;
  let sha = null;
  let fileMissingRemotely = false;
  let pending = [];
  let doc = null;
  let conflicts = [];
  let sync = "idle";
  let message = null;
  let lastSyncedAt = null;

  let saveTimer = null;
  let retryTimer = null;
  let savingInFlight = false;
  let saveRequestedAgain = false;

  // Hydrate cache and pending from storage
  function readStorageJson(key) {
    try {
      const raw = storage?.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  const cached = readStorageJson(STORAGE_KEYS.cache);
  if (cached?.doc) {
    remoteDoc = cached.doc;
    sha = cached.sha ?? null;
    lastSyncedAt = cached.fetchedAt ?? null;
  }
  const savedPending = readStorageJson(STORAGE_KEYS.pending);
  if (Array.isArray(savedPending)) {
    pending = savedPending;
  }

  function getToken() {
    return (storage?.getItem(STORAGE_KEYS.token) || "").trim();
  }

  function getDeviceName() {
    const name = (storage?.getItem(STORAGE_KEYS.device) || "").trim();
    return name || "Unnamed phone";
  }

  function persistCache() {
    if (!storage || !remoteDoc) return;
    storage.setItem(
      STORAGE_KEYS.cache,
      JSON.stringify({ doc: remoteDoc, sha, fetchedAt: lastSyncedAt })
    );
  }

  function persistPending() {
    if (!storage) return;
    storage.setItem(STORAGE_KEYS.pending, JSON.stringify(pending));
  }

  function recompute() {
    const res = replayOps(remoteDoc, pending);
    doc = res.doc;
    conflicts = res.conflicts;
  }

  recompute();

  function getState() {
    return {
      doc,
      remoteDoc,
      sha,
      pending: clone(pending),
      sync,
      message,
      conflicts: clone(conflicts),
      lastSyncedAt,
      hasToken: Boolean(getToken()),
      deviceName: getDeviceName(),
    };
  }

  function emit() {
    onChange(getState());
  }

  function clearTimers() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function scheduleSave(delay = saveDelayMs) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      save();
    }, delay);
  }

  function scheduleRetry(delay = retryDelayMs) {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (pending.length > 0 && conflicts.length === 0) {
        save();
      }
    }, delay);
  }

  function githubHeaders(includeToken = true) {
    const h = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    const token = includeToken ? getToken() : "";
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }

  async function fetchFromApi() {
    const res = await fetchImpl(`${contentsUrl}?ref=${encodeURIComponent(branch)}`, {
      method: "GET",
      headers: githubHeaders(true),
      cache: "no-store",
    });
    if (res.status === 404) {
      return { status: "missing" };
    }
    if (!res.ok) {
      return { status: "http-error", httpStatus: res.status };
    }
    const body = await res.json();
    const text = b64ToUtf8(body.content || "");
    const parsed = JSON.parse(text);
    return { status: "ok", doc: parsed, sha: body.sha };
  }

  async function fetchFallbackStatic() {
    const res = await fetchImpl("./data.json", {
      method: "GET",
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Fallback HTTP ${res.status}`);
    }
    return await res.json();
  }

  async function load({ triggerSave = true } = {}) {
    sync = "loading";
    emit();

    let apiResult;
    try {
      apiResult = await fetchFromApi();
    } catch {
      apiResult = { status: "network-error" };
    }

    if (apiResult.status === "ok") {
      fileMissingRemotely = false;
      const v = validateDoc(apiResult.doc);
      if (v.errors.length > 0) {
        sync = "error";
        message = "The saved data on GitHub has a problem. Showing the last good copy.";
        recompute();
        emit();
        return getState();
      }
      remoteDoc = normalizeDoc(apiResult.doc);
      sha = apiResult.sha;
      lastSyncedAt = now().toISOString();
      persistCache();
      recompute();
      if (pending.length === 0) {
        sync = "saved";
        message = null;
      } else if (conflicts.length > 0) {
        sync = "pending";
        message = "Some changes conflict with updates from another phone.";
      } else {
        sync = "pending";
      }
      emit();
      if (triggerSave && pending.length > 0 && conflicts.length === 0) {
        await save();
      }
      return getState();
    }

    if (apiResult.status === "missing") {
      fileMissingRemotely = true;
      sha = null;
      // Try static fallback if we don't have a cached doc yet
      if (!remoteDoc) {
        try {
          const fallbackDoc = await fetchFallbackStatic();
          if (validateDoc(fallbackDoc).errors.length === 0) {
            remoteDoc = normalizeDoc(fallbackDoc);
          }
        } catch {
          // leave remoteDoc null
        }
      }
      recompute();
      sync = pending.length > 0 ? "pending" : "idle";
      message = remoteDoc
        ? null
        : "Couldn't load trips. Check the internet connection and try again.";
      emit();
      if (triggerSave && pending.length > 0 && conflicts.length === 0) {
        await save();
      }
      return getState();
    }

    // API failed (network or HTTP error) -> try ./data.json fallback
    let loadedFallback = false;
    try {
      const fallbackDoc = await fetchFallbackStatic();
      if (validateDoc(fallbackDoc).errors.length === 0) {
        if (!remoteDoc) {
          remoteDoc = normalizeDoc(fallbackDoc);
        }
        loadedFallback = true;
      }
    } catch {
      // ignore fallback error
    }

    recompute();
    sync = "offline";
    if (loadedFallback || remoteDoc) {
      message = "Showing a saved copy: may be out of date.";
    } else {
      message = "Couldn't load trips. Check the internet connection and try again.";
    }
    emit();
    return getState();
  }

  async function save(isConflictRetry = false) {
    if (pending.length === 0) {
      if (sync === "saving" || sync === "pending") {
        sync = "saved";
        message = null;
        emit();
      }
      return getState();
    }

    if (conflicts.length > 0) {
      sync = "pending";
      message = "Resolve the conflict before saving.";
      emit();
      return getState();
    }

    if (savingInFlight) {
      saveRequestedAgain = true;
      return getState();
    }

    const token = getToken();
    if (!token) {
      sync = "no-token";
      message = "Changes are saved on this phone only. Add the GitHub token in Settings to save them online.";
      emit();
      return getState();
    }

    if (!sha && !fileMissingRemotely) {
      await load({ triggerSave: false });
      if (!sha && !fileMissingRemotely) {
        return getState();
      }
      if (conflicts.length > 0) {
        return getState();
      }
    }

    savingInFlight = true;
    saveRequestedAgain = false;
    sync = "saving";
    message = null;
    emit();

    const opsSnapshot = clone(pending);
    const replay = replayOps(remoteDoc, opsSnapshot);
    if (replay.conflicts.length > 0) {
      conflicts = replay.conflicts;
      doc = replay.doc;
      sync = "pending";
      message = "Resolve the conflict before saving.";
      savingInFlight = false;
      emit();
      return getState();
    }

    const device = getDeviceName().slice(0, 40);
    const nextDoc = {
      ...replay.doc,
      updatedAt: now().toISOString(),
      updatedBy: device,
    };

    const validation = validateDoc(nextDoc);
    if (validation.errors.length > 0) {
      sync = "error";
      message = `Can't save: ${validation.errors[0].message}`;
      savingInFlight = false;
      emit();
      return getState();
    }

    const isCreate = !sha && fileMissingRemotely;
    const commitMessage = buildCommitMessage(opsSnapshot, nextDoc, device, isCreate);
    const body = {
      message: commitMessage,
      content: utf8ToB64(serialize(nextDoc)),
      branch,
      ...(sha ? { sha } : {}),
    };

    let res;
    try {
      res = await fetchImpl(contentsUrl, {
        method: "PUT",
        headers: {
          ...githubHeaders(true),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    } catch {
      savingInFlight = false;
      sync = "offline";
      const n = pending.length;
      message = `Not saved yet: ${n} ${n === 1 ? "change" : "changes"}. Will retry automatically.`;
      emit();
      scheduleRetry();
      return getState();
    }

    if (res.status === 200 || res.status === 201) {
      const data = await res.json();
      remoteDoc = normalizeDoc(nextDoc);
      sha = data?.content?.sha || sha;
      fileMissingRemotely = false;
      lastSyncedAt = nextDoc.updatedAt;
      const savedIds = new Set(opsSnapshot.map((o) => o.opId));
      pending = pending.filter((o) => !savedIds.has(o.opId));
      persistPending();
      persistCache();
      recompute();
      savingInFlight = false;
      if (pending.length === 0) {
        sync = "saved";
        message = null;
        emit();
      } else {
        sync = "pending";
        emit();
        if (conflicts.length === 0) {
          scheduleSave(saveDelayMs);
        }
      }
      return getState();
    }

    if (res.status === 409 || res.status === 422) {
      savingInFlight = false;
      if (!isConflictRetry) {
        await load({ triggerSave: false });
        if (conflicts.length === 0 && pending.length > 0 && sha) {
          return await save(true);
        }
        return getState();
      }
      sync = "pending";
      const n = pending.length;
      message = `Not saved yet: ${n} ${n === 1 ? "change" : "changes"}. Will retry automatically.`;
      emit();
      scheduleRetry();
      return getState();
    }

    if (res.status === 401) {
      savingInFlight = false;
      sync = "no-token";
      message = "Saving is off: the GitHub token is missing or expired. Open Settings to fix it.";
      emit();
      return getState();
    }

    if (res.status === 403) {
      savingInFlight = false;
      const remaining = res.headers?.get?.("x-ratelimit-remaining");
      const resetHeader = res.headers?.get?.("x-ratelimit-reset");
      if (remaining === "0" && resetHeader) {
        const resetMs = Math.max(1000, Number(resetHeader) * 1000 - now().getTime());
        sync = "pending";
        message = "GitHub rate limit reached. Will retry automatically.";
        emit();
        scheduleRetry(resetMs);
        return getState();
      }
      sync = "error";
      message = "This token can't save to the repo. Check its permissions in Settings.";
      emit();
      return getState();
    }

    if (res.status === 404) {
      savingInFlight = false;
      sync = "error";
      message = "This token can't save to the repo. Check its permissions in Settings.";
      emit();
      return getState();
    }

    savingInFlight = false;
    sync = "error";
    message = `Could not save (HTTP ${res.status}). Changes are kept on this phone.`;
    emit();
    scheduleRetry();
    return getState();
  }

  function applyAndQueue(op) {
    const last = pending[pending.length - 1];
    if (op.type === "updateSettings" && last?.type === "updateSettings") {
      last.payload.fields = { ...last.payload.fields, ...op.payload.fields };
      last.createdAt = op.createdAt;
    } else if (op.type === "updatePeople" && last?.type === "updatePeople") {
      const byId = new Map(last.payload.people.map((p) => [p.id, p]));
      for (const p of op.payload.people) byId.set(p.id, p);
      last.payload.people = [...byId.values()];
      last.createdAt = op.createdAt;
    } else {
      pending.push(op);
    }

    persistPending();
    recompute();
    if (!getToken()) {
      sync = "no-token";
      message = "Changes are saved on this phone only. Add the GitHub token in Settings to save them online.";
    } else {
      sync = "pending";
    }
    emit();
    scheduleSave();
  }

  function makeOp(type, payload) {
    return {
      opId: makeUuid(),
      type,
      payload,
      createdAt: now().toISOString(),
    };
  }

  function addTrip(tripInput) {
    const existing = doc?.trips || [];
    const id = tripInput.id || generateTripId(existing);
    const trip = normalizeTrip({ ...tripInput, id });
    applyAndQueue(makeOp("addTrip", { trip }));
    return trip;
  }

  function updateTrip(id, fields) {
    const current = (doc?.trips || []).find((t) => t.id === id);
    if (!current) throw new Error(`Trip not found: ${id}`);
    const before = normalizeTrip(current);
    const after = normalizeTrip({ ...before, ...fields, id });
    applyAndQueue(makeOp("updateTrip", { id, before, after }));
    return after;
  }

  function deleteTrip(id) {
    const current = (doc?.trips || []).find((t) => t.id === id);
    if (!current) return null;
    const before = normalizeTrip(current);
    applyAndQueue(makeOp("deleteTrip", { id, before }));
    return before;
  }

  function restoreTrip(trip) {
    // If a deleteTrip for this id is still pending, cancel it cleanly
    let idx = -1;
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].type === "deleteTrip" && pending[i].payload.id === trip.id) {
        idx = i;
        break;
      }
    }
    if (idx !== -1) {
      pending.splice(idx, 1);
      persistPending();
      recompute();
      if (pending.length === 0) {
        clearTimers();
        sync = getToken() ? "saved" : "idle";
        message = null;
      }
      emit();
      return;
    }
    // Otherwise it was already committed -> re-add keeping same id
    applyAndQueue(makeOp("addTrip", { trip: normalizeTrip(trip) }));
  }

  function updateSettings(fields) {
    applyAndQueue(makeOp("updateSettings", { fields: clone(fields) }));
  }

  function updatePeople(peopleUpdates) {
    applyAndQueue(makeOp("updatePeople", { people: clone(peopleUpdates) }));
  }

  function resolveConflict(conflictId, choice) {
    const conflict = conflicts.find((c) => c.id === conflictId);
    if (!conflict) return;
    const opIdx = pending.findIndex((o) => o.opId === conflict.opId);
    if (opIdx === -1) return;

    if (choice === "theirs") {
      pending.splice(opIdx, 1);
    } else if (choice === "mine") {
      const op = pending[opIdx];
      if (op.type === "updateTrip" && conflict.type === "deleted-remotely") {
        pending[opIdx] = {
          ...op,
          type: "addTrip",
          payload: { trip: normalizeTrip(op.payload.after) },
        };
      } else if (op.type === "updateTrip" && conflict.type === "changed-remotely") {
        pending[opIdx] = {
          ...op,
          payload: { ...op.payload, before: normalizeTrip(conflict.remoteTrip) },
        };
      } else if (op.type === "deleteTrip" && conflict.type === "changed-remotely") {
        pending[opIdx] = {
          ...op,
          payload: { ...op.payload, before: normalizeTrip(conflict.remoteTrip) },
        };
      }
    }

    persistPending();
    recompute();
    if (conflicts.length === 0) {
      if (pending.length === 0) {
        sync = "saved";
        message = null;
      } else {
        sync = "pending";
        message = null;
        scheduleSave(0);
      }
    }
    emit();
  }

  function discardPending() {
    clearTimers();
    pending = [];
    persistPending();
    recompute();
    sync = remoteDoc ? "saved" : "idle";
    message = null;
    emit();
  }

  function setToken(token) {
    const clean = (token || "").trim();
    if (storage) {
      if (clean) storage.setItem(STORAGE_KEYS.token, clean);
      else storage.removeItem(STORAGE_KEYS.token);
    }
    if (clean && pending.length > 0 && conflicts.length === 0) {
      sync = "pending";
      message = null;
      emit();
      scheduleSave(0);
    } else {
      if (!clean && pending.length > 0) {
        sync = "no-token";
        message = "Changes are saved on this phone only. Add the GitHub token in Settings to save them online.";
      }
      emit();
    }
  }

  function clearToken() {
    setToken("");
  }

  function setDeviceName(name) {
    const clean = (name || "").trim().slice(0, 40);
    if (storage) {
      if (clean) storage.setItem(STORAGE_KEYS.device, clean);
      else storage.removeItem(STORAGE_KEYS.device);
    }
    emit();
  }

  async function testToken() {
    const token = getToken();
    if (!token) {
      return { ok: false, message: "Enter a GitHub token first." };
    }
    let res;
    try {
      res = await fetchImpl(apiBase, {
        method: "GET",
        headers: githubHeaders(true),
        cache: "no-store",
      });
    } catch {
      return { ok: false, message: "Couldn't reach GitHub. Check the internet connection." };
    }
    if (res.status === 401) {
      return { ok: false, message: "Token not accepted. It may be mistyped or expired." };
    }
    if (res.status === 404) {
      return { ok: false, message: "This token doesn't have access to the repo." };
    }
    if (!res.ok) {
      return { ok: false, message: `GitHub returned HTTP ${res.status}.` };
    }
    const info = await res.json();
    if (info?.permissions?.push === true) {
      return { ok: true, message: "Token works ✓ This phone can save trips." };
    }
    return {
      ok: false,
      message: "This token can read but not save. Give it Contents: Read and write.",
    };
  }

  return {
    load,
    save,
    addTrip,
    updateTrip,
    deleteTrip,
    restoreTrip,
    updateSettings,
    updatePeople,
    resolveConflict,
    discardPending,
    setToken,
    clearToken,
    setDeviceName,
    testToken,
    getState,
    destroy: clearTimers,
  };
}
