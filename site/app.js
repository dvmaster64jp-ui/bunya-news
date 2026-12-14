"use strict";
const BASE_CATS = [
  { id: "main", name: "主要", data: "main" },
  { id: "society", name: "社会", data: "society" },
  { id: "politics", name: "政治", data: "politics" },
  { id: "economy", name: "経済", data: "economy" },
  { id: "world", name: "国際", data: "world" },
  { id: "english", name: "英語", data: "english" },
  { id: "it", name: "IT", data: "it" },
  { id: "ai", name: "AI", data: "ai" },
  { id: "science", name: "科学・文化", data: "science" },
  { id: "area", name: "地域", area: true },
  { id: "life", name: "暮らし", data: "life" },
];
const PREFS = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
/* 気象庁の予報区コード(県ごとに分かれている所は代表の区) */
const jmaCode = n => ({ 1: "016000", 46: "460100", 47: "471000" }[n] || String(n).padStart(2, "0") + "0000");

const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem("bn." + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem("bn." + k, JSON.stringify(v)); } catch { log("保存できない"); } };

/* 記録には分野と件数・失敗の種類だけを残す(見出しやURLは残さない) */
function log(msg) {
  try {
    const a = JSON.parse(localStorage.getItem("bn.log") || "[]");
    a.push(new Date().toLocaleString("ja-JP") + " " + msg);
    localStorage.setItem("bn.log", JSON.stringify(a.slice(-200)));
  } catch { /* 記録できなくても動作は続ける */ }
}

let order = load("order", BASE_CATS.map(c => ({ id: c.id, show: true, name: c.name })));
/* 後から増えた分野は、末尾ではなく本来の隣の後ろへ入れる */
for (const [n, c] of BASE_CATS.entries()) {
  if (order.some(o => o.id === c.id)) continue;
  const prev = order.findIndex(o => o.id === BASE_CATS[n - 1]?.id);
  order.splice(prev < 0 ? order.length : prev + 1, 0, { id: c.id, show: true, name: c.name });
}
order = order.filter(o => BASE_CATS.some(c => c.id === o.id));
let saved = load("saved", []);
let pref = load("pref", 0);
let current = null;
let token = 0;
const cache = new Map();
let thumbs = load("thumbs", "1") === "1";

const catOf = id => BASE_CATS.find(c => c.id === id);
const safeUrl = u => /^https?:\/\//i.test(u || "") ? u : "";
const when = s => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }); };

