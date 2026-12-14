/* 中間・完了検査資料：工務部ドライブ（中継役）とのやりとり、見るだけ／編集、PDF 置き場、物件の削除
   index.html の S・save・render などをそのまま使う */
const RELAY_DEFAULT = "https://script.google.com/macros/s/AKfycbzSligJ7e3MYbqYqXpD5O-Tvx-BpQeIgAEXaS3nSmYrh6i1HKaM7_WN0eTTlbJyTRpe/exec";
const CK = "kensa_cloud";
let C = (() => { try { return JSON.parse(localStorage.getItem(CK) || "{}") } catch (e) { return {} } })();
const saveC = () => { try { localStorage.setItem(CK, JSON.stringify(C)) } catch (e) {} };
const cloudOn = () => !!(C.url && C.key && C.me);
const me = () => C.me || "";
const isTouchPad = () => (navigator.maxTouchPoints > 1 && /iPad|Macintosh/.test(navigator.userAgent)) || /iPad|iPhone|Android/.test(navigator.userAgent);
let MODE = (() => { try { return localStorage.getItem("kensa_mode") } catch (e) { return null } })() || (isTouchPad() ? "view" : "edit");
const viewMode = () => MODE === "view";
function setMode(m) { MODE = m; try { localStorage.setItem("kensa_mode", m) } catch (e) {} document.body.classList.toggle("view", m === "view") }
document.body.classList.toggle("view", viewMode());

/* ---------- 中継役へ送る ---------- */
async function relay(action, data) {
  const r = await fetch(C.url, { method: "POST", body: JSON.stringify(Object.assign({ key: C.key, action, by: me() }, data || {})) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "送信に失敗しました");
  return j;
}
const b64 = dataUrl => String(dataUrl).split(",")[1] || "";
const sigOf = src => src ? src.length + ":" + src.slice(-24) : "";
/* n本ずつ同時に走らせる（1つ失敗したら新しい分は始めず、走っている分が終わってからエラーを返す） */
async function pool(items, n, fn) {
  let i = 0, err = null;
  const w = async () => { while (!err && i < items.length) { const k = i++; try { await fn(items[k], k) } catch (e) { err = err || e } } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, w));
  if (err) throw err;
}
const PAR = 3; // 同時に呼ぶ数（増やしすぎるとGoogle側で止まることがある）
const blobToB64 = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(b64(f.result)); f.readAsDataURL(blob) });
const b64ToBlob = (s, type) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }) };

/* ---------- 状態表示 ---------- */
let cloudMsgT;
function cloudMsg(t, keep) {
  let e = document.getElementById("cmsg");
  if (!e) { e = document.createElement("div"); e.id = "cmsg"; document.body.appendChild(e) }
  e.textContent = t; e.classList.toggle("on", !!t); clearTimeout(cloudMsgT);
  if (t && !keep) cloudMsgT = setTimeout(() => e.classList.remove("on"), 3500);
}

/* ---------- 一覧を取ってくる ---------- */
async function cloudRefreshList() {
  if (!cloudOn()) return;
  try {
    const [L, st] = await Promise.all([relay("listSites"), relay("getSettings")]);
    const ids = new Set();
    L.sites.forEach(x => {
      ids.add(x.id);
      let s = S.sites.find(y => y.id === x.id);
      if (!s) { s = { id: x.id, name: x.name, owner: x.owner, updated: x.updated, shape: "tall", photos: [], groups: [], stub: true }; S.sites.push(s) }
      else if (!s.dirty) { s.name = x.name; s.owner = x.owner; if ((x.updated || 0) > (s.cloudAt || 0)) s.stale = true }
    });
    // ドライブから消えた現場（ほかの機械で消した）は、まだ送っていない物以外を外す
    S.sites = S.sites.filter(s => ids.has(s.id) || !s.cloudAt || s.dirty);
    mergeSettings(st.settings || {});
    save(); if (!cur) render();
  } catch (e) { cloudMsg("ドライブにつながりません（この機械の中のデータを表示中）") }
}
function mergeSettings(st) {
  if (Array.isArray(st.kinds) && st.kinds.length) S.kinds = st.kinds;
  if (st.lists) S.lists = st.lists;
  if (st.items) S.items = st.items;
  if (Array.isArray(st.members)) C.members = st.members, saveC();
  S.setSig = JSON.stringify({ k: S.kinds, l: S.lists, i: S.items, m: C.members || [] });
}

