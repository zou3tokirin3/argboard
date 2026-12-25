import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  // Playwright は実行のたびにこのフォルダを消す。test-results/ の直下は消さない。
  outputDir: "test-results/playwright",
  use: {
    headless: true,
  },
  // テストごとに新しいブラウザ context なので、保存データは混ざらない。
  // サーバーは worker ごとに1台（tests/app-server.ts）。
  fullyParallel: true,
});
