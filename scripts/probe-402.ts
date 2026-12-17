/**
 * Free probe: one unpaid GET per Blockchain IQ resource. Reads the live 402
 * challenges and checks that the Base rail still matches this repo's pinned
 * prices and payTo. No wallet, no key, no PAYMENT-SIGNATURE, no USDC.
 *
 *   pnpm probe        (or: node scripts/probe-402.ts)
 */
import { BIQ_RESOURCES, probeBiqResource, type BiqResourceId } from "../src/index.ts";

const ids: BiqResourceId[] = ["brief", "stablecoins", "event-risk"];
console.log("Free x402 probe - Blockchain IQ catalog (unpaid GETs only; no wallet, no key, no USDC)");
console.log("Base URL: https://www.blockchainiq.co/api/x402/v1");
console.log("");

let ok = true;
for (const id of ids) {
  const spec = BIQ_RESOURCES[id];
  const probe = await probeBiqResource(id);
  console.log(`GET ${probe.url}`);
  console.log(`  HTTP ${probe.status}  x402Version=${probe.x402Version ?? "?"}  accepts=${probe.accepts.length} rail(s): ${probe.accepts.map((r) => r.network).join(", ")}`);
  if (probe.baseRail) {
    console.log(`  Base rail  scheme=${probe.baseRail.scheme}  network=${probe.baseRail.network}  amount=${probe.baseRail.amount} atomic (${spec.listPriceUsd})`);
    console.log(`             asset=${probe.baseRail.asset}`);
    console.log(`             payTo=${probe.baseRail.payTo}`);
  } else {
    console.log("  Base rail  (none advertised)");
  }
  if (probe.baseMatchesExpected) {
    console.log(`  OK: /${id} still asks ${spec.atomicAmount} atomic USDC (${spec.listPriceUsd}) on exact Base rail to BIQ payTo. No payment was made.`);
  } else {
    ok = false;
    console.log(`  MISMATCH: ${probe.problems.join("; ")}`);
  }
  console.log("");
}
console.log(
  ok
    ? "Summary: 3/3 resources returned live HTTP 402 x402 v2 challenges matching the pinned exact/Base/USDC/payTo rail and prices. No payment was made."
    : "Summary: at least one challenge no longer matches the pinned rail/prices. Do NOT pay; update the pins deliberately.",
);
process.exitCode = ok ? 0 : 1;
