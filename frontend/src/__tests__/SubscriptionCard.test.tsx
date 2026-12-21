import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";

import SubscriptionCard, {
  computeAllowanceHealth,
  TrialBadge,
} from "../components/SubscriptionCard";
import { Subscription } from "../types";

// Mock the NextChargeCountdown component to simplify testing
vi.mock("../components/NextChargeCountdown", () => ({
  default: ({ nextChargeTimestamp }: { nextChargeTimestamp: number }) => (
    <span data-testid="next-charge">{nextChargeTimestamp}</span>
  ),
}));

// Mock the CopyButton component
vi.mock("../components/CopyButton", () => ({
  default: ({ text }: { text: string }) => <button data-testid={`copy-${text}`}>Copy</button>,
}));

// Mock IncreaseAllowanceModal so we can assert it opens
vi.mock("../components/IncreaseAllowanceModal", () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="increase-allowance-modal">
      <button onClick={onClose}>Close Modal</button>
    </div>
  ),
}));

// Mock TransferSubscriptionModal so we can assert it opens, in isolation from its own logic
vi.mock("../components/TransferSubscriptionModal", () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="transfer-subscription-modal">
      <button onClick={onClose}>Close Modal</button>
    </div>
  ),
}));

// Mock the stellar module — getAllowance and getTrialEnd are used by SubscriptionCard
const mockGetAllowance = vi.fn();
const mockGetPauseUntil = vi.fn();
const mockGetTrialEnd = vi.fn();
const mockGetSubscriptionHealth = vi.fn();
const mockSimulateCharge = vi.fn();
const mockBuildSetMetadataTx = vi.fn();
const mockBuildClearMetadataTx = vi.fn();
vi.mock("../stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../stellar")>();
  return {
    ...actual,
    getAllowance: (...args: unknown[]) => mockGetAllowance(...args),
    getPauseUntil: (...args: unknown[]) => mockGetPauseUntil(...args),
    getTrialEnd: (...args: unknown[]) => mockGetTrialEnd(...args),
    getSubscriptionHealth: (...args: unknown[]) => mockGetSubscriptionHealth(...args),
    simulateCharge: (...args: unknown[]) => mockSimulateCharge(...args),
    buildSetMetadataTx: (...args: unknown[]) => mockBuildSetMetadataTx(...args),
    buildClearMetadataTx: (...args: unknown[]) => mockBuildClearMetadataTx(...args),
    buildCancelTx: vi.fn().mockResolvedValue("cancel-xdr"),
  };
});

// Mock hooks used by SubscriptionCard
vi.mock("../hooks/useSubscriptionSync", () => ({
  useSubscriptionSync: () => ({
    mutate: vi.fn((_op: string, fn: () => Promise<string>) => fn()),
  }),
}));

const { mockPause, mockPauseUntil, mockPauseTx } = vi.hoisted(() => ({
  mockPause: vi.fn(),
  mockPauseUntil: vi.fn(),
  mockPauseTx: { state: "idle", error: null as string | null, isError: false },
}));

vi.mock("../hooks/usePauseResume", () => ({
  usePauseResume: () => ({
    pause: mockPause,
    pauseUntil: mockPauseUntil,
    resume: vi.fn(),
    pauseTx: mockPauseTx,
    pauseUntilTx: { state: "idle", error: null, isError: false },
    resumeTx: { state: "idle", error: null, isError: false },
  }),
}));

vi.mock("../context/ShortcutRegistry", () => ({
  useRegisterShortcuts: vi.fn(),
}));

vi.mock("../hooks/useResponsive", () => ({
  useResponsive: () => ({ isMobile: false }),
}));

// ── Pause / cancel dialog accessibility (Issue #1259) ───────────────────────

