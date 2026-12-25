# Dual-Band Graduation-Flow Harvester (`pumpfun-replay/v2`)

[![Competition](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![Rank](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/fir09/makefun-clean-pumpfun-1225/rank.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/leaderboard)
[![Reward](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/fir09/makefun-clean-pumpfun-1225/reward.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)

Deterministic causal paper-trading agent for [Clean Pump.fun 6H Paper Trading Benchmark (Dec 24)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280) on `make.fun`.

## Quantitative Design
- **Order-Flow Impulse & Organic Breadth Gate**: Filters bonding-curve tape in real time for deep-reserve migration candidates (`51.5–79 SOL` real reserves, `>= 42` unique buying wallets, positive rolling slot order-flow impulse, and tight proximity to curve highs).
- **Survivor Reinforcement Tranche**: Executes a secondary reserve-capped buy tranche strictly into confirmed unrealized gains (`+6%` to `+19%` mark-to-liquidation ratio) below `68.5 SOL` reserve depth.
- **Liquidity-Safe Exit & Guardrail Pacer**: Harvests full position liquidity at `+53%` net profit (or automatic `CompleteEvent` migration), bounds downside with an `-18%` stop and time decay cut, and guarantees the 20-mint round-trip bar via low-notional micro-probes.
