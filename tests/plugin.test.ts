import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  SolanaAgentKit,
  createVercelAITools,
  executeAction,
  type Action,
  type BaseWallet,
} from "solana-agent-kit";
import {
  BIQ_ACTION_NAMES,
  BIQ_PLUGIN_NAME,
  BIQ_RESOURCES,
  BiqResearchPlugin,
  createBiqResearchPlugin,
  eventRiskInputSchema,
  parseBiqResourceBody,
} from "../src/index.ts";
import { startBiqMockSeller, startMockServer } from "../fixtures/mock-seller.ts";
import { MOCK_TX, baseRequirement, requiredHeader, decodeSignedHeader } from "../fixtures/x402-wire.ts";
import { sampleBodies, sampleBriefBody, sampleEventRiskBody, sampleStablecoinSupplyBody } from "../fixtures/samples.ts";
import { withoutBiqKey, withBiqKey } from "./support.ts";

// Throwaway random keys for the localhost mock only; never funded, never real.
const throwawayKey = generatePrivateKey();
const payer = privateKeyToAccount(throwawayKey).address;

/** Minimal BaseWallet stand-in. This plugin never signs with or sends from the Solana wallet. */
const dummySolanaWallet = {
  publicKey: { toBase58: () => "11111111111111111111111111111111" },
} as unknown as BaseWallet;

function newAgent(): SolanaAgentKit {
  // Localhost RPC URL: constructing SolanaAgentKit only creates a Connection object, no request is made.
  return new SolanaAgentKit(dummySolanaWallet, "http://127.0.0.1:8899", {});
}

async function runAction(agent: SolanaAgentKit, name: string, input: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const action = agent.actions.find((a) => a.name === name);
  assert.ok(action, `action ${name} must be registered on the agent`);
  return (await executeAction(action as Action, agent, input)) as Record<string, any>;
}

test("agent.use(plugin): the real SAK runtime registers 3 actions and 3 typed methods", () => {
  const plugin = createBiqResearchPlugin({ privateKey: throwawayKey });
  assert.equal(plugin.name, "blockchain-iq-x402");
  assert.equal(BIQ_PLUGIN_NAME, "blockchain-iq-x402");
  const agent = newAgent().use(plugin);

  assert.deepEqual(
    agent.actions.map((a) => a.name),
    ["BIQ_MARKET_BRIEF", "BIQ_STABLECOIN_SUPPLY", "BIQ_EVENT_RISK"],
  );
  assert.equal(agent.actions.length, 3);
  for (const action of agent.actions) {
    assert.equal(typeof action.description, "string");
    assert.ok(action.description.length > 80, "each action describes what it buys, the price and key requirement");
    assert.ok(action.similes.length >= 3, "similes help the model route natural-language requests");
    assert.ok(Array.isArray(action.examples) && Array.isArray(action.examples[0]));
    const example = action.examples[0][0];
    assert.equal(typeof example.explanation, "string");
    assert.equal(typeof example.input, "object");
    assert.equal(typeof example.output, "object");
    assert.equal(typeof action.schema.safeParse, "function", "schema is a real Zod schema");
    assert.equal(typeof action.handler, "function");
  }
  assert.equal(typeof agent.methods.biqMarketBrief, "function");
  assert.equal(typeof agent.methods.biqStablecoinSupply, "function");
  assert.equal(typeof agent.methods.biqEventRisk, "function");
  assert.equal("biqMarketBrief" in agent.methods, true);
  // No Solana transaction helpers / wallet signing were touched: only our three actions exist.
  assert.equal(agent.actions.some((a) => a.name === "BIQ_MARKET_BRIEF"), true);
});

test("using the same plugin (or another instance with the same name) twice is idempotent in SAK", () => {
  const plugin = createBiqResearchPlugin({ privateKey: throwawayKey });
  const agent = newAgent().use(plugin).use(plugin).use(createBiqResearchPlugin({ privateKey: throwawayKey }));
  assert.equal(agent.actions.length, 3, "SAK dedupes plugins by name; no duplicate actions are appended");
  assert.equal(typeof agent.methods.biqMarketBrief, "function");
});

