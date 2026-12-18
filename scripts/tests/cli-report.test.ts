import { describe, it, expect, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  CliError,
  EXIT_ERROR,
  getFlag,
  hasFlag,
  parseCommonFlags,
  parseDay,
  runCli,
  timestampRangeClause,
} from "../lib/cli";
import { csvCell, emitReport, formatCsv, formatJson, formatTable, renderReport } from "../lib/report";

describe("flag helpers", () => {
  it("reads values and presence", () => {
    const argv = ["--db", "a.db", "--force"];
    expect(getFlag(argv, "--db")).toBe("a.db");
    expect(getFlag(argv, "--out")).toBeUndefined();
    expect(hasFlag(argv, "--force")).toBe(true);
  });
});

describe("parseCommonFlags", () => {
  const spec = { formats: ["json", "csv", "table"], defaultFormat: "json", dbRequired: true } as const;

  it("parses db, format, out and an inclusive date range", () => {
    const f = parseCommonFlags(
      ["--db", "x.db", "--format", "csv", "--out", "o.csv", "--from", "2026-01-01", "--to", "2026-01-31"],
      spec
    );
    expect(f).toMatchObject({ db: "x.db", format: "csv", out: "o.csv" });
    expect(f.fromSec).toBe(Date.UTC(2026, 0, 1) / 1000);
    expect(f.toSecExclusive).toBe(Date.UTC(2026, 1, 1) / 1000); // whole of Jan 31 included
  });

  it("defaults the format and leaves the range open", () => {
    const f = parseCommonFlags(["--db", "x.db"], spec);
    expect(f).toMatchObject({ format: "json", fromSec: undefined, toSecExclusive: undefined });
  });

  it("requires --db when asked, but not for --help", () => {
    expect(() => parseCommonFlags([], spec)).toThrow("--db <path> required");
    expect(parseCommonFlags(["--help"], spec).help).toBe(true);
  });

  it("falls back to the env var and then the default for --db", () => {
    vi.stubEnv("TEST_DB_ENV", "env.db");
    expect(parseCommonFlags([], { dbEnv: "TEST_DB_ENV", dbDefault: "d.db" }).db).toBe("env.db");
    vi.unstubAllEnvs();
    expect(parseCommonFlags([], { dbEnv: "TEST_DB_ENV", dbDefault: "d.db" }).db).toBe("d.db");
  });

  it("rejects unsupported formats, bad dates and inverted ranges", () => {
    expect(() => parseCommonFlags(["--db", "x", "--format", "xml"], spec)).toThrow("--format must be one of: json, csv, table");
    expect(() => parseCommonFlags(["--db", "x", "--from", "01/02/2026"], spec)).toThrow("Expected YYYY-MM-DD");
    expect(() => parseCommonFlags(["--db", "x", "--from", "2026-02-30"], spec)).toThrow("Not a real calendar date");
    expect(() => parseCommonFlags(["--db", "x", "--from", "2026-03-01", "--to", "2026-02-01"], spec)).toThrow("is after --to");
  });
});

describe("parseDay / timestampRangeClause", () => {
  it("parses UTC days", () => {
    expect(parseDay("1970-01-02", "--from")).toBe(86400);
  });

  it("is empty without a range so default queries do not change", () => {
    expect(timestampRangeClause({})).toEqual({ sql: "", params: [] });
  });

  it("builds bounded clauses", () => {
    expect(timestampRangeClause({ fromSec: 10, toSecExclusive: 20 })).toEqual({
      sql: " AND timestamp >= ? AND timestamp < ?",
      params: [10, 20],
    });
    expect(timestampRangeClause({ toSecExclusive: 20 }, "e.ts")).toEqual({ sql: " AND e.ts < ?", params: [20] });
  });
});

describe("runCli", () => {
  afterEach(() => {
    process.exitCode = undefined;
  });

  it("logs a CliError and sets its exit code", async () => {
    const log = vi.fn();
    await runCli(() => {
      throw new CliError("bad flag", 2);
    }, log);
    expect(log).toHaveBeenCalledWith("bad flag");
    expect(process.exitCode).toBe(2);
  });

  it("reports unexpected errors with EXIT_ERROR", async () => {
    const log = vi.fn();
    await runCli(async () => {
      throw new Error("boom");
    }, log);
    expect(log).toHaveBeenCalledWith("Fatal error: boom");
    expect(process.exitCode).toBe(EXIT_ERROR);
  });

  it("leaves the exit code alone on success", async () => {
    await runCli(() => {}, vi.fn());
    expect(process.exitCode).toBeUndefined();
  });
});

describe("report formatting", () => {
  const columns = [{ key: "date" }, { key: "n", header: "Count" }];
  const rows = [
    { date: "2026-01-01", n: 3 },
    { date: "2026-01-02", n: 12 },
  ];

  it("json is the script's own object, pretty printed, with no trailing newline", () => {
    expect(formatJson({ a: 1 })).toBe('{\n  "a": 1\n}');
  });

  it("csv has a header and RFC 4180 quoting", () => {
    expect(formatCsv(columns, rows)).toBe("date,Count\n2026-01-01,3\n2026-01-02,12\n");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
  });

  it("csv neutralizes formula-looking text but not numbers", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell(-5)).toBe("-5");
  });

  it("table aligns columns and shows empty reports", () => {
    expect(formatTable(columns, rows)).toBe("date        Count\n----------  -----\n2026-01-01  3\n2026-01-02  12\n");
    expect(formatTable(columns, [])).toContain("(no rows)");
  });

  it("renderReport picks the format, defaulting to json", () => {
    const report = { json: { ok: true }, columns, rows };
    expect(renderReport(report, "csv")).toContain("date,Count");
    expect(renderReport(report, "table")).toContain("----");
    expect(renderReport(report, "json")).toBe('{\n  "ok": true\n}');
  });
});

describe("emitReport", () => {
  it("prints to stdout with a trailing newline when no file is given", () => {
    const out: string[] = [];
    emitReport('{"a":1}', undefined, () => {}, (t) => out.push(t));
    expect(out).toEqual(['{"a":1}\n']);
  });

  it("writes the file as is and announces it", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "payflow-report-"));
    try {
      const file = path.join(dir, "r.json");
      const announce = vi.fn();
      emitReport('{"a":1}', file, announce);
      expect(fs.readFileSync(file, "utf8")).toBe('{"a":1}');
      expect(announce).toHaveBeenCalledWith(`Wrote report to ${file}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
