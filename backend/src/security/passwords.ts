import argon2 from "argon2";

const DUMMY = await argon2.hash("dummy-password-for-timing", { type: argon2.argon2id });

export const hashPassword = (pw: string): Promise<string> => argon2.hash(pw, { type: argon2.argon2id });

/** Always spends one Argon2 verification (also for unknown users) so response time does not reveal whether the account exists. */
export async function verifyPassword(hash: string | null | undefined, pw: string): Promise<boolean> {
  try { const ok = await argon2.verify(hash ?? DUMMY, pw); return ok && !!hash; } catch { return false; }
}

/** >= 10 chars with upper, lower and a digit. */
export function passwordPolicyErrors(pw: string | undefined): string[] {
  const errs: string[] = [];
  if (!pw || pw.length < 10) errs.push("min_length_10");
  if (!pw || !/[a-z]/.test(pw)) errs.push("lowercase");
  if (!pw || !/[A-Z]/.test(pw)) errs.push("uppercase");
  if (!pw || !/\d/.test(pw)) errs.push("digit");
  return errs;
}
