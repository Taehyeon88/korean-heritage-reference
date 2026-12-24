const $ = (id) => document.getElementById(id);

/** 요소를 만든다. 문자열은 항상 글자로 들어가므로 자료에 태그가 섞여도 실행되지 않는다. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "style") el.style.cssText = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat().filter((child) => child != null && child !== false));
  return el;
}

const external = (href, ...children) => h("a", { href, target: "_blank", rel: "noopener" }, ...children);

let tags;
let items = [];
let listScroll = 0;
let openedFromList = false;
let openedCard = null;
let state;

/* ---------- 자료 ---------- */

/** 이용 등급은 따로 적지 않고 상업적 이용·변형 가능 여부에서 계산한다. */
function licenseGrade({ commercial, modify, shareAlike }) {
  if (commercial == null || modify == null || (!commercial && !modify)) return "참고만";
  return commercial && modify && !shareAlike ? "사용 가능" : "조건부";
}

function prepare(item) {
  const category = tags.categories.find((c) => c.id === item.category);
  const prepared = { ...item, license: licenseGrade(item.license), rights: item.license, categoryLabel: category.label };
  prepared.text = [
    item.title, item.subtitle, item.summary, category.label, ...item.facts, ...item.design,
    ...tags.facets.flatMap((facet) => prepared[facet.id] ?? []),
  ].join(" ").toLowerCase();
  return prepared;
}

/* ---------- 주소 ↔ 상태 ---------- */

function readUrl() {
  const params = new URLSearchParams(location.search);
  const category = params.get("category");
  return {
    item: params.get("item"),
    query: params.get("q") ?? "",
    category: tags.categories.some((c) => c.id === category) ? category : null,
    filters: Object.fromEntries(
      tags.facets.map((f) => [f.id, new Set(params.getAll(f.id).filter((v) => f.values.includes(v)))]),
    ),
  };
}

function toUrl({ item, query, category, filters }) {
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (query.trim()) params.set("q", query.trim());
  for (const [id, values] of Object.entries(filters)) for (const value of values) params.append(id, value);
  if (item) params.set("item", item);
  const search = params.toString();
  return location.pathname + (search ? `?${search}` : "");
}

/* ---------- 거르기: 같은 그룹은 OR, 그룹끼리는 AND ---------- */

function matches(item, skip) {
  if (skip !== "category" && state.category && item.category !== state.category) return false;
  const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.every((word) => item.text.includes(word))) return false;
  return tags.facets.every(({ id }) => {
    const chosen = state.filters[id];
    return id === skip || !chosen.size || [item[id] ?? []].flat().some((value) => chosen.has(value));
  });
}

const hasFilters = () => Object.values(state.filters).some((set) => set.size);

function changed() {
  history.replaceState(history.state, "", toUrl(state));
  syncList();
}

function clearFilters() {
  for (const set of Object.values(state.filters)) set.clear();
  changed();
}

/* ---------- 탐색 화면 ---------- */

const optionNodes = [];
const categoryNodes = [];

function buildControls() {
  for (const category of [{ id: null, label: "전체" }, ...tags.categories]) {
    const button = h("button", { type: "button", onclick: () => { state.category = category.id; changed(); } }, category.label);
    categoryNodes.push({ id: category.id, button });
    $("categories").append(button);
  }
  for (const facet of tags.facets) {
    const options = facet.values.map((value) => {
      const input = h("input", {
        type: "checkbox",
        onchange: () => { state.filters[facet.id][input.checked ? "add" : "delete"](value); changed(); },
      });
      const count = h("span", { class: "option-count" });
      const label = h("label", { class: "option" }, input, h("span", {}, value), count);
      optionNodes.push({ facet: facet.id, value, input, count, label });
      return label;
    });
    $("facets").append(
      h("details", { class: "facet", open: facet.open || state.filters[facet.id].size > 0 },
        h("summary", {}, facet.label),
        h("div", { class: "options", role: "group", "aria-label": facet.label }, options)),
    );
  }
}

