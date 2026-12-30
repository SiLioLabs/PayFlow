import { describe, expect, it } from "vitest";
import { scanFileName, scanText } from "../secret-scan.mjs";

// Built at runtime so this file itself never contains a key-shaped literal.
const FAKE_SECRET = "S" + "A".repeat(55);

describe("secret-scan", () => {
  it("flags a Stellar secret key and redacts it in the preview", () => {
    const found = scanText("scripts/keeper.ts", `const key = "${FAKE_SECRET}";`);
    expect(found).toHaveLength(1);
    expect(found[0].rule).toBe("stellar-secret-key");
    expect(found[0].line).toBe(1);
    expect(found[0].preview).not.toContain(FAKE_SECRET);
  });

  it("ignores placeholders and allowlisted example files", () => {
    expect(scanText("a.ts", `x = "S${"X".repeat(55)}"`)).toEqual([]);
    expect(scanText(".env.example", `SECRET_KEY=${FAKE_SECRET}`)).toEqual([]);
    expect(scanText("docs/KEEPER.md", FAKE_SECRET)).toEqual([]);
  });

  it("honours a same-line allow comment", () => {
    expect(scanText("a.ts", `k = "${FAKE_SECRET}" // secret-scan:allow`)).toEqual([]);
  });

  it("flags generic API key assignments", () => {
    const found = scanText("a.ts", `const apiKey = "abcdefghij1234567890ABCD";`); // secret-scan:allow
    expect(found.map((f) => f.rule)).toEqual(["generic-api-key"]);
  });

  it("blocks credential files by name but allows examples", () => {
    expect(scanFileName("scripts/data/testnet-accounts.json")).toHaveLength(1);
    expect(scanFileName(".env")).toHaveLength(1);
    expect(scanFileName("server.pem")).toHaveLength(1);
    expect(scanFileName("scripts/data/testnet-accounts.example.json")).toEqual([]);
    expect(scanFileName(".env.example")).toEqual([]);
  });
});
