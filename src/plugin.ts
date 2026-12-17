/**
 * The Solana Agent Kit plugin object.
 *
 * Real SAK v2 surface (verified against solana-agent-kit@2.0.10 dist types and
 * the sendaifun/solana-agent-kit v2 plugin sources):
 *   Plugin = { name, methods: Record<string, any>, actions: Action[], initialize(agent) }
 *   Action = { name, similes, description, examples: ActionExample[][], schema: z.ZodType, handler(agent, input) }
 *   agent.use(plugin) registers methods and appends actions; executeAction()
 *   validates input with action.schema, calls action.handler and wraps the
 *   result as { status: "success", ...result } or { status: "error", message, code }.
 *
 * This file exposes three paid actions + three matching methods. All payment
 * configuration (key/signer, base URL, caps) is closed over per plugin
 * instance by the factory - never accepted from the model or action input.
 */
import type { Action, Plugin, SolanaAgentKit } from "solana-agent-kit";
import { biqError, biqPaidGet, type BiqPaymentOptions, type BiqReceipt } from "./payments.ts";
import {
  BIQ_OUTPUT_SCHEMAS,
  BIQ_RESOURCES,
  eventRiskInputSchema,
  eventRiskQuery,
  parameterFreeInputSchema,
  type BiqResourceBodyMap,
  type BiqResourceId,
  type EventRiskInput,
} from "./resources.ts";

/** Payment options for the plugin. The pinned per-resource amount is always set by this module. */
export type BiqResearchPluginOptions = Omit<BiqPaymentOptions, "expectedAtomicAmount">;

/** What a successful tool call returns to the agent (SAK adds `status: "success"`). */
export type BiqToolResult<K extends BiqResourceId = BiqResourceId> = {
  /** Which Blockchain IQ resource was purchased. */
  resource: K;
  /** List price charged for this call, as printed in the catalog. */
  priceUsd: string;
  /** Exact atomic USDC amount (6 decimals) the challenge was required to ask for. */
  listPriceAtomic: string;
  /** The seller's JSON body, shape-checked against this resource's output schema. */
  data: BiqResourceBodyMap[K];
  /** Payment / settlement receipt decoded from PAYMENT-RESPONSE, with the locally derived payer. */
  receipt: BiqReceipt;
};

export type BiqMarketBriefResult = BiqToolResult<"brief">;
export type BiqStablecoinSupplyResult = BiqToolResult<"stablecoins">;
export type BiqEventRiskResult = BiqToolResult<"event-risk">;

/** Methods registered on `agent.methods` by `agent.use(BiqResearchPlugin)`. */
export type BiqResearchMethods = {
  /** GET /brief - $0.01 USDC on Base. Parameters: none. */
  biqMarketBrief(): Promise<BiqMarketBriefResult>;
  /** GET /stablecoins - $0.02 USDC on Base. Parameters: none. */
  biqStablecoinSupply(): Promise<BiqStablecoinSupplyResult>;
  /** GET /event-risk - $0.05 USDC on Base. Optional `{ days: 1..90, minImportance: 1|2|3 }`. */
  biqEventRisk(input?: Partial<EventRiskInput>): Promise<BiqEventRiskResult>;
};

export type BiqResearchPlugin = Plugin & {
  name: "blockchain-iq-x402";
  methods: BiqResearchMethods;
  actions: Action[];
};

/** Plugin name as registered in SAK's internal plugin map (`agent.use` dedupes by this). */
export const BIQ_PLUGIN_NAME = "blockchain-iq-x402" as const;

/** Action names exposed to SAK tool adapters (Vercel AI SDK, LangChain, OpenAI Agents). */
export const BIQ_ACTION_NAMES = {
  brief: "BIQ_MARKET_BRIEF",
  stablecoins: "BIQ_STABLECOIN_SUPPLY",
  "event-risk": "BIQ_EVENT_RISK",
} as const satisfies Record<BiqResourceId, string>;

/** Validate the seller's JSON body against the resource's output schema. */
export function parseBiqResourceBody<K extends BiqResourceId>(
  resource: K,
  body: unknown,
): BiqResourceBodyMap[K] {
  const schema = BIQ_OUTPUT_SCHEMAS[resource];
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw biqError(
      `Blockchain IQ /${resource} returned HTTP 200 but the body did not match the expected output schema (${issues}). The paid response could not be used; the payment may already have settled.`,
      "BIQ_OUTPUT_INVALID",
    );
  }
  return parsed.data as BiqResourceBodyMap[K];
}

/**
 * Buy one Blockchain IQ resource through the x402 client and return its body
 * with the settlement receipt. This is the single code path shared by the
 * plugin's actions, its methods and the CLI scripts.
 */
