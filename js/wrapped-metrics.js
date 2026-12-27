const DAY_MS = 86_400_000;
// A month needs this many full solves before its median means anything.
const MONTH_MIN = 5;
const DEFAULT_EVENT = '333';
const DEFAULT_MODE = 'wca';

function dateFormatter(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit',
  });
}

function calendarDay(formatter, timestamp) {
  let key = formatter.format(timestamp);
  // Most browsers emit ISO-style en-CA dates. A parts fallback covers
  // alternative locale data and still uses the resolved calendar time zone.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
    const date = {};
    for (const { type, value } of formatter.formatToParts(timestamp)) {
      if (type !== 'literal') date[type] = value;
    }
    key = [date.year.padStart(4, '0'), date.month, date.day].join('-');
  }
  return { year: Number(key.slice(0, 4)), key };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function positive(n) { return Number.isFinite(n) && n > 0; }
function named(value, fallback) {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

/**
 * A read-only summary of the solves currently available on this device.
 * Dates use the viewer's calendar year; unfinished windows use the given now.
 * Medians are penalty-adjusted, activity uses raw recorded durations.
 * Nothing here asserts that historical imports have accurate dates or that
 * account sync is complete.
 */
export function computeWrapped({
  solves = [], sessions = [], year, now = Date.now(),
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(nowMs) || Math.abs(nowMs) > 8.64e15) {
    throw new RangeError('Invalid recap date');
  }
  const formatter = dateFormatter(timeZone);
  const today = calendarDay(formatter, nowMs);
  year ??= today.year;
  if (!Number.isInteger(year) || year < 1000 || year > 9999 || year > today.year) {
    throw new RangeError('Invalid recap year');
  }

  const sessionsById = new Map(sessions.filter(s => s?.id).map(s => [s.id, s]));
  // IndexedDB owns merge/tombstone policy. This small extra guard prevents a
  // duplicate with the same storage ID from showing up twice in a recap.
  const unique = new Map();
  solves.forEach(solve => {
    if (!solve || typeof solve !== 'object') return;
    const key = solve.id ?? Symbol();
    const prior = unique.get(key);
    if (!prior || (solve.penaltyUpdatedAt || 0) >= (prior.penaltyUpdatedAt || 0)) {
      unique.set(key, solve);
    }
  });

  const dayCounts = new Map();
  const stats = new Map();
  let attemptCount = 0, finishedCount = 0, dnfCount = 0;
  let activeMs = 0, inspectionMs = 0, unscoredCount = 0;
  // A two-day buffer safely covers local New Year in every time zone;
  // do not format or sort years of older history just to discard it.
  const minDate = Date.UTC(year, 0, 1) - 2 * DAY_MS;
  const maxDate = Math.min(nowMs, Date.UTC(year + 1, 0, 1) + 2 * DAY_MS);
  const ordered = [...unique.values()].filter(s =>
    Number.isFinite(s.createdAt) && s.createdAt >= minDate && s.createdAt <= maxDate)
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const solve of ordered) {
    const day = calendarDay(formatter, solve.createdAt);
    if (day.year !== year) continue;
    const session = sessionsById.get(solve.sessionId);
    const event = named(solve.event, named(session?.event, DEFAULT_EVENT));
    const mode = named(solve.mode, DEFAULT_MODE);
    const isFmc = event === '333fm';
    const isDnf = solve.penalty === 'DNF';
    // FMC imports store moves x 1000 in timeMs. The app does not reliably
    // distinguish those timestamps from actual FMC attempt durations.
    const rawMs = !isFmc && positive(solve.timeMs) ? solve.timeMs : 0;
    const moveResult = Number.isInteger(solve.fmcMoves) && solve.fmcMoves >= 0;
    const value = isDnf ? Infinity : isFmc ? (moveResult ? solve.fmcMoves : null)
      : rawMs ? rawMs + (solve.penalty === '+2' ? 2000 : 0) : null;

    attemptCount++;
    dnfCount += Number(isDnf);
    finishedCount += Number(Number.isFinite(value));
    unscoredCount += Number(value === null);
    activeMs += rawMs;
    if (!isFmc && positive(solve.inspectionMs)) inspectionMs += solve.inspectionMs;

    dayCounts.set(day.key, (dayCounts.get(day.key) || 0) + 1);

    if (!stats.has(event)) stats.set(event, { event, attemptCount: 0, months: Array.from({ length: 12 }, () => []) });
    const entry = stats.get(event);
    entry.attemptCount++;
    // Trainer drills and relays are useful activity, but their times would
    // bend a month's median away from what a full solve takes.
    const fullSolve = mode === DEFAULT_MODE && !solve.caseId &&
      !solve.relay && !session?.relay && event !== 'custom';
    if (fullSolve && !isFmc && Number.isFinite(value)) entry.months[Number(day.key.slice(5, 7)) - 1].push(value);
  }

  let busiestDay = null, longestStreak = 0, streak = 0, previous = -Infinity;
  const attemptsByMonth = Array(12).fill(0);
  for (const [key, count] of dayCounts) {
    // Consecutive calendar dates, not 24-hour differences (DST).
    const ordinal = Date.parse(key) / DAY_MS;
    attemptsByMonth[Number(key.slice(5, 7)) - 1] += count;
    if (!busiestDay || count > busiestDay.count) busiestDay = { day: key, count };
    streak = ordinal === previous + 1 ? streak + 1 : 1;
    longestStreak = Math.max(longestStreak, streak);
    previous = ordinal;
  }

  const ranked = [...stats.values()]
    .sort((a, b) => b.attemptCount - a.attemptCount || a.event.localeCompare(b.event, 'en'));
  // 3x3 if there is enough of it, otherwise the most practised event with
  // two or more months to compare.
  let progress = null;
  for (const { event, months } of [...ranked.filter(e => e.event === DEFAULT_EVENT), ...ranked]) {
    const points = months.flatMap((times, month) =>
      times.length >= MONTH_MIN ? [{ month, medianMs: median(times) }] : []);
    if (points.length < 2) continue;
    progress = { event, points };
    break;
  }
  return {
    year, timeZone: formatter.resolvedOptions().timeZone, isPartialYear: year === today.year,
    attemptCount, finishedCount, dnfCount, unscoredCount, activeMs, inspectionMs,
    activeDays: dayCounts.size, longestStreak, busiestDay, attemptsByMonth,
    days: Object.fromEntries(dayCounts),
    firstDay: dayCounts.keys().next().value ?? null,
    lastDay: [...dayCounts.keys()].at(-1) ?? null,
    events: ranked.map(({ event, attemptCount }) => ({ event, attemptCount })), progress,
  };
}
