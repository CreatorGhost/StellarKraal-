import { calculateRepaymentPreview, type RepaymentCalculationInput } from './repaymentMath';

type Case = {
  name: string;
  input: RepaymentCalculationInput;
  expected: ReturnType<typeof calculateRepaymentPreview>;
};

const cases: Case[] = [
  {
    name: 'returns no applied amount for zero',
    input: { amount: 0, outstanding: 100, collateralValue: 500 },
    expected: {
      appliedAmount: 0,
      remainingBalance: 100,
      projectedHealthFactorBps: 50_000,
      overpayment: false,
    },
  },
  {
    name: 'accepts an exact outstanding balance',
    input: { amount: 100, outstanding: 100, collateralValue: 500 },
    expected: {
      appliedAmount: 100,
      remainingBalance: 0,
      projectedHealthFactorBps: null,
      overpayment: false,
    },
  },
  {
    name: 'caps overpayment and marks it',
    input: { amount: 150, outstanding: 100, collateralValue: 500 },
    expected: {
      appliedAmount: 100,
      remainingBalance: 0,
      projectedHealthFactorBps: null,
      overpayment: true,
    },
  },
  {
    name: 'handles zero outstanding with positive amount',
    input: { amount: 50, outstanding: 0, collateralValue: 500 },
    expected: {
      appliedAmount: 0,
      remainingBalance: 0,
      projectedHealthFactorBps: null,
      overpayment: true,
    },
  },
  {
    name: 'handles zero collateral value',
    input: { amount: 50, outstanding: 100, collateralValue: 0 },
    expected: {
      appliedAmount: 50,
      remainingBalance: 50,
      projectedHealthFactorBps: 0,
      overpayment: false,
    },
  },
  {
    name: 'rounds projected health factor to nearest bps',
    input: { amount: 1, outstanding: 3, collateralValue: 1 },
    expected: {
      appliedAmount: 1,
      remainingBalance: 2,
      projectedHealthFactorBps: 5_000,
      overpayment: false,
    },
  },
  {
    name: 'rounds half up on fractional bps',
    input: { amount: 1, outstanding: 3, collateralValue: 1.0001 },
    expected: {
      appliedAmount: 1,
      remainingBalance: 2,
      projectedHealthFactorBps: 5_001,
      overpayment: false,
    },
  },
  {
    name: 'handles maximum safe integer values',
    input: {
      amount: Number.MAX_SAFE_INTEGER,
      outstanding: Number.MAX_SAFE_INTEGER,
      collateralValue: Number.MAX_SAFE_INTEGER,
    },
    expected: {
      appliedAmount: Number.MAX_SAFE_INTEGER,
      remainingBalance: 0,
      projectedHealthFactorBps: null,
      overpayment: false,
    },
  },
  {
    name: 'rejects negative amount',
    input: { amount: -1, outstanding: 100, collateralValue: 500 },
    expected: {
      appliedAmount: 0,
      remainingBalance: 100,
      projectedHealthFactorBps: null,
      overpayment: false,
    },
  },
  {
    name: 'rejects non-finite amount',
    input: { amount: Number.NaN, outstanding: 100, collateralValue: 500 },
    expected: {
      appliedAmount: 0,
      remainingBalance: 100,
      projectedHealthFactorBps: null,
      overpayment: false,
    },
  },
  {
    name: 'rejects infinite amount',
    input: { amount: Number.POSITIVE_INFINITY, outstanding: 100, collateralValue: 500 },
    expected: {
      appliedAmount: 0,
      remainingBalance: 100,
      projectedHealthFactorBps: null,
      overpayment: false,
    },
  },
  {
    name: 'rejects negative outstanding and clamps remaining to zero',
    input: { amount: 50, outstanding: -10, collateralValue: 500 },
    expected: {
      appliedAmount: 0,
      remainingBalance: 0,
      projectedHealthFactorBps: null,
      overpayment: false,
    },
  },
  {
    name: 'rejects negative collateral value',
    input: { amount: 50, outstanding: 100, collateralValue: -1 },
    expected: {
      appliedAmount: 0,
      remainingBalance: 100,
      projectedHealthFactorBps: null,
      overpayment: false,
    },
  },
];

describe('calculateRepaymentPreview', () => {
  it.each(cases)('$name', ({ input, expected }) => {
    expect(calculateRepaymentPreview(input)).toEqual(expected);
  });
});
