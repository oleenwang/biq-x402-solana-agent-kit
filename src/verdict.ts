/**
 * Solana position-sizing verdict: fuse three separately paid Blockchain IQ
 * reads into one deterministic sizing decision, and refuse to hand back a
 * conclusion that cannot be traced to the payloads that were paid for.
 *
 * Inputs (the `data` body of each paid tool result, shape-checked here):
 *   brief        GET /brief        $0.01  asset price, 24h/7d/30d moves, events, flags
 *   event-risk   GET /event-risk   $0.05  forward calendar, importance 1-3, official sources
 *   stablecoins  GET /stablecoins  $0.02  Circle USDC supply, issuance and token health
 *
 * One full run costs $0.08 USDC on Base ($0.01 + $0.05 + $0.02). This module
 * is pure: it never touches the network, a key or a wallet.
 *
 * Grounding
 * ---------
 * Every number the score reads is recorded as a citation
 * `{ source, field, value, say }`. `field` is resolved against the exact paid
 * payload; the resolved value must equal `value` (numbers with a small
 * rounding tolerance); every number in `say` must be the cited `value` or a
 * numeric leaf somewhere in the paid payloads; a quoted event or flag must
 * resolve to the exact quoted text. `computePositionVerdict()` builds the
 * verdict, verifies every citation, recomputes the conclusion from the same
 * payloads and only then returns it. If anything does not resolve, it throws
 * `BIQ_VERDICT_UNGROUNDED` and no verdict is produced.
 *
 * Sizing model (all thresholds are explicit constants below)
 * ---------------------------------------------------------
 *   momentum   -100..100  50%  brief: SOL 24h/7d/30d moves, each clamped to
 *                              [-1,1] by its saturation scale and blended
 *                              20/30/50 (weights of the fields that are present)
 *   eventRisk  -100..100  25%  100 minus the forward event/flag penalties:
 *                              union of brief events and event-risk calendar
 *                              events (deduplicated by date+title, preferring
 *                              the calendar entry); importance 3 costs 20,
 *                              importance 2 costs 8; each brief risk flag costs 10
 *   liquidity  -100..100  25%  half USDC 7d supply trend (aggregate USDC
 *                              supplyChange.d7 / aggregate totalSupply, +/-1%
 *                              = +/-100) and half payment-rail health
 *                              (100 minus paused/blacklist/incomplete/gap
 *                              penalties, doubled)
 *   score = 0.50*momentum + 0.25*eventRisk + 0.25*liquidity, rounded to 2dp
 *
 * Size bands (selected on the rounded score):
 *   score >=  35  ADD    target 100% of the maximum SOL allocation you set
 *   score >=  10  HOLD   target  75%
 *   score >= -10  HOLD   target  50%
 *   score >= -35  TRIM   target  25%
 *   otherwise     EXIT   target   0%
 *
 * `targetSizePct` is a fraction of a maximum allocation the caller has
 * already decided is acceptable for this asset; it is not an order and not a
 * promise of returns.
 */
import { biqError, type BiqCodedError } from "./payments.ts";
import {
  BIQ_OUTPUT_SCHEMAS,
  type BiqResourceBodyMap,
  type BiqResourceId,
  type BriefBody,
  type EventRiskBody,
  type StablecoinSupplyBody,
} from "./resources.ts";

/* -------------------------------------------------------------------------- */
/* types                                                                      */
/* -------------------------------------------------------------------------- */

export type PositionVerdictSource = "brief" | "event-risk" | "stablecoins";

/** The paid bodies the verdict reads. Any of the three may be null/absent (a data gap). */
export interface PositionVerdictPayloads {
  brief?: unknown | null;
  "event-risk"?: unknown | null;
  stablecoins?: unknown | null;
}

export interface PositionVerdictOptions {
  /** Ticker or coinId to size; case-insensitive; defaults to "SOL". */
  asset?: string;
}

export type VerdictCitationKind = "number" | "quote" | "boolean";

export interface VerdictCitation {
  kind: VerdictCitationKind;
  source: PositionVerdictSource;
  /** Dotted path with optional [index] into the paid payload, e.g. data.coins[2].change30d. */
  field: string;
  value: number | string | boolean;
  /** Human sentence shown next to the citation. Every number in it is checked against the payloads. */
  say: string;
  /** Exact verbatim text for kind === "quote". */
  text?: string;
}

export type VerdictEvidenceItem = VerdictCitation;

/** A penalty applied to a component; `penalty` is a positive number of points. */
export interface VerdictRiskItem extends VerdictCitation {
  penalty: number;
}

export interface PositionVerdictComponents {
  momentum: number;
  eventRisk: number;
  liquidity: number;
}

