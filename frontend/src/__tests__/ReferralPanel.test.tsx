import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

import ReferralPanel, {
  buildReferralUrl,
  getReferrerFromSearch,
} from "../components/ReferralPanel";
import {
  getMerchantFromSearch,
  hasSubscribeLinkParams,
  parseSubscribeLinkParams,
} from "../utils/subscribeLink";

const referralMocks = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  getReferralRewardBalance: vi.fn(),
  getSubscriptionToken: vi.fn(),
  buildWithdrawReferralRewardsTx: vi.fn(),
  submit: vi.fn(),
}));

vi.mock("../stellar", () => ({
  DEFAULT_TOKEN: "CDEFAULTTOKEN",
  fetchEvents: (...args: unknown[]) => referralMocks.fetchEvents(...args),
  getReferralRewardBalance: (...args: unknown[]) => referralMocks.getReferralRewardBalance(...args),
  getSubscriptionToken: (...args: unknown[]) => referralMocks.getSubscriptionToken(...args),
  buildWithdrawReferralRewardsTx: (...args: unknown[]) =>
    referralMocks.buildWithdrawReferralRewardsTx(...args),
}));

vi.mock("../hooks/useTransaction", () => ({
  useTransaction: () => ({ status: "idle", hash: null, error: null, submit: referralMocks.submit }),
}));

vi.mock("../hooks/useAmountDisplay", () => ({
  useAmountDisplay: () => ({ displayCurrentAmount: (value: bigint) => `${value} stroops` }),
}));

vi.mock("../components/ConfirmModal", () => ({
  default: ({ message, onConfirm, onCancel }: {
    message: string;
    onConfirm: () => void;
    onCancel: () => void;
  }) => (
    <div role="dialog" aria-label="Confirm referral withdrawal">
      <p>{message}</p>
      <button onClick={onConfirm}>Confirm withdrawal</button>
      <button onClick={onCancel}>Cancel withdrawal</button>
    </div>
  ),
}));

// Mock useClipboard so copy tests don't need real clipboard API
vi.mock("../hooks/useClipboard", () => ({
  useClipboard: () => ({
    copied: false,
    error: null,
    copy: vi.fn(),
  }),
}));

const TEST_PUBLIC_KEY = "GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ";
const TEST_MERCHANT = "GARWT7ZMBP23JGTISGFVDSX55SC3LMAAD5PSFBYTS3EDTMDNY4XHW3SZ";
const VALID_REFERRER = "GDBD3A73O4IRLQMJTPFBPRHTR5T4S6B4XPCPAEKY4LHWE7U7NSBH3ODR";

// ── Pure helper unit tests ─────────────────────────────────────────────────────

describe("buildReferralUrl", () => {
  it("generates the correct referral URL with default base", () => {
    const url = buildReferralUrl(TEST_PUBLIC_KEY, "https://app.payflow.io");
    expect(url).toBe(`https://app.payflow.io/?ref=${TEST_PUBLIC_KEY}`);
  });

  it("generates referral URL with custom base URL", () => {
    const url = buildReferralUrl(TEST_PUBLIC_KEY, "https://staging.payflow.io");
    expect(url).toBe(`https://staging.payflow.io/?ref=${TEST_PUBLIC_KEY}`);
  });

  it("generates referral URL with trailing slash on base", () => {
    const url = buildReferralUrl(TEST_PUBLIC_KEY, "https://app.payflow.io/");
    expect(url).toBe(`https://app.payflow.io//?ref=${TEST_PUBLIC_KEY}`);
  });
});

