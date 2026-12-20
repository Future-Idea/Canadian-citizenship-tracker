export const SETTINGS = {
  bufferDays: 30,
  includePlannedTrips: true,
};

export const PEOPLE = [
  { id: "p1", name: "Applicant", prDate: "2021-04-13", temporaryResidentPeriods: [] },
  { id: "p2", name: "Spouse", prDate: "2021-04-13", temporaryResidentPeriods: [] },
];

export const TRIPS = [
  { id: "t_00000001", status: "completed", departure: "2021-05-23", return: "2021-10-14", expectedReturn: null, destination: "USA", notes: "USA / return date from timeline", travellers: ["p1", "p2"] },
  { id: "t_00000002", status: "completed", departure: "2021-10-30", return: "2022-01-15", expectedReturn: null, destination: "USA", notes: "USA / return date from timeline", travellers: ["p1", "p2"] },
  { id: "t_00000003", status: "completed", departure: "2022-02-22", return: "2022-10-31", expectedReturn: null, destination: "India", notes: "India / later return to Toronto", travellers: ["p1", "p2"] },
  { id: "t_00000004", status: "completed", departure: "2023-04-08", return: "2023-09-10", expectedReturn: null, destination: "India and USA", notes: "India and USA travel; return to Toronto", travellers: ["p1", "p2"] },
  { id: "t_00000005", status: "completed", departure: "2023-12-19", return: "2024-01-09", expectedReturn: null, destination: "USA", notes: "USA", travellers: ["p1", "p2"] },
  { id: "t_00000006", status: "completed", departure: "2024-03-06", return: "2024-05-03", expectedReturn: null, destination: "USA", notes: "USA", travellers: ["p1", "p2"] },
  { id: "t_00000007", status: "completed", departure: "2024-07-27", return: "2025-01-11", expectedReturn: null, destination: "USA", notes: "USA / additional travel reported", travellers: ["p1", "p2"] },
  { id: "t_00000008", status: "completed", departure: "2025-05-28", return: "2025-07-11", expectedReturn: null, destination: "India", notes: "India", travellers: ["p1", "p2"] },
  { id: "t_00000009", status: "completed", departure: "2025-09-13", return: "2025-09-24", expectedReturn: null, destination: "USA (Southampton, NY)", notes: "USA / Southampton", travellers: ["p1", "p2"] },
  { id: "t_0000000a", status: "completed", departure: "2025-10-18", return: "2026-02-08", expectedReturn: null, destination: "USA", notes: "USA", travellers: ["p1", "p2"] },
  { id: "t_0000000b", status: "completed", departure: "2026-07-04", return: "2026-08-05", expectedReturn: null, destination: "USA and India", notes: "USA / India; Toronto return", travellers: ["p1", "p2"] },
];

export function makeDoc(overrides = {}) {
  return {
    schemaVersion: 1,
    updatedAt: "2026-12-20T00:00:00.000Z",
    updatedBy: "migration",
    settings: { ...SETTINGS, ...(overrides.settings || {}) },
    people: (overrides.people || PEOPLE).map((p) => ({
      ...p,
      temporaryResidentPeriods: (p.temporaryResidentPeriods || []).map((x) => ({ ...x })),
    })),
    trips: (overrides.trips || TRIPS).map((t) => ({ ...t, travellers: [...t.travellers] })),
  };
}
