const express = require('express');
const { execSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const app = express();

app.use(express.json({ limit: '10mb' }));

// ============ ACCESS CONTROL ============
// The server reads local files and runs SSH/samtools on behalf of the page, so
// it must only take orders from the viewer itself:
//  - it listens on loopback unless HOST says otherwise;
//  - the Host header must be localhost, an IP literal or a name listed in
//    ALLOWED_HOSTS (stops DNS-rebinding pages from reaching it by name);
//  - /api requests sent by another site's page are refused (CSRF), using
//    Sec-Fetch-Site and Origin; curl and the viewer's own page pass;
//  - the routes that read files or reach SSH servers, and the ones that add or
//    delete databases or run MAFFT/BLAST, answer only clients on this machine
//    unless ALLOW_REMOTE_FILE_ACCESS=1;
//  - those same routes, and the list of SSH servers, need the access key (below): another user of this
//    computer, or a program that only knows the port, cannot use them;
//  - only the files the viewer loads are served (STATIC_SERVE_ALL=1 serves the
//    whole folder, for development pages such as benchmark.html).
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const CORS_ORIGINS = new Set(['http://localhost:' + PORT, 'http://127.0.0.1:' + PORT]);
if (process.env.CORS_ORIGIN) CORS_ORIGINS.add(process.env.CORS_ORIGIN);
const ALLOWED_HOSTS = new Set(['localhost']);
for (const h of [process.env.TAILSCALE_IP, ...(process.env.ALLOWED_HOSTS || '').split(',')]) {
    if (h && h.trim()) ALLOWED_HOSTS.add(h.trim().toLowerCase());
}
const ALLOW_REMOTE_FILE_ACCESS = process.env.ALLOW_REMOTE_FILE_ACCESS === '1';

// ---- Access key (audit 2026-11-10, H10) ----
// 127.0.0.1 is shared by every user and program of the computer, so "the client is on this machine" did not
// mean "the client is the owner": another user could read the owner's files through /api/local-cat. The
// server keeps a random key in the owner's home folder (~/.viewalign/access-key, readable by the owner
// only) and prints a link that carries it. Opening that link once stores the key in a cookie of that
// browser (HttpOnly: page scripts cannot read it; SameSite=Strict: other sites cannot send it). The key
// stays the same across restarts, so the bookmark http://localhost:3000 keeps working afterwards.
const crypto = require('crypto');
const ACCESS_KEY_FILE = path.join(os.homedir(), '.viewalign', 'access-key');
const ACCESS_COOKIE = 'viewalign_key_' + PORT;   // cookies are shared between ports of one host
function loadAccessKey() {
    try {
        const k = fs.readFileSync(ACCESS_KEY_FILE, 'utf8').trim();
        if (/^[0-9a-f]{48}$/.test(k)) {
            try { fs.chmodSync(ACCESS_KEY_FILE, 0o600); } catch (_) {}
            return k;
        }
    } catch (_) {}
    const k = crypto.randomBytes(24).toString('hex');
    try {
        fs.mkdirSync(path.dirname(ACCESS_KEY_FILE), { recursive: true, mode: 0o700 });
        fs.writeFileSync(ACCESS_KEY_FILE, k + '\n', { mode: 0o600 });
        fs.chmodSync(ACCESS_KEY_FILE, 0o600);
    } catch (e) {
        console.warn('Could not save the access key (' + e.message + '): it is valid until the server stops.');
    }
    return k;
}
const ACCESS_KEY = loadAccessKey();
function sameKey(given) {
    const a = Buffer.from(String(given || '')), b = Buffer.from(ACCESS_KEY);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function hasAccessKey(req) {
    for (const part of String(req.headers.cookie || '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0 && part.slice(0, i).trim() === ACCESS_COOKIE && sameKey(part.slice(i + 1).trim())) return true;
    }
    return false;
}

function hostnameOf(hostHeader) {
    const h = String(hostHeader || '').toLowerCase();
    if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
    return h.replace(/:\d+$/, '');
}

function isAllowedHost(hostHeader) {
    const h = hostnameOf(hostHeader);
    if (!h) return false;
    if (ALLOWED_HOSTS.has(h)) return true;
    // IP literals cannot be re-pointed by DNS, so they are safe to accept
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || /^\[[0-9a-f:.]+\]$/.test(h);
}

function isLoopbackClient(req) {
    if (req.headers['x-forwarded-for'] || req.headers['x-real-ip']) return false;
    const a = req.socket.remoteAddress || '';
    return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

// The path the access checks compare. Express matches routes ignoring case and a trailing slash, so
// /API/local-cat and /api/local-cat/ reached the routes while the checks, which compared the exact
// path, let them through (no loopback or cross-site check).
function routePath(req) {
    return req.path.toLowerCase().replace(/\/+$/, '') || '/';
}

function isCrossSiteRequest(req) {
    const origin = req.get('origin');
    if (origin && !CORS_ORIGINS.has(origin)) {
        let originHost = '';
        try { originHost = new URL(origin).host.toLowerCase(); } catch (_) { return true; }
        if (originHost !== String(req.headers.host || '').toLowerCase()) return true;
    }
    const site = req.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none' && !(origin && CORS_ORIGINS.has(origin))) return true;
    return false;
}

app.use((req, res, next) => {
    if (!isAllowedHost(req.headers.host)) {
        return res.status(403).type('text/plain').send('Host not allowed. Add it to ALLOWED_HOSTS to use this name.');
    }
    const origin = req.get('origin') || '';
    if (CORS_ORIGINS.has(origin)) res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Headers', 'Content-Type');
    res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    if (routePath(req).startsWith('/api/') && isCrossSiteRequest(req)) {
        return res.status(403).json({ error: 'Cross-site request refused' });
    }
    next();
});

// Routes that read local files or reach configured SSH servers
const FILE_ACCESS_ROUTES = new Set(['/api/local-cat', '/api/bam2sam', '/api/ssh-cat', '/api/ssh-ls',
    '/api/ssh-poll-file', '/api/queue-file', '/api/poll-file']);
// Routes that write or delete files on this machine or run programs (MAFFT, BLAST). With HOST=0.0.0.0
// any machine on the network could delete or add databases and run MAFFT here.
function changesThisMachine(req) {
    const p = routePath(req);
    if (req.method === 'POST' && ['/api/blast-db', '/api/mafft', '/api/blast', '/api/blast-all'].includes(p)) return true;
    return req.method === 'DELETE' && p.startsWith('/api/blast-db/');
}
app.use((req, res, next) => {
    if (ALLOW_REMOTE_FILE_ACCESS || isLoopbackClient(req)) return next();
    if (FILE_ACCESS_ROUTES.has(routePath(req))) {
        return res.status(403).json({ error: 'File and SSH access is limited to this machine (set ALLOW_REMOTE_FILE_ACCESS=1 to change)' });
    }
    if (changesThisMachine(req)) {
        return res.status(403).json({ error: 'Adding or deleting databases and running MAFFT/BLAST is limited to this machine (set ALLOW_REMOTE_FILE_ACCESS=1 to change)' });
    }
    next();
});

// The link with the key: store it in a cookie and go on to the same address without the key, so the key
// stays out of the address bar, the history and bookmarks.
app.use((req, res, next) => {
    if (req.method !== 'GET' || req.query.key === undefined || routePath(req).startsWith('/api/')) return next();
    if (!sameKey(req.query.key)) {
        return res.status(403).type('text/plain').send('This access key is not the one of the running server. Use the link the server printed when it started.');
    }
    res.setHeader('Set-Cookie', `${ACCESS_COOKIE}=${ACCESS_KEY}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, req.path);
});
const NEEDS_KEY_MESSAGE = 'The local server does not know this browser yet. Open the link the server printed when it started '
    + '(it is also shown by start-server.bat); it has to be opened once per browser.';
app.use((req, res, next) => {
    const p = routePath(req);
    if (!(FILE_ACCESS_ROUTES.has(p) || p === '/api/ssh-servers' || changesThisMachine(req)) || hasAccessKey(req)) return next();
    res.status(401).json({ error: NEEDS_KEY_MESSAGE, needsKey: true });
});

// Never serve private configuration, logs or the server source
const PRIVATE_STATIC = /(^|\/)(ssh-servers\.json|blast_dbs\.json|server\.js|\.env[^/]*|[^/]*\.log|[^/]*\.out)$/i;
app.use((req, res, next) => {
    let p = req.path;
    try { p = decodeURIComponent(p); } catch (_) { return res.sendStatus(400); }
    if (PRIVATE_STATIC.test(p) || p.split('/').some(seg => seg.startsWith('.') && seg !== '.well-known')) {
        return res.sendStatus(404);
    }
    next();
});
// The static handler served the whole folder: tests, notes, package.json, anything put in it. Now it
// serves what the viewer loads: the public site's files (keep in step with APP_FILES and the folders in
// tools/build-site.sh; tests/server/hardening.test.js checks both), the user's snapshots and the
// BLAST databases added in the page (the search worker fetches their FASTA).
const PUBLIC_FILES = new Set([
    'index.html', 'manual.html', 'examples.html', 'styles.css', 'version.json',
    'script.js', 'genome-fasta.js', 'paf-parser.js', 'genome-window.js', 'genome-view.js', 'a11y.js', 'ab1-parser.js', 'bam-parser.js',
    'block-bicluster.js', 'block-mask.js', 'linked-columns.js', 'linked-columns-ui.js', 'specific-snps.js', 'chromatogram-viewer.js', 'cluster.js', 'kmer-tree.js', 'peel.js',
    'realign-region.js', 'sample-call.js', 'variant-effect.js', 'tree-draw.js', 'finder.js',
    'mafft-wasm.js', 'mafft-worker.js', 'disttbfast.js', 'disttbfast.wasm',
    'blast-worker.js', 'doter-worker.js', 'doter-word-worker.js', 'posgrad-worker.js',
    'codon-align-worker.js', 'codon-align.js',
    'macse-worker.js', 'macse-align.js', 'macse-dp-wasm.js',
    'example-colour-names.fa',
    'README.md', 'LICENSE', 'LICENSE-MACSE', 'LICENSE-MAFFT', 'THIRD_PARTY_NOTICES.md',
]);
const PUBLIC_DIRS = new Set(['img', 'examples', 'vendor', 'snapshots', 'blast_dbs']);
const STATIC_SERVE_ALL = process.env.STATIC_SERVE_ALL === '1';
function isPublicPath(urlPath) {
    let p;
    try { p = decodeURIComponent(urlPath); } catch (_) { return false; }
    if (p === '/') return true;   // index.html
    const segs = p.slice(1).split('/');
    if (segs.some(seg => seg === '' || seg === '.' || seg === '..' || seg.includes('\\'))) return false;
    if (segs.length === 1) return PUBLIC_FILES.has(segs[0]);
    return PUBLIC_DIRS.has(segs[0]);
}
app.use((req, res, next) => {
    if (STATIC_SERVE_ALL || routePath(req).startsWith('/api/') || isPublicPath(req.path)) return next();
    res.sendStatus(404);
});
app.use(express.static(__dirname, { dotfiles: 'deny' }));

app.get('/api/viewer-info', (req, res) => {
    let scriptVersion = '?';
    let buildTag = '?';
    try {
        const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
        const m = html.match(/script\.js\?v=(\d+)/);
        if (m) scriptVersion = m[1];
    } catch (_) {}
    try {
        const js = fs.readFileSync(path.join(__dirname, 'script.js'), 'utf8');
        const m = js.match(/const BUILD_TAG = '(v\d+)'/);
        if (m) buildTag = m[1];
    } catch (_) {}
    res.json({ root: __dirname, scriptVersion, buildTag, authorized: hasAccessKey(req) });
});


// ============ BLAST DATABASE REGISTRY ============
const DB_REGISTRY_FILE = path.join(__dirname, 'blast_dbs.json');

// Load persistent registry (survives server restarts)
function loadDbRegistry() {
    try {
        if (fs.existsSync(DB_REGISTRY_FILE)) {
            return JSON.parse(fs.readFileSync(DB_REGISTRY_FILE, 'utf8'));
        }
    } catch (e) {
        console.error('Failed to load DB registry:', e.message);
    }
    // No databases are bundled (RepBase may not be redistributed; add your own
    // FASTA files from the Search panel or in blast_dbs.json)
    return {};
}

function saveDbRegistry(registry, { throwOnError = false } = {}) {
    try {
        fs.writeFileSync(DB_REGISTRY_FILE, JSON.stringify(registry, null, 2), 'utf8');
    } catch (e) {
        console.error('Failed to save DB registry:', e.message);
        if (throwOnError) throw e;
    }
}

// Files the server may delete: those in blast_dbs/ (after resolving links), never a link itself. A
// database registered from elsewhere is the user's own file: deleting the database used to unlink it.
const BLAST_DB_DIR = path.join(__dirname, 'blast_dbs');
function isOwnedDbFile(f) {
    try {
        const st = fs.lstatSync(f);
        if (!st.isFile()) return false;
        const dirReal = fs.realpathSync(BLAST_DB_DIR);
        const real = fs.realpathSync(f);
        return real.startsWith(dirReal + path.sep);
    } catch (_) {
        return false;
    }
}

function dbPublicUrl(dbPath) {
    const rel = path.relative(__dirname, dbPath).split(path.sep).join('/');
    return '/' + rel.replace(/^\.?\//, '');
}

function blastDbStatus(name, info) {
    const exists = !!(info?.path && fs.existsSync(info.path));
    const dbDir = exists ? path.dirname(info.path) : '';
    const indexByName = exists && fs.existsSync(path.join(dbDir, name + '.nhr'));
    const stem = exists ? path.basename(info.path, path.extname(info.path)) : '';
    const indexByStem = exists && fs.existsSync(path.join(dbDir, stem + '.nhr'));
    const formatted = indexByName || indexByStem;
    const loaded = !!(DB_CACHE[name]?.length);
    return {
        description: info.desc || name,
        url: exists ? dbPublicUrl(info.path) : null,
        exists,
        formatted,
        loaded,
        // Browser worker only needs the FASTA file; blastn indices are optional
        available: exists,
    };
}

let DATABASES = loadDbRegistry();

// Reload registry (hot-reload)
function reloadDbRegistry() {
    DATABASES = loadDbRegistry();
}

function runMakeBlastDb(args) {
    const result = spawnSync('makeblastdb', args, { stdio: 'ignore', timeout: 120000 });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(`makeblastdb exited with code ${result.status}`);
    }
}

function runBlastn(args, options = {}) {
    const result = spawnSync('blastn', args, {
        encoding: 'utf8',
        timeout: options.timeout ?? 60000,
        stdio: options.stdio ?? 'pipe',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(result.stderr || `blastn exited with code ${result.status}`);
    }
    return result;
}

// Format a FASTA database for BLAST
function formatDatabase(dbPath, dbName) {
    if (!fs.existsSync(dbPath)) {
        console.warn(`Database file not found: ${dbPath}`);
        return false;
    }

    try {
        const dbDir = path.dirname(dbPath);
        const outBase = path.join(dbDir, dbName);
        // Check if already formatted (.nhr is the sequence header index)
        if (fs.existsSync(outBase + '.nhr')) {
            return true;
        }

        // Try makeblastdb
        console.log(`Formatting database: ${dbName}`);
        runMakeBlastDb(['-in', dbPath, '-dbtype', 'nucl', '-title', dbName, '-out', outBase]);
        return true;
    } catch (err) {
        console.error(`Failed to format database ${dbName}:`, err.message);
        return false;
    }
}

// Initialize and format databases on startup
function initializeDatabases() {
    console.log('Initializing BLAST databases...');
    const results = {};
    for (const [name, info] of Object.entries(DATABASES)) {
        results[name] = {
            description: info.desc || name,
            exists: fs.existsSync(info.path),
            formatted: formatDatabase(info.path, name)
        };
    }
    return results;
}

// ============ IN-MEMORY DATABASE CACHE ============
const DB_CACHE = {};
const DB_INDEX = {};

function parseFasta(content) {
    const seqs = [];
    const blocks = content.split('>');
    for (const block of blocks) {
        if (!block.trim()) continue;
        const lines = block.split('\n');
        const header = lines[0].trim();
        const seq = lines.slice(1).join('').replace(/\s/g, '').toUpperCase().replace(/[^ACGTUN]/g, 'N');
        if (!seq || seq.length < 20) continue;
        const spaceIdx = header.indexOf(' ');
        const id = spaceIdx > 0 ? header.substring(0, spaceIdx) : header;
        seqs.push({ id, def: header, seq, length: seq.length });
    }
    return seqs;
}

function loadDbCache() {
    for (const [name, dbInfo] of Object.entries(DATABASES)) {
        if (fs.existsSync(dbInfo.path)) {
            console.log(`Loading ${name} into memory...`);
            const t0 = Date.now();
            DB_CACHE[name] = parseFasta(fs.readFileSync(dbInfo.path, 'utf8'));
            // Pre-encode and build inverted kmer index
            for (const e of DB_CACHE[name]) e._enc = encodeSeq(e.seq, 600);
            DB_INDEX[name] = buildInvertedIndex(DB_CACHE[name]);
            console.log(`  ${DB_CACHE[name].length} sequences loaded + indexed in ${Date.now() - t0} ms`);
        } else {
            console.warn(`  Not found: ${dbInfo.path}`);
            DB_CACHE[name] = [];
        }
    }
}

// ============ SMITH-WATERMAN WITH TRACEBACK ============
function smithWaterman(query, subject) {
    // Cap sequences to keep it fast
    const q = query.substring(0, 600);
    const s = subject.substring(0, 600);
    const m = q.length, n = s.length;

    const MATCH = 2, MISMATCH = -3, GAP_EXT = -2;
    // Use flat typed arrays for speed
    const H  = new Int32Array((m + 1) * (n + 1));
    const TB = new Uint8Array((m + 1) * (n + 1)); // 1=diag 2=up 3=left

    let maxScore = 0, maxI = 0, maxJ = 0;

    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            const base = i * (n + 1) + j;
            const d = q[i - 1] === s[j - 1] ? MATCH : MISMATCH;
            const diag = H[(i - 1) * (n + 1) + (j - 1)] + d;
            const up   = H[(i - 1) * (n + 1) + j] + GAP_EXT;
            const left = H[i * (n + 1) + (j - 1)] + GAP_EXT;
            const best = Math.max(0, diag, up, left);
            H[base] = best;
            TB[base] = best === 0 ? 0 : best === diag ? 1 : best === up ? 2 : 3;
            if (best > maxScore) { maxScore = best; maxI = i; maxJ = j; }
        }
    }

    if (maxScore === 0) return null;

    // Traceback
    let alignQ = '', alignS = '';
    let i = maxI, j = maxJ;
    while (i > 0 && j > 0 && H[i * (n + 1) + j] > 0) {
        const dir = TB[i * (n + 1) + j];
        if (dir === 1) { alignQ = q[i - 1] + alignQ; alignS = s[j - 1] + alignS; i--; j--; }
        else if (dir === 2) { alignQ = q[i - 1] + alignQ; alignS = '-' + alignS; i--; }
        else { alignQ = '-' + alignQ; alignS = s[j - 1] + alignS; j--; }
    }
    const qStart = i + 1, sStart = j + 1;

    let identity = 0;
    let midline = '';
    for (let k = 0; k < alignQ.length; k++) {
        if (alignQ[k] !== '-' && alignQ[k] === alignS[k]) { identity++; midline += '|'; }
        else if (alignQ[k] === '-' || alignS[k] === '-') midline += ' ';
        else midline += '.';
    }

    const alignLen = alignQ.length;
    const percent  = alignLen > 0 ? ((identity / alignLen) * 100).toFixed(1) : '0.0';
    const bitScore = parseFloat(Math.max(0, (maxScore * 0.625 - Math.log(0.41)) / Math.log(2)).toFixed(1));

    return { score: maxScore, bitScore, identity, alignLen, percent,
             queryStart: qStart, queryEnd: maxI,
             hitStart: sStart,   hitEnd: maxJ,
             querySeq: alignQ, hitSeq: alignS, midline };
}

// ============ KMER ENCODING & INVERTED INDEX SEARCH ============
const BASE_MAP = new Uint8Array(128);
BASE_MAP['A'.charCodeAt(0)] = 0; BASE_MAP['C'.charCodeAt(0)] = 1;
BASE_MAP['G'.charCodeAt(0)] = 2; BASE_MAP['T'.charCodeAt(0)] = 3;
BASE_MAP['a'.charCodeAt(0)] = 0; BASE_MAP['c'.charCodeAt(0)] = 1;
BASE_MAP['g'.charCodeAt(0)] = 2; BASE_MAP['t'.charCodeAt(0)] = 3;

function encodeSeq(s, maxLen) {
    const len = Math.min(s.length, maxLen);
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = BASE_MAP[s.charCodeAt(i)] || 0;
    return arr;
}

const KMER     = 9;
const KMER_MASK = (1 << (KMER * 2)) - 1; // 0x3FFFF  (18 bits)
const BS_SIZE   = ((1 << (KMER * 2)) >>> 5); // 8192 uint32 words for dedup bitset

// Build inverted index: kmer_hash -> Int32Array of sequence indices
// Paid once at load time; each search then does O(query_kmers) lookups instead of O(N * db_seq_len)
function buildInvertedIndex(dbSeqs) {
    const SCAN_CAP = 600;
    // Accumulate posting lists as plain arrays first
    const posting = new Map();
    const seqBs = new Uint32Array(BS_SIZE); // reuse per seq for dedup

    for (let i = 0; i < dbSeqs.length; i++) {
        const enc = dbSeqs[i]._enc;
        if (!enc || enc.length < KMER) continue;
        // reset dedup bitset
        seqBs.fill(0);
        let h = 0;
        for (let j = 0; j < KMER - 1; j++) h = ((h << 2) | enc[j]) & KMER_MASK;
        for (let j = KMER - 1; j < enc.length; j++) {
            h = ((h << 2) | enc[j]) & KMER_MASK;
            // deduplicate: only add each kmer once per sequence
            if (seqBs[h >>> 5] & (1 << (h & 31))) continue;
            seqBs[h >>> 5] |= (1 << (h & 31));
            let list = posting.get(h);
            if (!list) { list = []; posting.set(h, list); }
            list.push(i);
        }
    }
    // Convert to typed arrays for cache-friendly iteration
    const index = new Map();
    for (const [k, v] of posting) index.set(k, new Int32Array(v));
    return index;
}

function searchDatabase(querySeq, dbSeqs, index, maxHits = 10) {
    const MIN_HITS = 3;   // require 3 shared unique 9-mers before running SW
    const MAX_SW   = 400; // cap SW candidates to keep latency bounded

    const qEnc = encodeSeq(querySeq, 600);
    if (qEnc.length < KMER) return [];

    // Tally kmer hits per DB sequence using the inverted index
    // O(unique_query_kmers * avg_posting_size) — far cheaper than scanning all seqs
    const counts = new Uint16Array(dbSeqs.length); // max 65535 hits/seq
    const qBs    = new Uint32Array(BS_SIZE);         // dedup query kmers
    let h = 0;
    for (let i = 0; i < KMER - 1; i++) h = ((h << 2) | qEnc[i]) & KMER_MASK;
    for (let i = KMER - 1; i < qEnc.length; i++) {
        h = ((h << 2) | qEnc[i]) & KMER_MASK;
        if (qBs[h >>> 5] & (1 << (h & 31))) continue; // skip duplicate query kmer
        qBs[h >>> 5] |= (1 << (h & 31));
        const list = index ? index.get(h) : null;
        if (list) for (let j = 0; j < list.length; j++) counts[list[j]]++;
    }

    // Collect candidates with enough shared kmers
    const candidates = [];
    for (let i = 0; i < dbSeqs.length; i++) {
        if (counts[i] >= MIN_HITS) candidates.push({ entry: dbSeqs[i], hits: counts[i] });
    }
    candidates.sort((a, b) => b.hits - a.hits);
    const top = candidates.slice(0, MAX_SW);

    // Smith-Waterman on top candidates only
    const scored = [];
    // E = m * n * 2^-bits (search space: query length x database length); it was always 0, so any
    // E-value threshold kept every hit, however weak
    const dbTotal = dbSeqs.reduce((a, e) => a + (e.length || 0), 0) || 1;
    for (const { entry } of top) {
        const sw = smithWaterman(querySeq, entry.seq);
        if (sw && sw.score > 0 && sw.identity > 0) {
            const evalue = querySeq.length * dbTotal * Math.pow(2, -sw.bitScore);
            scored.push({ id: entry.id, def: entry.def, length: entry.length,
                          hsps: [{ ...sw, evalue }] });
        }
    }
    scored.sort((a, b) => b.hsps[0].bitScore - a.hsps[0].bitScore);
    return scored.slice(0, maxHits);
}

// ============ BLAST XML PARSER (for when real BLAST is available) ============
function parseBlastResults(xmlOutput, maxHits = 10) {
    const results = [];
    
    // Simple XML parsing - extract Hit elements
    const hitMatches = xmlOutput.match(/<Hit>[\s\S]*?<\/Hit>/g) || [];
    
    let hitNum = 0;
    for (const hitXml of hitMatches) {
        hitNum++;
        
        // Extract Hit_id, Hit_def, Hit_len
        const idMatch = hitXml.match(/<Hit_id>([^<]+)<\/Hit_id>/);
        const defMatch = hitXml.match(/<Hit_def>([^<]+)<\/Hit_def>/);
        const lenMatch = hitXml.match(/<Hit_len>(\d+)<\/Hit_len>/);
        
        if (!idMatch) continue;

        const hit = {
            hitNum,
            id: idMatch[1],
            def: defMatch ? defMatch[1] : 'Unknown',
            length: lenMatch ? parseInt(lenMatch[1]) : 0,
            hsps: []
        };

        // Extract HSPs (High Scoring Pairs)
        const hspMatches = hitXml.match(/<Hsp>[\s\S]*?<\/Hsp>/g) || [];
        
        for (const hspXml of hspMatches) {
            // Extract HSP data
            const eMatch = hspXml.match(/<Hsp_evalue>([^<]+)<\/Hsp_evalue>/);
            const scoreMatch = hspXml.match(/<Hsp_bit_score>([^<]+)<\/Hsp_bit_score>/);
            const identityMatch = hspXml.match(/<Hsp_identity>(\d+)<\/Hsp_identity>/);
            const alignMatch = hspXml.match(/<Hsp_align_len>(\d+)<\/Hsp_align_len>/);
            const queryFromMatch = hspXml.match(/<Hsp_query_from>(\d+)<\/Hsp_query_from>/);
            const queryToMatch = hspXml.match(/<Hsp_query_to>(\d+)<\/Hsp_query_to>/);
            const hitFromMatch = hspXml.match(/<Hsp_hit_from>(\d+)<\/Hsp_hit_from>/);
            const hitToMatch = hspXml.match(/<Hsp_hit_to>(\d+)<\/Hsp_hit_to>/);
            const querySeqMatch = hspXml.match(/<Hsp_qseq>([^<]+)<\/Hsp_qseq>/);
            const hitSeqMatch = hspXml.match(/<Hsp_hseq>([^<]+)<\/Hsp_hseq>/);
            const midlineMatch = hspXml.match(/<Hsp_midline>([^<]+)<\/Hsp_midline>/);

            if (eMatch) {
                const identity = identityMatch ? parseInt(identityMatch[1]) : 0;
                const alignLen = alignMatch ? parseInt(alignMatch[1]) : 0;
                const percent = alignLen > 0 ? ((identity / alignLen) * 100).toFixed(2) : 0;

                hit.hsps.push({
                    score: scoreMatch ? parseFloat(scoreMatch[1]) : 0,
                    evalue: parseFloat(eMatch[1]),
                    identity: identity,
                    alignLen: alignLen,
                    percent: percent,
                    queryStart: queryFromMatch ? parseInt(queryFromMatch[1]) : 0,
                    queryEnd: queryToMatch ? parseInt(queryToMatch[1]) : 0,
                    hitStart: hitFromMatch ? parseInt(hitFromMatch[1]) : 0,
                    hitEnd: hitToMatch ? parseInt(hitToMatch[1]) : 0,
                    querySeq: querySeqMatch ? querySeqMatch[1] : '',
                    hitSeq: hitSeqMatch ? hitSeqMatch[1] : '',
                    midline: midlineMatch ? midlineMatch[1] : ''
                });
            }
        }

        if (hit.hsps.length > 0) {
            results.push(hit);
        }
    }
    
    return results.slice(0, maxHits);   // as many as the request asked for (blastn got -max_target_seqs maxHits)
}



// Run BLASTN
app.post('/api/blast', (req, res) => {
    const { query, dbName, evalue: rawEvalue = '1e-5', maxHits: rawMaxHits = 10 } = req.body;
    // Sanitize user-supplied numeric parameters
    const evalue = parseFloat(rawEvalue) || 1e-5;
    const maxHits = Math.max(1, Math.min(50, parseInt(rawMaxHits) || 10));

    if (!query || !dbName) {
        return res.status(400).json({ error: 'Query sequence and database name required' });
    }

    if (!DATABASES[dbName]) {
        return res.status(400).json({ error: `Unknown database: ${dbName}` });
    }

    const dbInfo = DATABASES[dbName];
    const dbPath = dbInfo.path;
    if (!fs.existsSync(dbPath)) {
        return res.status(400).json({ error: `Database file not found: ${dbPath}` });
    }

    // the search's temporary files: removed in the finally below, also when blastn or the parse fails
    // (each failed search used to leave both in the temp folder)
    const tmpDir = os.tmpdir();
    const uniq = Date.now() + '_' + Math.random().toString(36).slice(2, 8);   // two requests in one millisecond shared files
    const queryFile = path.join(tmpDir, `query_${uniq}.fasta`);
    const outputFile = path.join(tmpDir, `blast_${uniq}.xml`);
    try {

        // Write query to file
        fs.writeFileSync(queryFile, query);

        // Format database name for blastn
        const dbBaseName = path.join(path.dirname(dbPath), path.basename(dbPath, path.extname(dbPath)));

        // Check if running on ARM64 (no BLAST available) or if blastn not in PATH
        let blastAvailable = false;
        try { execSync('blastn -version', { stdio: 'ignore' }); blastAvailable = true; } catch (_) {}

        // without makeblastdb's indices blastn cannot search the database: use the built-in search
        // (a database added where makeblastdb was missing failed every search here)
        const hasIndex = ['.nhr', '.nal', '.00.nhr'].some(ext => fs.existsSync(dbBaseName + ext));

        if (process.arch === 'arm64' || !blastAvailable || !hasIndex) {
            console.log('Using local SW search for: ' + dbName);
            const querySeq = fs.readFileSync(queryFile, 'utf8').split(/\r?\n/).filter(l => !l.startsWith('>')).join('').replace(/\s+/g, '').toUpperCase();
            const cached = DB_CACHE[dbName];
            if (!cached || cached.length === 0) {
                return res.status(400).json({ error: `Database ${dbName} not loaded` });
            }
            const t0 = Date.now();
            const hits = searchDatabase(querySeq, cached, DB_INDEX[dbName], parseInt(maxHits) || 10);
            console.log(`  ${hits.length} hits in ${Date.now() - t0} ms`);
            return res.json({ success: true, database: dbName, numHits: hits.length, hits });
        }

        // Run BLAST with XML output (for x64 systems)
        runBlastn([
            '-query', queryFile,
            '-db', dbBaseName,
            '-evalue', String(evalue),
            '-outfmt', '5',
            '-max_target_seqs', String(maxHits),
            '-out', outputFile,
        ]);

        // Read and parse results
        const xmlOutput = fs.readFileSync(outputFile, 'utf8');
        const results = parseBlastResults(xmlOutput, maxHits);

        res.json({
            success: true,
            database: dbName,
            numHits: results.length,
            hits: results
        });

    } catch (err) {
        console.error('BLAST error:', err);
        res.status(500).json({ 
            error: 'BLAST search failed',
            details: err.message
        });
    } finally {
        for (const f of [queryFile, outputFile]) { try { fs.unlinkSync(f); } catch (_) {} }
    }
});

// Batch BLAST search against all databases
app.post('/api/blast-all', (req, res) => {
    const { query, evalue: rawEvalue = '1e-5' } = req.body;
    const evalue = parseFloat(rawEvalue) || 1e-5;

    if (!query) {
        return res.status(400).json({ error: 'Query sequence required' });
    }

    try {
        const allResults = {};
        
        for (const [dbName, dbInfo] of Object.entries(DATABASES)) {
            const dbPath = dbInfo.path;
            if (!fs.existsSync(dbPath)) {
                allResults[dbName] = { error: 'Database file not found' };
                continue;
            }

            try {
                // Create temporary files
                const tmpDir = os.tmpdir();
                const queryFile = path.join(tmpDir, `query_${Date.now()}_${dbName}.fasta`);
                const outputFile = path.join(tmpDir, `blast_${Date.now()}_${dbName}.xml`);

                fs.writeFileSync(queryFile, query);

                const dbBaseName = path.join(path.dirname(dbPath), path.basename(dbPath, path.extname(dbPath)));
                runBlastn([
                    '-query', queryFile,
                    '-db', dbBaseName,
                    '-evalue', String(evalue),
                    '-outfmt', '5',
                    '-max_target_seqs', '5',
                    '-out', outputFile,
                ], { stdio: 'ignore' });

                try {
                    const xmlOutput = fs.readFileSync(outputFile, 'utf8');
                    const results = parseBlastResults(xmlOutput, 5);
                    allResults[dbName] = {
                        success: true,
                        numHits: results.length,
                        hits: results
                    };
                } finally {
                    for (const f of [queryFile, outputFile]) { try { fs.unlinkSync(f); } catch (_) {} }   // also when blastn failed
                }

            } catch (err) {
                console.error(`BLAST error for ${dbName}:`, err.message);
                allResults[dbName] = { error: err.message };
            }
        }

        res.json({
            success: true,
            results: allResults
        });

    } catch (err) {
        console.error('Batch BLAST error:', err);
        res.status(500).json({ 
            error: 'Batch BLAST search failed',
            details: err.message
        });
    }
});

// ============ BLAST DATABASE MANAGEMENT ============

// GET /api/blast-db — list all databases
//
// IMPORTANT — `url` is REQUIRED and MUST stay in this response:
// The actual search UI (script.js runBlastSearch -> blast-worker.js) never calls
// blastn/makeblastdb — it's a client-side JS search engine that fetches each
// database's raw FASTA directly over HTTP (served by the `express.static` handler at the top of this file)
// and indexes/searches it in a Web Worker. `url` is the only thing that tells the
// worker where to fetch from. `formatted`/`.nhr` below relates ONLY to the separate,
// currently-unused server-side /api/blast REST route (real blastn) — it has nothing
// to do with whether a database is actually searchable from the UI.
// This exact field was silently dropped once already (see commit c38abf2, which
// replaced a hardcoded frontend db list — that had `url` on every entry — with this
// server-fetched one, and didn't carry `url` over). If you refactor this response
// shape again, keep `url`, or the search silently 404s with no indication why.
app.get('/api/blast-db', (req, res) => {
    reloadDbRegistry();
    const dbs = {};
    for (const [name, info] of Object.entries(DATABASES)) {
        dbs[name] = blastDbStatus(name, info);
    }
    res.json({ databases: dbs });
});

// POST /api/blast-db — add a new database from FASTA content
app.post('/api/blast-db', (req, res) => {
    const { name, description, fasta } = req.body;
    if (!name || !fasta) {
        return res.status(400).json({ error: 'Name and FASTA content required' });
    }
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!safeName || safeName.length > 100) {
        return res.status(400).json({ error: 'Invalid database name' });
    }
    reloadDbRegistry();
    if (DATABASES[safeName]) {
        return res.status(409).json({ error: 'Database "' + safeName + '" already exists. Delete it first.' });
    }
    // The search in the page (blast-worker.js) fetches the FASTA itself and needs no BLAST+, so a
    // database is added also where makeblastdb is missing or fails: the indices only serve the
    // server's own /api/blast route, which falls back to its built-in search without them. An add
    // that fails removes the FASTA it wrote (it used to stay in blast_dbs/, unregistered).
    const fastaPath = path.join(BLAST_DB_DIR, safeName + '.fa');
    let wrote = false;
    try {
        if (!fs.existsSync(BLAST_DB_DIR)) fs.mkdirSync(BLAST_DB_DIR, { recursive: true });
        wrote = true;
        fs.writeFileSync(fastaPath, fasta, 'utf8');
        console.log('Creating BLAST database: ' + safeName);
        const formatted = formatDatabase(fastaPath, safeName);
        DATABASES[safeName] = {
            path: fastaPath,
            desc: (description || '').substring(0, 200)
        };
        saveDbRegistry(DATABASES, { throwOnError: true });
        loadDbCache();
        console.log('Database "' + safeName + '" registered' + (formatted ? ' and formatted' : ' (no BLAST+ indices; the page search does not need them)'));
        res.json({ success: true, name: safeName, description: DATABASES[safeName].desc, formatted });
    } catch (err) {
        console.error('Failed to create database ' + safeName + ':', err.message);
        delete DATABASES[safeName];
        if (wrote) {
            for (const f of [fastaPath, ...['.nhr', '.nin', '.nsq', '.nog', '.nsd', '.nsi', '.ndb', '.not', '.ntf', '.nto', '.njs'].map(e => path.join(BLAST_DB_DIR, safeName + e))]) {
                if (isOwnedDbFile(f)) { try { fs.unlinkSync(f); } catch (_) {} }
            }
        }
        res.status(500).json({ error: 'Failed to create database: ' + err.message });
    }
});

// DELETE /api/blast-db/:name — remove a database and its index files
app.delete('/api/blast-db/:name', async (req, res) => {
    const dbName = req.params.name;
    reloadDbRegistry();
    if (!DATABASES[dbName]) {
        return res.status(404).json({ error: 'Database "' + dbName + '" not found' });
    }
    try {
        const dbInfo = DATABASES[dbName];
        const dbDir = path.dirname(dbInfo.path);
        const basePath = path.join(dbDir, dbName);
        const extensions = ['.nhr','.nin','.nsq','.nog','.nsd','.nsi','.ndb','.not','.ntf','.nto','.njs'];
        // only files inside blast_dbs/ are deleted: a database registered from elsewhere is unregistered
        // and its FASTA (and anything next to it) left where it is
        for (const ext of extensions) {
            const f = basePath + ext;
            if (isOwnedDbFile(f)) { try { fs.unlinkSync(f); } catch (_) {} }
        }
        const owned = isOwnedDbFile(dbInfo.path);
        if (owned) { try { fs.unlinkSync(dbInfo.path); } catch (_) {} }
        delete DATABASES[dbName];
        delete DB_CACHE[dbName];
        delete DB_INDEX[dbName];
        saveDbRegistry(DATABASES);
        console.log('Database "' + dbName + '" ' + (owned ? 'deleted' : 'unregistered (its file outside blast_dbs/ was kept: ' + dbInfo.path + ')'));
        res.json({ success: true, name: dbName, fileKept: !owned && fs.existsSync(dbInfo.path) });
    } catch (err) {
        console.error('Failed to delete database ' + dbName + ':', err);
        res.status(500).json({ error: 'Failed to delete database: ' + err.message });
    }
});

// ============ MAFFT ALIGNMENT ============
// Path to MAFFT binary - update this if mafft is in a non-standard location
const MAFFT_BIN = process.env.MAFFT_BIN || '/staging/conda/envs/bioinfo/bin/mafft';

// Whitelist of allowed MAFFT options to prevent command injection
const ALLOWED_MAFFT_OPTS = new Set([
    '--auto', '--add', '--addfragments', '--keeplength',
    '--maxiterate', '--localpair', '--globalpair', '--retree',
    '--quiet', '--thread', '--anysymbol', '--preservecase',
    '--reorder', '--treeout', '--inputorder', '--6merpair',
    '--genafpair', '--fastapair', '--parttree', '--dpparttree',
    '--amino', '--nuc', '--clustalout', '--phylipout'
]);

// The allowed options of a request, in order, with the number that follows an option taking one
// (--maxiterate 1000): checking token by token kept the flag and dropped its value, and MAFFT then took
// the input file name as the value.
const MAFFT_VALUE_OPTS = new Set(['--maxiterate', '--retree', '--thread']);
function allowedMafftArgs(opts) {
    const out = [];
    for (let i = 0; i < opts.length; i++) {
        const opt = opts[i];
        if (!ALLOWED_MAFFT_OPTS.has(opt)) continue;
        out.push(opt);
        if (MAFFT_VALUE_OPTS.has(opt) && /^-?\d+(\.\d+)?$/.test(String(opts[i + 1] ?? ''))) out.push(String(opts[++i]));
    }
    return out;
}

// Spawn MAFFT as child process to avoid shell injection
function runMafft(args, inputFiles, env, timeout) {
    return new Promise((resolve, reject) => {
        const child = spawn(MAFFT_BIN, args, { env, timeout, maxBuffer: 50 * 1024 * 1024 });
        let stdout = '', stderr = '';
        child.stdout.on('data', d => { stdout += d.toString(); });
        child.stderr.on('data', d => { stderr += d.toString(); });
        child.on('close', code => {
            if (code !== 0) reject(new Error(stderr || `MAFFT exited with code ${code}`));
            else resolve(stdout);
        });
        child.on('error', reject);
    });
}

// Realign all sequences or add new sequences to existing alignment
app.post('/api/mafft', async (req, res) => {
    const { mode = 'align', sequences, existingAlignment, newSequences, options = [] } = req.body;
    // each mode's input must be there (mode=add without newSequences fell through and crashed: 500)
    if (mode === 'add' ? !(existingAlignment && newSequences) : !sequences) {
        return res.status(400).json({ error: mode === 'add' ? 'mode "add" needs existingAlignment and newSequences' : 'sequences required' });
    }

    if (!sequences && !existingAlignment) {
        return res.status(400).json({ error: 'No sequences provided' });
    }

    const tmpDir = os.tmpdir();
    // unique per request: two requests in the same millisecond shared (and overwrote) each other's files
    const timestamp = Date.now() + '_' + process.pid + '_' + Math.random().toString(36).slice(2, 8);
    const inputFile = path.join(tmpDir, `mafft_input_${timestamp}.fasta`);
    const addFile = path.join(tmpDir, `mafft_add_${timestamp}.fasta`);
    const outputFile = path.join(tmpDir, `mafft_output_${timestamp}.fasta`);

    try {
        const mafftArgs = [];
        let inputPath;

        if (mode === 'add' && existingAlignment && newSequences) {
            fs.writeFileSync(inputFile, existingAlignment);
            fs.writeFileSync(addFile, newSequences);
            const addMode = options.includes('--addfragments') ? '--addfragments' : '--add';
            mafftArgs.push(addMode, addFile, '--keeplength', inputFile);
            const extraOpts = options.filter(o => o !== '--addfragments' && o !== '--add');
            mafftArgs.unshift(...allowedMafftArgs(extraOpts));
            inputPath = inputFile;
        } else if (mode === 'realign-block') {
            fs.writeFileSync(inputFile, sequences);
            mafftArgs.push('--auto', inputFile);
            inputPath = inputFile;
        } else {
            fs.writeFileSync(inputFile, sequences);
            const mafftOpts = options.length > 0 ? options : ['--auto'];
            mafftArgs.push(...allowedMafftArgs(mafftOpts));
            mafftArgs.push(inputFile);
            inputPath = inputFile;
        }

        console.log(`Running MAFFT: ${MAFFT_BIN} ${mafftArgs.join(' ')}`);
        const mafftEnv = { ...process.env, PATH: '/usr/local/bin:/usr/bin:/bin:/staging/conda/envs/bioinfo/bin:' + (process.env.PATH || '') };
        const result = await runMafft(mafftArgs, [inputPath], mafftEnv, 300000);

        // Clean up temp files
        try { fs.unlinkSync(inputFile); } catch (_) {}
        try { fs.unlinkSync(addFile); } catch (_) {}

        if (!result || result.trim().length === 0) {
            return res.status(500).json({ error: 'MAFFT produced no output' });
        }

        res.json({
            success: true,
            alignment: result,
            mode: mode
        });

    } catch (err) {
        console.error('MAFFT error:', err);
        // Clean up temp files on error
        try { fs.unlinkSync(inputFile); } catch (_) {}
        try { fs.unlinkSync(addFile); } catch (_) {}

        res.status(500).json({
            error: 'MAFFT alignment failed',
            details: err.stderr || err.message
        });
    }
});

// Check database status
app.get('/api/databases', (req, res) => {
    const status = {};
    for (const [name, info] of Object.entries(DATABASES)) {
        status[name] = blastDbStatus(name, info);
    }
    res.json(status);
});

// List local snapshot JSON files for Input menu snapshot picker
app.get('/api/snapshots', (req, res) => {
    const snapDir = path.join(__dirname, 'snapshots');
    if (!fs.existsSync(snapDir)) {
        return res.json({ files: [] });
    }
    try {
        const files = fs.readdirSync(snapDir)
            .filter(name => name.toLowerCase().endsWith('.json'))
            .map(name => {
                const fullPath = path.join(snapDir, name);
                const st = fs.statSync(fullPath);
                return {
                    name,
                    path: `snapshots/${name}`,
                    size: st.size,
                    mtime: st.mtime.toISOString()
                };
            })
            .sort((a, b) => new Date(b.mtime) - new Date(a.mtime));
        res.json({ files });
    } catch (err) {
        res.status(500).json({ error: err.message, files: [] });
    }
});

// ============ SSH MULTI-SERVER FILE FETCH ============
// Load server config from external file (not committed to git)
const PPK = process.env.SSH_KEY_PATH || path.join(os.homedir(), '.ssh', process.platform === 'win32' ? 'id_ed25519.ppk' : 'id_ed25519');
let SSH_SERVERS = {};
try {
    const srvPath = path.join(__dirname, 'ssh-servers.json');
    if (fs.existsSync(srvPath)) {
        // Keys starting with '_' (notes) and non-object values are not servers
        SSH_SERVERS = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(srvPath, 'utf8')))
            .filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object'));
        console.log(`Loaded ${Object.keys(SSH_SERVERS).length} SSH server(s) from ssh-servers.json`);
    } else {
        console.log('No ssh-servers.json found — SSH features disabled. Copy ssh-servers.example.json to ssh-servers.json to configure.');
    }
} catch (err) {
    console.error('Failed to load ssh-servers.json:', err.message);
}

// Keep backwards compat for old ssh-cat calls without ?server=
const SSH_CONFIG = SSH_SERVERS[Object.keys(SSH_SERVERS)[0]] || null;

// Queue for push-to-load from MC on remote servers
let _queuedFile = null; // { server, file, ts }

function getPlinkBaseArgs(server) {
    const args = ['-batch', '-i', PPK];
    if (server?.hostKey) args.push('-hostkey', server.hostKey);
    return args;
}

// Remote paths go through one shell (direct) or two (jump host), so they are
// limited to characters that are inert inside single quotes and that the
// jump host's double quotes pass through unchanged: letters (any script),
// digits, space and _ @ % + = : , . / ~ -. No quotes, $, `, \, newlines or
// redirections, no '..' segment, and no leading '-'.
const SAFE_REMOTE_PATH = /^[\p{L}\p{N}_@%+=:,./~ -]+$/u;
function remotePathError(p) {
    if (typeof p !== 'string' || !p) return 'Missing path';
    if (p.length > 4096) return 'Path too long';
    if (!SAFE_REMOTE_PATH.test(p)) return 'Invalid characters in path';
    if (p.split('/').includes('..')) return 'Path traversal not allowed';
    if (p.startsWith('-')) return 'Invalid path';
    return null;
}

// Quote a path checked by remotePathError for a POSIX shell, keeping a
// leading ~ outside the quotes so the remote shell still expands it.
function shellQuoteRemotePath(p) {
    if (p === '~') return '~';
    if (p.startsWith('~/')) return "~/'" + p.slice(2) + "'";
    return "'" + p + "'";
}

// Build the plink argument array that runs `command` (already quoted) on a
// configured server, routing through its 'via' jump server when needed.
function buildSshArgs(serverKey, command) {
    const srv = SSH_SERVERS[serverKey];
    if (!srv) return null;
    const port = srv.port || 22;
    if (!srv.via) {
        const args = getPlinkBaseArgs(srv);
        if (port !== 22) args.push('-P', port.toString());
        args.push(`${srv.user}@${srv.host}`, command);
        return args;
    }
    // Route through jump server: local → via → target. `command` holds no
    // double quotes, $, ` or \, so wrapping it in double quotes passes it to
    // the target unchanged.
    const via = SSH_SERVERS[srv.via];
    if (!via) return null;
    const innerPortArgs = port !== 22 ? ` -p ${port}` : '';
    const innerCmd = `ssh -T -o BatchMode=yes -o StrictHostKeyChecking=accept-new${innerPortArgs} ${srv.user}@${srv.host} "${command}"`;
    return [...getPlinkBaseArgs(via), `${via.user}@${via.host}`, innerCmd];
}

function buildSshCatArgs(serverKey, filePath) {
    return buildSshArgs(serverKey, `cat -- ${shellQuoteRemotePath(filePath)}`);
}

// Output of a child process read into memory for one JSON reply, with a size cap: without one a huge
// remote file or a whole BAM grew one string until V8's string limit threw inside the 'data' handler
// and took the server down. Bytes are kept as Buffers and decoded once, so a multi-byte character split
// across two chunks is not garbled. onDone(err, text): err.status 413 when the cap was hit.
const CHILD_OUTPUT_MAX_BYTES = Number(process.env.CHILD_OUTPUT_MAX_BYTES) || 200 * 1024 * 1024;
function collectChildOutput(child, onDone) {
    const out = [], err = [];
    let bytes = 0, over = false;
    child.stdout.on('data', (d) => {
        if (over) return;
        bytes += d.length;
        if (bytes > CHILD_OUTPUT_MAX_BYTES) { over = true; out.length = 0; try { child.kill(); } catch (e) {} return; }
        out.push(d);
    });
    child.stderr.on('data', (d) => { if (err.length < 1000) err.push(d); });
    child.on('close', (code) => {
        if (over) return onDone({ status: 413, message: `Output too large (over ${Math.round(CHILD_OUTPUT_MAX_BYTES / 1048576)} MB) to load this way` });
        onDone(null, Buffer.concat(out).toString('utf8'), code, Buffer.concat(err).toString('utf8'));
    });
}

function stripBanner(stdout) {
    const fastaStart = stdout.indexOf('>');
    const msfStart   = stdout.indexOf('!!');
    if (fastaStart > 0 && (msfStart < 0 || fastaStart < msfStart)) return stdout.substring(fastaStart);
    if (msfStart > 0) return stdout.substring(msfStart);
    return stdout;
}

// List available servers
app.get('/api/ssh-servers', (req, res) => {
    const result = {};
    for (const [key, srv] of Object.entries(SSH_SERVERS)) {
        result[key] = { label: srv.label, pollable: !srv.via };
    }
    res.json(result);
});

// Queue a file to auto-load (called from MC via curl)
app.get('/api/queue-file', (req, res) => {
    const serverKey = req.query.server;
    const filePath  = req.query.file;
    if (!filePath)  return res.status(400).json({ error: 'Missing file' });
    if (!serverKey || !SSH_SERVERS[serverKey]) return res.status(400).json({ error: 'Unknown server' });
    const pathErr = remotePathError(filePath);
    if (pathErr) return res.status(400).json({ error: pathErr });
    _queuedFile = { server: serverKey, file: filePath, ts: Date.now() };
    console.log(`Queued: [${serverKey}] ${filePath}`);
    res.json({ ok: true });
});

// Viewer polls this; returns queued file and clears it
app.get('/api/poll-file', (req, res) => {
    if (!_queuedFile) return res.json({ queued: false });
    const qf = _queuedFile;
    _queuedFile = null;
    res.json({ queued: true, server: qf.server, file: qf.file });
});

// The queue file is read and emptied only when it is a regular file owned by the logged-in user: its
// name is fixed in the remote host's shared /tmp, and a symlink another user put there was read as a
// queued path and the file it points at emptied (cp /dev/null writes through the link).
const REMOTE_QUEUE_CMD = 'Q=/tmp/.msa_viewer_queue; if [ -f "$Q" ] && [ ! -h "$Q" ] && [ -O "$Q" ] && [ -s "$Q" ]; then echo "=START_QUEUE="; cat "$Q"; echo "=END_QUEUE="; cp /dev/null "$Q" 2>/dev/null || true; fi';

// Poll queue file from remote server (MC writes to /tmp/.msa_viewer_queue)
app.get('/api/ssh-poll-file', (req, res) => {
    const serverKey = req.query.server || 'default';
    console.log(`[POLL] Checking queue for server: ${serverKey}`);
    if (!SSH_SERVERS[serverKey]) return res.status(400).json({ error: `Unknown server: ${serverKey}` });

    const srv = SSH_SERVERS[serverKey];
    const baseArgs = getPlinkBaseArgs(srv);
    let sshArgs;

    if (!srv.via) {
        // Direct: read queue and clear it. Use /tmp so any user can write.
        // Queue file has 2 lines: line 1 = directory, line 2 = filename (from MC %d and %f)
        // Or 1 line with full path (from MC %p)
        const cmd = REMOTE_QUEUE_CMD;
        const port = srv.port || 22;
        const args = [...baseArgs];
        if (port !== 22) args.push('-P', port.toString());
        args.push(`${srv.user}@${srv.host}`, cmd);
        sshArgs = args;
    } else {
        // Via jump host
        const via = SSH_SERVERS[srv.via];
        const port = srv.port || 22;
        const innerPortArgs = port !== 22 ? ` -p ${port}` : '';
        // Same queue command as the direct path: the reply below is parsed between the markers,
        // so without them a queued file was read, deleted and reported as "nothing queued".
        const queueCmd = REMOTE_QUEUE_CMD;
        const innerCmd = `ssh -T -o BatchMode=yes -o StrictHostKeyChecking=accept-new${innerPortArgs} ${srv.user}@${srv.host} '${queueCmd}'`;
        sshArgs = [...getPlinkBaseArgs(via), `${via.user}@${via.host}`, innerCmd];
    }

    const child = spawn('plink', sshArgs, { timeout: 10000 });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('close', (code) => {
        if (res.headersSent) return;
        if (code !== 0) {
            const message = stderr.trim() || `plink exited with code ${code}`;
            console.error(`[POLL] ${serverKey} failed: ${message}`);
            return res.status(500).json({ error: message });
        }
        // Extract content between markers to avoid MOTD pollution
        const startMarker = '=START_QUEUE=';
        const endMarker = '=END_QUEUE=';
        
        const startIdx = stdout.indexOf(startMarker);
        const endIdx = stdout.indexOf(endMarker);
        
        let filePath = '';
        if (startIdx >= 0 && endIdx > startIdx) {
            const raw = stdout.substring(startIdx + startMarker.length, endIdx).trim();
            // Queue may have 2 lines (dir + filename from MC %d/%f) or 1 line (full path from %p)
            const lines = raw.split('\n').map(l => l.trim()).filter(l => l);
            if (lines.length >= 2) {
                // dir + filename
                const dir = lines[0].replace(/\/+$/, '');
                filePath = dir + '/' + lines[1];
            } else if (lines.length === 1) {
                filePath = lines[0];
            }
        }
        
        console.log(`[POLL] Queue check result: filePath="${filePath}", stdout length=${stdout.length}`);
        if (!filePath) return res.json({ queued: false });
        console.log(`[POLL] Returning queued file: ${filePath}`);
        res.json({ queued: true, server: serverKey, file: filePath });
    });
    child.on('error', (err) => { if (!res.headersSent) res.status(500).json({ error: `SSH failed: ${err.message}` }); });
});

app.get('/api/ssh-cat', (req, res) => {
    const filePath  = req.query.file;
    const serverKey = req.query.server || 'default';
    console.log(`[SSH-CAT] Fetching file: ${filePath} from ${serverKey}`);
    if (!filePath)  return res.status(400).json({ error: 'Missing "file" query parameter' });
    if (!SSH_SERVERS[serverKey]) return res.status(400).json({ error: `Unknown server: ${serverKey}` });
    const pathErr = remotePathError(filePath);
    if (pathErr) return res.status(400).json({ error: pathErr });

    const sshArgs = buildSshCatArgs(serverKey, filePath);
    if (!sshArgs) return res.status(400).json({ error: 'Bad server config' });

    const child = spawn('plink', sshArgs, { timeout: 30000 });
    collectChildOutput(child, (over, stdout, code, stderr) => {
        if (res.headersSent) return;
        if (over) return res.status(over.status).json({ error: over.message });
        if (code !== 0) return res.status(500).json({ error: stderr.trim() || `SSH exited with code ${code}` });
        if (!stdout.trim()) return res.status(404).json({ error: 'File is empty or not found' });
        res.json({ content: stripBanner(stdout), file: filePath, server: serverKey });
    });
    child.on('error', (err) => { if (!res.headersSent) res.status(500).json({ error: `SSH failed: ${err.message}` }); });
});

// Read a file directly off the machine running this server (distinct from
// /api/ssh-cat above, which reads from a configured remote server). This
// server already reads/writes arbitrary local paths for BLAST database
// management with no additional auth, so a read-only local file fetch is
// the same trust boundary, not a new one - it exists so pasting a local
// path into the main input box can be resolved without a file-picker
// round-trip, mirroring how a URL paste is resolved via plain fetch().
// Local paths the server may read: under LOCAL_FILE_ROOTS (separated by the
// platform's path delimiter; default the server folder and the home folder),
// after resolving symlinks, and never inside a hidden folder or file such as
// ~/.ssh, ~/.aws or ~/.gnupg.
const LOCAL_FILE_ROOTS = (process.env.LOCAL_FILE_ROOTS
    ? process.env.LOCAL_FILE_ROOTS.split(path.delimiter)
    : [__dirname, os.homedir()]).filter(Boolean).map(r => {
        try { return fs.realpathSync(path.resolve(r)); } catch (_) { return path.resolve(r); }
    });

// Returns { path } for a readable local file inside the roots, or { status, error }
function resolveLocalFile(filePath) {
    if (typeof filePath !== 'string' || !filePath) return { status: 400, error: 'Missing file path' };
    if (filePath.startsWith('-')) return { status: 400, error: 'Invalid path' };
    let real;
    try {
        real = fs.realpathSync(path.resolve(filePath));
    } catch (err) {
        if (err.code === 'ENOENT') return { status: 404, error: 'File not found: ' + filePath };
        return { status: 500, error: 'Failed to read file: ' + err.message };
    }
    const root = LOCAL_FILE_ROOTS.find(r => real === r || real.startsWith(r.endsWith(path.sep) ? r : r + path.sep));
    if (!root) return { status: 403, error: 'Path is outside the folders this server may read (LOCAL_FILE_ROOTS)' };
    const rel = path.relative(root, real);
    if (rel.split(path.sep).some(seg => seg.startsWith('.'))) {
        return { status: 403, error: 'Hidden files and folders are not served' };
    }
    return { path: real };
}

app.get('/api/local-cat', (req, res) => {
    const resolved = resolveLocalFile(req.query.file);
    if (resolved.error) return res.status(resolved.status).json({ error: resolved.error });
    const filePath = resolved.path;
    console.log(`[LOCAL-CAT] Fetching file: ${filePath}`);
    try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) return res.status(400).json({ error: 'Path is not a regular file' });
        if (stat.size > 200 * 1024 * 1024) return res.status(413).json({ error: 'File too large (>200MB) to load this way' });
        const content = fs.readFileSync(filePath, 'utf8');
        res.json({ content, file: filePath });
    } catch (err) {
        if (err.code === 'ENOENT') return res.status(404).json({ error: 'File not found: ' + filePath });
        res.status(500).json({ error: 'Failed to read file: ' + err.message });
    }
});

// List remote directory
app.get('/api/ssh-ls', (req, res) => {
    const dirPath   = req.query.dir || '~';
    const serverKey = req.query.server || 'default';
    const pathErr = remotePathError(dirPath);
    if (pathErr) return res.status(400).json({ error: pathErr });
    if (!SSH_SERVERS[serverKey]) return res.status(400).json({ error: `Unknown server: ${serverKey}` });

    // a marker before the listing: a login banner printed by the server is not a directory entry
    const sshArgs = buildSshArgs(serverKey, `echo =LS= && ls -1p -- ${shellQuoteRemotePath(dirPath)}`);
    if (!sshArgs) return res.status(400).json({ error: 'Bad server config' });

    const child = spawn('plink', sshArgs, { timeout: 10000 });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('close', (code) => {
        if (res.headersSent) return;
        if (code !== 0) return res.status(500).json({ error: stderr.trim() || `ls failed` });
        const at = stdout.indexOf('=LS=');
        const listing = at >= 0 ? stdout.slice(at + 4) : stdout;
        const entries = listing.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        res.json({ dir: dirPath, entries });
    });
    child.on('error', (err) => { if (!res.headersSent) res.status(500).json({ error: `SSH failed: ${err.message}` }); });
});

// ============ BAM/CRAM → SAM CONVERSION ============
app.post('/api/bam2sam', (req, res) => {
    const { bamPath, region } = req.body;
    if (!bamPath) return res.status(400).json({ error: 'Missing bamPath' });
    const resolved = resolveLocalFile(bamPath);
    if (resolved.error) return res.status(resolved.status).json({ error: resolved.error });

    try {
        const args = ['view', '-h'];
        // chr1:1,000-5,000 as copied from IGV/UCSC; a region that still does not read as name:start-end
        // is refused (it used to be dropped, and the whole BAM was converted)
        if (region) {
            const reg = String(region).replace(/,/g, '').trim();
            if (!/^[\w.-]+:\d+-\d+$/.test(reg)) return res.status(400).json({ error: `Region not understood: ${region} (use name:start-end)` });
            args.push(reg);
        }
        args.push(resolved.path);

        const child = spawn('samtools', args, { timeout: 30000 });   // spawn has no maxBuffer: the cap is in collectChildOutput
        collectChildOutput(child, (over, stdout, code, stderr) => {
            if (res.headersSent) return;
            if (over) return res.status(over.status).json({ error: over.message + ' - give a region (chr:start-end)' });
            if (code !== 0) return res.status(500).json({ error: stderr || 'samtools failed' });
            res.json({ success: true, sam: stdout });
        });
        child.on('error', err => { if (!res.headersSent) res.status(500).json({ error: err.message }); });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Errors that reach Express (e.g. a request body that is not valid JSON) are answered with their message
// only: Express's own error page shows the stack trace, with the server's file paths, outside production.
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = Number(err.status || err.statusCode) || 500;
    console.error(`[${req.method} ${req.path}]`, err.message);
    res.status(status >= 400 && status < 600 ? status : 500)
        .json({ error: err.expose ? err.message : (status < 500 ? 'Bad request' : 'Internal server error') });
});

app.listen(PORT, HOST, () => {
    const tailscaleIp = process.env.TAILSCALE_IP || '';
    const tailscaleMsg = tailscaleIp && HOST !== '127.0.0.1' ? `  (also on Tailscale ${tailscaleIp}:${PORT})` : '';
    console.log(`ViewAlign server running on http://localhost:${PORT}${tailscaleMsg}`);
    if (HOST === '127.0.0.1') console.log('Listening on this machine only (set HOST=0.0.0.0 to accept other machines).');
    console.log(`Open this link once in each browser you use (it carries your access key):\n  http://localhost:${PORT}/?key=${ACCESS_KEY}`);
    console.log(`The key is kept in ${ACCESS_KEY_FILE}; delete that file and restart for a new one.`);
    initializeDatabases();
    loadDbCache();
});