describe("getReferrerFromSearch", () => {
  it("returns the ref param value when present", () => {
    expect(getReferrerFromSearch(`?ref=${TEST_PUBLIC_KEY}`)).toBe(TEST_PUBLIC_KEY);
  });

  it("returns null when ref param is absent", () => {
    expect(getReferrerFromSearch("?merchant=GABC")).toBeNull();
  });

  it("returns null when ref param is empty string", () => {
    expect(getReferrerFromSearch("?ref=")).toBeNull();
  });

  it("returns null for empty search string", () => {
    expect(getReferrerFromSearch("")).toBeNull();
  });

  it("trims whitespace from ref param value", () => {
    expect(getReferrerFromSearch(`?ref=%20${TEST_PUBLIC_KEY}%20`)).toBe(TEST_PUBLIC_KEY);
  });
});

// ── ReferralPanel component tests ─────────────────────────────────────────────

describe("ReferralPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    referralMocks.fetchEvents.mockResolvedValue({ events: [] });
    referralMocks.getSubscriptionToken.mockResolvedValue(null);
    referralMocks.getReferralRewardBalance.mockResolvedValue(0n);
    referralMocks.buildWithdrawReferralRewardsTx.mockResolvedValue("withdraw-xdr");
    referralMocks.submit.mockImplementation(async (build: () => Promise<string>) => build());
    // Reset location search
    Object.defineProperty(window, "location", {
      writable: true,
      value: { ...window.location, search: "" },
    });
  });

  it("renders the referral panel section", () => {
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);
    expect(screen.getByRole("region", { name: /referral program/i })).toBeInTheDocument();
  });

  it("shows placeholder text when wallet is not connected (publicKey null)", () => {
    render(<ReferralPanel publicKey={null} />);
    expect(screen.getByTestId("referral-code")).toHaveTextContent(
      "Connect wallet to see your referral code"
    );
  });

  it("displays the connected wallet address as the referral code", () => {
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);
    expect(screen.getByTestId("referral-code")).toHaveTextContent(TEST_PUBLIC_KEY);
  });

  it("displays the correct share link with the wallet address", () => {
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);
    const link = screen.getByTestId("referral-link");
    expect(link).toHaveTextContent(`/?ref=${TEST_PUBLIC_KEY}`);
  });

  it("renders copy buttons for address and share link when connected", () => {
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);
    const copyBtns = screen.getAllByRole("button", { name: /copy/i });
    // At least 2 copy buttons: one for address, one for share link
    expect(copyBtns.length).toBeGreaterThanOrEqual(2);
  });

  it("does not render copy buttons when wallet not connected", () => {
    render(<ReferralPanel publicKey={null} />);
    expect(screen.queryAllByRole("button", { name: /copy/i })).toHaveLength(0);
  });

  it("shows referred count of 0 when no events returned", async () => {
    referralMocks.fetchEvents.mockResolvedValue({ events: [] });
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    await waitFor(() => {
      expect(screen.getByTestId("referred-count")).toHaveTextContent("0");
    });
  });

  it("shows correct referred count based on unique referral events", async () => {
    referralMocks.fetchEvents.mockResolvedValue({
      events: [
        {
          address: "GABC111",
          eventName: "referred",
          data: {},
          ledger: 1,
          timestamp: "",
          txHash: "tx1",
        },
        {
          address: "GDEF222",
          eventName: "referred",
          data: {},
          ledger: 2,
          timestamp: "",
          txHash: "tx2",
        },
        {
          address: "GABC111",
          eventName: "referred",
          data: {},
          ledger: 3,
          timestamp: "",
          txHash: "tx3",
        }, // duplicate
      ],
    });

    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    await waitFor(() => {
      // 2 unique addresses despite 3 events
      expect(screen.getByTestId("referred-count")).toHaveTextContent("2");
    });
  });

  it("shows '—' when fetchEvents fails (RPC error)", async () => {
    referralMocks.fetchEvents.mockRejectedValue(new Error("RPC timeout"));
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    await waitFor(() => {
      expect(screen.getByTestId("referred-count")).toHaveTextContent("—");
    });
  });

  it("calls fetchEvents with 'referred' event name and user address", async () => {
    referralMocks.fetchEvents.mockResolvedValue({ events: [] });
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    await waitFor(() => {
      expect(referralMocks.fetchEvents).toHaveBeenCalledWith("referred", TEST_PUBLIC_KEY);
    });
  });

  it("does not call fetchEvents when publicKey is null", () => {
    render(<ReferralPanel publicKey={null} />);
    expect(referralMocks.fetchEvents).not.toHaveBeenCalled();
  });

  it("shows self-referral warning when ?ref= matches connected wallet", async () => {
    Object.defineProperty(window, "location", {
      writable: true,
      value: { ...window.location, search: `?ref=${TEST_PUBLIC_KEY}` },
    });

    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    expect(screen.getByTestId("self-referral-warning")).toBeInTheDocument();
    expect(screen.getByTestId("self-referral-warning")).toHaveTextContent(/cannot refer yourself/i);
  });

  it("does not show self-referral warning when ?ref= is a different address", async () => {
    const otherAddress = "GBVKI23OQZCANDASZ2N4YXD5PQNGNIDPZAOBVDQFTQRGNFGFKQ3HYX2";
    Object.defineProperty(window, "location", {
      writable: true,
      value: { ...window.location, search: `?ref=${otherAddress}` },
    });

    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);
    expect(screen.queryByTestId("self-referral-warning")).not.toBeInTheDocument();
  });

  it("has accessible aria-label on the referred count element", async () => {
    referralMocks.fetchEvents.mockResolvedValue({
      events: [
        {
          address: "GABC111",
          eventName: "referred",
          data: {},
          ledger: 1,
          timestamp: "",
          txHash: "tx1",
        },
      ],
    });
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    await waitFor(() => {
      expect(screen.getByTestId("referred-count")).toHaveAttribute(
        "aria-label",
        "1 users referred"
      );
    });
  });

  it("displays a zero token balance and disables withdrawal when no rewards are available", async () => {
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    expect(await screen.findByText("0 stroops")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /withdraw referral rewards/i })).toBeDisabled();
    expect(referralMocks.getReferralRewardBalance).toHaveBeenCalledWith(
      TEST_PUBLIC_KEY,
      "CDEFAULTTOKEN"
    );
  });

  it("shows a useful error when a reward balance read fails", async () => {
    referralMocks.getReferralRewardBalance.mockRejectedValueOnce(new Error("RPC unavailable"));
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/RPC unavailable/i);
    expect(screen.queryByText("0 stroops")).not.toBeInTheDocument();
  });

  it("displays separate balances for the default and referred subscription tokens", async () => {
    referralMocks.fetchEvents.mockResolvedValue({ events: [{ address: "GREFEREE" }] });
    referralMocks.getSubscriptionToken.mockResolvedValue("CTOKEN1234567890");
    referralMocks.getReferralRewardBalance
      .mockResolvedValueOnce(500n)
      .mockResolvedValueOnce(1_000n);

    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);

    expect(await screen.findByText("500 stroops")).toBeInTheDocument();
    expect(screen.getByText("1000 stroops")).toBeInTheDocument();
    expect(referralMocks.getReferralRewardBalance).toHaveBeenCalledWith(
      TEST_PUBLIC_KEY,
      "CDEFAULTTOKEN"
    );
    expect(referralMocks.getReferralRewardBalance).toHaveBeenCalledWith(
      TEST_PUBLIC_KEY,
      "CTOKEN1234567890"
    );
  });

  it("confirms a withdrawal and surfaces transaction failures", async () => {
    referralMocks.fetchEvents.mockResolvedValue({ events: [{ address: "GREFEREE" }] });
    referralMocks.getSubscriptionToken.mockResolvedValue("CTOKEN1234567890");
    referralMocks.getReferralRewardBalance.mockResolvedValue(2_500_000n);
    referralMocks.submit.mockRejectedValueOnce(new Error("wallet rejected"));

    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);
    fireEvent.click(await screen.findByRole("button", { name: /withdraw referral rewards/i }));
    expect(screen.getByRole("dialog", { name: /confirm referral withdrawal/i })).toHaveTextContent(
      /withdraw 2500000 stroops/i
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdrawal" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/wallet rejected/i);
    expect(referralMocks.submit).toHaveBeenCalledWith(expect.any(Function), "Withdraw referral rewards");
  });
});

