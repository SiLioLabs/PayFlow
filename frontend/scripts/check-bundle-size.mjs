import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const KIB = 1024;
const DEFAULT_BUDGETS = {
  "stellar-sdk": 500 * KIB,
  "react-vendor": 200 * KIB,
  default: 300 * KIB,
};
const DEFAULT_CHUNK_BUDGET = 300 * KIB;
const DEFAULT_CHUNK_BUDGETS = {
  "stellar-sdk": 500 * KIB,
  "react-vendor": 200 * KIB,
  wallet: 150 * KIB,
  default: DEFAULT_CHUNK_BUDGET,
};
// Lazily loaded wallet adapter chunks are excluded from the initial JS size.
const LAZY_CHUNK_PATTERN = /(?:^|[-_.])(?:wallet|adapter|walletconnect|freighter|albedo|rabet|klever|lobstr|xbull)/i;

export function isLazyChunk(name) {
  return LAZY_CHUNK_PATTERN.test(name);
}

export function evaluateBundleSizes(
  assets,
  budgets = DEFAULT_BUDGETS,
  chunkBudgets = DEFAULT_CHUNK_BUDGETS,
) {
  return assets.map(({ name, size }) => {
    const chunk = name.startsWith("stellar-sdk-")
      ? "stellar-sdk"
      : name.startsWith("react-vendor-")
        ? "react-vendor"
        : isLazyChunk(name)
          ? "wallet"
          : "default";
    const budget = budgets[chunk] ?? budgets.default;
    const chunkBudget = chunkBudgets[chunk] ?? chunkBudgets.default ?? DEFAULT_CHUNK_BUDGET;

    return {
      name,
      size,
      chunk,
      budget,
      overBudget: size > budget,
      chunkBudget,
      overChunkBudget: size > chunkBudget,
    };
  });
}

export function computeInitialJsSize(assets) {
  return assets
    .filter(({ name }) => !isLazyChunk(name))
    .reduce((total, { size }) => total + size, 0);
}
=======

function checkBuildOutput() {
  const assetsDirectory = fileURLToPath(new URL("../dist/assets/", import.meta.url));
  const assets = readdirSync(assetsDirectory)
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({
      name,
      size: statSync(join(assetsDirectory, name)).size,
    }));

  if (assets.length === 0) {
    throw new Error(`No JavaScript assets found in ${assetsDirectory}`);
  }

  const results = evaluateBundleSizes(assets);
  for (const { name, size, chunk, budget, overBudget, chunkBudget, overChunkBudget } of results) {
    const status = overBudget || overChunkBudget ? "OVER BUDGET" : "OK";
    const lazyTag = isLazyChunk(name) ? " (lazy)" : "";
    console.log(
      `${status}: ${name}${lazyTag} — ${(size / KIB).toFixed(1)} KiB / ${(budget / KIB).toFixed(0)} KiB ` +
        `(chunk ${chunk}: ${(size / KIB).toFixed(1)} KiB / ${(chunkBudget / KIB).toFixed(0)} KiB)`,
    );
  }

  const initialJsSize = computeInitialJsSize(assets);
  console.log(
    `Initial JS size (excluding lazy wallet chunks): ${(initialJsSize / KIB).toFixed(1)} KiB`,
  );

  if (results.some(({ overBudget, overChunkBudget }) => overBudget || overChunkBudget)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    checkBuildOutput();
  } catch (error) {
    console.error(`Bundle size check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
