import {
  LIMITS,
  fmt,
  validateAppraisedValue,
  validateCollateralId,
  validateCount,
  validateLoanAmount,
} from './loanFormValidation';

type Validator = (v: string) => string | null;

type Case = {
  name: string;
  input: string;
  expected: string | null;
};

const countCases: Case[] = [
  { name: 'rejects empty string', input: '', expected: 'Enter how many animals you are registering.' },
  { name: 'rejects whitespace only', input: '   ', expected: 'Enter how many animals you are registering.' },
  { name: 'rejects decimals', input: '1.5', expected: 'Enter a whole number of animals (no decimals).' },
  { name: 'rejects non-numeric text', input: 'abc', expected: 'Enter a whole number of animals (no decimals).' },
  { name: 'rejects zero below minimum', input: '0', expected: 'Enter a count between 1 and 10,000.' },
  { name: 'rejects negative below minimum', input: '-3', expected: 'Enter a count between 1 and 10,000.' },
  { name: 'rejects above maximum', input: '10001', expected: 'Enter a count between 1 and 10,000.' },
  { name: 'accepts minimum', input: '1', expected: null },
  { name: 'accepts maximum', input: '10000', expected: null },
  { name: 'accepts mid-range', input: '42', expected: null },
];

const appraisedCases: Case[] = [
  { name: 'rejects empty string', input: '', expected: 'Enter the appraised value in stroops.' },
  { name: 'rejects whitespace only', input: '  ', expected: 'Enter the appraised value in stroops.' },
  { name: 'rejects non-numeric text', input: 'abc', expected: 'Enter the appraised value using digits only.' },
  { name: 'rejects infinity', input: 'Infinity', expected: 'Enter the appraised value using digits only.' },
  { name: 'rejects decimals', input: '1.5', expected: 'Enter a whole number of stroops (1 XLM = 10,000,000 stroops).' },
  { name: 'rejects zero below minimum', input: '0', expected: 'Enter an appraised value greater than 0 stroops.' },
  { name: 'rejects negative below minimum', input: '-1', expected: 'Enter an appraised value greater than 0 stroops.' },
  { name: 'accepts minimum', input: '1', expected: null },
  { name: 'accepts maximum safe integer', input: String(Number.MAX_SAFE_INTEGER), expected: null },
];

const collateralIdCases: Case[] = [
  { name: 'rejects empty string', input: '', expected: 'Enter the collateral ID from your registration.' },
  { name: 'rejects whitespace only', input: '   ', expected: 'Enter the collateral ID from your registration.' },
  { name: 'rejects decimals', input: '1.5', expected: 'Enter a collateral ID as a positive whole number (e.g. 42).' },
  { name: 'rejects non-numeric text', input: 'abc', expected: 'Enter a collateral ID as a positive whole number (e.g. 42).' },
  { name: 'rejects zero', input: '0', expected: 'Enter a collateral ID as a positive whole number (e.g. 42).' },
  { name: 'rejects negative', input: '-5', expected: 'Enter a collateral ID as a positive whole number (e.g. 42).' },
  { name: 'accepts minimum', input: '1', expected: null },
  { name: 'accepts large value', input: '999999', expected: null },
];

const loanAmountCases: Case[] = [
  { name: 'rejects empty string', input: '', expected: 'Enter how much you want to borrow, in stroops.' },
  { name: 'rejects whitespace only', input: '   ', expected: 'Enter how much you want to borrow, in stroops.' },
  { name: 'rejects non-numeric text', input: 'abc', expected: 'Enter the loan amount using digits only.' },
  { name: 'rejects infinity', input: 'Infinity', expected: 'Enter the loan amount using digits only.' },
  { name: 'rejects decimals', input: '1000.5', expected: 'Enter a whole number of stroops (1 XLM = 10,000,000 stroops).' },
  { name: 'rejects below minimum', input: '999', expected: 'Enter a loan amount of at least 1,000 stroops.' },
  { name: 'rejects zero below minimum', input: '0', expected: 'Enter a loan amount of at least 1,000 stroops.' },
  { name: 'rejects negative below minimum', input: '-1000', expected: 'Enter a loan amount of at least 1,000 stroops.' },
  { name: 'accepts minimum', input: '1000', expected: null },
  { name: 'accepts maximum safe integer', input: String(Number.MAX_SAFE_INTEGER), expected: null },
];

describe.each<[string, Validator, Case[]]>([
  ['validateCount', validateCount, countCases],
  ['validateAppraisedValue', validateAppraisedValue, appraisedCases],
  ['validateCollateralId', validateCollateralId, collateralIdCases],
  ['validateLoanAmount', validateLoanAmount, loanAmountCases],
])('%s', (_name, validator, cases) => {
  it.each(cases)('$name', ({ input, expected }) => {
    expect(validator(input)).toBe(expected);
  });
});

describe('LIMITS and fmt', () => {
  it('exposes the documented limits', () => {
    expect(LIMITS).toEqual({ countMin: 1, countMax: 10_000, appraisedMin: 1, loanMin: 1_000 });
  });

  it('formats numbers with thousands separators', () => {
    expect(fmt(1000)).toBe('1,000');
    expect(fmt(10_000)).toBe('10,000');
    expect(fmt(0)).toBe('0');
  });
});
