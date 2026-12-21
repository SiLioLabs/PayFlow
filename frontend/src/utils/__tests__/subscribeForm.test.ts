import { describe, expect, it } from 'vitest';
import {
  fieldsAreValid,
  validateReferrer,
  validateTrialDays,
} from '../subscribeForm';

const VALID_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';
const OTHER_ADDRESS = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';

describe('validateReferrer', () => {
  it('accepts an empty referrer', () => {
    expect(validateReferrer('', VALID_ADDRESS)).toBeNull();
  });

  it('accepts a whitespace-only referrer', () => {
    expect(validateReferrer('   ', VALID_ADDRESS)).toBeNull();
  });

  it('rejects an invalid address', () => {
    expect(validateReferrer('not-an-address', VALID_ADDRESS)).not.toBeNull();
  });

  it('rejects a self-referral', () => {
    expect(validateReferrer(VALID_ADDRESS, VALID_ADDRESS)).not.toBeNull();
  });

  it('rejects a self-referral regardless of casing', () => {
    expect(
      validateReferrer(VALID_ADDRESS.toUpperCase(), VALID_ADDRESS),
    ).not.toBeNull();
  });

  it('accepts a valid referrer different from the subscriber', () => {
    expect(validateReferrer(OTHER_ADDRESS, VALID_ADDRESS)).toBeNull();
  });
});

describe('fieldsAreValid', () => {
  const validFields = {
    referrer: '',
    trialDays: '7',
  };

  it('returns true when all fields are valid', () => {
    expect(fieldsAreValid(validFields)).toBe(true);
  });

  it('returns false when the referrer is invalid', () => {
    expect(
      fieldsAreValid({ ...validFields, referrer: 'not-an-address' }),
    ).toBe(false);
  });

  it('returns false when trial days are invalid', () => {
    expect(fieldsAreValid({ ...validFields, trialDays: '-1' })).toBe(false);
  });

  it('returns false when both fields are invalid', () => {
    expect(
      fieldsAreValid({ referrer: 'not-an-address', trialDays: 'abc' }),
    ).toBe(false);
  });
});

describe('validateTrialDays', () => {
  it('accepts a positive integer', () => {
    expect(validateTrialDays('7')).toBeNull();
  });

  it('accepts zero', () => {
    expect(validateTrialDays('0')).toBeNull();
  });

  it('rejects a negative number', () => {
    expect(validateTrialDays('-1')).not.toBeNull();
  });

  it('rejects a non-numeric value', () => {
    expect(validateTrialDays('abc')).not.toBeNull();
  });

  it('rejects a fractional value', () => {
    expect(validateTrialDays('1.5')).not.toBeNull();
  });

  it('rejects an empty value', () => {
    expect(validateTrialDays('')).not.toBeNull();
  });
});