// Reads and writes the files of a project, and your settings. A project can come from somebody else: what lies there under
// a settings file's name may be a pipe, a device, a huge file, or a link to one of your own files.
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

const CHUNK = 1 << 16;
/** Far more than any settings file or plugin needs. */
const MAX_FILE = 5 << 20;

/** The text of a plain file, or its first part: then `max` cuts it off. Null if there's no such file. It throws instead of waiting for a pipe or filling the memory. */
export function readText(file: string, { max = MAX_FILE, cut = false } = {}): string | null {
  if (!existsSync(file)) return null;
  const f = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)); // or opening a pipe waits until someone writes in it
  try {
    if (!fstatSync(f).isFile()) throw new Error(`${file} isn't a plain file`);
    const parts: Buffer[] = [];
    for (let size = 0; ;) {
      const part = Buffer.allocUnsafe(CHUNK), n = readSync(f, part);
      parts.push(part.subarray(0, n));
      size += n;
      if (!n || (cut && size >= max)) return Buffer.concat(parts).subarray(0, max).toString("utf8");
      if (size > max) throw new Error(`${file} is far too big for what it should be`);
    }
  } finally {
    closeSync(f);
  }
}

/** The same for a file that only counts if it can be read. */
export function tryText(file: string, how?: Parameters<typeof readText>[1]): string | null {
  try { return readText(file, how); } catch { return null; }
}

export function readSettings(file: string): any {
  const text = readText(file) ?? "";
  if (!text.trim()) return {};
  try {
    const settings = JSON.parse(text);
    if (typeof settings === "object" && settings && !Array.isArray(settings)) return settings;
  } catch { /* said below */ }
  throw new Error(`${file} is not valid JSON${/^\s*\/[/*]/m.test(text) ? " (it has comments in it)" : ""}. Fix it first; agentreins won't overwrite it.`);
}

/** Before writing into a project: throws if a link in it leads to somewhere else. A cloned one could make us write in your own files. */
export function stayInside(project: string, file: string): void {
  let there = file;
  while (!existsSync(there)) there = dirname(there);
  const real = realpathSync(there), out = relative(realpathSync(project), real);
  if (out === ".." || out.startsWith(".." + sep) || isAbsolute(out)) throw new Error(`${there} leads out of this project, to ${real}. agentreins doesn't write there. Connect the project that file belongs to, or put a plain one in its place.`);
}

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
