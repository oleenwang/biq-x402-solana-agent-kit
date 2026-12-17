/**
 * Offline fixtures shaped like Blockchain IQ's documented responses (catalog
 * examples read 2026-12-17). These are clearly synthetic sample values used
 * only by the offline mock seller, the demo and the tests. They are NOT live
 * quotes and no test reaches the real API or moves USDC.
 */
import type { BriefBody, EventRiskBody, StablecoinSupplyBody } from "../src/resources.ts";

export const sampleBriefBody: BriefBody = {
  source: "Blockchain IQ",
  disclaimer: "Market data and analysis, not investment advice. [offline sample fixture]",
  terms: "https://www.blockchainiq.co/terms",
  flagCount: 1,
  eventCount: 2,
  data: {
    asOf: "2026-12-17T08:00:00.000Z",
    coins: [
      {
        coinId: "bitcoin",
        symbol: "btc",
        price: 42873.52,
        change24h: -4.95,
        change7d: -15.18,
        change30d: -34.01,
        marketCapRank: 1,
        priceSource: "biq",
      },
      {
        coinId: "solana",
        symbol: "sol",
        price: 53.98,
        change24h: -3.32,
        change7d: -14.19,
        change30d: -25.43,
        marketCapRank: 7,
        priceSource: "biq",
      },
      {
        coinId: "ethereum",
        symbol: "eth",
        price: 1315.61,
        change24h: -5.43,
        change7d: -13.43,
        change30d: -27.72,
        marketCapRank: 3,
        priceSource: "biq",
      },
      {
        coinId: "ripple",
        symbol: "xrp",
        price: 0.72165,
        change24h: -3.9,
        change7d: -12.97,
        change30d: -24.25,
        marketCapRank: 6,
        priceSource: "biq",
      },
    ],
    events: [
      { date: "2026-12-17", time: "08:30", title: "US retail sales", category: "Macro", importance: 2 },
      { date: "2026-12-18", time: "03:00", title: "Bank of Japan rate decision", category: "Monetary", importance: 3 },
    ],
    flags: ["1 high-importance event in the next 48h: Bank of Japan rate decision (2026-12-18)"],
  },
};

export const sampleStablecoinSupplyBody: StablecoinSupplyBody = {
  source: "Blockchain IQ",
  disclaimer: "Market data and analysis, not investment advice. [offline sample fixture]",
  terms: "https://www.blockchainiq.co/terms",
  count: 2,
  classes:
    "netIssuance is mints minus burns by verified minter class: cctpV1, cctpV2, gateway and unlabelled.",
  data: [
    {
      chain: "base",
      token: "USDC",
      contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      asOfDay: "2026-12-16",
      asOfBlock: 52702926,
      asOfTime: "2026-12-16T23:59:59.000Z",
      totalSupply: 4404196677.184259,
      supplyChange: { d1: 12780680.900871, d7: -1642516.689717, d30: 165950306.263688 },
      netIssuance7d: {
        cctpV1: 106096655.279575,
        cctpV2: 51937268.779774,
        gateway: 17621254.510934,
        unlabelled: -177297695.26,
      },
      completeDays7d: 7,
      mints7d: 28546,
      burns7d: 20737,
      paused: false,
      implementation: "0x2ce6311ddae708829bc0784c967b7d77d19fd779",
      lastUpgradeAt: "2023-12-14T18:34:07.000Z",
      roles: {
        masterMinter: "0x2230393edad0299b7e7b59f20aa856cd1bed52e1",
        blacklister: "0x1f2e3a640175d20ac31ed523b6733b977173e277",
        pauser: "0xd3571b3bc51cecff49194ad67afffc648d5e07b4",
        owner: "0x3abd6f64a422225e61e435bae41db12096106df7",
        rescuer: "0x0000000000000000000000000000000000000000",
        admin: "0x4fc7850364958d97b4d3f5a08f79db2493f8ca44",
      },
      blacklist: { current: 503, complete: true, adds30d: 11, removes30d: 0 },
      lastControlEvent: {
        type: "MinterConfigured",
        block: 52699328,
        time: "2026-10-16T22:00:03.000Z",
        tx: "0xa3882486b33022b13418134cc5c02d6a7e0613ed86de8e31f36e86fab96edbed",
        subject: "0x880ad1d79c50f9fa0050cddad139e52e06b9c725",
      },
      historyFrom: "2023-08-18",
      openGaps: 0,
      refreshedAt: "2026-10-17T01:16:14.106Z",
    },
    {
      chain: "ethereum",
      token: "EURC",
      contract: "0x1abaea1f7c830bd89acc67ec4af516284b1bc33c",
      asOfDay: "2026-12-16",
      asOfBlock: 24000000,
      asOfTime: "2026-12-16T23:59:59.000Z",
      totalSupply: 185000000.0,
      supplyChange: { d1: 250000, d7: 1600000, d30: -4200000 },
      netIssuance7d: { cctpV1: 0, cctpV2: 1600000, gateway: 0, unlabelled: 0 },
      completeDays7d: 7,
      mints7d: 410,
      burns7d: 380,
      paused: false,
      implementation: "0x0000000000000000000000000000000000000001",
      lastUpgradeAt: null,
      roles: { owner: "0x0000000000000000000000000000000000000002" },
      blacklist: { current: 12, complete: true, adds30d: 1, removes30d: 0 },
      lastControlEvent: null,
      historyFrom: "2024-01-01",
      openGaps: 0,
      refreshedAt: "2026-10-17T01:16:14.106Z",
    },
  ],
};

export const sampleEventRiskBody: EventRiskBody = {
  source: "Blockchain IQ",
  disclaimer: "Market data and analysis, not investment advice. [offline sample fixture]",
  terms: "https://www.blockchainiq.co/terms",
  count: 2,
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
      {
        id: "treasury:auction:2026-12-22",
        date: "2026-12-22",
        time: null,
        category: "Treasury",
        region: "US",
        title: "2-year Treasury auction",
        importance: 2,
        firm: false,
        source: "US Treasury",
        sourceUrl: "https://www.treasurydirect.gov/auctions/announcements-data-results/",
      },
    ],
  },
};

export const sampleBodies: Record<"brief" | "stablecoins" | "event-risk", unknown> = {
  brief: sampleBriefBody,
  stablecoins: sampleStablecoinSupplyBody,
  "event-risk": sampleEventRiskBody,
};
