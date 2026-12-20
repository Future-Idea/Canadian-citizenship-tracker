import test from "node:test";
import assert from "node:assert/strict";
import { earliestDate, presenceOn, summarize, travelHint, tripDaysAway } from "../calc.js";
import { PEOPLE, TRIPS, makeDoc } from "./fixtures.mjs";

const p1 = PEOPLE[0];

test("C1: presenceOn fixture trips at 2027-10-01", () => {
  const r = presenceOn(p1, TRIPS, "2027-10-01");
  assert.equal(r.windowStart, "2022-10-01");
  assert.equal(r.windowEnd, "2027-09-30");
  assert.equal(r.windowLength, 1826);
  assert.equal(r.daysAway, 624);
  assert.equal(r.total, 1202);
  assert.equal(r.eligible, true);
  assert.equal(r.shortBy, 0);
});

test("C2: presenceOn fixture trips at 2026-12-20", () => {
  const r = presenceOn(p1, TRIPS, "2026-12-20");
  assert.equal(r.daysAway, 870);
  assert.equal(r.total, 956);
  assert.equal(r.shortBy, 139);
  assert.equal(r.eligible, false);
});

test("C3: earliestDate from 2026-12-20 is 2027-06-16", () => {
  const r = earliestDate(p1, TRIPS, { today: "2026-12-20", includePlanned: false });
  assert.equal(r.status, "ok");
  assert.equal(r.date, "2027-06-16");
  assert.equal(r.total, 1095);
});

test("C4: earliestDate with 20-day and 30-day buffers", () => {
  const r20 = earliestDate(p1, TRIPS, { today: "2026-12-20", includePlanned: false, target: 1115 });
  const r30 = earliestDate(p1, TRIPS, { today: "2026-12-20", includePlanned: false, target: 1125 });
  assert.equal(r20.date, "2027-07-06");
  assert.equal(r30.date, "2027-07-16");
});

test("C5: presenceOn clamps days before prDate (2024-04-13)", () => {
  const r = presenceOn(p1, TRIPS, "2024-04-13");
  assert.equal(r.windowLength, 1827);
  assert.equal(r.total, 416);
  assert.equal(r.eligible, false);
});

test("C6: presenceOn 2-leap-day window at 2029-01-01", () => {
  const r = presenceOn(p1, TRIPS, "2029-01-01");
  assert.equal(r.windowStart, "2024-01-01");
  assert.equal(r.windowEnd, "2028-12-31");
  assert.equal(r.windowLength, 1827);
});