export type PositionAction = "ADD" | "HOLD" | "TRIM" | "EXIT";
export type PositionSizePct = 0 | 25 | 50 | 75 | 100;

export interface PositionVerdictDraft {
  kind: "biq-position-sizing-verdict";
  version: 1;
  asset: string;
  coinId: string | null;
  action: PositionAction;
  /** Target as a percentage of the caller's pre-committed maximum allocation for this asset. */
  targetSizePct: PositionSizePct;
  /** Composite score on [-100, 100], rounded to 2 decimals. */
  score: number;
  /** Coverage of the three inputs (0..1), not a probability that the call is right. */
  confidence: number;
  weights: { momentum: number; eventRisk: number; liquidity: number };
  components: PositionVerdictComponents;
  priceUsd: number | null;
  asOf: {
    brief: string | null;
    eventRiskFrom: string | null;
    eventRiskDays: number | null;
    stablecoinDays: string[];
  };
  evidence: VerdictEvidenceItem[];
  risks: VerdictRiskItem[];
  dataGaps: string[];
  disclaimer: string;
}

export interface PositionVerdict extends PositionVerdictDraft {
  grounding: { verified: true; citationsChecked: number };
}

export interface VerdictVerification {
  verified: boolean;
  citationsChecked: number;
  groundingProblems: string[];
  consistencyProblems: string[];
  problems: string[];
}

export type PositionVerdictError = BiqCodedError & { problems?: string[] };

/* -------------------------------------------------------------------------- */
/* published model constants                                                  */
/* -------------------------------------------------------------------------- */

export const POSITION_VERDICT_ASSET_DEFAULT = "SOL";

export const POSITION_VERDICT_WEIGHTS = { momentum: 0.5, eventRisk: 0.25, liquidity: 0.25 } as const;

export const POSITION_VERDICT_MODEL = {
  /** A move of this many percent saturates the momentum sub-score. */
  momentumScalePct: { change24h: 8, change7d: 14, change30d: 30 },
  /** Weights of the momentum sub-scores, renormalised over the fields present. */
  momentumWeight: { change24h: 0.2, change7d: 0.3, change30d: 0.5 },
  /** Points subtracted from the event-risk component per calendar event. */
  eventPenalty: { importance3: 20, importance2: 8 },
  /** Points subtracted per risk flag published in the brief. */
  briefFlagPenalty: 10,
  /** Weekly USDC supply growth (or contraction) in percent that saturates the supply-trend sub-score. */
  usdcWeeklyGrowthSaturationPct: 1,
  /** Penalties to payment-rail health (doubled into the -100..100 component). */
  railPenalty: { paused: 50, blacklistPerAddress: 5, blacklistMax: 25, incompleteWeek: 10, openGap: 5 },
  /** Coverage-based confidence: base plus each available input plus a gap-free bonus. */
  confidence: { base: 0.4, briefRow: 0.15, eventRisk: 0.15, usdcRow: 0.15, noGaps: 0.15 },
} as const;

export interface PositionSizeBand {
  readonly minScore: number;
  readonly action: PositionAction;
  readonly targetSizePct: PositionSizePct;
  readonly meaning: string;
}

/** Bands are tried in order; the first band whose `minScore` is <= score wins. */
export const POSITION_SIZE_BANDS: readonly PositionSizeBand[] = [
  { minScore: 35, action: "ADD", targetSizePct: 100, meaning: "full maximum allocation" },
  { minScore: 10, action: "HOLD", targetSizePct: 75, meaning: "three quarters of maximum allocation" },
  { minScore: -10, action: "HOLD", targetSizePct: 50, meaning: "half of maximum allocation" },
  { minScore: -35, action: "TRIM", targetSizePct: 25, meaning: "a quarter of maximum allocation" },
  { minScore: Number.NEGATIVE_INFINITY, action: "EXIT", targetSizePct: 0, meaning: "no allocation" },
];

export const POSITION_VERDICT_DISCLAIMER =
  "Deterministic sizing aid derived only from the cited paid payloads; not investment advice, not an order and not a forecast. targetSizePct is a fraction of a maximum allocation you have already decided is acceptable for this asset.";

/** Pick the sizing band for a score (the rounded composite). */
export function selectPositionSizeBand(score: number): PositionSizeBand {
  for (const band of POSITION_SIZE_BANDS) {
    if (score >= band.minScore) return band;
  }
  return POSITION_SIZE_BANDS[POSITION_SIZE_BANDS.length - 1];
}

