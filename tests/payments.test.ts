import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { ClientEvmSigner } from "@x402/evm";
import {
  BASE_USDC,
  BIQ_API_BASE_URL,
  BIQ_BASE_NETWORK,
  BIQ_BASE_PAY_TO,
  BIQ_DEFAULT_MAX_ATOMIC_PER_CALL,
  BIQ_DEFAULT_MAX_USD_PER_CALL,
  BIQ_PRIVATE_KEY_ENV,
  BIQ_RESOURCES,
  biqPaidGet,
  createBiqPaidFetch,
  decodePaymentResponse,
  resolveBiqSigner,
} from "../src/index.ts";
import {
  MOCK_TX,
  OTHER_ADDRESS,
  baseRequirement,
  decodeSignedHeader,
  receiptHeader,
  requiredHeader,
  successReceipt,
} from "../fixtures/x402-wire.ts";
import type { Requirement } from "../fixtures/x402-wire.ts";
import { startBiqMockSeller, startMockServer } from "../fixtures/mock-seller.ts";
import { sampleBriefBody } from "../fixtures/samples.ts";
import { withBiqKey, withoutBiqKey } from "./support.ts";

// Fresh random key per test run. It has never held funds and cannot move money.
const throwawayKey = generatePrivateKey();
const payer = privateKeyToAccount(throwawayKey).address;

test("constants pin exact USDC on Base, BIQ payTo and a $0.05 default ceiling", () => {
  assert.equal(BIQ_BASE_NETWORK, "eip155:8453");
  assert.equal(BIQ_API_BASE_URL, "https://www.blockchainiq.co/api/x402/v1");
  assert.equal(BIQ_BASE_PAY_TO.toLowerCase(), "0x617da9383fba67e86137bc4924b8b7e400fb7c9e");
  assert.equal(BASE_USDC.toLowerCase(), "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
  assert.equal(BIQ_DEFAULT_MAX_USD_PER_CALL, "$0.05");
  assert.equal(BIQ_DEFAULT_MAX_ATOMIC_PER_CALL, "50000");
  assert.equal(BIQ_PRIVATE_KEY_ENV, "BIQ_PRIVATE_KEY");
  // The three pinned list prices: /brief $0.01, /stablecoins $0.02, /event-risk $0.05.
  assert.deepEqual(
    Object.values(BIQ_RESOURCES).map((r) => [r.id, r.path, r.listPriceUsd, r.atomicAmount]),
    [
      ["brief", "/brief", "$0.01", "10000"],
      ["stablecoins", "/stablecoins", "$0.02", "20000"],
      ["event-risk", "/event-risk", "$0.05", "50000"],
    ],
  );
});

test("402 -> 200: signs the exact Base USDC challenge, retries once, returns body + receipt", async (t) => {
  // Decoy Solana and Polygon rails are advertised too; the client must still pick and sign only Base.
  const mock = await startBiqMockSeller({ includeDecoyRails: true });
  t.after(mock.close);

  const result = await biqPaidGet("/brief", { privateKey: throwawayKey, baseUrl: mock.url });

  assert.equal(mock.requests.length, 2, "one unpaid request + one paid retry");
  assert.equal(mock.requests[0].method, "GET");
  assert.equal(mock.requests[0].url, "/brief");
  assert.equal(mock.requests[0].paymentSignature, null, "first request must be unpaid");
  assert.equal(mock.requests[0].accept, "application/json");
  assert.match(mock.requests[1].paymentSignature ?? "", /^[A-Za-z0-9+/=]+$/);
  assert.equal(mock.requests[1].paymentSignature !== null, true, "the retry must carry PAYMENT-SIGNATURE");

  const signed = decodeSignedHeader(mock.requests[1].paymentSignature);
  assert.equal(signed.x402Version, 2);
  assert.equal(signed.accepted.scheme, "exact");
  assert.equal(signed.accepted.network, BIQ_BASE_NETWORK);
  assert.equal(signed.accepted.amount, "10000");
  assert.equal(signed.accepted.asset.toLowerCase(), BASE_USDC.toLowerCase());
  assert.equal(signed.accepted.payTo.toLowerCase(), BIQ_BASE_PAY_TO.toLowerCase());
  assert.equal(signed.payload.authorization.from.toLowerCase(), payer.toLowerCase());
  assert.equal(signed.payload.authorization.to.toLowerCase(), BIQ_BASE_PAY_TO.toLowerCase());
  assert.equal(signed.payload.authorization.value, "10000");
  assert.match(signed.payload.signature, /^0x[0-9a-fA-F]{130}$/, "a 65-byte EIP-712 signature is attached");

  assert.equal(result.path, "/brief");
  assert.equal(result.url, `${mock.url}/brief`);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, sampleBriefBody);
  assert.equal(result.payer, payer);
  assert.deepEqual(result.receipt, {
    transaction: MOCK_TX,
    network: BIQ_BASE_NETWORK,
    success: true,
    payer,
    httpStatus: 200,
  });
  assert.ok(result.paymentResponse, "raw PAYMENT-RESPONSE header is surfaced");
  assert.equal(decodePaymentResponse(result.paymentResponse).transaction, MOCK_TX);
});

