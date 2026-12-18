/**
 * Offline tests for the Solana position-sizing verdict.
 *
 * Everything here runs against fixtures/samples.ts (synthetic sample bodies
 * shaped like the Blockchain IQ catalog responses) plus hand-tampered copies
 * of them. No network, no key, no wallet, no USDC.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  sampleBriefBody,
  sampleEventRiskBody,
  sampleStablecoinSupplyBody,
} from "../fixtures/samples.ts";
import {
  assertPositionVerdictGrounded,
  buildPositionVerdict,
  computePositionVerdict,
  POSITION_SIZE_BANDS,
  POSITION_VERDICT_DISCLAIMER,
  POSITION_VERDICT_MODEL,
  POSITION_VERDICT_WEIGHTS,
  renderPositionVerdict,
  resolveVerdictField,
  selectPositionSizeBand,
  verifyPositionVerdict,
  verifyVerdictGrounding,
  type PositionVerdictPayloads,
  type PositionVerdictSource,
  type VerdictCitation,
} from "../src/verdict.ts";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

type MutablePayloads = PositionVerdictPayloads & {
  brief: any;
  "event-risk": any;
  stablecoins: any;
};

/** Fresh mutable copies of the three bundled sample bodies. */
function samplePayloads(): MutablePayloads {
  return {
    brief: clone(sampleBriefBody) as any,
    "event-risk": clone(sampleEventRiskBody) as any,
    stablecoins: clone(sampleStablecoinSupplyBody) as any,
  };
}

function solRow(brief: any): any {
  const row = brief.data.coins.find((coin: any) => coin.symbol === "sol");
  assert.ok(row, "sample brief must carry a SOL row");
  return row;
}

function usdcRow(stablecoins: any): any {
  const row = stablecoins.data.find((entry: any) => entry.token === "USDC" && entry.chain === "base");
  assert.ok(row, "sample snapshot must carry Base USDC");
  return row;
}

function evidenceItem(verdict: { evidence: VerdictCitation[] }, source: PositionVerdictSource, field: string): VerdictCitation | undefined {
  return verdict.evidence.find((item) => item.source === source && item.field === field);
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string })?.code;
}

/* -------------------------------------------------------------------------- */
/* the bundled sample fixtures                                                */
/* -------------------------------------------------------------------------- */

test("sample fixtures: SOL verdict is TRIM with target 25%, grounded, deterministic and pure", () => {
  const payloads = samplePayloads();
  const before = JSON.stringify(payloads);
  const verdict = computePositionVerdict(payloads);

  assert.equal(verdict.kind, "biq-position-sizing-verdict");
  assert.equal(verdict.version, 1);
  assert.equal(verdict.asset, "SOL");
  assert.equal(verdict.coinId, "solana");
  assert.equal(verdict.action, "TRIM");
  assert.equal(verdict.targetSizePct, 25);
  assert.equal(verdict.score, -26.06);
  assert.equal(verdict.confidence, 1);
  assert.deepEqual(verdict.components, { momentum: -80.68, eventRisk: 34, liquidity: 23.14 });
  assert.deepEqual(verdict.weights, { momentum: 0.5, eventRisk: 0.25, liquidity: 0.25 });
  assert.equal(verdict.priceUsd, 53.98);
  assert.equal(verdict.grounding.verified, true);
  assert.equal(verdict.grounding.citationsChecked, verdict.evidence.length + verdict.risks.length);
  assert.equal(verdict.disclaimer, POSITION_VERDICT_DISCLAIMER);
  assert.deepEqual(verdict.dataGaps, []);
  assert.deepEqual(verdict.asOf, {
    brief: "2026-12-17T08:00:00.000Z",
    eventRiskFrom: "2026-12-17",
    eventRiskDays: 7,
    stablecoinDays: ["2026-12-16"],
  });

  // Pure: the paid payloads are never mutated. Deterministic: same inputs, same verdict.
  assert.equal(JSON.stringify(payloads), before);
  assert.deepEqual(computePositionVerdict(payloads), verdict);
  // JSON-serialisable round trip (the tool result an agent receives).
  assert.deepEqual(JSON.parse(JSON.stringify(verdict)), verdict);
});