/* ---------- 1つの現場を取ってくる ---------- */
const photoJobs = new Map();   // 写真を裏で読み込み中の現場（id → 作業）
const loadingPids = new Set(); // まだ届いていない写真の id（画面に「読み込み中…」を出す）
// opt.bg が true の時：現場の情報が届いたらすぐ返す（写真は裏で読み込む）。消す時など、全部ほしい時は付けない
async function cloudOpen(id, opt) {
  if (!cloudOn()) return;
  const bg = !!(opt && opt.bg);
  const s = S.sites.find(x => x.id === id); if (!s) return;
  const running = photoJobs.get(id);
  if (running) { if (!bg) await running; return }
  if (!s.stub && !s.stale && !s.needPhotos) return;
  if (s.dirty) return;
  if (bg && !online()) { if (!s.stub) cloudMsg("オフラインです。この機械に保存してある内容を出しています"); return }
  cloudMsg("ドライブから読み込み中…", true);
  try {
    const r = await relay("getSite", { id });
    if (r.site) {
      const old = new Map((s.photos || []).map(p => [p.id, p]));
      const site = r.site;
      site.photos = (site.photos || []).map(p => { const o = old.get(p.id); if (o && o.src && sigOf(o.src) === p.ver) return Object.assign(p, { src: o.src, us: p.ver }); return Object.assign(p, { src: p.ver ? "" : "", us: "" }) });
      Object.keys(s).forEach(k => delete s[k]); Object.assign(s, site, { cloudAt: site.updated || Date.now() });
      // 3つの書類
      FORMS.forEach(([k, , key]) => { const f = (r.forms || {})[k]; if (!f) return; let d = readForm(key); if (!d) { d = { props: {}, cur: id }; if (f.meta) Object.assign(d, f.meta) } d.props = d.props || {}; d.props[id] = f.prop; if (!d.props[d.cur]) d.cur = id; try { localStorage.setItem(key, JSON.stringify(d)) } catch (e) {} });
      s.formSig = formsSig(id);
    }
    if (bg) {
      // 現場の画面を先に出す。写真は裏で読み込んで、届いた分から画面に出す
      s.needPhotos = true;
      photoJobs.set(id, cloudLoadPhotos(id).finally(() => photoJobs.delete(id)));
      return;
    }
    await cloudLoadPhotos(id);
  } catch (e) { s.needPhotos = true; cloudMsg("読み込めませんでした：" + e.message) }
}
// 写真を8枚ずつ、3本同時に読み込む。失敗しても例外は投げず、画面に出して needPhotos を残す（次に開いた時にやり直す）
async function cloudLoadPhotos(id) {
  const s = S.sites.find(x => x.id === id); if (!s) return;
  const need = s.photos.filter(p => p.ver && !p.src).map(p => p.id);
  const batches = []; for (let i = 0; i < need.length; i += 8) batches.push(need.slice(i, i + 8));
  need.forEach(x => loadingPids.add(x));
  let got = 0;
  if (need.length) cloudMsg(`写真を読み込み中… 0 / ${need.length}`, true);
  try {
    await pool(batches, PAR, async b => {
      const g = await relay("getPhotos", { id, pids: b });
      const cs = S.sites.find(x => x.id === id);
      if (cs) Object.entries(g.photos || {}).forEach(([pid, d]) => { const p = cs.photos.find(x => x.id === pid); if (p && !p.src) { p.src = "data:image/jpeg;base64," + d; p.us = p.ver } });
      b.forEach(x => loadingPids.delete(x));
      got += b.length; cloudMsg(`写真を読み込み中… ${got} / ${need.length}`, true);
      cloudRepaint(id);
    });
    delete s.stub; delete s.stale; delete s.needPhotos;
    save(); cloudMsg("");
  } catch (e) { s.needPhotos = true; save(); cloudMsg("読み込めませんでした：" + e.message) }
  finally { need.forEach(x => loadingPids.delete(x)); cloudRepaint(id); pdfAutoCache(id) }
}
// 届いた写真を画面に出す。その現場の写真の画面を見ている時だけ。文字を入れている最中や、ウィンドウが開いている間は待つ
let repT;
function cloudRepaint(id) {
  clearTimeout(repT);
  repT = setTimeout(function go() {
    if (typeof cur === "undefined" || cur !== id || (typeof sec !== "undefined" && sec !== "photo")) return;
    const ae = document.activeElement;
    if ((ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) || document.querySelector("dialog[open]")) { repT = setTimeout(go, 1500); return }
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }, 250);
}

