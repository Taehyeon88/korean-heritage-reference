// 자료 현황: node .claude/skills/next-task/status.mjs
import { existsSync, readdirSync, statSync } from "node:fs";
import { checkCandidate, dataUrl, readJson, workUrl } from "../../../tools/check.mjs";

const tags = await readJson(dataUrl("tags.json"));
const { items } = await readJson(dataUrl("items.json"));
const ids = new Set(items.map((item) => item.id));

console.log(`게시된 자료 ${items.length}개 (대표 카테고리 기준, 괄호는 추가로 넣은 자료)`);
for (const { id, label } of tags.categories) {
  const main = items.filter((item) => item.category[0] === id).length;
  const extra = items.filter((item) => item.category.indexOf(id) > 0).length;
  console.log(`  ${label}: ${main}${extra ? ` (+${extra})` : ""}`);
}
const waiting = items.filter((item) => !item.reviewed);
console.log(`사람 확인 전 ${waiting.length}개${waiting.length ? `: ${waiting.map((item) => item.title).join(", ")}` : ""}`);

const folder = workUrl("candidates/");
const files = existsSync(folder) ? readdirSync(folder).filter((file) => file.endsWith(".json")) : [];
const lines = [];
for (const file of files) {
  const review = workUrl(`reviews/${file}`);
  try {
    const { evidence, tagSuggestions, notes, update, ...candidate } = await readJson(workUrl(`candidates/${file}`));
    const published = items.find((item) => item.id === candidate.id);
    if (published && JSON.stringify({ ...candidate, reviewed: published.reviewed }) === JSON.stringify(published)) continue; // 이미 게시됨
    const fresh = existsSync(review) && statSync(review).mtimeMs >= statSync(workUrl(`candidates/${file}`)).mtimeMs;
    const errors = checkCandidate({ evidence, update, ...candidate }, tags, ids);
    const state = errors.length ? `형식 오류 ${errors.length}개` : fresh ? `검증 판정 "${(await readJson(review)).verdict}"` : "검증 필요";
    lines.push(`  ${candidate.id} (${candidate.title}): ${state}`);
  } catch (error) {
    lines.push(`  ${file}: 읽지 못함 (${error.message})`);
  }
}
console.log(`대기 중인 후보 ${lines.length}개`);
if (lines.length) console.log(lines.join("\n"));