/* -------------------------------------------------------------------------- */
/* small helpers                                                              */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function round2(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatNumber(value: number): string {
  return String(value);
}

function formatSigned(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
}

function parsePaid<K extends BiqResourceId>(resource: K, payload: unknown): BiqResourceBodyMap[K] {
  const parsed = BIQ_OUTPUT_SCHEMAS[resource].safeParse(payload);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw biqError(
      `The position verdict needs a valid paid /${resource} body, but the supplied payload did not match the output schema (${issues}). No verdict was produced.`,
      "BIQ_OUTPUT_INVALID",
    );
  }
  return parsed.data as BiqResourceBodyMap[K];
}

/**
 * Resolve a citation path against a payload. Supports dotted object keys and
 * `[index]` array access, e.g. `data.coins[2].change30d` or `data[0].paused`.
 * Returns `undefined` when any segment is missing.
 */
export function resolveVerdictField(payload: unknown, field: string): unknown {
  let current: unknown = payload;
  for (const match of field.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    const name = match[1];
    const index = match[2];
    if (index !== undefined) {
      if (!Array.isArray(current)) return undefined;
      current = current[Number(index)];
    } else {
      if (!isRecord(current) || name === undefined) return undefined;
      if (!Object.prototype.hasOwnProperty.call(current, name)) return undefined;
      current = current[name];
    }
  }
  return current;
}

function collectNumericLeaves(value: unknown, out: number[]): void {
  if (typeof value === "number" && Number.isFinite(value)) {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectNumericLeaves(item, out);
    return;
  }
  if (isRecord(value)) {
    for (const item of Object.values(value)) collectNumericLeaves(item, out);
  }
}

function sameNumber(left: number, right: number): boolean {
  if (left === right) return true;
  const scale = Math.max(Math.abs(left), Math.abs(right), 1);
  return Math.abs(left - right) <= scale * 1e-6;
}

/** A number not glued to a word or a dot: "change30d" and "30d" are not numbers here. */
const NUMBER_TOKEN = /(?<![\w.])(-?\d+(?:\.\d+)?)(?![\w.])/g;

/* -------------------------------------------------------------------------- */
/* grounding                                                                  */
/* -------------------------------------------------------------------------- */

function checkCitation(
  item: VerdictCitation,
  payloads: PositionVerdictPayloads,
  leaves: readonly number[],
  label: string,
  index: number,
): string[] {
  const problems: string[] = [];
  const tag = `${label}[${index}] ${item.source}.${item.field}`;
  const payload = payloads[item.source];
  if (payload === null || payload === undefined) {
    return [`${tag}: the ${item.source} payload was not paid for`];
  }
  const actual = resolveVerdictField(payload, item.field);
  if (actual === undefined) {
    return [`${tag}: path not found in the paid payload`];
  }
  const expectedNumber = finiteNumber(item.value);
  const actualNumber = finiteNumber(actual);
  const valueMatches =
    expectedNumber !== null && actualNumber !== null ? sameNumber(actualNumber, expectedNumber) : actual === item.value;
  if (!valueMatches) {
    problems.push(`${tag}: cites ${JSON.stringify(item.value)} but the paid payload has ${JSON.stringify(actual)}`);
  }
  if (item.kind === "quote") {
    if (typeof item.text !== "string" || item.text.length === 0) {
      problems.push(`${tag}: quote citation has no text`);
    } else {
      if (actual !== item.text) problems.push(`${tag}: quoted text does not appear verbatim at the cited field`);
      if (item.value !== item.text) problems.push(`${tag}: quote value differs from its text`);
    }
  } else if (item.kind === "number") {
    if (expectedNumber === null) problems.push(`${tag}: number citation does not carry a finite number`);
  } else if (item.kind === "boolean") {
    if (typeof item.value !== "boolean") problems.push(`${tag}: boolean citation does not carry a boolean`);
  } else {
    problems.push(`${tag}: unknown citation kind ${JSON.stringify((item as { kind?: unknown }).kind)}`);
  }
  if (typeof item.say !== "string" || item.say.length === 0) {
    problems.push(`${tag}: citation has no sentence`);
  } else {
    for (const match of item.say.matchAll(NUMBER_TOKEN)) {
      const token = match[0];
      const number = Number(token);
      if (!Number.isFinite(number)) continue;
      if (expectedNumber !== null && sameNumber(number, expectedNumber)) continue;
      if (leaves.some((leaf) => sameNumber(number, leaf))) continue;
      problems.push(`${tag}: the number ${token} in the sentence is not the cited value and is not in the paid payloads`);
    }
  }
  return problems;
}

/**
 * Check every citation in the verdict's evidence and risk lists against the
 * paid payloads. Returns an empty list only when every one resolves.
 */
