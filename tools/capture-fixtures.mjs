// Captures real (logged-out) InnerTube responses into tests/fixtures/ for parser tests.
// Usage: node tools/capture-fixtures.mjs
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'tests', 'fixtures');
await mkdir(out, { recursive: true });

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const home = await fetch('https://www.youtube.com/?hl=en&gl=US', { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
const html = await home.text();

function extractJson(src, marker) {
  const i = src.indexOf(marker);
  if (i < 0) return null;
  let start = src.indexOf('{', i);
  let depth = 0, inStr = false, esc = false;
  for (let p = start; p < src.length; p++) {
    const ch = src[p];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { try { return JSON.parse(src.slice(start, p + 1)); } catch { return null; } } }
  }
  return null;
}

const cfg = {};
let pos = 0;
while ((pos = html.indexOf('ytcfg.set({', pos)) >= 0) { Object.assign(cfg, extractJson(html.slice(pos), 'ytcfg.set(') || {}); pos += 10; }
const initialData = extractJson(html, 'var ytInitialData =');
const context = cfg.INNERTUBE_CONTEXT;
context.client.hl = 'en'; context.client.gl = 'US';
console.log('client', cfg.INNERTUBE_CLIENT_VERSION, 'loggedIn', cfg.LOGGED_IN);

async function call(endpoint, body) {
  const r = await fetch(`https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: {
      'User-Agent': UA, 'Content-Type': 'application/json', 'Accept-Language': 'en-US,en;q=0.9',
      'X-Youtube-Client-Name': '1', 'X-Youtube-Client-Version': cfg.INNERTUBE_CLIENT_VERSION,
      'X-Goog-Visitor-Id': context.client.visitorData, 'Origin': 'https://www.youtube.com',
    },
    body: JSON.stringify({ context, ...body }),
  });
  if (!r.ok) throw new Error(`${endpoint} -> ${r.status}`);
  return r.json();
}
async function save(name, data) {
  await writeFile(join(out, name), JSON.stringify(data));
  console.log('saved', name, JSON.stringify(data).length);
}

// Find the first continuation token anywhere under a node, optionally filtered by a predicate on the path.
function findAll(node, key, acc = [], path = []) {
  if (Array.isArray(node)) node.forEach((v, i) => findAll(v, key, acc, path.concat(i)));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === key) acc.push({ value: v, path: path.concat(k) });
      findAll(v, key, acc, path.concat(k));
    }
  }
  return acc;
}

await save('home-logged-out.json', initialData);
await save('ytcfg-sample.json', {
  INNERTUBE_CLIENT_VERSION: cfg.INNERTUBE_CLIENT_VERSION, INNERTUBE_CLIENT_NAME: cfg.INNERTUBE_CLIENT_NAME,
  LOGGED_IN: cfg.LOGGED_IN, SESSION_INDEX: cfg.SESSION_INDEX, INNERTUBE_CONTEXT: { client: { clientName: context.client.clientName, clientVersion: context.client.clientVersion } },
});

const search = await call('search', { query: 'documentary deep sea' });
await save('search.json', search);
const searchTok = findAll(search, 'continuationCommand').map(x => x.value.token).filter(Boolean).pop();
if (searchTok) await save('search-continuation.json', await call('search', { continuation: searchTok }));

const next = await call('next', { videoId: 'VlcI2Vu5uV4' });
await save('next-chapters-heatmap.json', next);
const tokens = findAll(next, 'continuationCommand').map(x => ({ token: x.value.token, path: x.path.join('.') }));
const commentsTok = tokens.find(t => /engagementPanels|itemSectionRenderer/.test(t.path) && /comment/i.test(JSON.stringify(t)))?.token
  || tokens.find(t => t.path.startsWith('contents.twoColumnWatchNextResults.results'))?.token;
console.log('next continuation paths:', tokens.map(t => t.path).join('\n  '));
if (commentsTok) await save('next-comments.json', await call('next', { continuation: commentsTok }));
const relatedTok = tokens.find(t => t.path.includes('secondaryResults'))?.token;
if (relatedTok) await save('next-related-continuation.json', await call('next', { continuation: relatedTok }));

// A second popular video (music video; typically has heatmap, no chapters).
await save('next-music.json', await call('next', { videoId: 'dQw4w9WgXcQ' }));

// Channel "Videos" tab: rich grid of video items + continuation.
const channel = await call('browse', { browseId: 'UCG5_BraUMNcluZPZ__oOeKg', params: 'EgZ2aWRlb3PyBgQKAjoA' });
await save('channel-videos.json', channel);
const chanTok = findAll(channel, 'continuationCommand').map(x => x.value.token).filter(Boolean).pop();
if (chanTok) await save('channel-videos-continuation.json', await call('browse', { continuation: chanTok }));

// Player response (for playableInEmbed checks).
await save('player.json', await call('player', { videoId: 'VlcI2Vu5uV4' }));
console.log('done');