test("sample fixtures: every citation resolves to its cited value and every quoted text is verbatim", () => {
  const payloads = samplePayloads();
  const verdict = computePositionVerdict(payloads);

  assert.deepEqual(verifyVerdictGrounding(verdict, payloads), []);
  const verification = verifyPositionVerdict(verdict, payloads);
  assert.equal(verification.verified, true);
  assert.deepEqual(verification.problems, []);
  assert.equal(verification.citationsChecked, verdict.evidence.length + verdict.risks.length);

  for (const item of [...verdict.evidence, ...verdict.risks]) {
    const actual = resolveVerdictField(payloads[item.source], item.field);
    if (typeof item.value === "number") {
      assert.equal(typeof actual, "number", `${item.source}.${item.field} must resolve to a number`);
      assert.ok(Math.abs((actual as number) - item.value) <= Math.max(Math.abs(item.value), 1) * 1e-9);
    } else {
      assert.equal(actual, item.value, `${item.source}.${item.field} must resolve to the cited value`);
    }
    if (item.kind === "quote") {
      assert.equal(typeof item.text, "string");
      assert.equal(actual, item.text, `${item.source}.${item.field} must carry the quoted text verbatim`);
    }
  }

  // Specific readings the verdict claims to have used.
  const change30 = evidenceItem(verdict, "brief", "data.coins[1].change30d");
  assert.equal(change30?.value, -25.43);
  assert.equal(change30?.say, "SOL moved -25.43% over 30d");
  assert.equal(evidenceItem(verdict, "brief", "data.coins[1].change7d")?.value, -14.19);
  assert.equal(evidenceItem(verdict, "brief", "data.coins[1].change24h")?.value, -3.32);
  assert.equal(evidenceItem(verdict, "brief", "data.coins[1].price")?.value, 53.98);
  assert.equal(evidenceItem(verdict, "stablecoins", "data[0].supplyChange.d7")?.value, -1642516.689717);
  assert.equal(evidenceItem(verdict, "stablecoins", "data[0].totalSupply")?.value, 4404196677.184259);

  // Risks: 2 brief events (importance 2 + 3 = 8 + 20), 2 calendar events (20 + 8), 1 flag (10) and 11 blacklist adds (capped at 25).
  const eventRisks = verdict.risks.filter((item) => item.field.endsWith(".title"));
  assert.equal(eventRisks.length, 4);
  assert.deepEqual(
    eventRisks.map((item) => [item.source, item.text, item.penalty]),
    [
      ["brief", "US retail sales", 8],
      ["brief", "Bank of Japan rate decision", 20],
      ["event-risk", "Consumer Price Index (CPI)", 20],
      ["event-risk", "2-year Treasury auction", 8],
    ],
  );
  const flag = verdict.risks.find((item) => item.field === "data.flags[0]");
  assert.equal(flag?.penalty, 10);
  assert.equal(flag?.source, "brief");
  const blacklist = verdict.risks.find((item) => item.field === "data[0].blacklist.adds30d");
  assert.equal(blacklist?.value, 11);
  assert.equal(blacklist?.penalty, 25);
  // The EURC row is not USDC and must never be scored as payment-rail health.
  assert.equal(verdict.risks.some((item) => item.source === "stablecoins" && item.field.startsWith("data[1]")), false);
});

test("path resolver handles dotted keys, array indexes and missing segments", () => {
  assert.equal(resolveVerdictField(sampleBriefBody, "data.coins[1].change30d"), -25.43);
  assert.equal(resolveVerdictField(sampleBriefBody, "data.coins[2].change30d"), -27.72);
  assert.equal(resolveVerdictField(sampleBriefBody, "data.coins[1].symbol"), "sol");
  assert.equal(resolveVerdictField(sampleStablecoinSupplyBody, "data[0].supplyChange.d7"), -1642516.689717);
  assert.equal(resolveVerdictField(sampleStablecoinSupplyBody, "data[0].paused"), false);
  assert.equal(resolveVerdictField(sampleBriefBody, "data.coins[99].price"), undefined);
  assert.equal(resolveVerdictField(sampleBriefBody, "data.missing"), undefined);
  assert.equal(resolveVerdictField(sampleStablecoinSupplyBody, "data.0.bad"), undefined);
  assert.equal(resolveVerdictField(null, "data"), undefined);
  assert.equal(resolveVerdictField(sampleBriefBody, "data.coins[0].nope"), undefined);
});

/* -------------------------------------------------------------------------- */
/* grounding: tampered payloads, citations, quotes and conclusions are refused */
/* -------------------------------------------------------------------------- */

test("tampering with a paid payload is detected after the verdict was built", () => {
  const payloads = samplePayloads();
  const verdict = computePositionVerdict(payloads);
  solRow(payloads.brief).change30d = -10;
  const verification = verifyPositionVerdict(verdict, payloads);
  assert.equal(verification.verified, false);
  assert.ok(verification.groundingProblems.some((p) => p.includes("brief.data.coins[1].change30d") && p.includes("cites -25.43")));
  assert.ok(verification.consistencyProblems.some((p) => p.includes("score")));
  assert.ok(verification.problems.length >= 2);
});

