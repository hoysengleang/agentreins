import { test } from "node:test";
import assert from "node:assert/strict";
import { hideSecrets, withoutBlocks } from "../../src/events/secrets.js";
import { normalizeHook } from "../../src/events/normalize.js";

// Put together here, so no scanner takes this file for a leak.
const KEY = "a1B2".repeat(10), S = "hunter2";

test("passwords and keys in a command are hidden, and the rest stays readable", () => {
  const cases: [string, string][] = [
    [`psql postgres://app:${S}@localhost:5432/shop -c 'select 1'`, "psql postgres://app:***@localhost:5432/shop -c 'select 1'"],
    [`psql "postgres://app:p@ss@db/shop"`, `psql "postgres://app:***@db/shop"`],
    [`redis-cli -u redis://:${S}@localhost`, "redis-cli -u redis://:***@localhost"],
    [`DATABASE_URL=mysql://root:${S}@db/x cargo run`, "DATABASE_URL=mysql://root:***@db/x cargo run"],
    [`PGPASSWORD=${S} pg_dump shop`, "PGPASSWORD=*** pg_dump shop"],
    [`MYSQL_PWD='two words' mysql`, "MYSQL_PWD=*** mysql"],
    [`export DB_PASS="${S}"; cargo test`, "export DB_PASS=***; cargo test"],
    [`AWS_SECRET_ACCESS_KEY=${KEY} aws s3 ls`, "AWS_SECRET_ACCESS_KEY=*** aws s3 ls"],
    [`mysqldump -u root -p${S} shop > a.sql`, "mysqldump -u root -p*** shop > a.sql"],
    [`docker exec db mysql -uroot -p'${S}' shop`, "docker exec db mysql -uroot -p*** shop"],
    [`mysql --password=${S} --host db`, "mysql --password=*** --host db"],
    [`tool login --password ${S} --user me`, "tool login --password *** --user me"],
    [`tool --api-key ${KEY}`, "tool --api-key ***"],
    [`redis-cli -h db -a ${S} ping`, "redis-cli -h db -a *** ping"],
    [`mongosh -u root -p ${S} shop`, "mongosh -u root -p *** shop"],
    [`sshpass -p ${S} ssh me@host`, "sshpass -p *** ssh me@host"],
    [`docker login -u me -p ${S} ghcr.io`, "docker login -u me -p *** ghcr.io"],
    [`sqlcmd -S db -U sa -P ${S} -Q "select 1"`, `sqlcmd -S db -U sa -P *** -Q "select 1"`],
    [`curl -u me:${S} https://x.dev`, "curl -u me:*** https://x.dev"],
    [`curl -H "Authorization: Bearer ${KEY}" https://x.dev`, `curl -H "Authorization: Bearer ***" https://x.dev`],
    [`curl -H 'x-api-key: ${KEY}' https://x.dev`, "curl -H 'x-api-key: ***' https://x.dev"],
    [`curl -d '{"user":"me","password":"${S}"}' https://x.dev`, `curl -d '{"user":"me","password":***}' https://x.dev`],
    [`curl -d "{\\"password\\":\\"${S}\\",\\"a\\":1}" https://x.dev`, `curl -d "{\\"password\\":***,\\"a\\":1}" https://x.dev`],
    [`curl "https://x.dev/a?token=${KEY}&page=2"`, `curl "https://x.dev/a?token=***&page=2"`],
    [`echo ghp_${KEY}`, "echo ***"],
    [`OPENAI=sk-proj-${KEY} node a.js`, "OPENAI=*** node a.js"],
    [`the admin password: ${S} doesn't work`, "the admin password: *** doesn't work"],
    [`if (password === "${S}")`, "if (password === ***)"],
  ];
  for (const [text, expected] of cases) assert.equal(hideSecrets(text), expected);
});