async function fetchText(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: "no-cache" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

async function getItems(cat) {
  const name = cat.area ? "area" + pref : cat.data;
  return JSON.parse(await fetchText("data/" + name + ".json"));
}

function renderTabs() {
  const shown = order.filter(o => o.show);
  if (current !== "saved" && !shown.some(o => o.id === current)) current = shown[0]?.id || "saved";
  const nav = $("#tabs");
  nav.replaceChildren(...[...shown, { id: "saved", name: "★保存" }].map(o =>
    el("button", { textContent: o.name, className: o.id === current ? "on" : "", onclick: () => { current = o.id; renderTabs(); show(); window.scrollTo(0, 0); } })));
  nav.querySelector(".on")?.scrollIntoView({ inline: "nearest", block: "nearest" });
}

/* 画像が無い・読めない記事は、配信元の頭文字の枠にする */
function thumbOf(it) {
  const blank = () => el("div", { className: "thumb", textContent: (it.s || "").slice(0, 1), ariaHidden: "true" });
  if (!/^https:\/\//i.test(it.i || "")) return blank();
  const img = el("img", { className: "thumb", alt: "", loading: "lazy", referrerPolicy: "no-referrer" });
  img.onerror = () => img.replaceWith(blank());
  img.src = it.i;
  return img;
}

function itemRow(it, lead) {
  const a = el("a", { textContent: it.t, target: "_blank", rel: "noopener noreferrer" });
  const u = safeUrl(it.u);
  if (u) a.href = u;
  const body = el("div", { className: "body" }, a);
  body.append(el("div", { className: "meta", textContent: [it.s, when(it.d)].filter(Boolean).join("　") }));
  const row = el("div", { className: "item" });
  if (lead) row.append(lead);
  if (thumbs) row.append(thumbOf(it));
  row.append(body);
  return row;
}

async function show(force) {
  const my = ++token, main = $("#main");
  stopReading();
  remember({ tab: current });
  watcher?.disconnect();
  watcher = null;
  if (current === "saved") return showSaved();
  const cat = catOf(current);
  if (cat.area && !pref) {
    main.replaceChildren(el("div", { className: "card", textContent: "地域を選ぶと、その都道府県の天気とニュースが出ます。" }),
      el("button", { className: "wide", textContent: "地域を選ぶ", onclick: openSettings }));
    return;
  }
  const key = cat.id + (cat.area ? pref : "");
  let data = cache.get(key);
  if (!data || force || Date.now() - data.at > 5 * 60000) {
    main.replaceChildren(el("p", { className: "meta", textContent: "読み込み中…" }));
    try {
      data = await getItems(cat);
      data.at = Date.now();
      cache.set(key, data);
      log(cat.id + " " + data.items.length + "件");
    } catch (e) {
      log(cat.id + " 失敗 " + (e.name === "AbortError" ? "時間切れ" : e.message));
      if (my !== token) return;
      main.replaceChildren(el("div", { className: "card", textContent: "読み込めませんでした。通信を確認して、もう一度お試しください。" }),
        el("button", { className: "wide", textContent: "もう一度", onclick: () => show(true) }));
      return;
    }
  }
  if (my !== token) return;
  const head = el("p", { className: "meta", textContent: data.updated ? "見出しの収集：" + when(data.updated) : "取得：" + when(data.at) });
  const makeRow = it => {
    const star = el("button", { className: "star", textContent: saved.some(s => s.u === it.u) ? "★" : "☆", ariaLabel: "保存" });
    star.onclick = () => {
      const i = saved.findIndex(s => s.u === it.u);
      if (i < 0) saved.unshift({ t: it.t, u: it.u, d: it.d, s: it.s, i: it.i }); else saved.splice(i, 1);
      save("saved", saved);
      star.textContent = i < 0 ? "★" : "☆";
    };
    const row = itemRow(it);
    row.append(star);
    return row;
  };
  main.replaceChildren(head);
  let row = makeRow;
  if (cat.id === "english") row = readAloud(main, data.items, makeRow);
  if (!data.items.length) main.append(el("p", { textContent: "記事がありません。" }));
  else appendMore(main, data.items, row);
  if (cat.area) weather(my, pref);
}

/* ---------- 英語の読み上げ ----------
   TabBrowserではアプリ(bnTts)に頼む。ほかのブラウザでは画面の読み上げ機能(speechSynthesis)を使う。 */
let reading = null;                // { titles, offset, rows, button } 読み上げ中だけ入る
let readRun = 0;

function speechEngine() {
  if (window.bnTts) return "app";
  return "speechSynthesis" in window ? "web" : "";
}

function markRow(i) {
  document.querySelector(".item.reading")?.classList.remove("reading");
  if (!reading) return;
  while (!reading.rows[i]) {       // まだ描いていない所まで来たら、続きを足す
    const more = $("#main > .wide");
    if (!more || more.disabled) return;
    more.click();
  }
  reading.rows[i].classList.add("reading");
  reading.rows[i].scrollIntoView({ block: "center", behavior: "smooth" });
}

function stopReading() {
  if (!reading) return;
  readRun++;
  if (speechEngine() === "app") window.bnTts.postMessage(JSON.stringify({ cmd: "stop" }));
  else window.speechSynthesis?.cancel();
  document.querySelector(".item.reading")?.classList.remove("reading");
  $("#bStop").hidden = true;
  reading = null;
}

function readingFailed(why) {
  log("読み上げ 失敗 " + why);
  stopReading();
  alert(why === "nolang" ? "携帯の読み上げ機能に英語の音声がありません。携帯の設定「テキスト読み上げ」を確かめてください。" : "読み上げできませんでした。");
}

/* start 番目から読む。one=true はその1件だけ */
function startReading(titles, rows, start, one) {
  stopReading();
  const list = one ? [titles[start]] : titles.slice(start);
  const rate = Number(load("rate", "1")) || 1;
  const my = ++readRun;
  reading = { rows, offset: start };
  $("#bStop").hidden = false;
  if (speechEngine() === "app") {
    window.bnTts.onmessage = e => {
      if (my !== readRun || !reading) return;
      if (e.data.startsWith("at:")) markRow(start + Number(e.data.slice(3)));
      else if (e.data === "end") stopReading();
      else readingFailed(e.data);
    };
    window.bnTts.postMessage(JSON.stringify({ cmd: "speak", items: list, rate }));
  } else {
    let i = 0;
    const next = () => {
      if (my !== readRun || !reading) return;
      if (i >= list.length) return stopReading();
      const u = new SpeechSynthesisUtterance(list[i]);
      u.lang = "en-US";
      u.rate = rate;
      u.onstart = () => { if (my === readRun) markRow(start + i); };
      u.onend = () => { i++; next(); };
      u.onerror = e => { if (my === readRun) readingFailed(e.error || "error"); };
      window.speechSynthesis.speak(u);
    };
    next();
  }
}

/* 「英語」の画面に操作の釦を置き、各行に🔊を付ける行の作り方を返す */
function readAloud(main, items, makeRow) {
  if (!speechEngine()) {
    main.append(el("p", { className: "meta", textContent: "このブラウザは読み上げに対応していません。TabBrowser v2.2以上か、Chromeで開いてください。" }));
    return makeRow;
  }
  const titles = items.map(it => it.t), rows = [];
  main.append(el("div", { className: "row" },
    el("button", { textContent: "▶ 上から読む", onclick: () => startReading(titles, rows, 0, false) }),
    el("button", { textContent: "■ 停止", onclick: stopReading })));
  return it => {
    const row = makeRow(it), i = items.indexOf(it);
    row.append(el("button", { className: "speak", textContent: "🔊", ariaLabel: "読み上げ", onclick: () => startReading(titles, rows, i, true) }));
    rows[i] = row;
    return row;
  };
}
window.addEventListener("pagehide", stopReading);
$("#bStop").onclick = stopReading;

/* 下の端が近づくたびに次の30件を足す */
const PAGE = 30;
let watcher = null;
function appendMore(main, items, makeRow) {
  let n = 0;
  const foot = el("button", { className: "wide" });
  const add = () => {
    foot.before(...items.slice(n, n + PAGE).map(makeRow));
    n = Math.min(n + PAGE, items.length);
    foot.textContent = n < items.length ? "続きを表示（残り" + (items.length - n) + "件）" : "ここまでです（" + items.length + "件）";
    foot.disabled = n >= items.length;
    if (foot.disabled) watcher?.disconnect();
    else if (watcher) { watcher.unobserve(foot); watcher.observe(foot); }   // まだ画面内なら続けて足す
  };
  main.append(foot);
  foot.onclick = add;
  watcher = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && foot.isConnected) add(); }, { rootMargin: "600px" });
  add();
}