test("tampering with a citation value is rejected by grounding and assert throws BIQ_VERDICT_UNGROUNDED", () => {
  const payloads = samplePayloads();
  const draft = buildPositionVerdict(payloads);
  const change7 = draft.evidence.find((item) => item.field === "data.coins[1].change7d")!;
  change7.value = -5;
  const problems = verifyVerdictGrounding(draft, payloads);
  assert.ok(problems.some((p) => p.includes("data.coins[1].change7d") && p.includes("cites -5") && p.includes("-14.19")));
  assert.throws(
    () => assertPositionVerdictGrounded(draft, payloads),
    (error: unknown) => errorCode(error) === "BIQ_VERDICT_UNGROUNDED" && Array.isArray((error as { problems?: unknown }).problems),
  );
  const verification = verifyPositionVerdict(draft, payloads);
  assert.equal(verification.verified, false);
  assert.ok(verification.groundingProblems.length > 0);
  assert.ok(verification.consistencyProblems.some((p) => p.includes("evidence list differs")));
});

test("tampering with a quoted risk text is rejected: quotes must resolve verbatim", () => {
  const payloads = samplePayloads();
  const draft = buildPositionVerdict(payloads);
  const cpi = draft.risks.find((item) => item.text === "Consumer Price Index (CPI)")!;
  cpi.text = "CPI print (tampered)";
  cpi.value = "CPI print (tampered)";
  const problems = verifyVerdictGrounding(draft, payloads);
  assert.ok(problems.some((p) => p.includes("risk[") && p.includes("quoted text does not appear verbatim")));
  assert.throws(() => assertPositionVerdictGrounded(draft, payloads), (error: unknown) => errorCode(error) === "BIQ_VERDICT_UNGROUNDED");

  // A citation pointing at a path that does not exist is rejected as well.
  const draft2 = buildPositionVerdict(samplePayloads());
  draft2.evidence[0].field = "data.coins[0].notAField";
  const problems2 = verifyVerdictGrounding(draft2, payloads);
  assert.ok(problems2.some((p) => p.includes("path not found in the paid payload")));
});

test("a number in a citation sentence that is neither cited nor in the paid payloads is rejected", () => {
  const payloads = samplePayloads();
  const draft = buildPositionVerdict(payloads);
  const price = draft.evidence.find((item) => item.field === "data.coins[1].price")!;
  price.say = "SOL price is 999999 USD";
  const problems = verifyVerdictGrounding(draft, payloads);
  assert.ok(problems.some((p) => p.includes("999999") && p.includes("not in the paid payloads")));

  // By contrast, a number that is the cited value or a numeric leaf of a paid payload is accepted.
  price.say = "SOL price is 53.98 USD; marketCapRank 7";
  assert.deepEqual(verifyVerdictGrounding(draft, payloads), []);
});

test("a tampered conclusion (score, action, target, components, weights) is caught by recomputation", () => {
  const payloads = samplePayloads();
  const draft = buildPositionVerdict(payloads);
  draft.score = 99;
  draft.action = "ADD";
  draft.targetSizePct = 100;
  draft.components.liquidity = 100;
  draft.weights.momentum = 0.9;
  const verification = verifyPositionVerdict(draft, payloads);
  assert.equal(verification.verified, false);
  assert.deepEqual(verification.groundingProblems, []);
  for (const needle of ["score is 99", "action is \"ADD\"", "targetSizePct is 100", "components.liquidity is 100", "weights differ"]) {
    assert.ok(verification.consistencyProblems.some((p) => p.includes(needle)), `expected a consistency problem containing ${needle}`);
  }
  assert.throws(() => assertPositionVerdictGrounded(draft, payloads), (error: unknown) => errorCode(error) === "BIQ_VERDICT_UNGROUNDED");

  // Tampering with evidence while keeping the conclusion also fails (grounding + recomputation).
  const draft2 = buildPositionVerdict(samplePayloads());
  draft2.evidence.push({ kind: "number", source: "brief", field: "data.coins[0].price", value: 42873.52, say: "invented evidence 42873.52" });
  const verification2 = verifyPositionVerdict(draft2, payloads);
  assert.equal(verification2.verified, false);
  assert.ok(verification2.consistencyProblems.some((p) => p.includes("evidence list differs")));
});

