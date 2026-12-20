import { readFileSync } from "node:fs";
import { validateDoc } from "../validate.js";

const filePath = process.argv[2] || "data.json";
let raw;
try {
  raw = readFileSync(filePath, "utf8");
} catch (err) {
  console.error(`ERROR file: Could not read ${filePath}: ${err.message}`);
  process.exit(1);
}

let doc;
try {
  doc = JSON.parse(raw);
} catch (err) {
  console.error(`ERROR json: Invalid JSON in ${filePath}: ${err.message}`);
  process.exit(1);
}

const { errors, warnings } = validateDoc(doc);
for (const w of warnings) {
  console.warn(`WARN ${w.tripId}: ${w.message}`);
}
for (const e of errors) {
  console.error(`ERROR ${e.path || "(root)"}: ${e.message}`);
}

if (errors.length > 0) {
  process.exit(1);
}
console.log(`OK ${filePath}: ${doc.trips.length} trips, ${warnings.length} warning(s)`);
