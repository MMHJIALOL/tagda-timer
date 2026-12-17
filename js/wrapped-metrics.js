import { averageOfRange } from './stats.js';

const DAY_MS = 86_400_000;
const SAMPLE = 25;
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

function bestAverage(groups, n, unit) {
  let best = Infinity;
  for (const rows of groups) {
    if (rows.length < n) continue;
    const effective = rows;
    for (let i = 0; i + n <= effective.length; i++) {
      const value = averageOfRange(effective, i, i + n);
      if (value !== null && value < best) best = value;
    }
  }
  return Number.isFinite(best) ? { value: best, unit } : null;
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
 * Result values are penalty-adjusted, activity uses raw recorded durations.
 * "Best" metrics cover the selected year only. Nothing here asserts that
 * historical imports have accurate dates or that account sync is complete.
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
    const unit = isFmc ? 'moves' : 'ms';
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

    if (!stats.has(event)) {
      stats.set(event, {
        event, attemptCount: 0, finishedCount: 0, dnfCount: 0,
        activeMs: 0, bestSingle: null, unit, groups: new Map(), improvement: [],
      });
    }
    const entry = stats.get(event);
    entry.attemptCount++;
    entry.dnfCount += Number(isDnf);
    entry.finishedCount += Number(Number.isFinite(value));
    entry.activeMs += rawMs;
    // Trainer drills and configurable relays are useful activity, but their
    // times are not comparable with standard full-scramble event records.
    const comparable = mode === DEFAULT_MODE && !solve.caseId &&
      !solve.relay && !session?.relay && event !== 'custom';
    if (!comparable) continue;
    if (Number.isFinite(value) && (!entry.bestSingle || value < entry.bestSingle.value)) {
      entry.bestSingle = { value, createdAt: solve.createdAt, unit };
    }
    // Existing best averages are within one session.
    const groupKey = solve.sessionId ?? null;
    if (!entry.groups.has(groupKey)) entry.groups.set(groupKey, []);
    // An unscored record must break a rolling average rather than vanish
    // and make its neighboring solves look consecutive.
    if (value === null) {
      const group = entry.groups.get(groupKey);
      if (group.length) {
        const previousGroups = entry.previousGroups ??= [];
        previousGroups.push(group);
        entry.groups.set(groupKey, []);
      }
    } else {
      entry.groups.get(groupKey).push(value);
    }
    if (unit === 'ms' && Number.isFinite(value) && !solve.race) {
      entry.improvement.push(value);
    }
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
  const eligible = ranked.find(e => e.event === DEFAULT_EVENT && e.improvement.length >= SAMPLE * 2)
    || ranked.find(e => e.improvement.length >= SAMPLE * 2);
  let improvement = null;
  if (eligible) {
    const earlyMedianMs = median(eligible.improvement.slice(0, SAMPLE));
    const lateMedianMs = median(eligible.improvement.slice(-SAMPLE));
    const percentFaster = (earlyMedianMs - lateMedianMs) / earlyMedianMs * 100;
    improvement = {
      event: eligible.event, mode: DEFAULT_MODE, sampleSize: SAMPLE, earlyMedianMs, lateMedianMs,
      percentFaster, direction: percentFaster > 0 ? 'faster' : percentFaster < 0 ? 'slower' : 'same',
    };
  }
  const events = ranked.map(({ unit, groups, previousGroups, improvement: _, ...summary }) => {
    const windows = [...groups.values(), ...(previousGroups || [])];
    return {
      ...summary,
      bestAo5: bestAverage(windows, 5, unit),
      bestAo12: bestAverage(windows, 12, unit),
    };
  });
  return {
    year, timeZone: formatter.resolvedOptions().timeZone, isPartialYear: year === today.year,
    attemptCount, finishedCount, dnfCount, unscoredCount, activeMs, inspectionMs,
    activeDays: dayCounts.size, longestStreak, busiestDay, attemptsByMonth,
    firstDay: dayCounts.keys().next().value ?? null,
    lastDay: [...dayCounts.keys()].at(-1) ?? null,
    favoriteEvent: events[0]?.event ?? null, events, improvement,
  };
}
