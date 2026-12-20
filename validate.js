import { diffDays, isISODate, toDay } from "./dates.js";

const TRIP_ID_RE = /^t_[0-9a-f]{8}$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const EXPECTED_PEOPLE = [
  { id: "p1", name: "Applicant" },
  { id: "p2", name: "Spouse" },
];
const VALID_STATUSES = new Set(["completed", "ongoing", "planned"]);

function tripAwayInterval(t) {
  const first = toDay(t.departure) + 1;
  let last;
  if (t.status === "ongoing") {
    last = t.expectedReturn ? toDay(t.expectedReturn) - 1 : Infinity;
  } else {
    last = toDay(t.return) - 1;
  }
  return last >= first ? [first, last] : null;
}

export function validateDoc(doc) {
  const errors = [];
  const warnings = [];

  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    errors.push({ path: "", message: "Document must be a JSON object." });
    return { errors, warnings };
  }

  if (!Number.isInteger(doc.schemaVersion)) {
    errors.push({ path: "schemaVersion", message: "schemaVersion must be an integer." });
  } else if (doc.schemaVersion > 1) {
    errors.push({
      path: "schemaVersion",
      message: `Unsupported newer schemaVersion ${doc.schemaVersion}. Reload the app to update.`,
    });
  } else if (doc.schemaVersion !== 1) {
    errors.push({ path: "schemaVersion", message: "schemaVersion must be 1." });
  }

  if (typeof doc.updatedAt !== "string" || !ISO_UTC_RE.test(doc.updatedAt) || Number.isNaN(Date.parse(doc.updatedAt))) {
    errors.push({ path: "updatedAt", message: "updatedAt must be an ISO 8601 UTC timestamp." });
  }

  if (typeof doc.updatedBy !== "string" || doc.updatedBy.length < 1 || doc.updatedBy.length > 40) {
    errors.push({ path: "updatedBy", message: "updatedBy must be a string of 1–40 characters." });
  }

  if (!doc.settings || typeof doc.settings !== "object" || Array.isArray(doc.settings)) {
    errors.push({ path: "settings", message: "settings must be an object." });
  } else {
    if (!Number.isInteger(doc.settings.bufferDays) || doc.settings.bufferDays < 0 || doc.settings.bufferDays > 120) {
      errors.push({ path: "settings.bufferDays", message: "bufferDays must be an integer from 0 to 120." });
    }
    if (typeof doc.settings.includePlannedTrips !== "boolean") {
      errors.push({ path: "settings.includePlannedTrips", message: "includePlannedTrips must be a boolean." });
    }
  }

  const personMap = new Map();
  if (!Array.isArray(doc.people) || doc.people.length !== 2) {
    errors.push({ path: "people", message: "people must be an array with exactly 2 entries (p1 and p2)." });
  } else {
    doc.people.forEach((p, idx) => {
      const base = `people[${idx}]`;
      const exp = EXPECTED_PEOPLE[idx];
      if (!p || typeof p !== "object" || Array.isArray(p)) {
        errors.push({ path: base, message: "Person entry must be an object." });
        return;
      }
      if (p.id !== exp.id) {
        errors.push({ path: `${base}.id`, message: `Expected id "${exp.id}".` });
      }
      if (p.name !== exp.name) {
        errors.push({ path: `${base}.name`, message: `Expected name "${exp.name}".` });
      }
      const prValid = isISODate(p.prDate);
      if (!prValid) {
        errors.push({ path: `${base}.prDate`, message: "prDate must be a valid YYYY-MM-DD date." });
      }
      if (!Array.isArray(p.temporaryResidentPeriods)) {
        errors.push({ path: `${base}.temporaryResidentPeriods`, message: "temporaryResidentPeriods must be an array." });
      } else {
        p.temporaryResidentPeriods.forEach((period, pi) => {
          const pBase = `${base}.temporaryResidentPeriods[${pi}]`;
          if (!period || typeof period !== "object") {
            errors.push({ path: pBase, message: "Period must be an object with from and to." });
            return;
          }
          const fOk = isISODate(period.from);
          const tOk = isISODate(period.to);
          if (!fOk) errors.push({ path: `${pBase}.from`, message: "from must be a valid YYYY-MM-DD date." });
          if (!tOk) errors.push({ path: `${pBase}.to`, message: "to must be a valid YYYY-MM-DD date." });
          if (fOk && tOk && period.from > period.to) {
            errors.push({ path: `${pBase}.to`, message: "to must be on or after from." });
          }
          if (tOk && prValid && !(period.to < p.prDate)) {
            errors.push({ path: `${pBase}.to`, message: "Temporary resident period must end before prDate." });
          }
        });
      }
      if (p.id === exp.id) {
        personMap.set(p.id, p);
      }
    });
  }

  const validTrips = [];
  if (!Array.isArray(doc.trips)) {
    errors.push({ path: "trips", message: "trips must be an array." });
  } else {
    const seenIds = new Set();
    doc.trips.forEach((t, idx) => {
      const base = `trips[${idx}]`;
      if (!t || typeof t !== "object" || Array.isArray(t)) {
        errors.push({ path: base, message: "Trip must be an object." });
        return;
      }
      let tripOk = true;
      if (typeof t.id !== "string" || !TRIP_ID_RE.test(t.id)) {
        errors.push({ path: `${base}.id`, message: 'Trip id must match "^t_[0-9a-f]{8}$".' });
        tripOk = false;
      } else if (seenIds.has(t.id)) {
        errors.push({ path: `${base}.id`, message: `Duplicate trip id "${t.id}".` });
        tripOk = false;
      } else {
        seenIds.add(t.id);
      }

      if (!VALID_STATUSES.has(t.status)) {
        errors.push({ path: `${base}.status`, message: 'status must be "completed", "ongoing", or "planned".' });
        tripOk = false;
      }

      const depOk = isISODate(t.departure);
      if (!depOk) {
        errors.push({ path: `${base}.departure`, message: "departure must be a valid YYYY-MM-DD date." });
        tripOk = false;
      }

      if (t.status === "ongoing") {
        if (t.return !== null) {
          errors.push({ path: `${base}.return`, message: "return must be null for ongoing trips." });
          tripOk = false;
        }
        if (t.expectedReturn !== null) {
          if (!isISODate(t.expectedReturn)) {
            errors.push({ path: `${base}.expectedReturn`, message: "expectedReturn must be null or a valid YYYY-MM-DD date." });
            tripOk = false;
          } else if (depOk && t.expectedReturn < t.departure) {
            errors.push({ path: `${base}.expectedReturn`, message: "expectedReturn must be on or after departure." });
            tripOk = false;
          }
        }
      } else if (t.status === "completed" || t.status === "planned") {
        if (!isISODate(t.return)) {
          errors.push({ path: `${base}.return`, message: "return must be a valid YYYY-MM-DD date." });
          tripOk = false;
        } else if (depOk && t.return < t.departure) {
          errors.push({ path: `${base}.return`, message: "return must be on or after departure." });
          tripOk = false;
        }
        if (t.expectedReturn !== null) {
          errors.push({ path: `${base}.expectedReturn`, message: "expectedReturn must be null unless status is ongoing." });
          tripOk = false;
        }
      }

      if (typeof t.destination !== "string" || t.destination.length > 100) {
        errors.push({ path: `${base}.destination`, message: "destination must be a string of 0–100 characters." });
        tripOk = false;
      }
      if (typeof t.notes !== "string" || t.notes.length > 300) {
        errors.push({ path: `${base}.notes`, message: "notes must be a string of 0–300 characters." });
        tripOk = false;
      }

      if (!Array.isArray(t.travellers) || t.travellers.length < 1) {
        errors.push({ path: `${base}.travellers`, message: "travellers must contain at least one person id." });
        tripOk = false;
      } else {
        const seenTrav = new Set();
        for (const pid of t.travellers) {
          if (!personMap.has(pid)) {
            errors.push({ path: `${base}.travellers`, message: `Unknown traveller id "${pid}".` });
            tripOk = false;
          } else if (seenTrav.has(pid)) {
            errors.push({ path: `${base}.travellers`, message: `Duplicate traveller id "${pid}".` });
            tripOk = false;
          } else {
            seenTrav.add(pid);
          }
        }
      }

      if (tripOk) validTrips.push(t);
    });
  }

  // Warnings on valid trips (deduplicated per tripId + code + message)
  const warnSet = new Set();
  const addWarning = (tripId, code, message) => {
    const key = `${tripId}|${code}|${message}`;
    if (warnSet.has(key)) return;
    warnSet.add(key);
    warnings.push({ tripId, code, message });
  };

  for (let i = 0; i < validTrips.length; i++) {
    const t = validTrips[i];
    const iv = tripAwayInterval(t);

    // LONG_TRIP
    const endIso = t.status === "ongoing" ? t.expectedReturn : t.return;
    if (endIso && diffDays(t.departure, endIso) - 1 > 365) {
      addWarning(t.id, "LONG_TRIP", "Longer than a year: please check the dates");
    }

    // BEFORE_PR
    for (const pid of t.travellers) {
      const p = personMap.get(pid);
      if (p && isISODate(p.prDate) && t.departure < p.prDate) {
        addWarning(t.id, "BEFORE_PR", "Starts before the PR date");
      }
    }

    // OVERLAP
    if (iv) {
      for (let j = 0; j < validTrips.length; j++) {
        if (i === j) continue;
        const other = validTrips[j];
        const sharesPerson = t.travellers.some((pid) => other.travellers.includes(pid));
        if (!sharesPerson) continue;
        const oiv = tripAwayInterval(other);
        if (!oiv) continue;
        if (iv[0] <= oiv[1] && oiv[0] <= iv[1]) {
          const otherRet = other.return || other.expectedReturn || "still away";
          addWarning(t.id, "OVERLAP", `Overlaps another trip (${other.departure} → ${otherRet})`);
        }
      }
    }
  }

  return { errors, warnings };
}