test("a verdict verified against payloads that are missing a source fails grounding explicitly", () => {
  const payloads = samplePayloads();
  const verdict = computePositionVerdict(payloads);
  const withoutStablecoins: PositionVerdictPayloads = { brief: payloads.brief, "event-risk": payloads["event-risk"] };
  const verification = verifyPositionVerdict(verdict, withoutStablecoins);
  assert.equal(verification.verified, false);
  assert.ok(verification.groundingProblems.some((p) => p.includes("the stablecoins payload was not paid for")));
  assert.ok(verification.consistencyProblems.some((p) => p.includes("could not recompute") || p.includes("score")));
});

/* -------------------------------------------------------------------------- */
/* input validation and honest refusal                                        */
/* -------------------------------------------------------------------------- */

test("malformed paid payloads are refused with BIQ_OUTPUT_INVALID before any verdict", () => {
  const valid = samplePayloads();
  const cases: Array<[string, PositionVerdictPayloads]> = [
    ["brief", { ...valid, brief: { source: "Blockchain IQ" } }],
    ["event-risk", { ...valid, "event-risk": { source: "Blockchain IQ", count: 1, data: { from: "2026-12-17", days: 7, highImportance: 0, events: "not-an-array" } } }],
    ["stablecoins", { ...valid, stablecoins: { source: "Blockchain IQ", count: 1, data: [{ chain: "base", token: "USDC" }] } }],
  ];
  for (const [label, bad] of cases) {
    assert.throws(
      () => computePositionVerdict(bad),
      (error: unknown) => errorCode(error) === "BIQ_OUTPUT_INVALID" && String((error as Error).message).includes("No verdict was produced"),
      `${label} should be rejected as an invalid paid payload`,
    );
  }
});

test("no usable asset data means no verdict: missing brief, unknown asset, all-null changes, bad option", () => {
  const valid = samplePayloads();
  assert.throws(
    () => computePositionVerdict({ "event-risk": valid["event-risk"], stablecoins: valid.stablecoins }),
    (error: unknown) => errorCode(error) === "BIQ_VERDICT_NO_ASSET_DATA",
  );
  assert.throws(
    () => computePositionVerdict(valid, { asset: "DOGE" }),
    (error: unknown) => errorCode(error) === "BIQ_VERDICT_NO_ASSET_DATA" && /no coin row for DOGE/.test(String((error as Error).message)),
  );
  const nulled = samplePayloads();
  const sol = solRow(nulled.brief);
  sol.change24h = null;
  sol.change7d = null;
  sol.change30d = null;
  assert.throws(
    () => computePositionVerdict(nulled),
    (error: unknown) => errorCode(error) === "BIQ_VERDICT_NO_ASSET_DATA" && /no numeric 24h\/7d\/30d change/.test(String((error as Error).message)),
  );
  assert.throws(
    () => computePositionVerdict(valid, { asset: "S OL" }),
    (error: unknown) => errorCode(error) === "BIQ_CONFIG_ERROR",
  );
});

test("asset lookup is case-insensitive by symbol first and coinId second; other coins get their own grounded verdict", () => {
  const payloads = samplePayloads();
  const base = computePositionVerdict(payloads);
  assert.deepEqual(computePositionVerdict(payloads, { asset: "sol" }), base);
  assert.deepEqual(computePositionVerdict(payloads, { asset: "  sol  " }), base);

  const viaCoinId = computePositionVerdict(payloads, { asset: "solana" });
  assert.equal(viaCoinId.asset, "SOL");
  assert.equal(viaCoinId.coinId, "solana");
  assert.deepEqual(viaCoinId.evidence, base.evidence);
  assert.deepEqual(viaCoinId.components, base.components);
  assert.deepEqual(viaCoinId, base);
  assert.equal(verifyPositionVerdict(viaCoinId, payloads).verified, true);

  const eth = computePositionVerdict(payloads, { asset: "eth" });
  assert.equal(eth.asset, "ETH");
  assert.equal(eth.coinId, "ethereum");
  assert.equal(eth.priceUsd, 1315.61);
  assert.equal(evidenceItem(eth, "brief", "data.coins[2].price")?.value, 1315.61);
  assert.equal(evidenceItem(eth, "brief", "data.coins[1].change30d"), undefined);
  assert.equal(verifyPositionVerdict(eth, payloads, { asset: "eth" }).verified, true);
  // Verifying without explicit options recomputes for the verdict's own asset.
  assert.equal(verifyPositionVerdict(eth, payloads).verified, true);
  // Verifying ETH with an explicit SOL option must fail: the conclusion does not match.
  assert.equal(verifyPositionVerdict(eth, payloads, { asset: "SOL" }).verified, false);
});

