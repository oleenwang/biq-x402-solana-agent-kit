/**
 * Offline end-to-end demo: a real SolanaAgentKit instance, the real plugin and
 * the real executeAction() runtime, talking to a localhost mock seller with a
 * throwaway random key and synthetic settlement hash. No internet, no funded
 * wallet, no USDC. Run in CI with `pnpm demo`.
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { SolanaAgentKit, executeAction, type Action, type BaseWallet } from "solana-agent-kit";
import { BIQ_ACTION_NAMES, BIQ_RESOURCES, createBiqResearchPlugin } from "../src/index.ts";
import { startBiqMockSeller } from "../fixtures/mock-seller.ts";

const throwawayKey = generatePrivateKey();
const payer = privateKeyToAccount(throwawayKey).address;
const dummySolanaWallet = {
  publicKey: { toBase58: () => "11111111111111111111111111111111" },
} as unknown as BaseWallet;
const newAgent = () => new SolanaAgentKit(dummySolanaWallet, "http://127.0.0.1:8899", {});

const mock = await startBiqMockSeller({ includeDecoyRails: true });
console.log("OFFLINE DEMO - localhost mock seller, throwaway key, synthetic settlement hashes. No real payment, no USDC.");
console.log(`Mock seller: ${mock.url}   payer (throwaway): ${payer}`);
console.log("");

try {
  const agent = newAgent().use(createBiqResearchPlugin({ privateKey: throwawayKey, baseUrl: mock.url }));
  console.log(`SolanaAgentKit.use(plugin) registered ${agent.actions.length} actions and ${Object.keys(agent.methods).length} methods.`);
  console.log("");

  const steps: Array<{ label: string; name: string; input: Record<string, unknown> }> = [
    { label: "market brief  $0.01", name: BIQ_ACTION_NAMES.brief, input: {} },
    { label: "event risk    $0.05", name: BIQ_ACTION_NAMES["event-risk"], input: { days: 3, minImportance: 2 } },
    { label: "stablecoins  $0.02", name: BIQ_ACTION_NAMES.stablecoins, input: {} },
  ];
  let succeeded = 0;
  for (const step of steps) {
    const before = mock.requests.length;
    const action = agent.actions.find((a) => a.name === step.name);
    if (!action) throw new Error(`missing action ${step.name}`);
    const result = (await executeAction(action as Action, agent, step.input)) as Record<string, any>;
    const pair = mock.requests.slice(before);
    if (result.status !== "success") {
      console.log(`[${step.label}] ${step.name} -> ERROR ${result.code ?? ""}: ${result.message}`);
      continue;
    }
    succeeded += 1;
    const signed = pair.length >= 2 ? Buffer.from(pair[1].paymentSignature ?? "", "base64").toString("utf8") : "";
    const value = signed ? (JSON.parse(signed).payload?.authorization?.value ?? "?") : "?";
    console.log(`[${step.label}] executeAction(${step.name}, ${JSON.stringify(step.input)})`);
    console.log(`  requests: ${pair.length} (unpaid 402 -> signed retry ${pair[1]?.url ?? "?"}); signed authorization value=${value} atomic USDC`);
    console.log(`  result: status=${result.status} resource=${result.resource} price=${result.priceUsd} listPriceAtomic=${result.listPriceAtomic}`);
    console.log(`  receipt: tx=${result.receipt.transaction} network=${result.receipt.network} success=${result.receipt.success} httpStatus=${result.receipt.httpStatus}`);
    if (result.resource === "brief") {
      console.log(`  data: source=${result.data.source} coins=${result.data.data.coins.length} events=${result.data.data.events.length} flags=${result.data.flagCount}`);
    } else if (result.resource === "event-risk") {
      console.log(`  data: source=${result.data.source} days=${result.data.data.days} events=${result.data.count} firm=${result.data.data.events[0]?.firm}`);
    } else {
      console.log(`  data: source=${result.data.source} rows=${result.data.count} first=${result.data.data[0].chain}/${result.data.data[0].token} supply=${result.data.data[0].totalSupply} paused=${result.data.data[0].paused}`);
    }
    console.log("");
  }

  // Same plugin with no key: refused locally, nothing sent, nothing paid.
  const savedKey = process.env.BIQ_PRIVATE_KEY;
  delete process.env.BIQ_PRIVATE_KEY;
  try {
    const keylessAgent = newAgent().use(createBiqResearchPlugin({ baseUrl: mock.url }));
    const before = mock.requests.length;
    const action = keylessAgent.actions.find((a) => a.name === BIQ_ACTION_NAMES.brief);
    const refusal = (await executeAction(action as Action, keylessAgent, {})) as Record<string, any>;
    console.log(`No-key guard: status=${refusal.status} code=${refusal.code ?? "?"} message="${String(refusal.message).slice(0, 90)}..."`);
    console.log(`  new requests made: ${mock.requests.length - before} (must be 0); nothing was paid.`);
    if (refusal.status !== "error" || mock.requests.length !== before) process.exitCode = 1;
  } finally {
    if (savedKey !== undefined) process.env.BIQ_PRIVATE_KEY = savedKey;
  }

  console.log("");
  console.log(`Offline demo ${succeeded === 3 ? "OK" : "FAILED"}: ${succeeded}/3 paid actions succeeded through the real SolanaAgentKit runtime against a localhost mock seller. No real USDC moved.`);
  if (succeeded !== 3) process.exitCode = 1;
  console.log(`Prices used (from pinned specs): ${Object.values(BIQ_RESOURCES).map((r) => `${r.id}=${r.listPriceUsd}`).join(", ")}. Mock total would be $0.08 if it were real; it is not.`);
} finally {
  await mock.close();
}