test("the default exported plugin is a real SAK Plugin object and reads BIQ_PRIVATE_KEY lazily", (t) => {
  withoutBiqKey(t);
  assert.equal(BiqResearchPlugin.name, "blockchain-iq-x402");
  assert.equal(BiqResearchPlugin.actions.length, 3);
  assert.equal(typeof BiqResearchPlugin.initialize, "function");
  assert.equal(typeof BiqResearchPlugin.methods.biqEventRisk, "function");
  const agent = newAgent().use(BiqResearchPlugin);
  assert.equal(agent.actions.length, 3);

  // With no key configured, constructing and registering the plugin never throws...
  return (async () => {
    const mock = await startBiqMockSeller();
    t.after(mock.close);
    // ...but a paid call fails before any request when the env is still unset.
    const noKey = await runAction(agent, "BIQ_EVENT_RISK", {});
    assert.equal(noKey.status, "error");
    assert.match(String(noKey.message), /BIQ_PRIVATE_KEY is missing or malformed/);
    assert.equal(mock.requests.length, 0, "unconfigured env: nothing was sent");
  })();
});

test("executeAction success: each of the 3 actions pays its exact pinned price to BIQ payTo and returns data + receipt", async (t) => {
  withoutBiqKey(t);
  const mock = await startBiqMockSeller({ includeDecoyRails: true });
  t.after(mock.close);
  // Key supplied via env (not the factory), exercising the lazy env read for every call.
  withBiqKey(t, throwawayKey);
  const agent = newAgent().use(createBiqResearchPlugin({ baseUrl: mock.url }));

  const cases: Array<{ name: string; input: Record<string, unknown>; id: keyof typeof BIQ_RESOURCES; path: string; price: string; atomic: string; fixture: unknown }> = [
    { name: "BIQ_MARKET_BRIEF", input: {}, id: "brief", path: "/brief", price: "$0.01", atomic: "10000", fixture: sampleBriefBody },
    { name: "BIQ_STABLECOIN_SUPPLY", input: {}, id: "stablecoins", path: "/stablecoins", price: "$0.02", atomic: "20000", fixture: sampleStablecoinSupplyBody },
    { name: "BIQ_EVENT_RISK", input: {}, id: "event-risk", path: "/event-risk?days=7&minImportance=1", price: "$0.05", atomic: "50000", fixture: sampleEventRiskBody },
  ];
  let seen = 0;
  for (const c of cases) {
    const result = await runAction(agent, c.name, c.input);
    assert.equal(result.status, "success", `${c.name}: ${JSON.stringify(result).slice(0, 300)}`);
    assert.equal(result.resource, c.id);
    assert.equal(result.priceUsd, c.price);
    assert.equal(result.listPriceAtomic, c.atomic);
    assert.deepEqual(result.data, c.fixture);
    assert.deepEqual(result.receipt, {
      transaction: MOCK_TX,
      network: "eip155:8453",
      success: true,
      payer,
      httpStatus: 200,
    });
    assert.equal(result.receipt.transaction, MOCK_TX);
    assert.equal(typeof result.receipt.transaction, "string", "JSON-serialisable for SAK tool adapters");
    JSON.stringify(result);

    assert.equal(mock.requests.length, seen + 2, `${c.name}: one unpaid + one paid request`);
    assert.equal(mock.requests[seen].url, c.path);
    assert.equal(mock.requests[seen].paymentSignature, null, `${c.name}: first request is unpaid`);
    assert.equal(mock.requests[seen + 1].url, c.path);
    const signed = decodeSignedHeader(mock.requests[seen + 1].paymentSignature);
    assert.equal(signed.x402Version, 2);
    assert.equal(signed.accepted.network, "eip155:8453");
    assert.equal(signed.accepted.scheme, "exact");
    assert.equal(signed.accepted.amount, c.atomic, `${c.name}: the signed authorization is for exactly the pinned price`);
    assert.equal(signed.accepted.payTo.toLowerCase(), "0x617da9383fba67e86137bc4924b8b7e400fb7c9e");
    assert.equal(signed.payload.authorization.value, c.atomic);
    assert.equal(signed.payload.authorization.from.toLowerCase(), payer.toLowerCase());
    assert.equal(signed.payload.authorization.to.toLowerCase(), "0x617da9383fba67e86137bc4924b8b7e400fb7c9e");
    seen += 2;
  }
});