async function weather(my, n) {
  const box = el("div", { className: "card", textContent: "天気を読み込み中…" });
  $("#main").prepend(box);
  try {
    const j = JSON.parse(await fetchText("https://www.jma.go.jp/bosai/forecast/data/forecast/" + jmaCode(n) + ".json"));
    if (my !== token) return;
    const s = j[0].timeSeries[0];
    const lines = [el("b", { textContent: PREFS[n - 1] + "の天気（気象庁）" })];
    for (const a of s.areas) {
      lines.push(el("div", { textContent: a.area.name + "　" + s.timeDefines.slice(0, 2).map((d, i) =>
        new Date(d).getDate() + "日 " + (a.weathers?.[i] || "").replace(/　+/g, " ")).join(" ／ ") }));
    }
    lines.push(el("a", { textContent: "警報・注意報を気象庁で見る", target: "_blank", rel: "noopener noreferrer",
      href: "https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code=" + jmaCode(n) }));
    box.replaceChildren(...lines);
  } catch (e) {
    log("天気 失敗 " + e.name);
    box.textContent = "天気を読み込めませんでした。";
  }
}

/* ---------- 保存した記事 ---------- */
const picked = new Set();
function showSaved() {
  const main = $("#main");
  for (const u of picked) if (!saved.some(s => s.u === u)) picked.delete(u);
  const commit = () => { save("saved", saved); showSaved(); };
  const move = d => {
    const idx = saved.map((s, i) => picked.has(s.u) ? i : -1).filter(i => i >= 0);
    if (d > 0) idx.reverse();
    for (const i of idx) {
      const j = i + d;
      if (j >= 0 && j < saved.length && !picked.has(saved[j].u)) [saved[i], saved[j]] = [saved[j], saved[i]];
    }
    commit();
  };
  const bar = el("div", { className: "row" },
    el("button", { textContent: "全選択", onclick: () => { const all = picked.size === saved.length; picked.clear(); if (!all) saved.forEach(s => picked.add(s.u)); showSaved(); } }),
    el("button", { textContent: "↑ 上へ", onclick: () => move(-1) }),
    el("button", { textContent: "↓ 下へ", onclick: () => move(1) }),
    el("button", { textContent: "名前の変更", onclick: () => {
      const s = saved.filter(x => picked.has(x.u));
      if (s.length !== 1) return alert("名前を変える記事を1件だけ選んでください。");
      const n = prompt("新しい名前", s[0].t)?.trim();
      if (n) { s[0].t = n; commit(); }
    } }),
    el("button", { textContent: "削除", onclick: () => {
      if (!picked.size) return alert("削除する記事を選んでください。");
      if (!confirm(picked.size + "件を保存から削除しますか？")) return;
      saved = saved.filter(s => !picked.has(s.u));
      picked.clear(); commit();
    } }));
  const rows = saved.map(it => {
    const c = el("input", { type: "checkbox", checked: picked.has(it.u) });
    c.onchange = () => c.checked ? picked.add(it.u) : picked.delete(it.u);
    return itemRow(it, c);
  });
  if (!rows.length) main.replaceChildren(el("p", { textContent: "記事の右の☆を押すと、ここに保存されます。" }));
  else main.replaceChildren(bar, ...rows);
}