test("C7: departure and return days count as in Canada (Jan 10 -> Jan 14 = 3 days away)", () => {
  const person = { id: "p1", name: "Applicant", prDate: "2020-01-01", temporaryResidentPeriods: [] };
  const trips = [
    { id: "t_11111111", status: "completed", departure: "2026-01-10", return: "2026-01-14", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
  ];
  const r = presenceOn(person, trips, "2026-06-01");
  assert.equal(r.daysAway, 3);
  assert.equal(r.total, r.windowLength - 3);
});

test("C8: same-day trip and next-day return have 0 days away", () => {
  const person = { id: "p1", name: "Applicant", prDate: "2020-01-01", temporaryResidentPeriods: [] };
  const trips = [
    { id: "t_11111111", status: "completed", departure: "2026-01-10", return: "2026-01-10", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
    { id: "t_22222222", status: "completed", departure: "2026-02-10", return: "2026-02-11", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
  ];
  const r = presenceOn(person, trips, "2026-06-01");
  assert.equal(r.daysAway, 0);
  assert.equal(tripDaysAway(trips[0], "2026-06-01"), 0);
  assert.equal(tripDaysAway(trips[1], "2026-06-01"), 0);
});

test("C9: trip starting before window and ending inside window", () => {
  const person = { id: "p1", name: "Applicant", prDate: "2020-01-01", temporaryResidentPeriods: [] };
  const trips = [
    { id: "t_11111111", status: "completed", departure: "2020-12-01", return: "2021-01-10", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
  ];
  const r = presenceOn(person, trips, "2026-01-05");
  assert.equal(r.windowStart, "2021-01-05");
  assert.equal(r.daysAway, 5);
});

test("C10: trip starting inside window and returning after S", () => {
  const person = { id: "p1", name: "Applicant", prDate: "2020-01-01", temporaryResidentPeriods: [] };
  const trips = [
    { id: "t_11111111", status: "completed", departure: "2026-05-20", return: "2026-07-01", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
  ];
  const r = presenceOn(person, trips, "2026-06-01");
  assert.equal(r.daysAway, 11);
});

test("C11: duplicate and overlapping trips are counted once", () => {
  const person = { id: "p1", name: "Applicant", prDate: "2020-01-01", temporaryResidentPeriods: [] };
  const one = [
    { id: "t_11111111", status: "completed", departure: "2026-01-10", return: "2026-01-20", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
  ];
  const dup = [
    ...one,
    { id: "t_22222222", status: "completed", departure: "2026-01-10", return: "2026-01-20", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
    { id: "t_33333333", status: "completed", departure: "2026-01-12", return: "2026-01-18", expectedReturn: null, destination: "USA", notes: "", travellers: ["p1"] },
  ];
  assert.equal(presenceOn(person, dup, "2026-06-01").total, presenceOn(person, one, "2026-06-01").total);
});

test("C12: pre-PR temporary resident credit caps at 365", () => {
  const person = {
    id: "p1",
    name: "Applicant",
    prDate: "2024-01-01",
    temporaryResidentPeriods: [{ from: "2021-06-01", to: "2023-12-31" }],
  };
  const r = presenceOn(person, [], "2026-06-01");
  assert.equal(r.preCredit, 365);
});

test("C13: pre-PR temporary resident credit awards 0.5 per day (100 days -> 50)", () => {
  const person = {
    id: "p1",
    name: "Applicant",
    prDate: "2026-01-01",
    temporaryResidentPeriods: [{ from: "2025-09-23", to: "2025-12-31" }],
  };
  const r = presenceOn(person, [], "2026-06-01");
  assert.equal(r.preCredit, 50);
});

test("C14: ongoing trip without expected return blocks earliestDate when not yet eligible", () => {
  const trips = [
    ...TRIPS,
    { id: "t_99999999", status: "ongoing", departure: "2026-12-10", return: null, expectedReturn: null, destination: "India", notes: "", travellers: ["p1", "p2"] },
  ];
  const r = earliestDate(p1, trips, { today: "2026-12-20", includePlanned: true });
  assert.deepEqual(r, { status: "blocked", reason: "ongoing-no-return" });
});

test("C15: summarize with no planned trips uses no-planned basis and matches C3", () => {
  const doc = makeDoc();
  const s = summarize(doc, "2026-12-20");
  assert.equal(s.basis, "no-planned");
  assert.equal(s.plannedCount, 0);
  assert.equal(s.includePlannedEffective, false);
  assert.equal(s.people[0].earliest.date, "2027-06-16");
});

test("C16: summarize with planned trip shifts date when toggle on and ignores when off", () => {
  const planned = {
    id: "t_cccccccc",
    status: "planned",
    departure: "2027-03-01",
    return: "2027-04-01",
    expectedReturn: null,
    destination: "India",
    notes: "",
    travellers: ["p1", "p2"],
  };
  const onDoc = makeDoc({ settings: { includePlannedTrips: true }, trips: [...TRIPS, planned] });
  const offDoc = makeDoc({ settings: { includePlannedTrips: false }, trips: [...TRIPS, planned] });

  const sOn = summarize(onDoc, "2026-12-20");
  const sOff = summarize(offDoc, "2026-12-20");
  assert.equal(sOn.basis, "planned-included");
  assert.equal(sOff.basis, "planned-excluded");
  assert.ok(sOn.people[0].earliest.date > "2027-06-16");
  assert.equal(sOff.people[0].earliest.date, "2027-06-16");
});

test("C17: summarize on fixture data is identical for both parents with bothReady 2027-06-16", () => {
  const s = summarize(makeDoc(), "2026-12-20");
  assert.equal(s.identical, true);
  assert.equal(s.bothReady, "2027-06-16");
  assert.equal(s.bothReadyRecommended, "2027-07-16");
});

test("C18: summarize with bufferDays = 0 returns recommended === null", () => {
  const s = summarize(makeDoc({ settings: { bufferDays: 0 } }), "2026-12-20");
  assert.equal(s.people[0].recommended, null);
  assert.equal(s.bothReadyRecommended, null);
});

test("travelHint produces clear plain-language copy", () => {
  assert.match(travelHint("2027-01-10", "2027-01-14"), /3 days away/);
  assert.match(travelHint("2027-01-10", "2027-01-11"), /0 days away/);
  assert.match(travelHint("2027-01-10", "2027-01-12"), /1 day away/);
});
