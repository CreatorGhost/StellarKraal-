import {
  registerWebhookSchema,
  webhookDeliverySchema,
  appraiseCollateralSchema,
  repayLoanByIdSchema,
  submitRepaymentSchema,
  loginSchema,
} from './requestSchemas';

const fieldsOf = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  (result.error?.issues ?? []).map((issue) => issue.path.map(String).join('.'));

describe('registerWebhookSchema', () => {
  it('accepts a valid URL with an optional encrypt flag', () => {
    expect(registerWebhookSchema.parse({ url: 'https://example.com/hook' })).toEqual({
      url: 'https://example.com/hook',
    });
    expect(
      registerWebhookSchema.parse({ url: ' https://example.com/hook ', encrypt: true })
    ).toEqual({ url: 'https://example.com/hook', encrypt: true });
  });

  it.each([
    [{}, 'url'],
    [{ url: '' }, 'url'],
    [{ url: 42 }, 'url'],
    [{ url: 'not a url' }, 'url'],
    [{ url: 'https://example.com', encrypt: 'yes' }, 'encrypt'],
  ])('rejects %j', (body, field) => {
    const result = registerWebhookSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(fieldsOf(result)).toContain(field);
  });

  it('strips unknown keys', () => {
    expect(
      registerWebhookSchema.parse({ url: 'https://example.com', admin: true })
    ).not.toHaveProperty('admin');
  });
});

describe('webhookDeliverySchema', () => {
  it('accepts an event with any payload', () => {
    expect(webhookDeliverySchema.parse({ event: 'loan.repaid', payload: { id: 1 } })).toEqual({
      event: 'loan.repaid',
      payload: { id: 1 },
    });
    expect(webhookDeliverySchema.parse({ event: 'loan.repaid' })).toEqual({ event: 'loan.repaid' });
  });

  it.each([[{}], [{ event: '' }], [{ event: '   ' }], [{ event: 7 }]])('rejects %j', (body) => {
    const result = webhookDeliverySchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(fieldsOf(result)).toContain('event');
  });
});

describe('appraiseCollateralSchema', () => {
  it('accepts a positive integer with an optional note', () => {
    expect(appraiseCollateralSchema.parse({ appraised_value: 5000 })).toEqual({
      appraised_value: 5000,
    });
    expect(
      appraiseCollateralSchema.parse({ appraised_value: 5000, appraiserNote: 'Healthy herd' })
    ).toEqual({ appraised_value: 5000, appraiserNote: 'Healthy herd' });
  });

  it.each([
    [{}, 'appraised_value'],
    [{ appraised_value: 0 }, 'appraised_value'],
    [{ appraised_value: -10 }, 'appraised_value'],
    [{ appraised_value: 10.5 }, 'appraised_value'],
    [{ appraised_value: '5000' }, 'appraised_value'],
    [{ appraised_value: 5000, appraiserNote: 12 }, 'appraiserNote'],
    [{ appraised_value: 5000, appraiserNote: 'x'.repeat(1001) }, 'appraiserNote'],
  ])('rejects %j', (body, field) => {
    const result = appraiseCollateralSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(fieldsOf(result)).toContain(field);
  });
});

describe('repayLoanByIdSchema', () => {
  it('accepts a positive amount and a transaction hash', () => {
    expect(repayLoanByIdSchema.parse({ amount: 12.5, transactionHash: 'abc123' })).toEqual({
      amount: 12.5,
      transactionHash: 'abc123',
    });
  });

  it.each([
    [{ transactionHash: 'abc' }, 'amount'],
    [{ amount: 0, transactionHash: 'abc' }, 'amount'],
    [{ amount: Infinity, transactionHash: 'abc' }, 'amount'],
    [{ amount: '10', transactionHash: 'abc' }, 'amount'],
    [{ amount: 10 }, 'transactionHash'],
    [{ amount: 10, transactionHash: '' }, 'transactionHash'],
  ])('rejects %j', (body, field) => {
    const result = repayLoanByIdSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(fieldsOf(result)).toContain(field);
  });
});

describe('submitRepaymentSchema', () => {
  it('accepts a non-empty signedXdr', () => {
    expect(submitRepaymentSchema.parse({ signedXdr: 'AAAA' })).toEqual({ signedXdr: 'AAAA' });
  });

  it.each([[{}], [{ signedXdr: '' }], [{ signedXdr: 123 }]])('rejects %j', (body) => {
    const result = submitRepaymentSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(fieldsOf(result)).toContain('signedXdr');
  });
});

describe('loginSchema', () => {
  const valid = {
    walletAddress: 'GABC',
    signedChallenge: { nonce: 'n', signature: 's' },
  };

  it('accepts a wallet address and signed challenge', () => {
    expect(loginSchema.parse(valid)).toEqual(valid);
  });

  it.each([
    [{ signedChallenge: valid.signedChallenge }, 'walletAddress'],
    [{ walletAddress: 'GABC' }, 'signedChallenge'],
    [{ walletAddress: 'GABC', signedChallenge: 'x' }, 'signedChallenge'],
    [{ walletAddress: 'GABC', signedChallenge: { signature: 's' } }, 'signedChallenge.nonce'],
    [{ walletAddress: 'GABC', signedChallenge: { nonce: 'n' } }, 'signedChallenge.signature'],
  ])('rejects %j', (body, field) => {
    const result = loginSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(fieldsOf(result)).toContain(field);
  });
});