/* ---------- 送る（直したら少し待ってから） ---------- */
let pushT, pushing = false;
function cloudDirty(s) {
  if (!cloudOn() || !s) return;
  s.dirty = true; s.updated = Date.now(); if (!s.owner) s.owner = me();
  clearTimeout(pushT); pushT = setTimeout(cloudPush, 1500);
}
function formsSig(id) { return JSON.stringify(FORMS.map(([, , key]) => { const d = readForm(key); return d && d.props && d.props[id] || null })) }
async function cloudPush() {
  if (!cloudOn() || pushing) return;
  pushing = true;
  try {
    // 共通の設定
    const sig = JSON.stringify({ k: S.kinds, l: S.lists, i: S.items, m: C.members || [] });
    if (sig !== S.setSig) { await relay("putSettings", { settings: { kinds: S.kinds, lists: S.lists, items: S.items, members: C.members || [] } }); S.setSig = sig }
    for (const s of S.sites.filter(x => x.dirty && !x.stub)) {
      const up = s.photos.filter(p => p.src && sigOf(p.src) !== p.us);
      let sent = 0;
      if (up.length) cloudMsg(`ドライブへ送信中… 写真 0 / ${up.length}`, true);
      await pool(up, PAR, async p => {
        const v = sigOf(p.src);
        await relay("putPhoto", { id: s.id, pid: p.id, data: b64(p.src) });
        p.us = v; p.ver = v;
        sent++; cloudMsg(`ドライブへ送信中… 写真 ${sent} / ${up.length}`, true);
      });
      const now = new Set(s.photos.map(p => p.id)), gone = (s.known || []).filter(x => !now.has(x));
      if (gone.length) await relay("deletePhotos", { id: s.id, pids: gone });
      s.known = [...now];
      const meta = JSON.parse(JSON.stringify(s, (k, v) => (k === "src" || k === "dirty" || k === "known" || k === "formSig" || k === "us") ? undefined : v));
      const forms = {};
      FORMS.forEach(([k, , key]) => { const d = readForm(key); if (d && d.props && d.props[s.id]) forms[k] = { prop: d.props[s.id], meta: { tpl: d.tpl || null, fp: d.fp, labs: d.labs, defv: d.defv, v: d.v } } });
      const r = await relay("putSite", { site: meta, forms });
      s.cloudAt = r.updated; s.formSig = formsSig(s.id); delete s.dirty;
    }
    save(); cloudMsg("✓ ドライブに保存しました"); if (!cur) render();
  } catch (e) { cloudMsg("ドライブに送れませんでした（あとでもう一度送ります）") }
  pushing = false;
  if (S.sites.some(x => x.dirty && !x.stub)) { clearTimeout(pushT); pushT = setTimeout(cloudPush, 15000) }
}
addEventListener("online", () => cloudPush());
// 書類のページを開いている間は、書類の変化を見張る
// 見るだけの時は、開いただけで変わった分は送らない（ほかの人の新しい内容を古い内容で上書きしないため）
function formsWatch() {
  if (!cloudOn() || !cur) return; const s = site(); if (!s || s.stub) return;
  const g = formsSig(s.id);
  if (s.formSig === undefined || viewMode()) { s.formSig = g; return }
  if (g !== s.formSig) { s.formSig = g; cloudDirty(s); save() }
}
setInterval(formsWatch, 3000);
// 画面を閉じる・別の書類や一覧へ移る時も、すぐ確かめて送る
addEventListener("pagehide", () => { formsWatch(); cloudPush() });
document.addEventListener("visibilitychange", () => { if (document.hidden) { formsWatch(); cloudPush() } else if (cloudOn() && !cur) cloudRefreshList() });
document.addEventListener("click", e => { if (e.target.closest("[data-sec],#bk")) formsWatch() }, true);

