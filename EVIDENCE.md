# Evidence — biq-x402-solana-agent-kit

This file records what was verified **on-chain**, what was captured from the paid API, what is bundled in this repository, and what was run **offline** for the position-sizing verdict change. It separates facts backed by files in this repository from independent read-only checks and from things this repository does **not** claim.

## 1. Real paid calls on Base mainnet

### 1.1 `GET /brief` through the Solana Agent Kit plugin — $0.01

| Item | Value |
|---|---|
| Transaction | `0x6aefd6ffbeea9e35d8f7cbc6434e73f3fc2c14227a8ee998c3e3b9e90d58efde` |
| Basescan | <https://basescan.org/tx/0x6aefd6ffbeea9e35d8f7cbc6434e73f3fc2c14227a8ee998c3e3b9e90d58efde> |
| When / path | 2026-12-17, `GET /brief` through the plugin's `executeAction(BIQ_MARKET_BRIEF)` path (`scripts/paid-call.ts brief`) |
| Network | Base mainnet, chain id 8453 (`eip155:8453`) |
| Receipt | status **1**, block **71514382** |
| Asset / method | USDC on Base `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`; EIP-3009 `transferWithAuthorization` |
| tx.from (relayer) | `0x68a96f41ff1e9f2e7b591a931a4ad224e7c07863` (facilitator; `tx.value` = 0) |
| USDC `Transfer` log | exactly one: payer `0x7d3142475b7f1e59908f44990267ba06abeb7b8d` (main wallet `0x7D3142475b7f1E59908f44990267bA06aBEB7B8D`) → payee `0x617da9383fba67e86137bc4924b8b7e400fb7c9e` (Blockchain IQ `payTo`), value **10000 atomic = 0.010000 USDC**, log index 3 |
| Cost to payer | **$0.01 USDC** (gas paid by the facilitator's relayer; no other charge) |

What the paid HTTP 200 returned (stored verbatim in [`evidence/paid-call-output.json`](evidence/paid-call-output.json)): `status: "success"`, `resource: "brief"`, `priceUsd: "$0.01"`, `listPriceAtomic: "10000"`, a Blockchain IQ body (`source: "Blockchain IQ"`, `flagCount: 1`, `eventCount: 3`, `data.asOf: "2026-12-17T07:40:51.008Z"`, four coin rows, three dated events, one flag), and the receipt `{ transaction: 0x6aef…58efde, network: "eip155:8453", success: true, payer: 0x7D31…7B8D, httpStatus: 200 }`.

Independent re-check (read-only, no key, no payment): on **2026-12-18T16:25:03Z** `eth_getTransactionReceipt` and `eth_getTransactionByHash` were called against two public Base RPC endpoints (`https://mainnet.base.org` and `https://base-rpc.publicnode.com`). Both returned identical results matching the table above: status `0x1`, block `71514382`, `tx.to` = Base USDC, `tx.value` = 0, one USDC Transfer log for `10000` atomic USDC from the project wallet to Blockchain IQ. Compact output saved as [`evidence/base-rpc-receipts-2026-12-19.json`](evidence/base-rpc-receipts-2026-12-19.json).

### 1.2 `GET /oracle/price/cbBTC` — Signed Oracle — $0.03

| Item | Value |
|---|---|
| Transaction | `0x9700195f10f1a635f08284131c3e293a721243f312fed519ba224c707793d51c` |
| Basescan | <https://basescan.org/tx/0x9700195f10f1a635f08284131c3e293a721243f312fed519ba224c707793d51c> |
| When / path | 2026-12-18, `GET /oracle/price/cbBTC` (Signed Oracle, paid directly) |
| Network | Base mainnet, chain id 8453 (`eip155:8453`) |
| Receipt | status **1**, block **71824658** |
| Asset | USDC on Base `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| tx.from (relayer) | `0x2a89407a98a0732b7fd578c4e156b7166540eb5a` (`tx.value` = 0) |
| USDC `Transfer` log | one: payer `0x7d3142475b7f1e59908f44990267ba06abeb7b8d` → payee `0x617da9383fba67e86137bc4924b8b7e400fb7c9e`, value **30000 atomic = 0.030000 USDC**, log index 11 |
| Captured response | [`fixtures/oracle/price-cbbtc.json`](fixtures/oracle/price-cbbtc.json) (real signed report), [`fixtures/oracle/keys.json`](fixtures/oracle/keys.json), [`fixtures/oracle/log-2026-12-18.json`](fixtures/oracle/log-2026-12-18.json) |
| Offline verification | [`evidence/signed-oracle-verification-output.txt`](evidence/signed-oracle-verification-output.txt): ECDSA signer, ML-DSA-65 and SLH-DSA-SHA2-128f signatures, freshness, value/decimals == priceUsd, and daily log root → **VERIFIED** |

The same read-only RPC re-check on 2026-12-18T16:25:03Z confirmed this second transaction on both endpoints: status `0x1`, block `71824658`, `tx.to` = Base USDC, `tx.value` = 0, exactly one 30000-atomic USDC transfer from the project wallet to Blockchain IQ. See [`evidence/base-rpc-receipts-2026-12-19.json`](evidence/base-rpc-receipts-2026-12-19.json). The repository also re-ran the offline oracle verifier on 2026-12-19 (`node scripts/verify-oracle.ts`, exit 0) and got `VERDICT VERIFIED` and `daily log 2026-12-18 count=1 rootMatches=true pq=true -> VERIFIED`.

### What is not claimed

No paid transaction for `/event-risk` or `/stablecoins` is claimed in this repository. The only real settled payments documented here are the two transactions above. The position-sizing verdict demo (`pnpm verdict`) is an **offline fixture run**; it spends nothing and its numbers are synthetic sample values, not live quotes or a live signal. No new paid calls were made for this change and no USDC was moved.

## 2. Existing repository evidence (cited as-is)

| File | What it is | Result / key fields |
|---|---|---|
| [`evidence/paid-call-output.json`](evidence/paid-call-output.json) | Full public HTTP 200 body + receipt record of the real $0.01 `/brief` call | `status: "success"`, `resource: "brief"`, `priceUsd: "$0.01"`, `listPriceAtomic: "10000"`, `receipt.transaction: 0x6aef…58efde`, `receipt.network: "eip155:8453"`, `receipt.success: true`, `receipt.payer: 0x7D3142475b7f1E59908f44990267bA06aBEB7B8D`, `receipt.httpStatus: 200` |
| [`evidence/paid-receipt-summary.json`](evidence/paid-receipt-summary.json) | Independent Base RPC verification summary for the $0.01 call | `chainId: 8453`, `status: 1`, `blockNumber: 71514382`, `txTo`: Base USDC, `txValue: "0"`, `usdcTransferLogs`: one log (`from` main wallet, `to` BIQ `payTo`, `valueAtomic: "10000"`, `valueUsdc: "0.010000"`, `logIndex: 3`), 8 checks all `true`, `allPassed: true` |
| [`evidence/probe-402-output.txt`](evidence/probe-402-output.txt) | Live unpaid `GET` probe of the three resources on 2026-12-17 | 3/3 returned HTTP 402, x402 v2, exact Base rail with amounts `10000` ($0.01) / `20000` ($0.02) / `50000` ($0.05), Base USDC asset and BIQ `payTo`; no payment made |
| [`evidence/offline-demo-output.txt`](evidence/offline-demo-output.txt) | Output of the offline SAK plugin demo against the localhost mock seller | 3 actions succeeded through the real SAK runtime with mock authorization values `10000`/`50000`/`20000`; no-key agent made 0 requests; synthetic settlement hash; no real USDC |
| [`evidence/signed-oracle-verification-output.txt`](evidence/signed-oracle-verification-output.txt) | Output of `node scripts/verify-oracle.ts` over the real captured oracle report + daily log | `priceUsd 45173.29105`, digest `0xd0047a2be6ab024fd291c01e02799f14c66db7baeffdf035c32f08014f6569ea`, ECDSA signer matches, ML-DSA-65 and SLH-DSA-SHA2-128f verified, freshness fresh, `VERDICT VERIFIED`, daily log `2026-12-18 count=1 rootMatches=true pq=true -> VERIFIED` |
| [`fixtures/oracle/`](fixtures/oracle/) | Real captured Signed Oracle report, published keys and 2026-12-18 log (public signed values, no secrets) | Used by `pnpm oracle:verify` and `tests/oracle.test.ts` |
| [`fixtures/samples.ts`](fixtures/samples.ts) | Synthetic sample bodies shaped like the Blockchain IQ catalog responses | **Not live quotes.** Used by the mock seller, offline demo, verdict demo and tests |

## 3. Position-sizing verdict — what was verified offline

`src/verdict.ts` combines the paid `/brief` ($0.01) + `/event-risk` ($0.05) + `/stablecoins` ($0.02) bodies — $0.08 for a live full run — into one deterministic Solana position-sizing verdict. Every number used is stored as a citation `{ kind, source, field, value, say }`; `verifyVerdictGrounding` resolves each `field` in the exact paid payload, compares it with `value`, requires quoted event titles/flags to match verbatim, and checks every number in each sentence against the cited value or a numeric leaf of the paid payloads. `verifyPositionVerdict` also recomputes the verdict from the payloads and requires the action, target size, score, confidence, components, weights, evidence, risks and data gaps to match. `computePositionVerdict` runs this verification before returning: on failure it throws `BIQ_VERDICT_UNGROUNDED` (with `.problems`) and returns/prints no verdict. A missing brief row or no numeric 24h/7d/30d change throws `BIQ_VERDICT_NO_ASSET_DATA`; a malformed paid payload throws `BIQ_OUTPUT_INVALID`.

Fixture run (`pnpm verdict`, output saved verbatim in [`evidence/position-verdict-output.txt`](evidence/position-verdict-output.txt)):

```text
OFFLINE POSITION-SIZING VERDICT - fixtures/samples.ts (synthetic sample values, NOT live quotes).
No network, no key, no wallet, no USDC moved. A live run would buy /brief $0.01 + /event-risk $0.05 + /stablecoins $0.02 = $0.08 on Base.

asset            SOL (coinId solana)
verdict          TRIM  target 25% of max SOL allocation  (score -26.06, confidence 1.00)
components       momentum -80.68  eventRisk +34.00  liquidity +23.14
weights          momentum 0.50  eventRisk 0.25  liquidity 0.25
asOf             brief 2026-12-17T08:00:00.000Z | event-risk 2026-12-17 (days 7) | stablecoins 2026-12-16

evidence (16 citations, each resolved in the paid payload):
  - brief.data.coins[1].change24h = -3.32
      SOL moved -3.32% over 24h
  ...
  - stablecoins.data[0].supplyChange.d7 = -1642516.689717
      USDC on base supply change over 7d: -1642516.689717
  - stablecoins.data[0].totalSupply = 4404196677.184259
      USDC on base total supply: 4404196677.184259
  - stablecoins.data[0].paused = false
      USDC on base contract paused: false

risks (6 penalty items):
  - [-8] brief.data.events[0].title: US retail sales
  - [-20] brief.data.events[1].title: Bank of Japan rate decision
  - [-20] event-risk.data.events[0].title: Consumer Price Index (CPI)
  - [-8] event-risk.data.events[1].title: 2-year Treasury auction
  - [-10] brief.data.flags[0]: 1 high-importance event in the next 48h: Bank of Japan rate decision (2026-12-18)
  - [-25] stablecoins.data[0].blacklist.adds30d: USDC on base added 11 blacklist addresses in 30d

data gaps        none

grounding        OK - 22 citations resolved in the paid payloads; conclusion reproduced by recomputation
disclaimer       Deterministic sizing aid derived only from the cited paid payloads; not investment advice, not an order and not a forecast. targetSizePct is a fraction of a maximum allocation you have already decided is acceptable for this asset.
```

(`...` above marks lines omitted from this excerpt; the full 2.8 KB / 55-line output is in [`evidence/position-verdict-output.txt`](evidence/position-verdict-output.txt).)

Tests: [`tests/verdict.test.ts`](tests/verdict.test.ts) adds **23 offline tests**, including tampered payloads/citations/quotes/sentence numbers/conclusion fields, missing sources, malformed inputs, missing asset data, partial momentum fields, event de-duplication, importance-1 events, each stablecoin rail penalty and the blacklist cap, non-USDC rows, all band boundaries, calm-bullish (`ADD`/100%) and stressed (`EXIT`/0%) end-to-end cases, the renderer, and the offline CLI including the refusal path that writes nothing to stdout and exits 1.

## 4. Local verification run (real output)

Environment: Windows, Node **v24.22.3**, pnpm **11.28.5**, 2026-12-19 (CST). All commands run from the repository root; no key was set, no network payment was made.

| Command | Exit | Observed result |
|---|---|---|
| `pnpm typecheck` | 0 | `tsc --noEmit`, no errors |
| `pnpm test` | 0 | `ℹ tests 79` / `ℹ suites 0` / `ℹ pass 79` / `ℹ fail 0` / `ℹ cancelled 0` / `ℹ skipped 0` / `ℹ todo 0` / `ℹ duration_ms 22578.7631` |
| `pnpm verdict` | 0 | output above; saved to [`evidence/position-verdict-output.txt`](evidence/position-verdict-output.txt) |
| `pnpm build` | 0 | `tsc -p tsconfig.build.json`; emitted `dist/verdict.js`, `dist/verdict.d.ts` (+ maps) alongside the existing modules; `dist/` is git-ignored |
| `pnpm demo` | 0 | `Offline demo OK: 3/3 paid actions succeeded through the real SolanaAgentKit runtime against a localhost mock seller. No real USDC moved.` |
| `pnpm oracle:verify` (node `scripts/verify-oracle.ts`) | 0 | `VERDICT VERIFIED`; `daily log 2026-12-18 count=1 rootMatches=true pq=true -> VERIFIED` |

`pnpm test` summary as printed:

```text
ℹ tests 79
ℹ suites 0
ℹ pass 79
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 22578.7631
```

The suite is offline: the 56 pre-existing tests (payments, probe, plugin, hygiene, oracle) plus 23 new verdict tests all pass. CI (`.github/workflows/ci.yml`) runs install, typecheck, test, verdict, build and demo on Node 22.18 and 24; the local run above used Node 24.22.3.

## 5. Money accounting

| Item | Amount |
|---|---|
| Money **we** spent building this entry | **$0.00** |
| Contest-entry payments made once, by the team wallet | **$0.04** in total: `$0.01` for `/brief` (tx `0x6aefd6ff…8efde`) and `$0.03` for `/oracle/price/cbBTC` (tx `0x9700195f…3d51c`) |
| Income this repository has generated | **$0.00** |
| Cost of one live `pnpm paid` run for a judge | $0.01 (USDC on Base) |
| Cost of `pnpm verdict`, `pnpm test`, `pnpm demo`, `pnpm oracle:verify` | $0.00 (offline) |

The verdict demo runs on bundled synthetic fixtures and the mock seller on
localhost: no key, no wallet, no network, no USDC. Only `pnpm paid` can move
real USDC, and it was not run while preparing this evidence. No transfer, no
KYC, no subscription and no charge of any kind was made beyond the two
contest-entry payments above.
