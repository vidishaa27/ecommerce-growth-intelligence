import argon2 from "argon2";

// Valid argon2id hash used when an email is not found so login verification
// performs the same work and avoids leaking email existence via timing.
const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRmb3JkdW1teQ$RdescudvJCsgt3ub+b+dWRWJTmaaJObG";

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(
  hash: string | null | undefined,
  password: string,
): Promise<boolean> {
  try {
    return await argon2.verify(hash ?? DUMMY_PASSWORD_HASH, password);
  } catch {
    return false;
  }
}
