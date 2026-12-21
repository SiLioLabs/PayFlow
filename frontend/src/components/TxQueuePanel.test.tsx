import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import TxQueuePanel from './TxQueuePanel';

expect.extend(toHaveNoViolations);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

describe('TxQueuePanel', () => {
  it('has no accessibility violations', async () => {
    const { container } = render(<TxQueuePanel />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('does not put aria-expanded on the section element', () => {
    const { container } = render(<TxQueuePanel />);
    const section = container.querySelector('section');
    expect(section).not.toBeNull();
    expect(section).not.toHaveAttribute('aria-expanded');
  });

  it('makes the toggle button the single owner of aria-expanded', () => {
    render(<TxQueuePanel />);
    const toggle = screen.getByRole('button', { name: /tx queue|queue/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('announces status changes once via a polite live region', () => {
    render(<TxQueuePanel />);
    const liveRegion = screen.getByRole('status');
    expect(liveRegion).toHaveAttribute('aria-live', 'polite');

    const statuses = ['pending', 'submitted', 'confirmed', 'failed'];
    statuses.forEach((status) => {
      fireEvent.click(screen.getByTestId(`tx-queue-add-${status}`));
      const matches = screen.getAllByText(new RegExp(status, 'i'));
      expect(matches.length).toBeGreaterThan(0);
      expect(liveRegion.textContent?.toLowerCase()).toContain(status);
    });
  });

  it('gives the Clear all button its own class instead of tx-queue-panel__close', () => {
    render(<TxQueuePanel />);
    const clearButton = screen.getByRole('button', { name: /clear all/i });
    expect(clearButton).not.toHaveClass('tx-queue-panel__close');
    expect(clearButton.className).toMatch(/tx-queue-panel__clear/);
  });
});