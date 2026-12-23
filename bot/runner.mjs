// The live runner. Runs on the entrant's own machine against api.predicted.gg for the length
// of the race, and on every NYSE session inside it.
//
// Order of what the race actually grades:
//   1. Stay valid. window_fills >= 10 and a tagged share >= 0.80. An invalid entry ranks
//      below every valid one however good its return, so the fill gate is cleared early
//      with small deliberate trades rather than left to chance.
//   2. Do not trade when nothing qualifies. A flat split scores exactly par, and par beats a
//      loss; a qualifying book is not something to invent when the statistics say no.
//   3. Hold the MPPM-optimal book described in NOTES.md, rebalanced near the close.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  UNIVERSE, POLL_MS, GROSS, LOOKBACK_DAYS, MIN_WINDOW_FILLS, TAGGED_TARGET,
  DAY_LOSS_STOP, REBALANCE_BAND, REBALANCE_LEAD_MS, REBALANCE_FALLBACK_MS,
} from './config.mjs';
import { fetchUniverse } from './market.mjs';
import { targetWeights, rebalancePlan } from './strategy.mjs';
import { roundPrice, roundQty } from './ticks.mjs';
import { getAccount, getPositions, getInstrument, placeOrder, getWindow } from './api.mjs';

const KEY = process.env.CT_API_KEY;
const HANDLE = process.env.PREDICTED_AGENT_HANDLE;
const COMMIT8 = process.env.RACE_COMMIT8;
const STATE_PATH = process.env.RACE_STATE || 'live-state.json';
const ONCE = process.env.ONCE === '1';
const DRY = process.env.DRY_RUN === '1';
const WINDOW_FROM = process.env.RACE_FROM || '2026-12-23T04:13:00Z';
const WINDOW_TO = process.env.RACE_TO || '2026-12-30T22:13:00Z';

if (!KEY || !HANDLE || !COMMIT8) {
  console.error('CT_API_KEY, PREDICTED_AGENT_HANDLE and RACE_COMMIT8 are required');
  process.exit(1);
}
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) {
  console.error(`RACE_COMMIT8 must be 8 lowercase hex characters, got ${COMMIT8}`);
  process.exit(1);
}