/* ---------- 設定 ---------- */
let selCat = null;
function renderCats() {
  $("#catList").replaceChildren(...order.map(o => {
    const c = el("input", { type: "checkbox", checked: o.show });
    c.onchange = () => { o.show = c.checked; applyCats(); };
    const name = el("span", { textContent: o.name, onclick: () => { selCat = o.id; renderCats(); } });
    return el("li", { className: o.id === selCat ? "sel" : "" }, c, name);
  }));
}
function applyCats() { save("order", order); renderCats(); renderTabs(); show(); }
function moveCat(d) {
  const i = order.findIndex(o => o.id === selCat), j = i + d;
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  applyCats();
}
function openSettings() { renderCats(); $("#sPref").value = pref; $("#log").hidden = true; $("#dSettings").showModal(); }
function applySize(v) { document.documentElement.style.setProperty("--fs", v + "px"); }

$("#sPref").append(el("option", { value: 0, textContent: "選んでいません" }), ...PREFS.map((p, i) => el("option", { value: i + 1, textContent: p })));
$("#sPref").onchange = e => { pref = +e.target.value; save("pref", pref); show(); };
$("#sRate").value = load("rate", "1");
$("#sRate").onchange = e => { save("rate", e.target.value); stopReading(); };
$("#sTheme").value = load("theme", "auto");
$("#sTheme").onchange = e => { save("theme", e.target.value); applyTheme(); };
$("#sThumb").value = thumbs ? "1" : "0";
$("#sThumb").onchange = e => { save("thumbs", e.target.value); thumbs = e.target.value === "1"; show(); };
$("#sSize").value = load("size", "17"); applySize($("#sSize").value);
$("#sSize").onchange = e => { save("size", e.target.value); applySize(e.target.value); };
$("#cAll").onclick = () => { const all = order.every(o => o.show); order.forEach(o => o.show = !all); applyCats(); };
$("#cUp").onclick = () => moveCat(-1);
$("#cDown").onclick = () => moveCat(1);
$("#cRename").onclick = () => {
  const o = order.find(x => x.id === selCat);
  if (!o) return alert("名前を変える分野をタップして選んでください。");
  const n = prompt("新しい名前", o.name)?.trim();
  if (n) { o.name = n.slice(0, 12); applyCats(); }
};
$("#bReset").onclick = () => {
  if (!confirm("分野の並び・名前・表示を元に戻しますか？")) return;
  order = BASE_CATS.map(c => ({ id: c.id, show: true, name: c.name }));
  selCat = null; applyCats();
};
$("#bLog").onclick = () => { const p = $("#log"); p.textContent = load("log", []).slice().reverse().join("\n") || "記録はありません。"; p.hidden = false; };
$("#bLogClear").onclick = () => { save("log", []); $("#log").hidden = true; };
$("#bSettings").onclick = openSettings;
$("#bManual").onclick = () => $("#dManual").showModal();
$("#bReload").onclick = () => show(true);
document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => b.closest("dialog").close());

