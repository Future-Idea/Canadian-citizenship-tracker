import { addDays, addYears, diffDays, formatDate, fromDay, toDay } from "./dates.js";

export const REQUIREMENT_DAYS = 1095;
export const MAX_PRE_PR_CREDIT = 365;
export const DEFAULT_HORIZON_DAYS = 3650;

function filterTrips(trips, personId, includePlanned) {
  return (trips || []).filter((t) => {
    if (!Array.isArray(t.travellers) || !t.travellers.includes(personId)) return false;
    if (t.status === "completed" || t.status === "ongoing") return true;
    if (t.status === "planned") return Boolean(includePlanned);
    return false;
  });
}

export function buildContext(
  person,
  trips,
  { today, includePlanned = false, horizonDays = DEFAULT_HORIZON_DAYS, minDate = null, maxDate = null } = {}
) {
  const relevant = filterTrips(trips, person.id, includePlanned);
  const hasOpenEnded = relevant.some((t) => t.status === "ongoing" && !t.expectedReturn);

  const prDay = toDay(person.prDate);
  const todayDay = toDay(today);

  let lo = Math.min(toDay(addYears(today, -5)) - 1, prDay);
  if (minDate) lo = Math.min(lo, toDay(minDate));
  for (const t of relevant) {
    lo = Math.min(lo, toDay(t.departure));
  }
  for (const p of person.temporaryResidentPeriods || []) {
    lo = Math.min(lo, toDay(p.from));
  }
  lo -= 1;

  let hi = todayDay + horizonDays + 1;
  if (maxDate) hi = Math.max(hi, toDay(maxDate));
  for (const t of relevant) {
    if (t.return) hi = Math.max(hi, toDay(t.return));
    if (t.expectedReturn) hi = Math.max(hi, toDay(t.expectedReturn));
  }

  const len = hi - lo + 1;
  const away = new Uint8Array(len);
  for (const t of relevant) {
    const depDay = toDay(t.departure);
    const firstAway = depDay + 1;
    let lastAway;
    if (t.status === "ongoing") {
      lastAway = t.expectedReturn ? toDay(t.expectedReturn) - 1 : hi;
    } else {
      lastAway = toDay(t.return) - 1;
    }
    if (lastAway < firstAway) continue;
    const startIdx = Math.max(firstAway, lo) - lo;
    const endIdx = Math.min(lastAway, hi) - lo;
    for (let i = startIdx; i <= endIdx; i++) {
      away[i] = 1;
    }
  }

  const inTr = new Uint8Array(len);
  for (const period of person.temporaryResidentPeriods || []) {
    const sIdx = Math.max(toDay(period.from), lo) - lo;
    const eIdx = Math.min(toDay(period.to), hi) - lo;
    for (let i = sIdx; i <= eIdx; i++) {
      inTr[i] = 1;
    }
  }

  const P = new Float64Array(len + 1);
  const T = new Float64Array(len + 1);
  const A = new Float64Array(len + 1);

  for (let i = 0; i < len; i++) {
    const d = lo + i;
    const isAway = away[i] === 1;
    const isPr = d >= prDay;
    const prDayCount = isPr && !isAway ? 1 : 0;
    const prAwayCount = isPr && isAway ? 1 : 0;
    const trDayCount = !isPr && !isAway && inTr[i] === 1 ? 1 : 0;
    P[i + 1] = P[i] + prDayCount;
    A[i + 1] = A[i] + prAwayCount;
    T[i + 1] = T[i] + trDayCount;
  }

  return { lo, hi, prDay, P, T, A, hasOpenEnded };
}

export function totalFor(ctx, S) {
  const a = toDay(addYears(S, -5));
  const b = toDay(S) - 1;
  if (a < ctx.lo || b > ctx.hi) {
    throw new RangeError(`Date ${S} window [${fromDay(a)}, ${fromDay(b)}] is outside context bounds`);
  }
  const aIdx = a - ctx.lo;
  const bIdx = b - ctx.lo + 1;
  const prDays = ctx.P[bIdx] - ctx.P[aIdx];
  const trDays = ctx.T[bIdx] - ctx.T[aIdx];
  const daysAway = ctx.A[bIdx] - ctx.A[aIdx];
  const preCredit = Math.min(MAX_PRE_PR_CREDIT, 0.5 * trDays);
  const total = prDays + preCredit;
  return {
    windowStart: fromDay(a),
    windowEnd: fromDay(b),
    windowLength: b - a + 1,
    prDays,
    preCredit,
    total,
    daysAway,
    eligible: total >= REQUIREMENT_DAYS,
    shortBy: Math.max(0, REQUIREMENT_DAYS - total),
  };
}

export function presenceOn(person, trips, S, { today = S, includePlanned = false } = {}) {
  const minDate = addYears(S, -5);
  const ctx = buildContext(person, trips, {
    today,
    includePlanned,
    horizonDays: 0,
    minDate,
    maxDate: S,
  });
  return totalFor(ctx, S);
}

