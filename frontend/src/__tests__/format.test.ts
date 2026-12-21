import { describe, it, expect } from 'vitest';
import { parseAmount, formatAmount } from '../utils/format';

const MAX_I128 = (1n << 127n) - 1n;

/**
 * Deterministic pseudo-random bigint generator (LCG) so the property-style
 * tests are reproducible across runs.
 */
function makeRandomBigInt(seed: bigint, max: bigint): () => bigint {
  let state = seed;
  const modulus = 1n << 128n;
  return () => {
    state = (state * 6364136223846793005n + 1442695040888963407n) % modulus;
    return state % (max + 1n);
  };
}

describe('parseAmount', () => {
  describe('valid inputs', () => {
    it('parses whole numbers', () => {
      expect(parseAmount('1', 7)).toBe(10_000_000n);
      expect(parseAmount('0', 7)).toBe(0n);
      expect(parseAmount('42', 6)).toBe(42_000_000n);
    });

    it('parses fractional amounts with 6, 7 and 18 decimals', () => {
      expect(parseAmount('1.5', 6)).toBe(1_500_000n);
      expect(parseAmount('1.5', 7)).toBe(15_000_000n);
      expect(parseAmount('1.5', 18)).toBe(1_500_000_000_000_000_000n);

      expect(parseAmount('0.000001', 6)).toBe(1n);
      expect(parseAmount('0.0000001', 7)).toBe(1n);
      expect(parseAmount('0.000000000000000001', 18)).toBe(1n);
    });

    it('pads short fractional parts to the token decimals', () => {
      expect(parseAmount('1.2', 7)).toBe(12_000_000n);
      expect(parseAmount('1.23', 7)).toBe(12_300_000n);
      expect(parseAmount('1.0000001', 7)).toBe(10_000_001n);
    });

    it('truncates (does not round) extra decimal places', () => {
      expect(parseAmount('1.99999999', 7)).toBe(19_999_999n);
      expect(parseAmount('0.00000009', 7)).toBe(0n);
      expect(parseAmount('1.23456789', 6)).toBe(1_234_567n);
      expect(parseAmount('1.9999999999999999999', 18)).toBe(
        1_999_999_999_999_999_999n,
      );
    });

    it('handles leading/trailing whitespace and a leading plus sign', () => {
      expect(parseAmount('  1.5  ', 7)).toBe(15_000_000n);
      expect(parseAmount('+1.5', 7)).toBe(15_000_000n);
    });

    it('handles a leading decimal point and trailing decimal point', () => {
      expect(parseAmount('.5', 7)).toBe(5_000_000n);
      expect(parseAmount('5.', 7)).toBe(50_000_000n);
    });

    it('handles zero-decimal tokens', () => {
      expect(parseAmount('123', 0)).toBe(123n);
      expect(parseAmount('123.9', 0)).toBe(123n);
    });

    it('parses the max i128 value without precision loss', () => {
      const maxStr = MAX_I128.toString();
      expect(parseAmount(maxStr, 0)).toBe(MAX_I128);
    });

    it('parses large values with decimals without precision loss', () => {
      // 2^127 - 1 stroops expressed with 7 decimals
      const whole = MAX_I128 / 10_000_000n;
      const frac = (MAX_I128 % 10_000_000n).toString().padStart(7, '0');
      const text = `${whole}.${frac}`;
      expect(parseAmount(text, 7)).toBe(MAX_I128);
    });
  });

  describe('invalid inputs', () => {
    it('rejects empty and whitespace-only strings', () => {
      expect(() => parseAmount('', 7)).toThrow();
      expect(() => parseAmount('   ', 7)).toThrow();
    });

    it('rejects negative amounts', () => {
      expect(() => parseAmount('-1', 7)).toThrow();
      expect(() => parseAmount('-0.5', 7)).toThrow();
    });

    it('rejects non-numeric input', () => {
      expect(() => parseAmount('abc', 7)).toThrow();
      expect(() => parseAmount('1.2.3', 7)).toThrow();
      expect(() => parseAmount('1,000', 7)).toThrow();
      expect(() => parseAmount('1e5', 7)).toThrow();
      expect(() => parseAmount('0x10', 7)).toThrow();
      expect(() => parseAmount('1 000', 7)).toThrow();
    });

    it('rejects too many decimal places', () => {
      expect(() => parseAmount('1.12345678', 7)).toThrow();
      expect(() => parseAmount('1.1234567', 6)).toThrow();
      expect(() => parseAmount('1.1234567890123456789', 18)).toThrow();
    });

    it('rejects invalid decimals arguments', () => {
      expect(() => parseAmount('1', -1)).toThrow();
      expect(() => parseAmount('1', 1.5)).toThrow();
    });
  });
});

