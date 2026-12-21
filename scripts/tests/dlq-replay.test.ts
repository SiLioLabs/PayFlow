import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const scriptsDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type DlqEntry = {
  timestamp: string;
  offset: number;
  limit: number;
  users: string[];
  error: string;
  tx_xdr: string | null;
  attempts: number;
  ledger: number;
};

function makeEntry(overrides: Partial<DlqEntry> = {}): DlqEntry {
  return {
    timestamp: new Date().toISOString(),
    offset: 1,
    limit: 50,
    users: ["GCAX2XXXXX", "GBYYYXXXXX"],
    error: "Some error",
    tx_xdr: null,
    attempts: 0,
    ledger: 12345,
    ...overrides,
  };
}

function runReplay(env: Record<string, string>, args: string[] = ["--dry-run"]) {
  return execFileSync(
    process.execPath,
    ["--import", "tsx", join(scriptsDir, "replay-dlq.ts"), ...args],
    {
      cwd: scriptsDir,
      env: {
        ...process.env,
        CONTRACT_ID: "CDUMMY",
        KEEPER_SECRET: "SDUMMY",
        ...env,
      },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

describe("replay-dlq.ts with the file-backed DLQ", () => {
  let tmpDir: string;
  let dlqFile: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "dlq-test-"));
    dlqFile = join(tmpDir, "failed-batches.jsonl");
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("parses the DLQ and reports a dry-run plan without network access", () => {
    writeFileSync(dlqFile, JSON.stringify(makeEntry()) + "\n");

    const output = runReplay({ DLQ_FILE: dlqFile });

    expect(output).toContain("Found 1 DLQ entries.");
    expect(output).toContain("Would replay");
  });

  it("lists multiple appended entries", () => {
    writeFileSync(
      dlqFile,
      [
        JSON.stringify(makeEntry({ offset: 1 })),
        JSON.stringify(makeEntry({ offset: 51 })),
        JSON.stringify(makeEntry({ offset: 101 })),
      ].join("\n") + "\n",
    );

    const output = runReplay({ DLQ_FILE: dlqFile });

    expect(output).toContain("Found 3 DLQ entries.");
    expect(output).toContain("Would replay");
  });

  it("ignores blank lines and malformed trailing content when listing", () => {
    writeFileSync(
      dlqFile,
      JSON.stringify(makeEntry({ offset: 7 })) + "\n\n",
    );

    const output = runReplay({ DLQ_FILE: dlqFile });

    expect(output).toContain("Found 1 DLQ entries.");
  });

  it("reports an empty DLQ without failing", () => {
    writeFileSync(dlqFile, "");

    const output = runReplay({ DLQ_FILE: dlqFile });

    expect(output).toContain("Found 0 DLQ entries.");
  });
});

describe("replay-dlq.ts with the SQLite-backed DLQ", () => {
  let tmpDir: string;
  let dbFile: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "dlq-sqlite-test-"));
    dbFile = join(tmpDir, "indexer.sqlite");
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("lists entries stored in the SQLite DLQ table", () => {
    // Seed the SQLite DLQ through the shared implementation so the schema
    // stays in sync with scripts/webhook.ts.
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `
          import { createSqliteDlq } from ${JSON.stringify(join(scriptsDir, "dlq.ts"))};
          const dlq = createSqliteDlq(process.env.DLQ_SQLITE_PATH);
          await dlq.append(${JSON.stringify(makeEntry({ offset: 1 }))});
          await dlq.append(${JSON.stringify(makeEntry({ offset: 51 }))});
        `,
      ],
      {
        cwd: scriptsDir,
        env: { ...process.env, DLQ_SQLITE_PATH: dbFile },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const output = runReplay({
      DLQ_BACKEND: "sqlite",
      DLQ_SQLITE_PATH: dbFile,
    });

    expect(output).toContain("Found 2 DLQ entries.");
    expect(output).toContain("Would replay");
  });

  it("reports an empty SQLite DLQ without failing", () => {
    const output = runReplay({
      DLQ_BACKEND: "sqlite",
      DLQ_SQLITE_PATH: dbFile,
    });

    expect(output).toContain("Found 0 DLQ entries.");
  });

  it("selects the SQLite backend via environment and ignores the file path", () => {
    const filePath = join(tmpDir, "should-not-be-used.jsonl");
    writeFileSync(filePath, JSON.stringify(makeEntry({ offset: 999 })) + "\n");

    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `
          import { createSqliteDlq } from ${JSON.stringify(join(scriptsDir, "dlq.ts"))};
          const dlq = createSqliteDlq(process.env.DLQ_SQLITE_PATH);
          await dlq.append(${JSON.stringify(makeEntry({ offset: 3 }))});
        `,
      ],
      {
        cwd: scriptsDir,
        env: { ...process.env, DLQ_SQLITE_PATH: dbFile },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const output = runReplay({
      DLQ_BACKEND: "sqlite",
      DLQ_SQLITE_PATH: dbFile,
      DLQ_FILE: filePath,
    });

    expect(output).toContain("Found 1 DLQ entries.");
  });
});

describe("DLQ interface implementations", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "dlq-impl-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("appends and lists entries through the file implementation", () => {
    const dlqFile = join(tmpDir, "failed-batches.jsonl");

    const output = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `
          import { createFileDlq } from ${JSON.stringify(join(scriptsDir, "dlq.ts"))};
          const dlq = createFileDlq(process.env.DLQ_FILE);
          await dlq.append(${JSON.stringify(makeEntry({ offset: 1 }))});
          await dlq.append(${JSON.stringify(makeEntry({ offset: 2 }))});
          const entries = await dlq.list();
          console.log(JSON.stringify(entries.map((e) => e.offset)));
        `,
      ],
      {
        cwd: scriptsDir,
        env: { ...process.env, DLQ_FILE: dlqFile },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    expect(JSON.parse(output.trim())).toEqual([1, 2]);
    const lines = readFileSync(dlqFile, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
  });

  it("appends and lists entries through the SQLite implementation", () => {
    const dbFile = join(tmpDir, "indexer.sqlite");

    const output = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `
          import { createSqliteDlq } from ${JSON.stringify(join(scriptsDir, "dlq.ts"))};
          const dlq = createSqliteDlq(process.env.DLQ_SQLITE_PATH);
          await dlq.append(${JSON.stringify(makeEntry({ offset: 10 }))});
          await dlq.append(${JSON.stringify(makeEntry({ offset: 20 }))});
          const entries = await dlq.list();
          console.log(JSON.stringify(entries.map((e) => e.offset)));
        `,
      ],
      {
        cwd: scriptsDir,
        env: { ...process.env, DLQ_SQLITE_PATH: dbFile },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    expect(JSON.parse(output.trim())).toEqual([10, 20]);
  });

  it("creates the selected backend from environment configuration", () => {
    const dbFile = join(tmpDir, "indexer.sqlite");

    const output = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `
          import { createDlqFromEnv } from ${JSON.stringify(join(scriptsDir, "dlq.ts"))};
          const dlq = createDlqFromEnv();
          await dlq.append(${JSON.stringify(makeEntry({ offset: 5 }))});
          const entries = await dlq.list();
          console.log(JSON.stringify({ backend: dlq.backend, offsets: entries.map((e) => e.offset) }));
        `,
      ],
      {
        cwd: scriptsDir,
        env: {
          ...process.env,
          DLQ_BACKEND: "sqlite",
          DLQ_SQLITE_PATH: dbFile,
        },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    expect(JSON.parse(output.trim())).toEqual({ backend: "sqlite", offsets: [5] });
  });
});