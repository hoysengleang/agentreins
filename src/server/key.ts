// The key of the office page. Without one, anybody with an account on this computer could open the page, read along and
// press your buttons. It stays the same, so your browser has to be let in only once.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const fileIn = (home: string) => join(home, ".agentreins", "key");

/** The key, or null if there is none yet. */
export function readKey(home = homedir()): string | null {
  try {
    return /^[\w-]{22,}$/.exec(readFileSync(fileIn(home), "utf8").trim())?.[0] ?? null;
  } catch {
    return null;
  }
}

/** The key, made the first time. In a home folder that can't be written to, it lasts until the office closes. */
export function officeKey(home = homedir()): string {
  const key = readKey(home) ?? randomBytes(16).toString("base64url"), file = fileIn(home);
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    chmodSync(dirname(file), 0o700); // the history is in there too, and an older folder may be open to everyone
    if (readKey(home) !== key) writeFileSync(file, key + "\n", { mode: 0o600 });
    chmodSync(file, 0o600);
  } catch { /* see above */ }
  return key;
}

const sha = (text: string) => createHash("sha256").update(text).digest();
/** Compares in the same time whether the first or the last letter is wrong. */
export const sameKey = (a: string, b: string): boolean => timingSafeEqual(sha(a), sha(b));

/**
 * What only an office with this key can answer to `nonce`. Any program can take the port of a closed office, so the page
 * and `doctor` ask for this before they show a key. The port is part of it, or that program could fetch the answer from
 * the real office on another one.
 */
export const proofOf = (key: string, port: number, nonce: string): string => createHmac("sha256", key).update(`${port} ${nonce}`).digest("hex");
