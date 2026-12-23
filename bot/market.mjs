// Daily bars for the universe, from a public chart endpoint.
//
// predicted.gg deliberately serves no market data (Decision 4 in its own docs), so the
// strategy reads closes from outside the venue. Only daily closes are needed: the score
// marks equity at the split boundaries, which for this race are whole sessions.
//
// The feed is asked twice with two different ranges because the endpoint sometimes emits a
// trailing null for the session still open. A bar with no close is a bar that did not
// happen yet, so it is dropped rather than forward-filled: a forward-filled bar has zero
// return and would make the book look quieter than it is.

import { PRICE_BASE } from './config.mjs';

const HEADERS = { 'user-agent': 'meridian-ledger/1.0 (+make.fun predicted-stocks-week-01)' };

function parseChart(doc) {
  const r = doc && doc.chart && doc.chart.result && doc.chart.result[0];
  if (!r) return null;
  const ts = r.timestamp || [];
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const out = [];
  for (let i = 0; i < ts.length; i += 1) {
    const c = q.close ? q.close[i] : null;
    if (c == null || !Number.isFinite(Number(c))) continue;
    out.push({ t: ts[i] * 1000, close: Number(c) });
  }
  return out.length ? out : null;
}

async function chartOnce(symbol, interval, range) {
  const url = `${PRICE_BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} bars ${symbol}`);
  return parseChart(await res.json());
}

// Ascending daily closes, newest last. Throws rather than silently returning a short series:
// a caller that sized on half a year of bars would not know it.
export async function fetchDaily(symbol, retries = 2) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const bars = await chartOnce(symbol, '1d', '2y');
      if (bars && bars.length > 300) return bars;
      lastErr = new Error(`short series ${symbol}: ${bars ? bars.length : 0} bars`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
  }
  throw lastErr;
}

// The whole universe in one pass, keeping per-symbol failures visible to the caller
// instead of quietly dropping a name out of the book.
export async function fetchUniverse(symbols) {
  const ok = new Map();
  const failed = [];
  const results = await Promise.allSettled(symbols.map((s) => fetchDaily(s)));
  symbols.forEach((s, i) => {
    const r = results[i];
    if (r.status === 'fulfilled') ok.set(s, r.value);
    else failed.push({ symbol: s, error: r.reason ? r.reason.message : 'unknown' });
  });
  return { bars: ok, failed };
}
