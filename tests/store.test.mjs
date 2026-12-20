import test from "node:test";
import assert from "node:assert/strict";
import { b64ToUtf8, createStore, serialize, utf8ToB64 } from "../store.js";
import { makeDoc } from "./fixtures.mjs";

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

function jsonResp(status, body, headers = {}) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => h.get(k.toLowerCase()) ?? null },
    json: async () => body,
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("S1: load fetches base64 fixture from GitHub API and stores sha", async () => {
  const fixture = makeDoc();
  const storage = makeMemoryStorage();
  const fetchImpl = async (url) => {
    assert.match(url, /contents\/data\.json\?ref=main$/);
    return jsonResp(200, { content: utf8ToB64(serialize(fixture)), sha: "sha_abc123" });
  };
  const store = createStore({ fetchImpl, storage, saveDelayMs: 10 });
  const state = await store.load();
  assert.equal(state.sha, "sha_abc123");
  assert.equal(state.doc.trips.length, 11);
  assert.equal(state.sync, "saved");
  store.destroy();
});

test("S2: addTrip debounces and sends one PUT with expected commit message", async () => {
  const fixture = makeDoc();
  const storage = makeMemoryStorage({ "cct.v1.token": "ghp_test" });
  const puts = [];
  const fetchImpl = async (url, opts) => {
    if (opts.method === "GET") {
      return jsonResp(200, { content: utf8ToB64(serialize(fixture)), sha: "sha_1" });
    }
    if (opts.method === "PUT") {
      puts.push(JSON.parse(opts.body));
      return jsonResp(201, { content: { sha: "sha_2" } });
    }
    throw new Error(`Unexpected ${opts.method}`);
  };
  const store = createStore({ fetchImpl, storage, saveDelayMs: 20 });
  await store.load();
  store.addTrip({
    status: "planned",
    departure: "2027-01-10",
    return: "2027-02-02",
    expectedReturn: null,
    destination: "India",
    notes: "",
    travellers: ["p1", "p2"],
  });
  await wait(80);
  assert.equal(puts.length, 1);
  assert.equal(puts[0].message, "Add trip 2027-01-10 → 2027-02-02 (Unnamed phone)");
  assert.equal(puts[0].sha, "sha_1");
  assert.equal(store.getState().pending.length, 0);
  assert.equal(store.getState().sha, "sha_2");
  store.destroy();
});

test("S3: 409 conflict reloads remote trip, replays local op, and saves both trips", async () => {
  const initial = makeDoc();
  const remoteTrip = {
    id: "t_aaaaaaaa",
    status: "planned",
    departure: "2027-04-01",
    return: "2027-04-10",
    expectedReturn: null,
    destination: "USA",
    notes: "From Phone B",
    travellers: ["p1", "p2"],
  };
  const afterPhoneB = makeDoc({ trips: [...initial.trips, remoteTrip] });
  const storage = makeMemoryStorage({ "cct.v1.token": "ghp_test", "cct.v1.device": "Mom's phone" });

  let getCount = 0;
  let putCount = 0;
  let savedDoc = null;
  const fetchImpl = async (url, opts) => {
    if (opts.method === "GET") {
      getCount++;
      if (getCount === 1) {
        return jsonResp(200, { content: utf8ToB64(serialize(initial)), sha: "sha_1" });
      }
      return jsonResp(200, { content: utf8ToB64(serialize(afterPhoneB)), sha: "sha_2" });
    }
    if (opts.method === "PUT") {
      putCount++;
      if (putCount === 1) {
        return jsonResp(409, { message: "sha mismatch" });
      }
      const body = JSON.parse(opts.body);
      assert.equal(body.sha, "sha_2");
      savedDoc = JSON.parse(b64ToUtf8(body.content));
      return jsonResp(201, { content: { sha: "sha_3" } });
    }
  };

  const store = createStore({ fetchImpl, storage, saveDelayMs: 10 });
  await store.load();
  const localTrip = store.addTrip({
    status: "planned",
    departure: "2027-05-01",
    return: "2027-05-10",
    expectedReturn: null,
    destination: "India",
    notes: "From Phone A",
    travellers: ["p1", "p2"],
  });
  await wait(80);
  assert.equal(putCount, 2);
  assert.ok(savedDoc.trips.some((t) => t.id === remoteTrip.id));
  assert.ok(savedDoc.trips.some((t) => t.id === localTrip.id));
  assert.equal(store.getState().pending.length, 0);
  store.destroy();
});

