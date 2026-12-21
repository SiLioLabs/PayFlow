import { test, expect } from "@playwright/test";
import { injectFakeWallet, TEST_USER_KEY, TEST_MERCHANT_KEY } from "./wallet-mock";
import { mockSorobanRpc, MockSubscriptionState } from "./rpc-mock";

test.describe("Browser-Level End-to-End User Flows", () => {
  let subscriptionState: MockSubscriptionState;

  test.beforeEach(async ({ page }) => {
    subscriptionState = {
      hasSubscription: false,
      isPaused: false,
      merchant: TEST_MERCHANT_KEY,
      amount: "10000000",
      interval: 86400,
    };

    // Inject fake window.freighter wallet adapter before navigation
    await injectFakeWallet(page, TEST_USER_KEY);

    // Mock Soroban JSON-RPC and Horizon API calls
    await mockSorobanRpc(page, subscriptionState);
  });

  test("1. Connect Wallet flow", async ({ page }) => {
    await page.goto("/");

    // Verify initial connect prompt
    const connectBtn = page.getByRole("button", { name: /connect wallet/i });
    await expect(connectBtn).toBeVisible();

    // Click connect to open wallet selector
    await connectBtn.click();

    // Modal should appear
    const modal = page.getByRole("dialog");
    await expect(modal).toBeVisible();
    await expect(page.getByText("Select a wallet to connect to PayFlow.")).toBeVisible();

    // Choose Freighter option
    const freighterOption = page.getByTestId("wallet-option-freighter");
    await expect(freighterOption).toBeVisible();
    await freighterOption.click();

    // Wallet modal closes and wallet bar shows connected status
    await expect(modal).not.toBeVisible();
    await expect(page.getByRole("navigation", { name: /main navigation/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Dashboard" })).toBeVisible();
  });

  test("2. Subscribe flow", async ({ page }) => {
    await page.goto("/");

    // Connect wallet
    await page.getByRole("button", { name: /connect wallet/i }).click();
    await page.getByTestId("wallet-option-freighter").click();

    // Navigate to Subscribe tab
    const subscribeTab = page.getByRole("tab", { name: "Subscribe" });
    await subscribeTab.click();
    await expect(subscribeTab).toHaveAttribute("aria-selected", "true");

    // Fill in subscription parameters
    const merchantInput = page.getByTestId("merchant-input");
    await merchantInput.fill(TEST_MERCHANT_KEY);

    const amountInput = page.getByTestId("amount-input");
    await amountInput.fill("10");

    // Submit subscription
    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    // After successful subscription creation, transitions to Dashboard or shows active state
    await expect(page.getByRole("tab", { name: "Dashboard" })).toBeVisible();
  });

  test("3. Pause Subscription flow", async ({ page }) => {
    subscriptionState.hasSubscription = true;
    subscriptionState.isPaused = false;

    await page.goto("/");

    // Connect wallet
    await page.getByRole("button", { name: /connect wallet/i }).click();
    await page.getByTestId("wallet-option-freighter").click();

    // If subscription is active on Dashboard, Pause button is available
    const pauseBtn = page.getByRole("button", { name: /pause subscription/i });
    if (await pauseBtn.isVisible()) {
      await pauseBtn.click();

      // Pause modal should appear
      const pauseModal = page.getByTestId("pause-dialog");
      await expect(pauseModal).toBeVisible();
      await expect(page.getByText("Pause subscription?")).toBeVisible();

      // Confirm pause
      const confirmPauseBtn = pauseModal.getByRole("button", { name: /^pause$/i });
      await confirmPauseBtn.click();
    }
  });

  test("4. Cancel Subscription flow", async ({ page }) => {
    subscriptionState.hasSubscription = true;
    subscriptionState.isPaused = false;

    await page.goto("/");

    // Connect wallet
    await page.getByRole("button", { name: /connect wallet/i }).click();
    await page.getByTestId("wallet-option-freighter").click();

    // If subscription is active on Dashboard, Cancel button is available
    const cancelBtn = page.getByRole("button", { name: /cancel subscription/i });
    if (await cancelBtn.isVisible()) {
      await cancelBtn.click();

      // Cancel modal should appear
      const cancelModal = page.getByTestId("cancel-dialog");
      await expect(cancelModal).toBeVisible();
      await expect(page.getByText("Cancel subscription?")).toBeVisible();

      // Confirm cancel
      const confirmCancelBtn = cancelModal.getByRole("button", { name: /confirm cancel/i });
      await confirmCancelBtn.click();
    }
  });

  test("5. Pause and Resume Subscription flow", async ({ page }) => {
    subscriptionState.hasSubscription = true;
    subscriptionState.isPaused = false;

    await page.goto("/");

    // Connect wallet
    await page.getByRole("button", { name: /connect wallet/i }).click();
    await page.getByTestId("wallet-option-freighter").click();

    // Pause the active subscription
    const pauseBtn = page.getByRole("button", { name: /pause subscription/i });
    await expect(pauseBtn).toBeVisible();
    await pauseBtn.click();

    const pauseModal = page.getByTestId("pause-dialog");
    await expect(pauseModal).toBeVisible();
    await expect(page.getByText("Pause subscription?")).toBeVisible();

    await pauseModal.getByRole("button", { name: /^pause$/i }).click();
    await expect(pauseModal).not.toBeVisible();

    // Paused state is reflected in the UI
    await expect(page.getByText(/paused/i).first()).toBeVisible();

    // Resume the subscription
    const resumeBtn = page.getByRole("button", { name: /resume subscription/i });
    await expect(resumeBtn).toBeVisible();
    await resumeBtn.click();

    const resumeModal = page.getByTestId("resume-dialog");
    await expect(resumeModal).toBeVisible();
    await resumeModal.getByRole("button", { name: /^resume$/i }).click();
    await expect(resumeModal).not.toBeVisible();

    // Active state is restored
    await expect(page.getByText(/active/i).first()).toBeVisible();
  });

  test("6. Cancel Subscription flow (deterministic)", async ({ page }) => {
    subscriptionState.hasSubscription = true;
    subscriptionState.isPaused = false;

    await page.goto("/");

    // Connect wallet
    await page.getByRole("button", { name: /connect wallet/i }).click();
    await page.getByTestId("wallet-option-freighter").click();

    // Cancel the active subscription
    const cancelBtn = page.getByRole("button", { name: /cancel subscription/i });
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();

    const cancelModal = page.getByTestId("cancel-dialog");
    await expect(cancelModal).toBeVisible();
    await expect(page.getByText("Cancel subscription?")).toBeVisible();

    await cancelModal.getByRole("button", { name: /confirm cancel/i }).click();
    await expect(cancelModal).not.toBeVisible();

    // Subscription is removed/cancelled
    await expect(page.getByText(/cancelled/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /cancel subscription/i })).not.toBeVisible();
  });

  test("7. Merchant dashboard view", async ({ page }) => {
    subscriptionState.hasSubscription = true;
    subscriptionState.isPaused = false;
    subscriptionState.merchant = TEST_MERCHANT_KEY;

    // Inject the merchant wallet instead of the subscriber wallet
    await injectFakeWallet(page, TEST_MERCHANT_KEY);
    await mockSorobanRpc(page, subscriptionState);

    await page.goto("/");

    // Connect wallet
    await page.getByRole("button", { name: /connect wallet/i }).click();
    await page.getByTestId("wallet-option-freighter").click();

    // Open the merchant dashboard
    const merchantTab = page.getByRole("tab", { name: /merchant/i });
    await expect(merchantTab).toBeVisible();
    await merchantTab.click();
    await expect(merchantTab).toHaveAttribute("aria-selected", "true");

    // Subscriber and earnings data from the mocked RPC is rendered
    await expect(page.getByTestId("merchant-dashboard")).toBeVisible();
    await expect(page.getByTestId("merchant-subscribers")).toBeVisible();
    await expect(page.getByTestId("merchant-earnings")).toBeVisible();
  });

  test("8. Pay-per-use flow", async ({ page }) => {
    subscriptionState.hasSubscription = false;

    await page.goto("/");

    // Connect wallet
    await page.getByRole("button", { name: /connect wallet/i }).click();
    await page.getByTestId("wallet-option-freighter").click();

    // Navigate to the pay-per-use flow
    const payPerUseTab = page.getByRole("tab", { name: /pay.per.use/i });
    await expect(payPerUseTab).toBeVisible();
    await payPerUseTab.click();
    await expect(payPerUseTab).toHaveAttribute("aria-selected", "true");

    // Fill in the one-off payment
    await page.getByTestId("pay-per-use-merchant").fill(TEST_MERCHANT_KEY);
    await page.getByTestId("pay-per-use-amount").fill("5");

    // Submit the payment
    const payBtn = page.getByRole("button", { name: /pay/i });
    await expect(payBtn).toBeEnabled();
    await payBtn.click();

    // Success state is shown
    await expect(page.getByText(/payment successful/i)).toBeVisible();
  });

  test("9. Admin fee proposal flow", async ({ page }) => {
    subscriptionState.hasSubscription = false;

    await page.goto("/");

    // Connect wallet as admin
    await page.getByRole("button", { name: /connect wallet/i }).click();
    await page.getByTestId("wallet-option-freighter").click();

    // Open the admin panel
    const adminTab = page.getByRole("tab", { name: /admin/i });
    await expect(adminTab).toBeVisible();
    await adminTab.click();
    await expect(adminTab).toHaveAttribute("aria-selected", "true");

    // Open the fee proposal form
    const feeProposalForm = page.getByTestId("fee-proposal-form");
    await expect(feeProposalForm).toBeVisible();

    // Submit a new fee
    await page.getByTestId("fee-proposal-input").fill("250");
    const submitBtn = feeProposalForm.getByRole("button", { name: /propose/i });
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    // Proposal success state is shown
    await expect(page.getByText(/proposal submitted/i)).toBeVisible();
  });
});
