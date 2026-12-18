/**
 * lib/report.ts: shared output for the reporting scripts.
 *
 * `json` output is whatever object the script already printed, so default
 * output stays byte-for-byte the same; `table` and `csv` render the report's
 * tabular rows.
 */

import { writeFileSync } from "node:fs";

export type ReportFormat = "table" | "json" | "csv";

export interface Column {
  /** Key in each row. */
  key: string;
  /** Header text (defaults to the key). */
  header?: string;
}

export type Row = Record<string, string | number | bigint | boolean | null | undefined>;

function cell(value: Row[string]): string {
  return value === null || value === undefined ? "" : String(value);
}

/** CSV cell: RFC 4180 quoting; cells starting with = + - @ are prefixed with ' (formula safety). */
export function csvCell(value: Row[string]): string {
  let text = cell(value);
  if (/^[=+\-@\t\r]/.test(text) && !(typeof value === "number" || typeof value === "bigint")) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function formatCsv(columns: readonly Column[], rows: readonly Row[]): string {
  const header = columns.map((c) => csvCell(c.header ?? c.key)).join(",");
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.key])).join(","));
  return [header, ...body].join("\n") + "\n";
}

export function formatTable(columns: readonly Column[], rows: readonly Row[]): string {
  const headers = columns.map((c) => c.header ?? c.key);
  const cells = rows.map((r) => columns.map((c) => cell(r[c.key])));
  const widths = headers.map((h, i) => Math.max(h.length, ...cells.map((r) => r[i]!.length)));
  const line = (parts: string[]) => parts.map((p, i) => p.padEnd(widths[i]!)).join("  ").trimEnd();
  const out = [line(headers), line(widths.map((w) => "-".repeat(w))), ...cells.map(line)];
  if (rows.length === 0) out.push("(no rows)");
  return out.join("\n") + "\n";
}

/** Pretty JSON with no trailing newline (stdout adds one, files keep the legacy bytes). */
export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/**
 * Render a report. `json` is the full object (kept as the script produced it);
 * table/csv use `columns` and `rows`.
 */
export function renderReport(
  report: { json: unknown; columns: readonly Column[]; rows: readonly Row[] },
  format: string
): string {
  switch (format) {
    case "csv":
      return formatCsv(report.columns, report.rows);
    case "table":
      return formatTable(report.columns, report.rows);
    default:
      return formatJson(report.json);
  }
}

/**
 * Write rendered output to `out` (announcing it through `announce`) or stdout.
 * Files get `text` as is; stdout gets a trailing newline when `text` lacks one,
 * which matches what the scripts printed before.
 */
export function emitReport(
  text: string,
  out: string | undefined,
  announce: (message: string) => void = (m) => console.log(m),
  stdout: (text: string) => void = (t) => void process.stdout.write(t)
): void {
  if (out) {
    writeFileSync(out, text);
    announce(`Wrote report to ${out}`);
  } else {
    stdout(text.endsWith("\n") ? text : `${text}\n`);
  }
}
