// 승인한 후보만 게시하거나, 게시된 자료를 후보로 바꾼다: node tools/publish.mjs <id> ...
// 하나라도 문제가 있으면 아무것도 바꾸지 않는다.
// reviewed는 사람이 직접 확인했다는 표시라 여기서 true로 바꾸지 않는다.
import { stat, writeFile } from "node:fs/promises";
import { checkCandidate, dataUrl, readJson, workUrl } from "./check.mjs";

const wanted = [...new Set(process.argv.slice(2))];
if (!wanted.length) {
  console.error("승인한 id를 적으세요: node tools/publish.mjs <id> ...");
  process.exit(1);
}

const tags = await readJson(dataUrl("tags.json"));
const data = await readJson(dataUrl("items.json"));
const ids = new Set(data.items.map((item) => item.id));
const errors = [];
const approved = [];

for (const id of wanted) {
  const add = (message) => errors.push(`${id}: ${message}`);
  if (!/^[a-z0-9-]+$/.test(id)) { add("잘못된 id입니다"); continue; }
  const candidateFile = workUrl(`candidates/${id}.json`);
  const reviewFile = workUrl(`reviews/${id}.json`);
  try {
    const [candidate, review] = [await readJson(candidateFile), await readJson(reviewFile)];
    if (candidate.id !== id || review.id !== id) add("파일 이름과 id가 다릅니다");
    if (review.verdict !== "통과") add(`검증 판정이 "${review.verdict}"입니다`);
    if ((await stat(reviewFile)).mtimeMs < (await stat(candidateFile)).mtimeMs) add("검증한 뒤 후보가 바뀌었습니다. 다시 검증하세요");
    checkCandidate(candidate, tags, ids).forEach(add);
    const { evidence, tagSuggestions, notes, update, ...item } = candidate;
    approved.push({ ...item, reviewed: false });
  } catch (error) {
    add(`후보나 검증 결과를 읽지 못했습니다 (${error.message})`);
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
const now = new Date();
data.updated = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
let updated = 0;
for (const item of approved) {
  const index = data.items.findIndex((old) => old.id === item.id);
  if (index < 0) data.items.push(item);
  else { data.items[index] = item; updated += 1; }
}
await writeFile(dataUrl("items.json"), `${JSON.stringify(data, null, 2)}\n`);
console.log(`자료 ${approved.length - updated}개 게시, ${updated}개 수정, 전체 ${data.items.length}개`);
