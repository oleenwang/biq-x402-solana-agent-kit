/**
 * The three Blockchain IQ resources this plugin exposes, their pinned list
 * prices on Base, their input schemas and tolerant-but-meaningful output
 * schemas.
 *
 * Shapes follow the live catalog at https://www.blockchainiq.co/api/x402/v1
 * (read 2026-12-17). Every object schema is `.passthrough()` so a new field
 * added by the seller is surfaced rather than silently dropped.
 */
import { z } from "zod";

export type BiqResourceId = "brief" | "stablecoins" | "event-risk";

export interface BiqResourceSpec {
  readonly id: BiqResourceId;
  readonly title: string;
  readonly path: `/${BiqResourceId}`;
  /** Human list price as printed in the catalog and the live 402 body. */
  readonly listPriceUsd: string;
  /** Exact atomic USDC amount (6 decimals) the 402 challenge must ask for. */
  readonly atomicAmount: string;
  readonly summary: string;
}

export const BIQ_RESOURCES = {
  brief: {
    id: "brief",
    title: "Market brief",
    path: "/brief",
    listPriceUsd: "$0.01",
    atomicAmount: "10000",
    summary:
      "Parameter-free crypto market brief: BTC, ETH, SOL and XRP with price, 24h/7d/30d moves and market-cap rank, scheduled events in the next 48 hours, and short risk flags derived from those figures.",
  },
  stablecoins: {
    id: "stablecoins",
    title: "Circle USDC and EURC snapshot",
    path: "/stablecoins",
    listPriceUsd: "$0.02",
    atomicAmount: "20000",
    summary:
      "Parameter-free snapshot of Circle USDC on Ethereum, Base and Arbitrum and EURC on Ethereum and Base: total supply, 1/7/30-day supply change, 7-day net issuance by minter class, mint/burn counts, paused flag, roles, blacklist counts and last control events.",
  },
  "event-risk": {
    id: "event-risk",
    title: "Event risk calendar",
    path: "/event-risk",
    listPriceUsd: "$0.05",
    atomicAmount: "50000",
    summary:
      "Scheduled market-moving events (US data releases, FOMC/ECB/BoJ decisions, Treasury auctions, dated crypto and regulatory milestones) for the next N days, each with importance 1-3 and an official source. Optional ?days=1..90 (default 7) and ?minImportance=1|2|3 (default 1).",
  },
} as const satisfies Record<BiqResourceId, BiqResourceSpec>;

/* -------------------------------------------------------------------------- */
/* Input schemas                                                              */
/* -------------------------------------------------------------------------- */

/**
 * `/brief` and `/stablecoins` take no parameters. `.strict()` rejects extra
 * model-supplied keys, so the model cannot smuggle a URL, recipient or amount
 * into a request: those are fixed in code.
 */
export const parameterFreeInputSchema = z.object({}).strict();

/** `/event-risk` narrowing parameters, as documented in the catalog. */
export const eventRiskInputSchema = z
  .object({
    days: z
      .number()
      .int()
      .min(1)
      .max(90)
      .default(7)
      .describe("Window length in days, 1-90. Default 7."),
    minImportance: z
      .union([z.literal(1), z.literal(2), z.literal(3)])
      .default(1)
      .describe("Lowest event importance to include: 1, 2 or 3. Default 1 (everything)."),
  })
  .strict();

export type EventRiskInput = z.infer<typeof eventRiskInputSchema>;

/** Build the query string for `/event-risk` from already-validated input. */
export function eventRiskQuery(input: EventRiskInput): string {
  const params = new URLSearchParams();
  params.set("days", String(input.days));
  params.set("minImportance", String(input.minImportance));
  return `?${params.toString()}`;
}

/* -------------------------------------------------------------------------- */
/* Output schemas                                                             */
/* -------------------------------------------------------------------------- */

const nullableNumber = z.number().nullable();

export const coinSchema = z
  .object({
    coinId: z.string(),
    symbol: z.string(),
    price: nullableNumber,
    change24h: nullableNumber,
    change7d: nullableNumber,
    change30d: nullableNumber,
    marketCapRank: z.number().nullable(),
    priceSource: z.string(),
  })
  .passthrough();

