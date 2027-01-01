const FORMULA_START = /^[=+\-@]/;

/** Spreadsheet-safe TSV cell. Quotes breaks and tabs; prefixes formula-like text. */
export function escapeTsvCell(value: string): string {
  let text = value;
  if (FORMULA_START.test(text)) text = `'${text}`;
  if (/[\t\n\r"]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function tableToTsv(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  return [headers, ...rows]
    .map((row) => row.map(escapeTsvCell).join("\t"))
    .join("\n");
}
