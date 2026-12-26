// Service worker: makes the app open fast and work without the internet once it has
// been opened online. (The service worker never sees the camera, only the app's files.)
//
//  - Big files that hardly ever change (tracking models, MediaPipe, the font) come
//    straight from the saved copy. If one of them changes, change BIG's number.
//  - Everything else is checked with the site every time, so a new version shows up
//    on the next refresh; the saved copy is only used when the site can't be reached.

const BIG = 'webcam-play-big-1';
const APP = 'webcam-play-app';
const WAIT = 5000; // ms before giving up on a slow connection and using the saved copy

const BIG_FILES = [
  'vendor/mediapipe/vision_bundle.mjs',
  'vendor/mediapipe/wasm/vision_wasm_internal.js',
  'vendor/mediapipe/wasm/vision_wasm_internal.wasm',
  'models/selfie_segmenter.tflite',
  'models/pose_landmarker_full.task',
  'models/pose_landmarker_lite.task',
  'models/person_finder.tflite',
  'models/blaze_face_short_range.tflite',
  'models/face_landmarker.task',
  'fonts/baloo2-latin.woff2',
];
const APP_FILES = ['./', 'css/style.css', 'js/main.js', 'js/track/worker.js', 'js/track/engine.js', 'js/track/spotter.js'];
const isBig = (path) => /\/(vendor|models|fonts)\//.test(path);

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const app = await caches.open(APP);
    await app.addAll(APP_FILES);
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('webcam-play-') && name !== BIG && name !== APP) await caches.delete(name);
    await self.clients.claim();
  })());
});

// Once the game is running, the page asks for the rest to be saved.
self.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'save') return;
  e.waitUntil((async () => {
    const big = await caches.open(BIG), app = await caches.open(APP);
    for (const f of BIG_FILES) if (!(await big.match(f))) await big.add(f).catch(() => {});
    for (const url of e.data.files) if (!isBig(url) && !(await app.match(url))) await app.add(url).catch(() => {});
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(isBig(url.pathname) ? savedFirst(e.request) : siteFirst(e, url));
});

async function savedFirst(request) {
  const cache = await caches.open(BIG);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.status === 200) cache.put(request.url, res.clone()).catch(() => {}); // a full disk is no reason to fail
  return res;
}

async function siteFirst(e, url) {
  const cache = await caches.open(APP);
  const key = url.origin + url.pathname; // the ?options don't change the file
  const site = fetch(e.request.url, { cache: 'no-cache' }).then((res) => {
    if (res.status === 200) e.waitUntil(cache.put(key, res.clone()).catch(() => {}));
    return res;
  });
  site.catch(() => {}); // handled below, or no longer needed
  const slow = new Promise((ok) => setTimeout(ok, WAIT));
  try {
    const res = await Promise.race([site, slow]);
    if (res && res.status < 500) return res;
  } catch (_) { /* offline */ }
  return (await cache.match(key)) || site;
}