/* -------------------------------------------------------------------------- */
/* model behaviour: gaps, partial inputs, deduplication, band mapping         */
/* -------------------------------------------------------------------------- */

test("missing event-risk payload is an explicit data gap with lower confidence, never a silent substitution", () => {
  const payloads = samplePayloads();
  const verdict = computePositionVerdict({ brief: payloads.brief, stablecoins: payloads.stablecoins });
  assert.deepEqual(verdict.dataGaps, ["event-risk calendar was not supplied; only brief events and flags were counted"]);
  assert.equal(verdict.confidence, 0.7);
  assert.equal(verdict.components.eventRisk, 62); // 100 - (8 + 20 for brief events) - (10 for the brief flag)
  assert.equal(verdict.components.momentum, -80.68);
  assert.equal(verdict.components.liquidity, 23.14);
  assert.equal(verdict.score, -19.06);
  assert.equal(verdict.action, "TRIM");
  assert.equal(verdict.targetSizePct, 25);
  assert.equal(verdict.risks.some((item) => item.source === "event-risk"), false);
  assert.equal(verdict.asOf.eventRiskFrom, null);
  assert.equal(verdict.asOf.eventRiskDays, null);
  assert.equal(verifyPositionVerdict(verdict, { brief: payloads.brief, stablecoins: payloads.stablecoins }).verified, true);
});

test("missing stablecoin snapshot makes liquidity 0, records the gap and lowers confidence", () => {
  const payloads = samplePayloads();
  const partial = { brief: payloads.brief, "event-risk": payloads["event-risk"] };
  const verdict = computePositionVerdict(partial);
  assert.deepEqual(verdict.dataGaps, ["stablecoin snapshot was not supplied; liquidity component is 0"]);
  assert.equal(verdict.confidence, 0.7);
  assert.equal(verdict.components.liquidity, 0);
  assert.equal(verdict.components.eventRisk, 34);
  assert.equal(verdict.score, -31.84);
  assert.equal(verdict.action, "TRIM");
  assert.equal(verdict.asOf.stablecoinDays.length, 0);
  assert.equal(verifyPositionVerdict(verdict, partial).verified, true);

  const briefOnly = computePositionVerdict({ brief: payloads.brief });
  assert.equal(briefOnly.dataGaps.length, 2);
  assert.equal(briefOnly.confidence, 0.55);
  assert.equal(briefOnly.components.momentum, -80.68);
  assert.equal(briefOnly.components.eventRisk, 62);
  assert.equal(briefOnly.components.liquidity, 0);
  assert.equal(briefOnly.score, -24.84);
  assert.equal(briefOnly.action, "TRIM");
  assert.equal(verifyPositionVerdict(briefOnly, { brief: payloads.brief }).verified, true);
});

test("partial momentum fields renormalise the weights and null fields are data gaps", () => {
  const payloads = samplePayloads();
  const sol = solRow(payloads.brief);
  sol.change30d = null;
  sol.price = null;
  const verdict = computePositionVerdict(payloads);
  // 24h: clamp(-3.32/8) * 0.20 = -0.083; 7d: clamp(-14.19/14) * 0.30 = -0.30; weights present sum = 0.50.
  assert.equal(verdict.components.momentum, -76.6);
  assert.equal(verdict.priceUsd, null);
  assert.deepEqual(verdict.dataGaps, [
    "market brief row for SOL has no numeric change30d",
    "market brief row for SOL has no numeric price",
  ]);
  assert.equal(verdict.confidence, 0.85);
  assert.equal(evidenceItem(verdict, "brief", "data.coins[1].change30d"), undefined);
  assert.equal(evidenceItem(verdict, "brief", "data.coins[1].price"), undefined);
  assert.equal(verifyPositionVerdict(verdict, payloads).verified, true);
  // The remaining sentence numbers still resolve against the payload.
  assert.deepEqual(verifyVerdictGrounding(verdict, payloads), []);
});

