// 자료 파일 검사: node tools/validate.mjs
// 태그 목록에 없는 값, 빠진 출처, 중복 id를 찾는다.
import { readFile } from "node:fs/promises";

const read = async (name) => JSON.parse(await readFile(new URL(`../docs/data/${name}`, import.meta.url), "utf8"));
const tags = await read("tags.json");
const { items } = await read("items.json");
const errors = [];
const seen = new Set();
const categories = new Set(tags.categories.map((c) => c.id));

for (const item of items) {
  const fail = (message) => errors.push(`${item.id ?? "(id 없음)"}: ${message}`);
  if (!/^[a-z0-9-]+$/.test(item.id ?? "")) fail("id는 영문 소문자, 숫자, 하이픈만 씁니다");
  if (seen.has(item.id)) fail("id가 겹칩니다");
  seen.add(item.id);
  if (!categories.has(item.category)) fail(`없는 카테고리: ${item.category}`);
  for (const key of ["title", "summary", "tradition"]) if (!item[key]) fail(`${key}가 비어 있습니다`);
  for (const facet of tags.facets) {
    if (facet.id === "license") continue; // 이용 조건은 화면에서 계산한다
    for (const value of [item[facet.id] ?? []].flat())
      if (!facet.values.includes(value)) fail(`${facet.label}에 없는 태그: ${value}`);
  }
  if (!item.sources?.length) fail("출처가 없습니다");
  for (const source of item.sources ?? []) if (!/^https?:\/\//.test(source.url)) fail(`잘못된 출처 주소: ${source.url}`);
  for (const key of ["commercial", "modify"])
    if (![true, false, null].includes(item.license?.[key])) fail(`license.${key}는 true, false, null 중 하나여야 합니다`);
  if (item.license?.attribution && !item.license.credit) fail("출처 표시 문구가 없습니다");
  if (item.image) {
    if (!item.image.alt) fail("이미지 설명(alt)이 없습니다");
    if (item.license?.commercial == null || item.license?.modify == null)
      fail("이용 조건을 모르는 이미지는 싣지 않고 원문 링크만 둡니다");
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`자료 ${items.length}개 검사 통과`);
