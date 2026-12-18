/**
 * Offline position-sizing verdict demo.
 *
 *   pnpm verdict                 # SOL verdict over the bundled sample bodies
 *   pnpm verdict -- --json       # the same verdict as JSON
 *   pnpm verdict -- --asset ETH  # another coin from the sample brief
 *
 * Uses only fixtures/samples.ts (synthetic sample values shaped like the
 * catalog responses; NOT live quotes). No network, no key, no wallet, no
 * USDC. The live version of the same computation would buy three resources
 * for $0.08 on Base: /brief $0.01 + /event-risk $0.05 + /stablecoins $0.02.
 */
import { sampleBriefBody, sampleEventRiskBody, sampleStablecoinSupplyBody } from "../fixtures/samples.ts";
import {
  computePositionVerdict,
  POSITION_VERDICT_ASSET_DEFAULT,
  renderPositionVerdict,
  type PositionVerdictPayloads,
} from "../src/verdict.ts";

interface Cli {
  asset: string;
  json: boolean;
}

function parseArgs(argv: readonly string[]): Cli {
  const cli: Cli = { asset: POSITION_VERDICT_ASSET_DEFAULT, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      cli.json = true;
    } else if (arg === "--asset") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error("--asset needs a ticker, e.g. --asset SOL");
      cli.asset = value;
      i += 1;
    } else if (arg.startsWith("--asset=")) {
      cli.asset = arg.slice("--asset=".length);
    } else if (arg === "--help" || arg === "-h") {
      throw new Error("usage: position-verdict.ts [--asset SOL] [--json]");
    } else {
      throw new Error(`unknown argument ${JSON.stringify(arg)}; usage: position-verdict.ts [--asset SOL] [--json]`);
    }
  }
  return cli;
}

try {
  const cli = parseArgs(process.argv.slice(2));
  const payloads: PositionVerdictPayloads = {
    brief: sampleBriefBody,
    "event-risk": sampleEventRiskBody,
    stablecoins: sampleStablecoinSupplyBody,
  };
  // computePositionVerdict verifies every citation and recomputes the
  // conclusion; an ungrounded verdict is never printed.
  const verdict = computePositionVerdict(payloads, { asset: cli.asset });
  if (cli.json) {
    console.log(JSON.stringify(verdict, null, 2));
  } else {
    console.log(
      renderPositionVerdict(verdict, {
        heading:
          "OFFLINE POSITION-SIZING VERDICT - fixtures/samples.ts (synthetic sample values, NOT live quotes).\nNo network, no key, no wallet, no USDC moved. A live run would buy /brief $0.01 + /event-risk $0.05 + /stablecoins $0.02 = $0.08 on Base.",
      }),
    );
  }
} catch (error) {
  console.error(`position-verdict: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
