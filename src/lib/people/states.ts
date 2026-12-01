/** Indian states and union territories, ISO 3166-2:IN subdivision codes. */
export const IN_STATE_CODES = [
  "AN", "AP", "AR", "AS", "BR", "CH", "CG", "DH", "DL", "GA", "GJ", "HR",
  "HP", "JK", "JH", "KA", "KL", "LA", "LD", "MP", "MH", "MN", "ML", "MZ",
  "NL", "OD", "PB", "PY", "RJ", "SK", "TN", "TS", "TR", "UP", "UK", "WB",
] as const;
export type InStateCode = (typeof IN_STATE_CODES)[number];
