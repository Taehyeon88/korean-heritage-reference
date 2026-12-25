// 항목 하나를 검사해 오류 문장 목록을 돌려준다. validate.mjs와 publish.mjs가 함께 쓴다.
import { readFile } from "node:fs/promises";

export const dataUrl = (name) => new URL(`../docs/data/${name}`, import.meta.url);
export const workUrl = (name) => new URL(`../work/${name}`, import.meta.url);
export const readJson = async (url) => JSON.parse(await readFile(url, "utf8"));

/** gallery 원소는 실을 수 있는 이미지이거나 원문 링크만 있는 것이다. */
function checkPicture(entry, fail) {
  if (!entry?.caption) fail("caption이 없습니다");
  if (!/^https?:\/\//.test(entry?.page)) fail(`잘못된 원문 주소: ${entry?.page}`);
  if (entry?.thumb === undefined && entry?.large === undefined) return;
  if (!entry.thumb || !entry.large) fail("thumb와 large는 둘 다 있어야 합니다");
  if (!entry.alt) fail("이미지 설명(alt)이 없습니다");
  for (const key of ["width", "height"]) if (!(entry[key] > 0)) fail(`${key}는 0보다 큰 수여야 합니다`);
  if (typeof entry.license?.commercial !== "boolean" || typeof entry.license?.modify !== "boolean")
    fail("이용 조건을 모르는 이미지는 싣지 않고 원문 링크만 둡니다");
  if (entry.license?.attribution && !entry.license.credit) fail("출처 표시 문구가 없습니다");
}

/** 1개부터 max개까지 겹치지 않게 담는 배열. */
function checkList(value, key, max, fail) {
  if (!Array.isArray(value) || value.length < 1 || value.length > max) fail(`${key}: 1~${max}개를 담은 배열이어야 합니다`);
  else if (new Set(value).size !== value.length) fail(`${key}: 같은 값이 있습니다`);
}

export function checkItem(item, tags) {
  const errors = [];
  const fail = (message) => errors.push(message);
  if (!/^[a-z0-9-]+$/.test(item.id ?? "")) fail("id는 영문 소문자, 숫자, 하이픈만 씁니다");
  checkList(item.category, "category", 3, fail);
  for (const id of Array.isArray(item.category) ? item.category : [])
    if (!tags.categories.some((c) => c.id === id)) fail(`없는 카테고리: ${id}`);
  checkList(item.topic, "topic", 2, fail); // 값은 아래 태그 검사에서 본다
  if (item.use !== undefined) fail("use는 없어진 항목입니다. 주제(topic)를 쓰세요");
  for (const key of ["title", "summary", "tradition"]) if (!item[key]) fail(`${key}가 비어 있습니다`);
  if ([...String(item.summary ?? "")].length > 300) fail("summary는 300자를 넘을 수 없습니다");
  // 화면이 배열로 읽는 값. 빠지면 사이트 전체가 열리지 않는다.
  for (const key of ["era", "facts", "design", "caution"]) if (!Array.isArray(item[key])) fail(`${key}는 배열이어야 합니다`);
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
  if (item.gallery !== undefined) {
    if (!Array.isArray(item.gallery)) fail("gallery는 배열이어야 합니다");
    else item.gallery.forEach((entry, index) => checkPicture(entry, (message) => fail(`gallery[${index}]: ${message}`)));
  }
  return errors;
}

/** 후보 파일은 항목 형식에 근거(evidence)를 더한 것이다. 게시된 자료를 고치는 후보에는 update: true를 둔다. */
export function checkCandidate(candidate, tags, publishedIds) {
  const errors = checkItem(candidate, tags);
  const published = publishedIds.has(candidate.id);
  if (![undefined, true, false].includes(candidate.update)) errors.push("update는 true 또는 false여야 합니다");
  if (published && !candidate.update) errors.push("이미 게시된 id입니다. 고치는 후보이면 update를 true로 두세요");
  if (!published && candidate.update) errors.push("고칠 자료가 게시되어 있지 않습니다");
  // 먼저 게시된 자료에는 더 긴 글이 있어 후보에서만 검사한다.
  for (const key of ["design", "caution"])
    if ([...[candidate[key] ?? []].flat().join("")].length > 200) errors.push(`${key}: 모두 합쳐 200자를 넘을 수 없습니다`);
  if (candidate.reviewed !== false) errors.push("후보의 reviewed는 false여야 합니다");
  const sources = new Set((candidate.sources ?? []).map((s) => s.url));
  const evidence = Array.isArray(candidate.evidence) ? candidate.evidence : [];
  const fields = ["summary", ...[candidate.facts ?? []].flat().map((_, index) => `facts[${index}]`)];
  for (const field of fields) if (!evidence.some((e) => e.field === field && e.where)) errors.push(`${field}의 근거가 없습니다`);
  for (const { field, url } of evidence) if (!sources.has(url)) errors.push(`${field}의 근거 주소가 sources에 없습니다: ${url}`);
  return errors;
}