test("everyday lines stay exactly as they are", () => {
  for (const text of [
    "cargo test --workspace", "docker run -p 5432:5432 postgres:17", "docker login --password-stdin ghcr.io", "mysql -u root -p shop", "mysql -h db -P 3306 --protocol=tcp",
    "tool --max-tokens 100 --token-file key.txt", "mkdir -p src/auth", "ssh -p 2222 me@host", "git clone git@github.com:me/shop.git", "curl http://localhost:3000/users/me@x.dev",
    "curl -u me https://x.dev", "src/password-reset.ts", "Add password reset with Bearer authentication", "PWD=/tmp ls", "grep -rn password src", "GITHUB_TOKEN=$(gh auth token) npm test",
    "npx tsc --noEmit", "https://docs.rs/tokio/latest/tokio/", "Fix the token refresh", "task-list-of-things-to-do-tomorrow", "",
  ]) assert.equal(hideSecrets(text), text);
});

test("a secret never reaches the saved line, not even when the line is cut", () => {
  const summary = (command: string) => normalizeHook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } }, "claude-code").summary!;
  assert.equal(summary(`PGPASSWORD=${S}\n  psql`), "PGPASSWORD=*** psql");
  for (let pad = 150; pad < 215; pad++) assert.ok(!summary(`${"x".repeat(pad)} postgres://app:${S}@db/shop`).includes("hun"), `cut at ${pad}`);
  assert.ok(!summary(`curl -H "Authorization: Bearer ${"a1".repeat(1970)}" postgres://app:${S}@db/shop`).includes("hun"));
  const prompt = normalizeHook({ hook_event_name: "UserPromptSubmit", prompt: `use postgres://app:${S}@db/shop` }, "codex");
  assert.equal(prompt.summary, "use postgres://app:***@db/shop");
});

test("a block of text in a command is left out, and the commands around it stay", () => {
  for (const [command, left] of [
    ["cat <<-END | sh\n\tsecret\n\tEND\nls", "cat <<-END | sh\n…\n\tEND\nls"],
    ["cat <<EOF\nEOFX secret\n  EOFS secret\nEOF\nls", "cat <<EOF\n…\nEOF\nls"],
    ["cat <<A <<\"B C\"\nsecret\nA\nsecret\nB C\nls", "cat <<A <<\"B C\"\n…\nA\n…\nB C\nls"],
    ['git commit -m "$(cat <<\'EOF\'\nsecret\nEOF\n)"', 'git commit -m "$(cat <<\'EOF\'\n…\nEOF\n)"'],
    ['bash -c "cat <<EOF\nsecret\nEOF"; ls', 'bash -c "cat <<EOF\n…\nEOF"; ls'],
    ["python3 - <<PY\r\nsecret\r\nPY\r\nls", "python3 - <<PY\n…\nPY\nls"],
    ["cat <<'EOF'\nsecret, and no end", "cat <<'EOF'\n…"],
    ["$a = @'\nsecret\n'@\n$a | Set-Content a.txt", "$a = @'\n…\n'@\n$a | Set-Content a.txt"],
  ]) assert.equal(withoutBlocks(command), left);
  for (const same of ["ls", "echo $((1 << 4))\nrm -r x", "cat <<< word\nls", "cat a <<EOF", "npm test\nnpm run build"]) assert.equal(withoutBlocks(same), same);
  const start = performance.now();
  for (const odd of ["<<a\n".repeat(2e5), "<<a\na\n".repeat(1e5), "<<a ".repeat(2e5) + "\nx", "<<'".repeat(2e5) + "\nx", "@'\n".repeat(2e5), "<<-" + "\t".repeat(1e6) + "\nx"]) withoutBlocks(odd);
  assert.ok(performance.now() - start < 1500, `${performance.now() - start} ms`);
});

test("an odd or huge line is handled quickly", () => {
  const start = performance.now();
  for (const text of ["a".repeat(1e6), "mysql ".repeat(2e5), "password".repeat(1e5), "a://".repeat(2e5), "--token ".repeat(1e5), 'password="' + "\\".repeat(1e6), "curl -u ".repeat(1e5), "authorization: ".repeat(1e5), " ".repeat(1e6)]) hideSecrets(text);
  assert.ok(performance.now() - start < 500, `${performance.now() - start} ms`);
});
