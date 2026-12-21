import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import SubscriptionHistory from "../components/SubscriptionHistory";

// Mock the useContractEvents hook
vi.mock("../hooks/useContractEvents", () => ({
  useContractEvents: vi.fn(),
}));

import { useContractEvents } from "../hooks/useContractEvents";

const mockedUseContractEvents = vi.mocked(useContractEvents);

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeEvent(opts: { txHash: string; merchant?: string; amount: bigint; chargedAt: number }) {
  return {
    eventName: "charged",
    address: "GABC123",
    txHash: opts.txHash,
    ledger: 100,
    timestamp: new Date(opts.chargedAt * 1000).toISOString(),
    data: {
      _value: {
        merchant: opts.merchant ?? "GXYZ789",
        amount: opts.amount,
        charged_at: BigInt(opts.chargedAt),
      },
    },
  };
}

/** 2024-01-15T12:00:00Z */
const TS_JAN15 = 1705320000;
/** 2024-01-20T12:00:00Z */
const TS_JAN20 = 1705752000;
/** 2024-01-25T12:00:00Z */
const TS_JAN25 = 1706184000;

const MOCK_EVENTS = [
  makeEvent({ txHash: "tx_jan15", amount: 5_000_000n, chargedAt: TS_JAN15 }), // 0.50 XLM
  makeEvent({ txHash: "tx_jan20", amount: 10_000_000n, chargedAt: TS_JAN20 }), // 1.00 XLM
  makeEvent({ txHash: "tx_jan25", amount: 20_000_000n, chargedAt: TS_JAN25 }), // 2.00 XLM
];

function defaultMock() {
  mockedUseContractEvents.mockReturnValue({
    events: MOCK_EVENTS as any,
    loading: false,
    error: null,
    refresh: vi.fn(),
    loadMore: vi.fn(),
    hasMore: false,
  });
}

// ─────────────────────────────────────────────────────────────────────────────

