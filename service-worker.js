// غيّر رقم الإصدار عند كل تحديث للتطبيق
const CACHE = 'masar-pro-v2';
const LOCAL = ['./','index.html','manifest.json','css/style.css','js/config.js','js/data.js','js/app.js','js/background.js','js/main.js','icons/icon-192.png','icons/icon-512.png','icons/apple-touch-icon.png'];
const CDN = [
  'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.js',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
];
const STATIC_HOSTS = ['cdnjs.cloudflare.com','fonts.googleapis.com','fonts.gstatic.com','www.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(async c => {
    await c.addAll(LOCAL);
    await Promise.allSettled(CDN.map(u => c.add(u)));
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('masar-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const save = res => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  };
  if (url.origin === location.origin) {
    // ملفات التطبيق: الشبكة أولاً ليصل التحديث، والكاش عند انقطاع النت
    e.respondWith(fetch(req).then(save).catch(() => caches.match(req, {ignoreSearch:true}).then(r => r || caches.match('index.html'))));
  } else if (STATIC_HOSTS.includes(url.hostname)) {
    // المكتبات والخطوط: الكاش أولاً
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(save)));
  }
});