test("event-risk input: schema defaults, narrowing query and strict rejection of extra keys", async (t) => {
  assert.deepEqual(eventRiskInputSchema.parse({}), { days: 7, minImportance: 1 });
  assert.deepEqual(eventRiskInputSchema.parse({ days: 3, minImportance: 2 }), { days: 3, minImportance: 2 });
  for (const bad of [{ days: 0 }, { days: 91 }, { days: 1.5 }, { days: "7" }, { minImportance: 4 }, { minImportance: 0 }, { url: "https://evil.example" }, { amount: "1" }]) {
    assert.equal(eventRiskInputSchema.safeParse(bad).success, false, `must reject ${JSON.stringify(bad)}`);
  }

  const mock = await startBiqMockSeller();
  t.after(mock.close);
  const agent = newAgent().use(createBiqResearchPlugin({ privateKey: throwawayKey, baseUrl: mock.url }));
  const narrowed = await runAction(agent, "BIQ_EVENT_RISK", { days: 3, minImportance: 2 });
  assert.equal(narrowed.status, "success");
  assert.equal(narrowed.listPriceAtomic, "50000", "narrowing does not change the pinned price");
  assert.equal(mock.requests[0].url, "/event-risk?days=3&minImportance=2");
  assert.equal(mock.requests.length, 2);
  assert.equal(decodeSignedHeader(mock.requests[1].paymentSignature).payload.authorization.value, "50000");

  // Invalid inputs are rejected by SAK's executeAction before any handler/network request runs.
  const before = mock.requests.length;
  for (const bad of [{ days: 0 }, { days: 91 }, { minImportance: 4 }, { url: "https://evil.example" }, { days: 7, amount: "999999" }]) {
    const rejected = await runAction(agent, "BIQ_EVENT_RISK", bad);
    assert.equal(rejected.status, "error");
    assert.equal(rejected.code, "VALIDATION_ERROR");
    assert.equal(rejected.message, "Validation error");
  }
  for (const name of ["BIQ_MARKET_BRIEF", "BIQ_STABLECOIN_SUPPLY"]) {
    const rejected = await runAction(agent, name, { url: "https://evil.example/brief", amount: "999999" });
    assert.equal(rejected.status, "error");
    assert.equal(rejected.code, "VALIDATION_ERROR");
  }
  assert.equal(mock.requests.length, before, "invalid inputs never reach the network or the payer");
});

test("methods registered on agent.methods work directly and stay bound to their own plugin instance", async (t) => {
  const mockA = await startBiqMockSeller({ tx: `0x${"aa".repeat(32)}` });
  t.after(mockA.close);
  const mockB = await startBiqMockSeller({ tx: `0x${"bb".repeat(32)}` });
  t.after(mockB.close);
  const agentA = newAgent().use(createBiqResearchPlugin({ privateKey: throwawayKey, baseUrl: mockA.url }));
  const agentB = newAgent().use(createBiqResearchPlugin({ privateKey: throwawayKey, baseUrl: mockB.url }));

  const brief = await agentA.methods.biqMarketBrief();
  assert.equal(brief.resource, "brief");
  assert.deepEqual(brief.data, sampleBriefBody);
  assert.equal(brief.receipt.transaction, `0x${"aa".repeat(32)}`);
  assert.equal(mockA.requests.length, 2);
  assert.equal(mockB.requests.length, 0, "agent A's chunk must not use agent B's options");

  const stable = await agentB.methods.biqStablecoinSupply();
  assert.equal(stable.resource, "stablecoins");
  assert.deepEqual(stable.data, sampleStablecoinSupplyBody);
  assert.equal(stable.receipt.transaction, `0x${"bb".repeat(32)}`);
  assert.equal(mockB.requests.length, 2);
  assert.equal(mockA.requests.length, 2);

  const events = await agentB.methods.biqEventRisk({ days: 3, minImportance: 2 });
  assert.equal(events.resource, "event-risk");
  assert.equal(events.priceUsd, "$0.05");
  assert.equal(events.receipt.transaction, `0x${"bb".repeat(32)}`);
  assert.equal(mockB.requests.length, 4);
  assert.equal(mockB.requests[2].url, "/event-risk?days=3&minImportance=2");
});

test("no key configured: executeAction and direct methods fail with an error status, before any request", async (t) => {
  withoutBiqKey(t);
  const mock = await startBiqMockSeller();
  t.after(mock.close);
  const agent = newAgent().use(createBiqResearchPlugin({ baseUrl: mock.url }));

  for (const name of ["BIQ_MARKET_BRIEF", "BIQ_STABLECOIN_SUPPLY", "BIQ_EVENT_RISK"]) {
    const result = await runAction(agent, name, {});
    assert.equal(result.status, "error");
    assert.match(String(result.message), /BIQ_PRIVATE_KEY is missing or malformed/);
  }
  await assert.rejects(() => agent.methods.biqMarketBrief(), /BIQ_PRIVATE_KEY is missing or malformed/);
  await assert.rejects(() => agent.methods.biqStablecoinSupply(), /BIQ_PRIVATE_KEY is missing or malformed/);
  await assert.rejects(() => agent.methods.biqEventRisk(), /BIQ_PRIVATE_KEY is missing or malformed/);
  assert.equal(mock.requests.length, 0, "no unpaid probe and no paid retry may leave the process without a key");
});