test("createBiqPaidFetch reads BIQ_PRIVATE_KEY lazily and reports the pinned defaults", (t) => {
  withoutBiqKey(t);
  withBiqKey(t, throwawayKey);
  const client = createBiqPaidFetch();
  assert.equal(client.payer, payer);
  assert.equal(client.baseUrl, BIQ_API_BASE_URL);
  assert.equal(client.maxAmountPerPayment, BIQ_DEFAULT_MAX_USD_PER_CALL);
  assert.deepEqual(client.allowedPayTo, [BIQ_BASE_PAY_TO.toLowerCase()]);
  assert.equal(client.expectedAtomicAmount, null);
  assert.equal("signer" in client, false, "the raw signer object is not exposed on the client handle");
});

test("an injected x402 signer works without any private key in env", async (t) => {
  withoutBiqKey(t);
  const signer = privateKeyToAccount(generatePrivateKey()) as unknown as ClientEvmSigner;
  const resolved = resolveBiqSigner({ signer });
  assert.equal(resolved.payer, signer.address);
  const mock = await startBiqMockSeller();
  t.after(mock.close);
  const result = await biqPaidGet("/brief", { signer, baseUrl: mock.url });
  assert.equal(result.status, 200);
  assert.equal(result.receipt.payer, signer.address);
  const signed = decodeSignedHeader(mock.requests[1].paymentSignature);
  assert.equal(signed.payload.authorization.from.toLowerCase(), signer.address.toLowerCase());
});

test("a malformed injected signer address is refused before any request", () => {
  const bad = { address: "not-an-address", signTypedData: async () => "0x00" } as unknown as ClientEvmSigner;
  assert.throws(() => resolveBiqSigner({ signer: bad }), /malformed EVM address/);
});

test("missing or malformed BIQ_PRIVATE_KEY throws before any request and never echoes the value", async (t) => {
  withoutBiqKey(t);
  let calls = 0;
  const spy: typeof fetch = async () => {
    calls += 1;
    throw new Error("must not be called");
  };
  await assert.rejects(() => biqPaidGet("/brief", { fetchImpl: spy }), /BIQ_PRIVATE_KEY is missing or malformed/);
  const badKeys = ["0x1234", `0x${"zz".repeat(32)}`, `0x${"11".repeat(31)}`, `11${"11".repeat(32)}`];
  for (const bad of badKeys) {
    await assert.rejects(
      () => biqPaidGet("/brief", { privateKey: bad as `0x${string}`, fetchImpl: spy }),
      (error: Error) => {
        assert.match(error.message, /BIQ_PRIVATE_KEY is missing or malformed/);
        assert.match(error.message, /No request was sent and nothing was paid/);
        assert.equal(error.message.includes("zzzz"), false, "the supplied key value must never appear in an error");
        assert.equal((error as Error & { code?: string }).code, "BIQ_CONFIG_ERROR");
        return true;
      },
    );
  }
  assert.equal(calls, 0, "no request may leave the process without a valid key");
});

test("an empty BIQ_PRIVATE_KEY in env is treated as missing (no unpaid fallback)", async (t) => {
  withoutBiqKey(t);
  withBiqKey(t, "   ");
  let calls = 0;
  const spy: typeof fetch = async () => {
    calls += 1;
    throw new Error("must not be called");
  };
  await assert.rejects(() => biqPaidGet("/brief", { fetchImpl: spy }), /BIQ_PRIVATE_KEY is missing or malformed/);
  assert.equal(calls, 0);
});