export function validateTripForm(input, today) {
  const errors = {};
  const departure = typeof input.departure === "string" ? input.departure.trim() : "";
  const ret = typeof input.return === "string" ? input.return.trim() : "";
  const stillAway = Boolean(input.stillAway);
  const expectedReturn = typeof input.expectedReturn === "string" ? input.expectedReturn.trim() : "";
  const destination = typeof input.destination === "string" ? input.destination.trim() : "";
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  const travellers = Array.isArray(input.travellers)
    ? [...new Set(input.travellers.filter((id) => id === "p1" || id === "p2"))]
    : [];

  const depOk = isISODate(departure);
  if (!depOk) {
    errors.departure = "Enter the departure date.";
  }

  if (travellers.length === 0) {
    errors.travellers = "Choose who travelled.";
  }

  if (destination.length > 100) {
    errors.destination = "Destination must be 100 characters or fewer.";
  }
  if (notes.length > 300) {
    errors.notes = "Notes must be 300 characters or fewer.";
  }

  let status = "completed";
  let returnVal = null;
  let expectedVal = null;

  if (depOk) {
    if (stillAway) {
      status = "ongoing";
      returnVal = null;
      if (departure > today) {
        errors.departure = "Departure can't be in the future for a trip that's happening now.";
      }
      if (expectedReturn) {
        if (!isISODate(expectedReturn)) {
          errors.expectedReturn = "Enter a valid expected return date.";
        } else if (expectedReturn < departure) {
          errors.expectedReturn = "Expected return must be on or after departure.";
        } else {
          expectedVal = expectedReturn;
        }
      }
    } else if (departure > today) {
      status = "planned";
      expectedVal = null;
      if (!ret || !isISODate(ret)) {
        errors.return = "Enter the return date.";
      } else if (ret < departure) {
        errors.return = "Return must be on or after departure.";
      } else {
        returnVal = ret;
      }
    } else {
      status = "completed";
      expectedVal = null;
      if (!ret || !isISODate(ret)) {
        errors.return = "Enter the return date, or tick 'Still away'.";
      } else if (ret > today) {
        errors.return = "Return date is in the future. If they're still away, tick 'Still away'.";
      } else if (ret < departure) {
        errors.return = "Return must be on or after departure.";
      } else {
        returnVal = ret;
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { errors, trip: null };
  }

  return {
    errors,
    trip: {
      status,
      departure,
      return: returnVal,
      expectedReturn: expectedVal,
      destination,
      notes,
      travellers,
    },
  };
}
