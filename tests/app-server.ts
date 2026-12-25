// 画面テスト用のローカルサーバーと、外から読むファイルの使い回し。
import { type BrowserContext, test as base } from "@playwright/test";
// @ts-expect-error scripts/serve.js は型のない開発用スクリプト
import { listen } from "../scripts/serve.js";

let shared: Promise<string> | undefined;

// 1つの worker の中ではサーバーを1台だけ使い回す。
// ポートは OS に選ばせるので、並べて走らせても取り合いにならない。
// データ（IndexedDB など）はテストごとのブラウザ context に分かれている。
// 呼び出し側の server.kill() は残してよい。サーバーは worker と一緒に止まる。
export async function appServer(): Promise<{
  origin: string;
  server: { kill: (signal?: string) => void };
}> {
  shared ??= listen(0) as Promise<string>;
  return { origin: await shared, server: { kill: () => {} } };
}

type Saved = { status: number; headers: Record<string, string>; body: Buffer };
const saved = new Map<string, Saved>();
const EXTERNAL =
  /^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|kininaru\.zou3tokirin3\.workers\.dev\/widget)\//;

// index.html は毎回 Google Fonts（約60ファイル）と「気になる」ウィジェットを読む。
// 1つの worker では、最初に本物から取れた中身をそのまま返す（同じ字形・同じ中身）。
// 取れなかったときは、ふだんどおりネットへ行かせる（ネットがなければ失敗する）。
export async function cacheExternal(context: BrowserContext) {
  await context.route(EXTERNAL, async (route) => {
    const request = route.request();
    const key = `${request.headers()["user-agent"] ?? ""} ${request.url()}`;
    try {
      let hit = request.method() === "GET" ? saved.get(key) : undefined;
      if (!hit && request.method() === "GET") {
        const response = await route.fetch();
        const headers = { ...response.headers() };
        delete headers["content-encoding"];
        delete headers["content-length"];
        hit = {
          status: response.status(),
          headers,
          body: await response.body(),
        };
        if (response.ok()) saved.set(key, hit);
      }
      if (hit) return await route.fulfill(hit);
    } catch {
      // 取れなかった、またはテストが終わって context が閉じた
    }
    await route.continue().catch(() => {});
  });
}

// page / context を使うテストは、この test を使う。
export const test = base.extend({
  context: async ({ context }, use) => {
    await cacheExternal(context);
    await use(context);
  },
});