test("paths that are not plain relative resource paths are rejected before any request", async () => {
  let calls = 0;
  const spy: typeof fetch = async () => {
    calls += 1;
    throw new Error("must not be called");
  };
  const badPaths = ["brief", "https://attacker.example/brief", "//attacker.example/brief", "/a\\b", "/brief\r\nX: y", "/br ief"];
  for (const path of badPaths) {
    await assert.rejects(() => biqPaidGet(path, { privateKey: throwawayKey, fetchImpl: spy }));
  }
  assert.equal(calls, 0);
});

test("a challenge above the $0.05 per-call ceiling is refused with nothing signed", async (t) => {
  // 50001 atomic USDC = $0.050001: one unit above the default ceiling.
  const mock = await startMockServer((_req, res) => {
    res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ amount: "50001" })]) });
    res.end("{}");
  });
  t.after(mock.close);
  await assert.rejects(
    () => biqPaidGet("/event-risk", { privateKey: throwawayKey, baseUrl: mock.url }),
    /maxAmountPerPayment|spendControls/i,
  );
  assert.equal(mock.requests.length, 1, "the client must not retry with a signed payment");
  assert.equal(mock.requests[0].paymentSignature, null);
});

test("exactly $0.05 is signable by default; a lower explicit ceiling refuses $0.02", async (t) => {
  const handler = (_req: unknown, res: import("node:http").ServerResponse, index: number) => {
    if (index === 0) {
      res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ amount: "50000" })]) });
      res.end("{}");
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "PAYMENT-RESPONSE": receiptHeader(successReceipt()) });
    res.end(JSON.stringify({ ok: true }));
  };
  const okMock = await startMockServer(handler);
  t.after(okMock.close);
  const ok = await biqPaidGet("/event-risk", { privateKey: throwawayKey, baseUrl: okMock.url });
  assert.equal(ok.status, 200);
  assert.equal(okMock.requests.length, 2);
  assert.equal(decodeSignedHeader(okMock.requests[1].paymentSignature).payload.authorization.value, "50000");

  const lowCapHandler = (_req: unknown, res: import("node:http").ServerResponse) => {
    res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ amount: "20000" })]) });
    res.end("{}");
  };
  const lowMock = await startMockServer(lowCapHandler);
  t.after(lowMock.close);
  await assert.rejects(
    () => biqPaidGet("/stablecoins", { privateKey: throwawayKey, baseUrl: lowMock.url, maxAmountPerPayment: "$0.01" }),
    /maxAmountPerPayment|spendControls/i,
  );
  assert.equal(lowMock.requests.length, 1);
  assert.equal(lowMock.requests[0].paymentSignature, null);
});

test("every wrong rail or changed term is refused before signing (scheme, network, asset, payTo, pinned amount)", async (t) => {
  const cases: Array<{ name: string; requirement: Requirement; options?: Record<string, unknown> }> = [
    { name: "wrong scheme", requirement: baseRequirement({ scheme: "upto" }) },
    { name: "wrong EVM network", requirement: baseRequirement({ network: "eip155:137" }) },
    { name: "Solana network", requirement: baseRequirement({ network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" }) },
    { name: "wrong asset (USDC.e)", requirement: baseRequirement({ asset: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174" }) },
    { name: "wrong payTo", requirement: baseRequirement({ payTo: OTHER_ADDRESS }) },
    { name: "pinned amount mismatch", requirement: baseRequirement({ amount: "20000" }), options: { expectedAtomicAmount: "10000" } },
  ];
  for (const c of cases) {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([c.requirement]) });
      res.end("{}");
    });
    t.after(mock.close);
    await assert.rejects(
      () => biqPaidGet("/brief", { privateKey: throwawayKey, baseUrl: mock.url, ...(c.options ?? {}) }),
      (error: unknown) => error instanceof Error,
      `case '${c.name}' must be refused`,
    );
    assert.equal(mock.requests.length, 1, `case '${c.name}' must not trigger a paid retry`);
    assert.equal(mock.requests[0].paymentSignature, null, `case '${c.name}' must not send a signature`);
  }
});

test("allowedPayTo is an explicit allowlist: the default refuses another recipient, a widened list permits it", async (t) => {
  const handler = (_req: unknown, res: import("node:http").ServerResponse, index: number) => {
    if (index === 0) {
      res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement({ payTo: OTHER_ADDRESS })]) });
      res.end("{}");
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "PAYMENT-RESPONSE": receiptHeader(successReceipt()) });
    res.end(JSON.stringify({ ok: true }));
  };
  const refused = await startMockServer(handler);
  t.after(refused.close);
  await assert.rejects(() => biqPaidGet("/brief", { privateKey: throwawayKey, baseUrl: refused.url }));
  assert.equal(refused.requests.length, 1);
  assert.equal(refused.requests[0].paymentSignature, null);

  const allowed = await startMockServer(handler);
  t.after(allowed.close);
  const ok = await biqPaidGet("/brief", { privateKey: throwawayKey, baseUrl: allowed.url, allowedPayTo: [OTHER_ADDRESS] });
  assert.equal(ok.status, 200);
  assert.equal(allowed.requests.length, 2);
  const signed = decodeSignedHeader(allowed.requests[1].paymentSignature);
  assert.equal(signed.payload.authorization.to.toLowerCase(), OTHER_ADDRESS.toLowerCase());
});

