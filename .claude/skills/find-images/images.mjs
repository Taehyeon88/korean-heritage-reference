// 자료별 이미지 수를 보거나, 후보의 이미지가 열리고 크기가 맞는지 검사한다.
//   node .claude/skills/find-images/images.mjs
//   node .claude/skills/find-images/images.mjs <id> ... [--save <폴더>]
// 후보가 없으면 게시본을 검사한다. 자료 파일은 고치지 않는다.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = async (path) => JSON.parse(await readFile(join(root, path), "utf8"));
const loadable = (item) => [item.image, ...(item.gallery ?? [])].filter((image) => image?.large);

const args = process.argv.slice(2);
const at = args.indexOf("--save");
const folder = at < 0 ? null : args[at + 1];
if (at >= 0 && !folder) fail("--save 뒤에 폴더를 적으세요");
const ids = at < 0 ? args : args.filter((_, i) => i !== at && i !== at + 1);
const { items } = await read("docs/data/items.json");

if (!ids.length) {
  if (folder) fail("--save를 쓰려면 id를 적으세요");
  const rows = items.map((item) => ({ item, count: loadable(item).length })).sort((a, b) => a.count - b.count);
  for (const { item, count } of rows) {
    const links = (item.gallery ?? []).filter((image) => !image.large).length;
    console.log(`${count}장 | 링크 ${links}개 | ${item.image ? "대표 있음" : "대표 없음"} | ${item.id} | ${item.title}`);
  }
  process.exit();
}

let bad = 0;
if (folder) await mkdir(folder, { recursive: true });
for (const id of ids) {
  const draft = await candidate(id);
  const item = draft ?? items.find((entry) => entry.id === id);
  if (!item) {
    bad++;
    console.log(`오류 | ${id} | 후보와 게시본에 없는 id입니다`);
    continue;
  }
  const images = loadable(item);
  console.log(`${id} | ${draft ? "후보" : "게시본"} | ${images.length}장`);
  const lines = await Promise.all(images.map((image, i) => check(id, image, i)));
  lines.forEach((line) => console.log(line));
}
console.log(bad ? `문제 ${bad}개` : "이미지 검사 통과");
process.exitCode = bad ? 1 : 0;

async function candidate(id) {
  try {
    return await read(`work/candidates/${id}.json`);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function check(id, image, i) {
  const problems = [];
  const [large, thumb] = await Promise.all([download(image.large), image.thumb === image.large ? null : download(image.thumb)]);
  if (large.error) problems.push(`큰 이미지: ${large.error}`);
  if (thumb?.error) problems.push(`작은 이미지: ${thumb.error}`);
  if (thumb?.data && !measure(thumb.data)) problems.push("작은 이미지: 이미지로 읽지 못했습니다. 브라우저에서 확인하세요");
  const size = large.data && measure(large.data);
  if (large.data && !size) problems.push("크기를 읽지 못했습니다. 브라우저에서 확인하세요");
  if (size && (size.width !== image.width || size.height !== image.height)) {
    problems.push(`적힌 크기 ${image.width}x${image.height}, 실제 ${size.width}x${size.height}`);
  }
  let saved = "";
  if (folder && size) {
    saved = join(folder, `${id}-${i}.${size.type}`);
    await writeFile(saved, large.data);
  }
  bad += problems.length;
  const kb = large.data ? `${Math.round(large.data.length / 1024)}KB` : "-";
  return [problems.length ? "오류" : "정상", `${id} ${i}`, size ? `${size.width}x${size.height}` : "-", kb, image.caption ?? image.alt, ...problems, saved].filter(Boolean).join(" | ");
}

async function download(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { "User-Agent": "image-check/1.0" } });
    // 스크립트만 막는 서버가 있다. 브라우저인 척하지 않고 사람이 보게 한다.
    if ([403, 429].includes(response.status)) return { error: `응답 ${response.status}. 서버가 스크립트를 막았을 수 있으니 브라우저에서 확인하세요` };
    if (!response.ok) return { error: `응답 ${response.status}` };
    return { data: Buffer.from(await response.arrayBuffer()) };
  } catch (error) {
    return { error: `열지 못했습니다 (${error.name})` };
  }
}

function measure(data) {
  if (data.length > 24 && data.readUInt32BE(0) === 0x89504e47) return { type: "png", width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  if (data.length > 30 && data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return measureWebp(data);
  if (data.length < 4 || data.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < data.length;) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1];
    if (marker === 0xff) { at++; continue; }
    // SOF 마커에 크기가 있다. C4, C8, CC는 다른 용도다.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { type: "jpg", width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
    }
    at += 2 + data.readUInt16BE(at + 2);
  }
  return null;
}

function measureWebp(data) {
  const kind = data.toString("latin1", 12, 16);
  if (kind === "VP8X") return { type: "webp", width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 };
  if (kind === "VP8 ") return { type: "webp", width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8L") {
    const bits = data.readUInt32LE(21);
    return { type: "webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
