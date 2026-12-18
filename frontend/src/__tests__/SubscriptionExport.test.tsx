import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import SubscriptionExport from "../components/SubscriptionExport";
import * as stellar from "../stellar";

const mockAddToast = vi.fn();

vi.mock("../hooks/useToast", () => ({
  useToast: () => ({
    addToast: mockAddToast,
  }),
}));

vi.mock("../stellar", () => ({
  getSubscriptionToken: vi.fn().mockResolvedValue("CB64D3BV7P25CBZ76AEGY2FJD2N2Z35TXTLA2HO7DS4SYYBZWAZZTACC"),
  getReferral: vi.fn().mockResolvedValue(null),
  getReferrer: vi.fn().mockResolvedValue(null),
  getSubscriptionMetadata: vi.fn().mockResolvedValue(null),
  getSubscriptionHealth: vi.fn().mockResolvedValue({
    active: true,
    is_paused: false,
    charge_due: false,
    has_sufficient_allowance: true,
  }),
}));

describe("SubscriptionExport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-url");
    window.URL.revokeObjectURL = vi.fn();
  });

  const mockData = [
    { subscriber: "GUSER1", merchant: "GMERCHANT1", amount_stroops: 1000 },
    { subscriber: "GUSER2", merchant: "GMERCHANT1", amount_stroops: 2000 },
  ];

  it("renders export button and format options", () => {
    render(<SubscriptionExport data={mockData} />);
    expect(screen.getByRole("button", { name: /Export as CSV/i })).toBeInTheDocument();
  });

  it("surfaces enrichment failures via toast and shows retry button", async () => {
    vi.mocked(stellar.getSubscriptionToken).mockRejectedValueOnce(new Error("RPC network timeout"));

    render(<SubscriptionExport data={mockData} />);

    const exportBtn = screen.getByRole("button", { name: /Export as CSV/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(mockAddToast).toHaveBeenCalledWith(
        expect.stringContaining("dropped/failed enrichment row(s)"),
        "error"
      );
    });

    expect(screen.getByTestId("export-error-container")).toBeInTheDocument();
    expect(screen.getByTestId("export-retry-btn")).toBeInTheDocument();
  });

  it("re-runs export when Retry button is clicked", async () => {
    vi.mocked(stellar.getSubscriptionToken).mockRejectedValueOnce(new Error("RPC network timeout"));

    render(<SubscriptionExport data={mockData} />);

    const exportBtn = screen.getByRole("button", { name: /Export as CSV/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(screen.getByTestId("export-retry-btn")).toBeInTheDocument();
    });

    vi.mocked(stellar.getSubscriptionToken).mockResolvedValue("CB64D3BV7P25CBZ76AEGY2FJD2N2Z35TXTLA2HO7DS4SYYBZWAZZTACC");

    const retryBtn = screen.getByTestId("export-retry-btn");
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(stellar.getSubscriptionToken).toHaveBeenCalledTimes(4);
    });
  });

  // ── On-chain label enrichment (#1622) ─────────────────────────────────────

  describe("on-chain label enrichment (#1622)", () => {
    /** jsdom's Blob has no `.text()`; read it through FileReader instead. */
    function readBlob(blob: Blob): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
    }

    let capturedBlob: Blob | null;

    beforeEach(() => {
      capturedBlob = null;
      vi.mocked(stellar.getSubscriptionMetadata).mockResolvedValue(null);
      window.URL.createObjectURL = vi.fn((blob: Blob) => {
        capturedBlob = blob;
        return "blob:mock-url";
      });
    });

    async function exportAndReadCsv(data: Record<string, unknown>[]) {
      render(<SubscriptionExport data={data} />);
      fireEvent.click(screen.getByRole("button", { name: /Export as CSV/i }));
      // The button's accessible name is driven by its aria-label, so wait on
      // the captured download payload instead of the label text.
      await waitFor(() => {
        expect(capturedBlob).not.toBeNull();
      });
      return readBlob(capturedBlob!);
    }

    it("fetches the on-chain metadata for every exported record", async () => {
      await exportAndReadCsv(mockData);

      expect(stellar.getSubscriptionMetadata).toHaveBeenCalledWith("GUSER1");
      expect(stellar.getSubscriptionMetadata).toHaveBeenCalledWith("GUSER2");
    });

    it("exports the on-chain label, which wins over a label already on the record", async () => {
      vi.mocked(stellar.getSubscriptionMetadata).mockImplementation(async (user: string) =>
        user === "GUSER1" ? "Grocery budget" : null
      );

      const csv = await exportAndReadCsv([
        { subscriber: "GUSER1", label: "Stale local label" },
        { subscriber: "GUSER2", label: "Local only" },
      ]);

      // GUSER1: on-chain value beats the stale local one.
      expect(csv).toContain("Grocery budget");
      expect(csv).not.toContain("Stale local label");
      // GUSER2: no on-chain metadata → falls back to the record's own label.
      expect(csv).toContain("Local only");
    });

    it("exports an empty label cell when neither source has one", async () => {
      const csv = await exportAndReadCsv([{ subscriber: "GUSER1" }]);

      expect(csv).toContain("label");
      expect(csv).not.toContain("Stale local label");
    });
  });
});
