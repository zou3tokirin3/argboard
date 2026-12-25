import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  // Playwright は実行のたびにこのフォルダを消す。test-results/ の直下は消さない。
  outputDir: "test-results/playwright",
  use: {
    headless: true,
    // GitHub Actions で落ちたときだけ、trace と画像を残す（ci.yml が7日だけ置く）。
    trace: process.env.CI ? "retain-on-failure" : "off",
    screenshot: process.env.CI ? "only-on-failure" : "off",
  },
  // test.only の消し忘れで、ほかのテストが黙って飛ばされないようにする。
  forbidOnly: !!process.env.CI,
  // テストごとに新しいブラウザ context なので、保存データは混ざらない。
  // サーバーは worker ごとに1台（tests/app-server.ts）。
  fullyParallel: true,
});
