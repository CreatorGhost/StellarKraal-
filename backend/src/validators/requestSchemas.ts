/**
 * Request body schemas for POST/PUT endpoints that previously validated input
 * by hand (#1341). Use them with the `validate()` middleware so malformed
 * payloads are rejected at the API boundary with a structured 400 response,
 * and handlers receive typed, normalised data.
 *
 * Schemas for the loan and collateral contract endpoints live next to their
 * services (`services/loanService.ts`, `services/collateralService.ts`) and in
 * `validators/collateral.ts` / `validators/profile.ts`.
 */
import { z } from 'zod';
import { WEBHOOK_EVENTS } from '../webhooks';

const nonEmptyString = (field: string) =>
  z
    .string({ error: `${field} must be a string` })
    .trim()
    .min(1, `${field} is required`);

/** POST /api/webhooks and POST /api/v1/webhooks */
export const registerWebhookSchema = z.object({
  url: nonEmptyString('url').pipe(z.url({ error: 'url must be a valid URL' })),
  encrypt: z.boolean({ error: 'encrypt must be a boolean' }).optional(),
  events: z
    .array(z.enum(WEBHOOK_EVENTS, { error: 'events must contain known webhook event names' }))
    .optional(),
});

/** POST /api/v1/webhooks/:id/deliveries */
export const webhookDeliverySchema = z.object({
  event: nonEmptyString('event'),
  payload: z.unknown().optional(),
});

/** PUT /api/v1/collateral/:id/appraise */
export const appraiseCollateralSchema = z.object({
  appraised_value: z
    .number({ error: 'appraised_value must be a number' })
    .int('appraised_value must be a positive integer')
    .positive('appraised_value must be a positive integer'),
  appraiserNote: z
    .string({ error: 'appraiserNote must be a string' })
    .max(1000, 'appraiserNote must be at most 1000 characters')
    .optional(),
});

/** PUT /api/loans/:id/repay */
export const repayLoanByIdSchema = z.object({
  amount: z
    .number({ error: 'amount must be a positive number' })
    .finite('amount must be a positive number')
    .positive('amount must be a positive number'),
  transactionHash: nonEmptyString('transactionHash'),
});

/** POST /api/v1/loans/:id/repay */
export const submitRepaymentSchema = z.object({
  signedXdr: nonEmptyString('signedXdr'),
});

/** POST /api/auth/login */
export const loginSchema = z.object({
  walletAddress: nonEmptyString('walletAddress'),
  signedChallenge: z.object(
    {
      nonce: nonEmptyString('signedChallenge.nonce'),
      signature: nonEmptyString('signedChallenge.signature'),
    },
    { error: 'signedChallenge must be an object with nonce and signature' }
  ),
});

export type RegisterWebhookInput = z.infer<typeof registerWebhookSchema>;
export type WebhookDeliveryInput = z.infer<typeof webhookDeliverySchema>;
export type AppraiseCollateralInput = z.infer<typeof appraiseCollateralSchema>;
export type RepayLoanByIdInput = z.infer<typeof repayLoanByIdSchema>;
export type SubmitRepaymentInput = z.infer<typeof submitRepaymentSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
