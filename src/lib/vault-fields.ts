/** Sensitive employee fields that live only in the encrypted vault. */
export const VAULT_FIELDS = ["aadhaar", "pan", "uan", "bankAccount", "ifsc", "nominee"] as const;
export type VaultField = (typeof VAULT_FIELDS)[number];

export type VaultDto = Record<VaultField, string | null>;