/* ---------- 設定 ---------- */
function openSettings() {
  const d = document.getElementById("cset");
  const mem = (C.members || []);
  d.innerHTML = `<b>設定（ドライブにつなぐ）</b>
  <label>中継役の URL</label><input id="c_url" value="${esc(C.url || RELAY_DEFAULT)}">
  <label>合言葉</label><input id="c_key" type="password" value="${esc(C.key || "")}">
  <label>自分の名前（担当者名）</label><input id="c_me" list="c_mem" value="${esc(C.me || "")}" placeholder="例：五十嵐"><datalist id="c_mem">${mem.map(m => `<option value="${esc(m)}">`).join("")}</datalist>
  <small id="c_ms" style="display:block;min-height:1.5em;color:var(--sub)"></small>
  <div class="row"><button class="btn ghost" id="c_off">つながない</button><button class="btn ghost" id="c_cn">閉じる</button><button class="btn" id="c_ok">つなぐ</button></div>`;
  d.showModal();
  d.querySelector("#c_cn").onclick = () => d.close();
  d.querySelector("#c_off").onclick = () => { C.key = ""; saveC(); d.close(); render() };
  d.querySelector("#c_ok").onclick = async () => {
    const url = d.querySelector("#c_url").value.trim(), key = d.querySelector("#c_key").value, nm = d.querySelector("#c_me").value.trim();
    const ms = d.querySelector("#c_ms");
    if (!url || !key || !nm) { ms.textContent = "3つとも入れてください"; return }
    ms.textContent = "確かめています…";
    const keep = Object.assign({}, C); Object.assign(C, { url, key, me: nm });
    try {
      await relay("ping");
      C.members = [...new Set([...(C.members || []), nm])]; saveC();
      // この機械にある現場を、担当を付けてドライブへ送る
      S.sites.forEach(s => { if (!s.cloudAt && !s.stub) { s.owner = s.owner || nm; s.dirty = true } });
      S.setSig = ""; save(); d.close(); render();
      await cloudRefreshList(); cloudPush();
    } catch (e) { C = keep; saveC(); ms.textContent = "つながりません：" + e.message }
  };
}

/* ---------- 担当者の色 ---------- */
const OWNER_COLORS = [["庄田", "var(--own-black)"], ["小浦", "#6b7a2a"], ["竹中", "#2e8b57"], ["五十嵐", "#7b4fa8"]];
function ownerColor(n) { n = String(n || "").replace(/[\s　]/g, ""); const c = OWNER_COLORS.find(([k]) => n.includes(k)); return c ? c[1] : "" }
function whoStyle(n) { const c = ownerColor(n); return c ? `background:${c};color:#fff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.3)` : "" }

/* ---------- 一覧の見せ方 ---------- */
function visibleSites() { return S.sites.filter(s => !cloudOn() || C.all || !s.owner || s.owner === me()) }
function canDelete(s) { return !cloudOn() || !s.owner || s.owner === me() }