function thumbnail(item) {
  if (!item.image) {
    return h("span", { class: "thumb link-only" }, h("span", {}, "이미지는 원문에서 볼 수 있습니다"));
  }
  const { thumb, alt, focus } = item.image;
  return h("span", { class: "thumb" },
    h("img", {
      src: thumb, alt, width: 500, height: 500, style: `object-position:${focus}`,
      loading: "lazy", onerror: (event) => event.target.closest(".thumb").classList.add("broken"),
    }));
}

function card(item) {
  return h("li", {},
    h("a", { class: "card", href: toUrl({ ...state, item: item.id }), "data-item": item.id },
      thumbnail(item),
      h("span", { class: "card-title" }, item.title),
      h("span", { class: "card-meta" }, item.era.join(", ")),
      gradeBadge(item)));
}

const gradeBadge = (item) =>
  h("span", { class: `badge grade-${["사용 가능", "조건부", "참고만"].indexOf(item.license)}` }, item.license);

function syncList() {
  const found = items.filter((item) => matches(item));

  for (const { id, button } of categoryNodes) button.setAttribute("aria-pressed", String(state.category === id));
  for (const { facet, value, input, count, label } of optionNodes) {
    const total = items.filter((item) => matches(item, facet) && [item[facet] ?? []].flat().includes(value)).length;
    input.checked = state.filters[facet].has(value);
    input.disabled = total === 0 && !input.checked;
    label.classList.toggle("disabled", input.disabled);
    count.textContent = total;
  }

  $("count").textContent = `자료 ${found.length}개`;
  $("filter-apply").textContent = `자료 ${found.length}개 보기`;
  const chosen = Object.values(state.filters).reduce((sum, set) => sum + set.size, 0);
  $("filter-open").textContent = chosen ? `필터 ${chosen}` : "필터";
  $("dialog-clear").disabled = !chosen;

  const chips = tags.facets.flatMap((facet) => [...state.filters[facet.id]].map((value) =>
    h("button", {
      type: "button", class: "chip", "aria-label": `${facet.label} ${value} 필터 빼기`,
      onclick: () => { state.filters[facet.id].delete(value); changed(); ($("chips").querySelector("button") ?? $("main")).focus(); },
    }, value, h("span", { "aria-hidden": "true" }, "×"))));
  if (chips.length) chips.push(h("button", { type: "button", class: "chip-clear", onclick: () => { clearFilters(); $("main").focus(); } }, "필터 초기화"));
  $("chips").replaceChildren(...chips);

  $("grid").replaceChildren(...found.map(card));
  $("empty").hidden = found.length > 0;
  if (!found.length) {
    $("empty").replaceChildren(
      h("p", {}, "조건에 맞는 자료가 없습니다. 검색어나 필터를 줄여 보세요."),
      h("button", {
        type: "button", class: "button",
        onclick: () => { state.query = $("search").value = ""; state.category = null; clearFilters(); $("main").focus(); },
      }, "조건 모두 지우기"));
  }
}

/* ---------- 상세 화면 ---------- */

const yesNo = (value) => (value == null ? "확인 안 됨" : value ? "가능" : "불가");
const section = (title, ...children) => h("section", {}, h("h2", {}, title), ...children);
const list = (lines) => h("ul", { class: "lines" }, lines.map((line) => h("li", {}, line)));

function related(item) {
  const keys = ["era", "use", "material", "mood"];
  const score = (other) =>
    (other.category === item.category ? 2 : 0) +
    keys.reduce((sum, key) => sum + (other[key] ?? []).filter((value) => item[key]?.includes(value)).length, 0);
  return items.filter((other) => other !== item).map((other) => [score(other), other])
    .filter(([points]) => points > 0).sort((a, b) => b[0] - a[0]).slice(0, 4).map(([, other]) => other);
}

