import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateDoc, validateTripForm } from "../validate.js";
import { makeDoc } from "./fixtures.mjs";

test("V1: validateDoc passes fixture data and data.json with 0 errors and 0 warnings", () => {
  const res = validateDoc(makeDoc());
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.warnings, []);

  const fileDoc = JSON.parse(readFileSync(new URL("../data.json", import.meta.url), "utf8"));
  const fileRes = validateDoc(fileDoc);
  assert.deepEqual(fileRes.errors, []);
  assert.deepEqual(fileRes.warnings, []);
});

test("V2: validateDoc flags return before departure, unknown traveller, duplicate id, null return on completed", () => {
  const d1 = makeDoc({
    trips: [
      { id: "t_11111111", status: "completed", departure: "2026-05-10", return: "2026-05-05", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
    ],
  });
  assert.ok(validateDoc(d1).errors.some((e) => e.path === "trips[0].return"));

  const d2 = makeDoc({
    trips: [
      { id: "t_11111111", status: "completed", departure: "2026-05-10", return: "2026-05-15", expectedReturn: null, destination: "USA", notes: "", travellers: ["p9"] },
    ],
  });
  assert.ok(validateDoc(d2).errors.some((e) => e.path === "trips[0].travellers"));

  const d3 = makeDoc({
    trips: [
      { id: "t_11111111", status: "completed", departure: "2026-05-10", return: "2026-05-15", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
      { id: "t_11111111", status: "completed", departure: "2026-06-10", return: "2026-06-15", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
    ],
  });
  assert.ok(validateDoc(d3).errors.some((e) => e.path === "trips[1].id"));

  const d4 = makeDoc({
    trips: [
      { id: "t_11111111", status: "completed", departure: "2026-05-10", return: null, expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
    ],
  });
  assert.ok(validateDoc(d4).errors.some((e) => e.path === "trips[0].return"));
});

test("V3: validateDoc warns on overlapping trips, long trips, and before-PR trips", () => {
  const doc = makeDoc({
    trips: [
      { id: "t_11111111", status: "completed", departure: "2026-01-10", return: "2026-01-20", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1", "p2"] },
      { id: "t_22222222", status: "completed", departure: "2026-01-15", return: "2026-01-25", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
      { id: "t_33333333", status: "completed", departure: "2021-01-01", return: "2022-03-01", expectedReturn: null, destination: "India", notes: "", travellers: ["p1"] },
    ],
  });
  const res = validateDoc(doc);
  assert.deepEqual(res.errors, []);
  assert.ok(res.warnings.some((w) => w.tripId === "t_11111111" && w.code === "OVERLAP"));
  assert.ok(res.warnings.some((w) => w.tripId === "t_22222222" && w.code === "OVERLAP"));
  assert.ok(res.warnings.some((w) => w.tripId === "t_33333333" && w.code === "LONG_TRIP"));
  assert.ok(res.warnings.some((w) => w.tripId === "t_33333333" && w.code === "BEFORE_PR"));
});

test("V4: validateTripForm rejects future return when departure <= today and not stillAway", () => {
  const res = validateTripForm(
    { departure: "2026-12-10", return: "2027-01-10", stillAway: false, expectedReturn: "", destination: "India", notes: "", travellers: ["p1", "p2"] },
    "2026-12-20"
  );
  assert.equal(res.trip, null);
  assert.equal(res.errors.return, "Return date is in the future. If they're still away, tick 'Still away'.");
});

test("V5: validateTripForm derives planned status when departure > today", () => {
  const res = validateTripForm(
    { departure: "2027-03-01", return: "2027-04-01", stillAway: false, expectedReturn: "", destination: "India", notes: "", travellers: ["p1", "p2"] },
    "2026-12-20"
  );
  assert.deepEqual(res.errors, {});
  assert.equal(res.trip.status, "planned");
  assert.equal(res.trip.return, "2027-04-01");
  assert.equal(res.trip.expectedReturn, null);
});

test("validateTripForm derives ongoing status when stillAway is checked", () => {
  const res = validateTripForm(
    { departure: "2026-12-10", return: "", stillAway: true, expectedReturn: "2027-01-05", destination: "India", notes: "", travellers: ["p1"] },
    "2026-12-20"
  );
  assert.deepEqual(res.errors, {});
  assert.equal(res.trip.status, "ongoing");
  assert.equal(res.trip.return, null);
  assert.equal(res.trip.expectedReturn, "2027-01-05");
});
