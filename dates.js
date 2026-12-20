const DAY_MS = 86400000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isISODate(s) {
  if (typeof s !== "string") return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

export function toDay(iso) {
  if (!isISODate(iso)) {
    throw new RangeError(`Invalid ISO date: ${iso}`);
  }
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function fromDay(n) {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  return fromDay(toDay(iso) + n);
}

export function diffDays(a, b) {
  return toDay(b) - toDay(a);
}

export function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function addYears(iso, n) {
  if (!isISODate(iso)) {
    throw new RangeError(`Invalid ISO date: ${iso}`);
  }
  const y = Number(iso.slice(0, 4)) + n;
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const ys = String(y).padStart(4, "0");
  if (m === 2 && d === 29 && !isLeapYear(y)) {
    return `${ys}-03-01`;
  }
  return `${ys}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function todayLocal(date = new Date()) {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function formatDate(iso, { weekday = false, year = true } = {}) {
  if (!iso) return "—";
  const opts = {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  };
  if (year) opts.year = "numeric";
  if (weekday) opts.weekday = "short";
  return new Date(toDay(iso) * DAY_MS).toLocaleDateString("en-CA", opts);
}

const NUM_FMT = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 1 });

export function formatNumber(x) {
  return NUM_FMT.format(x);
}
