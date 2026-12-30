// Copyright (c) 2026 Triumph Enterprise. All rights reserved. See LICENSE.
// Ledger service worker: lets the app open without internet, or on a connection too weak to load it.
// The page is fetched fresh, but only waited for a few seconds: after that the saved copy opens
// and the new one is kept for next time. A new page is only used once the app.css and app.js it
// names are saved too, so a dropped connection can't leave half of one version and half of another.
// Libraries (Firebase SDK, jsPDF, fonts) are versioned URLs, so they're served from the cache
// once downloaded. Firestore and sign-in traffic is never touched; the Firebase SDK keeps its
// own offline copy of the records.
const CACHE = 'ledger-v2'; // bumped when a library version changes, so old copies are cleared
const WAIT_MS = 2500; // how long a weak connection is given before the saved copy is used
const APP_FILES = ['terms.html', 'privacy.html', 'manifest.webmanifest', 'words.bin',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
const LIBRARIES = [
  'https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js',
  'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@600;700&display=swap'
];
const LIBRARY_HOSTS = ['www.gstatic.com', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

const after = ms => new Promise(done => setTimeout(done, ms));
const cacheable = res => res && (res.ok || res.type === 'opaque');
const saved = (cache, req) => cache.match(req, { ignoreVary: true });
const HOME = new URL('./', self.location).href;
const isHome = url => url.origin + url.pathname === HOME || url.origin + url.pathname === HOME + 'index.html';

// The versioned files a page names, e.g. app.js?v=1a2b3c4d (the start of the file's SHA-256: tests/stamp.sh).
const filesOf = html => [...html.matchAll(/(?:app\.css|app\.js)\?v=([0-9a-f]{8})/g)].map(m => ({ url: new URL(m[0], HOME).href, v: m[1] }));

async function saveFile(cache, file){
  if(await cache.match(file.url)) return;
  const res = await fetch(file.url, { cache: 'reload' });
  if(!res.ok) throw new Error('not loaded');
  // While an update is going out, the new page can arrive with the old file: that pair is left for next time.
  const hash = await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer());
  const v = [...new Uint8Array(hash).slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
  if(v !== file.v) throw new Error('not the version asked for');
  await cache.put(file.url, res);
}

// Saves the app's page with the files it names, and drops versions older than the one it replaces.
async function saveHome(cache, res){
  const files = filesOf(await res.clone().text());
  await Promise.all(files.map(f => saveFile(cache, f)));
  const old = await cache.match(HOME), keep = new Set(files.map(f => f.url).concat(old ? filesOf(await old.text()).map(f => f.url) : []));
  await cache.put(HOME, res.clone());
  for(const req of await cache.keys()) if(/\/app\.(css|js)(\?|$)/.test(req.url) && !keep.has(req.url)) await cache.delete(req);
  return res;
}

self.addEventListener('install', (event)=>{
  event.waitUntil((async ()=>{
    const cache = await caches.open(CACHE);
    const home = await fetch(HOME, { cache: 'reload' });
    if(!home.ok) throw new Error('not loaded');
    await Promise.all([saveHome(cache, home), cache.addAll(APP_FILES)]);
    // Best effort: the page also caches these as it loads them.
    await Promise.allSettled(LIBRARIES.map(async url =>{ if(!await saved(cache, url)) await cache.add(new Request(url, { mode: 'cors' })); }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event)=>{
  event.waitUntil((async ()=>{
    for(const key of await caches.keys()) if(key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

// The app asks whether there's a newer version (see "Staying up to date" in app.js). It's told only
// once the whole of it is saved here, so the refresh that follows can't bring back the old one.
self.addEventListener('message', (event)=>{
  const port = event.ports[0];
  if(event.data !== 'newest' || !port) return;
  event.waitUntil((async ()=>{
    try{
      const res = await fetch(HOME, { cache: 'no-cache' });
      if(!res.ok) throw new Error('not loaded');
      const files = filesOf(await res.clone().text()).map(f => f.url);
      await saveHome(await caches.open(CACHE), res);
      port.postMessage(files);
    }catch(e){ port.postMessage(null); }
  })());
});

// The network's answer if it comes in time, else the saved copy, else whatever the network ends up saying.
async function inTime(event, fresh, hit){
  const settled = fresh.catch(()=> null);
  event.waitUntil(settled);
  const res = await (hit ? Promise.race([settled, after(WAIT_MS)]) : settled);
  if(res && (res.ok || !hit)) return res;
  return hit || Response.error();
}

self.addEventListener('fetch', (event)=>{
  const req = event.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);

  if(url.origin === self.location.origin){
    event.respondWith((async ()=>{
      const cache = await caches.open(CACHE);
      if(req.mode === 'navigate' && isHome(url)){
        // (?emulator=1, or a link from an email, opens the same page.)
        const hit = await cache.match(HOME) || await cache.match(HOME + 'index.html');
        return inTime(event, fetch(req).then(res => res.ok ? saveHome(cache, res) : res), hit);
      }
      const hit = await saved(cache, req);
      if(hit && /[?&]v=/.test(url.search)) return hit; // its version is in its address
      return inTime(event, fetch(req).then(res =>{ if(res.ok) event.waitUntil(cache.put(req, res.clone())); return res; }),
        hit || await cache.match(req, { ignoreSearch: true, ignoreVary: true }));
    })());
    return;
  }

  if(LIBRARY_HOSTS.includes(url.hostname)){
    // Cache first: these URLs carry a version, so a cached copy never goes stale.
    event.respondWith((async ()=>{
      const cache = await caches.open(CACHE);
      const hit = await saved(cache, req);
      if(hit) return hit;
      const fresh = fetch(req).then(res =>{ if(cacheable(res)) event.waitUntil(cache.put(req, res.clone())); return res; });
      // The page isn't drawn until its fonts' stylesheet answers: on a weak connection it goes without.
      if(url.hostname === 'fonts.googleapis.com') return inTime(event, fresh, new Response('', { headers: { 'Content-Type': 'text/css' } }));
      return fresh;
    })());
  }
});

// An alert for the owner, sent by the email service when a report comes out short or over.
self.addEventListener('push', (event)=>{
  let m = {}; try{ m = event.data.json(); }catch(e){}
  event.waitUntil(self.registration.showNotification(m.title || 'Ledger', { body: m.body || 'Open Ledger to see it.', tag: m.tag, renotify: !!m.tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' }));
});
self.addEventListener('notificationclick', (event)=>{
  event.notification.close();
  event.waitUntil((async ()=>{
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find(c => isHome(new URL(c.url)));
    if(!open) return self.clients.openWindow(HOME);
    open.postMessage('bell');
    return open.focus();
  })());
});
