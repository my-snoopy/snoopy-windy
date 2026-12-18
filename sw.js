// snoopy-windy service worker
// 앱 셸은 오프라인에서도 열리게 캐시하고, 바람/날씨 API와 지도 타일은
// 낡은 데이터를 보여주지 않도록 network-first로 처리합니다.
const VERSION = '2026-12-18f';
const SHELL_CACHE = 'snoopy-windy-shell-' + VERSION;
const RUNTIME_CACHE = 'snoopy-windy-runtime-' + VERSION;
const SHELL_FILES = [
  './wind.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-maskable.svg',
  './og-image.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE && k !== 'snoopy-windy-shared-v1')
            .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isNetworkFirst(url) {
  return url.hostname.endsWith('open-meteo.com') ||
         url.hostname.endsWith('cartocdn.com') ||
         url.hostname.endsWith('vworld.kr') ||
         url.hostname.endsWith('tile.openstreetmap.org') ||
         url.hostname === 'unpkg.com';
}

async function networkFirst(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === 'opaque')) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (e) {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response('오프라인 상태라 데이터를 불러올 수 없습니다.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function shellFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request).then((response) => {
    if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
    return response;
  }).catch(() => null);
  // HTML은 최신 버전을 우선하고, 오프라인이면 캐시를 씁니다.
  if (request.mode === 'navigate' || request.destination === 'document') {
    const fresh = await network;
    return fresh || cached || new Response('오프라인 상태입니다.', { status: 503 });
  }
  return cached || (await network) || new Response('오프라인 상태입니다.', { status: 503 });
}

// 공유 대상(share_target): 다른 앱에서 공유한 GPX 파일/링크를 받아 캐시에 넣고 앱으로 돌려보냅니다.
async function handleShareTarget(request) {
  try {
    const form = await request.formData();
    const file = form.get('gpx');
    let data = null;
    if (file && typeof file === 'object' && typeof file.text === 'function' && file.size > 0) {
      data = { kind: 'file', name: file.name || '공유된 코스', text: await file.text() };
    } else {
      data = {
        kind: 'url',
        title: form.get('title') || '',
        text: form.get('text') || '',
        url: form.get('url') || ''
      };
    }
    const cache = await caches.open('snoopy-windy-shared-v1');
    const key = new URL('./__shared__', self.registration.scope).href;
    await cache.put(key, new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    }));
  } catch (e) { /* 실패해도 앱은 열립니다 */ }
  return Response.redirect(new URL('./wind.html?shared=1', self.registration.scope).href, 303);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method === 'POST') {
    const url = new URL(request.url);
    if (url.origin === self.location.origin && url.pathname.endsWith('/wind.html')) {
      event.respondWith(handleShareTarget(request));
    }
    return;
  }
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (isNetworkFirst(url)) {
    event.respondWith(networkFirst(request));
  } else if (url.origin === self.location.origin) {
    event.respondWith(shellFirst(request));
  }
});