/* ---------- PDF 置き場 ---------- */
/* ---------- PDF をこの機械の中に残す（ネットがなくても見られるように） ---------- */
const online = () => navigator.onLine !== false;
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
let pdfDbP;
function pdfDb() {
  return pdfDbP || (pdfDbP = new Promise(r => {
    try {
      const q = indexedDB.open("kensa-pdf", 1);
      q.onupgradeneeded = () => q.result.createObjectStore("kv");
      q.onsuccess = () => { try { navigator.storage && navigator.storage.persist && navigator.storage.persist() } catch (e) {} r(q.result) };
      q.onerror = () => r(null);
    } catch (e) { r(null) }
  }));
}
const idbReq = (mode, fn) => pdfDb().then(db => !db ? null : new Promise(r => {
  try {
    const tx = db.transaction("kv", mode), q = fn(tx.objectStore("kv"));
    if (mode === "readonly") { q.onsuccess = () => r(q.result); q.onerror = () => r(null) }
    else { tx.oncomplete = () => r(true); tx.onerror = tx.onabort = () => r(false) }
  } catch (e) { r(null) }
}));
const kvGet = k => idbReq("readonly", st => st.get(k));
const kvHas = async k => (await idbReq("readonly", st => st.count(k))) > 0;
const kvKeys = pre => idbReq("readonly", st => st.getAllKeys(IDBKeyRange.bound(pre, pre + "\uffff")));
const kvSet = (k, v) => idbReq("readwrite", st => { st.put(v, k) });
const kvDel = k => idbReq("readwrite", st => { st.delete(k) });
const kvDelPre = pre => idbReq("readwrite", st => { st.delete(IDBKeyRange.bound(pre, pre + "\uffff")) });
// 保存の名前に、日付とサイズも入れる（ドライブで差し替えられたら、別物として取り直す）
const pdfKey = (sid, p) => `pdf:${sid}:${p.id}:${p.created || 0}:${p.size || 0}`;
async function pdfCachePut(sid, p, name, blob) {
  const buf = await new Response(blob).arrayBuffer();
  await kvDelPre(`pdf:${sid}:${p.id}:`);
  return kvSet(pdfKey(sid, p), { name, buf });
}
// その現場の PDF を、まだ保存していないものだけ、2本ずつ取って保存する。ドライブから消えたものは、この機械からも消す
const pdfJobs = new Map();
function pdfCacheAll(s, L, step) {
  if (!cloudOn() || !online()) return Promise.resolve();
  if (pdfJobs.has(s.id)) return pdfJobs.get(s.id);
  const job = (async () => {
    try {
      const keep = new Set(L.map(p => pdfKey(s.id, p)));
      for (const k of (await kvKeys(`pdf:${s.id}:`)) || []) if (!keep.has(k)) await kvDel(k);
      const todo = [];
      for (const p of L) if (!(await kvHas(pdfKey(s.id, p)))) todo.push(p);
      await pool(todo, 2, async p => {
        try {
          step && step(p.id, "busy");
          const r = await relay("getPdf", { fileId: p.id });
          const ok = await pdfCachePut(s.id, p, r.name, b64ToBlob(r.data, "application/pdf"));
          step && step(p.id, ok ? "ok" : "ng");
        } catch (e) { step && step(p.id, "ng") }
      });
    } catch (e) {}
  })().finally(() => pdfJobs.delete(s.id));
  pdfJobs.set(s.id, job);
  return job;
}
// 現場を開いた時に、裏でその現場の PDF を保存しておく
async function pdfAutoCache(id) {
  const s = S.sites.find(x => x.id === id);
  if (!s || !cloudOn() || !online()) return;
  try { await pdfCacheAll(s, await pdfList(s)) } catch (e) {}
}

