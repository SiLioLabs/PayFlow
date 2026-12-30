import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const buildSet = vi.fn();
const buildClear = vi.fn();
vi.mock("../stellar", () => ({
  buildSetMetadataTx: (...a: unknown[]) => buildSet(...a),
  buildClearMetadataTx: (...a: unknown[]) => buildClear(...a),
}));

import SubscriptionLabelEditor, { labelByteLength } from "../components/SubscriptionLabelEditor";

const USER = "GUSER";

function setup(label?: string) {
  const onSign = vi.fn().mockResolvedValue("HASH");
  const onChanged = vi.fn();
  render(<SubscriptionLabelEditor userKey={USER} label={label} onSign={onSign} onChanged={onChanged} />);
  return { onSign, onChanged };
}

describe("SubscriptionLabelEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    buildSet.mockResolvedValue("SET_XDR");
    buildClear.mockResolvedValue("CLEAR_XDR");
  });

  it("measures labels in UTF-8 bytes, the unit the contract limits", () => {
    expect(labelByteLength("abc")).toBe(3);
    expect(labelByteLength("é")).toBe(2);
    expect(labelByteLength("😀")).toBe(4);
  });

  it("saves a trimmed label and notifies the caller", async () => {
    const { onSign, onChanged } = setup();
    fireEvent.click(screen.getByTestId("label-edit"));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "  Pro plan  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSign).toHaveBeenCalledWith("SET_XDR"));
    expect(buildSet).toHaveBeenCalledWith(USER, "Pro plan");
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  it("blocks labels over 64 bytes before building a transaction", () => {
    setup();
    fireEvent.click(screen.getByTestId("label-edit"));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "x".repeat(65) } });
    expect(screen.getByRole("alert").textContent).toContain("too long");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(buildSet).not.toHaveBeenCalled();
  });

  it("counts multi-byte characters toward the limit", () => {
    setup();
    fireEvent.click(screen.getByTestId("label-edit"));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "😀".repeat(17) } }); // 68 bytes
    expect(screen.getByTestId("label-hint").textContent).toContain("68/64");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("removes an existing label", async () => {
    const { onSign, onChanged } = setup("Old name");
    fireEvent.click(screen.getByTestId("label-edit"));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(onSign).toHaveBeenCalledWith("CLEAR_XDR"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("shows a readable error and stays open when signing fails", async () => {
    const { onChanged } = setup();
    const onSign = vi.fn().mockRejectedValue(new Error("User declined"));
    render(<SubscriptionLabelEditor userKey={USER} onSign={onSign} onChanged={onChanged} />);
    fireEvent.click(screen.getAllByTestId("label-edit")[1]);
    fireEvent.change(screen.getAllByLabelText("Label")[0], { target: { value: "Name" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
    await waitFor(() => expect(screen.getByTestId("label-error").textContent).toContain("declined"));
    expect(onChanged).not.toHaveBeenCalled();
  });
});