test("a 503 without a payment challenge is an unpaid error: one request, no signature, coded status", async (t) => {
  const mock = await startMockServer((_req, res) => {
    res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Stablecoin snapshot is stale; not charged." }));
  });
  t.after(mock.close);
  await assert.rejects(
    () => biqPaidGet("/stablecoins", { privateKey: throwawayKey, baseUrl: mock.url }),
    (error: Error & { code?: string; status?: number }) => {
      assert.match(error.message, /returned HTTP 503/);
      assert.match(error.message, /not charged/);
      assert.equal(error.code, "BIQ_HTTP_ERROR");
      assert.equal(error.status, 503);
      return true;
    },
  );
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].paymentSignature, null);
});

test("a receipt reporting success=false is rejected as BIQ_SETTLEMENT_FAILED", async (t) => {
  const mock = await startMockServer((_req, res, index) => {
    if (index === 0) {
      res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": requiredHeader([baseRequirement()]) });
      res.end("{}");
      return;
    }
    res.writeHead(200, {
      "content-type": "application/json",
      "PAYMENT-RESPONSE": receiptHeader(successReceipt(MOCK_TX, { success: false })),
    });
    res.end(JSON.stringify({ ok: true }));
  });
  t.after(mock.close);
  await assert.rejects(
    () => biqPaidGet("/brief", { privateKey: throwawayKey, baseUrl: mock.url }),
    (error: Error & { code?: string }) => {
      assert.match(error.message, /success=false/);
      assert.equal(error.code, "BIQ_SETTLEMENT_FAILED");
      return true;
    },
  );
  assert.equal(mock.requests.length, 2);
});

test("decodePaymentResponse tolerates missing, malformed and nested-settlement headers", () => {
  assert.deepEqual(decodePaymentResponse(null), { transaction: null, network: null, success: null });
  assert.deepEqual(decodePaymentResponse("not-base64-json"), { transaction: null, network: null, success: null });
  const flat = receiptHeader({ success: true, transaction: MOCK_TX, network: BIQ_BASE_NETWORK });
  assert.deepEqual(decodePaymentResponse(flat), { transaction: MOCK_TX, network: BIQ_BASE_NETWORK, success: true });
  const nested = receiptHeader({ settlement: { transaction: MOCK_TX }, network: BIQ_BASE_NETWORK });
  assert.equal(decodePaymentResponse(nested).transaction, MOCK_TX);
});

test("default return types are JSON-serialisable (no bigint/undefined-only fields leak into agent output)", async (t) => {
  const mock = await startBiqMockSeller();
  t.after(mock.close);
  const result = await biqPaidGet("/brief", { privateKey: throwawayKey, baseUrl: mock.url });
  const roundTrip = JSON.parse(JSON.stringify(result)) as typeof result;
  assert.equal(roundTrip.receipt.transaction, MOCK_TX);
  assert.equal(roundTrip.payer, payer);
});
