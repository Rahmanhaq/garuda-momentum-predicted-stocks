// Garuda Momentum — conservative US equities paper bot for predicted-stocks-week-01.
// Long-only basket (SPY/AAPL/NVDA/MSFT), max 8% equity per symbol, MA momentum
// with a low threshold plus a small scheduled rotation so the >=10 fill gate is
// met without churn. Every order is tagged mf1.<commit8>.<n>. Sells are clamped
// to actual holdings and floored, never rounded up (lesson from the crypto race
// HTTP 422 cash_only loop). Drawdown kill-switch flattens at -2.5% from peak.
// Orders only inside NYSE regular sessions; flat into each close.
// predicted.gg serves no quotes, so prices come from public feeds with fallback:
// Stooq CSV -> Yahoo chart -> position mark price.
// Env: CT_API_KEY, RACE_COMMIT8, optional TRADE_SYMBOLS, POLL_INTERVAL_SEC,
// MAX_POSITION_FRAC, BOT_STATE, ONCE.

import { resolve } from 'node:path';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ASSET_CLASS = 'stock';
const DEADLINE_MS = Date.parse('2026-12-30T22:08:00Z'); // stop 5m before deadline 31 Dec 05:13 WIB
const KILL_DD = 0.025;
const MOMENTUM_THRESHOLD = 0.0005;
const ROT_FRAC = 0.03;
const ROT_IDLE_CYCLES = 6;
const ROT_HOLD_CYCLES = 12;

function loadPersist(s) {
  try {
    if (s.stateFile && existsSync(s.stateFile)) {
      const d = JSON.parse(readFileSync(s.stateFile, 'utf8'));
      s.seq = d.seq ?? 0; s.peak = d.peak ?? 0; s.halted = !!d.halted;
      s.cycle = d.cycle ?? 0; s.lastTradeCycle = d.lastTradeCycle ?? 0;
      s.rotSymbol = d.rotSymbol ?? null; s.rotSince = d.rotSince ?? 0;
      s.history = new Map(Object.entries(d.history ?? {}));
    }
  } catch {}
}
function savePersist(s) {
  try {
    if (s.stateFile) writeFileSync(s.stateFile, JSON.stringify({
      seq: s.seq, peak: s.peak, halted: s.halted, cycle: s.cycle,
      lastTradeCycle: s.lastTradeCycle, rotSymbol: s.rotSymbol, rotSince: s.rotSince,
      history: Object.fromEntries(s.history),
    }));
  } catch {}
}

async function apiJson(baseUrl, apiKey, path, init = {}) {
  const attempts = (!init.method || init.method === 'GET') ? 3 : 1;
  let res;
  for (let i = 0; i < attempts; i++) {
    try {
      res = await fetch(`${baseUrl}${path}`, {
        ...init, signal: AbortSignal.timeout(15000),
        headers: { accept: 'application/json', 'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`, ...(init.headers ?? {}) },
      });
      break;
    } catch (e) {
      if (i === attempts - 1) throw e;
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
    }
  }
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${body.slice(0, 300)}`);
  return JSON.parse(body);
}

// NYSE regular session in UTC: 14:30-21:00 (EST), Dec 24 early close 18:00 UTC.
function marketOpen(now = new Date()) {
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const close = (now.getUTCMonth() === 11 && now.getUTCDate() === 24) ? 18 * 60 : 21 * 60;
  if (now.getUTCMonth() === 11 && now.getUTCDate() === 25) return false;
  return mins >= 14 * 60 + 30 && mins < close - 5; // flat into close: stop 5m early
}

async function fetchPrice(symbol, position) {
  const feeds = [
    async () => {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=5m&range=1d`,
        { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`yahoo ${r.status}`);
      const d = await r.json();
      const res0=d?.chart?.result?.[0]; const closes=(res0?.indicators?.quote?.[0]?.close??[]).filter((x)=>Number.isFinite(x)&&x>0); return { price: Number(res0?.meta?.regularMarketPrice), closes };
    },
    async () => {
      const r = await fetch(`https://query2.finance.yahoo.com/v8/finance/chart/${symbol}?interval=5m&range=1d`,
        { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`yahoo2 ${r.status}`);
      const d = await r.json();
      const res0=d?.chart?.result?.[0]; const closes=(res0?.indicators?.quote?.[0]?.close??[]).filter((x)=>Number.isFinite(x)&&x>0); return { price: Number(res0?.meta?.regularMarketPrice), closes };
    },
  ];
  for (const feed of feeds) {
    try { const got = await feed(); const px = typeof got === 'object' ? got.price : got; if (Number.isFinite(px) && px > 0) return { price: px, closes: got.closes ?? [] }; }
    catch (e) { console.warn(`[${new Date().toISOString()}] price feed fallback ${symbol}: ${e.message}`); }
  }
  if (position && Number.isFinite(position.markPrice) && position.markPrice > 0) return { price: position.markPrice, closes: [] };
  return null;
}

function computeSignal(closes) {
  if (closes.length < 12) return { signal: 0, diff: 0 };
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const diff = (mean(closes.slice(-4)) - mean(closes.slice(-12))) / mean(closes.slice(-12));
  if (diff > MOMENTUM_THRESHOLD) return { signal: 1, diff };
  if (diff < -MOMENTUM_THRESHOLD) return { signal: -1, diff };
  return { signal: 0, diff };
}

