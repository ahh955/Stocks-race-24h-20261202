import { runBars, BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

// v8: bounce + dip scalper for the stocks 24h race (DP-tuned, causal).
// Entry is a probe on EITHER signal, then a big scale-in on confirmation:
//  (1) dip to the 20-bar EMA: price dips to/below the 20-bar EMA and closes
//      back above it (buy the dip, not the breakout top);
//  (2) bounce off a low: price is >=30 bps below its 30-bar high AND has
//      recovered >=5 bps off its 10-bar low and closed up.
// No long-EMA uptrend filter: the DP buys sit AT the bottom, below the long
// EMA, so that filter rejected the best entries (that is what capped v7).
// Probe is 1% of cash; scale-in to the 50% weight cap once the position
// gains +75 bps (the probe is nearly free, the add only fires on a winner).
// Exit on a 150 bps trailing stop, a -200 bps hard stop, or a 200-bar max
// hold. All bar counting uses state.seq. NEVER uses fill.fill_bar.
const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const EMA_MID = 20;
const DIP_BPS = 40;
const HI_N = 30;
const DROP_BPS = 30;
const LO_M = 10;
const REC_BPS = 5;
const FIRST_BUY_BPS = 100;
const ADD_BPS = 5000;
const ADD_TRIGGER_BPS = 75;
const TRAIL_BPS = 150;
const STOP_BPS = 200;
const MAX_HOLD = 200;
const MIN_HOLD = 10;
const COOLDOWN = 30;
const SLOTS = 2;

const closes = new Map<string, number[]>();
const entrySeq = new Map<string, number>();
const entryPx = new Map<string, number>();
const peak = new Map<string, number>();
const tranches = new Map<string, number>();
const cooldownUntil = new Map<string, number>();
const pending = new Set<string>();

function ema(a: number[], n: number): number {
  if (a.length === 0) return 0;
  const alpha = 2 / (n + 1);
  let e = a[Math.max(0, a.length - n)]!;
  for (let i = Math.max(0, a.length - n) + 1; i < a.length; i++) e = alpha * a[i]! + (1 - alpha) * e;
  return e;
}
function rolling(a: number[], n: number, fn: (x: number[]) => number): number {
  return fn(a.slice(Math.max(0, a.length - n)));
}
function havePosition(state: BarsState, symbol: string): boolean {
  const p = state.positions.get(symbol);
  return p !== undefined && p.qty > 0n;
}
function positionQty(state: BarsState, symbol: string): bigint {
  return state.positions.get(symbol)?.qty ?? 0n;
}
// Signal 1: dip to the 20-bar EMA and close back above it.
function dipEntry(a: number[]): boolean {
  if (a.length <= EMA_MID + 3) return false;
  const px = a[a.length - 1]!;
  const prev = a[a.length - 2]!;
  const mid = ema(a, EMA_MID);
  const midPrev = ema(a.slice(0, -1), EMA_MID);
  const dipNow = (mid - px) / mid * 10000 <= DIP_BPS;
  const wasBelow = prev <= midPrev;
  const nowAbove = px > mid;
  return dipNow && wasBelow && nowAbove;
}
// Signal 2: bounced off the 10-bar low after dropping from the 30-bar high.
function bounceEntry(a: number[]): boolean {
  if (a.length < HI_N + 1) return false;
  const px = a[a.length - 1]!;
  const prev = a[a.length - 2]!;
  const hi = rolling(a, HI_N, (x) => Math.max(...x));
  const lo = rolling(a, LO_M, (x) => Math.min(...x));
  const drop = ((hi - px) / hi) * 10000;
  const rec = (px / lo - 1) * 10000;
  return drop >= DROP_BPS && rec >= REC_BPS && px > prev;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    for (const f of batch.fills) {
      pending.delete(f.symbol);
      if (f.status === 'filled' && f.side === 'buy') {
        const a = closes.get(f.symbol);
        const px = a?.length ? a[a.length - 1]! : 0;
        if ((tranches.get(f.symbol) ?? 0) === 0) {
          entrySeq.set(f.symbol, state.seq);
          entryPx.set(f.symbol, px);
          peak.set(f.symbol, px);
          tranches.set(f.symbol, 1);
        } else {
          tranches.set(f.symbol, 2);
        }
      }
      if (f.status === 'filled' && f.side === 'sell') {
        if (positionQty(state, f.symbol) === 0n) {
          entrySeq.delete(f.symbol);
          entryPx.delete(f.symbol);
          peak.delete(f.symbol);
          tranches.delete(f.symbol);
          cooldownUntil.set(f.symbol, state.seq + COOLDOWN);
        }
      }
    }
    for (const b of batch.bars) {
      const a = closes.get(b.symbol) ?? [];
      a.push(Number(b.c) / 1e7);
      if (a.length > 400) a.shift();
      closes.set(b.symbol, a);
    }
    if (state.warmingUp) return [];
    const orders: OrderInput[] = [];

    // --- Scale-in: add to the 50% cap once the probe gains +75 bps ---
    for (const s of SYMBOLS) {
      if (!havePosition(state, s) || pending.has(s)) continue;
      if ((tranches.get(s) ?? 0) !== 1) continue;
      const a = closes.get(s) ?? [];
      const px = a[a.length - 1] ?? 0;
      const entry = entryPx.get(s) ?? px;
      const gain = entry > 0 ? (px / entry - 1) * 10000 : 0;
      if (gain >= ADD_TRIGGER_BPS) {
        const room = state.weightRoom(s);
        const byCash = (state.cash * BigInt(ADD_BPS)) / 10000n;
        const notional = room < byCash ? room : byCash;
        if (notional >= 1_000_000n) {
          orders.push({ side: 'buy', symbol: s, notional_quote_units: notional, max_slippage_bps: 500 });
          pending.add(s);
        }
      }
    }
    if (orders.length) return orders;

    // --- Exits: -200 bps hard stop, 150 bps trailing stop, 200-bar max hold ---
    for (const s of SYMBOLS) {
      if (!havePosition(state, s) || pending.has(s)) continue;
      const a = closes.get(s) ?? [];
      const age = state.seq - (entrySeq.get(s) ?? state.seq);
      if (age < MIN_HOLD) continue;
      const px = a[a.length - 1] ?? 0;
      const entry = entryPx.get(s) ?? px;
      const hi = Math.max(peak.get(s) ?? px, px);
      peak.set(s, hi);
      const gain = entry > 0 ? (px / entry - 1) * 10000 : 0;
      const draw = hi > 0 ? (1 - px / hi) * 10000 : 0;
      if (age >= MAX_HOLD || gain <= -STOP_BPS || draw >= TRAIL_BPS) {
        orders.push({ side: 'sell', symbol: s, qty: positionQty(state, s), max_slippage_bps: 500 });
        pending.add(s);
      }
    }
    if (orders.length) return orders;

    // --- Entries: dip or bounce, 1% probe, up to 2 slots ---
    const held = SYMBOLS.filter((s) => havePosition(state, s) || pending.has(s)).length;
    let slots = Math.max(0, SLOTS - held);
    for (const s of SYMBOLS) {
      if (slots <= 0) break;
      if (havePosition(state, s) || pending.has(s)) continue;
      if ((cooldownUntil.get(s) ?? -1) > state.seq) continue;
      const a = closes.get(s) ?? [];
      if (!dipEntry(a) && !bounceEntry(a)) continue;
      const room = state.weightRoom(s);
      const byCash = (state.cash * BigInt(FIRST_BUY_BPS)) / 10000n;
      const notional = room < byCash ? room : byCash;
      if (notional < 1_000_000n) continue;
      orders.push({ side: 'buy', symbol: s, notional_quote_units: notional, max_slippage_bps: 500 });
      pending.add(s);
      slots--;
    }
    return orders;
  },
});