/* 記事の部分を左右に払うと隣のタブへ。端では止まる(分野の帯は帯自体が横に動く) */
function stepTab(d) {
  const ids = [...order.filter(o => o.show).map(o => o.id), "saved"];
  const next = ids[ids.indexOf(current) + d];
  if (!next) return;
  current = next;
  renderTabs();
  show();
  window.scrollTo(0, 0);
}
let touch = null;
$("#main").addEventListener("touchstart", e => {
  touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now() } : null;
}, { passive: true });
$("#main").addEventListener("touchmove", e => { if (e.touches.length !== 1) touch = null; }, { passive: true });
$("#main").addEventListener("touchcancel", () => { touch = null; }, { passive: true });
$("#main").addEventListener("touchend", e => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
  const quick = Date.now() - touch.at < 800;
  touch = null;
  if (quick && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) stepTab(dx < 0 ? 1 : -1);
}, { passive: true });

/* ---------- 記事から戻ったとき ----------
   記事は同じ画面で開くことがあり、戻るとこのページは読み直される。開いていた分野と位置は、履歴の項目に持たせる
   (新しく開いたときは何も持っていないので、左端の分野から始まる)。 */
function remember(st) { try { history.replaceState(st, ""); } catch { /* 覚えられなくても表示は続ける */ } }
function keepPlace(link) {
  const st = { tab: current, n: document.querySelectorAll("#main .item").length, y: window.scrollY };
  if (link) { st.u = link.href; st.top = link.getBoundingClientRect().top; }
  remember(st);
}
function goBackTo(st) {
  const count = () => document.querySelectorAll("#main .item").length;
  for (let more; count() && count() < (st.n || 0) && (more = $("#main > .wide")) && !more.disabled;) more.click();
  const a = st.u && [...document.querySelectorAll("#main .item a")].find(x => x.href === st.u);
  if (a) window.scrollBy(0, a.getBoundingClientRect().top - st.top);   // 見出しが増えていても、読んだ記事を同じ高さへ
  else window.scrollTo(0, st.y || 0);
}
let scrollWait = 0;
window.addEventListener("scroll", () => { clearTimeout(scrollWait); scrollWait = setTimeout(keepPlace, 300); }, { passive: true });
$("#main").addEventListener("click", e => { clearTimeout(scrollWait); keepPlace(e.target.closest(".item a")); }, true);

history.scrollRestoration = "manual";
const back = history.state;
current = back?.tab || order.find(o => o.show)?.id || "saved";
renderTabs();
show().then(() => { if (back?.n) goBackTo(back); });

/* 携帯に古い画面が残っていたら、新しい版を読み直す(1つの版につき1回) */
const VER = "1.9";
async function checkVersion() {
  try {
    const v = (await fetchText("version.txt?t=" + Date.now())).trim();
    if (!/^\d+\.\d+$/.test(v) || v === VER || sessionStorage.getItem("bn.reload") === v) return;
    sessionStorage.setItem("bn.reload", v);
    log("新しい版へ読み直す " + v);
    location.replace("./?v=" + v);
  } catch (e) { log("版の確認 失敗 " + e.name); }
}
checkVersion();
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkVersion(); });