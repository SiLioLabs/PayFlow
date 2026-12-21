import React from "react";
import { render, screen, within, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";

import MerchantSubscriberTable, { deriveStatus } from "../components/MerchantSubscriberTable";
import type { MerchantSubscriber } from "../stellar";

// Mock CopyButton so it doesn't need clipboard access in tests
vi.mock("../components/CopyButton", () => ({
  default: ({ text }: { text: string }) => <button data-testid={`copy-${text}`}>Copy</button>,
}));

const { buildCancelAndRefundTxMock } = vi.hoisted(() => ({
  buildCancelAndRefundTxMock: vi.fn(),
}));

vi.mock("../stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../stellar")>();
  return {
    ...actual,
    buildCancelAndRefundTx: buildCancelAndRefundTxMock,
    // Trial ends are fetched for rows when a merchant wallet is connected;
    // stubbed so tests never reach the network. null = "no active trial".
    getTrialEnd: vi.fn().mockResolvedValue(null),
  };
});

// ── Test data ──────────────────────────────────────────────────────────────────

const NOW = Math.floor(Date.now() / 1000);
const FUTURE = NOW + 86_400; // 1 day ahead  → active
const PAST = NOW - 86_400; // 1 day ago    → overdue

function makeSub(
  overrides: Partial<MerchantSubscriber> & { subscriber: string }
): MerchantSubscriber {
  return {
    subscriber: overrides.subscriber,
    amount: overrides.amount ?? "100000000", // 10 XLM
    interval: overrides.interval ?? 2_592_000, // 30 days
    lastCharged: overrides.lastCharged ?? NOW - 2_592_000,
    nextChargeAt: overrides.nextChargeAt ?? FUTURE,
  };
}

const ACTIVE_SUB = makeSub({
  subscriber: "GACTIVE111111111111111111111111111111111111111111111111",
  nextChargeAt: FUTURE,
});
const OVERDUE_SUB = makeSub({
  subscriber: "GOVERDUE22222222222222222222222222222222222222222222222",
  nextChargeAt: PAST,
});
const HIGH_AMOUNT_SUB = makeSub({
  subscriber: "GHIGH333333333333333333333333333333333333333333333333333",
  amount: "500000000",
  nextChargeAt: FUTURE + 100,
});
const LOW_AMOUNT_SUB = makeSub({
  subscriber: "GLOW4444444444444444444444444444444444444444444444444444",
  amount: "10000000",
  nextChargeAt: FUTURE + 200,
});

const MERCHANT = "GMERCHANT555555555555555555555555555555555555555555555555";
const REFUND_SUB = makeSub({
  subscriber: "GREFUND666666666666666666666666666666666666666666666666666",
  merchant: MERCHANT,
  lastCharged: NOW - 864_000,
  nextChargeAt: FUTURE,
});

// ── deriveStatus unit tests ────────────────────────────────────────────────────

describe("deriveStatus", () => {
  it("returns 'active' for a future nextChargeAt", () => {
    expect(deriveStatus(FUTURE)).toBe("active");
  });

  it("returns 'overdue' for a past nextChargeAt", () => {
    expect(deriveStatus(PAST)).toBe("overdue");
  });
});

// ── MerchantSubscriberTable component tests ────────────────────────────────────

