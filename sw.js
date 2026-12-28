// CRM da M8: guarda a tela no aparelho para abrir rápido e sem internet.
// Página e scripts: busca a versão nova primeiro; sem internet, usa a guardada.
// Dados (Supabase) não passam por aqui.
const V = 'm8crm-v7';
const BASE = ['./', 'app.css', 'app.js', 'manifest.webmanifest', 'fontes/jost-latin.woff2', 'fontes/cormorant-latin.woff2', 'icones/icone-192.png', 'icones/m8-horizontal-marinho.svg', 'icones/m8-simbolo-creme.svg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(BASE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request; const u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  if (/\/assinar\.(html|js|css)$/.test(u.pathname)) return;   // página de assinatura: sempre da rede, nunca guardada como tela do app
  const novoPrimeiro = r.mode === 'navigate' || /\.(js|css)$/.test(u.pathname);
  if (novoPrimeiro) {
    const chave = r.mode === 'navigate' ? './' : r;
    e.respondWith(fetch(r, { cache: 'no-cache' }).then(res => { if (res.ok) { const c = res.clone(); caches.open(V).then(x => x.put(chave, c)); } return res; })
      .catch(() => caches.match(chave)));
    return;
  }
  e.respondWith(caches.match(r).then(m => m || fetch(r).then(res => { if (res.ok) { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); } return res; })));
});
