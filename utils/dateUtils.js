/**
 * Date utilities for match/result parsing and IST-based comparisons.
 * Handles DD-MM-YYYY, YYYY-MM-DD, Date objects, and datetime strings.
 */

/**
 * Parse start_date (DD-MM-YYYY or YYYY-MM-DD) to Date at midnight local.
 * @param {string|Date} startDate
 * @returns {Date|null}
 */
function parseMatchStartDate(startDate) {
  if (startDate instanceof Date) return startDate;
  if (!startDate) return null;
  const s = String(startDate).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.substring(0, 10).split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(s)) {
    const [d, m, y] = s.split(/[-/]/).map(Number);
    return new Date(y, m - 1, d);
  }
  return null;
}

/**
 * Normalize date to YYYY-MM-DD for consistent comparison.
 * Handles Date objects and DD-MM-YYYY / YYYY-MM-DD strings (with optional time).
 * @param {string|Date|null} dateVal
 * @returns {string|null} YYYY-MM-DD or null
 */
function normalizeDateForCompare(dateVal) {
  if (dateVal == null) return null;
  if (dateVal instanceof Date) {
    const y = dateVal.getFullYear();
    const m = String(dateVal.getMonth() + 1).padStart(2, "0");
    const d = String(dateVal.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(dateVal).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
  if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(s)) {
    const [d, m, y] = s.split(/[-/]/);
    return `${y}-${m}-${d}`;
  }
  return null;
}

/**
 * Get today's date string in IST (Asia/Kolkata) as YYYY-MM-DD.
 * @returns {string}
 */
function getTodayIST() {
  const now = new Date();
  const ist = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const y = ist.getFullYear();
  const m = String(ist.getMonth() + 1).padStart(2, "0");
  const d = String(ist.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Check if today (IST) falls within [startStr, endStr] (inclusive).
 * startStr and endStr can be DD-MM-YYYY or YYYY-MM-DD.
 * @param {string} startStr
 * @param {string} endStr
 * @returns {boolean}
 */
function isTodayInRange(startStr, endStr) {
  const todayNorm = getTodayIST();
  const startNorm = normalizeDateForCompare(startStr);
  const endNorm = normalizeDateForCompare(endStr);
  if (!startNorm || !endNorm) return false;
  return todayNorm >= startNorm && todayNorm <= endNorm;
}

/**
 * Get today's date string in local timezone as YYYY-MM-DD.
 * @returns {string}
 */
function getTodayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * True if dateStr (DD-MM-YYYY or YYYY-MM-DD) is on or before today (local date).
 * @param {string|Date} dateStr
 * @returns {boolean}
 */
function isDateOnOrBeforeToday(dateStr) {
  const normalized = normalizeDateForCompare(dateStr);
  if (!normalized) return false;
  return normalized <= getTodayLocal();
}

/**
 * Format date to DD-MM-YYYY (for API/display, e.g. DateOfUpload).
 * @param {string|Date|null} dateVal
 * @returns {string|null}
 */
function formatToDDMMYYYY(dateVal) {
  if (dateVal == null) return null;
  const d = dateVal instanceof Date ? dateVal : parseMatchStartDate(dateVal) || new Date(String(dateVal));
  if (Number.isNaN(d.getTime())) return null;
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

/**
 * Alias for normalizeDateForCompare: convert to YYYY-MM-DD (MySQL-style).
 * Handles Date, DD-MM-YYYY, YYYY-MM-DD.
 * @param {string|Date|null} dateVal
 * @returns {string|null}
 */
function toMySQLDate(dateVal) {
  return normalizeDateForCompare(dateVal);
}

module.exports = {
  parseMatchStartDate,
  normalizeDateForCompare,
  getTodayIST,
  getTodayLocal,
  isTodayInRange,
  isDateOnOrBeforeToday,
  formatToDDMMYYYY,
  toMySQLDate,
};