export function verifyVerdictGrounding(
  verdict: Pick<PositionVerdictDraft, "evidence" | "risks">,
  payloads: PositionVerdictPayloads,
): string[] {
  const leaves: number[] = [];
  for (const source of ["brief", "event-risk", "stablecoins"] as const) {
    collectNumericLeaves(payloads[source] ?? null, leaves);
  }
  const problems: string[] = [];
  verdict.evidence.forEach((item, index) => problems.push(...checkCitation(item, payloads, leaves, "evidence", index)));
  verdict.risks.forEach((item, index) => problems.push(...checkCitation(item, payloads, leaves, "risk", index)));
  return problems;
}

/* -------------------------------------------------------------------------- */
/* verdict construction                                                       */
/* -------------------------------------------------------------------------- */

interface CoinLookup {
  index: number;
  row: BriefBody["data"]["coins"][number];
}

function findCoin(coins: readonly BriefBody["data"]["coins"][number][], asset: string): CoinLookup | null {
  let index = coins.findIndex((row) => row.symbol.trim().toUpperCase() === asset);
  if (index < 0) index = coins.findIndex((row) => row.coinId.trim().toUpperCase() === asset);
  return index < 0 ? null : { index, row: coins[index] };
}

interface CalendarEvent {
  source: "brief" | "event-risk";
  index: number;
  date: string;
  title: string;
  importance: number;
}

function addEvents(
  target: Map<string, CalendarEvent>,
  source: CalendarEvent["source"],
  events: ReadonlyArray<{ date: string; title: string; importance?: number | null | undefined }>,
  overwrite: boolean,
): void {
  events.forEach((event, index) => {
    const importance = finiteNumber(event.importance);
    if (importance === null || importance < 2) return;
    const title = event.title.trim();
    if (title.length === 0) return;
    const key = `${event.date.trim()}|${title.replace(/\s+/g, " ").toLowerCase()}`;
    if (!overwrite && target.has(key)) return;
    target.set(key, { source, index, date: event.date, title: event.title, importance });
  });
}

/**
 * Build the verdict draft without running the final verification. Exported
 * so tests and auditors can tamper with a draft and prove that
 * `verifyPositionVerdict` / `assertPositionVerdictGrounded` reject it.
 * Most callers should use `computePositionVerdict`, which never returns an
 * ungrounded conclusion.
 */