test("an event present in both the brief and the calendar is counted once, preferring the event-risk entry", () => {
  const payloads = samplePayloads();
  payloads["event-risk"].data.events.push({
    id: "synthetic:retail-sales:2026-12-17",
    date: "2026-12-17",
    time: "08:30",
    category: "Macro",
    region: "US",
    title: "US retail sales",
    importance: 3,
    firm: true,
    source: "Synthetic fixture",
    sourceUrl: "https://example.invalid/retail-sales",
  });
  payloads["event-risk"].count = 3;
  payloads["event-risk"].data.highImportance = 2;
  const verdict = computePositionVerdict(payloads);
  const titles = verdict.risks.filter((item) => item.field.endsWith(".title"));
  assert.equal(titles.length, 4, "duplicate retail-sales event must be counted once");
  const retail = titles.filter((item) => item.text === "US retail sales");
  assert.equal(retail.length, 1);
  assert.equal(retail[0].source, "event-risk");
  assert.equal(retail[0].penalty, 20, "calendar importance 3 replaces the brief importance 2");
  assert.equal(evidenceItem(verdict, "brief", "data.events[0].title"), undefined);
  // Penalties: retail 20 + BoJ 20 + CPI 20 + Treasury 8 = 68, plus flag 10 => eventRisk 22.
  assert.equal(verdict.components.eventRisk, 22);
  assert.equal(verdict.score, -29.06);
  assert.equal(verdict.action, "TRIM");
  assert.equal(verifyPositionVerdict(verdict, payloads).verified, true);
});

test("importance-1 calendar events are not penalised or cited as risks", () => {
  const payloads = samplePayloads();
  payloads["event-risk"].data.events.push({
    id: "synthetic:minor:2026-12-19",
    date: "2026-12-19",
    time: null,
    category: "Macro",
    region: "EU",
    title: "Minor scheduled release",
    importance: 1,
    firm: false,
    source: "Synthetic fixture",
    sourceUrl: "https://example.invalid/minor",
  });
  payloads["event-risk"].count = 3;
  const verdict = computePositionVerdict(payloads);
  assert.equal(verdict.components.eventRisk, 34);
  assert.equal(verdict.score, -26.06);
  assert.equal(verdict.risks.some((item) => item.text === "Minor scheduled release"), false);
  assert.equal(verdict.evidence.some((item) => item.source === "event-risk" && item.field === "data.events[2].importance"), false);
  assert.equal(verifyPositionVerdict(verdict, payloads).verified, true);
});

test("USDC rail penalties (paused, blacklist cap, incomplete week, open gaps) are cited and applied; non-USDC rows are ignored", () => {
  const payloads = samplePayloads();
  const usdc = usdcRow(payloads.stablecoins);
  usdc.paused = true;
  usdc.blacklist.adds30d = 10;
  usdc.completeDays7d = 5;
  usdc.openGaps = 2;
  // The EURC row is deliberately made toxic: it is not USDC and must not move the verdict.
  const eurc = payloads.stablecoins.data[1];
  eurc.paused = true;
  eurc.blacklist.adds30d = 100;
  eurc.completeDays7d = 1;
  eurc.openGaps = 9;
  eurc.supplyChange.d7 = -999999999;

  const verdict = computePositionVerdict(payloads);
  // railPenalty = 50 (paused) + min(25, 5*10)=25 + 10 (incomplete) + 5 (open gaps) = 90 -> railHealth = 100 - 180 = -80.
  // supply trend = -3.7294..., so liquidity = 0.5*(-3.7294) + 0.5*(-80) = -41.8647 -> -41.86.
  assert.equal(verdict.components.liquidity, -41.86);
  assert.equal(verdict.components.momentum, -80.68);
  assert.equal(verdict.score, -42.31);
  assert.equal(verdict.action, "EXIT");
  assert.equal(verdict.targetSizePct, 0);
  const stablecoinRisks = verdict.risks.filter((item) => item.source === "stablecoins");
  assert.deepEqual(
    stablecoinRisks.map((item) => [item.field, item.value, item.penalty]),
    [
      ["data[0].paused", true, 50],
      ["data[0].blacklist.adds30d", 10, 25],
      ["data[0].completeDays7d", 5, 10],
      ["data[0].openGaps", 2, 5],
    ],
  );
  // Evidence keeps "not paused" for healthy rows only; the EURC row contributes no citations.
  assert.equal(verdict.evidence.some((item) => item.source === "stablecoins" && item.field.startsWith("data[1]")), false);
  assert.deepEqual(verdict.dataGaps, []);
  assert.equal(verdict.confidence, 1);
  assert.equal(verifyPositionVerdict(verdict, payloads).verified, true);

  // Blacklist penalty is linear below the cap (5 per address) and capped at 25 above it.
  const linear = samplePayloads();
  usdcRow(linear.stablecoins).blacklist.adds30d = 2;
  const linearVerdict = computePositionVerdict(linear);
  assert.equal(linearVerdict.risks.find((item) => item.field === "data[0].blacklist.adds30d")?.penalty, 10);
  const capped = samplePayloads();
  usdcRow(capped.stablecoins).blacklist.adds30d = 100;
  const cappedVerdict = computePositionVerdict(capped);
  assert.equal(cappedVerdict.risks.find((item) => item.field === "data[0].blacklist.adds30d")?.penalty, 25);
});