function copyButton(text) {
  const button = h("button", {
    type: "button", class: "button",
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = "복사했습니다";
      } catch {
        button.textContent = "복사하지 못했습니다. 문구를 직접 선택하세요";
      }
      setTimeout(() => { button.textContent = "문구 복사"; }, 2000);
    },
  }, "문구 복사");
  return button;
}

function showDetail(item) {
  const { rights, image } = item;
  const origin = image?.page ?? item.sources[0].url;
  const back = h("a", { class: "back", href: toUrl({ ...state, item: null }), "data-back": true }, "← 목록으로");

  if (!item.title) {
    $("detail-view").replaceChildren(back, h("h1", {}, "자료를 찾을 수 없습니다"));
    return;
  }

  $("detail-view").replaceChildren(
    back,
    h("div", { class: "detail-top" },
      image
        ? h("figure", { class: "hero" },
            h("img", { src: image.large, alt: image.alt, width: image.width, height: image.height, fetchpriority: "high" }),
            h("figcaption", {}, rights.credit))
        : h("div", { class: "hero link-only" },
            h("p", {}, "이용 조건을 확인하지 못해 이미지를 싣지 않았습니다."),
            external(origin, "원문에서 이미지 보기")),
      h("div", { class: "detail-head" },
        h("p", { class: "detail-category" }, item.categoryLabel),
        h("h1", {}, item.title),
        h("p", { class: "detail-subtitle" }, item.subtitle),
        h("p", { class: "detail-summary" }, item.summary),
        h("dl", { class: "tag-table" },
          tags.facets.filter((facet) => facet.id !== "license" && [item[facet.id] ?? []].flat().length).flatMap((facet) => [
            h("dt", {}, facet.label), h("dd", {}, [item[facet.id]].flat().join(", ")),
          ])))),
    h("div", { class: "detail-body" },
      h("div", { class: "detail-main" },
        section("원문에서 확인한 사실", list(item.facts),
          h("p", { class: "source-line" }, "근거: ",
            item.sources.flatMap((source, index) => [index ? ", " : null, external(source.url, source.label)]))),
        h("div", { class: "opinion" },
          h("p", { class: "opinion-label" }, "AI가 쓴 의견입니다. 고증 자료가 아닙니다."),
          section("디자인 포인트", list(item.design)),
          section("고증 주의점", list(item.caution)))),
      h("section", { class: "rights" },
        h("h2", {}, "이용 조건"),
        gradeBadge(item),
        h("dl", {},
          h("dt", {}, "표시"), h("dd", {}, rights.url ? external(rights.url, rights.name) : rights.name),
          h("dt", {}, "상업적 이용"), h("dd", {}, yesNo(rights.commercial)),
          h("dt", {}, "변형"), h("dd", {}, yesNo(rights.modify)),
          h("dt", {}, "출처 표시"), h("dd", {}, rights.attribution ? "필요" : "의무 아님"),
          rights.shareAlike && [h("dt", {}, "변형물 공개"), h("dd", {}, "같은 조건으로 공개해야 함")]),
        image && [h("p", { class: "credit" }, rights.credit), copyButton(`${rights.credit}, ${image.page}`)],
        h("p", {}, external(origin, "원문 페이지에서 조건 확인")),
        !item.reviewed && h("p", { class: "unreviewed" }, "아직 사람이 검수하지 않은 자료입니다."))),
    h("section", { class: "related" },
      h("h2", {}, "관련 자료"),
      h("ul", { class: "grid" }, related(item).map(card))));
}

/* ---------- 화면 전환 ---------- */

function render() {
  const showingDetail = Boolean(state.item);
  $("list-view").hidden = showingDetail;
  $("detail-view").hidden = !showingDetail;
  if (showingDetail) {
    const item = items.find((candidate) => candidate.id === state.item);
    showDetail(item ?? {sources: [{}], license: {}});
    document.title = `${item?.title ?? "없는 자료"} | 한국 전통 레퍼런스`;
    scrollTo(0, 0);
  } else {
    document.title = "한국 전통 레퍼런스";
    $("search").value = state.query;
    syncList();
    scrollTo(0, listScroll);
  }
}

