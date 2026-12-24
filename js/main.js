/* ====== التشغيل ====== */
load();
setTheme(store.get('masar.theme') || (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));
showLock();
if(cloudOn()) initCloud().catch(fail);
if('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('service-worker.js');
