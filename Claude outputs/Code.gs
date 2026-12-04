/**
 * 中間・完了検査資料 中継役（Google Apps Script）
 * 工務部アドレスの Google ドライブに、現場のデータ・写真・PDF を保存する。
 *
 * ★ 最初にやること：下の KEY を、4人で使う合言葉に書きかえる。
 */
const KEY = 'ここに合言葉を入れる';
const ROOT_NAME = '中間・完了検査資料';
const ARCHIVE_NAME = '完了した物件（保管）';

/* ---------- 入口 ---------- */
function doGet() {
  return out({ ok: true, app: 'kensa-relay', ver: 1 });
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: '読み取れない送信' }); }
  if (!req || req.key !== KEY) return out({ ok: false, error: '合言葉がちがいます' });
  const fn = ACTIONS[req.action];
  if (!fn) return out({ ok: false, error: '知らない操作: ' + req.action });
  const lock = LockService.getScriptLock();
  const needLock = /^(put|delete|archive)/.test(req.action);
  try {
    if (needLock) lock.waitLock(20000);
    return out(Object.assign({ ok: true }, fn(req) || {}));
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  } finally {
    if (needLock) try { lock.releaseLock(); } catch (x) {}
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- フォルダとファイル ---------- */
function root() {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('ROOT_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const it = DriveApp.getFoldersByName(ROOT_NAME);
  const f = it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_NAME);
  p.setProperty('ROOT_ID', f.getId());
  return f;
}
function child(parent, name, create) {
  const it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return create ? parent.createFolder(name) : null;
}
function siteFolder(id, create) {
  const sites = child(root(), 'sites', true);
  const it = sites.searchFolders('title contains "' + id + '"');
  while (it.hasNext()) { const f = it.next(); if (f.getName().endsWith('__' + id)) return f; }
  return create ? sites.createFolder('現場__' + id) : null;
}
function readJson(folder, name) {
  const it = folder.getFilesByName(name);
  return it.hasNext() ? JSON.parse(it.next().getBlob().getDataAsString('UTF-8')) : null;
}
function writeJson(folder, name, obj) {
  const s = JSON.stringify(obj);
  const it = folder.getFilesByName(name);
  if (it.hasNext()) { it.next().setContent(s); return; }
  folder.createFile(name, s, MimeType.PLAIN_TEXT);
}
function writeBlob(folder, name, base64, mime) {
  const it = folder.getFilesByName(name);
  while (it.hasNext()) it.next().setTrashed(true);
  return folder.createFile(Utilities.newBlob(Utilities.base64Decode(base64), mime, name));
}
function safeName(s) { return String(s || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '名前なし'; }

/* ---------- 操作 ---------- */
const ACTIONS = {
  ping: () => ({ app: 'kensa-relay', ver: 1, root: root().getName() }),

  // 工種・項目名・メンバーなど全員共通の設定
  getSettings: () => ({ settings: readJson(root(), 'settings.json') || {} }),
  putSettings: (r) => { writeJson(root(), 'settings.json', r.settings || {}); return {}; },

  // 一覧（名前・担当・更新日だけ）
  listSites: () => {
    const idx = readJson(root(), 'index.json') || {};
    return { sites: Object.values(idx) };
  },

  // 1つの現場（写真の中身以外）と3つの書類
  getSite: (r) => {
    const f = siteFolder(r.id, false);
    if (!f) return { site: null };
    return { site: readJson(f, 'site.json'), forms: readJson(f, 'forms.json') || {} };
  },
  putSite: (r) => {
    const s = r.site; if (!s || !s.id) throw new Error('現場がありません');
    const f = siteFolder(s.id, true);
    const want = safeName(s.name) + '__' + s.id;
    if (f.getName() !== want) f.setName(want);
    writeJson(f, 'site.json', s);
    if (r.forms) writeJson(f, 'forms.json', r.forms);
    const idx = readJson(root(), 'index.json') || {};
    idx[s.id] = { id: s.id, name: s.name, owner: s.owner || '', updated: s.updated || Date.now(), by: r.by || '' };
    writeJson(root(), 'index.json', idx);
    return { updated: idx[s.id].updated };
  },

  // 写真（1枚ずつ。中身は base64 の jpeg）
  putPhoto: (r) => {
    const f = child(siteFolder(r.id, true), 'photos', true);
    writeBlob(f, r.pid + '.jpg', r.data, 'image/jpeg');
    return {};
  },
  getPhotos: (r) => {
    const f = child(siteFolder(r.id, true), 'photos', true), got = {};
    (r.pids || []).slice(0, 10).forEach(pid => {
      const it = f.getFilesByName(pid + '.jpg');
      if (it.hasNext()) got[pid] = Utilities.base64Encode(it.next().getBlob().getBytes());
    });
    return { photos: got };
  },
  deletePhotos: (r) => {
    const f = child(siteFolder(r.id, true), 'photos', true);
    (r.pids || []).forEach(pid => { const it = f.getFilesByName(pid + '.jpg'); while (it.hasNext()) it.next().setTrashed(true); });
    return {};
  },

  // PDF 置き場
  listPdfs: (r) => {
    const f = child(siteFolder(r.id, true), 'PDF', true), list = [], it = f.getFiles();
    while (it.hasNext()) { const x = it.next(); list.push({ fileId: x.getId(), name: x.getName(), size: x.getSize(), created: x.getDateCreated().getTime(), by: x.getDescription() || '' }); }
    list.sort((a, b) => b.created - a.created);
    return { pdfs: list };
  },
  putPdf: (r) => {
    const f = child(siteFolder(r.id, true), 'PDF', true);
    const file = writeBlob(f, safeName(r.name).replace(/\.pdf$/i, '') + '.pdf', r.data, MimeType.PDF);
    file.setDescription(r.by || '');
    return { fileId: file.getId() };
  },
  getPdf: (r) => {
    const file = DriveApp.getFileById(r.fileId);
    return { name: file.getName(), data: Utilities.base64Encode(file.getBlob().getBytes()) };
  },
  deletePdf: (r) => { DriveApp.getFileById(r.fileId).setTrashed(true); return {}; },

  // 物件を消す前の保管：PDF を1つずつ「完了した物件（保管）/現場名_日付」に入れる
  archivePut: (r) => {
    const a = child(root(), ARCHIVE_NAME, true);
    const box = child(a, safeName(r.folder), true);
    writeBlob(box, safeName(r.name).replace(/\.pdf$/i, '') + '.pdf', r.data, MimeType.PDF);
    return {};
  },
  // PDF 置き場に入っていた PDF を、保管フォルダへ写す
  archiveCopyPdfs: (r) => {
    const a = child(root(), ARCHIVE_NAME, true), box = child(a, safeName(r.folder), true);
    const sf = siteFolder(r.id, false); if (!sf) return { copied: 0 };
    const pf = child(sf, 'PDF', false); if (!pf) return { copied: 0 };
    let n = 0; const it = pf.getFiles();
    while (it.hasNext()) { it.next().makeCopy(box); n++; }
    return { copied: n };
  },

  // 物件を消す（担当者だけ）。フォルダごとゴミ箱へ（30日は戻せる）
  deleteSite: (r) => {
    const idx = readJson(root(), 'index.json') || {}, cur = idx[r.id];
    if (cur && cur.owner && cur.owner !== r.by) throw new Error('担当者だけが消せます');
    const f = siteFolder(r.id, false); if (f) f.setTrashed(true);
    delete idx[r.id]; writeJson(root(), 'index.json', idx);
    return {};
  }
};

/* ---------- 準備の確かめ用（エディタで実行する） ---------- */
function test() {
  Logger.log('保存先フォルダ: ' + root().getName() + ' / ' + root().getUrl());
}