test("band thresholds map deterministically to action and target size", () => {
  const cases: Array<[number, string, number]> = [
    [100, "ADD", 100],
    [35, "ADD", 100],
    [34.99, "HOLD", 75],
    [10, "HOLD", 75],
    [9.99, "HOLD", 50],
    [0, "HOLD", 50],
    [-9.99, "HOLD", 50],
    [-10, "HOLD", 50],
    [-10.01, "TRIM", 25],
    [-26.06, "TRIM", 25],
    [-34.99, "TRIM", 25],
    [-35, "TRIM", 25],
    [-35.01, "EXIT", 0],
    [-100, "EXIT", 0],
  ];
  for (const [score, action, target] of cases) {
    const band = selectPositionSizeBand(score);
    assert.equal(band.action, action, `score ${score}`);
    assert.equal(band.targetSizePct, target, `score ${score}`);
  }
  assert.equal(POSITION_SIZE_BANDS.length, 5);
  assert.equal(POSITION_SIZE_BANDS[POSITION_SIZE_BANDS.length - 1].action, "EXIT");
  assert.ok(Math.abs(POSITION_VERDICT_WEIGHTS.momentum + POSITION_VERDICT_WEIGHTS.eventRisk + POSITION_VERDICT_WEIGHTS.liquidity - 1) < 1e-12);
  assert.equal(POSITION_VERDICT_MODEL.confidence.base + POSITION_VERDICT_MODEL.confidence.briefRow + POSITION_VERDICT_MODEL.confidence.eventRisk + POSITION_VERDICT_MODEL.confidence.usdcRow + POSITION_VERDICT_MODEL.confidence.noGaps, 1);
});

test("a calm, bullish payload reaches ADD/100% and a stressed payload reaches EXIT/0%, both fully grounded", () => {
  const bullish = samplePayloads();
  const sol = solRow(bullish.brief);
  sol.change24h = 8;
  sol.change7d = 14;
  sol.change30d = 30;
  bullish.brief.data.events = [];
  bullish.brief.data.flags = [];
  bullish.brief.flagCount = 0;
  bullish.brief.eventCount = 0;
  bullish["event-risk"].data.events = [];
  bullish["event-risk"].count = 0;
  bullish["event-risk"].data.highImportance = 0;
  const usdc = usdcRow(bullish.stablecoins);
  usdc.totalSupply = 1_000_000_000;
  usdc.supplyChange.d7 = 20_000_000; // +2% weekly growth clamps to +100 supply trend
  usdc.paused = false;
  usdc.blacklist.adds30d = 0;
  usdc.completeDays7d = 7;
  usdc.openGaps = 0;
  const up = computePositionVerdict(bullish);
  assert.deepEqual(up.components, { momentum: 100, eventRisk: 100, liquidity: 100 });
  assert.equal(up.score, 100);
  assert.equal(up.action, "ADD");
  assert.equal(up.targetSizePct, 100);
  assert.equal(up.confidence, 1);
  assert.equal(up.risks.length, 0);
  assert.equal(verifyPositionVerdict(up, bullish).verified, true);

  const crash = samplePayloads();
  const crashSol = solRow(crash.brief);
  crashSol.change24h = -8;
  crashSol.change7d = -14;
  crashSol.change30d = -30;
  crash.brief.data.flags.push("Synthetic second risk flag");
  crash.brief.flagCount = 2;
  crash["event-risk"].data.events.push({
    id: "synthetic:shock:2026-12-23",
    date: "2026-12-23",
    time: null,
    category: "Macro",
    region: "US",
    title: "Synthetic high-importance release",
    importance: 3,
    firm: false,
    source: "Synthetic fixture",
    sourceUrl: "https://example.invalid/shock",
  });
  crash["event-risk"].count = 3;
  crash["event-risk"].data.highImportance = 2;
  const crashUsdc = usdcRow(crash.stablecoins);
  crashUsdc.totalSupply = 1_000_000_000;
  crashUsdc.supplyChange.d7 = -20_000_000; // -2% weekly contraction clamps to -100 supply trend
  crashUsdc.paused = true;
  crashUsdc.blacklist.adds30d = 100;
  crashUsdc.completeDays7d = 3;
  crashUsdc.openGaps = 2;
  const down = computePositionVerdict(crash);
  assert.deepEqual(down.components, { momentum: -100, eventRisk: 4, liquidity: -90 });
  assert.equal(down.score, -71.5);
  assert.equal(down.action, "EXIT");
  assert.equal(down.targetSizePct, 0);
  assert.equal(down.confidence, 1);
  assert.equal(verifyPositionVerdict(down, crash).verified, true);
});