export const briefEventSchema = z
  .object({
    date: z.string(),
    time: z.string().nullable().optional(),
    title: z.string(),
    category: z.string(),
    importance: z.number().nullable().optional(),
  })
  .passthrough();

export const briefOutputSchema = z
  .object({
    source: z.string(),
    disclaimer: z.string().optional(),
    terms: z.string().optional(),
    flagCount: z.number().int().nonnegative(),
    eventCount: z.number().int().nonnegative(),
    data: z
      .object({
        asOf: z.string(),
        coins: z.array(coinSchema),
        events: z.array(briefEventSchema),
        flags: z.array(z.string()),
      })
      .passthrough(),
  })
  .passthrough();

export const stablecoinSupplyChangeSchema = z
  .object({
    d1: nullableNumber,
    d7: nullableNumber,
    d30: nullableNumber,
  })
  .passthrough();

export const netIssuanceSchema = z
  .object({
    cctpV1: nullableNumber,
    cctpV2: nullableNumber,
    gateway: nullableNumber,
    unlabelled: nullableNumber,
  })
  .passthrough();

export const blacklistSchema = z
  .object({
    current: z.number().nullable(),
    complete: z.boolean(),
    adds30d: z.number().nullable(),
    removes30d: z.number().nullable(),
  })
  .passthrough();

export const lastControlEventSchema = z
  .object({
    type: z.string(),
    block: z.number(),
    time: z.string(),
    tx: z.string(),
    subject: z.string(),
  })
  .passthrough();

export const stablecoinRowSchema = z
  .object({
    chain: z.string(),
    token: z.string(),
    contract: z.string(),
    asOfDay: z.string(),
    asOfBlock: z.number().nullable(),
    asOfTime: z.string(),
    totalSupply: nullableNumber,
    supplyChange: stablecoinSupplyChangeSchema,
    netIssuance7d: netIssuanceSchema,
    completeDays7d: z.number(),
    mints7d: z.number(),
    burns7d: z.number(),
    paused: z.boolean(),
    implementation: z.string(),
    lastUpgradeAt: z.string().nullable(),
    roles: z.record(z.any()),
    blacklist: blacklistSchema,
    lastControlEvent: lastControlEventSchema.nullable(),
    historyFrom: z.string(),
    openGaps: z.number(),
    refreshedAt: z.string(),
  })
  .passthrough();

export const stablecoinSupplyOutputSchema = z
  .object({
    source: z.string(),
    disclaimer: z.string().optional(),
    terms: z.string().optional(),
    count: z.number().int().nonnegative(),
    classes: z.string().optional(),
    data: z.array(stablecoinRowSchema),
  })
  .passthrough();

export const eventRiskEventSchema = z
  .object({
    id: z.string(),
    date: z.string(),
    time: z.string().nullable(),
    category: z.string(),
    region: z.string(),
    title: z.string(),
    importance: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    firm: z.boolean(),
    source: z.string(),
    sourceUrl: z.string(),
  })
  .passthrough();

export const eventRiskOutputSchema = z
  .object({
    source: z.string(),
    disclaimer: z.string().optional(),
    terms: z.string().optional(),
    count: z.number().int().nonnegative(),
    data: z
      .object({
        from: z.string(),
        days: z.number(),
        highImportance: z.number(),
        events: z.array(eventRiskEventSchema),
      })
      .passthrough(),
  })
  .passthrough();

export type BriefBody = z.infer<typeof briefOutputSchema>;
export type StablecoinSupplyBody = z.infer<typeof stablecoinSupplyOutputSchema>;
export type EventRiskBody = z.infer<typeof eventRiskOutputSchema>;

export interface BiqResourceBodyMap {
  brief: BriefBody;
  stablecoins: StablecoinSupplyBody;
  "event-risk": EventRiskBody;
}

export const BIQ_OUTPUT_SCHEMAS: { [K in BiqResourceId]: z.ZodType<BiqResourceBodyMap[K]> } = {
  brief: briefOutputSchema,
  stablecoins: stablecoinSupplyOutputSchema,
  "event-risk": eventRiskOutputSchema,
};
