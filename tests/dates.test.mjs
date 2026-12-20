import test from "node:test";
import assert from "node:assert/strict";
import { addDays, addYears, diffDays, formatDate, formatNumber, fromDay, isISODate, toDay, todayLocal } from "../dates.js";

test("D1: addYears handles Feb 29 to non-leap year as Mar 1", () => {
  assert.equal(addYears("2028-02-29", -5), "2023-03-01");
  assert.equal(addYears("2024-02-29", 4), "2028-02-29");
});

test("D2: isISODate rejects impossible calendar dates and malformed strings", () => {
  assert.equal(isISODate("2026-02-30"), false);
  assert.equal(isISODate("2026-02-29"), false);
  assert.equal(isISODate("2024-02-29"), true);
  assert.equal(isISODate("2026-13-01"), false);
  assert.equal(isISODate("2026-1-1"), false);
  assert.equal(isISODate(null), false);
});

test("D3: diffDays counts exact UTC days across two leap days", () => {
  assert.equal(diffDays("2024-01-01", "2029-01-01"), 1827);
  assert.equal(fromDay(toDay("2026-12-20")), "2026-12-20");
  assert.equal(addDays("2024-02-28", 1), "2024-02-29");
});

test("formatDate and formatNumber use en-CA UTC formatting", () => {
  assert.equal(formatDate(null), "—");
  assert.match(formatDate("2027-06-16"), /Jun.*16.*2027/);
  assert.match(formatDate("2027-06-16", { weekday: true }), /Wed/);
  assert.equal(formatNumber(1202), "1,202");
  assert.equal(formatNumber(956.5), "956.5");
  assert.equal(todayLocal(new Date(2026, 11, 20, 23, 59)), "2026-12-20");
});