/* -------------------------------------------------------------------------- */
/* rendering and the offline CLI                                              */
/* -------------------------------------------------------------------------- */

test("renderer prints the verdict, components, citations, risks and grounding status", () => {
  const payloads = samplePayloads();
  const verdict = computePositionVerdict(payloads);
  const text = renderPositionVerdict(verdict, { heading: "TEST HEADING" });
  for (const needle of [
    "TEST HEADING",
    "asset            SOL (coinId solana)",
    "verdict          TRIM  target 25% of max SOL allocation  (score -26.06, confidence 1.00)",
    "components       momentum -80.68  eventRisk +34.00  liquidity +23.14",
    "weights          momentum 0.50  eventRisk 0.25  liquidity 0.25",
    "asOf             brief 2026-12-17T08:00:00.000Z | event-risk 2026-12-17 (days 7) | stablecoins 2026-12-16",
    "evidence (",
    "SOL moved -25.43% over 30d",
    "risks (6 penalty items):",
    "[-8] brief.data.events[0].title: US retail sales",
    "[-25] stablecoins.data[0].blacklist.adds30d: USDC on base added 11 blacklist addresses in 30d",
    "data gaps        none",
    `grounding        OK - ${verdict.grounding.citationsChecked} citations resolved in the paid payloads; conclusion reproduced by recomputation`,
    POSITION_VERDICT_DISCLAIMER,
  ]) {
    assert.ok(text.includes(needle), `rendered verdict should contain: ${needle}`);
  }
  const draftText = renderPositionVerdict(buildPositionVerdict(payloads));
  assert.ok(draftText.includes("grounding        pending"));
});

test("offline CLI demo: pnpm verdict equivalent prints a verified SOL verdict without any key or network", () => {
  const script = fileURLToPath(new URL("../scripts/position-verdict.ts", import.meta.url));
  const env = { ...process.env };
  delete env.BIQ_PRIVATE_KEY;

  const jsonRun = spawnSync(process.execPath, [script, "--json"], { encoding: "utf8", env });
  assert.equal(jsonRun.status, 0, jsonRun.stderr);
  const parsed = JSON.parse(jsonRun.stdout);
  assert.equal(parsed.asset, "SOL");
  assert.equal(parsed.action, "TRIM");
  assert.equal(parsed.targetSizePct, 25);
  assert.equal(parsed.grounding.verified, true);

  const textRun = spawnSync(process.execPath, [script], { encoding: "utf8", env });
  assert.equal(textRun.status, 0, textRun.stderr);
  assert.ok(textRun.stdout.includes("OFFLINE POSITION-SIZING VERDICT"));
  assert.ok(textRun.stdout.includes("synthetic sample values, NOT live quotes"));
  assert.ok(textRun.stdout.includes("No network, no key, no wallet, no USDC moved."));
  assert.ok(textRun.stdout.includes("verdict          TRIM  target 25% of max SOL allocation"));
  assert.ok(textRun.stdout.includes("grounding        OK - "));

  const ethRun = spawnSync(process.execPath, [script, "--asset", "eth", "--json"], { encoding: "utf8", env });
  assert.equal(ethRun.status, 0, ethRun.stderr);
  assert.equal(JSON.parse(ethRun.stdout).coinId, "ethereum");

  // An asset with no row in the paid brief is refused: non-zero exit and NO verdict on stdout.
  const refused = spawnSync(process.execPath, [script, "--asset", "DOGE", "--json"], { encoding: "utf8", env });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout.trim(), "");
  assert.match(refused.stderr, /no coin row for DOGE/);
  assert.match(refused.stderr, /No verdict was produced/);

  const badArg = spawnSync(process.execPath, [script, "--bogus"], { encoding: "utf8", env });
  assert.equal(badArg.status, 1);
  assert.match(badArg.stderr, /unknown argument/);
});

test("package.json exposes pnpm verdict and runs this test file from pnpm test", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.verdict, "node scripts/position-verdict.ts");
  assert.ok(String(pkg.scripts.test).includes("tests/verdict.test.ts"), "pnpm test must include tests/verdict.test.ts");
});
