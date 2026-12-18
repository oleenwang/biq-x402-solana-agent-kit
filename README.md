# biq-x402-solana-agent-kit

**A real [Solana Agent Kit](https://github.com/sendaifun/solana-agent-kit) plugin that lets a Solana agent buy Blockchain IQ crypto research per call over [x402 v2](https://www.x402.org/), paid in USDC on Base — and turn three paid reads into one grounded Solana position-sizing verdict.**

Built for the **Blockchain IQ Happy Holidays Build Contest — Solana Agent Kit slot**. Public repo: <https://github.com/oleenwang/biq-x402-solana-agent-kit>. License: MIT.

**Static showcase (GitHub Pages, offline fixtures):** <https://oleenwang.github.io/biq-x402-solana-agent-kit/> — the recorded real paid call, the three actions and clearly labelled offline example output on one self-contained page.

[![CI](https://github.com/oleenwang/biq-x402-solana-agent-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/oleenwang/biq-x402-solana-agent-kit/actions/workflows/ci.yml)

---

## Judge / 30-second path

Everything in this path is **free and offline**: no wallet, no key, no network and no USDC. Only `pnpm paid` moves real money.

```sh
git clone https://github.com/oleenwang/biq-x402-solana-agent-kit.git
cd biq-x402-solana-agent-kit
pnpm install --frozen-lockfile      # Node >= 22.18 (CI: 22.18 and 24) + pnpm 11
pnpm test                           # 79 offline tests: node --test; no network, no key, no USDC
pnpm verdict                        # offline position-sizing verdict demo (bundled synthetic fixtures; SOL -> TRIM, target 25%)
pnpm demo                           # optional: end-to-end SAK plugin demo against a localhost mock seller
```

Expected `pnpm test` ending (real local run, Node 24.22.3, pnpm 11.28.5):

```text
ℹ tests 79
ℹ suites 0
ℹ pass 79
ℹ fail 0
```

Expected `pnpm verdict` highlights (the full 2.8 KB output is in [`evidence/position-verdict-output.txt`](evidence/position-verdict-output.txt); the fixtures are synthetic sample values, **not** live quotes):

```text
OFFLINE POSITION-SIZING VERDICT - fixtures/samples.ts (synthetic sample values, NOT live quotes).
No network, no key, no wallet, no USDC moved. A live run would buy /brief $0.01 + /event-risk $0.05 + /stablecoins $0.02 = $0.08 on Base.

asset            SOL (coinId solana)
verdict          TRIM  target 25% of max SOL allocation  (score -26.06, confidence 1.00)
components       momentum -80.68  eventRisk +34.00  liquidity +23.14
weights          momentum 0.50  eventRisk 0.25  liquidity 0.25
...
evidence (16 citations, each resolved in the paid payload):
  - brief.data.coins[1].change30d = -25.43
      SOL moved -25.43% over 30d
...
risks (6 penalty items):
  - [-20] event-risk.data.events[0].title: Consumer Price Index (CPI)
...
grounding        OK - 22 citations resolved in the paid payloads; conclusion reproduced by recomputation
```

Next 60 seconds, if you want the paid-call story: read [`EVIDENCE.md`](EVIDENCE.md) (real settled transactions, receipt checks and what is / is not claimed), `pnpm oracle:verify` (offline verification of a real captured Signed Oracle report, no key), and `pnpm paid` only if you have your own funded Base wallet (see below).

### What is free vs what spends USDC

| Command | Network | Key / wallet needed | USDC spent |
|---|---|---|---|
| `pnpm test` | none (localhost mock seller only) | none | none |
| `pnpm verdict` | none (bundled fixtures) | none | none |
| `pnpm demo` | localhost mock seller only | none (throwaway random key inside the script) | none (mock hashes) |
| `pnpm typecheck`, `pnpm build` | none | none | none |
| `pnpm oracle:verify` | none (bundled real capture) | none | none |
| `pnpm probe` | live unpaid `GET`s to Blockchain IQ | none | none (reads 402 challenges only) |
| `pnpm paid` | live x402 on Base mainnet | **your** `BIQ_PRIVATE_KEY` (Base wallet with USDC) | **$0.01** for `/brief`; optional `/stablecoins` $0.02, `/event-risk` $0.05 |

**Real paid calls already settled on Base mainnet**

| When | Resource | Price | Transaction |
|---|---|---|---|
| 2026-12-17 | `GET /brief` through the plugin (`pnpm paid`) | $0.01 | [`0x6aefd6ff…58efde`](https://basescan.org/tx/0x6aefd6ffbeea9e35d8f7cbc6434e73f3fc2c14227a8ee998c3e3b9e90d58efde) |
| 2026-12-18 | `GET /oracle/price/cbBTC` — Signed Oracle | $0.03 | [`0x9700195f…793d51c`](https://basescan.org/tx/0x9700195f10f1a635f08284131c3e293a721243f312fed519ba224c707793d51c) |

Both receipts were independently re-checked against public Base RPC on 2026-12-18 (read-only; no key): status `1`, `tx.to` = Base USDC, `tx.value` = 0, one USDC `Transfer` log from the project wallet `0x7D31…7B8D` to Blockchain IQ `0x617d…7C9e` for 10000 atomic ($0.01) and 30000 atomic ($0.03) respectively. See [`EVIDENCE.md`](EVIDENCE.md) and [`evidence/base-rpc-receipts-2026-12-19.json`](evidence/base-rpc-receipts-2026-12-19.json).

### How the judging criteria map to this repo

| Criterion | Where to look |
|---|---|
| **Payment handling** (technical) | `src/payments.ts`: real x402 v2 flow — 402 challenge → EIP-3009 authorization signed locally → retry with `PAYMENT-SIGNATURE` → 200 + receipt. Per-call ceiling `$0.05`, `payTo` allowlist, exact network + USDC asset pin, and a per-resource **exact price pin** (`expectedAtomicAmount`) all enforced before signing. Tests: `tests/payments.test.ts`, `tests/plugin.test.ts`. Settled txs above and in [`EVIDENCE.md`](EVIDENCE.md). |
| **Error handling** (technical) | non-2xx throws with status + body excerpt; `success=false` receipt throws; missing/malformed key throws before any request; over-cap, wrong-recipient, wrong-price challenges throw with nothing signed; a malformed 200 body becomes `BIQ_OUTPUT_INVALID` instead of a fake success. The verdict layer refuses to conclude when a citation does not resolve (`BIQ_VERDICT_UNGROUNDED`) or the asset has no usable data (`BIQ_VERDICT_NO_ASSET_DATA`). Tests: `tests/payments.test.ts`, `tests/plugin.test.ts`, `tests/verdict.test.ts`. |
| **No secrets** (technical) | Nothing key-shaped is committed — `tests/hygiene.test.ts` scans every text file for tokens, private keys and unexplained 32-byte hex. `BIQ_PRIVATE_KEY` is read from the environment at call time only and never logged. |
| **Tests** (technical) | `pnpm test` = **79 offline `node:test` tests** (localhost mock seller, throwaway key, no network, no USDC), including the **real `solana-agent-kit@2.0.10` runtime**. CI runs install, typecheck, test, offline verdict demo, build and offline demo on Node 22.18 and 24. |
| **Creativity** | Two layers beyond a raw data wrapper: (1) the **Signed Oracle** (`src/biq-oracle.ts`) verifies ECDSA + ML-DSA-65 + SLH-DSA-SHA2-128f + freshness + price locally and refuses unverified numbers; (2) the **position-sizing verdict** (`src/verdict.ts`) fuses `/brief` + `/event-risk` + `/stablecoins` into a deterministic SOL sizing decision where every number is a citation resolved against the exact paid payloads, and the conclusion is only returned after grounding + recomputation pass. `pnpm verdict`. |

### Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `node: command not found`, or a `.ts` file fails to parse | Node.js is missing or older than 22.18 (native TypeScript type stripping is required) | `node --version`; install Node 22.18+ or 24 (the CI matrix). No build step is needed to run `.ts` scripts. |
| `pnpm: command not found`, or `ERR_PNPM_BAD_PM_VERSION` | pnpm is missing or not the pinned `pnpm@11.28.5` | `corepack enable`, or run `npx pnpm@11.28.5 install --frozen-lockfile`. On Windows PowerShell, if `pnpm.ps1` is blocked by execution policy, use `corepack pnpm …` or `pnpm.cmd …`. |
| `ERR_PNPM_OUTDATED_LOCKFILE` during `pnpm install --frozen-lockfile` | `package.json` or the lockfile was edited locally / partially | Use a fresh clone and do not edit `pnpm-lock.yaml`; `pnpm install --frozen-lockfile`. |
| `bigint: Failed to load bindings, pure JS will be used` on stderr | Optional native add-ons (`bigint-buffer`, `bufferutil`, `utf-8-validate`) from Solana transitive dependencies are intentionally **not** built | Harmless. `pnpm-workspace.yaml` denies those lifecycle scripts on purpose; tests, demo and verdict pass. Ignore the warning. |
| `pnpm verdict` shows `TRIM` / `ADD` / `HOLD` / `EXIT` — is that live advice? | No. The demo reads `fixtures/samples.ts`, which is explicitly synthetic sample data | Treat it as a worked example of the method. For a live decision, buy the three resources and pass the real bodies to `computePositionVerdict`; see [Position-sizing verdict](#position-sizing-verdict). |
| `pnpm verdict -- --asset DOGE` exits 1 with nothing on stdout | The paid brief has no row for that asset (or it carries no usable 24h/7d/30d change) | Only size assets present in the brief (sample: BTC, ETH, SOL, XRP). Refusing to print a verdict is intended: `BIQ_VERDICT_NO_ASSET_DATA`. |
| `BIQ_CONFIG_ERROR` — `BIQ_PRIVATE_KEY is missing or malformed` on `pnpm paid` / `executeAction` | Paid paths need a Base wallet key; free commands never do | `export BIQ_PRIVATE_KEY=0x<64 hex>` for a **dedicated** Base wallet holding a little USDC (no ETH needed). Never commit, paste into prompts or log it. Or pass an `@x402/evm` signer in code. |
| `Failed to create payment payload: All payment requirements were filtered out by policies…` | The live 402 challenge no longer matches the pinned rail/price: scheme `exact`, `eip155:8453`, Base USDC, allowlisted `payTo`, exact atomic price for that resource | **Nothing was signed and nothing was charged.** Run `pnpm probe` to see the current challenge. If the seller legitimately changed terms, update the pins deliberately in `src/constants.ts` / `src/resources.ts` — do not widen caps just to make it pass. |
| `BIQ_HTTP_ERROR` with status `503` from `/stablecoins` | Seller says the stablecoin snapshot is stale (more than 36 h old); per the catalog this response is **not charged** | The plugin makes one request and does not retry. Try again later; use `pnpm verdict` with a missing `stablecoins` payload if you want to see how the verdict discloses the gap. |
| `BIQ_SETTLEMENT_FAILED` | HTTP response arrived but the x402 receipt reported `success=false` | Do not treat the call as delivered; check the receipt/transaction before retrying. |
| `BIQ_OUTPUT_INVALID` | HTTP 200 body did not match the resource's output schema | The payment may already have settled, but the data is not handed back as a success. Do not use the body; inspect the schema issues and contact the seller if it persists. |
| `BIQ_VERDICT_UNGROUNDED` | A citation in the verdict did not resolve to the exact paid payload (or the conclusion was not reproduced by recomputation) | No verdict is returned. Do not loosen the check; make sure you pass the exact `data` bodies that were paid for, then recompute. `verifyPositionVerdict(verdict, payloads)` lists the failing citations. |
| `BIQ_OUTPUT_INVALID` when calling `computePositionVerdict` | A supplied payload is missing required schema fields (e.g. passed the wrong object or an error body) | Pass each tool result's `data` body: `{ brief: briefResult.data, "event-risk": eventResult.data, stablecoins: stableResult.data }`. |
| `pnpm probe` fails or times out | Live Blockchain IQ is unreachable from your network | The offline path (`pnpm test`, `pnpm verdict`, `pnpm demo`, `pnpm oracle:verify`) does not need the network. Retry `pnpm probe` later. |
| `tests/hygiene.test.ts` fails with "unexplained 32-byte hex string" | A new 64-hex literal was added that is not an allowlisted public hash | A key, signature or unknown hash must never be committed. If it is a real public transaction hash, add it to the allowlist in `tests/hygiene.test.ts` deliberately in a separate reviewable change. |
| `pnpm paid` output contains `0xabababab…` | That is the **offline demo** mock transaction hash, not a settlement | `pnpm demo` is synthetic by design; `pnpm paid` reads the real `PAYMENT-RESPONSE` receipt (`evidence/paid-call-output.json` shows a real one). |

---

## What this is

Solana Agent Kit (SAK) gives an agent 60+ actions on Solana — swaps, perps, lending, token launches. This package plugs into that same runtime as a native SAK **Plugin**:

```ts
const agent = new SolanaAgentKit(wallet, rpcUrl, {}).use(BiqResearchPlugin);
```

After `.use(...)`, the agent has **three new actions** and **three matching methods**. Each action buys one Blockchain IQ x402 resource, pays the live HTTP 402 challenge in native USDC on Base, checks the returned JSON against an output schema, and hands back the data **plus a settlement receipt** (transaction hash, network, payer). The model chooses *whether* to buy; it never chooses who gets paid, how much, or on which network — all of that is pinned in code.

Three tools, all verified against live 402 challenges on 2026-12-17:

| Action name (SAK `Action`) | Method (`agent.methods.*`) | Resource | Price (Base) | Parameters |
|---|---|---|---|---|
| `BIQ_MARKET_BRIEF` | `biqMarketBrief()` | `GET /brief` | **$0.01** (10000 atomic) | none |
| `BIQ_STABLECOIN_SUPPLY` | `biqStablecoinSupply()` | `GET /stablecoins` | **$0.02** (20000 atomic) | none |
| `BIQ_EVENT_RISK` | `biqEventRisk({ days?, minImportance? })` | `GET /event-risk` | **$0.05** (50000 atomic) | `days` 1–90 (default 7), `minImportance` 1 \| 2 \| 3 (default 1) |

Catalog: <https://www.blockchainiq.co/api/x402/v1>.

| Resource | What comes back (shape-checked before it reaches the agent) |
|---|---|
| `/brief` | BTC, ETH, SOL and XRP with price, 24h/7d/30d moves, market-cap rank; scheduled events in the next 48h; short risk flags. `flagCount` / `eventCount` are included. |
| `/stablecoins` | Circle USDC on Ethereum, Base and Arbitrum + EURC on Ethereum and Base: total supply, 1/7/30-day supply change, 7-day net issuance by verified minter class, mint/burn counts, paused flag, implementation, roles, blacklist counts and changes, last control event. |
| `/event-risk` | Dated US data releases, FOMC/ECB/BoJ decisions, Treasury auctions and crypto/regulatory milestones for the next N days, each with importance 1–3 and an official source. |

On top of the three paid actions, the package exports a pure **position-sizing verdict** (`computePositionVerdict` in `src/verdict.ts`) that fuses the three paid bodies into one deterministic sizing decision and proves every number came from those bodies. See [Position-sizing verdict](#position-sizing-verdict).

---

## Why a Solana Agent Kit user needs it

SAK agents are very good at *executing* on Solana and very bad at knowing what is happening around them. Before a swap, a perp or a stablecoin allocation, a trading agent needs context that is not in the Solana state:

- **Risk flags and a fresh market brief** across BTC, ETH, SOL and XRP, including what moved over 7 and 30 days.
- **Stablecoin supply and issuance** — where USDC is being minted or burned, which chains are gaining supply, whether a contract is paused, and recent control events.
- **A forward-looking event calendar** — CPI, FOMC/ECB/BoJ decisions, Treasury auctions, dated regulatory and crypto milestones — so the agent can size down or wait instead of trading blind into a macro release.
- **A position-sizing verdict built only from those paid payloads** — every number the decision reads is a citation that resolves against the exact body that was paid for; if a citation breaks, the verdict is refused rather than printed.

Traditional market-data APIs mean an API key subscription in the agent's environment, a separate billing relationship, and data the model can leak or exceed. x402 reverses that: the data is a **pay-per-call HTTP resource**. The agent does not need a Blockchain IQ account, an API key, or a subscription. One paid GET returns one body, and the receipt makes the spend auditable alongside the agent's Solana transactions.

> **Rail note, stated plainly:** SAK is Solana-native, and the live Blockchain IQ 402 challenge does advertise a Solana rail alongside Base and Polygon. **This plugin deliberately pays on the Base rail only**, using `@x402/fetch` + `@x402/evm` and exact EIP-3009 USDC authorizations. You therefore need a small **Base USDC** balance (no ETH needed — the seller's facilitator submits the transaction). No SOL or SPL token is spent by this plugin, and no Solana transaction is signed. The Solana and Polygon rails in the challenge are filtered out before any signature is created.

---

## Install and run from a clean clone

Requirements: **Node.js ≥ 22.18** (native TypeScript type stripping; CI tests 22.18 and 24) and **pnpm 11** (the repo pins `pnpm@11.28.5` through `packageManager`; enable it with `corepack enable` if needed).

```bash
git clone https://github.com/oleenwang/biq-x402-solana-agent-kit.git
cd biq-x402-solana-agent-kit
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm verdict      # offline position-sizing verdict demo over bundled synthetic fixtures
pnpm build
pnpm demo         # offline end-to-end demo through the real SAK runtime, localhost mock seller, no USDC
pnpm probe        # free live check of the three unpaid 402 challenges; no key read, no payment
```

`pnpm install` runs **no dependency lifecycle build scripts**. Three optional native add-ons pulled in by Solana/web3 transitive dependencies (`bigint-buffer`, `bufferutil`, `utf-8-validate`) are explicitly denied in `pnpm-workspace.yaml`; this package does not need them, and `@solana/spl-token` falls back to pure JS if it ever emits a `bigint: Failed to load bindings` warning on stderr. That warning is harmless and is not from this plugin.

This repository is a complete, self-contained integration and is **not published to npm**. Import it from the clone (`./src/index.ts` on Node ≥ 22.18, or from `./dist/index.js` after `pnpm build`).

---

## Usage

### 1. Configure a Base wallet key (never commit it)

The payer is a normal EVM wallet on Base mainnet holding a little USDC. Put its key in the environment, **not** in code, action input, prompts or the repository:

```bash
export BIQ_PRIVATE_KEY=0x<your-base-wallet-private-key>   # 32-byte hex key; never commit or paste into prompts
```

Alternatively pass an `@x402/evm` `ClientEvmSigner` in code (`createBiqResearchPlugin({ signer })`) — for example a viem account or a wallet adapter — and no private key is read from the environment. A supplied `signer` takes precedence over `privateKey`, which takes precedence over `BIQ_PRIVATE_KEY`.

The key is resolved **before any HTTP request**. With no key or signer, every paid action and method throws a configuration error, no request leaves the process, and nothing is paid. There is no unpaid fallback. None of `pnpm test`, `pnpm verdict`, `pnpm demo`, `pnpm oracle:verify`, `pnpm typecheck`, `pnpm build` or `pnpm probe` needs the key.

### 2. Register the plugin on a Solana Agent Kit instance

```ts
import { SolanaAgentKit, KeypairWallet, createVercelAITools } from "solana-agent-kit";
import { BiqResearchPlugin } from "./src/index.ts"; // or from "./dist/index.js" after pnpm build

const wallet = new KeypairWallet(keypair, rpcUrl); // your existing Solana wallet, unchanged
const agent = new SolanaAgentKit(wallet, rpcUrl, {}).use(BiqResearchPlugin);

// Option A: SAK's tool adapters now expose the three BIQ actions to your model loop.
const tools = createVercelAITools(agent, agent.actions); // also works with createLangchainTools / createOpenAITools

// Option B: call the registered methods directly from your own agent code.
const brief = await agent.methods.biqMarketBrief();
console.log(brief.priceUsd, brief.receipt.transaction, brief.data.data.coins);

const events = await agent.methods.biqEventRisk({ days: 7, minImportance: 2 });
console.log(events.listPriceAtomic, events.data.count);

const supply = await agent.methods.biqStablecoinSupply();
console.log(supply.data.count, supply.data.data[0].totalSupply);
```

Or create an isolated instance that closes over explicit options (useful for tests, a proxy base URL, or a dedicated signer):

```ts
import { createBiqResearchPlugin } from "./src/index.ts";

const plugin = createBiqResearchPlugin({
  // privateKey: "0x…",                     // optional; otherwise BIQ_PRIVATE_KEY / signer
  // signer: myX402ClientEvmSigner,         // optional alternative to a key
  // baseUrl: "https://www.blockchainiq.co/api/x402/v1",
  // maxAmountPerPayment: "$0.05",          // default ceiling (see guardrails)
});
const agent = new SolanaAgentKit(wallet, rpcUrl, {}).use(plugin);
```

The real SAK surface this relies on (verified against `solana-agent-kit@2.0.10` and the `sendaifun/solana-agent-kit` v2 sources, not from memory):

```ts
interface Plugin { name: string; methods: Record<string, any>; actions: Action[]; initialize(agent: SolanaAgentKit): void; }
interface Action { name: string; similes: string[]; description: string; examples: ActionExample[][]; schema: z.ZodType<any>;
                  handler(agent: SolanaAgentKit, input: Record<string, any>): Promise<Record<string, any>>; }
// agent.use(plugin) calls plugin.initialize(agent), binds each method, appends actions (deduped by plugin name).
// executeAction(action, agent, input) parses input with action.schema, calls handler, and returns
//   { status: "success", ...result } or { status: "error", message, code }.
```

### What a successful tool call returns

`executeAction` wraps the handler result with `status: "success"`. The full result shape is:

```jsonc
{
  "status": "success",                 // added by SAK executeAction
  "resource": "brief",                 // "brief" | "stablecoins" | "event-risk"
  "priceUsd": "$0.01",                 // list price of this call
  "listPriceAtomic": "10000",          // exact atomic USDC (6 decimals) the 402 challenge had to ask for
  "data": { /* Blockchain IQ JSON body, shape-checked against the resource schema */ },
  "receipt": {
    "transaction": "0x…",              // settlement tx hash from PAYMENT-RESPONSE (if the facilitator returned it)
    "network": "eip155:8453",          // network reported by the payment response
    "success": true,                   // success flag from the payment response
    "payer": "0x…",                    // EVM address derived locally from the configured signer
    "httpStatus": 200
  }
}
```

A failed call returns `{ status: "error", message, code }` from `executeAction`; direct methods reject with an `Error` carrying `.code`. Codes raised by this package: `BIQ_CONFIG_ERROR`, `BIQ_HTTP_ERROR` (with `.status`), `BIQ_SETTLEMENT_FAILED`, `BIQ_OUTPUT_INVALID`; input validation failures come from SAK as `VALIDATION_ERROR`. The verdict layer adds `BIQ_VERDICT_UNGROUNDED` and `BIQ_VERDICT_NO_ASSET_DATA` (and reuses `BIQ_OUTPUT_INVALID` for malformed verdict inputs).

---

## Position-sizing verdict

`src/verdict.ts` is a pure TypeScript module (exported from the package root) that combines the three paid Blockchain IQ bodies — `/brief` ($0.01) + `/event-risk` ($0.05) + `/stablecoins` ($0.02) = **$0.08 per full run on Base** — into one deterministic **Solana position-sizing verdict** for a coin (default `SOL`).

```ts
import { computePositionVerdict, verifyPositionVerdict } from "biq-x402-solana-agent-kit";

const verdict = computePositionVerdict({
  brief: briefResult.data,               // GET /brief body
  "event-risk": eventsResult.data,       // GET /event-risk body
  stablecoins: supplyResult.data,        // GET /stablecoins body
}, { asset: "SOL" });

verdict.action          // "ADD" | "HOLD" | "TRIM" | "EXIT"
verdict.targetSizePct   // 100 | 75 | 50 | 25 | 0  (% of the max SOL allocation you set)
verdict.score           // composite on [-100, 100]
verdict.confidence      // 0..1 input coverage (not a probability the call is right)
verdict.evidence        // [{ kind, source, field, value, say }]
verdict.risks           // [{ kind, source, field, value, say, penalty }]
verdict.grounding       // { verified: true, citationsChecked: N }
verifyPositionVerdict(verdict, payloads); // { verified: true, problems: [], ... }
```

Example result on the bundled synthetic fixtures (`pnpm verdict`; see [`evidence/position-verdict-output.txt`](evidence/position-verdict-output.txt)):

```text
asset            SOL (coinId solana)
verdict          TRIM  target 25% of max SOL allocation  (score -26.06, confidence 1.00)
components       momentum -80.68  eventRisk +34.00  liquidity +23.14
weights          momentum 0.50  eventRisk 0.25  liquidity 0.25
asOf             brief 2026-12-17T08:00:00.000Z | event-risk 2026-12-17 (days 7) | stablecoins 2026-12-16
...
grounding        OK - 22 citations resolved in the paid payloads; conclusion reproduced by recomputation
```

`targetSizePct` is a percentage of a **maximum allocation you have already decided is acceptable** for the asset; it is not an order, not a price target and not investment advice. The fixtures are synthetic sample values, not live quotes.

### How the score is built

All weights and thresholds are exported constants (`POSITION_VERDICT_WEIGHTS`, `POSITION_VERDICT_MODEL`, `POSITION_SIZE_BANDS`) and documented at the top of `src/verdict.ts`:

| Component | Weight | Read from the paid payloads | Formula |
|---|---|---|---|
| **momentum** | 50% | `/brief` `data.coins[]` row for the asset: `change24h`, `change7d`, `change30d` | Each change clamped to `[-1, 1]` by its saturation scale (24h = 8%, 7d = 14%, 30d = 30%), blended 20% / 30% / 50% over the fields that are present, × 100. Missing fields are data gaps and the remaining weights are renormalised. |
| **eventRisk** | 25% | `/brief` `data.events[]` + `/event-risk` `data.events[]` + `/brief` `data.flags[]` | Starts at 100 and subtracts 20 per importance-3 event, 8 per importance-2 event and 10 per brief risk flag. Events present in both sources are de-duplicated by date + normalised title (the event-risk entry wins). Clamped to `[-100, 100]`. Importance-1 events are not penalised. |
| **liquidity** | 25% | `/stablecoins` `data[]` rows where `token === "USDC"` | Half **USDC supply trend**: aggregate `supplyChange.d7` / aggregate `totalSupply`, scaled so ±1% weekly growth = ±100; half **payment-rail health**: 100 minus penalties (paused 50; blacklist `adds30d` 5 each, capped 25; `completeDays7d` < 7: 10; `openGaps` > 0: 5), doubled into `[-100, 100]`. EURC and other tokens are ignored. |
| **score** | 100% | derived | `0.50 × momentum + 0.25 × eventRisk + 0.25 × liquidity`, rounded to 2 decimals. |

Size bands, selected on the rounded score (`selectPositionSizeBand`):

| Score | Action | `targetSizePct` |
|---|---|---|
| `>= 35` | `ADD` | 100 (full maximum allocation) |
| `>= 10` | `HOLD` | 75 |
| `>= -10` | `HOLD` | 50 |
| `>= -35` | `TRIM` | 25 |
| `< -35` | `EXIT` | 0 |

`confidence` is about **coverage of the inputs**, not about being right: it starts at 0.40 and adds 0.15 for the brief having a row for the asset, 0.15 for an event-risk body, 0.15 for at least one USDC row, and 0.15 when there are no data gaps. A missing `/event-risk` or `/stablecoins` body becomes an explicit `dataGaps` entry, its component defaults to 0 (or only the brief events/flags are counted), and confidence drops. The brief row with at least one numeric change is mandatory: with no usable asset data, `computePositionVerdict` throws `BIQ_VERDICT_NO_ASSET_DATA` instead of guessing.

### Grounding: every number must resolve, or no verdict is printed

Each evidence/risk item is a citation into one of the paid bodies:

```jsonc
{
  "kind": "number",                 // "number" | "quote" | "boolean"
  "source": "brief",                // "brief" | "event-risk" | "stablecoins"
  "field": "data.coins[1].change30d", // dotted path with array indexes into the paid payload
  "value": -25.43,
  "say": "SOL moved -25.43% over 30d"
}
```

`verifyVerdictGrounding(verdict, payloads)` checks, for every evidence and risk item:

1. the payload for `source` was supplied and `field` resolves in it;
2. the resolved value equals `value` (numbers with a relative tolerance of `1e-6`, everything else exactly);
3. for `kind: "quote"`, the resolved field must be **exactly** `text` (event titles and risk flags appear verbatim);
4. every number in the `say` sentence is either the cited `value` or a numeric leaf somewhere in the paid payloads (`24h`, `30d`, `change30d` are not treated as numbers).

`verifyPositionVerdict(verdict, payloads)` additionally **recomputes** the verdict from the same payloads and requires the action, target size, score, confidence, components, weights, evidence, risks and data gaps to match exactly. `computePositionVerdict()` runs this verification before returning anything: if a citation does not resolve or the conclusion is not reproduced, it throws an `Error` with `code === "BIQ_VERDICT_UNGROUNDED"` (and `.problems`) and **no verdict is returned or printed**. The offline CLI does the same: `node scripts/position-verdict.ts --asset DOGE --json` exits 1 and writes nothing to stdout.

`tests/verdict.test.ts` (23 offline tests) covers the sample verdict, every citation resolving, path resolution, tampering with payloads / cited values / quoted risk text / sentence numbers / conclusion fields, missing sources, malformed payloads, missing asset data, case-insensitive symbol and coinId lookup, partial momentum fields, event de-duplication, importance-1 events, each stablecoin rail penalty and the blacklist cap, non-USDC rows, all band boundaries, bullish and stressed end-to-end cases, the renderer, and the offline CLI (including the refusal path).

---

## Free probe, offline demo, and the one-command paid call

### `pnpm probe` — free live 402 check (no key, no payment)

`scripts/probe-402.ts` makes one plain unpaid GET per resource and decodes `PAYMENT-REQUIRED`. It asserts the challenge is HTTP 402 / x402 v2 and that the Base rail asks for exactly the pinned `(exact, eip155:8453, USDC, payTo, atomic amount)`. Output from 2026-12-17 is in [`evidence/probe-402-output.txt`](evidence/probe-402-output.txt): **3/3 resources matched**. The probe never reads `BIQ_PRIVATE_KEY`, never signs and never sends `PAYMENT-SIGNATURE`.

### `pnpm demo` — offline end-to-end through the real SAK runtime

`scripts/demo-offline.ts` starts a **localhost mock seller**, generates a throwaway random key (never funded), creates a real `SolanaAgentKit` instance, registers the plugin with `.use()`, and calls `executeAction()` for all three actions. The mock seller issues real x402 v2 challenges (including decoy Solana and Polygon rails) and returns offline sample fixtures with synthetic transaction hashes. It then configures a second agent with no key and shows the refusal makes **zero requests**. Output: [`evidence/offline-demo-output.txt`](evidence/offline-demo-output.txt). `pnpm demo` is part of CI and makes **no internet request and moves no USDC**.

### `pnpm paid` / `pnpm paid brief` — one real paid call

```bash
BIQ_PRIVATE_KEY=0x… pnpm paid                # default: /brief, $0.01 USDC on Base
# or explicitly:
node scripts/paid-call.ts brief
```

The script first runs the free live probe. If the challenge no longer matches the pinned rail/price it exits **before** the plugin is allowed to sign. Otherwise it creates a real `SolanaAgentKit` agent, registers the plugin, and makes **one** `executeAction(BIQ_MARKET_BRIEF, {})` call. That is one paid call: one unpaid challenge GET, one signed retry. Output is a JSON record `{ status, resource, priceUsd, listPriceAtomic, data, receipt }`, optionally also written to `$BIQ_PAID_OUTPUT_FILE`. Do not run the paid command in CI or tests; only `probe` is free, and the default `brief` call costs $0.01.

### `pnpm verdict` — offline position-sizing verdict demo

`scripts/position-verdict.ts` reads only `fixtures/samples.ts` and calls the real `computePositionVerdict()` (grounding + recomputation included). It never reads a key, never opens a socket and moves no USDC. Full output: [`evidence/position-verdict-output.txt`](evidence/position-verdict-output.txt). Flags: `--asset <ticker>` (default `SOL`), `--json`. This step also runs in CI.

---

## Real paid call (the one used for the contest entry)

On **2026-12-17** at ~15:40 CST (07:40:45–07:40:52 UTC), `node scripts/paid-call.ts brief` was run **once** through the SAK plugin and `executeAction` path, with the key injected only into the child process environment. It paid **$0.01 USDC** from the project's Base wallet.

| Item | Value |
|---|---|
| Transaction | `0x6aefd6ffbeea9e35d8f7cbc6434e73f3fc2c14227a8ee998c3e3b9e90d58efde` |
| Basescan | <https://basescan.org/tx/0x6aefd6ffbeea9e35d8f7cbc6434e73f3fc2c14227a8ee998c3e3b9e90d58efde> |
| Network | Base mainnet, chain id **8453** (`eip155:8453`) |
| Receipt status | **1** (success); block **71514382** |
| Asset / method | USDC on Base `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`; `transferWithAuthorization` (EIP-3009, selector `0xe3ee160e`) |
| Payer (main wallet) | `0x7D3142475b7f1E59908f44990267bA06aBEB7B8D` |
| Payee (BIQ `payTo`) | `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e` |
| USDC Transfer log | exactly one: from `0x7d31…b7b8d` (payer) to `0x617d…7c9e` (BIQ), value **10000 atomic = 0.010000 USDC** |
| tx.from / tx.value | `0x68a96f41ff1e9f2e7b591a931a4ad224e7c07863` (the facilitator/relayer that submitted the authorization and paid gas) / `0` ETH from payer |
| Total cost to payer | **0.01 USDC** + Base network gas paid by the facilitator; no other charge, no top-up, no swap |

The HTTP 200 body returned by Blockchain IQ for that call began:

```json
{
  "source": "Blockchain IQ",
  "disclaimer": "Market data and analysis, not investment advice.",
  "flagCount": 1,
  "eventCount": 3,
  "data": {
    "asOf": "2026-12-17T07:40:51.008Z",
    "coins": [
      { "symbol": "btc", "price": 45194.475, "change24h": 1.91, "marketCapRank": 1, "priceSource": "biq" },
      { "symbol": "sol", "price": 56.205, "change24h": 1.66, "marketCapRank": 7, "priceSource": "biq" }
    ],
    "flags": ["2 high-importance events in the next 48h: ECB rate decision (2026-12-17); Bank of Japan rate decision (2026-12-18)"]
  }
}
```

Full public record (response body + receipt, no key): [`evidence/paid-call-output.json`](evidence/paid-call-output.json). Trimmed on-chain verification summary: [`evidence/paid-receipt-summary.json`](evidence/paid-receipt-summary.json) — `allPassed: true` for receipt status 1, USDC contract target, exactly one Transfer log, payer = main wallet, payee = BIQ payTo, value = 10000 atomic. An independent read-only re-check against two public Base RPC endpoints on 2026-12-18 agreed with both real paid transactions: [`EVIDENCE.md`](EVIDENCE.md), [`evidence/base-rpc-receipts-2026-12-19.json`](evidence/base-rpc-receipts-2026-12-19.json). The original Base RPC receipt/transaction dumps are kept with the task's raw evidence outside this repository; they contain only public chain data.

A second real paid call, the Signed Oracle for `cbBTC` at **$0.03**, settled on Base on 2026-12-18: [`0x9700195f…793d51c`](https://basescan.org/tx/0x9700195f10f1a635f08284131c3e293a721243f312fed519ba224c707793d51c). Its captured response and free keys/log are in `fixtures/oracle/` and its offline verification output is in [`evidence/signed-oracle-verification-output.txt`](evidence/signed-oracle-verification-output.txt). No paid transaction for `/event-risk` or `/stablecoins` is claimed in this repository; the verdict demo uses synthetic fixtures for all three inputs.

---

## How payment works (x402 v2 on Base)

```
agent / model
   │  picks one of three fixed actions (BIQ_MARKET_BRIEF · BIQ_STABLECOIN_SUPPLY · BIQ_EVENT_RISK)
   ▼
SolanaAgentKit.executeAction ── validates input with the action's Zod schema ──► handler / method
   │
   ▼
callBiqResource(resource)  ── path + optional event-risk query built in code; pinned atomic price attached
   │
   ▼
biqPaidGet ── @x402/fetch wrapFetchWithPayment + x402Client (Base only)
   │
   ├─ 1. GET /brief  (no payment header) ─────────────► HTTP 402 + PAYMENT-REQUIRED
   │        guardrail policy filters accepts to: exact · eip155:8453 · Base USDC · allowlisted payTo · pinned amount
   │        spend control checks maxAmountPerPayment (default $0.05) BEFORE signing
   │        ── if nothing matches or cap exceeded: throw, no signature, no retry ──
   │
   ├─ 2. ExactEvmScheme signs EIP-3009 transferWithAuthorization (random key or injected signer)
   │        ── retries the SAME URL once with PAYMENT-SIGNATURE ──► facilitator settles
   │
   └─ 3. HTTP 200 + PAYMENT-RESPONSE ── decode receipt; success=false ⇒ BIQ_SETTLEMENT_FAILED
            ── parse body against resource output schema; invalid ⇒ BIQ_OUTPUT_INVALID
            ── return { resource, priceUsd, listPriceAtomic, data, receipt }
```

Design choices worth calling out:

- **The seller's 402 drives selection, but the client's policy is the authority.** The live challenge offers three rails (Base, Solana, Polygon). Only the Base network is registered in `x402Client`, and a policy filter additionally requires `scheme === "exact"`, `network === "eip155:8453"`, the exact Base USDC contract, an allowlisted `payTo`, and the resource's pinned atomic amount. An altered challenge is filtered out → the client throws `Failed to create payment payload: All payment requirements were filtered out by policies…` with **no signature and no paid retry**.
- **Exact price pin per resource.** `/brief` must ask for exactly 10000 atomic ($0.01), `/stablecoins` 20000 ($0.02), `/event-risk` 50000 ($0.05). A challenge asking for $0.04 for `/brief` is refused even though it is under the $0.05 ceiling. If the seller changes prices, nothing is paid until the pins in [`src/constants.ts`](src/constants.ts) / [`src/resources.ts`](src/resources.ts) are updated deliberately.
- **Allowlist.** Default `payTo` allowlist is `[0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e]` (BIQ, from the live 402). Callers may widen it explicitly (`allowedPayTo`) or raise `maxAmountPerPayment`; the plugin itself pins each resource's price and never exposes these options to the model.
- **Facilitator model.** The payer signs a gasless EIP-3009 authorization; BIQ's facilitator submits the transaction. That is why the transaction `from` is the relayer and the USDC `Transfer` log `from` is the payer. The payer needs USDC on Base, not ETH.
- **No key, no request.** `resolveBiqSigner` runs before `fetch`. Missing/blank/malformed key → `BIQ_CONFIG_ERROR`; a malformed key value is never echoed in the error message.
- **Output schema.** Each body is parsed with a Zod schema (objects `.passthrough()` so new seller fields still flow through; required fields are validated). If a 200 body is structurally wrong after payment, the tool returns `BIQ_OUTPUT_INVALID` instead of pretending it succeeded — and says the payment may already have settled.

---

## Security guardrails and limitations

**What the plugin will never do**

- Never read a private key from action input, the model, a URL, a query string or a file in the repo. Keys come only from an explicit constructor option, an injected x402 signer, or the `BIQ_PRIVATE_KEY` environment variable.
- Never log, print, persist or return the key or a signed `PAYMENT-SIGNATURE` payload. Errors include only the key variable name, never its value.
- Never pay on Solana, Polygon or any network other than Base `eip155:8453`; never pay an asset other than native Base USDC; never pay a recipient outside the allowlist or an amount above `maxAmountPerPayment` (default `$0.05`) or other than the resource's pinned price.
- Never let the model change the URL/host/path: the three paths are hard-coded; the only model-controlled inputs are `days` (integer 1–90) and `minImportance` (1, 2 or 3) for event-risk, validated with a strict Zod schema (unknown keys rejected).
- Never silently fall back to an unpaid call; with no key/signer it throws before any request.
- Never return a position verdict whose citations do not resolve in the exact paid payloads or whose conclusion is not reproduced by recomputation: `computePositionVerdict` throws `BIQ_VERDICT_UNGROUNDED` instead.

**What you must know before using it with real money**

- **Per-call cap only — there is no session/cumulative budget cap in this package.** A model that repeatedly calls actions can spend repeatedly; each `/brief` is $0.01, each `/stablecoins` $0.02, each `/event-risk` $0.05. The agent loop and turn limits are your responsibility. Use a dedicated low-balance Base wallet for research purchases and set `maxAmountPerPayment` lower if you only need cheaper resources.
- **`BIQ_PRIVATE_KEY` is a hot wallet key** for a Base wallet that holds USDC. Use a dedicated burner/research wallet, not a treasury wallet. Never commit it; do not paste it into prompts or logs; environment isolation is your responsibility. An injected signer (e.g. a wallet adapter) avoids exposing the raw key to the process.
- **Payment can be irreversible.** x402 settles a USDC authorization for the request it was attached to. If the seller returns a malformed body afterwards, `BIQ_OUTPUT_INVALID` is reported honestly but the payment may already have settled. HTTP 402 challenges with non-matching terms are refused before signing; a 200 body that is shape-invalid can only be detected after settlement.
- **Facilitator and seller liveness.** If Blockchain IQ or its facilitator is down, times out (default 45 s via `AbortSignal.timeout`), or returns a non-200 error, the call fails with `BIQ_HTTP_ERROR` and the error message includes up to the first 500 characters of the seller's body. A `503` from `/stablecoins` means the snapshot is more than 36 hours old / missing and, per the catalog, is **not charged** — the plugin makes only one request in that case and does not retry.
- **No external audit.** This is a contest integration, not audited production custody software. Read [`src/payments.ts`](src/payments.ts) and [`src/plugin.ts`](src/plugin.ts); the whole payment surface is ~200 lines.
- **Developer-supplied overrides are trusted.** Passing a custom `baseUrl`, `allowedPayTo`, `maxAmountPerPayment`, `fetchImpl` or `signer` is a deliberate developer decision in code. Tests use these for the localhost mock seller; a production agent should keep the defaults.
- **Not a price oracle or investment advice.** The bodies include Blockchain IQ's own disclaimer; the plugin relays it unchanged. Data may be stale or missing values may be `null`; the schemas allow `null` for figures the seller says it does not have yet. The verdict is a deterministic sizing aid over three cheap paid reads: its weights, scales and bands are heuristics, its confidence is input coverage only, and its fixture output is synthetic.
- **No Solana payment support in this plugin.** Even though the catalog advertises a Solana rail, this entry uses the Base rail over `@x402/evm` as its payment implementation. A future version could add `@x402/svm` with an SVM signer; that is out of scope here.

Secret handling in this repo is also checked automatically: [`tests/hygiene.test.ts`](tests/hygiene.test.ts) fails if it finds a `.env` file, a PEM/token pattern, a hard-coded key assignment, or **any** 32-byte hex string that is not an explicitly allowlisted public hash (the real paid-call txs, the synthetic mock tx, the catalog sample tx and the public Signed Oracle digests). `.gitignore` excludes `node_modules/`, `dist/`, `.env`, `.env.*` and logs.

---

## Signed Oracle — a price the agent can verify

Blockchain IQ's **Signed Oracle** (`GET /oracle/price/{symbol}`, **$0.03 USDC on Base**) returns a price plus four signatures over the same 32-byte EIP-712 digest: one ECDSA secp256k1 signature and two post-quantum signatures (ML-DSA-65 and SLH-DSA-SHA2-128f). `src/biq-oracle.ts` (exported from the package root) verifies all of it locally — no key, no RPC, no trust in the transport:

| Check | Verified with |
|---|---|
| Digest binding | `digest === pq.digest`, 32 bytes |
| ECDSA secp256k1 | recover the signer over the digest (viem `recoverAddress`) and compare with the published `ecdsa.signer` and the report's own `signer` |
| **ML-DSA-65** (FIPS 204) | `@noble/post-quantum` over the digest, context `"BIQ Oracle report v1"` |
| **SLH-DSA-SHA2-128f** (FIPS 205) | same digest, same context; both must verify |
| Freshness | `report.observedAt <= now < report.expiresAt` (optionally a tighter `maxAgeSeconds`) |
| Price consistency | `report.value / 10**decimals === priceUsd`; chain 8453, network `base`, verifier and symbol pinned |

```ts
import { BiqResearchPlugin, biqOraclePrice, verifyBiqOracleReport, fetchBiqOracleKeys } from "biq-x402-solana-agent-kit";

const keys = await fetchBiqOracleKeys();                  // free GET /oracle/keys
const { verifiedPriceUsd, verification, response } = await biqOraclePrice("cbBTC", { keys });
// verifiedPriceUsd is only returned when ECDSA + ML-DSA-65 + SLH-DSA-SHA2-128f + freshness + price all pass;
// otherwise biqOraclePrice throws and the agent gets an error, not a number.
```

`verifyBiqOracleDailyLog()` additionally verifies the free daily transparency log (`GET /oracle/log/{YYYY-MM-DD}`): the root is `SHA-256` over that UTC day's report digests, sorted and concatenated, signed by the same PQ keys with context `"BIQ Oracle daily log v1"`.

```text
$ pnpm oracle:verify
Blockchain IQ Signed Oracle — offline verification (no network, no key, no USDC)
scheme        biq-oracle-hybrid-v1
symbol/feed   cbBTC / BIQ_PRICE_BASE:cbBTC/USD
priceUsd      45173.29105
digest        0xd0047a2be6ab024fd291c01e02799f14c66db7baeffdf035c32f08014f6569ea
ECDSA signer  0x92AACe6225d11efCa7eCc47e247C588C8B4Ef681  matches published signer: true
PQ ML-DSA-65            keyId 94a794cbfd6fe84ba08968de96f142c2  verified: true
PQ SLH-DSA-SHA2-128f    keyId 9092bd7b14f0707ff3fd597a722a4850  verified: true
freshness     fresh   value/10^decimals == priceUsd: true
VERDICT       VERIFIED
daily log     2026-12-18 count=1 rootMatches=true pq=true -> VERIFIED
```

`tests/oracle.test.ts` (21 offline tests) covers the real capture and the negative cases: tampered digest (ECDSA and both PQ checks fail), tampered `priceUsd`/`report.value`, expired/future report, wrong signer, wrong context, unknown `keyId`, flipped signature byte, dropped algorithm, wrong chain. The committed fixtures are a real paid capture (public signed values, not keys).

---

## Tests, typecheck, build and CI

```bash
pnpm typecheck   # tsc --noEmit over src, scripts, tests, fixtures (strict, erasableSyntaxOnly, verbatimModuleSyntax)
pnpm test        # node --test: 79 offline tests; localhost mock seller; throwaway random keys; no network, no funded wallet
pnpm verdict     # offline position-sizing verdict demo over bundled synthetic fixtures; no network, no key, no USDC
pnpm build       # tsc -p tsconfig.build.json → dist/*.js + *.d.ts (+ maps)
pnpm demo        # offline end-to-end SAK demo against the localhost mock seller (also run in CI)
```

The offline suite (run by `pnpm test`) covers:

- **Verdict** ([`tests/verdict.test.ts`](tests/verdict.test.ts), 23 tests): sample SOL verdict is `TRIM` / 25% with `score -26.06`, `confidence 1.0` and 22 grounded citations; determinism, purity and JSON round-trip; every citation resolves and quotes are verbatim; path resolver edge cases; tampering with a paid payload, a cited value, a quote, a sentence number, a conclusion field or the weights is rejected (`BIQ_VERDICT_UNGROUNDED`); missing payload source fails grounding; malformed payloads → `BIQ_OUTPUT_INVALID`; missing brief / unknown asset / all-null changes → `BIQ_VERDICT_NO_ASSET_DATA`; symbol and coinId lookup; missing event-risk / stablecoins become data gaps with lower confidence; partial momentum renormalises and records gaps; event de-duplication prefers the event-risk entry; importance-1 events ignored; every stablecoin rail penalty and the blacklist cap, non-USDC rows ignored; all band boundaries; calm-bullish `ADD`/100% and stressed `EXIT`/0% cases; renderer output; offline CLI success, `--json`, `--asset`, refusal path and unknown argument; package script wiring.
- **Oracle verification** ([`tests/oracle.test.ts`](tests/oracle.test.ts), 21 tests): real captured report `0xd0047a2b…6569ea` verifies (ECDSA + ML-DSA-65 + SLH-DSA-SHA2-128f + freshness + price); negative cases for tampering, expiry, wrong signer/context/keyId/chain; daily-log root recomputation and PQ signatures.
- **Payments** ([`tests/payments.test.ts`](tests/payments.test.ts)): pinned constants/prices; a 402→200 flow through a localhost mock seller that also advertises decoy Solana/Polygon rails (asserts the signed header is x402 v2, accepts exact Base USDC, amount, payTo, and authorization `from`/`to`/`value` match); lazy env reading; injected signer without env; missing/blank/malformed key errors with **zero fetch calls** and no key material echoed; path traversal/host injection rejected before any request; $0.050001 refused with nothing signed; exact $0.05 allowed by default and a custom lower ceiling refused; wrong scheme/network/asset/payTo/pinned-amount refused with one unpaid request and no signature; allowlist widening; HTTP 503 unpaid error; `success=false` receipt rejected; receipt-header decoding tolerances; JSON serialisability.
- **Probe** ([`tests/probe.test.ts`](tests/probe.test.ts)): three resources confirmed against mock challenges; unpaid-only GETs; detects changed amount/payTo/asset, missing Base rail, non-402 response; rejects unknown resource ids.
- **Plugin & SAK integration** ([`tests/plugin.test.ts`](tests/plugin.test.ts)): the **real `solana-agent-kit@2.0.10` runtime** — `.use(plugin)` registers the 3 actions/3 methods; duplicate use is idempotent; real `executeAction` success for all three actions with exact signed amounts and fixture equality; event-risk defaults/narrowing/strict rejection of extra keys before network; registered methods work and stay bound to their own plugin instance; no key → error status on all actions/methods with 0 requests; malformed 200 body → `BIQ_OUTPUT_INVALID`; output schemas accept catalog-shaped fixtures and reject wrong bodies; SAK's own `createVercelAITools` exposes 3 tools; a price-changed challenge ($0.04 for `/brief`) is refused before signing.
- **Hygiene** ([`tests/hygiene.test.ts`](tests/hygiene.test.ts)): no secrets/key files/tokens/unknown 32-byte hex in any repo text file; `.gitignore` coverage; MIT license and package metadata; CI workflow steps; README coverage incl. the real tx hash and Basescan link; paid-call evidence sanity (resource brief, $0.01 / 10000 atomic, receipt network Base, payer = the Base wallet, transaction present).

CI (`.github/workflows/ci.yml`) runs on pushes to `main` and pull requests, on a matrix of **Node 22.18 and Node 24**: `pnpm install --frozen-lockfile` → `pnpm typecheck` → `pnpm test` → `pnpm verdict` → `pnpm build` → `pnpm demo`. No secrets are configured in CI and no real payment can happen there: the only paid-call entry point is the manual `pnpm paid` script, which is not invoked by tests, demo, verdict or CI.

---

## Architecture and repository layout

```
src/
  constants.ts    Base network, Base USDC, BIQ payTo, default $0.05 ceiling, BIQ_PRIVATE_KEY name
  resources.ts    BiqResourceId, pinned paths/prices/atomic amounts, Zod input schemas, event-risk query builder,
                  permissive-but-required output schemas + inferred body types
  payments.ts     resolveBiqSigner, createBiqPaidFetch (x402Client + ExactEvmScheme + spend control + policy filter),
                  biqPaidGet, decodePaymentResponse, biqError codes
  probe.ts        free unpaid probeBiqResource + isBiqResourceId
  plugin.ts       Action definitions (BIQ_MARKET_BRIEF / BIQ_STABLECOIN_SUPPLY / BIQ_EVENT_RISK), callBiqResource,
                  createBiqResearchPlugin, default BiqResearchPlugin
  biq-oracle.ts   Signed Oracle verifier: ECDSA recovery + ML-DSA-65 + SLH-DSA-SHA2-128f + daily log root; biqOraclePrice()
  verdict.ts      Position-sizing verdict: buildPositionVerdict, verifyVerdictGrounding, verifyPositionVerdict,
                  assertPositionVerdictGrounded, computePositionVerdict, renderPositionVerdict, model constants
  index.ts        public exports
scripts/
  probe-402.ts        pnpm probe        (free live 402 check; no key)
  demo-offline.ts     pnpm demo         (localhost mock seller + real SAK runtime; no internet/USDC)
  position-verdict.ts pnpm verdict      (offline position-sizing verdict demo over fixtures/samples.ts; no key/USDC)
  paid-call.ts        pnpm paid         (ONE real paid call; reads BIQ_PRIVATE_KEY from env only; optional $BIQ_PAID_OUTPUT_FILE)
  verify-oracle.ts    pnpm oracle:verify (offline verification of the real captured oracle report + daily log)
fixtures/
  oracle/         real captured signed oracle report, /oracle/keys and daily log (public signed values)
  samples.ts      synthetic offline sample bodies shaped like the catalog responses (not live quotes)
  x402-wire.ts    x402 v2 wire helpers for the mock seller (PAYMENT-REQUIRED / PAYMENT-RESPONSE base64 JSON)
  mock-seller.ts  localhost mock seller + request recorder (never verifies signatures, never contacts real services)
tests/            node:test suites (payments, probe, plugin, hygiene, oracle, verdict) + support helpers
evidence/
  signed-oracle-verification-output.txt  pnpm oracle:verify output over the real capture
  probe-402-output.txt        live unpaid probe output (3/3 matched)
  offline-demo-output.txt     output of the offline SAK demo
  paid-call-output.json       public body + receipt of the real $0.01 paid call
  paid-receipt-summary.json   independent Base RPC verification summary (allPassed: true)
  position-verdict-output.txt output of pnpm verdict over the bundled synthetic fixtures
  base-rpc-receipts-2026-12-19.json  read-only re-check of both real paid txs on two public Base RPCs
EVIDENCE.md       what was verified on-chain, in the repo and offline; what is not claimed
```

`src/plugin.ts` is the only place actions are defined; each action's `handler` and each registered method call the same `callBiqResource(resource, options, input)`, so the payment guardrails cannot be bypassed by choosing a method instead of an action. `createBiqResearchPlugin(options)` builds a fresh plugin whose handlers close over that instance's options; the exported default `BiqResearchPlugin` is one such instance with default options and lazy env key reading. `src/verdict.ts` has no I/O at all: it consumes already-paid bodies and either returns a fully grounded verdict or throws.

---

## License

MIT © 2026 oleenwang. See [`LICENSE`](LICENSE).

Solana Agent Kit is a separate open-source project by sendaifun (Apache-2.0). Blockchain IQ is a third-party data provider; this repository is an independent integration and is not affiliated with or endorsed by them beyond the public API and contest. All Blockchain IQ data returned by the live call belongs to Blockchain IQ and is subject to its terms (<https://www.blockchainiq.co/terms>).

## Money

| Item | Amount |
|---|---|
| Money **we** spent building this entry | **$0.00** |
| Contest-entry payments (once, team wallet) | **$0.04** — `$0.01` `/brief`, `$0.03` `/oracle/price/cbBTC` |
| Income this repository has generated | **$0.00** |

Everything in the judge path above is offline and free. Only `pnpm paid` can
spend USDC; see [`EVIDENCE.md`](./EVIDENCE.md) section 5.
