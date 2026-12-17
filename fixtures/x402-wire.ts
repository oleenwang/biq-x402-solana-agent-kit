/**
 * x402 v2 wire-format helpers for the offline mock seller only. No network,
 * no facilitator, no funded wallet: the test/demo client signs a challenge
 * with a throwaway random key, the localhost server accepts any signature.
 */
import { BASE_USDC, BIQ_BASE_NETWORK, BIQ_BASE_PAY_TO } from "../src/constants.ts";

/** Synthetic settlement hash used by the localhost mock (never a real tx). */
export const MOCK_TX = `0x${"ab".repeat(32)}`;

/** Unrelated address used to test allowlist refusals. */
export const OTHER_ADDRESS = "0x000000000000000000000000000000000000dEaD";

export interface Requirement {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: Record<string, unknown>;
}

/** A Base USDC rail in the shape Blockchain IQ advertised in its live 402 on 2026-12-17. */
export function baseRequirement(overrides: Partial<Requirement> = {}): Requirement {
  return {
    scheme: "exact",
    network: BIQ_BASE_NETWORK,
    amount: "10000",
    asset: BASE_USDC,
    payTo: BIQ_BASE_PAY_TO,
    maxTimeoutSeconds: 300,
    extra: { name: "USD Coin", version: "2" },
    ...overrides,
  };
}

/** Encode a v2 PAYMENT-REQUIRED header (base64 JSON), as a 402 seller would. */
export function requiredHeader(accepts: Requirement[], resourceUrl = "http://localhost/mock"): string {
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      error: "Payment required (offline mock seller)",
      resource: { url: resourceUrl, description: "offline test resource", mimeType: "application/json" },
      accepts,
    }),
    "utf8",
  ).toString("base64");
}

/** Encode a PAYMENT-RESPONSE receipt header (base64 JSON). */
export function receiptHeader(receipt: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(receipt), "utf8").toString("base64");
}

/** A successful settlement receipt in the shape Blockchain IQ / x402 v2 returns. */
export function successReceipt(
  transaction: string = MOCK_TX,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    success: true,
    payer: "0x0000000000000000000000000000000000000001",
    transaction,
    network: BIQ_BASE_NETWORK,
    ...overrides,
  };
}

/** Read the PAYMENT-SIGNATURE header sent by a client (base64 JSON in x402 v2). */
export function decodeSignedHeader(header: string | null): Record<string, any> {
  if (!header) throw new Error("expected a PAYMENT-SIGNATURE header");
  return JSON.parse(Buffer.from(header, "base64").toString("utf8")) as Record<string, any>;
}