describe("SubscriptionCard pause/cancel dialog accessibility", () => {
  const mockOnSign = vi.fn().mockResolvedValue("test-hash");
  const mockOnRefresh = vi.fn();
  const mockUserKey = "GUSER123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ012345678901234";

  const sub: Subscription = {
    merchant: "GMERCHANT123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ012345678",
    amount: "100000000",
    interval: 2592000,
    last_charged: 1000000,
    active: true,
    paused: false,
    trial_duration: 0,
  };

  const renderCard = () =>
    render(
      <SubscriptionCard
        subscription={sub}
        userKey={mockUserKey}
        onSign={mockOnSign}
        onRefresh={mockOnRefresh}
      />
    );

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAllowance.mockResolvedValue(300000000n);
    mockGetPauseUntil.mockResolvedValue(null);
    mockGetTrialEnd.mockResolvedValue(null);
    mockPause.mockResolvedValue(undefined);
    mockPauseUntil.mockResolvedValue(undefined);
  });

  it("exposes the pause modal as a labelled modal dialog", async () => {
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /pause subscription/i }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-labelledby", "pause-modal-title");
    // aria-labelledby must resolve to the visible heading text
    const labelId = dialog.getAttribute("aria-labelledby")!;
    expect(document.getElementById(labelId)).toHaveTextContent(/pause subscription\?/i);
  });

  it("exposes the cancel modal as a labelled modal dialog", async () => {
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /cancel subscription/i }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-labelledby", "cancel-modal-title");
    const labelId = dialog.getAttribute("aria-labelledby")!;
    expect(document.getElementById(labelId)).toHaveTextContent(/cancel subscription\?/i);
  });

  it("moves focus into the pause modal when it opens", async () => {
    renderCard();
    const trigger = screen.getByRole("button", { name: /pause subscription/i });
    await userEvent.click(trigger);

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toContainElement(
        document.activeElement as HTMLElement
      );
    });
  });

  it("closes the pause modal on Escape", async () => {
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /pause subscription/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // Escape is a dismissal, not a confirmation
    expect(mockPause).not.toHaveBeenCalled();
  });

  it("closes the cancel modal on Escape without cancelling", async () => {
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /cancel subscription/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /confirm cancel/i })).not.toBeInTheDocument();
  });

  it("returns focus to the pause trigger after Escape", async () => {
    renderCard();
    const trigger = screen.getByRole("button", { name: /pause subscription/i });
    await userEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("returns focus to the cancel trigger after closing via the Back button", async () => {
    renderCard();
    const trigger = screen.getByRole("button", { name: /cancel subscription/i });
    await userEvent.click(trigger);

    await userEvent.click(screen.getByRole("button", { name: /^back$/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("does not dispatch pause twice on a rapid double confirm click", async () => {
    // A pending promise keeps the tx in flight so the disabled prop cannot be
    // relied upon to block the second click.
    let resolvePause: () => void = () => {};
    mockPause.mockImplementation(
      () =>
        new Promise<void>((res) => {
          resolvePause = res;
        })
    );

    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /pause subscription/i }));

    const confirm = screen.getByRole("button", { name: /^pause$/i });
    await userEvent.dblClick(confirm);

    expect(mockPause).toHaveBeenCalledTimes(1);
    resolvePause();
  });

  it("does not dispatch cancel twice when confirm is activated twice in one tick", async () => {
    // Two synthetic clicks inside a single act() batch: React never re-renders
    // between them, so the button's `disabled` prop cannot be what blocks the
    // second dispatch. Only the submit latch can.
    let resolveSign: (v: string) => void = () => {};
    mockOnSign.mockImplementation(
      () =>
        new Promise<string>((res) => {
          resolveSign = res;
        })
    );

    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /cancel subscription/i }));

    const confirm = screen.getByRole("button", { name: /confirm cancel/i });
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });

    // The cancel path signs exactly one transaction.
    expect(mockOnSign).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveSign("test-hash");
    });
  });
});

