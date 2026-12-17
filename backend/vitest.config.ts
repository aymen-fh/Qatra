import { defineConfig } from "vitest/config";

// the first run downloads a MongoDB binary (cached afterwards)
export default defineConfig({ test: { hookTimeout: 300_000, testTimeout: 30_000, fileParallelism: false } });
