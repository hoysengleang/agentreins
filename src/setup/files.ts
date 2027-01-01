import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

export const writeJsonAtomic = (file: string, data: unknown): void => writeAtomic(file, JSON.stringify(data, null, 2) + "\n");

/** Write via a sibling temp file and rename so a crash can never truncate the user's config. */
export function writeAtomic(file: string, text: string): void {
  // Follow a symlink (dotfiles setups link settings.json into a repo): update the real file, keep the link.
  const target = existsSync(file) && lstatSync(file).isSymbolicLink() ? realpathSync(file) : file;
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : undefined;
  const tmp = join(dir, `.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, text, mode === undefined ? undefined : { mode });
    if (mode !== undefined) chmodSync(tmp, mode);
    renameSync(tmp, target);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}
