import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import SubscriptionActions from "../components/SubscriptionActions";

function renderActions(overrides: Partial<React.ComponentProps<typeof SubscriptionActions>> = {}) {
  const props: React.ComponentProps<typeof SubscriptionActions> = {
    active: true,
    paused: false,
    healthUnhealthy: false,
    pausePending: false,
    pauseUntilPending: false,
    resumePending: false,
    cancelLoading: false,
    onPause: vi.fn().mockResolvedValue(true),
    onResume: vi.fn(),
    onCancel: vi.fn().mockResolvedValue(true),
    onSkipCharge: vi.fn().mockResolvedValue(true),
    onTransfer: vi.fn(),
    ...overrides,
  };
  render(<SubscriptionActions {...props} />);
  return props;
}

describe("skip next charge action", () => {
  it("opens a confirmation dialog and skips only after confirming", async () => {
    const props = renderActions();
    fireEvent.click(screen.getByRole("button", { name: "Skip next charge" }));
    expect(screen.getByTestId("skip-charge-dialog")).toBeTruthy();
    expect(props.onSkipCharge).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Skip charge" }));
    await waitFor(() => expect(props.onSkipCharge).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId("skip-charge-dialog")).toBeNull());
  });

  it("keeps the dialog open when the transaction fails", async () => {
    renderActions({ onSkipCharge: vi.fn().mockResolvedValue(false) });
    fireEvent.click(screen.getByRole("button", { name: "Skip next charge" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip charge" }));
    await waitFor(() => expect(screen.getByTestId("skip-charge-dialog")).toBeTruthy());
  });

  it("can be dismissed without skipping", () => {
    const props = renderActions();
    fireEvent.click(screen.getByRole("button", { name: "Skip next charge" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep charge" }));
    expect(screen.queryByTestId("skip-charge-dialog")).toBeNull();
    expect(props.onSkipCharge).not.toHaveBeenCalled();
  });

  it("is hidden when no handler is supplied or the subscription is paused", () => {
    renderActions({ onSkipCharge: undefined });
    expect(screen.queryByRole("button", { name: "Skip next charge" })).toBeNull();
  });

  it("is not offered while the subscription is paused", () => {
    renderActions({ paused: true });
    expect(screen.queryByRole("button", { name: "Skip next charge" })).toBeNull();
  });
});
