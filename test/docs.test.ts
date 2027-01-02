// docs/CONNECT.md is all that someone has who connects an agent of their own. So it has to say what the office really does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TOOLS } from "../src/tools.js";
import { SNIPPETS } from "../ui/lib/tools.js";
import { office, quiet } from "./helpers.js";

quiet();
const read = (file: string) => readFileSync(new URL("../" + file, import.meta.url), "utf8").replaceAll("\r\n", "\n"); // git writes those on Windows
const doc = read("docs/CONNECT.md");
/** The rows of the table under a heading, as lists of cells. */
const table = (heading: string) => doc.split(`${heading}\n\n`)[1].split("\n\n").find((part) => part.startsWith("|"))!.split("\n").slice(2).map((row) => row.split("|").slice(1, -1).map((cell) => cell.trim()));
const names = (text: string) => [...text.matchAll(/`(\w+)`/g)].map((m) => m[1]);

test("the guide lists every agent, and only those tried with the real one say so", () => {
  const rows = doc.split("\n").filter((l) => /^\| .* \| `\w+` \| /.test(l)).map((l) => l.split("|").map((cell) => cell.trim()));
  assert.deepEqual(rows.map((r) => [r[1], r[2], r[3].startsWith("Yes")]), TOOLS.map((t) => [t.name, `\`${t.command}\``, t.tried]));
  assert.ok(rows.every((r) => /^(Yes, \d|Not yet$)/.test(r[3])));
});

test("the guide lists every event, field and answer of the open format", async () => {
  const o = await office();
  try {
    const { error } = (await o.call("POST", "/hooks/any", { event: "?" })).json();
    assert.deepEqual(table("### Events").flatMap((r) => names(r[0])), error.split("Use one of: ")[1].split(", "));
    const code = read("src/events/dialects.ts"), open = code.slice(code.indexOf("function fromAnyone"), code.indexOf("/** A name to show."));
    const used = new Set([...open.matchAll(/\braw\.(\w+)/g)].map((m) => m[1]).filter((f) => f !== "event"));
    assert.deepEqual(table("### Fields").flatMap((r) => names(r[0])).sort(), [...used].sort());
    const answers = read("src/hooks/replies.ts"), own = answers.slice(answers.indexOf("function anyone"));
    for (const word of table("### Answers").flatMap((r) => names(r[0]))) assert.ok(word === "ask" || own.includes(`"${word}"`), word);
    assert.equal(table("### Answers").length, 5);
  } finally { o.close(); }
});

test("the examples in the guide are the ones on the page, and they work", async () => {
  assert.ok(doc.includes("```python\n" + SNIPPETS.python({ port: 7788, project: "shop" }) + "\n```"));
  const o = await office();
  try {
    const { body } = /curl http:\/\/127\.0\.0\.1:7788\/hooks\/any -d '(?<body>.+)'/.exec(doc)!.groups!;
    assert.match((await o.call("POST", "/hooks/any", body)).json().note, /installed agentreins/);
    const team = await o.team("shop");
    assert.deepEqual([team.source, team.task, team.agents.length], ["my-agent", "Fix the login", 1], "that alone gives it a desk");
  } finally { o.close(); }
});
