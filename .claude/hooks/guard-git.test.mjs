// 훅 시험: node --test .claude/hooks/guard-git.test.mjs
// 임시 저장소를 만들어 실제 stage 상태로 확인한다.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const hook = fileURLToPath(new URL("./guard-git.mjs", import.meta.url));
const project = fileURLToPath(new URL("../../", import.meta.url));
let repo;
let other;
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, stdio: "pipe" });
const put = (file, text) => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), text); };
const stage = (file, text = "x") => { put(file, text); git("add", "-f", "--", file); };
const run = (command, { cwd = repo, tool = "Bash" } = {}) =>
  spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name: tool, tool_input: { command }, cwd }), encoding: "utf8" });
const blocked = (command, pattern, options) => { const r = run(command, options); assert.equal(r.status, 2, `막혀야 함: ${command}`); assert.match(r.stderr, pattern); };
const passes = (command, options) => { const r = run(command, options); assert.equal(r.status, 0, `통과해야 함: ${command}\n${r.stderr}`); };

before(() => {
  repo = mkdtempSync(join(tmpdir(), "guard-git-"));
  other = mkdtempSync(join(tmpdir(), "guard-git-other-"));
  execFileSync("git", ["init", "-q"], { cwd: other });
  git("init", "-q");
  cpSync(join(project, "docs/data"), join(repo, "docs/data"), { recursive: true });
  for (const name of ["check.mjs", "validate.mjs"]) cpSync(join(project, "tools", name), join(repo, "tools", name));
  git("add", ".");
  git("commit", "-qm", "init");
});
beforeEach(() => { git("reset", "-q", "--hard"); git("clean", "-fdq"); });
after(() => { for (const dir of [repo, other]) rmSync(dir, { recursive: true, force: true }); });

test("되돌리기 어려운 명령을 막는다", () => {
  for (const c of ["git push --force", "git push -f origin main", "git push origin +main", "git push --force-with-lease", "git -C sub push -f"]) blocked(c, /강제 푸시/);
  for (const c of ["git reset --hard HEAD~1", "cd x && git reset --hard", "if true; then git reset --hard; fi"]) blocked(c, /reset --hard/);
  for (const c of ["git clean -fd", "git clean --force"]) blocked(c, /clean/);
  blocked("git push --force", /강제 푸시/, { tool: "PowerShell" });
});

test("비슷하지만 안전한 명령은 통과한다", () => {
  for (const c of ["git push origin main", "git push -u origin feat-f", "git reset -q file", "git clean -n", "git clean -nfd", "git status", "echo \"git push --force\"",
    "grep -n 'git reset --hard' CLAUDE.md", "cat > a.md <<'E'\ngit push --force\nE\necho 끝", "git log --grep commit", "ls"]) passes(c);
});

test("정해진 접두어를 요구한다", () => {
  stage("기획안.md");
  blocked("git commit -m '수정'", /접두어/);
  blocked("git commit -m '[기타] 수정'", /접두어/);
  passes("git commit -m '[문서] 수정'");
  passes("git commit -q -F - <<'E'\n[문서] git push --force 설명 추가\n\n- git add 순서 설명\nE\ngit log --oneline -1");
  passes("git commit -m \"$(cat <<'E'\n[문서] 수정\nE\n)\"");
  passes("git commit -m @'\n[문서] 수정\n'@", { tool: "PowerShell" });
});

test("커밋될 파일을 검사할 수 없는 방식을 막는다", () => {
  stage("기획안.md");
  for (const c of ["git commit -am '[문서] a'", "git commit --all -m '[문서] a'", "git commit -m '[문서] a' -- b.md"]) blocked(c, /stage하지 않은/);
  blocked("git commit --amend -m '[문서] a'", /amend/);
  blocked("git commit --no-verify -m '[문서] a'", /건너뛰는/);
  blocked("git add a && git commit -m '[문서] a'", /한 명령/);
});

test("공개하면 안 되는 파일을 막는다", () => {
  stage("work/candidates/a.json");
  blocked("git commit -m '[자료] a'", /work\/candidates/);
  git("reset", "-q", "--hard");
  stage(".env.local");
  blocked("git commit -m '[툴] a'", /\.env/);
});

test("AI 규칙은 따로 커밋한다", () => {
  stage("CLAUDE.md");
  blocked("git commit -m '[문서] a'", /접두어/);
  stage("AI_워크플로우_설계.md");
  passes("git commit -m '[클로드] a'");
  stage("docs/js/app.js");
  blocked("git commit -m '[클로드] a'", /섞였습니다/);
});

test("사이트 변경에는 문서 접두어를 쓰지 않는다", () => {
  stage("docs/js/app.js");
  blocked("git commit -m '[문서] a'", /접두어/);
  passes("git commit -m '[화면] a'");
});

test("자료 검사를 통과해야 커밋한다", () => {
  const file = "docs/data/items.json";
  const data = JSON.parse(readFileSync(join(repo, file), "utf8"));
  data.items[0].title = "바꾼 제목";
  stage(file, JSON.stringify(data));
  passes("git commit -m '[자료] a'");
  data.items[0].era = ["없는 시대"];
  put(file, JSON.stringify(data));
  blocked("git commit -m '[자료] a'", /stage하지 않은 변경/);
  git("add", file);
  blocked("git commit -m '[자료] a'", /없는 시대/);
});

test("다른 저장소의 커밋은 검사하지 않는다", () => passes("git commit -m 'a'", { cwd: other }));
