import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "coverage"]);
const TEXT_EXTENSIONS = new Set([".ts", ".js", ".mjs", ".cjs", ".json", ".md", ".yml", ".yaml", ".txt", ".html", ".toml", ".example"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function readRepoFile(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

/** Public hashes that are allowed to look like 64 hex chars: synthetic mock tx + catalog example tx + real paid tx. */
function allowedPublicHashes(): Set<string> {
  const allowed = new Set<string>([
    `0x${"ab".repeat(32)}`, // fixtures/x402-wire.ts MOCK_TX (synthetic)
    "0xa3882486b33022b13418134cc5c02d6a7e0613ed86de8e31f36e86fab96edbed", // catalog example lastControlEvent.tx in fixtures/samples.ts
    "0x9700195f10f1a635f08284131c3e293a721243f312fed519ba224c707793d51c", // real paid Signed Oracle call 2026-12-18 (/oracle/price/cbBTC, $0.03)
  ]);
  const paidEvidence = join(ROOT, "evidence", "paid-call-output.json");
  if (existsSync(paidEvidence)) {
    const tx = JSON.parse(readFileSync(paidEvidence, "utf8"))?.receipt?.transaction;
    if (typeof tx === "string" && /^0x[0-9a-fA-F]{64}$/.test(tx)) allowed.add(tx.toLowerCase());
  }
  // Public Signed Oracle digests: the report digest / feedId / metaHash of the captured
  // oracle/price/cbBTC response and the daily-log root. These are signed *public* values
  // (the whole point is that anyone can verify them), not secrets.
  for (const name of ["price-cbbtc.json", "log-2026-12-18.json"]) {
    const p = join(ROOT, "fixtures", "oracle", name);
    if (!existsSync(p)) continue;
    for (const m of readFileSync(p, "utf8").matchAll(/0x[0-9a-fA-F]{64}/g)) allowed.add(m[0].toLowerCase());
  }
  return allowed;
}

test("no secrets: no private keys, tokens, mnemonics or env files anywhere in the repository", () => {
  const files = walk(ROOT);
  assert.ok(files.length > 10, "repository content should be present");
  const allowed = allowedPublicHashes();
  const tokenPatterns: Array<[string, RegExp]> = [
    ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
    ["npm token", /\bnpm_[A-Za-z0-9]{36,}\b/],
    ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
    ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
    ["PEM private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ["hard-coded key assignment", /\b(?:BIQ_PRIVATE_KEY|PRIVATE_KEY|MNEMONIC|SEED_PHRASE)\s*[:=]\s*["'`]?0x[0-9a-fA-F]{64}\b/],
  ];
  for (const file of files) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    const base = rel.split("/").pop() ?? "";
    assert.equal(/^\.env(?:\.|$)/.test(base), false, `env file must never be committed: ${rel}`);
    assert.equal(/\.(?:pem|key|p12|pfx)$/i.test(base), false, `key-like file must never be committed: ${rel}`);
    if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase()) && !base.endsWith(".example")) continue;
    const text = readFileSync(file, "utf8");
    for (const [label, pattern] of tokenPatterns) {
      assert.equal(pattern.test(text), false, `${label} pattern found in ${rel}`);
    }
    // Every 0x-prefixed 32-byte hex string must be an explicitly allowlisted PUBLIC hash.
    for (const match of text.matchAll(/0x[0-9a-fA-F]{64}/g)) {
      assert.equal(
        allowed.has(match[0].toLowerCase()),
        true,
        `unexplained 32-byte hex string in ${rel}: ${match[0].slice(0, 10)}... (if it is a public tx hash, add it to the allowlist deliberately; if it is a key, remove it now)`,
      );
    }
  }
  assert.equal(existsSync(join(ROOT, ".env")), false);
  const gitignore = readRepoFile(".gitignore");
  for (const line of ["node_modules/", "dist/", ".env", ".env.*", "*.log"]) {
    assert.ok(gitignore.split(/\r?\n/).includes(line), `.gitignore must ignore ${line}`);
  }
});

test("license, package metadata and scripts are coherent", () => {
  const license = readRepoFile("LICENSE");
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 oleenwang/);
  const pkg = JSON.parse(readRepoFile("package.json"));
  assert.equal(pkg.name, "biq-x402-solana-agent-kit");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.private, undefined, "package is not marked private; it is a public MIT repo");
  assert.ok(pkg.engines.node.includes("22.18"));
  assert.equal(pkg.exports["."].import, "./dist/index.js");
  assert.equal(pkg.exports["."].types, "./dist/index.d.ts");
  for (const script of ["test", "typecheck", "build", "probe", "demo", "paid"]) {
    assert.equal(typeof pkg.scripts[script], "string", `package.json needs a ${script} script`);
  }
  assert.equal(pkg.dependencies["solana-agent-kit"], "2.0.10");
  assert.equal(pkg.dependencies["@x402/fetch"], "2.34.0");
  assert.equal(pkg.dependencies["@x402/evm"], "2.34.0");
  assert.equal(pkg.dependencies.viem, "2.58.13");
  assert.equal(pkg.dependencies.zod.startsWith("3."), true, "zod 3 matches the version SAK's Action.schema types use");
});