/** 화면이 바뀌면 초점이 사라지므로, 목록에서는 열었던 카드로, 나머지는 본문으로 옮긴다. */
function moveFocus() {
  const opened = !state.item && openedCard && $("grid").querySelector(`[data-item="${CSS.escape(openedCard)}"]`);
  (opened || $("main")).focus({ preventScroll: true });
  if (!opened) return;
  // 새로 고침 등으로 스크롤 위치를 잃어 카드가 화면 밖에 있을 때만 스크롤한다.
  const { top, bottom } = opened.getBoundingClientRect();
  if (bottom <= 0 || top >= innerHeight) opened.scrollIntoView({ block: "nearest" });
}

function navigate(url) {
  if (!state.item) listScroll = scrollY;
  history.pushState({ inApp: true, openedCard }, "", url);
  state = readUrl();
  render();
  moveFocus();
}

function bindEvents() {
  document.addEventListener("click", (event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[data-item], a[data-back], #home");
    if (!link) return;
    event.preventDefault();
    if (link.id === "home") { openedCard = null; navigate(location.pathname); listScroll = 0; scrollTo(0, 0); return; }
    if (link.dataset.item) openedFromList = !state.item;
    if (link.dataset.item && !state.item) {
      openedCard = link.dataset.item;
      history.replaceState({ ...history.state, openedCard }, "");
    }
    // 목록에서 바로 들어왔으면 뒤로 가기와 같게 움직여 방문 기록이 쌓이지 않게 한다.
    if ("back" in link.dataset && openedFromList && history.state?.inApp) history.back();
    else navigate(link.href);
  });
  addEventListener("popstate", () => {
    state = readUrl();
    openedFromList = Boolean(state.item && history.state?.inApp && openedFromList);
    // 상세에서 "본문으로 건너뛰기"를 누르면 기록에 카드가 없으므로 알던 값을 그대로 쓴다.
    openedCard = history.state?.openedCard ?? (state.item ? openedCard : null);
    render();
    moveFocus();
  });

  $("search-form").addEventListener("submit", (event) => event.preventDefault());
  $("search").addEventListener("input", (event) => {
    if (state.item) {
      const query = event.target.value;
      listScroll = 0;
      openedCard = null;
      navigate(toUrl({ ...state, item: null, query }));
      event.target.value = query;
      event.target.focus();
      return;
    }
    state.query = event.target.value;
    changed();
  });

  // 좁은 화면에서는 같은 필터를 대화 상자로 옮겨 보여 준다.
  const dialog = $("filter-dialog");
  $("filter-open").addEventListener("click", () => { $("dialog-body").append($("facets")); dialog.showModal(); });
  $("filter-apply").addEventListener("click", () => dialog.close());
  $("dialog-clear").addEventListener("click", clearFilters);
  dialog.addEventListener("close", () => $("sidebar").append($("facets")));
  matchMedia("(min-width: 1024px)").addEventListener("change", (event) => { if (event.matches && dialog.open) dialog.close(); });
}

async function start() {
  const load = async (name) => {
    const response = await fetch(`data/${name}`);
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return response.json();
  };
  try {
    const [tagData, itemData] = await Promise.all([load("tags.json"), load("items.json")]);
    tags = tagData;
    items = itemData.items.map(prepare);
  } catch (error) {
    console.error(error);
    $("empty").hidden = false;
    $("empty").append(h("p", {}, "자료를 불러오지 못했습니다. 페이지를 새로 고치세요. 파일을 직접 연 경우에는 README의 실행 방법을 따라 주세요."));
    return;
  }
  history.scrollRestoration = "manual";
  state = readUrl();
  openedCard = history.state?.openedCard ?? null;
  buildControls();
  bindEvents();
  render();
}

start();
