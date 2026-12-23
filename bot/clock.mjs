// The US regular session, in UTC, as a pure function of the wall clock.
//
// The race spans five NYSE sessions, and the split boundary the scorer marks is the daily
// close, so the book is put in place shortly before 21:00Z, or 18:00Z on the early close of
// 24 December. Both edges matter: an order placed outside the session is refused with
// session_closed, so "open" has to mean strictly inside 14:30Z to the close.
//
// The exchange is shut on 25 December 2026, a Friday, so a weekday test alone would trade
// into a closed market and have every order refused.

const EARLY_CLOSE = { y: 2026, m: 11, d: 24, closeHour: 18.0 };
const HOLIDAYS = new Set(['2026-12-25', '2027-01-01']);

export function sessionClock(nowMs) {
  const d = new Date(nowMs);
  const utcDay = d.getUTCDay();
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const dayKey = d.toISOString().slice(0, 10);
  const early = d.getUTCFullYear() === EARLY_CLOSE.y
    && d.getUTCMonth() === EARLY_CLOSE.m
    && d.getUTCDate() === EARLY_CLOSE.d;
  const closeHour = early ? EARLY_CLOSE.closeHour : 21.0;
  const weekday = utcDay >= 1 && utcDay <= 5;
  const tradingDay = weekday && !HOLIDAYS.has(dayKey);
  const open = tradingDay && hour >= 14.5 && hour < closeHour;
  return {
    open,
    tradingDay,
    early,
    closeHour,
    minutesToClose: (closeHour - hour) * 60,
    dayKey,
  };
}
