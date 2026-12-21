import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import LimitsPanel from '../components/admin/LimitsPanel';
import { CONTRACT_LIMITS } from '../constants/contractLimits';

// Mock the contract config hook/service
const mockGetContractConfig = vi.fn();

vi.mock('../services/contractConfig', () => ({
  getContractConfig: (...args: unknown[]) => mockGetContractConfig(...args),
}));

// Mock the transaction queue hook
const mockEnqueue = vi.fn();

vi.mock('../hooks/useTransactionQueue', () => ({
  useTransactionQueue: () => ({
    enqueue: mockEnqueue,
  }),
}));

// Mock wallet hook
const mockUseWallet = vi.fn();

vi.mock('../hooks/useWallet', () => ({
  useWallet: () => mockUseWallet(),
}));

const defaultConfig = {
  maxBatchSize: 100,
  minInterval: 10,
  maxPauseSeconds: 3600,
  globalVolumeCap: 1_000_000,
  feeBounds: { min: 1, max: 100 },
};

const adminWallet = {
  address: 'GADMIN',
  isAdmin: true,
  connected: true,
};

const nonAdminWallet = {
  address: 'GUSER',
  isAdmin: false,
  connected: true,
};

describe('LimitsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetContractConfig.mockResolvedValue(defaultConfig);
    mockUseWallet.mockReturnValue(adminWallet);
    mockEnqueue.mockResolvedValue({ id: 'tx-1' });
  });

  describe('loading current values', () => {
    it('loads current values from getContractConfig on mount', async () => {
      render(<LimitsPanel />);

      await waitFor(() => {
        expect(mockGetContractConfig).toHaveBeenCalledTimes(1);
      });

      // Current values should be rendered
      expect(await screen.findByText('100')).toBeInTheDocument();
      expect(screen.getByText('10')).toBeInTheDocument();
      expect(screen.getByText('3600')).toBeInTheDocument();
      expect(screen.getByText('1000000')).toBeInTheDocument();
    });

    it('shows a loading state while fetching config', () => {
      mockGetContractConfig.mockReturnValue(new Promise(() => {}));
      render(<LimitsPanel />);
      expect(screen.getByText(/loading/i)).toBeInTheDocument();
    });

    it('shows an error state when config fetch fails', async () => {
      mockGetContractConfig.mockRejectedValue(new Error('network error'));
      render(<LimitsPanel />);
      expect(await screen.findByText(/network error/i)).toBeInTheDocument();
    });
  });

  describe('current vs proposed values', () => {
    it('renders current and proposed values side by side', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      const batchInput = screen.getByLabelText(/max batch size/i);
      fireEvent.change(batchInput, { target: { value: '250' } });

      // Current value
      expect(screen.getByText('100')).toBeInTheDocument();
      // Proposed value
      expect(screen.getByText('250')).toBeInTheDocument();
    });

    it('shows proposed values for each setter', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      fireEvent.change(screen.getByLabelText(/min interval/i), {
        target: { value: '20' },
      });
      fireEvent.change(screen.getByLabelText(/max pause seconds/i), {
        target: { value: '7200' },
      });
      fireEvent.change(screen.getByLabelText(/global volume cap/i), {
        target: { value: '2000000' },
      });

      expect(screen.getByText('20')).toBeInTheDocument();
      expect(screen.getByText('7200')).toBeInTheDocument();
      expect(screen.getByText('2000000')).toBeInTheDocument();
    });
  });

  describe('validation', () => {
    it('rejects out-of-range max batch size without calling builder or onSign', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      const input = screen.getByLabelText(/max batch size/i);
      fireEvent.change(input, {
        target: { value: String(CONTRACT_LIMITS.maxBatchSize.max + 1) },
      });

      const submit = screen.getByRole('button', { name: /submit/i });
      fireEvent.click(submit);

      expect(await screen.findByText(/out of range|invalid/i)).toBeInTheDocument();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it('rejects out-of-range min interval without calling builder or onSign', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      const input = screen.getByLabelText(/min interval/i);
      fireEvent.change(input, {
        target: { value: String(CONTRACT_LIMITS.minInterval.min - 1) },
      });

      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      expect(await screen.findByText(/out of range|invalid/i)).toBeInTheDocument();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it('rejects out-of-range max pause seconds without calling builder or onSign', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      const input = screen.getByLabelText(/max pause seconds/i);
      fireEvent.change(input, {
        target: { value: String(CONTRACT_LIMITS.maxPauseSeconds.max + 1) },
      });

      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      expect(await screen.findByText(/out of range|invalid/i)).toBeInTheDocument();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it('rejects out-of-range global volume cap without calling builder or onSign', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      const input = screen.getByLabelText(/global volume cap/i);
      fireEvent.change(input, {
        target: { value: String(CONTRACT_LIMITS.globalVolumeCap.max + 1) },
      });

      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      expect(await screen.findByText(/out of range|invalid/i)).toBeInTheDocument();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it('rejects invalid fee bounds (min greater than max)', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      fireEvent.change(screen.getByLabelText(/fee min/i), {
        target: { value: '50' },
      });
      fireEvent.change(screen.getByLabelText(/fee max/i), {
        target: { value: '10' },
      });

      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      expect(await screen.findByText(/invalid|min.*max/i)).toBeInTheDocument();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it('rejects non-numeric input', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      const input = screen.getByLabelText(/max batch size/i);
      fireEvent.change(input, { target: { value: 'abc' } });

      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      expect(await screen.findByText(/invalid|number/i)).toBeInTheDocument();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });
  });

  describe('successful submission', () => {
    it('submits set_max_batch_size through the transaction queue', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      fireEvent.change(screen.getByLabelText(/max batch size/i), {
        target: { value: '250' },
      });
      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      await waitFor(() => {
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
      });
      expect(mockEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'set_max_batch_size' }),
      );
    });

    it('submits set_min_interval through the transaction queue', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      fireEvent.change(screen.getByLabelText(/min interval/i), {
        target: { value: '20' },
      });
      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      await waitFor(() => {
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
      });
      expect(mockEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'set_min_interval' }),
      );
    });

    it('submits set_max_pause_seconds through the transaction queue', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      fireEvent.change(screen.getByLabelText(/max pause seconds/i), {
        target: { value: '7200' },
      });
      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      await waitFor(() => {
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
      });
      expect(mockEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'set_max_pause_seconds' }),
      );
    });

    it('submits set_global_volume_cap through the transaction queue', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      fireEvent.change(screen.getByLabelText(/global volume cap/i), {
        target: { value: '2000000' },
      });
      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      await waitFor(() => {
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
      });
      expect(mockEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'set_global_volume_cap' }),
      );
    });

    it('submits set_fee_bounds through the transaction queue', async () => {
      render(<LimitsPanel />);
      await screen.findByText('100');

      fireEvent.change(screen.getByLabelText(/fee min/i), {
        target: { value: '5' },
      });
      fireEvent.change(screen.getByLabelText(/fee max/i), {
        target: { value: '50' },
      });
      fireEvent.click(screen.getByRole('button', { name: /submit/i }));

      await waitFor(() => {
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
      });
      expect(mockEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'set_fee_bounds' }),
      );
    });
  });

  describe('non-admin wallets', () => {
    it('disables all controls for non-admin wallets', async () => {
      mockUseWallet.mockReturnValue(nonAdminWallet);
      render(<LimitsPanel />);
      await screen.findByText('100');

      expect(screen.getByLabelText(/max batch size/i)).toBeDisabled();
      expect(screen.getByLabelText(/min interval/i)).toBeDisabled();
      expect(screen.getByLabelText(/max pause seconds/i)).toBeDisabled();
      expect(screen.getByLabelText(/global volume cap/i)).toBeDisabled();
      expect(screen.getByLabelText(/fee min/i)).toBeDisabled();
      expect(screen.getByLabelText(/fee max/i)).toBeDisabled();
      expect(screen.getByRole('button', { name: /submit/i })).toBeDisabled();
    });

    it('does not enqueue transactions for non-admin wallets', async () => {
      mockUseWallet.mockReturnValue(nonAdminWallet);
      render(<LimitsPanel />);
      await screen.findByText('100');

      fireEvent.click(screen.getByRole('button', { name: /submit/i }));
      expect(mockEnqueue).not.toHaveBeenCalled();
    });
  });
});