async function pdfList(s) {
  if (cloudOn()) {
    const lk = "list:" + s.id;
    if (online()) {
      try {
        const r = await withTimeout(relay("listPdfs", { id: s.id }), 10000, "ドライブから返事がありません");
        const L = r.pdfs.map(p => ({ id: p.fileId, name: p.name, created: p.created, by: p.by, size: p.size }));
        kvSet(lk, L);
        return L;
      } catch (e) { const c = await kvGet(lk); if (c) return c; throw e }
    }
    const c = await kvGet(lk);
    if (c) return c;
    throw new Error("ネットにつながっていません。つながっている時に、この現場を一度開いてください");
  }
  return (s.pdfs || []).map(p => ({ id: p.id, name: p.name, created: p.created, by: p.by, size: p.size }));
}
async function pdfPut(s, name, blob) {
  name = String(name).replace(/[\\/:*?"<>|]/g, "_");
  if (cloudOn()) { await relay("putPdf", { id: s.id, name, data: await blobToB64(blob) }); return }
  const data = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob) });
  s.pdfs = (s.pdfs || []).filter(p => p.name !== name.replace(/\.pdf$/i, "") + ".pdf");
  s.pdfs.unshift({ id: uid(), name: name.replace(/\.pdf$/i, "") + ".pdf", created: Date.now(), by: me(), size: blob.size, data }); touch(s);
}
async function pdfGet(s, id, m) {
  if (cloudOn()) {
    if (m) { const e = await kvGet(pdfKey(s.id, m)); if (e) return { name: e.name, blob: new Blob([e.buf], { type: "application/pdf" }) } }
    if (!online()) throw new Error("ネットにつながっていないので、この PDF はまだ開けません。つながっている時に開くと、この機械に保存されます");
    const r = await relay("getPdf", { fileId: id });
    const blob = b64ToBlob(r.data, "application/pdf");
    if (m) pdfCachePut(s.id, m, r.name, blob);
    return { name: r.name, blob };
  }
  const p = (s.pdfs || []).find(x => x.id === id); return { name: p.name, blob: b64ToBlob(b64(p.data), "application/pdf") };
}
async function pdfDel(s, id) {
  if (cloudOn()) { await relay("deletePdf", { fileId: id }); await kvDelPre(`pdf:${s.id}:${id}:`); return }
  s.pdfs = (s.pdfs || []).filter(x => x.id !== id); touch(s);
}
async function pdfPage(s) {
  const b = $("#body");
  b.innerHTML = `<div class="tools"><span class="eyebrow" style="letter-spacing:.05em">この現場の PDF</span>${viewMode() ? "" : `<button class="btn" id="pa1">＋ PDFを入れる</button>`}</div><div id="pdl" class="pdl"><div class="empty">読み込み中…</div></div>${viewMode() ? "" : `<p class="name-l">PDF をこの画面にドラッグ＆ドロップしても入れられます。写真・書類の「PDFにして保存」をすると、ここにも自動で入ります。</p>`}`;
  const paint = async () => {
    let L = [];
    try { L = await pdfList(s) } catch (e) { $("#pdl").innerHTML = `<div class="empty">読み込めませんでした：${esc(e.message)}</div>`; return }
    $("#pdl").innerHTML = L.length ? L.map(p => `<div class="pdr" data-p="${p.id}"><span class="pi">PDF</span><span class="pn"><b>${esc(p.name)}</b><small>${fmt(p.created)}${p.by ? "　" + esc(p.by) : ""}${p.size ? "　" + (p.size / 1048576).toFixed(1) + "MB" : ""}</small></span><span class="pdo" data-o="${p.id}" style="font-size:12px;margin:0 8px;white-space:nowrap"></span>${viewMode() ? "" : `<button class="ic" data-pd="${p.id}" aria-label="削除">🗑</button>`}</div>`).join("") : `<div class="empty">PDF はまだありません。</div>`;
    b.querySelectorAll(".pdr").forEach(e => e.onclick = async ev => {
      const del = ev.target.closest("[data-pd]");
      if (del) { ev.stopPropagation(); if (await yn("この PDF を削除しますか？")) { await pdfDel(s, del.dataset.pd); paint() } return }
      cloudMsg("PDF を開いています…", true);
      try { const g = await pdfGet(s, e.dataset.p, L.find(x => x.id === e.dataset.p)); cloudMsg(""); showPdf(g.name, g.blob) } catch (err) { cloudMsg("開けませんでした：" + err.message) }
    });
    if (cloudOn()) {
      // 各 PDF に「この機械に保存してあるか」の印を出す。ネットがあれば、足りない分を裏で保存する
      const ST = { ok: ["✓ 保存済み", "#2e7d32"], busy: ["保存中…", "#888"], wait: ["保存待ち", "#888"], no: ["オフラインでは開けません", "#c0432a"], ng: ["保存できませんでした", "#c0432a"] };
      const setO = (id, st) => { const el = [...b.querySelectorAll("[data-o]")].find(x => x.dataset.o === id); if (el) { el.textContent = ST[st][0]; el.style.color = ST[st][1] } };
      const markAll = async done => { for (const p of L) setO(p.id, (await kvHas(pdfKey(s.id, p))) ? "ok" : !online() ? "no" : done ? "ng" : "wait") };
      await markAll(false);
      pdfCacheAll(s, L, setO).then(() => markAll(true));
    }
  };
  const add = async fs => { fs = [...fs].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)); if (!fs.length) return; for (let i = 0; i < fs.length; i++) { cloudMsg(`PDF を入れています… ${i + 1} / ${fs.length}`, true); try { await pdfPut(s, fs[i].name, fs[i]) } catch (e) { cloudMsg("入れられませんでした：" + e.message); return } } cloudMsg("✓ PDF を入れました"); paint() };
  if (!viewMode()) {
    $("#pa1").onclick = () => { const i = document.createElement("input"); i.type = "file"; i.accept = "application/pdf,.pdf"; i.multiple = true; i.onchange = () => add(i.files); i.click() };
    b.ondragover = e => { if (isFile(e)) e.preventDefault() }; b.ondrop = e => { if (!isFile(e)) return; e.preventDefault(); add(e.dataTransfer.files) };
  }
  paint();
}
function showPdf(name, blob) {
  const url = URL.createObjectURL(blob), d = document.getElementById("cpdf");
  d.innerHTML = `<div class="pvh"><b>${esc(name)}</b><span class="sp"></span><a class="btn ghost" href="${url}" target="_blank" rel="noopener" download="${esc(name)}">開く・保存</a><button class="btn" id="pvx">閉じる</button></div><iframe src="${url}" title="${esc(name)}"></iframe>`;
  d.showModal(); d.querySelector("#pvx").onclick = () => { d.close(); setTimeout(() => URL.revokeObjectURL(url), 1000) };
}
// 写真・書類で作った PDF を、その現場の PDF 置き場にも入れる
window.kensaPdf = async (name, blob) => { const s = site(); if (!s) return; try { await pdfPut(s, name, blob); cloudMsg("✓ PDF 置き場にも入れました") } catch (e) { cloudMsg("PDF 置き場に入れられませんでした") } };

