// The whole module, not `{ styleText }`: a missing named import would crash old Node versions
// before cli.ts can tell people which version they need.
import util from "node:util";
import { readFileSync } from "node:fs";
import { plain } from "./events/words.js";

// Colors only show in a real terminal; styleText turns them off for pipes, files and NO_COLOR.
export const bold = (text: string) => util.styleText("bold", text);
export const dim = (text: string) => util.styleText("dim", text);
export const green = (text: string) => util.styleText(["bold", "green"], text);
export const cmd = (text: string) => util.styleText("cyan", text);
export const red = (text: string) => util.styleText(["bold", "red"], text);
export const yellow = (text: string) => util.styleText("yellow", text);

/** How people start agentreins. npm refused the name "agentreins", so the package has a longer one than the command. */
export const RUN = "npx agentreins-office";
export const DEFAULT_PORT = 7788;
/** How any agent talks to the office. On GitHub, because docs/ isn't in the package. */
export const GUIDE = "https://github.com/hoysengleang/agentreins/blob/main/docs/CONNECT.md";
export const version = (): string => JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
/** The flag a command needs so it talks to the same office, if any. */
export const portFlag = (port: number) => (port === DEFAULT_PORT ? "" : ` --port ${port}`);

/** Say on one line what went wrong. The reason can hold somebody else's words. */
export const complain = (what: string, err: unknown): void => console.error(`agentreins: ${what}: ${plain(err instanceof Error ? err.message : String(err))}`);

/** "a, b and c" */
export const list = (words: string[], last = "and") => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`);

/** Print label/value pairs in two lined-up columns. */
export function rows(pairs: [string, string][]): void {
  const width = Math.max(...pairs.map(([label]) => label.length)) + 3;
  for (const [label, value] of pairs) console.log(`  ${dim(label.padEnd(width))}${value}`);
}