function searchEarliest(ctx, today, target, horizonDays) {
  const startDay = toDay(today);
  for (let offset = 0; offset <= horizonDays; offset++) {
    const candidate = fromDay(startDay + offset);
    const res = totalFor(ctx, candidate);
    if (res.total >= target) {
      return { status: "ok", date: candidate, total: res.total };
    }
  }
  if (ctx.hasOpenEnded) {
    return { status: "blocked", reason: "ongoing-no-return" };
  }
  return { status: "not-found" };
}

export function earliestDate(
  person,
  trips,
  { today, includePlanned = false, target = REQUIREMENT_DAYS, horizonDays = DEFAULT_HORIZON_DAYS } = {}
) {
  const ctx = buildContext(person, trips, { today, includePlanned, horizonDays });
  return searchEarliest(ctx, today, target, horizonDays);
}

export function tripDaysAway(trip, today) {
  if (trip.status === "ongoing") {
    return Math.max(0, diffDays(trip.departure, today) - 1);
  }
  if (!trip.return) return 0;
  return Math.max(0, diffDays(trip.departure, trip.return) - 1);
}

export function travelHint(dep, ret) {
  const sameYear = dep.slice(0, 4) === ret.slice(0, 4);
  const depStr = formatDate(dep, { year: !sameYear });
  const retStr = formatDate(ret, { year: !sameYear });
  const away = Math.max(0, diffDays(dep, ret) - 1);
  if (away === 0) {
    return `Leave ${depStr}, return ${retStr} → 0 days away (travel days count as days in Canada)`;
  }
  const first = addDays(dep, 1);
  const last = addDays(ret, -1);
  const firstStr = formatDate(first, { year: !sameYear });
  const lastStr = formatDate(last, { year: !sameYear });
  const dayWord = away === 1 ? "day" : "days";
  const rangeStr = away === 1 ? firstStr : `${firstStr}–${lastStr}`;
  return `Leave ${depStr}, return ${retStr} → ${away} ${dayWord} away (${rangeStr})`;
}

function sameEarliest(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.status === b.status && a.date === b.date && a.total === b.total && a.reason === b.reason;
}

function samePresence(a, b) {
  return (
    a.windowStart === b.windowStart &&
    a.windowEnd === b.windowEnd &&
    a.prDays === b.prDays &&
    a.preCredit === b.preCredit &&
    a.total === b.total &&
    a.daysAway === b.daysAway &&
    a.eligible === b.eligible &&
    a.shortBy === b.shortBy
  );
}

export function summarize(doc, today) {
  const trips = doc.trips || [];
  const plannedCount = trips.filter((t) => t.status === "planned").length;
  const includePlannedEffective = Boolean(doc.settings.includePlannedTrips) && plannedCount > 0;
  let basis;
  if (plannedCount === 0) {
    basis = "no-planned";
  } else if (doc.settings.includePlannedTrips) {
    basis = "planned-included";
  } else {
    basis = "planned-excluded";
  }

  const bufferDays = doc.settings.bufferDays || 0;
  const people = doc.people.map((person) => {
    const todayResult = presenceOn(person, trips, today, { today, includePlanned: false });
    const projCtx = buildContext(person, trips, {
      today,
      includePlanned: includePlannedEffective,
      horizonDays: DEFAULT_HORIZON_DAYS,
    });
    const earliest = searchEarliest(projCtx, today, REQUIREMENT_DAYS, DEFAULT_HORIZON_DAYS);
    const recommended =
      bufferDays > 0
        ? searchEarliest(projCtx, today, REQUIREMENT_DAYS + bufferDays, DEFAULT_HORIZON_DAYS)
        : null;
    return {
      id: person.id,
      name: person.name,
      today: todayResult,
      earliest,
      recommended,
    };
  });

  const [p1, p2] = people;
  const identical =
    Boolean(p1 && p2) &&
    samePresence(p1.today, p2.today) &&
    sameEarliest(p1.earliest, p2.earliest) &&
    sameEarliest(p1.recommended, p2.recommended);

  const bothReady =
    p1?.earliest?.status === "ok" && p2?.earliest?.status === "ok"
      ? p1.earliest.date >= p2.earliest.date
        ? p1.earliest.date
        : p2.earliest.date
      : null;

  const bothReadyRecommended =
    bufferDays > 0 && p1?.recommended?.status === "ok" && p2?.recommended?.status === "ok"
      ? p1.recommended.date >= p2.recommended.date
        ? p1.recommended.date
        : p2.recommended.date
      : null;

  return {
    plannedCount,
    includePlannedEffective,
    basis,
    people,
    identical,
    bothReady,
    bothReadyRecommended,
  };
}