test("a malformed 200 body becomes a BIQ_OUTPUT_INVALID tool error (no fabricated success)", async (t) => {
  const mock = await startBiqMockSeller({ bodies: { brief: { unexpected: "shape" } } });
  t.after(mock.close);
  const agent = newAgent().use(createBiqResearchPlugin({ privateKey: throwawayKey, baseUrl: mock.url }));
  const result = await runAction(agent, "BIQ_MARKET_BRIEF", {});
  assert.equal(result.status, "error");
  assert.equal(result.code, "BIQ_OUTPUT_INVALID");
  assert.match(String(result.message), /did not match the expected output schema/);
  assert.match(String(result.message), /payment may already have settled/);
  assert.equal(mock.requests.length, 2, "the invalid body was received on the paid retry");
});

test("output schemas accept all three catalog-shaped fixtures and reject structurally wrong bodies", () => {
  assert.deepEqual(parseBiqResourceBody("brief", sampleBriefBody), sampleBriefBody);
  assert.deepEqual(parseBiqResourceBody("stablecoins", sampleStablecoinSupplyBody), sampleStablecoinSupplyBody);
  assert.deepEqual(parseBiqResourceBody("event-risk", sampleEventRiskBody), sampleEventRiskBody);
  assert.equal(sampleBodies.brief, sampleBriefBody);

  const bad: Array<[keyof typeof BIQ_RESOURCES, unknown]> = [
    ["brief", null],
    ["brief", { source: "Blockchain IQ" }],
    ["brief", { ...sampleBriefBody, flagCount: "one" }],
    ["brief", { ...sampleBriefBody, data: { ...sampleBriefBody.data, coins: "not-an-array" } }],
    ["stablecoins", { ...sampleStablecoinSupplyBody, data: [{ chain: "base" }] }],
    ["event-risk", { ...sampleEventRiskBody, data: { ...sampleEventRiskBody.data, events: [{ id: "x" }] } }],
    ["event-risk", { ...sampleEventRiskBody, data: { ...sampleEventRiskBody.data, events: [{ ...sampleEventRiskBody.data.events[0], importance: 9 }] } }],
  ];
  for (const [resource, body] of bad) {
    assert.throws(
      () => parseBiqResourceBody(resource, body),
      (error: Error & { code?: string }) => error.code === "BIQ_OUTPUT_INVALID" && /did not match the expected output schema/.test(error.message),
      `${resource} should reject ${JSON.stringify(body)?.slice(0, 80)}`,
    );
  }
});

test("SAK's own tool adapters can consume the registered actions (createVercelAITools exposes 3 tools)", () => {
  const agent = newAgent().use(createBiqResearchPlugin({ privateKey: throwawayKey }));
  const tools = createVercelAITools(agent, agent.actions);
  assert.equal(Object.keys(tools).length, 3);
  const descriptions = Object.values(tools).map((tool) => String((tool as { description?: string }).description ?? ""));
  assert.equal(descriptions.every((text) => text.includes("Blockchain IQ")), true);
  assert.equal(descriptions.some((text) => text.includes("$0.01")), true);
  assert.equal(descriptions.some((text) => text.includes("$0.05")), true);
});

test("a wrong challenge on the plugin path (price changed to $0.04 for /brief) is refused before signing", async (t) => {
  // Even though $0.04 is under the $0.05 ceiling, it does not match /brief's pinned $0.01.
  const mock = await startMockServer((_req, res) => {
    res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ amount: "40000" })]) });
    res.end("{}");
  });
  t.after(mock.close);
  const agent = newAgent().use(createBiqResearchPlugin({ privateKey: throwawayKey, baseUrl: mock.url }));
  const result = await runAction(agent, "BIQ_MARKET_BRIEF", {});
  assert.equal(result.status, "error");
  assert.match(String(result.message), /filtered out by policies|maxAmountPerPayment|spendControls|No matching/i);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].paymentSignature, null);
});
