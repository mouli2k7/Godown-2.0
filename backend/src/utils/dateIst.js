const IST_TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60 * 1000;

const IST_DATETIME_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIMEZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false
});

function getIstDateString(dateInput = new Date()) {
  const ms =
    dateInput instanceof Date
      ? dateInput.getTime()
      : typeof dateInput === "number"
        ? dateInput
        : Date.parse(dateInput);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid date value for IST conversion: ${dateInput}`);
  }
  const ist = new Date(ms + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatIstDateTime(dateInput) {
  if (!dateInput) return "—";
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return String(dateInput);
  return IST_DATETIME_FORMATTER.format(date) + " IST";
}

function formatDateOnly(val) {
  if (!val) return null;
  if (typeof val === "string") {
    return val.slice(0, 10);
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

module.exports = {
  IST_TIMEZONE,
  getIstDateString,
  formatIstDateTime,
  formatDateOnly
};