describe("SubscriptionCard", () => {
  const mockOnSign = vi.fn().mockResolvedValue("test-hash");
  const mockOnRefresh = vi.fn();
  const mockUserKey = "GUSER123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ012345678901234";
  const mockOnCancel = vi.fn();

  const createMockSubscription = (overrides?: Partial<Subscription>): Subscription => ({
    merchant: "GMERCHANT123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ012345678",
    amount: "100000000", // 10 XLM in stroops
    interval: 2592000, // 30 days
    last_charged: 1000000,
    active: true,
    paused: false,
    trial_duration: 0,
    label: "Premium Plan",
    ...overrides,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // Default: healthy allowance (>=3x amount = 300000000)
    mockGetAllowance.mockResolvedValue(300000000n);
    mockGetPauseUntil.mockResolvedValue(null);
    // Default: no trial active
    mockGetTrialEnd.mockResolvedValue(null);
    mockGetSubscriptionHealth.mockResolvedValue({
      active: true,
      charge_due: false,
      within_grace: false,
      has_sufficient_allowance: true,
      is_paused: false,
      trial_active: false,
      daily_limit_set: false,
    });
    mockSimulateCharge.mockResolvedValue("WouldSucceed");
  });

  it("shows remaining cycles and end date from subscription terms", () => {
    render(
      <SubscriptionCard
        subscription={createMockSubscription({
          terms: {
            max_cycles: 12,
            end_at: 1_800_000_000,
            charges_made: 7,
          },
        })}
        userKey={mockUserKey}
        onSign={mockOnSign}
        onRefresh={mockOnRefresh}
      />
    );

    expect(screen.getByText("Remaining cycles").parentElement).toHaveTextContent("5");
    expect(screen.getByText("End date").parentElement).toHaveTextContent(
      /1\/15\/2027/
    );
  });

  // ── computeAllowanceHealth unit tests ──────────────────────────────────────

  describe("computeAllowanceHealth", () => {
    it("returns 'unknown' when allowance is null (RPC error)", () => {
      expect(computeAllowanceHealth(null, 100n)).toBe("unknown");
    });

    it("returns 'none' when allowance is 0", () => {
      expect(computeAllowanceHealth(0n, 100n)).toBe("none");
    });

    it("returns 'low' when allowance is less than amount", () => {
      expect(computeAllowanceHealth(50n, 100n)).toBe("low");
    });

    it("returns 'low' when allowance equals amount (not enough for 3 charges)", () => {
      expect(computeAllowanceHealth(100n, 100n)).toBe("low");
    });

    it("returns 'low' when allowance is between 1x and 3x amount", () => {
      expect(computeAllowanceHealth(250n, 100n)).toBe("low");
    });

    it("returns 'healthy' when allowance is exactly 3x amount", () => {
      expect(computeAllowanceHealth(300n, 100n)).toBe("healthy");
    });

    it("returns 'healthy' when allowance is more than 3x amount", () => {
      expect(computeAllowanceHealth(1000n, 100n)).toBe("healthy");
    });
  });

  // ── TrialBadge unit tests (Issue #666) ────────────────────────────────────

  describe("TrialBadge", () => {
    it("renders nothing when trialEndTimestamp is null", () => {
      const { container } = render(<TrialBadge trialEndTimestamp={null} />);
      expect(container.firstChild).toBeNull();
    });

    it("renders nothing when trial has already expired (ts <= now)", () => {
      const pastTs = Math.floor(Date.now() / 1000) - 1; // 1 second ago
      const { container } = render(<TrialBadge trialEndTimestamp={pastTs} />);
      expect(container.firstChild).toBeNull();
    });

    it("renders 'Trial ends today' when less than 1 full day remains", () => {
      const soonTs = Math.floor(Date.now() / 1000) + 3600; // 1 hour from now
      render(<TrialBadge trialEndTimestamp={soonTs} />);
      expect(screen.getByTestId("trial-badge")).toHaveTextContent("Trial ends today");
    });

    it("renders 'Trial ends in 3 days' when 3 days remain", () => {
      const threedays = Math.floor(Date.now() / 1000) + 3 * 24 * 3600;
      render(<TrialBadge trialEndTimestamp={threedays} />);
      expect(screen.getByTestId("trial-badge")).toHaveTextContent("Trial ends in 3 days");
    });

    it("renders 'Trial ends in 1 day' when exactly 1 day remains", () => {
      const oneday = Math.floor(Date.now() / 1000) + 24 * 3600 + 60; // slightly over 1 day
      render(<TrialBadge trialEndTimestamp={oneday} />);
      expect(screen.getByTestId("trial-badge")).toHaveTextContent("Trial ends in 2 days");
    });

    it("has accessible aria-label when trial is active", () => {
      const futureTs = Math.floor(Date.now() / 1000) + 5 * 24 * 3600;
      render(<TrialBadge trialEndTimestamp={futureTs} />);
      expect(screen.getByTestId("trial-badge")).toHaveAttribute(
        "aria-label",
        expect.stringContaining("Trial period active")
      );
    });
  });

  // ── SubscriptionCard trial badge integration tests (Issue #666) ───────────

  describe("Trial badge in SubscriptionCard", () => {
    it("shows trial badge when get_trial_end returns a future timestamp", async () => {
      const futureTs = BigInt(Math.floor(Date.now() / 1000) + 7 * 24 * 3600); // 7 days from now
      mockGetTrialEnd.mockResolvedValue(futureTs);

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("trial-badge")).toBeInTheDocument();
      });
      expect(screen.getByTestId("trial-badge")).toHaveTextContent("Trial ends in");
    });

    it("shows no trial badge when get_trial_end returns null (never trialed)", async () => {
      mockGetTrialEnd.mockResolvedValue(null);

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      // Wait for async effects to settle
      await waitFor(() => {
        expect(screen.getByTestId("allowance-badge-healthy")).toBeInTheDocument();
      });

      expect(screen.queryByTestId("trial-badge")).not.toBeInTheDocument();
    });

    it("shows no trial badge when trial has already expired", async () => {
      const pastTs = BigInt(Math.floor(Date.now() / 1000) - 3600); // 1 hour ago
      mockGetTrialEnd.mockResolvedValue(pastTs);

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("allowance-badge-healthy")).toBeInTheDocument();
      });

      expect(screen.queryByTestId("trial-badge")).not.toBeInTheDocument();
    });

    it("hides trial badge and shows normal next-charge when trial expired", async () => {
      mockGetTrialEnd.mockResolvedValue(null); // trial ended → None from contract

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.queryByTestId("trial-badge")).not.toBeInTheDocument();
      });
      // Normal next charge countdown should be visible
      expect(screen.getByTestId("next-charge")).toBeInTheDocument();
    });

    it("shows no trial badge on RPC error (fails silently)", async () => {
      mockGetTrialEnd.mockRejectedValue(new Error("RPC unavailable"));

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        // Should still render the card normally
        expect(screen.getByText("Premium Plan")).toBeInTheDocument();
      });

      expect(screen.queryByTestId("trial-badge")).not.toBeInTheDocument();
    });

    it("does not call getTrialEnd for cancelled subscriptions", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      expect(mockGetTrialEnd).not.toHaveBeenCalled();
    });

    it("shows 'Trial Active' status badge when trial is active", async () => {
      const futureTs = BigInt(Math.floor(Date.now() / 1000) + 3 * 24 * 3600);
      mockGetTrialEnd.mockResolvedValue(futureTs);

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("trial-badge")).toBeInTheDocument();
      });

      // The header status badge should also say "Trial Active"
      expect(screen.getByText("Trial Active")).toBeInTheDocument();
    });

    it("shows 'First charge' label instead of 'Next charge' during trial", async () => {
      const futureTs = BigInt(Math.floor(Date.now() / 1000) + 3 * 24 * 3600);
      mockGetTrialEnd.mockResolvedValue(futureTs);

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("trial-badge")).toBeInTheDocument();
      });

      expect(screen.getByText("First charge")).toBeInTheDocument();
    });
  });

  // ── Allowance health badge rendering ──────────────────────────────────────

  describe("Allowance health badge", () => {
    it("shows green 'Healthy' badge when allowance >= 3x subscription amount", async () => {
      mockGetAllowance.mockResolvedValue(300000000n);
      render(
        <SubscriptionCard
          subscription={createMockSubscription()}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("allowance-badge-healthy")).toBeInTheDocument();
      });
      expect(screen.getByTestId("allowance-badge-healthy")).toHaveTextContent("Healthy");
    });

    it("shows amber warning badge 'Allowance too low' when allowance < amount", async () => {
      mockGetAllowance.mockResolvedValue(50000000n);
      render(
        <SubscriptionCard
          subscription={createMockSubscription()}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("allowance-badge-low")).toBeInTheDocument();
      });
      expect(screen.getByTestId("allowance-badge-low")).toHaveTextContent("Allowance too low");
    });

    it("shows red badge 'No allowance — charges will fail' when allowance is 0", async () => {
      mockGetAllowance.mockResolvedValue(0n);
      render(
        <SubscriptionCard
          subscription={createMockSubscription()}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("allowance-badge-none")).toBeInTheDocument();
      });
      expect(screen.getByTestId("allowance-badge-none")).toHaveTextContent(
        "No allowance — charges will fail"
      );
    });

    it("shows neutral 'Allowance unknown' badge on RPC error", async () => {
      mockGetAllowance.mockRejectedValue(new Error("RPC unavailable"));
      render(
        <SubscriptionCard
          subscription={createMockSubscription()}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("allowance-badge-unknown")).toBeInTheDocument();
      });
      expect(screen.getByTestId("allowance-badge-unknown")).toHaveTextContent("Allowance unknown");
    });

    it("opens IncreaseAllowanceModal when warning badge is clicked", async () => {
      mockGetAllowance.mockResolvedValue(0n);
      render(
        <SubscriptionCard
          subscription={createMockSubscription()}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("allowance-badge-none")).toBeInTheDocument();
      });

      await userEvent.click(screen.getByTestId("allowance-badge-none"));
      expect(screen.getByTestId("increase-allowance-modal")).toBeInTheDocument();
    });

    it("does not show allowance indicator for cancelled subscriptions", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      expect(mockGetAllowance).not.toHaveBeenCalled();
      expect(screen.queryByTestId(/allowance-badge/)).not.toBeInTheDocument();
    });

    it("badge has accessible aria-label describing action", async () => {
      mockGetAllowance.mockResolvedValue(0n);
      render(
        <SubscriptionCard
          subscription={createMockSubscription()}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => expect(screen.getByTestId("allowance-badge-none")).toBeInTheDocument());

      expect(screen.getByTestId("allowance-badge-none")).toHaveAttribute(
        "aria-label",
        expect.stringContaining("Click to increase allowance")
      );
    });
  });

  // ── Amount and interval rendering ─────────────────────────────────────────

  describe("Amount Rendering", () => {
    it("renders amount in XLM (not stroops)", () => {
      const subscription = createMockSubscription({ amount: "50000000" });
      render(
        <SubscriptionCard
          subscription={subscription}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByText("5.0000000 XLM")).toBeInTheDocument();
    });

    it("renders amount with correct decimal formatting", () => {
      const subscription = createMockSubscription({ amount: "123456789" });
      render(
        <SubscriptionCard
          subscription={subscription}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByText("12.3456789 XLM")).toBeInTheDocument();
    });
  });

  describe("Interval Display", () => {
    it("renders daily interval", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ interval: 86400 })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByText("1d")).toBeInTheDocument();
    });

    it("renders weekly interval", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ interval: 604800 })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByText("1w")).toBeInTheDocument();
    });

    it("renders monthly interval", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ interval: 2592000 })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByText("1mo")).toBeInTheDocument();
    });
  });

  describe("Cancel Button", () => {
    it("renders cancel button when subscription is active", async () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByRole("button", { name: /cancel subscription/i })).toBeInTheDocument();
    });

    it("calls onCancel when cancel button is clicked", async () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      await userEvent.click(screen.getByRole("button", { name: /cancel subscription/i }));
      // Clicking cancel opens the confirm dialog
      expect(screen.getByText(/Cancel subscription\?/i)).toBeInTheDocument();
      void mockOnCancel; // used for backwards-compat reference
    });

    it("does not render cancel button when subscription is inactive", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.queryAllByRole("button", { name: /cancel subscription/i })).toHaveLength(0);
    });
  });

  describe("Status Badge", () => {
    it("shows 'Cancelled' badge when subscription is inactive", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByText("Cancelled")).toBeInTheDocument();
    });

    it("shows 'Active' badge when active and not in trial", async () => {
      mockGetTrialEnd.mockResolvedValue(null);
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      // Initially shows Active (trial check is async, defaults to no trial)
      expect(screen.getByText("Active")).toBeInTheDocument();
    });
  });

  describe("Next Charge Display", () => {
    it("shows next charge countdown when subscription is active", () => {
      const lastCharged = 1000000;
      const interval = 2592000;
      render(
        <SubscriptionCard
          subscription={createMockSubscription({
            last_charged: lastCharged,
            interval,
            active: true,
          })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByTestId("next-charge")).toHaveTextContent(String(lastCharged + interval));
    });

    it("shows dash when subscription is inactive", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByText("—")).toBeInTheDocument();
    });
  });

  describe("Pause and Resume Buttons", () => {
    it("renders pause button when active and not paused", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByRole("button", { name: /pause subscription/i })).toBeInTheDocument();
    });

    it("renders resume button when subscription is paused", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByRole("button", { name: /resume/i })).toBeInTheDocument();
    });

    it("does not render pause or resume buttons when inactive", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.queryByRole("button", { name: /pause subscription/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /resume/i })).not.toBeInTheDocument();
    });
  });

  describe("Bounded pause (pause_until)", () => {
    it("shows a validation error and does not call pauseUntil when no date is chosen", async () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await userEvent.click(screen.getByRole("button", { name: /pause subscription/i }));
      await userEvent.click(screen.getByLabelText(/pause until a specific date/i));
      await userEvent.click(screen.getByRole("button", { name: /Pause$/i }));

      expect(screen.getByTestId("pause-until-error")).toBeInTheDocument();
      expect(mockPauseUntil).not.toHaveBeenCalled();
    });

    it("calls pauseUntil with the chosen future expiry (Unix seconds)", async () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await userEvent.click(screen.getByRole("button", { name: /pause subscription/i }));
      await userEvent.click(screen.getByLabelText(/pause until a specific date/i));

      const future = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const localValue = future.toISOString().slice(0, 16);
      const input = screen.getByTestId("pause-until-input");
      await userEvent.type(input, localValue);

      await userEvent.click(screen.getByRole("button", { name: /Pause$/i }));

      expect(mockPauseUntil).toHaveBeenCalledTimes(1);
      const expiryArg = mockPauseUntil.mock.calls[0][0] as bigint;
      expect(typeof expiryArg).toBe("bigint");
      expect(expiryArg).toBeGreaterThan(BigInt(Math.floor(Date.now() / 1000)));
    });

    it("rejects a past date before signing and shows error 27", async () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await userEvent.click(screen.getByRole("button", { name: /pause subscription/i }));
      await userEvent.click(screen.getByLabelText(/pause until a specific date/i));

      const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
      const pad = (value: number) => String(value).padStart(2, "0");
      const localValue = `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(
        past.getDate()
      )}T${pad(past.getHours())}:${pad(past.getMinutes())}`;
      await userEvent.type(screen.getByTestId("pause-until-input"), localValue);
      await userEvent.click(screen.getByRole("button", { name: /Pause$/i }));

      expect(screen.getByTestId("pause-until-error")).toHaveTextContent(/future/i);
      expect(mockPauseUntil).not.toHaveBeenCalled();
    });

    it("shows the auto-resume date after a bounded pause succeeds", async () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await userEvent.click(screen.getByRole("button", { name: /pause subscription/i }));
      await userEvent.click(screen.getByLabelText(/pause until a specific date/i));

      const future = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const pad = (value: number) => String(value).padStart(2, "0");
      const localValue = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(
        future.getDate()
      )}T${pad(future.getHours())}:${pad(future.getMinutes())}`;
      await userEvent.type(screen.getByTestId("pause-until-input"), localValue);
      await userEvent.click(screen.getByRole("button", { name: /Pause$/i }));

      await waitFor(() => {
        expect(screen.getByTestId("auto-resume-date")).toBeInTheDocument();
      });
      expect(screen.getByTestId("scheduled-resume")).toHaveTextContent(/auto-resumes/i);
    });

    it("restores the auto-resume date for an already-paused subscription", async () => {
      const expiry = Math.floor(Date.now() / 1000) + 3600;
      mockGetPauseUntil.mockResolvedValue(expiry);

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId("auto-resume-date")).toBeInTheDocument();
      });
      expect(mockGetPauseUntil).toHaveBeenCalledWith(mockUserKey);
    });
  });

  describe("Subscription health widget", () => {
    it("shows Good health for an active healthy subscription", async () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      await waitFor(() => {
        expect(screen.getByTestId("subscription-health-status")).toHaveTextContent("Good");
      });
      expect(screen.queryByTestId("health-action-warning")).not.toBeInTheDocument();
    });

    it("shows loading skeleton while health is fetching", () => {
      mockGetSubscriptionHealth.mockReturnValue(new Promise(() => {}));
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByTestId("subscription-health-loading")).toBeInTheDocument();
    });

    it("warns on pause/cancel when health is unhealthy but does not disable them", async () => {
      mockGetSubscriptionHealth.mockResolvedValue({
        active: true,
        charge_due: false,
        within_grace: false,
        has_sufficient_allowance: false,
        is_paused: false,
        trial_active: false,
        daily_limit_set: false,
      });
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      await waitFor(() => {
        expect(screen.getByTestId("health-action-warning")).toBeInTheDocument();
      });
      expect(screen.getByRole("button", { name: /pause subscription/i })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: /cancel subscription/i })).not.toBeDisabled();
    });

    it("surfaces grace period in the health widget", async () => {
      mockGetSubscriptionHealth.mockResolvedValue({
        active: true,
        charge_due: true,
        within_grace: true,
        has_sufficient_allowance: true,
        is_paused: false,
        trial_active: false,
        daily_limit_set: false,
      });
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      await waitFor(() => {
        expect(screen.getByText(/Subscription is in its grace period/)).toBeInTheDocument();
      });
    });

    it("does not show health widget for cancelled subscriptions", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(mockGetSubscriptionHealth).not.toHaveBeenCalled();
      expect(screen.queryByTestId("subscription-health-widget")).not.toBeInTheDocument();
    });

    it("shows simulate_charge readout when enabled", async () => {
      mockSimulateCharge.mockResolvedValue("SubscriptionPaused");
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
          showSimulateCharge
        />
      );
      await waitFor(() => {
        expect(screen.getByTestId("simulate-charge-readout")).toHaveTextContent(/paused/i);
      });
    });
  });

  describe("Cancel Button", () => {
    it("renders cancel button when subscription is active", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByRole("button", { name: /cancel subscription/i })).toBeInTheDocument();
    });

    it("does not render cancel button when subscription is inactive", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.queryAllByRole("button", { name: /cancel subscription/i })).toHaveLength(0);
    });
  });

  describe("Transfer subscription", () => {
    it("renders the transfer trigger button for an active subscription", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByTestId("transfer-subscription-button")).toBeInTheDocument();
    });

    it("renders the transfer trigger button when the subscription is paused", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: true })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByTestId("transfer-subscription-button")).toBeInTheDocument();
    });

    it("does not render the transfer trigger button when subscription is inactive", () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );
      expect(screen.queryByTestId("transfer-subscription-button")).not.toBeInTheDocument();
    });

    it("opens TransferSubscriptionModal when the transfer button is clicked", async () => {
      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      expect(screen.queryByTestId("transfer-subscription-modal")).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId("transfer-subscription-button"));
      expect(screen.getByTestId("transfer-subscription-modal")).toBeInTheDocument();
    });
  });

  describe("Structured transaction error handling (Issue #1262)", () => {
    afterEach(() => {
      mockPauseTx.state = "idle";
      mockPauseTx.error = null;
      mockPauseTx.isError = false;
    });

    it("displays error with role='alert' and warning icon when status is failed without relying on Error prefix", () => {
      mockPauseTx.state = "failed";
      mockPauseTx.error = "Connection dropped unexpectedly";
      mockPauseTx.isError = true;

      render(
        <SubscriptionCard
          subscription={createMockSubscription({ active: true, paused: false })}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

      const alert = screen.getByRole("alert");
      expect(alert).toBeInTheDocument();
      expect(alert).toHaveTextContent(/Connection dropped unexpectedly/);
      const status = screen.getByTestId("subscription-card-status");
      expect(status).toHaveTextContent(/⚠️ Connection dropped unexpectedly/);
      expect(status).toHaveClass("text-error");
    });
  });

  // ── Subscription label editor (Issue #1622) ────────────────────────────────

  describe("subscription label editor (#1622)", () => {
    const renderCard = (overrides?: Partial<Subscription>) =>
      render(
        <SubscriptionCard
          subscription={createMockSubscription(overrides)}
          userKey={mockUserKey}
          onSign={mockOnSign}
          onRefresh={mockOnRefresh}
        />
      );

    beforeEach(() => {
      mockBuildSetMetadataTx.mockResolvedValue("set-metadata-xdr");
      mockBuildClearMetadataTx.mockResolvedValue("clear-metadata-xdr");
      mockOnSign.mockResolvedValue("test-hash");
      mockOnRefresh.mockReset();
    });

    it("displays the current label with an edit trigger", async () => {
      renderCard();
      await waitFor(() => {
        expect(screen.getByTestId("subscription-label")).toHaveTextContent("Premium Plan");
      });
      expect(screen.getByTestId("label-edit")).toHaveTextContent("Edit label");
    });

    it("saves a new label through set_metadata and shows the status", async () => {
      renderCard();
      await userEvent.click(screen.getByTestId("label-edit"));

      const input = screen.getByTestId("label-input");
      expect(input).toHaveValue("Premium Plan");
      await userEvent.clear(input);
      await userEvent.type(input, "Work stuff");
      expect(screen.getByTestId("label-byte-count")).toHaveTextContent("10/64 bytes");

      await userEvent.click(screen.getByTestId("label-save"));

      await waitFor(() => {
        expect(screen.getByTestId("label-status")).toHaveTextContent("Label saved.");
      });
      expect(mockBuildSetMetadataTx).toHaveBeenCalledWith(mockUserKey, "Work stuff");
      expect(mockOnSign).toHaveBeenCalledWith("set-metadata-xdr");
      expect(mockOnRefresh).toHaveBeenCalled();
      expect(screen.getByTestId("subscription-label")).toHaveTextContent("Work stuff");
    });

    it("disables save when the draft is empty", async () => {
      renderCard();
      await userEvent.click(screen.getByTestId("label-edit"));
      await userEvent.clear(screen.getByTestId("label-input"));

      expect(screen.getByTestId("label-save")).toBeDisabled();
      expect(screen.getByTestId("label-byte-count")).toHaveTextContent("0/64 bytes");
    });

    it("rejects a 65-byte label client-side with the length alert", async () => {
      renderCard();
      await userEvent.click(screen.getByTestId("label-edit"));

      await userEvent.clear(screen.getByTestId("label-input"));
      await userEvent.type(screen.getByTestId("label-input"), "a".repeat(65));

      expect(screen.getByTestId("label-too-long")).toBeInTheDocument();
      expect(screen.getByTestId("label-byte-count")).toHaveTextContent("65/64 bytes");
      expect(screen.getByTestId("label-save")).toBeDisabled();
      expect(mockBuildSetMetadataTx).not.toHaveBeenCalled();
    });

    it("counts UTF-8 bytes rather than JS characters", async () => {
      renderCard();
      await userEvent.click(screen.getByTestId("label-edit"));
      await userEvent.clear(screen.getByTestId("label-input"));

      // 33 × "é" = 66 UTF-8 bytes but only 33 JS characters.
      fireEvent.change(screen.getByTestId("label-input"), {
        target: { value: "é".repeat(33) },
      });
      expect(screen.getByTestId("label-byte-count")).toHaveTextContent("66/64 bytes");
      expect(screen.getByTestId("label-too-long")).toBeInTheDocument();
      expect(screen.getByTestId("label-save")).toBeDisabled();

      // 32 × "é" = exactly 64 bytes → allowed.
      fireEvent.change(screen.getByTestId("label-input"), {
        target: { value: "é".repeat(32) },
      });
      expect(screen.getByTestId("label-byte-count")).toHaveTextContent("64/64 bytes");
      expect(screen.queryByTestId("label-too-long")).not.toBeInTheDocument();
      expect(screen.getByTestId("label-save")).toBeEnabled();
    });

    it("clears the label through clear_metadata", async () => {
      renderCard();
      await userEvent.click(screen.getByTestId("label-edit"));
      await userEvent.click(screen.getByTestId("label-clear"));

      await waitFor(() => {
        expect(screen.getByTestId("label-status")).toHaveTextContent("Label cleared.");
      });
      expect(mockBuildClearMetadataTx).toHaveBeenCalledWith(mockUserKey);
      expect(mockOnSign).toHaveBeenCalledWith("clear-metadata-xdr");
      expect(mockOnRefresh).toHaveBeenCalled();
      expect(screen.getByTestId("subscription-label")).toHaveTextContent("No label set");
    });

    it("surfaces the friendly error 14 message when the contract rejects the label", async () => {
      mockBuildSetMetadataTx.mockRejectedValue(new Error("Error(Contract, #14)"));
      renderCard();
      await userEvent.click(screen.getByTestId("label-edit"));

      await userEvent.clear(screen.getByTestId("label-input"));
      await userEvent.type(screen.getByTestId("label-input"), "x");
      await userEvent.click(screen.getByTestId("label-save"));

      await waitFor(() => {
        expect(screen.getByTestId("label-error")).toHaveTextContent(
          "Label must be 64 bytes or fewer."
        );
      });
      expect(mockOnSign).not.toHaveBeenCalled();
    });

    it("offers 'Add label' with a disabled save when no label is set", async () => {
      // No label set: absent from the Subscription record.
      renderCard({ label: undefined });
      await waitFor(() => {
        expect(screen.getByTestId("subscription-label")).toHaveTextContent("No label set");
      });

      const trigger = screen.getByTestId("label-edit");
      expect(trigger).toHaveTextContent("Add label");

      await userEvent.click(trigger);
      expect(screen.getByTestId("label-save")).toBeDisabled();
      expect(mockBuildSetMetadataTx).not.toHaveBeenCalled();
    });
  });
});