describe('formatAmount', () => {
  describe('basic formatting', () => {
    it('formats whole amounts', () => {
      expect(formatAmount(10_000_000n, 7)).toBe('1');
      expect(formatAmount(0n, 7)).toBe('0');
      expect(formatAmount(42_000_000n, 6)).toBe('42');
    });

    it('formats fractional amounts with 6, 7 and 18 decimals', () => {
      expect(formatAmount(1_500_000n, 6)).toBe('1.5');
      expect(formatAmount(15_000_000n, 7)).toBe('1.5');
      expect(formatAmount(1_500_000_000_000_000_000n, 18)).toBe('1.5');

      expect(formatAmount(1n, 6)).toBe('0.000001');
      expect(formatAmount(1n, 7)).toBe('0.0000001');
      expect(formatAmount(1n, 18)).toBe('0.000000000000000001');
    });

    it('trims trailing zeros in the fractional part', () => {
      expect(formatAmount(12_000_000n, 7)).toBe('1.2');
      expect(formatAmount(12_300_000n, 7)).toBe('1.23');
      expect(formatAmount(10_000_001n, 7)).toBe('1.0000001');
      expect(formatAmount(100_000_000n, 7)).toBe('10');
    });

    it('handles zero-decimal tokens', () => {
      expect(formatAmount(123n, 0)).toBe('123');
    });

    it('formats the max i128 value without precision loss', () => {
      expect(formatAmount(MAX_I128, 0)).toBe(MAX_I128.toString());
    });

    it('formats large values with decimals without precision loss', () => {
      const whole = MAX_I128 / 10_000_000n;
      const frac = (MAX_I128 % 10_000_000n).toString().padStart(7, '0');
      const expected = `${whole}.${frac}`.replace(/0+$/, '').replace(/\.$/, '');
      expect(formatAmount(MAX_I128, 7)).toBe(expected);
    });
  });

  describe('locale-aware grouping', () => {
    it('groups thousands for en-US', () => {
      expect(formatAmount(1_234_567_890_000_000n, 7, 'en-US')).toBe(
        '123,456,789',
      );
      expect(formatAmount(1_234_567_890_000_000n, 7)).toBe('123,456,789');
    });

    it('groups thousands for de-DE', () => {
      expect(formatAmount(1_234_567_890_000_000n, 7, 'de-DE')).toBe(
        '123.456.789',
      );
    });

    it('uses locale decimal separator for de-DE', () => {
      expect(formatAmount(15_000_000n, 7, 'de-DE')).toBe('1,5');
      expect(formatAmount(15_000_000n, 7, 'en-US')).toBe('1.5');
    });

    it('groups large values with fractional parts', () => {
      expect(formatAmount(1_234_567_890_000_000n, 7, 'en-US')).toBe(
        '123,456,789',
      );
      expect(formatAmount(1_234_567_890_500_000n, 7, 'en-US')).toBe(
        '123,456,789.05',
      );
      expect(formatAmount(1_234_567_890_500_000n, 7, 'de-DE')).toBe(
        '123.456.789,05',
      );
    });
  });

  describe('invalid inputs', () => {
    it('rejects invalid decimals arguments', () => {
      expect(() => formatAmount(1n, -1)).toThrow();
      expect(() => formatAmount(1n, 1.5)).toThrow();
    });
  });
});

describe('parse/format round-trip', () => {
  const decimalsList = [6, 7, 18];

  for (const decimals of decimalsList) {
    it(`round-trips random bigint values for ${decimals} decimals`, () => {
      const max = MAX_I128;
      const random = makeRandomBigInt(BigInt(decimals) * 12345n + 7n, max);

      for (let i = 0; i < 500; i++) {
        const value = random();
        const formatted = formatAmount(value, decimals, 'en-US');
        const parsed = parseAmount(formatted, decimals);
        expect(parsed).toBe(value);
      }
    });

    it(`round-trips boundary values for ${decimals} decimals`, () => {
      const scale = 10n ** BigInt(decimals);
      const boundaries = [
        0n,
        1n,
        scale - 1n,
        scale,
        scale + 1n,
        scale * 1000n,
        scale * 1000n + 1n,
        MAX_I128,
        MAX_I128 - 1n,
      ];

      for (const value of boundaries) {
        const formatted = formatAmount(value, decimals, 'en-US');
        expect(parseAmount(formatted, decimals)).toBe(value);
      }
    });

    it(`round-trips through de-DE formatting for ${decimals} decimals`, () => {
      const random = makeRandomBigInt(BigInt(decimals) * 999n + 3n, MAX_I128);

      for (let i = 0; i < 100; i++) {
        const value = random();
        const formatted = formatAmount(value, decimals, 'de-DE');
        // parseAmount expects a plain numeric string; normalize the locale
        // separators back to the canonical form.
        const normalized = formatted.replace(/\./g, '').replace(',', '.');
        expect(parseAmount(normalized, decimals)).toBe(value);
      }
    });
  }

  it('round-trips the max i128 value for all supported decimals', () => {
    for (const decimals of decimalsList) {
      const formatted = formatAmount(MAX_I128, decimals, 'en-US');
      expect(parseAmount(formatted, decimals)).toBe(MAX_I128);
    }
  });
});