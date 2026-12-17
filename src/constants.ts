/**
 * Wire-level constants for the Blockchain IQ x402 API and the one rail this
 * plugin will ever sign for: exact USDC on Base mainnet (eip155:8453).
 *
 * Prices and the payTo address were read from live, unpaid HTTP 402 challenges
 * on 2026-12-17 and are re-checked on every paid call: a challenge that does
 * not match these values is refused before anything is signed.
 */

/** Catalog root. Tools append one of three fixed, hard-coded resource paths. */
export const BIQ_API_BASE_URL = "https://www.blockchainiq.co/api/x402/v1";

/** CAIP-2 network id for Base mainnet. */
export const BIQ_BASE_NETWORK = "eip155:8453" as const;

/** Native USDC on Base mainnet (6 decimals). */
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as const;

/** Blockchain IQ's Base payout address, as advertised in its live 402 challenge. */
export const BIQ_BASE_PAY_TO = "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e" as const;

/**
 * Default per-call ceiling in USD, enforced by the x402 client's spend
 * controls before it creates (signs) a payment payload. $0.05 is also the most
 * expensive catalog item this plugin exposes (`/event-risk`).
 */
export const BIQ_DEFAULT_MAX_USD_PER_CALL = "$0.05";

/** Atomic-USDC (6 decimal) equivalent of the default ceiling: 0.05 USDC. */
export const BIQ_DEFAULT_MAX_ATOMIC_PER_CALL = "50000";

/** Environment variable read lazily when no key/signer is passed explicitly. */
export const BIQ_PRIVATE_KEY_ENV = "BIQ_PRIVATE_KEY";