test("CI workflow runs install, typecheck, tests, build and the offline demo on Node 22.18 and 24", () => {
  const ci = readRepoFile(".github/workflows/ci.yml");
  for (const needle of [
    "on:",
    "push:",
    "branches: [main]",
    "pnpm install --frozen-lockfile",
    "pnpm typecheck",
    "pnpm test",
    "pnpm build",
    "pnpm demo",
    'node-version: ["22.18", "24"]',
    "pnpm/action-setup@v4",
    "actions/setup-node@v4",
    "actions/checkout@v4",
  ]) {
    assert.ok(ci.includes(needle), `CI workflow should contain: ${needle}`);
  }
});

test("README covers what/why/install/usage/real paid call/security/tests/architecture/license", () => {
  const readme = readRepoFile("README.md");
  assert.ok(readme.length > 6000, "README should be a substantive guide");
  const required: Array<[string, RegExp]> = [
    ["what it is", /Solana Agent Kit/i],
    ["why SAK users need it", /why/i],
    ["install", /pnpm install|npm install/],
    ["usage with agent.use", /\.use\(/],
    ["real paid call", /paid call/i],
    ["tx hash", /0x[0-9a-fA-F]{64}/],
    ["basescan link", /basescan\.org\/tx\//],
    ["x402 fetch", /@x402\/fetch/],
    ["x402 evm", /@x402\/evm/],
    ["Base network", /eip155:8453/],
    ["key env", /BIQ_PRIVATE_KEY/],
    ["price pin", /expectedAtomicAmount|pinned price/i],
    ["cap", /\$0\.05/],
    ["probe", /probe/i],
    ["offline mock tests", /mock/i],
    ["security limits", /Security/i],
    ["architecture", /Architecture/i],
    ["license", /MIT/],
    ["no secrets", /never commit|never log|do not commit/i],
  ];
  for (const [label, pattern] of required) {
    assert.match(readme, pattern, `README must cover ${label}`);
  }
  const paidEvidence = join(ROOT, "evidence", "paid-call-output.json");
  if (existsSync(paidEvidence)) {
    const tx = JSON.parse(readFileSync(paidEvidence, "utf8"))?.receipt?.transaction;
    assert.equal(typeof tx, "string");
    assert.ok(readme.includes(tx), "README must record the real paid-call transaction hash");
    assert.ok(readme.includes(`https://basescan.org/tx/${tx}`), "README must link the real tx on Basescan");
  }
});

test("public paid-call evidence, if present, is a real Base transaction with the expected receipt fields", () => {
  const paidEvidence = join(ROOT, "evidence", "paid-call-output.json");
  if (!existsSync(paidEvidence)) return;
  const out = JSON.parse(readFileSync(paidEvidence, "utf8"));
  assert.equal(out.status, "success");
  assert.equal(out.resource, "brief");
  assert.equal(out.priceUsd, "$0.01");
  assert.equal(out.listPriceAtomic, "10000");
  assert.equal(out.data?.source, "Blockchain IQ");
  assert.equal(out.receipt?.network, "eip155:8453");
  assert.equal(out.receipt?.success, true);
  assert.equal(out.receipt?.payer.toLowerCase(), "0x7d3142475b7f1e59908f44990267ba06abeb7b8d");
  assert.match(out.receipt?.transaction ?? "", /^0x[0-9a-fA-F]{64}$/);
});
