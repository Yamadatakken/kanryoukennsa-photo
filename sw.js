// 中間・完了検査資料 オフライン用の仕組み
// 画面（html）：ネットがあれば最新版を取る。ネットがない・3秒で返事がない時は保存してある版を出す。
// そのほかのファイル：保存してある版をすぐ使い、裏で新しい版に入れかえておく。
const CACHE = "kensa-v5";
const FILES = ["./", "./kanri.html", "./shoene.html", "./check.html", "./cloud.js", "./help.html",
  "./help/01_list.jpg", "./help/02_settings.jpg", "./help/03_photo_tab.jpg", "./help/04_photo_cells.jpg", "./help/05_photo_add.jpg", "./help/06_kanamono.jpg", "./help/07_bulk.jpg", "./help/08_daicho.jpg", "./help/09_pdf.jpg", "./help/10_kanri_ops.jpg", "./help/10_kanri_ops_red.jpg", "./help/10_kanri_top.jpg", "./help/12_shoene_ops.jpg", "./help/12_shoene_top.jpg", "./help/14_check_ops.jpg", "./help/14_check_top.jpg", "./help/20_ipad_list.jpg", "./help/21_ipad_view.jpg", "./help/22_ipad_zoom.jpg", "./help/ill_01.png", "./help/ill_02.png", "./help/ill_03.png", "./help/ill_04.png", "./help/ill_05.png",
  "./jspdf.umd.min.js", "./pdf-lib.min.js", "./manifest.webmanifest",
  "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 保存の名前：「?」から後ろは付けない。index.html は "./" と同じ扱い
function keyOf(url) {
  const u = new URL(url);
  let p = u.pathname;
  if (p.endsWith("/index.html")) p = p.slice(0, -10);
  return u.origin + p;
}

async function fromNet(req, key) {
  const res = await fetch(req, { cache: "no-cache" });
  if (res.ok) (await caches.open(CACHE)).put(key, res.clone());
  return res;
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const key = keyOf(req.url);
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      const net = fromNet(new Request(key), key);
      const late = new Promise(r => setTimeout(r, 3000));
      try {
        const res = await Promise.race([net, late]);
        if (res && res.ok) return res;
      } catch (err) {}
      e.waitUntil(net.catch(() => {}));
      return (await caches.match(key)) || net;
    })());
    return;
  }
  e.respondWith((async () => {
    const cached = await caches.match(key);
    const net = fromNet(req, key).catch(() => null);
    if (cached) { e.waitUntil(net); return cached; }
    return (await net) || new Response("オフラインです", { status: 503 });
  })());
});
