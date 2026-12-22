/**
 * Profile update validation schemas.
 */
import { z } from 'zod';

export const notificationPreferencesSchema = z
  .object({
    loanApproved: z.boolean().optional(),
    loanRepaid: z.boolean().optional(),
    liquidationWarning: z.boolean().optional(),
    loanDisbursed: z.boolean().optional(),
  })
  .optional();

export const updateProfileSchema = z.object({
  displayName: z.string().min(2, 'displayName must be at least 2 characters').max(40, 'displayName must be at most 40 characters').optional(),
  /** Contact phone number (PII, encrypted at rest). */
  phone: z.string().min(5, 'phone must be at least 5 characters').max(32, 'phone must be at most 32 characters').optional(),
  /** Government-issued national ID (PII, encrypted at rest). */
  nationalId: z.string().min(4, 'nationalId must be at least 4 characters').max(64, 'nationalId must be at most 64 characters').optional(),
  notificationPreferences: notificationPreferencesSchema,
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export interface UserProfile {
  walletAddress: string;
  displayName?: string;
  phone?: string;
  nationalId?: string;
  notificationPreferences?: {
    loanApproved?: boolean;
    loanRepaid?: boolean;
    liquidationWarning?: boolean;
    loanDisbursed?: boolean;
  };
  createdAt: string;
  updatedAt: string;
}