// ── SubscribeForm ?ref= pre-fill tests ────────────────────────────────────────

describe("SubscribeForm referrer pre-fill", () => {
  // We test getReferrerFromSearch directly since SubscribeForm uses it
  it("reads ?ref= from URL and returns it when valid", () => {
    const result = getReferrerFromSearch(`?ref=${TEST_PUBLIC_KEY}&other=foo`);
    expect(result).toBe(TEST_PUBLIC_KEY);
  });

  it("returns null when ?ref= is missing entirely", () => {
    const result = getReferrerFromSearch("?merchant=GABC");
    expect(result).toBeNull();
  });

  it("returns null when search string is empty", () => {
    expect(getReferrerFromSearch("")).toBeNull();
  });

  it("returns null when ref value is only whitespace", () => {
    expect(getReferrerFromSearch("?ref=%20%20")).toBeNull();
  });
});

describe("referral share links", () => {
  it("appends the merchant parameter when provided", () => {
    expect(
      buildReferralUrl(TEST_PUBLIC_KEY, "https://app.payflow.io", TEST_MERCHANT)
    ).toBe(`https://app.payflow.io/?ref=${TEST_PUBLIC_KEY}&merchant=${TEST_MERCHANT}`);
  });

  it("renders a share link that pre-fills the merchant", () => {
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} merchant={TEST_MERCHANT} />);
    expect(screen.getByTestId("referral-link")).toHaveAttribute(
      "href",
      `https://app.payflow.io/?ref=${TEST_PUBLIC_KEY}&merchant=${TEST_MERCHANT}`
    );
  });

  it("shows self-referral warning when ?ref= matches the connected wallet", () => {
    Object.defineProperty(window, "location", {
      writable: true,
      value: { ...window.location, search: `?ref=${TEST_PUBLIC_KEY}` },
    });
    render(<ReferralPanel publicKey={TEST_PUBLIC_KEY} />);
    expect(screen.getByTestId("self-referral-warning")).toHaveTextContent(/cannot refer yourself/i);
  });
});