export async function callBiqResource<K extends BiqResourceId>(
  resource: K,
  options: BiqResearchPluginOptions = {},
  input: unknown = {},
): Promise<BiqToolResult<K>> {
  if (typeof resource !== "string" || !Object.prototype.hasOwnProperty.call(BIQ_RESOURCES, resource)) {
    throw biqError(`Unknown Blockchain IQ resource '${String(resource)}'.`, "BIQ_CONFIG_ERROR");
  }
  const spec = BIQ_RESOURCES[resource];
  let path: string = spec.path;
  if (resource === "event-risk") {
    const parsedInput = eventRiskInputSchema.parse(input ?? {});
    path = `${spec.path}${eventRiskQuery(parsedInput)}`;
  } else {
    // Parameter-free: reject anything the model might try to add (URL, amount, address...).
    parameterFreeInputSchema.parse(input ?? {});
  }
  const paid = await biqPaidGet<unknown>(path, {
    ...options,
    // Exact-price pin: a 402 asking for anything other than the pinned list price is refused before signing.
    expectedAtomicAmount: spec.atomicAmount,
  });
  const data = parseBiqResourceBody(resource, paid.data);
  return {
    resource,
    priceUsd: spec.listPriceUsd,
    listPriceAtomic: spec.atomicAmount,
    data,
    receipt: paid.receipt,
  };
}

const EXAMPLE_TX = `0x${"12".repeat(32)}`;
const EXAMPLE_PAYER = "0x0000000000000000000000000000000000000001";

function marketBriefAction(options: BiqResearchPluginOptions): Action {
  return {
    name: BIQ_ACTION_NAMES.brief,
    similes: [
      "blockchain iq market brief",
      "get a crypto market brief",
      "buy biq market brief with x402",
      "solana market research brief",
      "btc eth sol xrp 24h brief",
    ],
    description:
      "Buy Blockchain IQ's parameter-free crypto market brief for $0.01 USDC on Base via x402. Returns BTC, ETH, SOL and XRP with price, 24h/7d/30d moves and market-cap rank, scheduled events in the next 48h, short risk flags, and the settlement receipt. Paid per call from the configured Base wallet; refuses to sign if the live 402 challenge does not match the pinned exact/Base/USDC/payTo rail and price. Fails without paying when no key or signer is configured. Takes no parameters.",
    examples: [
      [
        {
          input: {},
          output: {
            status: "success",
            resource: "brief",
            priceUsd: "$0.01",
            listPriceAtomic: "10000",
            data: {
              source: "Blockchain IQ",
              flagCount: 1,
              eventCount: 1,
              data: {
                asOf: "2026-12-17T08:00:00.000Z",
                coins: [
                  {
                    coinId: "solana",
                    symbol: "sol",
                    price: 54.1,
                    change24h: -3.3,
                    change7d: -14.2,
                    change30d: -25.4,
                    marketCapRank: 7,
                    priceSource: "biq",
                  },
                ],
                events: [
                  { date: "2026-12-17", time: "08:30", title: "US retail sales", category: "Macro", importance: 2 },
                ],
                flags: ["1 high-importance event in the next 48h"],
              },
            },
            receipt: { transaction: EXAMPLE_TX, network: "eip155:8453", success: true, payer: EXAMPLE_PAYER, httpStatus: 200 },
          },
          explanation: "Illustrative shape only: one $0.01 paid brief, settled on Base, returned to the agent.",
        },
      ],
    ],
    schema: parameterFreeInputSchema,
    handler: async (_agent: SolanaAgentKit, input: Record<string, any>) =>
      (await callBiqResource("brief", options, input)) as unknown as Record<string, any>,
  };
}

function stablecoinSupplyAction(options: BiqResearchPluginOptions): Action {
  return {
    name: BIQ_ACTION_NAMES.stablecoins,
    similes: [
      "blockchain iq stablecoin supply",
      "usdc eurc supply snapshot",
      "circle usdc supply change",
      "stablecoin issuance and blacklist report",
      "buy biq stablecoins data",
    ],
    description:
      "Buy Blockchain IQ's parameter-free Circle USDC/EURC supply snapshot for $0.02 USDC on Base via x402. Returns USDC on Ethereum, Base and Arbitrum and EURC on Ethereum and Base: total supply, 1/7/30-day supply change, 7-day net issuance by minter class, mint/burn counts, paused flag, implementation, roles, blacklist counts and last control event, plus the settlement receipt. Paid per call from the configured Base wallet with the same exact-rail and price pin as the other tools. Fails without paying when no key or signer is configured. Takes no parameters.",
    examples: [
      [
        {
          input: {},
          output: {
            status: "success",
            resource: "stablecoins",
            priceUsd: "$0.02",
            listPriceAtomic: "20000",
            data: {
              source: "Blockchain IQ",
              count: 1,
              data: [
                {
                  chain: "base",
                  token: "USDC",
                  totalSupply: 4400000000,
                  supplyChange: { d1: 1200000, d7: -1500000, d30: 3000000 },
                  netIssuance7d: { cctpV1: 1000000, cctpV2: 500000, gateway: 200000, unlabelled: -3200000 },
                  paused: false,
                  mints7d: 28000,
                  burns7d: 20000,
                },
              ],
            },
            receipt: { transaction: EXAMPLE_TX, network: "eip155:8453", success: true, payer: EXAMPLE_PAYER, httpStatus: 200 },
          },
          explanation: "Illustrative shape only: one $0.02 paid snapshot of stablecoin supply on Base and other chains.",
        },
      ],
    ],
    schema: parameterFreeInputSchema,
    handler: async (_agent: SolanaAgentKit, input: Record<string, any>) =>
      (await callBiqResource("stablecoins", options, input)) as unknown as Record<string, any>,
  };
}

