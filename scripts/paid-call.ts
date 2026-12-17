/**
 * Real paid call through the Solana Agent Kit plugin.
 *
 *   BIQ_PRIVATE_KEY=0x... node scripts/paid-call.ts [brief|stablecoins|event-risk]
 *
 * Default resource is `brief` ($0.01 USDC on Base). The key is read only from
 * the environment (or an x402 signer injected in code); it is never logged,
 * written to disk or accepted as a CLI argument. `stablecoins` costs $0.02 and
 * `event-risk` $0.05 - each invocation makes ONE paid call. A free preflight
 * re-checks the live 402 challenge against the pinned exact/Base/USDC/payTo
 * rail and price before the plugin is allowed to sign; any mismatch aborts
 * with no payment. This script is never run by tests, the demo or CI.
 */
import { writeFileSync } from "node:fs";
import { SolanaAgentKit, executeAction, type Action, type BaseWallet } from "solana-agent-kit";
import {
  BIQ_ACTION_NAMES,
  BIQ_PRIVATE_KEY_ENV,
  BIQ_RESOURCES,
  createBiqResearchPlugin,
  isBiqResourceId,
  probeBiqResource,
  type BiqResourceId,
} from "../src/index.ts";

const arg = process.argv[2] ?? "brief";
if (!isBiqResourceId(arg)) {
  console.error(`Usage: node scripts/paid-call.ts [brief|stablecoins|event-risk]  (got '${arg}')`);
  process.exit(2);
}
const resource: BiqResourceId = arg;
const spec = BIQ_RESOURCES[resource];
const key = process.env[BIQ_PRIVATE_KEY_ENV];
if (typeof key !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(key.trim())) {
  console.error(`${BIQ_PRIVATE_KEY_ENV} is missing or malformed; refusing to make a paid call. Set it to a 0x-prefixed 32-byte EVM key for a Base wallet holding a little USDC.`);
  process.exit(2);
}

// 1) Free preflight: live 402 challenge must still match the pinned Base rail and price.
const preflight = await probeBiqResource(resource);
if (preflight.status !== 402 || !preflight.baseRail || !preflight.baseMatchesExpected) {
  console.error(`Preflight failed for /${resource}: ${preflight.problems.join("; ") || `HTTP ${preflight.status}`}. No payment was attempted.`);
  process.exit(3);
}
console.log(`Preflight OK (unpaid): /${resource} asks ${preflight.baseRail.amount} atomic USDC = ${spec.listPriceUsd} on ${preflight.baseRail.scheme}/${preflight.baseRail.network} -> ${preflight.baseRail.payTo}.`);
console.log(`About to make ONE paid call: GET /${resource} for ${spec.listPriceUsd} USDC on Base (per-call ceiling $0.05).`);

// 2) The one paid call, executed through a real SolanaAgentKit agent + our plugin.
const dummySolanaWallet = {
  publicKey: { toBase58: () => "11111111111111111111111111111111" },
} as unknown as BaseWallet;
// Localhost RPC URL: SolanaAgentKit only constructs a Connection object here; this plugin never sends a Solana tx.
const agent = new SolanaAgentKit(dummySolanaWallet, "http://127.0.0.1:8899", {}).use(createBiqResearchPlugin());
const action = agent.actions.find((a) => a.name === BIQ_ACTION_NAMES[resource]);
if (!action) {
  console.error("Plugin did not register the expected action; aborting before payment.");
  process.exit(4);
}
const result = (await executeAction(action as Action, agent, {})) as Record<string, any>;
if (result.status !== "success") {
  console.error(`Paid call failed: code=${String(result.code ?? "EXECUTION_ERROR")} message=${String(result.message ?? "unknown error")}`);
  process.exit(5);
}

// 3) Machine-readable record (public data + receipt only; the key is never part of this object).
const record = {
  status: result.status,
  resource: result.resource,
  priceUsd: result.priceUsd,
  listPriceAtomic: result.listPriceAtomic,
  data: result.data,
  receipt: result.receipt,
};
// Optional: persist the public record (never the key) for evidence capture.
if (process.env.BIQ_PAID_OUTPUT_FILE) {
  writeFileSync(process.env.BIQ_PAID_OUTPUT_FILE, JSON.stringify(record, null, 2) + "\n", "utf8");
}
console.log(JSON.stringify(record, null, 2));
