# AI作業ガイド

拡張するときは、まず [docs/glossary.md](docs/glossary.md)（用語集）を見る。新しい言葉は先にそこへ足す。
UI文言の変更・抽出・翻訳は [docs/i18n.md](docs/i18n.md) の用語集・境界・検証手順を先に読む。
T103は段階実装中。抽出済み画面だけを厳密に検査し、後続抽出で検査対象も広げる。
英語カタログと `?lang=en` のURL言語選択はphase2で実装済み。

## UI の情報量の原則

- ヘッダー（topbar）は、できるだけ情報を絞る。アイコンだけで伝わるなら、アイコンのみにする。ラベル文字は `title` 属性やツールチップで補う。
- 設定や操作のオプションは、プロジェクトメニューの中に入れる。ヘッダーには並べない。
- 画面はさっぱりと保つ。「これは設定だ」とわかるものは、メニューを開いて初めて見える場所に置く。

## 確認のしかた

- ふだん（直すたび）: `pnpm run check:quick`。lint・型・単体テストと、変えたファイルに関係する画面テストだけを流す。1分以内が目安。
- 全部（PR を出す前・公開の前）: `pnpm run check:all`。check・test・smoke をすべて流す。
- 公開は main に入ると自動で行う。GitHub Actions の `check`（中身は同じ `check:all`）が通った時だけ、Cloudflare と GitHub Pages に出る。PR でも `check` が流れる（公開はしない）。
- `check:quick` は、広く使う部品（`ui/main.tsx`・`ui/story-when.ts` のように2つ以上の ui ファイルから読まれるもの）や文言を変えたときは、画面テストを全部流す。CSS は変えたクラスを使う画面だけなので、PR の前は `check:all`。
- 画面テストは並べて走る。`test` とサーバーは `tests/app-server.ts` から使い、ポート・保存データ・ファイル名をテストどうしで取り合わない。
- 待つときは状態が変わるまで待つ。決め打ちの待ち（`waitForTimeout`）は足さない。
- 画像の置き場所: 手で撮った画像は `test-results/` の直下に置く（テストが消すのは `test-results/playwright/` だけ）。PR に残す画像は `docs/**/media/` へ。