describe("MerchantSubscriberTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── Empty state ──────────────────────────────────────────────────────────

  describe("empty state", () => {
    it("renders empty state message when no subscribers", () => {
      render(<MerchantSubscriberTable subscribers={[]} />);
      expect(screen.getByTestId("mst-empty-state")).toBeInTheDocument();
      expect(screen.getByText(/no subscribers yet/i)).toBeInTheDocument();
    });

    it("does not render the table when no subscribers", () => {
      render(<MerchantSubscriberTable subscribers={[]} />);
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  // ── Renders subscribers ──────────────────────────────────────────────────

  describe("renders subscribers", () => {
    it("renders a table row for each subscriber", () => {
      render(<MerchantSubscriberTable subscribers={[ACTIVE_SUB, OVERDUE_SUB]} />);
      expect(screen.getByRole("table")).toBeInTheDocument();
      expect(screen.getByTestId(`mst-row-${ACTIVE_SUB.subscriber}`)).toBeInTheDocument();
      expect(screen.getByTestId(`mst-row-${OVERDUE_SUB.subscriber}`)).toBeInTheDocument();
    });

    it("renders all required column headers", () => {
      render(<MerchantSubscriberTable subscribers={[ACTIVE_SUB]} />);
      expect(screen.getByText("Subscriber Address")).toBeInTheDocument();
      expect(screen.getByText(/Amount \(XLM\)/i)).toBeInTheDocument();
      expect(screen.getByText("Interval")).toBeInTheDocument();
      expect(screen.getByText("Last Charged")).toBeInTheDocument();
      expect(screen.getByText("Next Charge")).toBeInTheDocument();
      expect(screen.getByText("Status")).toBeInTheDocument();
    });

    it("renders 'Active' status badge for active subscriber", () => {
      render(<MerchantSubscriberTable subscribers={[ACTIVE_SUB]} />);
      const row = screen.getByTestId(`mst-row-${ACTIVE_SUB.subscriber}`);
      expect(within(row).getByText("Active")).toBeInTheDocument();
    });

    it("renders 'Overdue' status badge for overdue subscriber", () => {
      render(<MerchantSubscriberTable subscribers={[OVERDUE_SUB]} />);
      const row = screen.getByTestId(`mst-row-${OVERDUE_SUB.subscriber}`);
      expect(within(row).getByText("Overdue")).toBeInTheDocument();
    });

    it("renders CopyButton for each subscriber address", () => {
      render(<MerchantSubscriberTable subscribers={[ACTIVE_SUB]} />);
      expect(screen.getByTestId(`copy-${ACTIVE_SUB.subscriber}`)).toBeInTheDocument();
    });

    it("renders truncated subscriber address", () => {
      render(<MerchantSubscriberTable subscribers={[ACTIVE_SUB]} />);
      // formatAddress(addr, 8, 6) — first 8 + last 6 chars
      const addr = ACTIVE_SUB.subscriber;
      const truncated = `${addr.slice(0, 8)}…${addr.slice(-6)}`;
      expect(screen.getByText(truncated)).toBeInTheDocument();
    });
  });

  // ── Sorting ──────────────────────────────────────────────────────────────

  describe("sorting", () => {
    const subs = [LOW_AMOUNT_SUB, HIGH_AMOUNT_SUB];

    it("sorts by Amount ascending by default when Amount header clicked", async () => {
      render(<MerchantSubscriberTable subscribers={subs} />);

      await userEvent.click(screen.getByRole("columnheader", { name: /amount/i }));

      const rows = screen.getAllByRole("row").slice(1); // skip header
      // LOW_AMOUNT_SUB (10 XLM) should come first
      expect(rows[0]).toHaveAttribute("data-testid", `mst-row-${LOW_AMOUNT_SUB.subscriber}`);
      expect(rows[1]).toHaveAttribute("data-testid", `mst-row-${HIGH_AMOUNT_SUB.subscriber}`);
    });

    it("sorts by Amount descending on second click", async () => {
      render(<MerchantSubscriberTable subscribers={subs} />);

      const amountHeader = screen.getByRole("columnheader", { name: /amount/i });
      await userEvent.click(amountHeader); // asc
      await userEvent.click(amountHeader); // desc

      const rows = screen.getAllByRole("row").slice(1);
      expect(rows[0]).toHaveAttribute("data-testid", `mst-row-${HIGH_AMOUNT_SUB.subscriber}`);
      expect(rows[1]).toHaveAttribute("data-testid", `mst-row-${LOW_AMOUNT_SUB.subscriber}`);
    });

    it("sorts by Next Charge ascending (default)", () => {
      // Default sort is nextCharge asc — HIGH (FUTURE+100) before LOW (FUTURE+200)
      render(<MerchantSubscriberTable subscribers={[LOW_AMOUNT_SUB, HIGH_AMOUNT_SUB]} />);

      const rows = screen.getAllByRole("row").slice(1);
      expect(rows[0]).toHaveAttribute("data-testid", `mst-row-${HIGH_AMOUNT_SUB.subscriber}`);
      expect(rows[1]).toHaveAttribute("data-testid", `mst-row-${LOW_AMOUNT_SUB.subscriber}`);
    });

    it("sorts by Next Charge descending when header clicked once", async () => {
      // First click on already-active nextCharge header → toggles to desc
      // desc → LOW (FUTURE+200) before HIGH (FUTURE+100)
      render(<MerchantSubscriberTable subscribers={[LOW_AMOUNT_SUB, HIGH_AMOUNT_SUB]} />);

      const header = screen.getByRole("columnheader", { name: /next charge/i });
      await userEvent.click(header); // asc → desc

      const rows = screen.getAllByRole("row").slice(1);
      expect(rows[0]).toHaveAttribute("data-testid", `mst-row-${LOW_AMOUNT_SUB.subscriber}`);
      expect(rows[1]).toHaveAttribute("data-testid", `mst-row-${HIGH_AMOUNT_SUB.subscriber}`);
    });

    it("applies secondary sort by address for stable tie-breaking", async () => {
      // Two subs with identical amount and nextChargeAt
      const subA = makeSub({
        subscriber: "GAAAA555555555555555555555555555555555555555555555555555",
        amount: "100000000",
        nextChargeAt: FUTURE,
      });
      const subB = makeSub({
        subscriber: "GBBBBB66666666666666666666666666666666666666666666666666",
        amount: "100000000",
        nextChargeAt: FUTURE,
      });

      render(<MerchantSubscriberTable subscribers={[subB, subA]} />);

      await userEvent.click(screen.getByRole("columnheader", { name: /amount/i }));

      const rows = screen.getAllByRole("row").slice(1);
      // GAAAA… < GBBBBB… alphabetically
      expect(rows[0]).toHaveAttribute("data-testid", `mst-row-${subA.subscriber}`);
    });

    it("toggles aria-sort attribute on sortable columns", async () => {
      render(<MerchantSubscriberTable subscribers={[ACTIVE_SUB]} />);

      const amountHeader = screen.getByRole("columnheader", { name: /amount/i });
      expect(amountHeader).toHaveAttribute("aria-sort", "none");

      await userEvent.click(amountHeader);
      expect(amountHeader).toHaveAttribute("aria-sort", "ascending");

      await userEvent.click(amountHeader);
      expect(amountHeader).toHaveAttribute("aria-sort", "descending");
    });

    it("supports keyboard Enter on sortable column header", async () => {
      render(<MerchantSubscriberTable subscribers={[LOW_AMOUNT_SUB, HIGH_AMOUNT_SUB]} />);

      const amountHeader = screen.getByRole("columnheader", { name: /amount/i });
      amountHeader.focus();
      await userEvent.keyboard("{Enter}");

      expect(amountHeader).toHaveAttribute("aria-sort", "ascending");
    });
  });

  // ── Filtering ─────────────────────────────────────────────────────────────

  describe("filtering", () => {
    const subs = [ACTIVE_SUB, OVERDUE_SUB];

    it("renders filter group with All/Active/Overdue buttons", () => {
      render(<MerchantSubscriberTable subscribers={subs} />);
      expect(screen.getByRole("group", { name: /filter/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /show all/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /show active/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /show overdue/i })).toBeInTheDocument();
    });

    it("shows all subscribers by default", () => {
      render(<MerchantSubscriberTable subscribers={subs} />);
      expect(screen.getByTestId(`mst-row-${ACTIVE_SUB.subscriber}`)).toBeInTheDocument();
      expect(screen.getByTestId(`mst-row-${OVERDUE_SUB.subscriber}`)).toBeInTheDocument();
    });

    it("filters to only active subscribers when Active is clicked", async () => {
      render(<MerchantSubscriberTable subscribers={subs} />);

      await userEvent.click(screen.getByRole("button", { name: /show active/i }));

      await waitFor(() => {
        expect(screen.getByTestId(`mst-row-${ACTIVE_SUB.subscriber}`)).toBeInTheDocument();
        expect(screen.queryByTestId(`mst-row-${OVERDUE_SUB.subscriber}`)).not.toBeInTheDocument();
      });
    });

    it("filters to only overdue subscribers when Overdue is clicked", async () => {
      render(<MerchantSubscriberTable subscribers={subs} />);

      await userEvent.click(screen.getByRole("button", { name: /show overdue/i }));

      await waitFor(() => {
        expect(screen.queryByTestId(`mst-row-${ACTIVE_SUB.subscriber}`)).not.toBeInTheDocument();
        expect(screen.getByTestId(`mst-row-${OVERDUE_SUB.subscriber}`)).toBeInTheDocument();
      });
    });

    it("shows 'no results' message when filter yields empty set", async () => {
      // Only active subscribers, filter by overdue
      render(<MerchantSubscriberTable subscribers={[ACTIVE_SUB]} />);

      await userEvent.click(screen.getByRole("button", { name: /show overdue/i }));

      await waitFor(() => {
        expect(screen.getByTestId("mst-no-results")).toBeInTheDocument();
      });
    });

    it("marks the active filter button as aria-pressed immediately on click", async () => {
      render(<MerchantSubscriberTable subscribers={subs} />);

      const activeBtn = screen.getByRole("button", { name: /show active/i });
      expect(activeBtn).toHaveAttribute("aria-pressed", "false");

      await userEvent.click(activeBtn);
      expect(activeBtn).toHaveAttribute("aria-pressed", "true");
    });

    it("shows correct counts in filter button labels", () => {
      render(<MerchantSubscriberTable subscribers={subs} />);
      // All (2), Active (1), Overdue (1)
      expect(screen.getByRole("button", { name: /show all \(2\)/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /show active \(1\)/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /show overdue \(1\)/i })).toBeInTheDocument();
    });

    it("debounces rapid burst filter changes into a single settled update", () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      render(<MerchantSubscriberTable subscribers={subs} debounceMs={200} />);

      const allBtn = screen.getByRole("button", { name: /show all/i });
      const activeBtn = screen.getByRole("button", { name: /show active/i });
      const overdueBtn = screen.getByRole("button", { name: /show overdue/i });

      // Initially both rows are displayed
      expect(screen.getByTestId(`mst-row-${ACTIVE_SUB.subscriber}`)).toBeInTheDocument();
      expect(screen.getByTestId(`mst-row-${OVERDUE_SUB.subscriber}`)).toBeInTheDocument();

      // Burst of rapid filter clicks
      act(() => {
        overdueBtn.click();
      });
      act(() => {
        vi.advanceTimersByTime(50);
        allBtn.click();
      });
      act(() => {
        vi.advanceTimersByTime(50);
        activeBtn.click();
      });

      // At time = 100ms (0ms after active click), the debounce has not elapsed
      // Both rows should still be visible (no intermediate thrashing)
      expect(screen.getByTestId(`mst-row-${ACTIVE_SUB.subscriber}`)).toBeInTheDocument();
      expect(screen.getByTestId(`mst-row-${OVERDUE_SUB.subscriber}`)).toBeInTheDocument();

      // Advance through the remaining debounce window
      act(() => {
        vi.advanceTimersByTime(200);
      });

      // Now settled into the active-only filter
      expect(screen.getByTestId(`mst-row-${ACTIVE_SUB.subscriber}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`mst-row-${OVERDUE_SUB.subscriber}`)).not.toBeInTheDocument();

      vi.useRealTimers();
    });
  });

  // ── Scroll position reset ──────────────────────────────────────────────────

  describe("scroll position reset", () => {
    const subs = [LOW_AMOUNT_SUB, HIGH_AMOUNT_SUB, ACTIVE_SUB, OVERDUE_SUB];

    it("resets scroll position to top when sort field or direction changes", async () => {
      const { container } = render(<MerchantSubscriberTable subscribers={subs} />);
      const scrollContainer = container.querySelector(".mst-scroll-container") as HTMLElement;
      expect(scrollContainer).toBeInTheDocument();

      // Simulate scrolling down
      scrollContainer.scrollTop = 350;
      expect(scrollContainer.scrollTop).toBe(350);

      // Toggle sort
      const amountHeader = screen.getByRole("columnheader", { name: /amount/i });
      await userEvent.click(amountHeader);

      // Scroll position must be reset to 0
      expect(scrollContainer.scrollTop).toBe(0);
    });

    it("resets scroll position to top when subscribers prop changes", () => {
      const { container, rerender } = render(<MerchantSubscriberTable subscribers={subs} />);
      const scrollContainer = container.querySelector(".mst-scroll-container") as HTMLElement;

      // Simulate scrolling down
      scrollContainer.scrollTop = 420;
      expect(scrollContainer.scrollTop).toBe(420);

      // Update subscribers prop (e.g. newly fetched or filtered list from parent)
      rerender(<MerchantSubscriberTable subscribers={[LOW_AMOUNT_SUB, HIGH_AMOUNT_SUB]} />);

      // Scroll position must be reset to 0
      expect(scrollContainer.scrollTop).toBe(0);
    });

    it("resets scroll position to top when filter changes", async () => {
      const { container } = render(
        <MerchantSubscriberTable subscribers={subs} debounceMs={0} />
      );
      const scrollContainer = container.querySelector(".mst-scroll-container") as HTMLElement;

      // Simulate scrolling down
      scrollContainer.scrollTop = 280;
      expect(scrollContainer.scrollTop).toBe(280);

      // Apply filter
      await userEvent.click(screen.getByRole("button", { name: /show active/i }));

      expect(scrollContainer.scrollTop).toBe(0);
    });
  });

  describe("virtualization of filtered/sorted rows", () => {
    const MANY_SUBS: MerchantSubscriber[] = Array.from({ length: 200 }, (_, i) =>
      makeSub({
        subscriber: `GSUB${i.toString().padStart(52, "0")}`,
        amount: String((i + 1) * 1_000_000),
        nextChargeAt: i % 2 === 0 ? FUTURE + i : PAST - i,
      })
    );

    it("reports the full filtered/sorted count via aria-rowcount even though only a window is rendered", () => {
      render(<MerchantSubscriberTable subscribers={MANY_SUBS} />);

      const table = screen.getByRole("table", { name: /merchant subscriber list/i });
      expect(table).toHaveAttribute("aria-rowcount", String(MANY_SUBS.length));

      // Only a windowed subset of the 200 rows should be mounted in the DOM.
      const renderedRows = screen.getAllByTestId(/^mst-row-/);
      expect(renderedRows.length).toBeGreaterThan(0);
      expect(renderedRows.length).toBeLessThan(MANY_SUBS.length);
    });

    it("keeps the virtual window in sync after filtering to a smaller set", async () => {
      render(<MerchantSubscriberTable subscribers={MANY_SUBS} />);

      await userEvent.click(screen.getByRole("button", { name: /show overdue/i }));

      const overdueCount = MANY_SUBS.filter((s) => deriveStatus(s.nextChargeAt) === "overdue").length;
      // The filter is applied through a debounced setter, so wait for it to settle.
      await waitFor(() => {
        const table = screen.getByRole("table", { name: /merchant subscriber list/i });
        expect(table).toHaveAttribute("aria-rowcount", String(overdueCount));
      });

      // Every rendered row must actually be overdue — the filter must apply to
      // the full list before virtualization windows it, not the other way round.
      const renderedRows = screen.getAllByTestId(/^mst-row-/);
      renderedRows.forEach((row) => {
        expect(row.className).toContain("mst-row--overdue");
      });
    });
  });

  describe("prorated refunds", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(NOW * 1000));
      buildCancelAndRefundTxMock.mockReset();
      buildCancelAndRefundTxMock.mockResolvedValue("refund-xdr");
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("shows a refund amount preview in the row action", () => {
      render(
        <MerchantSubscriberTable
          subscribers={[REFUND_SUB]}
          merchantKey={MERCHANT}
          onSign={vi.fn()}
        />
      );

      expect(screen.getByTestId(`mst-refund-${REFUND_SUB.subscriber}`)).toHaveTextContent(
        "6.6666666 XLM"
      );
    });

    it("signs the refund, updates the row, and notifies the parent", async () => {
      const onSign = vi.fn().mockResolvedValue("refund-hash");
      const onRefunded = vi.fn();
      render(
        <MerchantSubscriberTable
          subscribers={[REFUND_SUB]}
          merchantKey={MERCHANT}
          onSign={onSign}
          onRefunded={onRefunded}
        />
      );

      await userEvent.click(screen.getByTestId(`mst-refund-${REFUND_SUB.subscriber}`));
      expect(screen.getByTestId("mst-refund-preview")).toHaveTextContent("6.6666666 XLM");

      await userEvent.click(screen.getByTestId("mst-refund-confirm"));

      await waitFor(() =>
        expect(buildCancelAndRefundTxMock).toHaveBeenCalledWith(MERCHANT, REFUND_SUB.subscriber)
      );
      expect(onSign).toHaveBeenCalledWith("refund-xdr");
      await waitFor(() =>
        expect(
          within(screen.getByTestId(`mst-row-${REFUND_SUB.subscriber}`)).getByLabelText(
            "Status: refunded"
          )
        ).toBeInTheDocument()
      );
      expect(onRefunded).toHaveBeenCalledWith(REFUND_SUB, "refund-hash");
    });

    it("blocks a refund when the connected wallet is not the merchant", () => {
      const mismatched = { ...REFUND_SUB, merchant: "GOTHER77777777777777777777777777777777777777777777777" };
      render(
        <MerchantSubscriberTable
          subscribers={[mismatched]}
          merchantKey={MERCHANT}
          onSign={vi.fn()}
        />
      );

      const button = screen.getByTestId(`mst-refund-${mismatched.subscriber}`);
      expect(button).toBeDisabled();
      expect(screen.getByText(/merchant wallet mismatch \(error 38\)/i)).toBeInTheDocument();
    });

    it("blocks a refund with no positive prorated amount", () => {
      const exhausted = {
        ...REFUND_SUB,
        lastCharged: NOW - 2_592_000,
        nextChargeAt: FUTURE,
      };
      render(
        <MerchantSubscriberTable
          subscribers={[exhausted]}
          merchantKey={MERCHANT}
          onSign={vi.fn()}
        />
      );

      expect(screen.getByTestId(`mst-refund-${exhausted.subscriber}`)).toBeDisabled();
      expect(screen.getByText(/nothing left to refund \(error 39\)/i)).toBeInTheDocument();
    });

    it("surfaces underfunded merchant errors clearly", async () => {
      const onSign = vi.fn().mockRejectedValue(new Error("error(Contract, #40)"));
      render(
        <MerchantSubscriberTable
          subscribers={[REFUND_SUB]}
          merchantKey={MERCHANT}
          onSign={onSign}
        />
      );

      await userEvent.click(screen.getByTestId(`mst-refund-${REFUND_SUB.subscriber}`));
      await userEvent.click(screen.getByTestId("mst-refund-confirm"));

      await waitFor(() =>
        expect(screen.getByTestId("mst-refund-modal-error")).toHaveTextContent(
          /insufficient balance to fund this refund/i
        )
      );
      expect(screen.getByTestId(`mst-row-${REFUND_SUB.subscriber}`)).not.toHaveTextContent(
        "Refunded"
      );
    });
  });
});