/* ---------- 物件を消す（先に全部 PDF にして保存） ---------- */
function formCapture(file, id) {
  return new Promise(res => {
    const f = document.createElement("iframe"); f.style.cssText = "position:fixed;left:-3000px;top:0;width:900px;height:1200px;opacity:0";
    let done = false; const fin = v => { if (done) return; done = true; window.kensaCap = null; setTimeout(() => f.remove(), 500); res(v) };
    window.kensaCap = (name, blob) => fin({ name, blob });
    f.onload = () => hookFrame(f, true);
    f.src = `${file}.html?site=${encodeURIComponent(id)}&cap=1`; document.body.appendChild(f);
    setTimeout(() => fin(null), 90000);
  });
}
async function deleteSiteFlow(s) {
  if (!canDelete(s)) { alert("消せるのは担当者（" + s.owner + "）だけです"); return }
  if (!await choose(`「${s.name}」を消します。先に写真・書類・PDF を全部 PDF にして、ドライブの保管フォルダとこの機械に保存してから消します。`, "PDFにしてから消す", "やめる")) return;
  const files = [], folder = `${s.name}_${ymd()}`;
  try {
    if (cloudOn()) { s.stale = true; await cloudOpen(s.id) }
    if (s.photos.some(p => p.src)) { cloudMsg("写真を PDF にしています…", true); const blob = await makePhotoPdf(s); if (blob) files.push({ name: `${s.name}_中間・完了検査用写真.pdf`, blob }) }
    for (const [k, l, key] of FORMS) { const d = readForm(key); if (!d || !d.props || !d.props[s.id]) continue; cloudMsg(`${l}を PDF にしています…`, true); const r = await formCapture(k, s.id); if (r) files.push({ name: `${s.name}_${l}.pdf`, blob: r.blob }) }
    const stored = await pdfList(s);
    for (let i = 0; i < stored.length; i++) { cloudMsg(`PDF 置き場の中身を集めています… ${i + 1} / ${stored.length}`, true); if (files.some(f => f.name === stored[i].name)) continue; const g = await pdfGet(s, stored[i].id, stored[i]); files.push({ name: g.name, blob: g.blob, stored: true }) }
    if (!files.length) { if (!await choose("PDF にできる中身がありませんでした。このまま消しますか？", "消す", "やめる")) { cloudMsg(""); return } }
    else {
      for (let i = 0; i < files.length; i++) {
        cloudMsg(`この機械に PDF を保存しています… ${i + 1} / ${files.length}`, true);
        const a = document.createElement("a"); a.href = URL.createObjectURL(files[i].blob); a.download = files[i].name; document.body.appendChild(a); a.click();
        const h = a.href; setTimeout(() => { a.remove(); URL.revokeObjectURL(h) }, 60000);
        await new Promise(res => setTimeout(res, 700));
      }
      if (cloudOn()) {
        const gen = files.filter(f => !f.stored);
        for (let i = 0; i < gen.length; i++) { cloudMsg(`ドライブの保管フォルダへ送っています… ${i + 1} / ${gen.length}`, true); await relay("archivePut", { folder, name: gen[i].name, data: await blobToB64(gen[i].blob) }) }
        await relay("archiveCopyPdfs", { id: s.id, folder });
      }
      cloudMsg("");
      if (!await choose(`PDF を ${files.length} 個、この機械の「ダウンロード」に保存しました${cloudOn() ? "（ドライブの「完了した物件（保管）」にも入れました）" : ""}。保存できましたか？「はい」で物件を消します。`, "はい、消す", "やめる")) return;
    }
    if (cloudOn()) await relay("deleteSite", { id: s.id });
    S.sites = S.sites.filter(x => x.id !== s.id); dropForms(s.id); save(); cur = null; location.hash = ""; render(); cloudMsg("✓ 消しました");
  } catch (e) { cloudMsg("途中で止まりました：" + e.message + "（物件は消していません）", true) }
}
