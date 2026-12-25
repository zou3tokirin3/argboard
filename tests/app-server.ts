// 画面テスト用のローカルサーバー。1つの worker の中では1台を使い回す。
// ポートは OS に選ばせるので、並べて走らせても取り合いにならない。
// データ（IndexedDB など）はテストごとのブラウザ context に分かれている。
// @ts-expect-error scripts/serve.js は型のない開発用スクリプト
import { listen } from "../scripts/serve.js";

let shared: Promise<string> | undefined;

// 前は1テストごとに serve.js を起動していた。呼び出し側の server.kill() は残してよい。
// サーバーは worker が終わるときに一緒に止まる。
export async function appServer(): Promise<{
  origin: string;
  server: { kill: (signal?: string) => void };
}> {
  shared ??= listen(0) as Promise<string>;
  return { origin: await shared, server: { kill: () => {} } };
}