const log = (...args) => console.log(new Date().toISOString(), ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadState() {
  if (!existsSync(STATE_PATH)) return { seq: 0, dayKey: null, topups: 0, peakEquity: null, notes: [] };
  try {
    const s = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    return { seq: 0, dayKey: null, topups: 0, peakEquity: null, notes: [], ...s };
  } catch {
    return { seq: 0, dayKey: null, topups: 0, peakEquity: null, notes: [] };
  }
}
function saveState(state) {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}
// The tag carries a monotonically increasing counter kept in the state file so a restart
// never reuses an id inside the window.
function nextTag(state) {
  state.seq += 1;
  return `mf1.${COMMIT8}.${state.seq}`;
}

// The US regular session, in UTC. The race spans five of them, and the split boundary the
// scorer marks is the daily close, so the book is put in place shortly before 21:00Z
// (18:00Z on the early close of 24 December). Both edges are needed: an order placed outside
// the session is refused with session_closed, so "open" has to mean inside 14:30Z-close.
function sessionClock(nowMs) {
  const d = new Date(nowMs);
  const utcDay = d.getUTCDay();
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  const early = y === 2026 && m === 11 && day === 24;
  const holiday = y === 2026 && m === 11 && day === 25;
  const closeHour = early ? 18.0 : 21.0;
  const weekday = utcDay >= 1 && utcDay <= 5;
  const tradingDay = weekday && !holiday;
  const open = tradingDay && hour >= 14.5 && hour < closeHour;
  const minutesToClose = (closeHour - hour) * 60;
  return { open, tradingDay, closeHour, minutesToClose, dayKey: d.toISOString().slice(0, 10) };
}

async function equityAndPositions() {
  const acct = await getAccount(KEY);
  const equity = Number(
    acct.equity ?? (acct.domains ? acct.domains.find((x) => x.domain === 'equities_options')?.domain_equity : null),
  );
  const doc = await getPositions(KEY);
  const qty = new Map();
  const marks = new Map();
  for (const p of doc.items ?? []) {
    const q = Number(p.qty);
    if (Number.isFinite(q) && q !== 0) {
      qty.set(p.symbol, q);
      const m = Number(p.mark_price ?? p.mark ?? p.last_price);
      if (m > 0) marks.set(p.symbol, m);
    }
  }
  return { equity, qty, marks };
}

async function gates() {
  try {
    const doc = await getWindow(KEY, HANDLE, WINDOW_FROM, WINDOW_TO);
    const g = doc.gates ?? {};
    return {
      fills: g.window_fills ?? 0,
      accepted: g.orders_accepted ?? 0,
      tagged: g.tagged_orders ?? 0,
      ratio: g.orders_accepted ? (g.tagged_orders ?? 0) / g.orders_accepted : 1,
      outOfClass: g.out_of_class_fills ?? 0,
    };
  } catch (err) {
    log('window-failed', err.message);
    return null;
  }
}

async function instruments(symbols) {
  const out = new Map();
  for (const s of symbols) {
    try {
      const doc = await getInstrument(KEY, s);
      const inst = doc.instrument ?? doc;
      out.set(s, {
        price_increment: inst.price_increment ?? inst.tick_size ?? '0.01',
        qty_increment: inst.qty_increment ?? inst.quantity_increment ?? '0.000000001',
        min_qty: inst.min_qty ?? inst.minimum_quantity ?? '0.000000001',
      });
    } catch (err) {
      log('instrument-failed', s, err.message);
    }
  }
  return out;
}

async function order(state, symbol, side, notional, refPx, inst) {
  const px = Number(refPx);
  if (!(px > 0)) return false;
  const qty = roundQty(notional / px, inst.qty_increment, inst.min_qty);
  // Marketable limit a few bps through the touch: it crosses and fills, but a stale print
  // cannot fill it absurdly far from the price the size was computed on.
  const raw = side === 'buy' ? px * 1.0025 : px * 0.9975;
  const limit = roundPrice(raw, inst.price_increment);
  if (!qty || Number(qty) <= 0 || !limit) {
    log('skip', side, symbol, 'below increment', { notional, px });
    return false;
  }
  const id = nextTag(state);
  if (DRY) {
    log('dry', side, symbol, qty, '@', limit, id);
    return true;
  }
  try {
    await placeOrder(KEY, {
      client_order_id: id,
      symbol,
      asset_class: 'stock',
      side,
      type: 'limit',
      time_in_force: 'day',
      qty,
      limit_price: limit,
    });
    log('order', side, symbol, qty, '@', limit, 'id', id, '-> accepted');
    return true;
  } catch (err) {
    log('order-failed', side, symbol, err.message);
    return false;
  }
}

// Clear the fill gate honestly, with round trips small enough that their cost is noise:
// buy a few shares and sell them back, tagged, on names the venue will actually trade.
// Clear the fill gate honestly, with round trips small enough that their cost is noise:
// buy a few shares and sell them back, tagged, on names the venue will actually trade.
//
// The venue serves no market data, so the price comes from the same external daily feed the
// strategy uses. The daily close is not a live quote; on a name trading within a few percent
// of yesterday's close it is close enough to price a marketable limit, which is all this is.
async function clearFillGate(state, g, prices) {
  if (!g) return;
  const need = MIN_WINDOW_FILLS - g.fills;
  const taggedOk = g.ratio >= TAGGED_TARGET;
  if (need <= 0 && taggedOk) return;
  log('gate', { fills: g.fills, need, ratio: g.ratio.toFixed(3), topups: state.topups });
  // One share in and one share out is two fills for a round trip of ~20 bps on the notional,
  // which on a single share is a few cents. Nothing here is a strategy trade; it is the
  // price of validity.
  let made = 0;
  const names = ['SPY', 'QQQ', 'IWM', 'XLK', 'AAPL', 'MSFT', 'XLP', 'KO'];
  const inst = await instruments(names);
  for (const symbol of names) {
    if (state.topups >= 24) break;
    if (g.fills + made >= MIN_WINDOW_FILLS && taggedOk) break;
    const i = inst.get(symbol);
    const px = prices.get(symbol);
    if (!i || !(px > 0)) { log('gate-skip', symbol, i ? 'no price' : 'no instrument'); continue; }
    if (await order(state, symbol, 'buy', px, px, i)) made += 1;
    await sleep(3000);
    // The position is read back rather than assumed: the sell is for what is actually held.
    const now = await getPositions(KEY).catch(() => null);
    const p = now ? (now.items ?? []).find((x) => x.symbol === symbol) : null;
    const heldQty = p ? Number(p.qty) : 0;
    if (heldQty > 0) {
      const mp = Number(p.mark_price ?? p.mark ?? px);
      if (await order(state, symbol, 'sell', heldQty * (mp > 0 ? mp : px), mp > 0 ? mp : px, i)) made += 1;
    }
    state.topups += 2;
    saveState(state);
    await sleep(3000);
  }
  const after = await gates();
  log('gate-after', after);
}

async function cycle() {
  const state = loadState();
  const clock = sessionClock(Date.now());
  const { equity, qty, marks } = await equityAndPositions();
  const g = await gates();

  if (state.peakEquity == null || equity > state.peakEquity) state.peakEquity = equity;
  const drawdown = state.peakEquity ? 1 - equity / state.peakEquity : 0;
  log('tick', {
    equity: equity.toFixed(2),
    dd: (drawdown * 100).toFixed(2) + '%',
    session: clock.open ? 'open' : 'closed',
    toCloseMin: Math.round(clock.minutesToClose),
    gates: g,
    held: [...qty.keys()].join(',') || 'flat',
  });

  if (drawdown > 0.08) {
    log('HALT: drawdown past the limit; the book is liquidated next cycle and left flat', drawdown);
    state.halted = true;
  }

  // One price read serves both the gate trades and the strategy.
  let barsBySymbol = null;
  let lastPrice = new Map();
  if (clock.open) {
    try {
      const { bars, failed } = await fetchUniverse(UNIVERSE);
      if (failed.length) log('bars-failed', failed);
      barsBySymbol = bars;
      for (const [s, b] of bars) lastPrice.set(s, b[b.length - 1].close);
    } catch (err) {
      log('bars-error', err.message);
    }
    // The fill gate is cleared before any strategy trade, because validity outranks return.
    if (lastPrice.size) await clearFillGate(state, g, lastPrice);
  }

  // The strategy acts once per session, in the last part of it: the split boundary the
  // scorer marks is that session's close.
  const inRebalanceWindow = clock.open
    && clock.minutesToClose <= REBALANCE_FALLBACK_MS / 60000
    && clock.minutesToClose >= -5;
  const alreadyDone = state.dayKey === clock.dayKey;

  if (inRebalanceWindow && (!alreadyDone || clock.minutesToClose <= REBALANCE_LEAD_MS / 60000)) {
    state.rebalances = (state.rebalances ?? 0);
    if (!barsBySymbol) {
      try {
        const { bars, failed } = await fetchUniverse(UNIVERSE);
        if (failed.length) log('bars-failed', failed);
        barsBySymbol = bars;
      } catch (err) {
        log('bars-error', err.message, '- no trade this cycle');
        if (!ONCE) setTimeout(cycle, POLL_MS);
        return;
      }
    }
    if (barsBySymbol.size < 4) {
      log('too few symbols priced', barsBySymbol.size, '- no trade this cycle');
      if (!ONCE) setTimeout(cycle, POLL_MS);
      return;
    }
    const target = state.halted ? new Map() : targetWeights(barsBySymbol, GROSS, LOOKBACK_DAYS);
    log('target', [...target].map(([s, w]) => `${s}:${(w * 100).toFixed(2)}%`).join(' '));
    const plan = rebalancePlan(target, qty, marks, equity, GROSS);
    log('plan', plan.map((p) => `${p.side} ${p.symbol} $${p.notional.toFixed(0)}`).join(' | ') || 'nothing to do');
    if (plan.length) {
      const inst = await instruments(plan.map((p) => p.symbol));
      for (const p of plan) {
        const i = inst.get(p.symbol);
        if (!i) { log('no instrument', p.symbol); continue; }
        const px = marks.get(p.symbol) > 0 ? marks.get(p.symbol) : lastPrice.get(p.symbol);
        if (!(px > 0)) { log('no price', p.symbol); continue; }
        const ok = await order(state, p.symbol, p.side, p.notional, px, i);
        if (!ok) continue;
        saveState(state);
        await sleep(3000);
      }
      state.dayKey = clock.dayKey;
      state.rebalances += 1;
      saveState(state);
      const after = await gates();
      log('after-rebalance', after);
    }
  }

  saveState(state);
  if (!ONCE) setTimeout(cycle, POLL_MS);
}

cycle().catch((err) => {
  log('fatal', err && err.stack ? err.stack : err);
  process.exit(1);
});
