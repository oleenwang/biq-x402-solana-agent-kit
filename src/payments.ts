/**
 * x402 v2 paid-GET client for Blockchain IQ, with guardrails that run before
 * anything is signed.
 *
 * Payment rail: EIP-3009 `transferWithAuthorization` of native USDC on Base
 * (eip155:8453). The payer wallet needs a little USDC on Base; the seller's
 * facilitator submits the authorization and pays the gas, so the payer does
 * not need ETH. No Solana wallet, SOL or SPL token is used by this module.
 */
import { ExactEvmScheme, type ClientEvmSigner } from "@x402/evm";
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { privateKeyToAccount } from "viem/accounts";
import {
  BASE_USDC,
  BIQ_API_BASE_URL,
  BIQ_BASE_NETWORK,
  BIQ_BASE_PAY_TO,
  BIQ_DEFAULT_MAX_USD_PER_CALL,
  BIQ_PRIVATE_KEY_ENV,
} from "./constants.ts";

/** Default timeout for one paid GET (unpaid challenge + signed retry). */
export const BIQ_DEFAULT_TIMEOUT_MS = 45_000;

export interface BiqPaymentOptions {
  /**
   * 0x-prefixed 32-byte EVM private key for a Base wallet. Defaults to
   * `process.env.BIQ_PRIVATE_KEY`. Never accepted from model input or action
   * arguments, never logged, never persisted by this library.
   */
  privateKey?: `0x${string}`;
  /**
   * Alternative to `privateKey`: any @x402/evm `ClientEvmSigner` (for example
   * a viem LocalAccount or a wallet adapter). When set, no private key is read.
   */
  signer?: ClientEvmSigner;
  /** Override fetch (tests, proxies). Defaults to globalThis.fetch. */
  fetchImpl?: typeof globalThis.fetch;
  /** Base URL override for tests/proxies. Defaults to BIQ_API_BASE_URL. */
  baseUrl?: string;
  /**
   * Maximum USD value one call may authorize, e.g. "$0.05" or 0.05. Enforced
   * by @x402/core spend controls before signing. Defaults to $0.05.
   */
  maxAmountPerPayment?: string | number;
  /**
   * Base USDC recipients this client will pay. Defaults to [BIQ_BASE_PAY_TO].
   * Any other recipient is refused before signing.
   */
  allowedPayTo?: readonly string[];
  /**
   * If set, only a challenge whose Base rail asks for exactly this atomic
   * USDC amount is signable. The plugin always sets this to the resource's
   * pinned list price, so an over- or under-charge is refused, not paid.
   */
  expectedAtomicAmount?: string;
  /** Timeout in ms for the whole paid GET. Defaults to 45 000. */
  timeoutMs?: number;
}

export interface BiqReceipt {
  /** Settlement transaction hash decoded from PAYMENT-RESPONSE, if present. */
  transaction: string | null;
  /** Network reported by the payment response, if present. */
  network: string | null;
  /** `success` flag from the payment response, if present. */
  success: boolean | null;
  /** Payer address derived locally from the configured signer (no secrets). */
  payer: `0x${string}`;
  /** HTTP status of the paid response (expected 200). */
  httpStatus: number;
}

export interface BiqPaidResponse<T = unknown> {
  path: string;
  url: string;
  status: number;
  /** Parsed JSON body returned by Blockchain IQ after payment settles. */
  data: T;
  /** Raw `PAYMENT-RESPONSE` header, if present. */
  paymentResponse: string | null;
  receipt: BiqReceipt;
  payer: `0x${string}`;
}

/** An Error that also carries a stable machine-readable `code` for SAK. */
export type BiqCodedError = Error & { code?: string; status?: number };

export function biqError(message: string, code: string, extra?: Record<string, unknown>): BiqCodedError {
  const error = new Error(message) as BiqCodedError & Record<string, unknown>;
  error.code = code;
  if (extra) Object.assign(error, extra);
  return error;
}

interface DecodedPaymentResponse {
  transaction: string | null;
  network: string | null;
  success: boolean | null;
}

/** Decode a base64 JSON PAYMENT-RESPONSE / X-PAYMENT-RESPONSE header. */
export function decodePaymentResponse(header: string | null | undefined): DecodedPaymentResponse {
  if (!header) return { transaction: null, network: null, success: null };
  try {
    const json = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as Record<string, unknown>;
    const nested = (json.settlement ?? {}) as Record<string, unknown>;
    const transaction =
      typeof json.transaction === "string"
        ? json.transaction
        : typeof nested.transaction === "string"
          ? nested.transaction
          : null;
    const network = typeof json.network === "string" ? json.network : null;
    const success = typeof json.success === "boolean" ? json.success : null;
    return { transaction, network, success };
  } catch {
    return { transaction: null, network: null, success: null };
  }
}

/**
 * Resolve the EVM signer without ever echoing key material in an error.
 * A supplied `signer` wins over `privateKey`, which wins over the env var.
 */
export function resolveBiqSigner(options: Pick<BiqPaymentOptions, "privateKey" | "signer"> = {}): {
  signer: ClientEvmSigner;
  payer: `0x${string}`;
} {
  if (options.signer) {
    const address = options.signer.address;
    if (typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
      throw biqError("The injected x402 signer has a malformed EVM address.", "BIQ_CONFIG_ERROR");
    }
    return { signer: options.signer, payer: address };
  }
  const rawKey = options.privateKey ?? process.env[BIQ_PRIVATE_KEY_ENV];
  const pk = typeof rawKey === "string" ? rawKey.trim() : rawKey;
  if (typeof pk !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(pk)) {
    throw biqError(
      `${BIQ_PRIVATE_KEY_ENV} is missing or malformed. Set it to a 0x-prefixed 32-byte EVM private key for a Base wallet that holds a little USDC, or construct the plugin with an x402 signer. No request was sent and nothing was paid. Never commit the key.`,
      "BIQ_CONFIG_ERROR",
    );
  }
  const account = privateKeyToAccount(pk as `0x${string}`);
  return { signer: account as ClientEvmSigner, payer: account.address };
}