describe("SubscriptionHistory", () => {
  beforeEach(() => {
    mockedUseContractEvents.mockClear();
  });

  // ── Existing tests (regression) ──────────────────────────────────────────

  it("renders loading state initially", () => {
    mockedUseContractEvents.mockReturnValue({
      events: [],
      loading: true,
      error: null,
      refresh: vi.fn(),
      loadMore: vi.fn(),
      hasMore: false,
    });
    render(<SubscriptionHistory userKey="GABC123" />);
    expect(screen.getByText(/loading charge history/i)).toBeInTheDocument();
  });

  it("renders charge events when data is loaded", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);
    expect(screen.getByText(/0.50 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/1.00 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/2.00 XLM/i)).toBeInTheDocument();
  });

  it("renders empty state when no charges exist", () => {
    mockedUseContractEvents.mockReturnValue({
      events: [],
      loading: false,
      error: null,
      refresh: vi.fn(),
      loadMore: vi.fn(),
      hasMore: false,
    });
    render(<SubscriptionHistory userKey="GABC123" />);
    expect(
      screen.getByText(/no charges yet\. your subscription billing history will appear here\./i)
    ).toBeInTheDocument();
  });

  it("renders error state when fetch fails", () => {
    mockedUseContractEvents.mockReturnValue({
      events: [],
      loading: false,
      error: "Network error",
      refresh: vi.fn(),
      loadMore: vi.fn(),
      hasMore: false,
    });
    render(<SubscriptionHistory userKey="GABC123" />);
    expect(screen.getByText(/unable to load charge history\./i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });

  it("calls useContractEvents with the correct user key", () => {
    mockedUseContractEvents.mockReturnValue({
      events: [],
      loading: false,
      error: null,
      refresh: vi.fn(),
      loadMore: vi.fn(),
      hasMore: false,
    });
    render(<SubscriptionHistory userKey="GTESTUSER123" />);
    expect(mockedUseContractEvents).toHaveBeenCalledWith("charged", "GTESTUSER123");
  });

  // ── Date filter ───────────────────────────────────────────────────────────

  it("filters by start date — hides events before the start", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-start-date"), {
      target: { value: "2024-01-20" },
    });

    // Jan 15 is before start — should be hidden
    expect(screen.queryByText(/0.50 XLM/i)).not.toBeInTheDocument();
    expect(screen.getByText(/1.00 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/2.00 XLM/i)).toBeInTheDocument();
  });

  it("filters by end date — hides events after the end", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-end-date"), {
      target: { value: "2024-01-20" },
    });

    expect(screen.getByText(/0.50 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/1.00 XLM/i)).toBeInTheDocument();
    // Jan 25 is after end — should be hidden
    expect(screen.queryByText(/2.00 XLM/i)).not.toBeInTheDocument();
  });

  it("filters by date range (start + end)", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-start-date"), {
      target: { value: "2024-01-18" },
    });
    fireEvent.change(screen.getByTestId("filter-end-date"), {
      target: { value: "2024-01-22" },
    });

    expect(screen.queryByText(/0.50 XLM/i)).not.toBeInTheDocument();
    expect(screen.getByText(/1.00 XLM/i)).toBeInTheDocument();
    expect(screen.queryByText(/2.00 XLM/i)).not.toBeInTheDocument();
  });

  it("shows validation error when start date is after end date", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-start-date"), {
      target: { value: "2024-01-25" },
    });
    fireEvent.change(screen.getByTestId("filter-end-date"), {
      target: { value: "2024-01-15" },
    });

    expect(screen.getByTestId("filter-error")).toBeInTheDocument();
    expect(screen.getByText(/start date must be on or before end date/i)).toBeInTheDocument();
  });

  // ── Amount filter ─────────────────────────────────────────────────────────

  it("filters by minimum XLM amount", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-min-xlm"), {
      target: { value: "1" },
    });

    expect(screen.queryByText(/0.50 XLM/i)).not.toBeInTheDocument();
    expect(screen.getByText(/1.00 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/2.00 XLM/i)).toBeInTheDocument();
  });

  it("filters by maximum XLM amount", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-max-xlm"), {
      target: { value: "1" },
    });

    expect(screen.getByText(/0.50 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/1.00 XLM/i)).toBeInTheDocument();
    expect(screen.queryByText(/2.00 XLM/i)).not.toBeInTheDocument();
  });

  it("shows validation error when min amount is greater than max amount", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-min-xlm"), { target: { value: "5" } });
    fireEvent.change(screen.getByTestId("filter-max-xlm"), { target: { value: "1" } });

    expect(screen.getByTestId("filter-error")).toBeInTheDocument();
    expect(
      screen.getByText(/min amount must be less than or equal to max amount/i)
    ).toBeInTheDocument();
  });

  // ── Combined filters ──────────────────────────────────────────────────────

  it("applies date + amount filters together", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-start-date"), {
      target: { value: "2024-01-18" },
    });
    fireEvent.change(screen.getByTestId("filter-end-date"), {
      target: { value: "2024-01-26" },
    });
    fireEvent.change(screen.getByTestId("filter-max-xlm"), { target: { value: "1.5" } });

    // Jan 20 @ 1.00 XLM passes; Jan 25 @ 2.00 XLM exceeds max
    expect(screen.queryByText(/0.50 XLM/i)).not.toBeInTheDocument();
    expect(screen.getByText(/1.00 XLM/i)).toBeInTheDocument();
    expect(screen.queryByText(/2.00 XLM/i)).not.toBeInTheDocument();
  });

  // ── Clear filters ─────────────────────────────────────────────────────────

  it("clear filters button restores all records", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-start-date"), {
      target: { value: "2024-01-20" },
    });
    expect(screen.queryByText(/0.50 XLM/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("clear-filters"));

    expect(screen.getByText(/0.50 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/1.00 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/2.00 XLM/i)).toBeInTheDocument();
  });

  // ── Results count ─────────────────────────────────────────────────────────

  it("shows filtered results count when filters are active", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-start-date"), {
      target: { value: "2024-01-18" },
    });
    fireEvent.change(screen.getByTestId("filter-end-date"), {
      target: { value: "2024-01-22" },
    });

    expect(screen.getByTestId("filter-results-count")).toHaveTextContent("Showing 1 of 3 charges");
  });

  it("does not show results count when no filters are active", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);
    expect(screen.queryByTestId("filter-results-count")).not.toBeInTheDocument();
  });

  // ── Empty state after filtering ───────────────────────────────────────────

  it("shows empty state message when no records match the filter", () => {
    defaultMock();
    render(<SubscriptionHistory userKey="GABC123" />);

    fireEvent.change(screen.getByTestId("filter-min-xlm"), { target: { value: "100" } });

    expect(screen.getByTestId("filter-empty-state")).toBeInTheDocument();
    expect(screen.getByText(/no charges match the current filters/i)).toBeInTheDocument();
  });
});