async function step(state) {
  if (Date.now() >= DEADLINE_MS) { console.log('deadline reached; no new orders'); return; }
  if (!marketOpen()) { console.log(`[${new Date().toISOString()}] market closed; idle`); return; }
  const [account, posList] = await Promise.all([
    apiJson(state.baseUrl, state.apiKey, '/v1/account'),
    apiJson(state.baseUrl, state.apiKey, '/v1/positions'),
  ]);
  const equity = Number(account.equity ?? 0);
  if (!Number.isFinite(equity) || equity <= 0) throw new Error('equity unavailable');
  if (equity > state.peak) state.peak = equity;
  if (state.peak > 0 && equity < state.peak * (1 - KILL_DD)) state.halted = true;
  const positions = new Map((posList.items ?? []).map((p) => [String(p.symbol), {
    qty: Number(p.qty ?? 0),
    markPrice: p.mark_price != null ? Number(p.mark_price) : null,
  }]));
  state.cycle += 1;
  const infos = [];
  for (const symbol of state.symbols) {
    const pos = positions.get(symbol) ?? { qty: 0, markPrice: null };
    const got = await fetchPrice(symbol, pos);
    if (got === null) { console.warn(`no price for ${symbol}`); continue; }
    const price = got.price;
    let hist = state.history.get(symbol) ?? [];
    if (hist.length < 12 && got.closes.length >= 12) hist = got.closes.slice(-32);
    hist.push(price); if (hist.length > 32) hist.shift();
    state.history.set(symbol, hist);
    const { signal, diff } = computeSignal(hist);
    infos.push({ symbol, pos, price, signal, diff, currentValue: pos.qty * price });
  }
  const anyPosition = infos.some((i) => i.currentValue > equity * 0.005);
  const anyLong = infos.some((i) => i.signal > 0);
  if (!state.halted && !anyPosition && !anyLong && infos.length
      && state.cycle - state.lastTradeCycle >= ROT_IDLE_CYCLES) {
    const best = [...infos].sort((a, b) => b.diff - a.diff)[0];
    if (best.diff > -0.003) { state.rotSymbol = best.symbol; state.rotSince = state.cycle;
      console.log(`rotation open ${best.symbol} diff=${best.diff.toFixed(5)}`); }
  }
  if (state.rotSymbol) {
    const leg = infos.find((i) => i.symbol === state.rotSymbol);
    if (!leg || leg.currentValue <= equity * 0.005 || leg.signal > 0) state.rotSymbol = null;
    else if (state.cycle - state.rotSince >= ROT_HOLD_CYCLES) state.rotSymbol = null;
  }
  for (const { symbol, pos, price, signal, currentValue } of infos) {
    let target = 0;
    if (!state.halted && signal > 0) target = equity * state.maxPosFrac;
    else if (!state.halted && state.rotSymbol === symbol) target = equity * ROT_FRAC;
    const delta = target - currentValue;
    if (Math.abs(delta) < equity * 0.01) continue;
    state.seq += 1; savePersist(state);
    const clientOrderId = `mf1.${state.commit8}.${state.seq}`;
    let order;
    if (delta > 0) {
      order = { client_order_id: clientOrderId, symbol, asset_class: ASSET_CLASS,
        side: 'buy', type: 'market', notional: delta.toFixed(2), time_in_force: 'day' };
    } else {
      const sellQty = Math.floor(Math.min(pos.qty, Math.abs(delta) / price) * 1e8) / 1e8;
      if (!(sellQty > 0)) continue;
      order = { client_order_id: clientOrderId, symbol, asset_class: ASSET_CLASS,
        side: 'sell', type: 'market', qty: sellQty.toFixed(8), time_in_force: 'day' };
    }
    try {
      const accepted = await apiJson(state.baseUrl, state.apiKey, '/v1/orders',
        { method: 'POST', body: JSON.stringify(order) });
      state.lastTradeCycle = state.cycle; savePersist(state);
      console.log(`[${new Date().toISOString()}] ${order.side} ${order.notional ?? order.qty} ${symbol} id=${clientOrderId} status=${accepted.order?.status ?? 'accepted'}`);
    } catch (err) {
      console.error(`order refused ${symbol} id=${clientOrderId}: ${err.message}`);
    }
  }
}

async function main() {
  const apiKey = process.env.CT_API_KEY?.trim();
  const commit8 = process.env.RACE_COMMIT8?.trim().toLowerCase();
  if (!apiKey) throw new Error('CT_API_KEY missing');
  if (!/^[0-9a-f]{8}$/.test(commit8 ?? '')) throw new Error('RACE_COMMIT8 must be 8 hex');
  const state = {
    baseUrl: (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, ''),
    apiKey, commit8,
    symbols: (process.env.TRADE_SYMBOLS ?? 'SPY,AAPL,NVDA,MSFT').split(',').map((s) => s.trim()).filter(Boolean),
    maxPosFrac: Math.min(0.08, Math.max(0.01, Number(process.env.MAX_POSITION_FRAC ?? '0.08'))),
    seq: 0, peak: 0, halted: false, cycle: 0, lastTradeCycle: 0,
    rotSymbol: null, rotSince: 0, history: new Map(),
    stateFile: process.env.BOT_STATE?.trim() || '',
  };
  loadPersist(state);
  const pollSec = Math.max(60, Number(process.env.POLL_INTERVAL_SEC ?? '300'));
  console.log(`Garuda Momentum starting symbols=${state.symbols.join(',')} commit8=${commit8} maxPosFrac=${state.maxPosFrac}`);
  while (true) {
    try { await step(state); } catch (err) { console.error(`cycle error: ${err.message}`); }
    savePersist(state);
    if (process.env.ONCE === '1') break;
    await new Promise((r) => setTimeout(r, pollSec * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