/**
 * Build the configured x402 client + payment-wrapped fetch.
 *
 * Defense in depth, all enforced inside the x402 client before it signs:
 *  1. spend control: max USD value per payment (default $0.05);
 *  2. policy filter: only `exact` on Base, only native Base USDC, only
 *     allowlisted payTo addresses, and (when provided) only the exact pinned
 *     atomic amount;
 *  3. only the Base network is registered, so no other chain/SVM rail can be
 *     selected even if the seller advertises several.
 */
export function createBiqPaidFetch(options: BiqPaymentOptions = {}) {
  const { signer, payer } = resolveBiqSigner(options);
  const allowedPayTo = (options.allowedPayTo ?? [BIQ_BASE_PAY_TO]).map((a) => a.toLowerCase());
  if (allowedPayTo.length === 0) {
    throw biqError("allowedPayTo must contain at least one Base address.", "BIQ_CONFIG_ERROR");
  }
  for (const address of allowedPayTo) {
    if (!/^0x[0-9a-f]{40}$/.test(address)) {
      throw biqError(`allowedPayTo contains a malformed EVM address: ${address}`, "BIQ_CONFIG_ERROR");
    }
  }
  const maxAmountPerPayment = options.maxAmountPerPayment ?? BIQ_DEFAULT_MAX_USD_PER_CALL;
  const expectedAtomicAmount = options.expectedAtomicAmount;
  if (expectedAtomicAmount !== undefined && !/^\d+$/.test(expectedAtomicAmount)) {
    throw biqError("expectedAtomicAmount must be a non-negative integer string of atomic USDC units.", "BIQ_CONFIG_ERROR");
  }
  const baseUrl = options.baseUrl ?? BIQ_API_BASE_URL;
  let parsedBase: URL;
  try {
    parsedBase = new URL(baseUrl);
  } catch {
    throw biqError("baseUrl is not a valid absolute URL.", "BIQ_CONFIG_ERROR");
  }
  if (parsedBase.protocol !== "https:" && parsedBase.protocol !== "http:") {
    throw biqError("baseUrl must use http(s).", "BIQ_CONFIG_ERROR");
  }

  const client = new x402Client()
    .register(BIQ_BASE_NETWORK, new ExactEvmScheme(signer))
    .setSpendControls({ maxAmountPerPayment })
    .registerPolicy((_version, requirements) =>
      requirements.filter(
        (r) =>
          r.scheme === "exact" &&
          r.network === BIQ_BASE_NETWORK &&
          typeof r.asset === "string" &&
          r.asset.toLowerCase() === BASE_USDC.toLowerCase() &&
          typeof r.payTo === "string" &&
          allowedPayTo.includes(r.payTo.toLowerCase()) &&
          (expectedAtomicAmount === undefined || String(r.amount) === expectedAtomicAmount),
      ),
    );
  const baseFetch = options.fetchImpl ?? globalThis.fetch;
  const fetchWithPayment = wrapFetchWithPayment(baseFetch, client);
  return {
    payer,
    fetchWithPayment,
    baseUrl,
    allowedPayTo,
    maxAmountPerPayment,
    expectedAtomicAmount: expectedAtomicAmount ?? null,
  };
}

/**
 * GET one Blockchain IQ resource, paying the x402 v2 challenge in USDC on
 * Base. The key/signer is resolved before any network request: without one
 * this throws and no HTTP request leaves the process.
 *
 * @param path resource path relative to the catalog, e.g. "/brief" or
 *             "/event-risk?days=3&minImportance=2"
 */
export async function biqPaidGet<T = unknown>(
  path: string,
  options: BiqPaymentOptions = {},
): Promise<BiqPaidResponse<T>> {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("://") || path.includes("\\")) {
    throw biqError("path must be a relative '/...' resource path (no scheme, host or backslashes).", "BIQ_CONFIG_ERROR");
  }
  if (/[\s\u0000-\u001f]/.test(path)) {
    throw biqError("path must not contain whitespace or control characters.", "BIQ_CONFIG_ERROR");
  }
  const { payer, fetchWithPayment, baseUrl, expectedAtomicAmount } = createBiqPaidFetch(options);
  const url = baseUrl.replace(/\/+$/, "") + path;
  const timeoutMs = options.timeoutMs ?? BIQ_DEFAULT_TIMEOUT_MS;
  const response = await fetchWithPayment(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    throw biqError(
      `Blockchain IQ ${path} returned HTTP ${response.status}: ${text.slice(0, 500)}`,
      "BIQ_HTTP_ERROR",
      { status: response.status },
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text.slice(0, 2000) };
  }
  const header =
    response.headers.get("payment-response") ??
    response.headers.get("x-payment-response") ??
    response.headers.get("PAYMENT-RESPONSE");
  const decoded = decodePaymentResponse(header);
  if (decoded.success === false) {
    throw biqError(
      `Blockchain IQ ${path} returned HTTP ${response.status}, but the x402 settlement receipt reports success=false.`,
      "BIQ_SETTLEMENT_FAILED",
      { status: response.status },
    );
  }
  return {
    path,
    url,
    status: response.status,
    data: data as T,
    paymentResponse: header,
    payer,
    receipt: {
      transaction: decoded.transaction,
      network: decoded.network,
      success: decoded.success,
      payer,
      httpStatus: response.status,
    },
  };
}
