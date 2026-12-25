import type { Batch, Curve, Holding, Mark, Pubkey } from './vendor/makefun-bot.ts';

const FEE_BPS_TOTAL = 125n;
const DENOM_BPS = 10_000n;
const LAMPORTS_FLOAT = 1e9;

export interface FlowSample {
  slot: number;
  signedSol: number;
}

export interface CurveBook {
  uniqueBuyers: Set<Pubkey>;
  flowTape: FlowSample[];
  realSol: number;
  virtSol: number;
  highVirtSol: number;
  coreRuns: number;
  microDone: boolean;
  inPosition: boolean;
  microMode: boolean;
  closing: boolean;
  entrySlot: number;
  reinforcements: number;
  lastOrderSlot: number;
  restUntilSlot: number;
}

export function freshBook(): CurveBook {
  return {
    uniqueBuyers: new Set<Pubkey>(),
    flowTape: [],
    realSol: 0,
    virtSol: 30,
    highVirtSol: 30,
    coreRuns: 0,
    microDone: false,
    inPosition: false,
    microMode: false,
    closing: false,
    entrySlot: -1,
    reinforcements: 0,
    lastOrderSlot: -999,
    restUntilSlot: -1,
  };
}

export function ingestBatchEvents(ledger: Map<Pubkey, CurveBook>, batch: Batch): Set<Pubkey> {
  const activeMints = new Set<Pubkey>();
  for (const ev of batch.events) {
    if (ev.event === 'CreateEvent') {
      ledger.set(ev.mint, freshBook());
    } else if (ev.event === 'TradeEvent') {
      let bk = ledger.get(ev.mint);
      if (!bk) { bk = freshBook(); ledger.set(ev.mint, bk); }
      const rSol = Number(ev.real_quote_reserves) / LAMPORTS_FLOAT;
      const vSol = Number(ev.virtual_quote_reserves) / LAMPORTS_FLOAT;
      const amt = Number(ev.sol_amount) / LAMPORTS_FLOAT;
      if (ev.is_buy) bk.uniqueBuyers.add(ev.user);
      bk.flowTape.push({ slot: batch.slot, signedSol: ev.is_buy ? amt : -amt });
      if (bk.flowTape.length > 36) bk.flowTape.shift();
      if (vSol > bk.highVirtSol) bk.highVirtSol = vSol;
      bk.realSol = rSol;
      bk.virtSol = vSol;
      activeMints.add(ev.mint);
    }
  }
  return activeMints;
}

export function rollingFlowSol(bk: CurveBook, nowSlot: number, spanSlots: number): number {
  let acc = 0;
  for (let i = bk.flowTape.length - 1; i >= 0; i--) {
    const item = bk.flowTape[i]!;
    if (nowSlot - item.slot > spanSlots) break;
    acc += item.signedSol;
  }
  return acc;
}

export function markToCostRatio(pos: Holding, mark: Mark | undefined, curve: Curve): number {
  const vq = mark !== undefined ? BigInt(mark.virtual_quote_reserves) : curve.virtual_quote_reserves;
  const vt = mark !== undefined ? BigInt(mark.virtual_token_reserves) : curve.virtual_token_reserves;
  const rq = mark !== undefined ? BigInt(mark.real_quote_reserves) : curve.real_quote_reserves;
  if (vt + pos.token_amount <= 0n || pos.cost_lamports <= 0n) return 1;
  let outQuote = (pos.token_amount * vq) / (vt + pos.token_amount);
  if (outQuote > rq) outQuote = rq;
  const afterFee = outQuote - (outQuote * FEE_BPS_TOTAL + DENOM_BPS - 1n) / DENOM_BPS;
  return Number(afterFee) / Number(pos.cost_lamports);
}
