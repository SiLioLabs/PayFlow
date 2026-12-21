import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---- Mocks ----------------------------------------------------------------

const mockGetOperator = vi.fn();
const mockGetKeeperTipBps = vi.fn();
const mockBuildSetOperatorTx = vi.fn();
const mockBuildClearOperatorTx = vi.fn();
const mockBuildSetKeeperTipBpsTx = vi.fn();
const mockSignAndSubmit = vi.fn();

vi.mock('../services/stellar', () => ({
  getOperator: (...args: unknown[]) => mockGetOperator(...args),
  getKeeperTipBps: (...args: unknown[]) => mockGetKeeperTipBps(...args),
  buildSetOperatorTx: (...args: unknown[]) => mockBuildSetOperatorTx(...args),
  buildClearOperatorTx: (...args: unknown[]) => mockBuildClearOperatorTx(...args),
  buildSetKeeperTipBpsTx: (...args: unknown[]) => mockBuildSetKeeperTipBpsTx(...args),
}));

vi.mock('../hooks/useTransaction', () => ({
  useTransaction: () => ({
    signAndSubmit: mockSignAndSubmit,
    isLoading: false,
    error: null,
    reset: vi.fn(),
  }),
}));

// Mock wallet context used by the panel for the connected address / admin check.
const mockWallet = {
  address: 'GADMINADMINADMINADMINADMINADMINADMINADMINADMINADMINADMINADM',
  isConnected: true,
};

vi.mock('../context/WalletContext', () => ({
  useWallet: () => mockWallet,
}));

import OperatorAdminPanel from '../components/admin/OperatorAdminPanel';

// ---- Helpers --------------------------------------------------------------

const VALID_OPERATOR = 'GOPERATOROPERATOROPERATOROPERATOROPERATOROPERATOROPERATOROP';
const INVALID_ADDRESS = 'not-a-valid-address';
const ADMIN_ADDRESS = mockWallet.address;

const DEFAULT_TIP_BPS = 250;
const MAX_TIP_BPS = 1000;

function setupMocks({
  operator = null as string | null,
  tipBps = DEFAULT_TIP_BPS,
  isAdmin = true,
} = {}) {
  mockGetOperator.mockResolvedValue(operator);
  mockGetKeeperTipBps.mockResolvedValue(tipBps);
  mockBuildSetOperatorTx.mockResolvedValue('set-operator-xdr');
  mockBuildClearOperatorTx.mockResolvedValue('clear-operator-xdr');
  mockBuildSetKeeperTipBpsTx.mockResolvedValue('set-tip-xdr');
  mockSignAndSubmit.mockResolvedValue({ hash: 'tx-hash' });
  mockWallet.address = isAdmin ? ADMIN_ADDRESS : 'GUSERUSERUSERUSERUSERUSERUSERUSERUSERUSERUSERUSERUSERUSERUSER';
  mockWallet.isConnected = true;
}

beforeEach(() => {
  vi.clearAllMocks();
  setupMocks();
});

// ---- Tests ----------------------------------------------------------------

