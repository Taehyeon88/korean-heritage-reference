// PreToolUse 훅: 되돌리기 어려운 git 명령을 막고, 커밋될 파일을 검사한다.
// 막을 때는 이유와 대신 할 일을 stderr에 적고 2로 끝난다. 나머지는 0으로 끝난다.
// 실수를 막는 장치다. bash -c "..."처럼 따옴표 안에 숨긴 명령은 보지 못한다.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PREFIXES = ["[자료]", "[화면]", "[툴]", "[문서]", "[클로드]"];

function block(reason, instead) {
  console.error(`차단됨: ${reason}\n대신: ${instead}`);
  process.exit(2);
}

/** 실행되지 않는 글(heredoc 본문, 따옴표 안)을 비우고 명령 단위로 나눠 git 명령만 고른다. */
function gitCalls(command) {
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|\)|$)/g, "$3")
    .replace(/@(['"])\r?\n[\s\S]*?\n\1@/g, '""')
    .replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""')
    .split(/\n|;|&&|\|\|?|&|\(|\)|\{|\}/)
    .map((part) => part.match(/^\s*(?:(?:then|do|else|if|!|time|command|\w+=\S*)\s+)*git(?:\.exe)?\s+(?:-[cC]\s+\S+\s+|--?[\w-]+(?:=\S+)?\s+)*([a-z-]+)(?=\s|$)(.*)$/))
    .filter(Boolean)
    .map(([, name, rest]) => {
      const args = rest.trim().split(/\s+/).filter(Boolean);
      // -qam처럼 묶은 짧은 옵션. 값을 받는 글자 뒤는 옵션이 아니다.
      const short = args.filter((a) => /^-[A-Za-z]/.test(a)).map((a) => a.slice(1).replace(/[mFCctuS].*$/, "")).join("");
      return { name, args, has: (letter, ...long) => short.includes(letter) || args.some((a) => long.includes(a.split("=")[0])) };
    });
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
const command = input.tool_input?.command;
if (!["Bash", "PowerShell"].includes(input.tool_name) || !command?.includes("git")) process.exit(0);
const calls = gitCalls(command);

for (const { name, args, has } of calls) {
  if (name === "push" && (has("f", "--force", "--force-with-lease") || args.some((a) => /^\+./.test(a))))
    block("강제 푸시는 원격의 커밋을 지울 수 있습니다", "git revert로 새 커밋을 만들고, 꼭 필요하면 사용자가 직접 실행하게 합니다");
  if (name === "reset" && args.includes("--hard"))
    block("git reset --hard는 커밋하지 않은 작업을 지웁니다", "git stash나 git revert를 쓰고, 꼭 필요하면 사용자가 직접 실행하게 합니다");
  if (name === "clean" && has("f", "--force") && !has("n", "--dry-run"))
    block("git clean -f는 추적하지 않는 파일을 영구 삭제합니다", "git clean -n으로 목록만 보여 주고 사용자가 정하게 합니다");
}

const commits = calls.filter((call) => call.name === "commit");
if (!commits.length) process.exit(0);

const cwd = input.cwd ?? process.cwd();
const git = (...args) => execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
let root;
try {
  root = git("rev-parse", "--show-toplevel").trim();
} catch {
  process.exit(0);
}
if (!existsSync(join(root, "tools/validate.mjs"))) process.exit(0); // 다른 저장소

for (const { args, has } of commits) {
  if (has("a", "--all") || has("i", "--include") || has("o", "--only") || args.includes("--"))
    block("stage하지 않은 변경까지 커밋됩니다", "이번 작업 파일만 git add -- <파일>로 stage한 뒤 커밋합니다");
  if (args.includes("--amend")) block("git commit --amend는 이미 만든 커밋을 바꿉니다", "새 커밋을 만듭니다");
  if (has("n", "--no-verify")) block("검사를 건너뛰는 커밋입니다", "막힌 원인을 고친 뒤 커밋합니다");
}
if (commits.length > 1 || calls.some(({ name }) => ["add", "rm", "mv", "restore", "reset"].includes(name)))
  block("커밋과 stage 변경을 한 명령에서 실행하면 커밋될 파일을 검사할 수 없습니다", "git add를 먼저 실행하고, 커밋은 다음 명령으로 하나씩 실행합니다");

const prefix = command.slice(command.search(/\bcommit\b/)).match(/\[[^\]\n]*\]/)?.[0];
if (!PREFIXES.includes(prefix))
  block(`커밋 메시지에 정해진 접두어가 없습니다 (찾은 것: ${prefix ?? "없음"})`, `메시지를 ${PREFIXES.join(" ")} 중 하나로 시작합니다`);

const staged = git("diff", "--cached", "--name-only").split("\n").filter(Boolean);
const secret = staged.filter((file) => /^work\//.test(file) || /(^|\/)\.env(\.|$)/.test(file));
if (secret.length) block(`공개 저장소에 올리면 안 되는 파일입니다: ${secret.join(", ")}`, "git restore --staged -- <파일>로 뺍니다");

const isRule = (file) => /^\.claude\//.test(file) || file === "CLAUDE.md";
if (staged.some(isRule)) {
  const mixed = staged.filter((file) => !isRule(file) && !["AI_워크플로우_설계.md", "README.md"].includes(file));
  if (mixed.length) block(`AI 규칙과 다른 파일이 한 커밋에 섞였습니다: ${mixed.join(", ")}`, "git restore --staged로 나눠 따로 커밋합니다");
  if (prefix !== "[클로드]") block(`AI 규칙 변경인데 접두어가 ${prefix}입니다`, "[클로드]를 씁니다");
} else if (staged.some((file) => /^(docs|tools)\//.test(file)) && ["[문서]", "[클로드]"].includes(prefix)) {
  block(`사이트나 스크립트 변경인데 접두어가 ${prefix}입니다`, "[자료], [화면], [툴] 중에서 고릅니다");
}

const checked = ["docs/data", "tools/check.mjs", "tools/validate.mjs"];
if (staged.some((file) => checked.some((path) => file.startsWith(path)))) {
  if (git("-C", root, "diff", "--name-only", "--", ...checked).trim())
    block("자료나 검사 스크립트에 stage하지 않은 변경이 남아 있어 커밋될 내용을 검사할 수 없습니다", "함께 stage하거나, 이번 작업이 아니면 사용자에게 알립니다");
  const result = spawnSync(process.execPath, [join(root, "tools/validate.mjs")], { encoding: "utf8" });
  if (result.status !== 0) block(`자료 검사를 통과하지 못했습니다\n${result.stderr.trim()}`, "오류를 고치고 node tools/validate.mjs를 통과시킵니다");
}
