import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ConnectWallet from "../components/ConnectWallet";

const adapterMocks = vi.hoisted(() => ({
  phantom: vi.fn(async () => ({ adapter: "phantom" })),
  solflare: vi.fn(async () => ({ adapter: "solflare" })),
  walletConnect: vi.fn(async () => ({ adapter: "walletconnect" })),
}));

vi.mock("../wallet/adapters/phantom", () => ({
  loadPhantomAdapter: adapterMocks.phantom,
}));

vi.mock("../wallet/adapters/solflare", () => ({
  loadSolflareAdapter: adapterMocks.solflare,
}));

vi.mock("../wallet/adapters/walletconnect", () => ({
  loadWalletConnectAdapter: adapterMocks.walletConnect,
}));

describe("ConnectWallet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts a connection and shows the loading state", async () => {
    const onConnect = vi.fn();
    const { rerender } = render(<ConnectWallet onConnect={onConnect} error={null} />);

    fireEvent.click(screen.getByRole("button", { name: "Connect Wallet" }));
    await waitFor(() => expect(onConnect).toHaveBeenCalledOnce());

    rerender(<ConnectWallet onConnect={onConnect} error={null} loading />);
    expect(screen.getByRole("button", { name: "Connecting…" })).toBeDisabled();
  });

  it("renders a connection error accessibly", () => {
    render(<ConnectWallet onConnect={vi.fn()} error="Wallet not found" />);
    expect(screen.getByText("Wallet not found")).toHaveClass("text-danger");
  });

  it("loads only the selected wallet adapter", async () => {
    const onConnect = vi.fn();
    render(<ConnectWallet onConnect={onConnect} error={null} />);

    fireEvent.click(screen.getByRole("button", { name: "Connect Wallet" }));

    const phantomOption = await screen.findByRole("button", { name: /phantom/i });
    fireEvent.click(phantomOption);

    await waitFor(() => expect(adapterMocks.phantom).toHaveBeenCalledOnce());
    expect(adapterMocks.solflare).not.toHaveBeenCalled();
    expect(adapterMocks.walletConnect).not.toHaveBeenCalled();
  });
});