describe("subscribe link parsing", () => {
  it("reads valid ref and merchant parameters", () => {
    const search = `?ref=${VALID_REFERRER}&merchant=${TEST_MERCHANT}`;
    expect(getReferrerFromSearch(search)).toBe(VALID_REFERRER);
    expect(getMerchantFromSearch(search)).toBe(TEST_MERCHANT);
    expect(hasSubscribeLinkParams(search)).toBe(true);
    expect(hasSubscribeLinkParams("")).toBe(false);
    expect(parseSubscribeLinkParams(search, "GOTHER")).toEqual({
      referrer: VALID_REFERRER,
      merchant: TEST_MERCHANT,
      selfReferral: false,
      notices: [],
    });
  });

  it("flags a self-referral so the form can block error 11", () => {
    const parsed = parseSubscribeLinkParams(`?ref=${TEST_PUBLIC_KEY}`, TEST_PUBLIC_KEY);
    expect(parsed.selfReferral).toBe(true);
    expect(parsed.notices.join(" ")).toMatch(/cannot refer yourself/i);
  });

  it("ignores invalid addresses with notices", () => {
    const parsed = parseSubscribeLinkParams("?ref=not-an-address&merchant=also-invalid");
    expect(parsed.referrer).toBeNull();
    expect(parsed.merchant).toBeNull();
    expect(parsed.notices.join(" ")).toMatch(/ignored invalid referral address/i);
    expect(parsed.notices.join(" ")).toMatch(/ignored invalid merchant address/i);
  });
});