describe('OperatorAdminPanel', () => {
  describe('rendering current values', () => {
    it('shows the current operator address when one is set', async () => {
      setupMocks({ operator: VALID_OPERATOR });
      render(<OperatorAdminPanel />);

      await waitFor(() => {
        expect(screen.getByText(VALID_OPERATOR)).toBeInTheDocument();
      });
    });

    it('shows a "no operator set" state when the operator is empty', async () => {
      setupMocks({ operator: null });
      render(<OperatorAdminPanel />);

      await waitFor(() => {
        expect(screen.getByText(/no operator/i)).toBeInTheDocument();
      });
    });

    it('shows the current keeper tip in basis points', async () => {
      setupMocks({ tipBps: 350 });
      render(<OperatorAdminPanel />);

      await waitFor(() => {
        expect(screen.getByText(/350/)).toBeInTheDocument();
      });
    });

    it('shows the keeper tip bounds', async () => {
      render(<OperatorAdminPanel />);

      await waitFor(() => {
        expect(screen.getByText(new RegExp(`0.*${MAX_TIP_BPS}`))).toBeInTheDocument();
      });
    });

    it('explains what the operator role can do', async () => {
      render(<OperatorAdminPanel />);

      await waitFor(() => {
        expect(screen.getByText(/emergency/i)).toBeInTheDocument();
      });
    });

    it('shows an error state when loading fails', async () => {
      mockGetOperator.mockRejectedValue(new Error('network down'));
      render(<OperatorAdminPanel />);

      await waitFor(() => {
        expect(screen.getByText(/network down|failed/i)).toBeInTheDocument();
      });
    });
  });

  describe('operator address validation', () => {
    it('rejects an invalid operator address', async () => {
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(mockGetOperator).toHaveBeenCalled());

      const input = screen.getByLabelText(/operator address/i);
      fireEvent.change(input, { target: { value: INVALID_ADDRESS } });

      const setButton = screen.getByRole('button', { name: /set operator/i });
      fireEvent.click(setButton);

      await waitFor(() => {
        expect(screen.getByText(/invalid|valid stellar address/i)).toBeInTheDocument();
      });
      expect(mockBuildSetOperatorTx).not.toHaveBeenCalled();
    });

    it('accepts a valid operator address and builds the set tx', async () => {
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(mockGetOperator).toHaveBeenCalled());

      const input = screen.getByLabelText(/operator address/i);
      fireEvent.change(input, { target: { value: VALID_OPERATOR } });

      const setButton = screen.getByRole('button', { name: /set operator/i });
      fireEvent.click(setButton);

      await waitFor(() => {
        expect(mockBuildSetOperatorTx).toHaveBeenCalledWith(
          expect.objectContaining({ operator: VALID_OPERATOR }),
        );
      });
    });
  });

  describe('set and clear operator actions', () => {
    it('submits the set operator transaction', async () => {
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(mockGetOperator).toHaveBeenCalled());

      const input = screen.getByLabelText(/operator address/i);
      fireEvent.change(input, { target: { value: VALID_OPERATOR } });
      fireEvent.click(screen.getByRole('button', { name: /set operator/i }));

      await waitFor(() => {
        expect(mockBuildSetOperatorTx).toHaveBeenCalled();
        expect(mockSignAndSubmit).toHaveBeenCalledWith('set-operator-xdr');
      });
    });

    it('clears the operator when a clear action is confirmed', async () => {
      setupMocks({ operator: VALID_OPERATOR });
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(screen.getByText(VALID_OPERATOR)).toBeInTheDocument());

      const clearButton = screen.getByRole('button', { name: /clear operator/i });
      fireEvent.click(clearButton);

      // Confirmation step
      const confirmButton = await screen.findByRole('button', { name: /confirm/i });
      fireEvent.click(confirmButton);

      await waitFor(() => {
        expect(mockBuildClearOperatorTx).toHaveBeenCalled();
        expect(mockSignAndSubmit).toHaveBeenCalledWith('clear-operator-xdr');
      });
    });

    it('does not clear the operator when confirmation is cancelled', async () => {
      setupMocks({ operator: VALID_OPERATOR });
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(screen.getByText(VALID_OPERATOR)).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: /clear operator/i }));
      const cancelButton = await screen.findByRole('button', { name: /cancel/i });
      fireEvent.click(cancelButton);

      expect(mockBuildClearOperatorTx).not.toHaveBeenCalled();
      expect(mockSignAndSubmit).not.toHaveBeenCalled();
    });

    it('disables the clear button when no operator is set', async () => {
      setupMocks({ operator: null });
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(screen.getByText(/no operator/i)).toBeInTheDocument());

      const clearButton = screen.getByRole('button', { name: /clear operator/i });
      expect(clearButton).toBeDisabled();
    });
  });

  describe('keeper tip bounds and submission', () => {
    it('rejects a keeper tip above the maximum bound', async () => {
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(mockGetKeeperTipBps).toHaveBeenCalled());

      const input = screen.getByLabelText(/keeper tip/i);
      fireEvent.change(input, { target: { value: String(MAX_TIP_BPS + 1) } });
      fireEvent.click(screen.getByRole('button', { name: /set keeper tip|update tip/i }));

      await waitFor(() => {
        expect(screen.getByText(new RegExp(`0.*${MAX_TIP_BPS}|out of range|maximum`, 'i'))).toBeInTheDocument();
      });
      expect(mockBuildSetKeeperTipBpsTx).not.toHaveBeenCalled();
    });

    it('rejects a negative keeper tip', async () => {
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(mockGetKeeperTipBps).toHaveBeenCalled());

      const input = screen.getByLabelText(/keeper tip/i);
      fireEvent.change(input, { target: { value: '-5' } });
      fireEvent.click(screen.getByRole('button', { name: /set keeper tip|update tip/i }));

      await waitFor(() => {
        expect(screen.getByText(/invalid|out of range|negative/i)).toBeInTheDocument();
      });
      expect(mockBuildSetKeeperTipBpsTx).not.toHaveBeenCalled();
    });

    it('submits a valid keeper tip value', async () => {
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(mockGetKeeperTipBps).toHaveBeenCalled());

      const input = screen.getByLabelText(/keeper tip/i);
      fireEvent.change(input, { target: { value: '500' } });
      fireEvent.click(screen.getByRole('button', { name: /set keeper tip|update tip/i }));

      await waitFor(() => {
        expect(mockBuildSetKeeperTipBpsTx).toHaveBeenCalledWith(
          expect.objectContaining({ bps: 500 }),
        );
        expect(mockSignAndSubmit).toHaveBeenCalledWith('set-tip-xdr');
      });
    });

    it('accepts the boundary value of the maximum keeper tip', async () => {
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(mockGetKeeperTipBps).toHaveBeenCalled());

      const input = screen.getByLabelText(/keeper tip/i);
      fireEvent.change(input, { target: { value: String(MAX_TIP_BPS) } });
      fireEvent.click(screen.getByRole('button', { name: /set keeper tip|update tip/i }));

      await waitFor(() => {
        expect(mockBuildSetKeeperTipBpsTx).toHaveBeenCalledWith(
          expect.objectContaining({ bps: MAX_TIP_BPS }),
        );
      });
    });
  });

  describe('non-admin disabled state', () => {
    it('disables all mutating controls for non-admin users', async () => {
      setupMocks({ operator: VALID_OPERATOR, isAdmin: false });
      render(<OperatorAdminPanel />);
      await waitFor(() => expect(screen.getByText(VALID_OPERATOR)).toBeInTheDocument());

      expect(screen.getByRole('button', { name: /set operator/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /clear operator/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /set keeper tip|update tip/i })).toBeDisabled();
    });

    it('shows a read-only notice for non-admin users', async () => {
      setupMocks({ isAdmin: false });
      render(<OperatorAdminPanel />);

      await waitFor(() => {
        expect(screen.getByText(/admin|read-only|permission/i)).toBeInTheDocument();
      });
    });
  });
});