export function buildPositionVerdict(
  payloads: PositionVerdictPayloads,
  options: PositionVerdictOptions = {},
): PositionVerdictDraft {
  const asset = (options.asset ?? POSITION_VERDICT_ASSET_DEFAULT).trim().toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(asset)) {
    throw biqError("asset must be a short ticker such as SOL.", "BIQ_CONFIG_ERROR");
  }
  const gaps: string[] = [];
  const evidence: VerdictEvidenceItem[] = [];
  const risks: VerdictRiskItem[] = [];

  const brief: BriefBody | null = payloads.brief === null || payloads.brief === undefined ? null : (parsePaid("brief", payloads.brief) as BriefBody);
  const eventRisk: EventRiskBody | null =
    payloads["event-risk"] === null || payloads["event-risk"] === undefined
      ? null
      : (parsePaid("event-risk", payloads["event-risk"]) as EventRiskBody);
  const stablecoins: StablecoinSupplyBody | null =
    payloads.stablecoins === null || payloads.stablecoins === undefined
      ? null
      : (parsePaid("stablecoins", payloads.stablecoins) as StablecoinSupplyBody);

  if (brief === null) {
    throw biqError(
      `The position verdict needs the paid /brief payload for ${asset}, but none was supplied. No verdict was produced.`,
      "BIQ_VERDICT_NO_ASSET_DATA",
    );
  }
  if (eventRisk === null) gaps.push("event-risk calendar was not supplied; only brief events and flags were counted");
  if (stablecoins === null) gaps.push("stablecoin snapshot was not supplied; liquidity component is 0");

  // ---- momentum: the asset row in the paid market brief --------------------
  const coin = findCoin(brief.data.coins, asset);
  if (coin === null) {
    const seen = brief.data.coins.map((row) => row.symbol).join(", ");
    throw biqError(
      `The paid /brief payload has no coin row for ${asset} (rows: ${seen || "none"}). No verdict was produced.`,
      "BIQ_VERDICT_NO_ASSET_DATA",
    );
  }
  // Report the ticker as published in the matched row, even when the caller
  // addressed the coin by its coinId (e.g. "solana" resolves to asset "SOL").
  const canonicalAsset = coin.row.symbol.trim().toUpperCase() || asset;
  const momentumTerms: Array<{ value: number; weight: number }> = [];
  const fields: Array<{ key: "change24h" | "change7d" | "change30d"; label: string }> = [
    { key: "change24h", label: "24h" },
    { key: "change7d", label: "7d" },
    { key: "change30d", label: "30d" },
  ];
  for (const field of fields) {
    const value = finiteNumber(coin.row[field.key]);
    if (value === null) {
      gaps.push(`market brief row for ${canonicalAsset} has no numeric ${field.key}`);
      continue;
    }
    const scale = POSITION_VERDICT_MODEL.momentumScalePct[field.key];
    const weight = POSITION_VERDICT_MODEL.momentumWeight[field.key];
    momentumTerms.push({ value: clamp(value / scale, -1, 1), weight });
    evidence.push({
      kind: "number",
      source: "brief",
      field: `data.coins[${coin.index}].${field.key}`,
      value,
      say: `${canonicalAsset} moved ${formatNumber(value)}% over ${field.label}`,
    });
  }
  if (momentumTerms.length === 0) {
    throw biqError(
      `The paid /brief row for ${canonicalAsset} carries no numeric 24h/7d/30d change. There is no asset-specific evidence to size a position from; no verdict was produced.`,
      "BIQ_VERDICT_NO_ASSET_DATA",
    );
  }
  const price = finiteNumber(coin.row.price);
  if (price !== null) {
    evidence.push({
      kind: "number",
      source: "brief",
      field: `data.coins[${coin.index}].price`,
      value: price,
      say: `${canonicalAsset} price in the paid brief: ${formatNumber(price)} USD`,
    });
  } else {
    gaps.push(`market brief row for ${canonicalAsset} has no numeric price`);
  }
  const rank = finiteNumber(coin.row.marketCapRank);
  if (rank !== null) {
    evidence.push({
      kind: "number",
      source: "brief",
      field: `data.coins[${coin.index}].marketCapRank`,
      value: rank,
      say: `${canonicalAsset} market-cap rank in the paid brief: ${formatNumber(rank)}`,
    });
  }
  const momentumWeightSum = momentumTerms.reduce((sum, term) => sum + term.weight, 0);
  const momentum = 100 * momentumTerms.reduce((sum, term) => sum + term.weight * term.value, 0) / momentumWeightSum;

  // ---- event risk: brief events + the dedicated calendar, deduplicated -----
  const calendar = new Map<string, CalendarEvent>();
  addEvents(calendar, "brief", brief.data.events, false);
  if (eventRisk !== null) addEvents(calendar, "event-risk", eventRisk.data.events, true);
  const orderedEvents = Array.from(calendar.values()).sort(
    (a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title),
  );
  let eventPenalty = 0;
  for (const event of orderedEvents) {
    const penalty = event.importance >= 3 ? POSITION_VERDICT_MODEL.eventPenalty.importance3 : POSITION_VERDICT_MODEL.eventPenalty.importance2;
    eventPenalty += penalty;
    const prefix = `data.events[${event.index}]`;
    evidence.push({
      kind: "number",
      source: event.source,
      field: `${prefix}.importance`,
      value: event.importance,
      say: `Event importance: ${formatNumber(event.importance)}`,
    });
    evidence.push({
      kind: "quote",
      source: event.source,
      field: `${prefix}.date`,
      value: event.date,
      text: event.date,
      say: "Event date on the paid calendar",
    });
    risks.push({
      kind: "quote",
      source: event.source,
      field: `${prefix}.title`,
      value: event.title,
      text: event.title,
      say: "High-importance event on the paid calendar",
      penalty,
    });
  }
  let flagPenalty = 0;
  brief.data.flags.forEach((flag, index) => {
    if (flag.trim().length === 0) {
      gaps.push("market brief contains an empty risk flag; ignored");
      return;
    }
    const penalty = POSITION_VERDICT_MODEL.briefFlagPenalty;
    flagPenalty += penalty;
    risks.push({
      kind: "quote",
      source: "brief",
      field: `data.flags[${index}]`,
      value: flag,
      text: flag,
      say: "Risk flag published in the paid market brief",
      penalty,
    });
  });
  const eventRiskScore = clamp(100 - eventPenalty - flagPenalty, -100, 100);

  // ---- liquidity: USDC supply trend + payment-rail health ------------------
  let supplyTrendScore = 0;
  let railHealthScore = 0;
  let usdcRows = 0;
  if (stablecoins !== null) {
    let delta7 = 0;
    let totalSupplySum = 0;
    let haveDelta = false;
    let haveTotal = false;
    let railPenalty = 0;
    stablecoins.data.forEach((row, index) => {
      if (row.token.trim().toUpperCase() !== "USDC") return;
      usdcRows += 1;
      const chain = row.chain;
      const d7 = finiteNumber(row.supplyChange.d7);
      if (d7 !== null) {
        delta7 += d7;
        haveDelta = true;
        evidence.push({
          kind: "number",
          source: "stablecoins",
          field: `data[${index}].supplyChange.d7`,
          value: d7,
          say: `USDC on ${chain} supply change over 7d: ${formatNumber(d7)}`,
        });
      } else {
        gaps.push(`stablecoin row for USDC on ${chain} has no numeric supplyChange.d7`);
      }
      const totalSupply = finiteNumber(row.totalSupply);
      if (totalSupply !== null) {
        totalSupplySum += totalSupply;
        haveTotal = true;
        evidence.push({
          kind: "number",
          source: "stablecoins",
          field: `data[${index}].totalSupply`,
          value: totalSupply,
          say: `USDC on ${chain} total supply: ${formatNumber(totalSupply)}`,
        });
      } else {
        gaps.push(`stablecoin row for USDC on ${chain} has no numeric totalSupply`);
      }
      if (row.paused === true) {
        railPenalty += POSITION_VERDICT_MODEL.railPenalty.paused;
        risks.push({
          kind: "boolean",
          source: "stablecoins",
          field: `data[${index}].paused`,
          value: true,
          say: `USDC on ${chain} contract is paused`,
          penalty: POSITION_VERDICT_MODEL.railPenalty.paused,
        });
      } else {
        evidence.push({
          kind: "boolean",
          source: "stablecoins",
          field: `data[${index}].paused`,
          value: false,
          say: `USDC on ${chain} contract paused: false`,
        });
      }
      const blacklistAdds = finiteNumber(row.blacklist?.adds30d);
      if (blacklistAdds !== null && blacklistAdds > 0) {
        const penalty = Math.min(
          POSITION_VERDICT_MODEL.railPenalty.blacklistMax,
          POSITION_VERDICT_MODEL.railPenalty.blacklistPerAddress * blacklistAdds,
        );
        railPenalty += penalty;
        risks.push({
          kind: "number",
          source: "stablecoins",
          field: `data[${index}].blacklist.adds30d`,
          value: blacklistAdds,
          say: `USDC on ${chain} added ${formatNumber(blacklistAdds)} blacklist addresses in 30d`,
          penalty,
        });
      }
      const completeDays = finiteNumber(row.completeDays7d);
      if (completeDays !== null && completeDays < 7) {
        railPenalty += POSITION_VERDICT_MODEL.railPenalty.incompleteWeek;
        risks.push({
          kind: "number",
          source: "stablecoins",
          field: `data[${index}].completeDays7d`,
          value: completeDays,
          say: `USDC on ${chain} snapshot has only ${formatNumber(completeDays)} complete days in the last 7d`,
          penalty: POSITION_VERDICT_MODEL.railPenalty.incompleteWeek,
        });
      }
      const openGaps = finiteNumber(row.openGaps);
      if (openGaps !== null && openGaps > 0) {
        railPenalty += POSITION_VERDICT_MODEL.railPenalty.openGap;
        risks.push({
          kind: "number",
          source: "stablecoins",
          field: `data[${index}].openGaps`,
          value: openGaps,
          say: `USDC on ${chain} snapshot reports ${formatNumber(openGaps)} open data gaps`,
          penalty: POSITION_VERDICT_MODEL.railPenalty.openGap,
        });
      }
    });
    if (usdcRows === 0) {
      gaps.push("stablecoin snapshot has no USDC row; liquidity component is 0");
    } else {
      if (haveDelta && haveTotal && totalSupplySum > 0) {
        const growthPct = (100 * delta7) / totalSupplySum;
        supplyTrendScore = 100 * clamp(growthPct / POSITION_VERDICT_MODEL.usdcWeeklyGrowthSaturationPct, -1, 1);
      } else {
        gaps.push("USDC rows lack a 7d supply change or total supply; supply trend is 0");
      }
      railHealthScore = 100 - 2 * Math.min(100, railPenalty);
    }
  }
  const liquidity = 0.5 * supplyTrendScore + 0.5 * railHealthScore;

  // ---- composite, size band, confidence ------------------------------------
  const momentumOut = round2(momentum);
  const eventRiskOut = round2(eventRiskScore);
  const liquidityOut = round2(liquidity);
  const composite =
    POSITION_VERDICT_WEIGHTS.momentum * momentum +
    POSITION_VERDICT_WEIGHTS.eventRisk * eventRiskScore +
    POSITION_VERDICT_WEIGHTS.liquidity * liquidity;
  const score = round2(composite);
  const band = selectPositionSizeBand(score);

  let confidence: number = POSITION_VERDICT_MODEL.confidence.base;
  confidence += POSITION_VERDICT_MODEL.confidence.briefRow;
  if (eventRisk !== null) confidence += POSITION_VERDICT_MODEL.confidence.eventRisk;
  if (usdcRows > 0) confidence += POSITION_VERDICT_MODEL.confidence.usdcRow;
  if (gaps.length === 0) confidence += POSITION_VERDICT_MODEL.confidence.noGaps;
  confidence = round2(clamp(confidence, 0, 1));

  const stablecoinDays: string[] = [];
  if (stablecoins !== null) {
    for (const row of stablecoins.data) {
      if (row.token.trim().toUpperCase() !== "USDC") continue;
      if (!stablecoinDays.includes(row.asOfDay)) stablecoinDays.push(row.asOfDay);
    }
  }

  return {
    kind: "biq-position-sizing-verdict",
    version: 1,
    asset: canonicalAsset,
    coinId: coin.row.coinId,
    action: band.action,
    targetSizePct: band.targetSizePct,
    score,
    confidence,
    weights: { ...POSITION_VERDICT_WEIGHTS },
    components: { momentum: momentumOut, eventRisk: eventRiskOut, liquidity: liquidityOut },
    priceUsd: price,
    asOf: {
      brief: brief.data.asOf,
      eventRiskFrom: eventRisk?.data.from ?? null,
      eventRiskDays: eventRisk?.data.days ?? null,
      stablecoinDays,
    },
    evidence,
    risks,
    dataGaps: gaps,
    disclaimer: POSITION_VERDICT_DISCLAIMER,
  };
}

