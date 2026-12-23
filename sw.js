// Offline: aplikace a seznam zastávek z cache, odjezdy vždy ze sítě (aplikace si poslední ukládá sama).
const CACHE = 'tabule-v5'; // v5: ikony Etappy; v4: seznam zastávek s verzí v adrese; stará cache se při aktivaci smaže

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', 'manifest.webmanifest', 'icons/icon.svg'])).then(() => self.skipWaiting()));
});

// maže jen vlastní starší cache: na stejné adrese (github.io) můžou být i jiné aplikace
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('tabule-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Podklad mapy (OpenFreeMap): dlaždice, písma, ikony a styl se ukládají, jak je mapa načítá, a bez signálu se berou
// odtud. Jen navštívená místa a přiblížení; nejstarší se mažou nad limit. Jméno bez „tabule-“, ať ho úklid
// starých verzí nesmaže.
const MAP_CACHE = 'map-tiles-v1';
const MAP_HOST = 'tiles.openfreemap.org';
const MAP_MAX = 900; // záznamů (~40–60 MB)
let mapPuts = 0;
const ASSETS_MAX = 60;

async function trimMap(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAP_MAX))) await cache.delete(k); // nejstarší první
}

function mapRequest(e) {
  const path = new URL(e.request.url).pathname;
  // jen soubory, které se nemění (dlaždice s verzí v adrese, písma, ikony), jdou z uložených; styl a popis zdroje ze sítě
  const cacheFirst = /\.pbf$|\/fonts\/|\/sprite/.test(path);
  const save = (res) => {
    if (res.ok) {
      const copy = res.clone();
      e.waitUntil(caches.open(MAP_CACHE).then(async (c) => { await c.put(e.request, copy); if (++mapPuts % 25 === 0) await trimMap(c); }));
    }
    return res;
  };
  // styl a popis zdroje: ze sítě (mění se), při výpadku uložený; dlaždice, písma a ikony: uložené, jinak ze sítě
  e.respondWith(cacheFirst
    ? caches.match(e.request).then((hit) => hit ?? fetch(e.request).then(save))
    : fetch(e.request).then(save).catch(() => caches.match(e.request)));
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'GET' && url.hostname === MAP_HOST) { mapRequest(e); return; }
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/v1/') || url.searchParams.has('fresh')) return; // fresh: čerstvá stránka po nové verzi (part.js)

  const save = (res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  };

  // Stránka: hned z uložené kopie (rychlé i při slabém signálu), nová verze se mezitím stáhne na pozadí a ukáže se při
  // příštím otevření. Bez uložené kopie (první start) síť. no-cache: GitHub Pages posílá max-age=600, jinak by si prohlížeč
  // novou stránku nechal 10 min jen pro sebe.
  if (e.request.mode === 'navigate') {
    // uloží se i jako './': stránka otevřená s jinou adresou (?…) jinak dostávala starou kopii
    const update = fetch(e.request, { cache: 'no-cache' }).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./', copy)); } return save(res); });
    e.waitUntil(update.catch(() => {}));
    e.respondWith(caches.match(e.request).then((hit) => hit ?? caches.match('./')).then((hit) => hit ?? update));
    return;
  }

  // Co pojede? (explore/<region>/): manifest ze sítě (nové sestavení dat), při výpadku z cache.
  // Dlaždice, linky a trasy mají v adrese sestavení (?b=…): z cache, jinak ze sítě; starší sestavení se smažou.
  // Uložené jsou jen navštívené oblasti – offline funguje to, co už uživatel otevřel.
  if (url.pathname.includes('/explore/')) {
    if (url.pathname.endsWith('/manifest.json')) {
      e.respondWith(fetch(e.request).then(save).catch(() => caches.match(e.request)));
      return;
    }
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((res) => {
      if (res.ok) {
        e.waitUntil(caches.open(CACHE).then(async (c) => {
          for (const req of await c.keys()) {
            const u = new URL(req.url);
            if (u.pathname === url.pathname && u.search !== url.search) await c.delete(req);
          }
        }));
      }
      return save(res);
    })));
    return;
  }

  // Seznam zastávek (~0,3 MB gzip): hned z cache, na pozadí se stáhne novější pro příští otevření.
  // Adresa nese verzi aplikace (?v=…): nová verze aplikace = jiná adresa = stáhne se hned; starší verze se smažou.
  if (url.pathname.endsWith('.json')) {
    e.waitUntil(caches.open(CACHE).then(async (c) => {
      for (const req of await c.keys()) {
        const u = new URL(req.url);
        if (u.pathname === url.pathname && u.search !== url.search) await c.delete(req);
      }
    }));
    const network = fetch(e.request).then(save);
    e.waitUntil(network.catch(() => {}));
    e.respondWith(caches.match(e.request).then((hit) => hit ?? network));
    return;
  }

  // Soubory s hashem v názvu se nemění: cache, jinak síť. Každá verze jich přidá ~10: nechat posledních pár verzí, ať úložiště neroste bez konce.
  if (e.request.url.includes('/assets/')) {
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE).then(async (c) => {
          await c.put(e.request, copy);
          const old = (await c.keys()).filter((r) => r.url.includes('/assets/'));
          for (const r of old.slice(0, Math.max(0, old.length - ASSETS_MAX))) await c.delete(r); // nejstarší první
        }));
      }
      return res;
    })));
    return;
  }
  e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then(save)));
});

