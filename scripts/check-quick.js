// ふだんの確認: lint・型・単体テストと、変えたファイルに関係する画面テストだけを流す。
// 全部の確認は pnpm run check:all（PR を出す前・公開の前）。
// 使い方: pnpm run check:quick [--list] [--base <ref>]
//   --list: 選んだ画面テストを出すだけ。--base: くらべる元（ふだんは origin/main との分かれ目）
import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
process.chdir(root);
const bin = (name) => path.join(root, "node_modules", ".bin", name);

// これが変わったら画面テストを全部流す（テストの土台）。
const ALL_SPECS_ON = [
  "playwright.config.ts",
  "tests/app-server.ts",
  "scripts/build.js",
  "scripts/serve.js",
  "package.json",
  "pnpm-lock.yaml",
];

function git(args) {
  const r = cp.spawnSync("git", args, { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

function changedFiles(base) {
  const tracked = git(["diff", "--name-only", base]).split("\n");
  const untracked = git(["ls-files", "--others", "--exclude-standard"]).split(
    "\n",
  );
  return [...new Set([...tracked, ...untracked])].filter(
    (f) => f && fs.existsSync(f),
  );
}

const read = (f) => fs.readFileSync(f, "utf8");
const words = (f) => path.basename(f).split(".")[0].split("-");

function specSources() {
  return fs
    .readdirSync("tests")
    .filter((f) => f.endsWith(".spec.ts"))
    .map((f) => {
      const file = `tests/${f}`;
      let text = read(file);
      const helpers = [...text.matchAll(/from "\.\/([\w-]+\.mjs)"/g)].map(
        (m) => `tests/${m[1]}`,
      );
      for (const h of helpers) text += read(h);
      return { file, text, helpers };
    });
}

function testIds(file) {
  return [...read(file).matchAll(/data-testid="([\w-]+)"/g)].map((m) => m[1]);
}

// CSS の変えた行と、その行が入っているルールの選択子にあるクラス名
// → そのクラスを使う ui の画面ファイル。
function filesUsingChangedCss(base, cssFile) {
  const diff = git(["diff", "-U0", base, "--", cssFile]);
  const lines = read(cssFile).split("\n");
  const texts = [];
  for (const line of diff.split("\n")) {
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      // 変えた行から上へたどって、いちばん近い選択子の行（とその前の続き）を取る。
      let i = Number(hunk[1]) - 1;
      while (i >= 0 && !(lines[i] ?? "").includes("{")) i--;
      while (i >= 0 && (lines[i] ?? "").trim() && !/[;}]\s*$/.test(lines[i])) {
        texts.push(lines[i]);
        if (!/,\s*$/.test(lines[i - 1] ?? "")) break;
        i--;
      }
    } else if (/^[+-]/.test(line) && !/^(\+\+\+|---)/.test(line)) {
      texts.push(line);
    }
  }
  const classes = new Set();
  for (const text of texts) {
    for (const m of text.matchAll(/\.([a-z][\w-]*)/g)) classes.add(m[1]);
  }
  return fs
    .readdirSync("ui")
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => `ui/${f}`)
    .filter((f) => {
      const text = read(f);
      return [...classes].some((c) => text.includes(c));
    });
}

// ほかの ui ファイル2つ以上から読まれる部品と main.tsx は、どの画面に効くか
// 名前や data-testid ではたどりきれないので、画面テストを全部流す。
function isSharedPart(file) {
  if (file === "ui/main.tsx") return true;
  if (!/^ui\/[\w-]+\.tsx?$/.test(file)) return false;
  const name = path.basename(file).replace(/\.tsx?$/, "");
  const from = new RegExp(`from "\\./${name}(\\.tsx?)?"`);
  const users = fs
    .readdirSync("ui")
    .filter((f) => /\.tsx?$/.test(f) && `ui/${f}` !== file)
    .filter((f) => from.test(read(`ui/${f}`)));
  return users.length >= 2;
}