/* -------------------------------------------------------------------------- */
/* verification + the only public way to obtain a verdict                    */
/* -------------------------------------------------------------------------- */

/**
 * Ground every citation and recompute the verdict from the same payloads.
 * Returns the problems instead of throwing, so callers can inspect failures.
 */
export function verifyPositionVerdict(
  verdict: PositionVerdictDraft | PositionVerdict,
  payloads: PositionVerdictPayloads,
  options: PositionVerdictOptions = {},
): VerdictVerification {
  const groundingProblems = verifyVerdictGrounding(verdict, payloads);
  const consistencyProblems: string[] = [];
  try {
    const expected = buildPositionVerdict(payloads, options.asset !== undefined ? options : { asset: verdict.asset });
    const conclusionFields = ["asset", "coinId", "action", "targetSizePct", "score", "confidence"] as const;
    for (const key of conclusionFields) {
      if (verdict[key] !== expected[key]) {
        consistencyProblems.push(`${key} is ${JSON.stringify(verdict[key])} but recomputation over the paid payloads gives ${JSON.stringify(expected[key])}`);
      }
    }
    for (const key of ["momentum", "eventRisk", "liquidity"] as const) {
      if (verdict.components?.[key] !== expected.components[key]) {
        consistencyProblems.push(`components.${key} is ${JSON.stringify(verdict.components?.[key])} but recomputation gives ${JSON.stringify(expected.components[key])}`);
      }
    }
    if (verdict.kind !== expected.kind || verdict.version !== expected.version) {
      consistencyProblems.push("verdict kind/version does not match the position-sizing verdict schema");
    }
    if (JSON.stringify(verdict.weights) !== JSON.stringify(expected.weights)) {
      consistencyProblems.push("weights differ from the published model weights");
    }
    if (JSON.stringify(verdict.evidence) !== JSON.stringify(expected.evidence)) {
      consistencyProblems.push("evidence list differs from a recomputation over the paid payloads");
    }
    if (JSON.stringify(verdict.risks) !== JSON.stringify(expected.risks)) {
      consistencyProblems.push("risk list differs from a recomputation over the paid payloads");
    }
    if (JSON.stringify(verdict.dataGaps) !== JSON.stringify(expected.dataGaps)) {
      consistencyProblems.push("dataGaps differs from a recomputation over the paid payloads");
    }
  } catch (error) {
    consistencyProblems.push(`could not recompute verdict from the paid payloads: ${error instanceof Error ? error.message : String(error)}`);
  }
  const problems = [...groundingProblems, ...consistencyProblems];
  return {
    verified: problems.length === 0,
    citationsChecked: (verdict.evidence?.length ?? 0) + (verdict.risks?.length ?? 0),
    groundingProblems,
    consistencyProblems,
    problems,
  };
}