test("S4: updateTrip on trip deleted remotely raises deleted-remotely conflict; Keep mine re-adds it", async () => {
  const initial = makeDoc();
  const withoutLast = makeDoc({ trips: initial.trips.slice(0, -1) });
  const target = initial.trips[initial.trips.length - 1];
  const storage = makeMemoryStorage({ "cct.v1.token": "ghp_test" });

  let getCount = 0;
  let putCount = 0;
  let finalDoc = null;
  const fetchImpl = async (url, opts) => {
    if (opts.method === "GET") {
      getCount++;
      return jsonResp(200, {
        content: utf8ToB64(serialize(getCount === 1 ? initial : withoutLast)),
        sha: getCount === 1 ? "sha_1" : "sha_2",
      });
    }
    if (opts.method === "PUT") {
      putCount++;
      if (putCount === 1) return jsonResp(409, { message: "conflict" });
      finalDoc = JSON.parse(b64ToUtf8(JSON.parse(opts.body).content));
      return jsonResp(201, { content: { sha: "sha_3" } });
    }
  };

  const store = createStore({ fetchImpl, storage, saveDelayMs: 10 });
  await store.load();
  store.updateTrip(target.id, { destination: "Updated Destination" });
  await wait(60);

  const st1 = store.getState();
  assert.equal(st1.conflicts.length, 1);
  assert.equal(st1.conflicts[0].type, "deleted-remotely");

  store.resolveConflict(st1.conflicts[0].id, "mine");
  await wait(60);

  assert.equal(store.getState().conflicts.length, 0);
  assert.equal(store.getState().pending.length, 0);
  const readded = finalDoc.trips.find((t) => t.id === target.id);
  assert.ok(readded);
  assert.equal(readded.destination, "Updated Destination");
  store.destroy();
});

test("S5: 401 on PUT sets sync to no-token and preserves pending op", async () => {
  const fixture = makeDoc();
  const storage = makeMemoryStorage({ "cct.v1.token": "bad_token" });
  const fetchImpl = async (url, opts) => {
    if (opts.method === "GET") {
      return jsonResp(200, { content: utf8ToB64(serialize(fixture)), sha: "sha_1" });
    }
    return jsonResp(401, { message: "Bad credentials" });
  };
  const store = createStore({ fetchImpl, storage, saveDelayMs: 10 });
  await store.load();
  store.updateSettings({ bufferDays: 20 });
  await wait(60);

  const st = store.getState();
  assert.equal(st.sync, "no-token");
  assert.equal(st.pending.length, 1);
  assert.match(st.message, /Settings/);
  store.destroy();
});

test("S6: network error sets sync to offline and keeps queue in storage", async () => {
  const fixture = makeDoc();
  const storage = makeMemoryStorage({ "cct.v1.token": "ghp_test" });
  const fetchImpl = async (url, opts) => {
    if (opts.method === "GET") {
      return jsonResp(200, { content: utf8ToB64(serialize(fixture)), sha: "sha_1" });
    }
    throw new TypeError("Failed to fetch");
  };
  const store = createStore({ fetchImpl, storage, saveDelayMs: 10, retryDelayMs: 60000 });
  await store.load();
  store.updateSettings({ bufferDays: 15 });
  await wait(60);

  const st = store.getState();
  assert.equal(st.sync, "offline");
  assert.equal(st.pending.length, 1);
  const persisted = JSON.parse(storage.getItem("cct.v1.pending"));
  assert.equal(persisted.length, 1);
  store.destroy();
});

test("S7: consecutive updateSettings calls merge into one pending op", async () => {
  const fixture = makeDoc();
  const storage = makeMemoryStorage();
  const fetchImpl = async () => jsonResp(200, { content: utf8ToB64(serialize(fixture)), sha: "sha_1" });
  const store = createStore({ fetchImpl, storage, saveDelayMs: 100 });
  await store.load();
  store.updateSettings({ bufferDays: 20 });
  store.updateSettings({ includePlannedTrips: false });
  const st = store.getState();
  assert.equal(st.pending.length, 1);
  assert.deepEqual(st.pending[0].payload.fields, { bufferDays: 20, includePlannedTrips: false });
  store.destroy();
});

test("S8: utf8ToB64 and b64ToUtf8 round-trip accented UTF-8 text", () => {
  const s = "Montréal – café";
  assert.equal(b64ToUtf8(utf8ToB64(s)), s);
});

test("S9: serialize preserves schema key order, sorts trips, and ends with newline", () => {
  const doc = makeDoc();
  doc.trips.reverse();
  const out = serialize(doc);
  assert.ok(out.endsWith("\n"));
  assert.ok(!out.endsWith("\n\n"));
  const parsed = JSON.parse(out);
  assert.deepEqual(Object.keys(parsed), [
    "schemaVersion",
    "updatedAt",
    "updatedBy",
    "settings",
    "people",
    "trips",
  ]);
  for (let i = 1; i < parsed.trips.length; i++) {
    assert.ok(parsed.trips[i - 1].departure <= parsed.trips[i].departure);
  }
});

test("restoreTrip cancels pending deleteTrip cleanly without extra op", async () => {
  const fixture = makeDoc();
  const storage = makeMemoryStorage({ "cct.v1.token": "ghp_test" });
  const fetchImpl = async () => jsonResp(200, { content: utf8ToB64(serialize(fixture)), sha: "sha_1" });
  const store = createStore({ fetchImpl, storage, saveDelayMs: 500 });
  await store.load();
  const deleted = store.deleteTrip("t_0000000b");
  assert.equal(store.getState().doc.trips.length, 10);
  assert.equal(store.getState().pending.length, 1);
  store.restoreTrip(deleted);
  assert.equal(store.getState().doc.trips.length, 11);
  assert.equal(store.getState().pending.length, 0);
  store.destroy();
});
