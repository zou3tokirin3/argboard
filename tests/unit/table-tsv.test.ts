import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeTsvCell, tableToTsv } from "../../ui/table-tsv.ts";

test("TSV quotes tabs, newlines, and quotes so paste keeps columns", () => {
  assert.equal(escapeTsvCell("plain"), "plain");
  assert.equal(escapeTsvCell("a\tb"), '"a\tb"');
  assert.equal(escapeTsvCell("a\nb"), '"a\nb"');
  assert.equal(escapeTsvCell('say "hi"'), '"say ""hi"""');
});

test("TSV prefixes formula-like cells so spreadsheets keep them as text", () => {
  assert.equal(escapeTsvCell("=1+1"), "'=1+1");
  assert.equal(escapeTsvCell("+81"), "'+81");
  assert.equal(escapeTsvCell("-3"), "'-3");
  assert.equal(escapeTsvCell("@sum"), "'@sum");
  assert.equal(escapeTsvCell("=1\t2"), `"'=1\t2"`);
});

test("tableToTsv writes a header row and visible cells only", () => {
  assert.equal(
    tableToTsv(
      ["タイトル", "メモ"],
      [
        ["A", "line\n2"],
        ["=cmd", ""],
      ],
    ),
    'タイトル\tメモ\nA\t"line\n2"\n\'=cmd\t',
  );
});
