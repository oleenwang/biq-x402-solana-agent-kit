/**
 * Free, unpaid capability probe: reads a live x402 402 challenge and checks
 * that its Base rail still matches the prices and payTo pinned in this repo.
 * This module never reads a private key, never signs and never sends a
 * PAYMENT-SIGNATURE header. It is always safe to call.
 */
import {
  BASE_USDC,
  BIQ_API_BASE_URL,
  BIQ_BASE_NETWORK,
  BIQ_BASE_PAY_TO,
} from "./constants.ts";
import { BIQ_RESOURCES, type BiqResourceId } from "./resources.ts";

export interface BiqRail {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  extra?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface BiqProbeResult {
  resource: BiqResourceId;
  url: string;
  status: number;
  x402Version: number | null;
  accepts: BiqRail[];
  /** The exact-on-Base rail advertised by the live challenge, if any. */
  baseRail: BiqRail | null;
  /** True only when the challenge is a v2 402 whose Base rail matches the pinned values. */
  baseMatchesExpected: boolean;
  problems: string[];
  /** Seller's JSON body (typically `{ error, catalog, price }`), when parseable. */
  body: Record<string, unknown> | null;
}

export function isBiqResourceId(value: unknown): value is BiqResourceId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(BIQ_RESOURCES, value);
}

/** Get the x402 402 challenge for one resource without paying. */
export async function probeBiqResource(
  resource: BiqResourceId,
  options: { baseUrl?: string; fetchImpl?: typeof globalThis.fetch; timeoutMs?: number } = {},
): Promise<BiqProbeResult> {
  if (!isBiqResourceId(resource)) {
    throw new Error(`Unknown Blockchain IQ resource '${String(resource)}'. Expected one of: ${Object.keys(BIQ_RESOURCES).join(", ")}.`);
  }
  const spec = BIQ_RESOURCES[resource];
  const baseUrl = options.baseUrl ?? BIQ_API_BASE_URL;
  const url = baseUrl.replace(/\/+$/, "") + spec.path;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  // Plain unpaid GET: no authorization, no cookie, no payment header.
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
  });
  const text = await response.text();
  let body: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    body = null;
  }
  const header = response.headers.get("payment-required") ?? response.headers.get("x-payment-required");
  let challenge: Record<string, unknown> | null = null;
  if (header) {
    try {
      challenge = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as Record<string, unknown>;
    } catch {
      challenge = null;
    }
  }
  const accepts = Array.isArray(challenge?.accepts) ? (challenge?.accepts as BiqRail[]) : [];
  const problems: string[] = [];
  if (response.status !== 402) problems.push(`expected HTTP 402, got ${response.status}`);
  if (!challenge) problems.push("missing or undecodable PAYMENT-REQUIRED header");
  if (challenge && challenge.x402Version !== 2) problems.push(`expected x402Version 2, got ${String(challenge.x402Version)}`);
  const baseRail = accepts.find((r) => r && r.network === BIQ_BASE_NETWORK && String(r.scheme).toLowerCase() === "exact") ?? null;
  if (!baseRail) {
    problems.push("no exact rail on Base (eip155:8453) advertised");
  } else {
    if (baseRail.scheme !== "exact") problems.push(`scheme changed: ${String(baseRail.scheme)}`);
    if (baseRail.network !== BIQ_BASE_NETWORK) problems.push(`network changed: ${String(baseRail.network)}`);
    if (String(baseRail.amount) !== spec.atomicAmount) {
      problems.push(`amount changed for /${resource}: expected ${spec.atomicAmount} atomic USDC, challenge asks ${String(baseRail.amount)}`);
    }
    if (typeof baseRail.asset !== "string" || baseRail.asset.toLowerCase() !== BASE_USDC.toLowerCase()) {
      problems.push(`asset changed: ${String(baseRail.asset)}`);
    }
    if (typeof baseRail.payTo !== "string" || baseRail.payTo.toLowerCase() !== BIQ_BASE_PAY_TO.toLowerCase()) {
      problems.push(`payTo changed: ${String(baseRail.payTo)}`);
    }
  }
  return {
    resource,
    url,
    status: response.status,
    x402Version: typeof challenge?.x402Version === "number" ? challenge.x402Version : null,
    accepts,
    baseRail,
    baseMatchesExpected: problems.length === 0,
    problems,
    body,
  };
}