function eventRiskAction(options: BiqResearchPluginOptions): Action {
  return {
    name: BIQ_ACTION_NAMES["event-risk"],
    similes: [
      "blockchain iq event risk",
      "macro event calendar",
      "upcoming fomc cpi treasury auctions",
      "what market events are coming up",
      "buy biq event risk data",
    ],
    description:
      "Buy Blockchain IQ's scheduled market-moving event calendar for $0.05 USDC on Base via x402. Returns US data releases, FOMC/ECB/BoJ decisions, Treasury auctions and dated crypto/regulatory milestones for the next N days (optional days 1-90, default 7; optional minImportance 1|2|3, default 1), each with importance and official source, plus the settlement receipt. Paid per call from the configured Base wallet; the live 402 challenge must match the pinned exact/Base/USDC/payTo rail and $0.05 price or nothing is signed. Fails without paying when no key or signer is configured.",
    examples: [
      [
        {
          input: { days: 7, minImportance: 2 },
          output: {
            status: "success",
            resource: "event-risk",
            priceUsd: "$0.05",
            listPriceAtomic: "50000",
            data: {
              source: "Blockchain IQ",
              count: 1,
              data: {
                from: "2026-12-17",
                days: 7,
                highImportance: 1,
                events: [
                  {
                    id: "fred:10:2026-12-18",
                    date: "2026-12-18",
                    time: "08:30",
                    category: "Macro",
                    region: "US",
                    title: "Consumer Price Index (CPI)",
                    importance: 3,
                    firm: true,
                    source: "FRED",
                    sourceUrl: "https://fred.stlouisfed.org/releases/calendar",
                  },
                ],
              },
            },
            receipt: { transaction: EXAMPLE_TX, network: "eip155:8453", success: true, payer: EXAMPLE_PAYER, httpStatus: 200 },
          },
          explanation: "Illustrative shape only: one $0.05 paid calendar narrowed to the next 7 days and importance >= 2.",
        },
      ],
    ],
    schema: eventRiskInputSchema,
    handler: async (_agent: SolanaAgentKit, input: Record<string, any>) =>
      (await callBiqResource("event-risk", options, input)) as unknown as Record<string, any>,
  };
}

/**
 * Create an isolated plugin instance bound to `options` (key/signer/base URL/
 * caps). Each instance gets its own action objects whose handlers close over
 * that instance's options. Reads `BIQ_PRIVATE_KEY` lazily on each paid call
 * when `options.privateKey` and `options.signer` are both omitted.
 */
export function createBiqResearchPlugin(options: BiqResearchPluginOptions = {}): BiqResearchPlugin {
  const methods: BiqResearchMethods = {
    biqMarketBrief: () => callBiqResource("brief", options, {}),
    biqStablecoinSupply: () => callBiqResource("stablecoins", options, {}),
    biqEventRisk: (input: Partial<EventRiskInput> = {}) => callBiqResource("event-risk", options, input),
  };
  const plugin: BiqResearchPlugin = {
    name: BIQ_PLUGIN_NAME,
    methods,
    actions: [marketBriefAction(options), stablecoinSupplyAction(options), eventRiskAction(options)],
    initialize(_agent: SolanaAgentKit): void {
      // No Solana wallet state is needed: signing happens in the x402 EVM client
      // from options.privateKey / options.signer / BIQ_PRIVATE_KEY. SAK binds
      // each method to this plugin object when `agent.use(plugin)` runs.
    },
  };
  return plugin;
}

/** Ready-to-use default plugin (reads BIQ_PRIVATE_KEY lazily). `agent.use(BiqResearchPlugin)`. */
export const BiqResearchPlugin: BiqResearchPlugin = createBiqResearchPlugin();

export default BiqResearchPlugin;
