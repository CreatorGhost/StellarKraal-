import { z } from "zod";
import { StrKey } from "@stellar/stellar-sdk";

/**
 * Custom Zod validator for Stellar public keys.
 * Validates that the key:
 * - Is a 56-character string
 * - Starts with 'G'
 * - Is valid base32-encoded
 * - Passes Stellar SDK's StrKey validation (including checksum)
 */
export const stellarPublicKeySchema = z
  .string()
  .length(56, "Stellar public key must be exactly 56 characters")
  .startsWith("G", "Stellar public key must start with 'G'")
  .refine(
    (key) => {
      try {
        return StrKey.isValidEd25519PublicKey(key);
      } catch {
        return false;
      }
    },
    { message: "Invalid Stellar public key format" }
  )
  .refine(
    (key) => {
      try {
        return !StrKey.isValidMed25519PublicKey(key);
      } catch {
        return true;
      }
    },
    { message: "Muxed accounts (M-addresses) are not supported; use a G-address" }
  );

/**
 * Custom Zod validator for Stellar contract IDs (C-addresses).
 * Uses the SDK StrKey contract check, which verifies the checksum.
 */
export const stellarContractIdSchema = z
  .string()
  .length(56, "Stellar contract ID must be exactly 56 characters")
  .startsWith("C", "Stellar contract ID must start with 'C'")
  .refine(
    (key) => {
      try {
        return StrKey.isValidContract(key);
      } catch {
        return false;
      }
    },
    { message: "Invalid Stellar contract ID format" }
  );

/**
 * Custom Zod validator for Stellar muxed accounts (M-addresses).
 * Muxed accounts are explicitly rejected for fields that require a
 * plain ed25519 public key, with a clear message.
 */
export const stellarMuxedAccountSchema = z
  .string()
  .length(69, "Stellar muxed account must be exactly 69 characters")
  .startsWith("M", "Stellar muxed account must start with 'M'")
  .refine(
    (key) => {
      try {
        return StrKey.isValidMed25519PublicKey(key);
      } catch {
        return false;
      }
    },
    { message: "Invalid Stellar muxed account format" }
  );

/**
 * Type-safe Stellar contract ID type
 */
export type StellarContractId = z.infer<typeof stellarContractIdSchema>;

/**
 * Type-safe Stellar muxed account type
 */
export type StellarMuxedAccount = z.infer<typeof stellarMuxedAccountSchema>;

/**
 * Type-safe Stellar public key type
 */
export type StellarPublicKey = z.infer<typeof stellarPublicKeySchema>;

/**
 * Validates a Stellar public key and returns the result.
 * @param key - The string to validate as a Stellar public key.
 * @returns An object with `success`, and optionally `data` or `error`.
 */
export function validateStellarPublicKey(key: string): {
  success: boolean;
  data?: StellarPublicKey;
  error?: string;
} {
  const result = stellarPublicKeySchema.safeParse(key);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return {
    success: false,
    error: result.error.issues[0]?.message || "Invalid Stellar public key format",
  };
}