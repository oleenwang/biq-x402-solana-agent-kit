import { test } from "node:test";
import assert from "node:assert/strict";
import { BIQ_RESOURCES, isBiqResourceId, probeBiqResource } from "../src/index.ts";
import { startBiqMockSeller, startMockServer } from "../fixtures/mock-seller.ts";
import { OTHER_ADDRESS, baseRequirement, requiredHeader } from "../fixtures/x402-wire.ts";
import { withoutBiqKey } from "./support.ts";

test("free probe reads all three 402 challenges and confirms the pinned Base prices", async (t) => {
  withoutBiqKey(t);
  const mock = await startBiqMockSeller({ includeDecoyRails: true });
  t.after(mock.close);
  const expected = { brief: "10000", stablecoins: "20000", "event-risk": "50000" } as const;
  for (const [id, amount] of Object.entries(expected)) {
    const probe = await probeBiqResource(id as keyof typeof expected, { baseUrl: mock.url });
    assert.equal(probe.resource, id);
    assert.equal(probe.status, 402);
    assert.equal(probe.x402Version, 2);
    assert.equal(probe.baseMatchesExpected, true, `problems: ${probe.problems.join("; ")}`);
    assert.deepEqual(probe.problems, []);
    assert.equal(probe.baseRail?.amount, amount);
    assert.equal(probe.baseRail?.network, "eip155:8453");
    assert.equal(probe.baseRail?.scheme, "exact");
    assert.equal(probe.accepts.length, 3, "Solana and Polygon decoy rails are reported but do not affect the Base check");
    assert.equal(probe.url, `${mock.url}${BIQ_RESOURCES[id as keyof typeof expected].path}`);
    assert.equal(probe.body?.price, BIQ_RESOURCES[id as keyof typeof expected].listPriceUsd);
  }
  assert.equal(mock.requests.length, 3, "exactly one unpaid GET per resource");
  for (const request of mock.requests) {
    assert.equal(request.method, "GET");
    assert.equal(request.paymentSignature, null, "probe must never send a payment signature");
    assert.equal(request.accept, "application/json");
  }
});

test("probe correctly flags a changed amount, wrong payTo, missing Base rail and non-402 status", async (t) => {
  const scenarios: Array<{ name: string; handler: Parameters<typeof startMockServer>[0]; expect: RegExp }> = [
    {
      name: "amount changed",
      handler: (_req, res) => {
        res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ amount: "50001" })]) });
        res.end("{}");
      },
      expect: /amount changed for \/brief: expected 10000 atomic USDC, challenge asks 50001/,
    },
    {
      name: "payTo changed",
      handler: (_req, res) => {
        res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ payTo: OTHER_ADDRESS })]) });
        res.end("{}");
      },
      expect: /payTo changed/,
    },
    {
      name: "asset changed",
      handler: (_req, res) => {
        res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ asset: OTHER_ADDRESS })]) });
        res.end("{}");
      },
      expect: /asset changed/,
    },
    {
      name: "no Base rail",
      handler: (_req, res) => {
        res.writeHead(402, {
          "content-type": "application/json",
          "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ network: "eip155:137" })]),
        });
        res.end("{}");
      },
      expect: /no exact rail on Base/,
    },
    {
      name: "not a 402",
      handler: (_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ free: true }));
      },
      expect: /expected HTTP 402, got 200/,
    },
  ];
  for (const scenario of scenarios) {
    const mock = await startMockServer(scenario.handler);
    t.after(mock.close);
    const probe = await probeBiqResource("brief", { baseUrl: mock.url });
    assert.equal(probe.baseMatchesExpected, false, `${scenario.name}: must not look safe`);
    assert.match(probe.problems.join(" | "), scenario.expect, scenario.name);
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0].paymentSignature, null, `${scenario.name}: probe remains unpaid`);
  }
});

test("isBiqResourceId accepts only the three catalog ids; probe rejects anything else", async () => {
  assert.equal(isBiqResourceId("brief"), true);
  assert.equal(isBiqResourceId("stablecoins"), true);
  assert.equal(isBiqResourceId("event-risk"), true);
  assert.equal(isBiqResourceId("https://evil.example/"), false);
  assert.equal(isBiqResourceId("__proto__"), false);
  await assert.rejects(() => probeBiqResource("event-risk?days=90" as never), /Unknown Blockchain IQ resource/);
});
