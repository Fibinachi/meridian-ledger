// Rounding helpers. The venue's instrument record carries its own increments, and an order
// whose qty or price is off the increment is refused, so rounding is done against those
// numbers rather than against a guessed number of decimals.

function decimalsOf(step) {
  const s = String(step);
  if (s.includes('e-')) return Number(s.split('e-')[1]);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

export function roundDownTo(value, step) {
  if (!(value >= 0) || !(step > 0)) return null;
  const d = decimalsOf(step);
  const n = Math.floor(value / step + 1e-9) * step;
  return Number(n.toFixed(d));
}

export function roundQty(qty, step, minQty) {
  const stepStr = step || '0.000000001';
  let q = roundDownTo(qty, Number(stepStr));
  const min = Number(minQty || stepStr);
  if (q == null) return null;
  if (min > 0 && q < min) return null;
  // One share is the smallest honest unit for an equity; a fraction below it is not ordered.
  return String(q);
}

// The venue decodes qty and limit_price as decimal STRINGS (a JSON number is refused:
// "decimal: not a decimal string: want a JSON string, got 730.17"). So the formatter
// returns a fixed-point string on the instrument's own increment, never a Number.
export function roundPrice(price, step) {
  if (!(price > 0)) return null;
  const stepStr = step || '0.01';
  const stepNum = Number(stepStr);
  const d = decimalsOf(stepStr);
  const n = Math.round(price / stepNum) * stepNum;
  return n.toFixed(d);
}