export function relatedSpecs(base) {
  const specs = specSources();
  const picked = new Map(); // spec -> reason
  const wide = [];
  const css = [];
  const add = (spec, reason) => {
    if (!picked.has(spec)) picked.set(spec, reason);
  };
  const changed = changedFiles(base);
  for (const file of changed) {
    if (ALL_SPECS_ON.includes(file)) {
      for (const s of specs) add(s.file, file);
      continue;
    }
    const spec = specs.find((s) => s.file === file || s.helpers.includes(file));
    if (spec) {
      for (const s of specs) if (s.helpers.includes(file)) add(s.file, file);
      if (file.endsWith(".spec.ts")) add(file, file);
      continue;
    }
    if (!file.startsWith("ui/") && !file.startsWith("src/i18n/")) continue;
    if (isSharedPart(file)) {
      wide.push(file);
      for (const s of specs) add(s.file, `${file} (広く使う部品)`);
      continue;
    }
    if (file.endsWith(".css")) css.push(file);
    const screens = file.endsWith(".css")
      ? filesUsingChangedCss(base, file)
      : [file];
    let found = false;
    for (const screen of screens) {
      const ids = testIds(screen);
      for (const s of specs) {
        const byId = ids.find(
          (id) => s.text.includes(`"${id}"`) || s.text.includes(`'${id}'`),
        );
        const byName = words(screen).find((w) => words(s.file).includes(w));
        if (byId || byName) {
          add(
            s.file,
            `${file} (${byId ? `testid ${byId}` : `name ${byName}`})`,
          );
          found = true;
        }
      }
    }
    if (!found) {
      // どの画面に効くか決められない（ui/state.ts・文言など）ので、全部流す。
      wide.push(file);
      for (const s of specs) add(s.file, `${file} (広く効くファイル)`);
    }
  }
  const touchesApp = changed.some(
    (f) =>
      f.startsWith("ui/") || f.startsWith("src/") || f.startsWith("tests/"),
  );
  if (touchesApp) add("tests/smoke.spec.ts", "いつも流す基本の流れ");
  return { picked, wide, css, changed };
}

function baseRef() {
  const i = process.argv.indexOf("--base");
  if (i > 0 && process.argv[i + 1]) return process.argv[i + 1];
  for (const ref of ["origin/main", "main"]) {
    const base = git(["merge-base", "HEAD", ref]);
    if (base) return base;
  }
  return "HEAD";
}

function run(name, cmd, args) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = cp.spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.stderr.on("data", (d) => {
      out += d;
    });
    child.on("close", (code) => {
      const sec = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${code === 0 ? "ok  " : "FAIL"} ${name} (${sec}s)`);
      if (code !== 0) console.log(out);
      resolve(code === 0);
    });
  });
}

const { picked, wide, css } = relatedSpecs(baseRef());
console.log("画面テスト:");
for (const [spec, reason] of picked) console.log(`  ${spec}  ← ${reason}`);
if (picked.size === 0)
  console.log("  なし（アプリのファイルは変わっていない）");
if (wide.length) {
  console.log(
    `  広く効くファイル: ${wide.join(", ")} → 関係する画面を決められないので、画面テストを全部流す。`,
  );
}
if (css.length) {
  console.log(
    `  CSS（${css.join(", ")}）は、変えたクラスを使う画面だけを選んだ。ほかの画面にも効くことがあるので、PR の前は pnpm run check:all を流す。`,
  );
}
if (process.argv.includes("--list")) process.exit(0);

const results = await Promise.all([
  run("lint", bin("biome"), ["check", "ui/", "src/", "scripts/"]),
  run("型 (ui)", bin("tsc"), ["--noEmit"]),
  run("型 (src)", bin("tsc"), ["--noEmit", "-p", "src"]),
  run("単体テスト", process.execPath, [
    "--experimental-strip-types",
    "--test",
    ...fs
      .readdirSync("tests/unit")
      .filter((f) => f.endsWith(".test.ts"))
      .map((f) => `tests/unit/${f}`),
  ]),
  run("build", process.execPath, ["scripts/build.js"]),
]);
if (results.includes(false)) process.exit(1);
if (picked.size === 0) process.exit(0);

const e2e = cp.spawnSync(bin("playwright"), ["test", ...picked.keys()], {
  stdio: "inherit",
});
process.exit(e2e.status ?? 1);