/**
 * Throw `BIQ_VERDICT_UNGROUNDED` (carrying `.problems`) unless the verdict is
 * fully grounded and reproduced by recomputation. Returns the verification
 * record when it passes.
 */
export function assertPositionVerdictGrounded(
  verdict: PositionVerdictDraft | PositionVerdict,
  payloads: PositionVerdictPayloads,
  options: PositionVerdictOptions = {},
): VerdictVerification {
  const verification = verifyPositionVerdict(verdict, payloads, options);
  if (!verification.verified) {
    const error = biqError(
      `Position verdict refused: ${verification.problems.length} problem(s); ${verification.problems.slice(0, 3).join("; ")}`,
      "BIQ_VERDICT_UNGROUNDED",
      { problems: verification.problems },
    );
    throw error;
  }
  return verification;
}

/**
 * Fuse the three paid payloads into one grounded Solana position-sizing
 * verdict. Throws instead of returning a verdict when:
 *   - a supplied payload is malformed (`BIQ_OUTPUT_INVALID`);
 *   - the paid brief has no usable row for the asset (`BIQ_VERDICT_NO_ASSET_DATA`);
 *   - any citation fails to resolve or the conclusion is not reproduced by
 *     recomputation (`BIQ_VERDICT_UNGROUNDED`).
 */