// Upozornění ze serveru (Web Push): stejný tag jako místní notifikace jízdy, takže se přepisují
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* prázdná zpráva */ }
  e.waitUntil((async () => {
    // Přišlo pozdě (telefon byl bez signálu): staré „Vystup teď“ by jen mátlo. Web Push musí něco ukázat, tak potichu a hned zavřít.
    if (Number.isFinite(m.exp) && Date.now() > m.exp + 30_000) {
      await self.registration.showNotification(m.title ?? 'Etappy', { body: m.body ?? '', tag: 'old', silent: true });
      for (const n of await self.registration.getNotifications({ tag: 'old' })) n.close();
      return;
    }
    // bez obrázku karty (čistší lišta); stavová aktualizace (m.status) přepíše tutéž notifikaci potichu, důležité události zazvoní
    return self.registration.showNotification(m.title ?? 'Etappy', {
    body: m.body ?? '', tag: m.tag ?? 'ride', renotify: !m.status, silent: Boolean(m.status), requireInteraction: Boolean(m.alert),
    vibrate: Array.isArray(m.vibrate) ? m.vibrate.slice(0, 12) : m.alert ? [800, 200, 800, 200, 800, 200, 1200] : [400, 150, 400], icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url: './', ...(m.data ?? {}) },
    actions: Array.isArray(m.actions) ? m.actions.slice(0, 2) : [],
    });
  })());
});

// Klepnutí na notifikaci sledované jízdy: přepnout do otevřené aplikace, jinak ji otevřít.
// Tlačítko „Zastavit sledování“: server jízdu odebere, aplikaci se to řekne (otevřené hned, zavřená při příštím otevření)
async function stopRide(id, api) {
  try {
    const sub = await self.registration.pushManager.getSubscription();
    if (sub && api) await fetch(`${api}/v1/push/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint, id }) });
  } catch { /* server se dozví při příští změně jízd */ }
  const cache = await caches.open('pending-stops');
  await cache.put(`pending-stop/${encodeURIComponent(id)}`, new Response('1'));
  for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'stop-ride' });
}

async function addOption(opt) {
  const cache = await caches.open('pending-stops');
  if (opt) await cache.put(`pending-add/${encodeURIComponent(opt.ride)}`, new Response(JSON.stringify(opt)));
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of list) c.postMessage({ type: 'stop-ride' });
  const open = list.find((c) => new URL(c.url).origin === location.origin);
  return open ? open.focus() : self.clients.openWindow('./#/sledovane');
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  // „Přidat S20 8:51“: aplikace si spoj přidá sama (otevřená hned, jinak po otevření)
  if (e.action === 'add') { e.waitUntil(addOption(e.notification.data?.opt)); return; }
  if (e.action === 'stop') { e.waitUntil(stopRide(e.notification.data?.ride, e.notification.data?.api)); return; }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => new URL(c.url).origin === location.origin);
    return open ? open.focus() : self.clients.openWindow(e.notification.data?.url ?? './');
  }));
});