// ── Explorer network (#1254) ───────────────────────────────────────────────

describe("SubscriptionHistory explorer network (#1254)", () => {
  const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
  const PUBLIC_PASSPHRASE = "Public Global Stellar Network ; September 2015";

  async function renderOnNetwork(passphrase: string) {
    vi.resetModules();
    vi.doMock("../hooks/useContractEvents", () => ({
      useContractEvents: () => ({
        events: MOCK_EVENTS as any,
        loading: false,
        error: null,
        refresh: vi.fn(),
        loadMore: vi.fn(),
        hasMore: false,
      }),
    }));
    vi.doMock("../stellar", async () => {
      const actual = (await vi.importActual("../stellar")) as Record<string, unknown>;
      return { ...(actual as object), NETWORK_PASSPHRASE: passphrase };
    });
    const { default: HistoryOnNetwork } = await import("../components/SubscriptionHistory");
    const { unmount } = render(<HistoryOnNetwork userKey="GABC123" />);
    // First explorer link in the list
    const link = document.querySelector(
      '.charge-history-item a[rel="noopener noreferrer"]'
    ) as HTMLAnchorElement | null;
    const href = link?.getAttribute("href") ?? "";
    unmount();
    vi.resetModules();
    return href;
  }

  it("renders testnet explorer links on testnet", async () => {
    const href = await renderOnNetwork(TESTNET_PASSPHRASE);
    expect(href).toContain("/testnet/tx/");
  });

  it("renders public explorer links on mainnet", async () => {
    const href = await renderOnNetwork(PUBLIC_PASSPHRASE);
    expect(href).toContain("/public/tx/");
  });
});

// ── Subscription label in history (#1622) ─────────────────────────────────────

describe("SubscriptionHistory label (#1622)", () => {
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
  let createObjectURLSpy: ReturnType<typeof vi.fn<[Blob], string>>;
  let anchorClickSpy: { mockRestore(): void };
  let originalCreateObjectURL: typeof URL.createObjectURL | undefined;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL | undefined;

  beforeEach(() => {
    capturedBlob = null;
    createObjectURLSpy = vi.fn<[Blob], string>((blob: Blob) => {
      capturedBlob = blob;
      return "blob:payflow-csv";
    });
    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURLSpy as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
    // The component triggers the download via an <a> click; stub it so jsdom
    // does not attempt navigation.
    anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    if (originalCreateObjectURL) URL.createObjectURL = originalCreateObjectURL;
    else delete (URL as { createObjectURL?: unknown }).createObjectURL;
    if (originalRevokeObjectURL) URL.revokeObjectURL = originalRevokeObjectURL;
    else delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
    anchorClickSpy.mockRestore();
  });

  function renderWithLabel(label?: string | null) {
    defaultMock();
    return render(<SubscriptionHistory userKey="GABC123" label={label} />);
  }

  it("shows the label chip next to the heading when one is provided", () => {
    renderWithLabel("Premium Plan");
    expect(screen.getByTestId("history-label")).toHaveTextContent("Premium Plan");
  });

  it("omits the label chip when no label is set", () => {
    renderWithLabel(null);
    expect(screen.queryByTestId("history-label")).not.toBeInTheDocument();
    renderWithLabel(undefined);
    expect(screen.queryByTestId("history-label")).not.toBeInTheDocument();
  });

  it("includes the label as a column in the exported CSV", async () => {
    renderWithLabel("Premium Plan");

    fireEvent.click(screen.getByRole("button", { name: /export charge history as csv/i }));

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(capturedBlob).not.toBeNull();
    const csv = await readBlob(capturedBlob!);

    // Header keeps the Label column…
    expect(csv).toContain('"Date","Amount (XLM)","TX Hash","Merchant","Label"');
    // …and every row carries the subscriber's label.
    expect(csv).toContain('"Premium Plan"');
    expect(anchorClickSpy).toHaveBeenCalled();
  });

  it("exports an empty Label cell when no label is set", async () => {
    renderWithLabel(null);

    fireEvent.click(screen.getByRole("button", { name: /export charge history as csv/i }));

    expect(capturedBlob).not.toBeNull();
    const csv = await readBlob(capturedBlob!);
    expect(csv).toContain('"Label"');
    expect(csv).not.toContain('"Premium Plan"');
  });
});
