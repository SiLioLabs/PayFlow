import { describe, it, expect, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  checkWasmSize,
  deployContract,
  wasmHasConstructor,
  InitAfterDeployError,
  WASM_SIZE_LIMIT_BYTES,
  type CliRunner,
} from "../lib/wasm-deploy";
import { runWasmSizeGate } from "../deploy-pipeline";

const dirs: string[] = [];
function wasmFile(size: number, content = ""): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "payflow-wasm-"));
  dirs.push(dir);
  const p = path.join(dir, "c.wasm");
  const buf = Buffer.alloc(size);
  buf.write(content);
  fs.writeFileSync(p, buf);
  return p;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const base = { source: "GSRC", rpcUrl: "http://rpc", networkPassphrase: "Test", initArgs: { token: "CTOKEN", admin: "GADMIN" } };

function mockCli(opts: { failInit?: boolean } = {}) {
  const calls: string[][] = [];
  const run: CliRunner = async (args) => {
    calls.push(args);
    if (args[1] === "upload") return "HASH123";
    if (args[1] === "deploy") return "CNEWCONTRACT";
    if (opts.failInit) throw new Error("simulation failed");
    return "";
  };
  return { run, calls };
}

describe("checkWasmSize", () => {
  it("passes with headroom reported", () => {
    const r = checkWasmSize(wasmFile(100 * 1024));
    expect(r.status).toBe("pass");
    expect(r.headroomBytes).toBe(WASM_SIZE_LIMIT_BYTES - 100 * 1024);
    expect(r.message).toContain("28.00 KiB headroom");
  });

  it("warns when close to the limit", () => {
    expect(checkWasmSize(wasmFile(WASM_SIZE_LIMIT_BYTES - 1024)).status).toBe("warn");
  });

  it("accepts a file of exactly the limit", () => {
    const r = checkWasmSize(wasmFile(WASM_SIZE_LIMIT_BYTES));
    expect(r.status).toBe("warn");
    expect(r.headroomBytes).toBe(0);
  });

  it("fails over the limit and says by how much", () => {
    const r = checkWasmSize(wasmFile(WASM_SIZE_LIMIT_BYTES + 2048));
    expect(r.status).toBe("fail");
    expect(r.headroomBytes).toBe(-2048);
    expect(r.message).toContain("2.00 KiB over the 128.00 KiB upload limit");
  });

  it("fails for a missing file", () => {
    expect(checkWasmSize("/no/such.wasm").status).toBe("fail");
    expect(checkWasmSize(undefined).status).toBe("fail");
  });
});

describe("runWasmSizeGate", () => {
  it("skips without a path and fails when oversized", () => {
    expect(runWasmSizeGate(undefined).status).toBe("skip");
    const gate = runWasmSizeGate(wasmFile(WASM_SIZE_LIMIT_BYTES + 1));
    expect(gate).toMatchObject({ gate: "wasm-size", status: "fail", headroomBytes: -1 });
  });
});

describe("deployContract", () => {
  it("passes init args to deploy when the WASM has __constructor, with no separate initialize", async () => {
    const wasm = wasmFile(2048, "....__constructor....");
    expect(wasmHasConstructor(wasm)).toBe(true);
    const { run, calls } = mockCli();
    const result = await deployContract({ ...base, wasmPath: wasm }, run);

    expect(result).toMatchObject({ contractId: "CNEWCONTRACT", wasmHash: "HASH123", initMethod: "constructor" });
    expect(calls.map((c) => c[1])).toEqual(["upload", "deploy"]);
    const deploy = calls[1]!;
    expect(deploy.slice(deploy.indexOf("--") + 1)).toEqual(["--token", "CTOKEN", "--admin", "GADMIN"]);
    expect(deploy).toContain("--wasm-hash");
  });

  it("falls back to a separate initialize invoke when there is no constructor", async () => {
    const wasm = wasmFile(2048, "plain");
    const { run, calls } = mockCli();
    const result = await deployContract({ ...base, wasmPath: wasm }, run);

    expect(result.initMethod).toBe("initialize");
    expect(calls.map((c) => c[1])).toEqual(["upload", "deploy", "invoke"]);
    const invoke = calls[2]!;
    expect(invoke).toContain("CNEWCONTRACT");
    expect(invoke.slice(invoke.indexOf("--") + 1)).toEqual(["initialize", "--token", "CTOKEN", "--admin", "GADMIN"]);
    // deploy must not carry init args in the fallback path
    expect(calls[1]).not.toContain("--token");
  });

  it("reports the uninitialized contract id when initialize fails after deploy", async () => {
    const wasm = wasmFile(2048, "plain");
    const { run } = mockCli({ failInit: true });
    const err = await deployContract({ ...base, wasmPath: wasm }, run).catch((e) => e);
    expect(err).toBeInstanceOf(InitAfterDeployError);
    expect(err.contractId).toBe("CNEWCONTRACT");
    expect(err.message).toContain("UNINITIALIZED");
  });

  it("refuses an oversized WASM before running any CLI command", async () => {
    const wasm = wasmFile(WASM_SIZE_LIMIT_BYTES + 10);
    const { run, calls } = mockCli();
    await expect(deployContract({ ...base, wasmPath: wasm }, run)).rejects.toThrow("over the 128.00 KiB upload limit");
    expect(calls).toHaveLength(0);
  });

  it("fails when upload returns no hash", async () => {
    const wasm = wasmFile(2048);
    await expect(deployContract({ ...base, wasmPath: wasm }, async () => "")).rejects.toThrow("no WASM hash");
  });
});