export function computePositionVerdict(
  payloads: PositionVerdictPayloads,
  options: PositionVerdictOptions = {},
): PositionVerdict {
  const draft = buildPositionVerdict(payloads, options);
  const verification = assertPositionVerdictGrounded(draft, payloads, options);
  return {
    ...draft,
    grounding: { verified: true, citationsChecked: verification.citationsChecked },
  };
}

/* -------------------------------------------------------------------------- */
/* rendering                                                                  */
/* -------------------------------------------------------------------------- */

/** Render a verdict (and, when verified, its grounding count) as plain text. */
export function renderPositionVerdict(
  verdict: PositionVerdictDraft | PositionVerdict,
  options: { heading?: string } = {},
): string {
  const lines: string[] = [];
  if (options.heading) lines.push(options.heading, "");
  lines.push(`asset            ${verdict.asset}${verdict.coinId ? ` (coinId ${verdict.coinId})` : ""}`);
  lines.push(
    `verdict          ${verdict.action}  target ${verdict.targetSizePct}% of max ${verdict.asset} allocation  (score ${formatSigned(verdict.score)}, confidence ${verdict.confidence.toFixed(2)})`,
  );
  lines.push(
    `components       momentum ${formatSigned(verdict.components.momentum)}  eventRisk ${formatSigned(verdict.components.eventRisk)}  liquidity ${formatSigned(verdict.components.liquidity)}`,
  );
  lines.push(
    `weights          momentum ${verdict.weights.momentum.toFixed(2)}  eventRisk ${verdict.weights.eventRisk.toFixed(2)}  liquidity ${verdict.weights.liquidity.toFixed(2)}`,
  );
  lines.push(
    `asOf             brief ${verdict.asOf.brief ?? "n/a"} | event-risk ${verdict.asOf.eventRiskFrom ?? "n/a"} (days ${verdict.asOf.eventRiskDays ?? "n/a"}) | stablecoins ${verdict.asOf.stablecoinDays.join(", ") || "n/a"}`,
  );
  lines.push("");
  lines.push(`evidence (${verdict.evidence.length} citations, each resolved in the paid payload):`);
  for (const item of verdict.evidence) {
    lines.push(`  - ${item.source}.${item.field} = ${JSON.stringify(item.value)}`);
    lines.push(`      ${item.say}`);
  }
  lines.push("");
  if (verdict.risks.length > 0) {
    lines.push(`risks (${verdict.risks.length} penalty items):`);
    for (const item of verdict.risks) {
      const shown = item.kind === "quote" ? (item.text ?? String(item.value)) : item.say;
      lines.push(`  - [-${item.penalty}] ${item.source}.${item.field}: ${shown}`);
    }
  } else {
    lines.push("risks            none found in the paid payloads");
  }
  lines.push("");
  if (verdict.dataGaps.length === 0) {
    lines.push("data gaps        none");
  } else {
    lines.push("data gaps:");
    for (const gap of verdict.dataGaps) lines.push(`  - ${gap}`);
  }
  lines.push("");
  if ("grounding" in verdict && verdict.grounding) {
    lines.push(
      `grounding        OK - ${verdict.grounding.citationsChecked} citations resolved in the paid payloads; conclusion reproduced by recomputation`,
    );
  } else {
    lines.push(
      `grounding        pending - run verifyPositionVerdict() (${verdict.evidence.length + verdict.risks.length} citations)`,
    );
  }
  lines.push(`disclaimer       ${verdict.disclaimer}`);
  return lines.join("\n");
}
