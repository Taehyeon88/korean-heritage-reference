// 게시된 자료 검사: node tools/validate.mjs
// 후보 파일 검사:   node tools/validate.mjs work/candidates/<id>.json ...
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkCandidate, checkItem, dataUrl, readJson } from "./check.mjs";

const files = process.argv.slice(2);
const tags = await readJson(dataUrl("tags.json"));
const { items } = await readJson(dataUrl("items.json"));
const ids = new Set(items.map((item) => item.id));
const errors = [];

if (files.length) {
  for (const file of files) {
    const add = (message) => errors.push(`${file}: ${message}`);
    try {
      const candidate = await readJson(pathToFileURL(resolve(file)));
      if (basename(file, ".json") !== candidate.id) add("파일 이름과 id가 다릅니다");
      checkCandidate(candidate, tags, ids).forEach(add);
    } catch (error) {
      add(`읽지 못했습니다 (${error.message})`);
    }
  }
} else {
  const seen = new Set();
  for (const item of items) {
    const found = checkItem(item, tags);
    if (seen.has(item.id)) found.push("id가 겹칩니다");
    seen.add(item.id);
    errors.push(...found.map((message) => `${item.id ?? "(id 없음)"}: ${message}`));
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(files.length ? `후보 ${files.length}개 검사 통과` : `자료 ${items.length}개 검사 통과`);
