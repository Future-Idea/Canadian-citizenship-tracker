# Implementation Notes (v2.1)

Design choices made where details were left open in the spec:

1. **Leap-day 5-year lookback (`dates.js`)**: `addYears("YYYY-02-29", -5)` maps to `Mar 1` in non-leap years, making the eligibility window 1 day shorter (conservative for eligibility).
2. **PR date save confirmation (`app.js`)**: PR date inputs use an explicit **Save PR date** button (`#sPrSave`) so `confirm()` is only prompted once when the user finishes picking a date, rather than mid-edit.
3. **What-if baseline (`app.js`)**: What-if delta (`+N / -N / no change`) compares `earliestDate` with the hypothetical trip against `earliestDate` without it (both using `includePlanned: true`) so the delta isolates the impact of the tested trip.
4. **Warning deduplication (`validate.js`)**: When both `p1` and `p2` share a trip that triggers a warning (`OVERLAP`, `LONG_TRIP`, `BEFORE_PR`), duplicate `(tripId, code, message)` entries are deduplicated so each trip row shows each warning once.
5. **No hardcoded personal dates in code**: All 11 preloaded trips and PR dates live solely in `data.json` (and `tests/fixtures.mjs` for unit tests). `index.html` and `app.js` contain no personal travel data.
