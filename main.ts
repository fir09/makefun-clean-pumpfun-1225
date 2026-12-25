import { runBot, type Batch, type BotState, type Mark, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';
import { ingestBatchEvents, markToCostRatio, rollingFlowSol, type CurveBook } from './flow_engine.ts';

const PARAMS = {
  buyerFloor: 39,
  reserveLowSol: 52.0,
  reserveHighSol: 78.5,
  drawdownCap: 0.075,
  flowSpanSlots: 30,
  minFlowSol: 0.5,
  maxReinforce: 1,
  reinforceLow: 1.06,
  reinforceHigh: 1.19,
  reinforceSpacing: 4,
  reinforceMaxSol: 68.5,
  harvestGain: 0.52,
  cutLoss: 0.18,
  staleLimitSlots: 2250,
  restSlots: 28,
  maxRunsPerCoin: 2,
  microStake: 10_600_000n,
  coreMinStake: 15_000_000n,
};

const ledger = new Map<Pubkey, CurveBook>();
const completedMints = new Set<Pubkey>();
let firstSeenSlot = -1;

function processFills(state: BotState, batch: Batch): void {
  for (const f of batch.fills) {
    if (f.status === 'filled') completedMints.add(f.mint);
    const bk = ledger.get(f.mint);
    if (!bk) continue;
    if (f.side === 'sell') {
      bk.closing = false;
      if (!state.positions.has(f.mint)) {
        const wasMicro = bk.microMode;
        bk.inPosition = false; bk.microMode = false; bk.reinforcements = 0;
        if (!wasMicro) bk.restUntilSlot = batch.slot + PARAMS.restSlots;
      }
    } else if (f.status !== 'filled' && !state.positions.has(f.mint)) {
      let inflight = false;
      for (const p of state.pending.values()) if (p.order.mint === f.mint) inflight = true;
      if (!inflight) { bk.inPosition = false; bk.microMode = false; bk.reinforcements = 0; }
    }
  }
}

function stepBatch(state: BotState, batch: Batch): OrderInput[] {
  const slot = batch.slot;
  if (firstSeenSlot < 0) firstSeenSlot = slot;
  const txCost = state.txFeeLamports();
  const activeMints = ingestBatchEvents(ledger, batch);
  processFills(state, batch);

  const markIdx = new Map<Pubkey, Mark>();
  for (const m of batch.marks) markIdx.set(m.mint, m);
  const reply: OrderInput[] = [];
  let cashAvail = state.freeCashLamports();

  for (const [mint, hold] of state.positions) {
    const bk = ledger.get(mint);
    const curve = state.curves.get(mint);
    if (!bk || !curve || curve.complete || bk.closing) continue;
    let sellPend = false, buyPend = false;
    for (const p of state.pending.values()) if (p.order.mint === mint) { if (p.order.side === 'sell') sellPend = true; else buyPend = true; }
    if (sellPend) continue;
    if (bk.microMode) {
      if (reply.length < 16 && cashAvail >= txCost) { reply.push({ side: 'sell', mint, token_amount: hold.token_amount, max_slippage_bps: 10_000 }); bk.closing = true; cashAvail -= txCost; }
      continue;
    }
    const valRatio = markToCostRatio(hold, markIdx.get(mint), curve);
    const ageHeld = slot - bk.entrySlot;
    if ((valRatio >= 1 + PARAMS.harvestGain || valRatio <= 1 - PARAMS.cutLoss || (ageHeld >= PARAMS.staleLimitSlots && valRatio < 1.15)) && reply.length < 16 && cashAvail >= txCost) {
      reply.push({ side: 'sell', mint, token_amount: hold.token_amount, max_slippage_bps: 10_000 });
      bk.closing = true; cashAvail -= txCost; continue;
    }
    if (!buyPend && bk.reinforcements < PARAMS.maxReinforce && valRatio >= PARAMS.reinforceLow && valRatio <= PARAMS.reinforceHigh && slot - bk.lastOrderSlot >= PARAMS.reinforceSpacing && bk.realSol <= PARAMS.reinforceMaxSol) {
      const cap = (state.maxBuyLamports(mint) * 96n) / 100n;
      if (cap >= PARAMS.coreMinStake && reply.length < 16 && cashAvail >= cap + txCost) {
        reply.push({ side: 'buy', mint, quote_lamports: cap, max_slippage_bps: 800 });
        bk.reinforcements += 1; bk.lastOrderSlot = slot; cashAvail -= cap + txCost;
      }
    }
  }
  return selectNewCurves(state, activeMints, slot, txCost, cashAvail, reply);
}

function selectNewCurves(
  state: BotState,
  activeMints: Set<Pubkey>,
  slot: number,
  txCost: bigint,
  cashAvail: bigint,
  reply: OrderInput[],
): OrderInput[] {
  let freeSlots = state.hello.caps.max_open_positions - state.committedPositionCount();
  if (freeSlots <= 0 || reply.length >= 16) return reply;
  const elapsed = slot - firstSeenSlot;
  const paceMicro = completedMints.size < Math.min(22, Math.floor(elapsed / 1250));

  for (const mint of activeMints) {
    if (freeSlots <= 0 || reply.length >= 16) break;
    const bk = ledger.get(mint);
    const curve = state.curves.get(mint);
    if (!bk || !curve || curve.complete || bk.inPosition || state.positions.has(mint)) continue;
    const retreat = 1 - (bk.virtSol / bk.highVirtSol) ** 2;
    const flow30 = rollingFlowSol(bk, slot, PARAMS.flowSpanSlots);

    if (
      slot >= bk.restUntilSlot &&
      bk.coreRuns < PARAMS.maxRunsPerCoin &&
      bk.uniqueBuyers.size >= PARAMS.buyerFloor &&
      bk.realSol >= PARAMS.reserveLowSol &&
      bk.realSol <= PARAMS.reserveHighSol &&
      retreat <= PARAMS.drawdownCap &&
      flow30 >= PARAMS.minFlowSol
    ) {
      const cap = (state.maxBuyLamports(mint) * 96n) / 100n;
      if (cap >= PARAMS.coreMinStake && cashAvail >= cap + txCost) {
        reply.push({ side: 'buy', mint, quote_lamports: cap, max_slippage_bps: 800 });
        bk.inPosition = true; bk.microMode = false; bk.coreRuns += 1;
        bk.entrySlot = slot; bk.lastOrderSlot = slot; bk.reinforcements = 0;
        cashAvail -= cap + txCost; freeSlots -= 1; continue;
      }
    }

    if (paceMicro && !bk.microDone && bk.coreRuns === 0 && freeSlots >= 3 && bk.uniqueBuyers.size >= 32 && bk.realSol >= 20 && bk.realSol <= 36) {
      const cap = (state.maxBuyLamports(mint) * 96n) / 100n;
      if (cap >= PARAMS.microStake && cashAvail >= PARAMS.microStake + txCost * 2n) {
        reply.push({ side: 'buy', mint, quote_lamports: PARAMS.microStake, max_slippage_bps: 1000 });
        bk.inPosition = true; bk.microMode = true; bk.microDone = true; bk.entrySlot = slot;
        cashAvail -= PARAMS.microStake + txCost; freeSlots -= 1;
      }
    }
  }
  return reply;
}

await runBot({ onBatch: stepBatch });
