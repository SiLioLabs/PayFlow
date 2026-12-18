#!/usr/bin/env tsx
export {
  CHARGE_RESULT_NAMES,
  canScheduleNextBatch,
  decodeEnumVec,
  flushDlq,
  shutdown,
} from "./keeper/runtime.js";
export { resolveEffectiveBatchSize } from "./keeper/discovery.js";
import { fileURLToPath } from "node:url";
import { runMain } from "./keeper/main.js";

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runMain().catch((error) => {
    console.error(`Fatal error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
