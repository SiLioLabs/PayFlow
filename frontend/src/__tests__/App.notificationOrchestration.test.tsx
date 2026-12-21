import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import NotificationCenter from "../components/NotificationCenter";
import type { Notification } from "../hooks/useToast";

// Mock Stellar BEFORE importing App — useNetworkStatus imports NETWORK_PASSPHRASE
// from here at module load time, so the real @stellar/stellar-sdk must not load.
vi.mock("../stellar", () => ({
  NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  RPC_URL: "https://soroban-testnet.stellar.org",
  CONTRACT_ID: "",
  TOKEN_CONTRACT_ID: "",
  server: { sendTransaction: vi.fn() },
  getContractAdmin: vi.fn().mockResolvedValue(null),
}));

// Mock useWallet so wallet-connected state is controllable per test.
vi.mock("../hooks/useWallet", () => ({
  AVAILABLE_WALLETS: [],
  useWallet: vi.fn(() => ({
    publicKey: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    signAndSubmit: vi.fn(),
    error: null,
    connecting: false,
    ready: true,
    activeAdapter: null,
  })),
}));

// Mock useAdmin — irrelevant to notification/pause orchestration.
vi.mock("../hooks/useAdmin", () => ({
  useAdmin: vi.fn(() => ({
    isAdmin: false,
    adminAddress: null,
    loading: false,
    error: null,
    refresh: vi.fn(),
  })),
}));

// Mock useContractId — we need gatePassed=true so Dashboard receives isPaused correctly.
vi.mock("../hooks/useContractId", () => ({
  useContractId: vi.fn(() => ({
    contractId: "CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526",
    valid: true,
    error: null,
  })),
}));

// Mock useContractPaused — the single source of truth this test suite exercises.
vi.mock("../hooks/useContractPaused", () => ({
  useContractPaused: vi.fn(() => ({ isPaused: false, status: "active", loading: false })),
}));

// Mock heavy child components so this suite stays focused on App-level wiring.
vi.mock("../components/SubscribeForm", () => ({
  default: () => <div data-testid="subscribe-form" />,
}));
vi.mock("../pages/AdminDashboard", () => ({
  default: () => <div data-testid="admin-dashboard" />,
}));
vi.mock("../components/Dashboard", () => ({
  default: (props: { isPaused?: boolean; userKey?: string }) => (
    <div
      data-testid="dashboard"
      data-is-paused={String(props.isPaused)}
      data-user-key={props.userKey}
    />
  ),
}));
vi.mock("../components/MerchantDashboard", () => ({
  default: (props: { isPaused?: boolean }) => (
    <div data-testid="merchant-dashboard" data-is-paused={String(props.isPaused)} />
  ),
}));

// WalletBar renders NotificationCenter internally in the real app; mock it
// down to that same wiring so we can verify App -> WalletBar -> NotificationCenter
// prop flow without pulling in WalletBar's heavier deps (balance/network badges).
vi.mock("../components/WalletBar", () => {
  return {
    default: (props: {
      publicKey: string;
      onDisconnect: () => void;
      notifications?: Notification[];
      unreadCount?: number;
      onMarkAllRead?: () => void;
      onClearNotifications?: () => void;
    }) => {
      return (
        <div data-testid="wallet-bar">
          <span>{props.publicKey}</span>
          <NotificationCenter
            notifications={props.notifications ?? []}
            unreadCount={props.unreadCount ?? 0}
            onMarkAllRead={props.onMarkAllRead ?? (() => {})}
            onClearAll={props.onClearNotifications ?? (() => {})}
          />
          <button onClick={props.onDisconnect}>Disconnect</button>
        </div>
      );
    },
  };
});

import App from "../App";
import { useWallet } from "../hooks/useWallet";
import { useContractPaused } from "../hooks/useContractPaused";

function mockWallet(publicKey: string | null) {
  (useWallet as ReturnType<typeof vi.fn>).mockReturnValue({
    publicKey,
    connect: vi.fn(),
    disconnect: vi.fn(),
    signAndSubmit: vi.fn(),
    error: null,
    connecting: false,
    ready: true,
    activeAdapter: publicKey ? { id: "freighter", name: "Freighter", icon: "🚢" } : null,
  });
}

function mockPaused(isPaused: boolean) {
  const status = isPaused ? "paused" : "active";
  (useContractPaused as ReturnType<typeof vi.fn>).mockReturnValue({
    isPaused,
    status,
    loading: false,
  });
}

function renderApp(initialEntries: string[] = ["/"]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <App />
    </MemoryRouter>
  );
}

describe("App — notification priority orchestration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWallet(null);
    mockPaused(false);
  });

  it("renders the contract pause banner when the contract is paused", () => {
    mockPaused(true);
    renderApp();
    const banner = screen.getByTestId("contract-pause-banner");
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveAttribute("role", "alert");
  });

  it("does not render the contract pause banner when the contract is not paused", () => {
    mockPaused(false);
    renderApp();
    expect(screen.queryByTestId("contract-pause-banner")).not.toBeInTheDocument();
  });

  it("renders the pause banner before any other app content in the DOM", () => {
    mockPaused(true);
    mockWallet("GABCDEF1234567890");
    renderApp();
    const banner = screen.getByTestId("contract-pause-banner");
    const walletBar = screen.getByTestId("wallet-bar");
    // compareDocumentPosition: banner precedes walletBar in document order.
    const position = banner.compareDocumentPosition(walletBar);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("threads gatePassed state down to Dashboard as isPaused", () => {
    mockPaused(false);
    mockWallet("GABCDEF1234567890");
    renderApp();
    // Dashboard receives isPaused={!gatePassed}. With valid contractId and matching network,
    // gatePassed=true so Dashboard gets isPaused=false.
    expect(screen.getByTestId("dashboard")).toHaveAttribute("data-is-paused", "false");
  });

  it("threads isPaused down to MerchantDashboard", async () => {
    mockPaused(true);
    mockWallet("GABCDEF1234567890");
    renderApp();
    // Dashboard is the default route; navigate to Merchant to render MerchantDashboard.
    fireEvent.click(screen.getByRole("tab", { name: "Merchant" }));
    await waitFor(() => {
      expect(screen.getByTestId("merchant-dashboard")).toHaveAttribute("data-is-paused", "true");
    });
  });

  it("mounts NotificationCenter (bell trigger) once a wallet is connected", () => {
    mockWallet("GABCDEF1234567890");
    renderApp();
    expect(screen.getByTestId("notification-bell")).toBeInTheDocument();
  });

  it("does not render NotificationCenter before a wallet is connected", () => {
    mockWallet(null);
    renderApp();
    expect(screen.queryByTestId("notification-bell")).not.toBeInTheDocument();
  });

  it("passes a switched wallet account to the dashboard without a page refresh", () => {
    mockWallet("GACCOUNT_ONE");
    const { rerender } = renderApp();
    expect(screen.getByTestId("dashboard")).toHaveAttribute("data-user-key", "GACCOUNT_ONE");

    mockWallet("GACCOUNT_TWO");
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );
    expect(screen.getByTestId("dashboard")).toHaveAttribute("data-user-key", "GACCOUNT_TWO");
  });
});
