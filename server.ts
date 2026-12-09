#!/usr/bin/env node
'use strict';
// RoboFiesta: the whole website + backend in ONE file. No npm install needed.
//   Run:     node server.js           then open http://localhost:3000
//   Organizers: http://localhost:3000/#organizers
//   Env:     PORT, ADMIN_PASS (organizer password), DATA_DIR (where the database lives)
// Needs Node 18+. Uses SQLite when Node has it (22.13+), else a JSON-file database.

const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');

const PORT = +process.env.PORT || 3000;
const ADMIN_PASS = process.env.ADMIN_PASS || 'robofiesta123';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

// ===== EDIT YOUR FEST DETAILS HERE (anything in [brackets] shows as a highlighted placeholder) =====
const SITE = {
  FEST: {
    start: '2027-03-19T09:00:00',
    days: ['Fri 19 Mar', 'Sat 20 Mar', 'Sun 21 Mar'],
    datesText: '19–21 March 2027',
    venue: '[Venue name, campus / city – TBA]',
    fee: '[Fee TBA]'
  },
  EVENTS: [
    { id: 'line', name: 'Line Follower Sprint', cat: 'Autonomous', day: 0, time: '10:30', place: 'Hall A', team: [1, 3], prize: '[₹ prize pool TBA]', contact: '[Coordinator name · phone]',
      desc: 'Your robot follows a black line through curves and junctions. Fastest clean lap wins.',
      rules: ['Fully autonomous; no remote control.', 'Robot fits within 20 × 20 cm and runs on batteries only.', 'Three timed runs; best time counts.', 'Leaving the line for more than 3 s ends the run.'] },
    { id: 'maze', name: 'Maze Solver', cat: 'Autonomous', day: 0, time: '14:00', place: 'Hall A', team: [1, 3], prize: '[₹ prize pool TBA]', contact: '[Coordinator name · phone]',
      desc: 'Explore an unknown maze, then race the shortest path to the centre.',
      rules: ['Autonomous only; no pre-loaded maze map.', 'Two exploration runs, one speed run.', 'Total time of the speed run decides rank.', 'Robots may not damage the maze walls.'] },
    { id: 'sumo', name: 'Bot Sumo Showdown', cat: 'Arena', day: 1, time: '11:00', place: 'Main arena', team: [2, 4], prize: '[₹ prize pool TBA]', contact: '[Coordinator name · phone]',
      desc: 'Two robots, one ring. Push the opponent out to score.',
      rules: ['Weight limit 1 kg; footprint 15 × 15 cm at start.', 'No flames, liquids, projectiles or entanglement devices.', 'Best of three rounds, knockout format.', 'Referee decisions are final.'] },
    { id: 'soccer', name: 'Robo Soccer', cat: 'Arena', day: 1, time: '15:00', place: 'Main arena', team: [2, 4], prize: '[₹ prize pool TBA]', contact: '[Coordinator name · phone]',
      desc: 'Remote-controlled bots play a fast match to score on a mini pitch.',
      rules: ['Wired or wireless control allowed.', 'Two bots per team may be on the pitch.', 'Matches are 2 × 3 minutes.', 'No holding the ball for more than 5 s.'] },
    { id: 'drone', name: 'Drone Slalom', cat: 'Arena', day: 2, time: '10:00', place: 'Indoor cage', team: [1, 3], prize: '[₹ prize pool TBA]', contact: '[Coordinator name · phone]',
      desc: 'Fly through gates and around poles in the shortest time.',
      rules: ['Drones under 250 g with prop guards.', 'Pilots must wear safety glasses.', 'Two attempts; each missed gate adds 5 s.', 'A crash ends the attempt.'] },
    { id: 'pitch', name: 'Robo Pitch', cat: 'Ideas', day: 2, time: '14:00', place: 'Seminar room', team: [1, 4], prize: '[₹ prize pool TBA]', contact: '[Coordinator name · phone]',
      desc: 'Pitch a robotics idea in 5 minutes. A prototype is welcome but not required.',
      rules: ['5-minute pitch plus 3 minutes of questions.', 'Slides in PDF or PPT; submit before the day starts.', 'Judged on problem, feasibility and clarity.', 'Original work only.'] }
  ],
  EXTRA: [
    { day: 0, time: '09:00', title: 'Registration desk opens', place: 'Main gate' },
    { day: 0, time: '09:30', title: 'Inauguration', place: 'Main arena' },
    { day: 1, time: '09:00', title: 'Registration desk opens', place: 'Main gate' },
    { day: 1, time: '13:00', title: 'Lunch break', place: 'Food court' },
    { day: 2, time: '16:30', title: 'Prize ceremony', place: 'Main arena' }
  ]
};
const EVENTS = SITE.EVENTS;

// ===== Database =====
fs.mkdirSync(DATA_DIR, { recursive: true });
function openStore() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(DATA_DIR, 'robofiesta.db'));
    db.exec('CREATE TABLE IF NOT EXISTS registrations(id TEXT PRIMARY KEY, name TEXT, email TEXT UNIQUE, phone TEXT, college TEXT, events TEXT, team TEXT, size INTEGER, created TEXT)');
    const parse = r => ({ ...r, events: JSON.parse(r.events) });
    return {
      kind: 'SQLite',
      all: () => db.prepare('SELECT * FROM registrations ORDER BY created DESC').all().map(parse),
      byEmail: e => { const r = db.prepare('SELECT * FROM registrations WHERE email=?').get(e); return r && parse(r); },
      has: id => !!db.prepare('SELECT 1 FROM registrations WHERE id=?').get(id),
      add: r => db.prepare('INSERT INTO registrations VALUES(?,?,?,?,?,?,?,?,?)').run(r.id, r.name, r.email, r.phone, r.college, JSON.stringify(r.events), r.team, r.size, r.created),
      remove: id => db.prepare('DELETE FROM registrations WHERE id=?').run(id).changes > 0
    };
  } catch (e) {
    const file = path.join(DATA_DIR, 'registrations.json');
    let rows = [];
    try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) {}
    const save = () => { const t = file + '.tmp'; fs.writeFileSync(t, JSON.stringify(rows, null, 1)); fs.renameSync(t, file); };
    return {
      kind: 'JSON file',
      all: () => [...rows].sort((a, b) => b.created.localeCompare(a.created)),
      byEmail: em => rows.find(r => r.email === em),
      has: id => rows.some(r => r.id === id),
      add: r => { rows.push(r); save(); },
      remove: id => { const n = rows.length; rows = rows.filter(r => r.id !== id); if (rows.length !== n) { save(); return true; } return false; }
    };
  }
}
const db = openStore();

// ===== Helpers =====
const hits = new Map();
function limited(ip, key, max, ms) {
  const k = key + ip, now = Date.now();
  let h = hits.get(k);
  if (!h || now > h.t) { h = { n: 0, t: now + ms }; hits.set(k, h); }
  return ++h.n > max;
}
setInterval(() => { const n = Date.now(); for (const [k, h] of hits) if (n > h.t) hits.delete(k); }, 60000).unref();

const tokens = new Map();
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
function authed(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer /, '');
  const exp = tokens.get(t);
  if (exp && exp > Date.now()) return true;
  tokens.delete(t);
  return false;
}

function readBody(req) {
  return new Promise((ok, no) => {
    let n = 0, over = false; const b = [];
    req.on('data', c => { n += c.length; if (n > 20000) over = true; else b.push(c); });
    req.on('end', () => {
      if (over) return no(Object.assign(new Error('Request too large.'), { code: 413 }));
      try { ok(JSON.parse(Buffer.concat(b).toString() || '{}')); } catch (e) { no(Object.assign(new Error('Invalid request.'), { code: 400 })); }
    });
    req.on('error', no);
  });
}

function validate(b) {
  const s = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
  const r = { name: s(b.name, 80), email: s(b.email, 120).toLowerCase(), phone: s(b.phone, 20), college: s(b.college, 120), team: s(b.team, 80), size: Number(b.size) };
  const ids = Array.isArray(b.events) ? [...new Set(b.events.map(String))] : [];
  const picked = EVENTS.filter(e => ids.includes(e.id));
  const maxTeam = picked.length ? Math.min(...picked.map(e => e.team[1])) : 4;
  const digits = r.phone.replace(/\D/g, '');
  const errors = {};
  if (r.name.length < 2) errors.name = 'Enter your full name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(r.email)) errors.email = 'Enter a valid email, like name@example.com.';
  if (!/^[0-9+\-\s()]+$/.test(r.phone) || digits.length < 10 || digits.length > 13) errors.phone = 'Enter a phone number with 10 digits.';
  if (r.college.length < 2) errors.college = 'Enter your college or school.';
  if (!picked.length) errors.events = 'Pick at least one event.';
  if (!Number.isInteger(r.size) || r.size < 1 || r.size > maxTeam) errors.size = 'Team size must be 1 to ' + maxTeam + ' for the events you picked.';
  if (b.agree !== true) errors.agree = 'Tick the box to continue.';
  r.events = picked.map(e => e.name);
  return { r, errors };
}

const cell = v => { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };

// ===== Page (read from the bottom of this same file) =====
const src = fs.readFileSync(__filename, 'utf8');
const A = '/*@@' + 'HTML\n', B = '\nHTML@@' + '*/';
const page = src.slice(src.indexOf(A) + A.length, src.lastIndexOf(B))
  .replace('__CONFIG__', () => JSON.stringify(SITE).replace(/</g, '\\u003c'));
const pageBuf = Buffer.from(page), pageGz = zlib.gzipSync(pageBuf);
const etag = '"' + crypto.createHash('sha1').update(pageBuf).digest('hex').slice(0, 16) + '"';

const SEC = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"
};
function send(res, code, body, type, extra) {
  res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', ...SEC, ...(extra || {}) });
  res.end(body);
}
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), null, { 'Cache-Control': 'no-store' });

// ===== Server =====
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      if (req.headers['if-none-match'] === etag) return send(res, 304, '', 'text/html', { ETag: etag });
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      return send(res, 200, gz ? pageGz : pageBuf, 'text/html; charset=utf-8', { ETag: etag, 'Cache-Control': 'no-cache', ...(gz ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}) });
    }
    if (p === '/api/health') return json(res, 200, { ok: true, db: db.kind });
    if (p === '/robots.txt') return send(res, 200, 'User-agent: *\nAllow: /\n', 'text/plain');

    if (req.method === 'POST' && p === '/api/register') {
      if (limited(ip, 'reg', 10, 600000)) return json(res, 429, { error: 'Too many attempts. Please wait a few minutes.' });
      const { r, errors } = validate(await readBody(req));
      if (Object.keys(errors).length) return json(res, 400, { error: 'Please fix the highlighted fields.', errors });
      const dup = db.byEmail(r.email);
      if (dup) return json(res, 409, { error: 'This email is already registered (ID ' + dup.id + ').' });
      let id; do { id = 'RF-' + crypto.randomBytes(3).toString('hex').toUpperCase(); } while (db.has(id));
      const rec = { id, ...r, created: new Date().toISOString() };
      db.add(rec);
      return json(res, 201, { registration: { id: rec.id, name: rec.name, events: rec.events } });
    }

    if (req.method === 'POST' && p === '/api/admin/login') {
      if (limited(ip, 'login', 10, 600000)) return json(res, 429, { error: 'Too many attempts. Please wait a few minutes.' });
      const b = await readBody(req);
      if (!crypto.timingSafeEqual(sha(b.password), sha(ADMIN_PASS))) return json(res, 401, { error: 'Wrong passcode.' });
      const t = crypto.randomBytes(24).toString('hex');
      tokens.set(t, Date.now() + 8 * 3600 * 1000);
      return json(res, 200, { token: t });
    }

    if (p.startsWith('/api/admin/')) {
      if (!authed(req)) return json(res, 401, { error: 'Not logged in.' });
      if (req.method === 'GET' && p === '/api/admin/registrations') return json(res, 200, { registrations: db.all() });
      if (req.method === 'GET' && p === '/api/admin/export.csv') {
        const head = 'id,name,email,phone,college,events,team,size,registered_at';
        const body = db.all().map(r => [r.id, r.name, r.email, r.phone, r.college, r.events.join('; '), r.team, r.size, r.created].map(cell).join(','));
        return send(res, 200, [head, ...body].join('\n'), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="robofiesta-registrations.csv"' });
      }
      const m = p.match(/^\/api\/admin\/registrations\/(RF-[0-9A-F]{6})$/);
      if (req.method === 'DELETE' && m) return db.remove(m[1]) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'Not found.' });
    }
    json(res, 404, { error: 'Not found.' });
  } catch (e) {
    json(res, e.code === 413 || e.code === 400 ? e.code : 500, { error: e.code ? e.message : 'Server error. Please try again.' });
    if (!e.code) console.error(e);
  }
});
server.listen(PORT, () => {
  console.log('RoboFiesta running at http://localhost:' + PORT + '   (database: ' + db.kind + ' in ' + DATA_DIR + ')');
  console.log('Organizer view: http://localhost:' + PORT + '/#organizers');
  if (!process.env.ADMIN_PASS) console.warn('WARNING: using the default organizer password. Set ADMIN_PASS before going live.');
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));

/*@@HTML
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RoboFiesta – Build it. Race it. Win it.</title>
<meta name="description" content="RoboFiesta: a three-day robotics fest of races, arena battles and build challenges. See events, the schedule and register in under a minute.">
<meta name="theme-color" content="#0E1A3A">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%230E1A3A'/%3E%3Crect x='7' y='10' width='18' height='14' rx='3' fill='none' stroke='white' stroke-width='2.4'/%3E%3Ccircle cx='13' cy='17' r='2' fill='%23FF6A1F'/%3E%3Ccircle cx='19' cy='17' r='2' fill='%23FF6A1F'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<style>
:root{
  --bg:#EEF3FB;--surface:#FFFFFF;--ink:#0E1A3A;--muted:#46557A;--line:#B9C8E6;
  --blue:#1B3FA0;--accent:#FF6A1F;--accent-text:#B83F00;--on-accent:#0E1A3A;
  --grid:rgba(27,63,160,.07);--ph-bg:#FFF1C2;--ph-ink:#5A3E00;--danger:#B3001B;
  --display:"Chakra Petch","Trebuchet MS",system-ui,sans-serif;
  --body:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  color-scheme:light;
}
:root[data-theme="dark"]{
  --bg:#0A1430;--surface:#111E42;--ink:#E8EFFF;--muted:#A9B8DC;--line:#2B3F73;
  --blue:#8FB0FF;--accent-text:#FF9A66;--grid:rgba(143,176,255,.07);
  --ph-bg:#3A3000;--ph-ink:#FFE08A;--danger:#FF9AA8;color-scheme:dark;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--ink);font:400 1rem/1.6 var(--body);
  background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);
  background-size:24px 24px}
h1,h2,h3{font-family:var(--display);line-height:1.1;margin:0 0 .5em;letter-spacing:.01em}
h2{font-size:clamp(1.75rem,6vw,2.5rem)}
h3{font-size:1.2rem}
p{margin:0 0 1em;max-width:62ch}
a{color:var(--blue)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:4px}
.skip{position:absolute;left:8px;top:-60px;background:var(--accent);color:var(--on-accent);padding:.6em 1em;z-index:100;font-weight:600}
.skip:focus{top:8px}
.wrap{max-width:1080px;margin:0 auto;padding:0 18px}
section{padding:56px 0}
.sec-head{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;border-bottom:2px solid var(--ink);margin-bottom:24px;padding-bottom:8px}
.sec-head h2{margin:0}
.sec-head p{margin:0;color:var(--muted);font-size:.95rem}
header.top{position:sticky;top:0;z-index:50;background:var(--bg);border-bottom:2px solid var(--ink)}
.bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 18px;max-width:1080px;margin:0 auto}
.brand{display:flex;align-items:center;gap:8px;font:700 1.25rem var(--display);color:var(--ink);text-decoration:none}
nav{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none}
nav a{padding:.5em .7em;color:var(--ink);text-decoration:none;font-weight:500;white-space:nowrap;border-radius:6px}
nav a:hover{background:var(--surface)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.4em;min-height:48px;padding:.6em 1.3em;border:2px solid var(--ink);border-radius:6px;background:var(--surface);color:var(--ink);font:600 1rem var(--body);cursor:pointer;text-decoration:none}
.btn:hover{transform:translate(-2px,-2px);box-shadow:3px 3px 0 var(--ink)}
.btn:disabled{opacity:.6;cursor:wait;transform:none;box-shadow:none}
.btn.primary{background:var(--accent);color:var(--on-accent)}
.btn.small{min-height:40px;padding:.3em .9em}
#theme{min-height:40px;min-width:40px;padding:0 .7em}
@media (max-width:760px){.bar{flex-wrap:wrap}nav{order:3;width:100%}}
.hero{padding:36px 0 48px}
.hero-grid{display:grid;gap:28px;align-items:center}
@media (min-width:820px){.hero-grid{grid-template-columns:1.2fr .8fr}}
h1{font-size:clamp(3rem,15vw,6.2rem);margin:0 0 .15em;color:var(--ink)}
h1 span{color:var(--blue)}
.tag{font:500 1.25rem var(--display);margin-bottom:20px}
.spec{display:grid;border:2px solid var(--ink);background:var(--surface);margin:0 0 22px;max-width:520px}
.spec div{display:flex;gap:12px;padding:10px 14px;border-bottom:1px dashed var(--line)}
.spec div:last-child{border:0}
.spec dt{width:5.5em;color:var(--muted);font-weight:600;flex:none}
.spec dd{margin:0;font-weight:500}
.cta{display:flex;flex-wrap:wrap;gap:12px}
.count{display:flex;gap:8px;margin:22px 0 0;font-family:var(--display)}
.count div{border:2px solid var(--ink);background:var(--surface);padding:6px 10px;min-width:68px;text-align:center}
.count b{display:block;font-size:1.7rem;line-height:1.1}
.count small{font:500 .8rem var(--body);color:var(--muted)}
.art{width:100%;height:auto;color:var(--ink)}
.art .ln{stroke:currentColor;stroke-width:2;fill:none}
.art .dim{stroke:var(--accent-text);stroke-width:1.2;fill:none}
.art text{font:500 11px var(--display);fill:var(--accent-text)}
.art .part{fill:var(--surface);stroke:currentColor;stroke-width:2.5}
.swing{transform-origin:110px 205px;animation:swing 6s ease-in-out infinite alternate}
@keyframes swing{from{transform:rotate(-7deg)}to{transform:rotate(7deg)}}
@media (prefers-reduced-motion:reduce){.swing{animation:none}html{scroll-behavior:auto}.btn:hover{transform:none;box-shadow:none}}
mark.ph{background:var(--ph-bg);color:var(--ph-ink);padding:0 .25em;border-bottom:2px dashed var(--accent);border-radius:2px}
.note{background:var(--ph-bg);color:var(--ph-ink);padding:8px 12px;border-left:4px solid var(--accent);font-size:.9rem;margin:0 0 20px}
.tools{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px}
.tools input{flex:1 1 220px;min-height:48px}
input,select,textarea{font:inherit;color:var(--ink);background:var(--surface);border:2px solid var(--ink);border-radius:6px;padding:.6em .8em;width:100%}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{min-height:48px;padding:0 1em;border:2px solid var(--ink);border-radius:99px;background:var(--surface);color:var(--ink);font:500 .95rem var(--body);cursor:pointer}
.chip[aria-pressed="true"]{background:var(--ink);color:var(--bg)}
.cards{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));margin-top:16px}
.card{background:var(--surface);border:2px solid var(--ink);padding:16px;display:flex;flex-direction:column;gap:6px}
.card .meta{color:var(--muted);font-size:.9rem;margin:0}
.card p{flex:1}
.badge{display:inline-block;align-self:flex-start;font:600 .8rem var(--body);border:1.5px solid var(--blue);color:var(--blue);padding:1px 8px;border-radius:99px}
dialog{border:2px solid var(--ink);background:var(--surface);color:var(--ink);padding:0;width:min(560px,calc(100% - 24px));max-height:90vh;overflow:auto}
dialog::backdrop{background:rgba(5,10,30,.65)}
.dlg{padding:20px}
.dlg dl{display:grid;grid-template-columns:6.5em 1fr;gap:6px 10px;margin:14px 0}
.dlg dt{font-weight:600;color:var(--muted)}.dlg dd{margin:0}
.dlg ul{padding-left:1.2em}
[role=tablist]{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
[role=tab]{min-height:48px;padding:0 1.1em;border:2px solid var(--ink);background:var(--surface);color:var(--ink);font:600 1rem var(--display);cursor:pointer}
[role=tab][aria-selected="true"]{background:var(--ink);color:var(--bg)}
.tl{list-style:none;margin:0;padding:0 0 0 18px;border-left:3px solid var(--blue)}
.tl li{position:relative;padding:8px 0 14px 14px}
.tl li::before{content:"";position:absolute;left:-26px;top:16px;width:11px;height:11px;background:var(--accent);border:2px solid var(--ink);border-radius:50%}
.tl time{font:700 1rem var(--display);color:var(--blue);display:block}
.tl .where{color:var(--muted);font-size:.9rem;display:block}
form{background:var(--surface);border:2px solid var(--ink);padding:20px;display:grid;gap:16px;max-width:680px}
label,legend{font-weight:600}
.hint{font-weight:400;color:var(--muted);font-size:.9rem}
.err{color:var(--danger);font-size:.9rem;font-weight:500;margin:4px 0 0}
.err:empty{display:none}
[aria-invalid="true"]{border-color:var(--danger)}
fieldset{border:2px solid var(--line);padding:10px 14px;margin:0}
.opt{display:flex;gap:10px;align-items:center;min-height:44px;font-weight:400}
.opt input{width:22px;height:22px;flex:none;accent-color:var(--blue)}
.two{display:grid;gap:16px}
@media (min-width:600px){.two{grid-template-columns:1fr 1fr}}
.ok{border:2px solid var(--ink);background:var(--surface);padding:20px;max-width:680px;border-left:10px solid var(--accent)}
.ok code{font:700 1.4rem var(--display);color:var(--blue)}
.sp{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.sp div{border:2px dashed var(--muted);min-height:84px;display:flex;align-items:center;justify-content:center;text-align:center;padding:8px;background:var(--surface)}
details{background:var(--surface);border:2px solid var(--ink);margin-bottom:10px}
summary{padding:14px 16px;font-weight:600;cursor:pointer;min-height:48px}
details p{padding:0 16px;margin:0 0 14px}
.contact{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.contact div{background:var(--surface);border:2px solid var(--ink);padding:14px}
.contact h3{margin-bottom:.2em}
footer{border-top:2px solid var(--ink);padding:24px 0 40px;color:var(--muted);font-size:.9rem}
table{border-collapse:collapse;width:100%;font-size:.9rem}
th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
.scroll{overflow-x:auto;background:var(--surface)}
#admin{display:none}
#admin.show{display:block}
.stats{margin:0 0 12px;font-weight:500}
</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <div class="bar">
    <a class="brand" href="#top" aria-label="RoboFiesta home">
      <svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true"><rect x="5" y="10" width="22" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M16 10V5M13 5h6" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/><circle cx="12" cy="17" r="2.5" fill="#FF6A1F"/><circle cx="20" cy="17" r="2.5" fill="#FF6A1F"/><path d="M12 22.2h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      RoboFiesta
    </a>
    <nav aria-label="Main">
      <a href="#events">Events</a><a href="#schedule">Schedule</a><a href="#register">Register</a><a href="#sponsors">Sponsors</a><a href="#faq">FAQ</a><a href="#contact">Contact</a>
    </nav>
    <button class="btn small" id="theme" type="button" aria-pressed="false">◐ <span id="themeLbl">Dark</span></button>
  </div>
</header>

<main id="main">
<section class="hero" id="top">
  <div class="wrap hero-grid">
    <div>
      <h1>Robo<span>Fiesta</span></h1>
      <p class="tag">Build it. Race it. Win it.</p>
      <dl class="spec">
        <div><dt>Dates</dt><dd id="dates"></dd></div>
        <div><dt>Venue</dt><dd id="venue"></dd></div>
        <div><dt>Entry</dt><dd id="entry"></dd></div>
      </dl>
      <div class="cta">
        <a class="btn primary" href="#register">Register now</a>
        <a class="btn" href="#events">Browse events</a>
      </div>
      <div class="count" id="count" role="timer" aria-label="Time until RoboFiesta opens"></div>
    </div>
    <svg class="art" viewBox="0 0 320 260" role="img" aria-label="Technical drawing of a robot arm with dimension lines">
      <path class="ln" d="M20 231H300"/>
      <rect class="part" x="60" y="215" width="100" height="16"/>
      <g class="swing">
        <rect class="part" x="103" y="120" width="14" height="85" rx="3"/>
        <circle class="part" cx="110" cy="120" r="12"/>
        <rect class="part" x="110" y="113" width="95" height="14" rx="3"/>
        <path class="ln" d="M205 106v28M205 106h24M205 134h24"/>
        <circle cx="110" cy="120" r="4" fill="#FF6A1F"/>
      </g>
      <circle class="part" cx="110" cy="205" r="12"/><circle cx="110" cy="205" r="4" fill="#FF6A1F"/>
      <path class="dim" d="M70 120v85M64 120h12M64 205h12"/><text x="14" y="168">L1 85</text>
      <path class="dim" d="M110 160h95M110 154v12M205 154v12" transform="translate(0,12)"/><text x="138" y="188">L2 95</text>
      <path class="dim" d="M230 60a60 60 0 0 1 20 40" stroke-dasharray="4 3"/><text x="236" y="52">θ 48°</text>
    </svg>
  </div>
</section>

<section id="events"><div class="wrap">
  <div class="sec-head"><h2>Events</h2><p id="evCount" aria-live="polite"></p></div>
  <p class="note">Draft content: details in <mark class="ph">[brackets]</mark> are placeholders for organizers to replace. Rules shown are defaults to confirm before launch.</p>
  <div class="tools">
    <label class="hint" for="q" style="flex:1 1 100%">Search events</label>
    <input id="q" type="search" placeholder="Try “sumo” or “drone”" autocomplete="off">
  </div>
  <div class="chips" id="chips" role="group" aria-label="Filter by category"></div>
  <div class="cards" id="cards"></div>
</div></section>

<section id="schedule"><div class="wrap">
  <div class="sec-head"><h2>Schedule</h2><p>Times may shift; check back on the day.</p></div>
  <div role="tablist" aria-label="Festival days" id="days"></div>
  <ol class="tl" id="tl" role="tabpanel" tabindex="0"></ol>
</div></section>

<section id="register"><div class="wrap">
  <div class="sec-head"><h2>Register</h2><p>Takes about a minute.</p></div>
  <form id="form" novalidate>
    <div class="two">
      <div><label for="name">Your name</label><input id="name" autocomplete="name" maxlength="80" aria-describedby="e-name"><p class="err" id="e-name"></p></div>
      <div><label for="email">Email</label><input id="email" type="email" autocomplete="email" inputmode="email" maxlength="120" aria-describedby="e-email"><p class="err" id="e-email"></p></div>
    </div>
    <div class="two">
      <div><label for="phone">Phone <span class="hint">(10 digits)</span></label><input id="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="20" aria-describedby="e-phone"><p class="err" id="e-phone"></p></div>
      <div><label for="college">College or school</label><input id="college" autocomplete="organization" maxlength="120" aria-describedby="e-college"><p class="err" id="e-college"></p></div>
    </div>
    <fieldset aria-describedby="e-events"><legend>Events <span class="hint">(pick at least one)</span></legend><div id="evOpts"></div><p class="err" id="e-events"></p></fieldset>
    <div class="two">
      <div><label for="team">Team name <span class="hint">(optional)</span></label><input id="team" maxlength="80"></div>
      <div><label for="size">Team size</label><input id="size" type="number" min="1" max="4" value="1" inputmode="numeric" aria-describedby="e-size"><p class="err" id="e-size"></p></div>
    </div>
    <div><label class="opt"><input type="checkbox" id="agree" aria-describedby="e-agree"> I agree to follow the event rules and code of conduct.</label><p class="err" id="e-agree"></p></div>
    <p class="err" id="e-form" role="alert"></p>
    <button class="btn primary" type="submit" id="submitBtn">Complete registration</button>
  </form>
  <div class="ok" id="ok" role="status" tabindex="-1" hidden></div>
</div></section>

<section id="sponsors"><div class="wrap">
  <div class="sec-head"><h2>Sponsors</h2><p>Want your name here? See Contact.</p></div>
  <h3>Title sponsor</h3>
  <div class="sp" style="margin-bottom:20px"><div><mark class="ph">[Title sponsor logo]</mark></div></div>
  <h3>Partners</h3>
  <div class="sp"><div><mark class="ph">[Partner logo 1]</mark></div><div><mark class="ph">[Partner logo 2]</mark></div><div><mark class="ph">[Partner logo 3]</mark></div><div><mark class="ph">[Partner logo 4]</mark></div></div>
</div></section>

<section id="faq"><div class="wrap">
  <div class="sec-head"><h2>FAQ</h2></div>
  <details><summary>Who can take part?</summary><p><mark class="ph">[Eligibility – e.g. any school or college student]</mark>. Mixed-college teams are welcome.</p></details>
  <details><summary>Do I need my own robot?</summary><p>Yes for Line Follower, Maze Solver, Sumo and Soccer. Bring your build and spare batteries. Workshop tables are provided for repairs.</p></details>
  <details><summary>Can I join more than one event?</summary><p>Yes, as long as the schedule does not clash. The form lists each event's time.</p></details>
  <details><summary>How much does it cost?</summary><p><mark class="ph">[Fee per team / per event – TBA]</mark></p></details>
  <details><summary>Will there be food and accommodation?</summary><p><mark class="ph">[Details TBA]</mark></p></details>
  <details><summary>How do I get my confirmation?</summary><p>You get a registration ID on screen right after you submit. Show it at the registration desk.</p></details>
</div></section>

<section id="contact"><div class="wrap">
  <div class="sec-head"><h2>Contact</h2></div>
  <div class="contact">
    <div><h3>General</h3><p><mark class="ph">[hello@your-domain]</mark></p></div>
    <div><h3>Phone</h3><p><mark class="ph">[Coordinator name · +91 00000 00000]</mark></p></div>
    <div><h3>Find us</h3><p><mark class="ph">[Venue address · map link]</mark></p></div>
    <div><h3>Social</h3><p><mark class="ph">[@robofiesta handles]</mark></p></div>
  </div>
</div></section>

<section id="admin"><div class="wrap">
  <div class="sec-head"><h2>Organizers</h2><p id="admMsg" role="status"></p></div>
  <form id="pass" style="margin-bottom:16px"><div><label for="pw">Organizer password</label><input id="pw" type="password" autocomplete="current-password"></div><button class="btn" type="submit">View registrations</button></form>
  <div id="tableBox" hidden>
    <p class="stats" id="stats"></p>
    <div class="cta" style="margin-bottom:12px"><button class="btn small" id="refresh" type="button">Refresh</button><button class="btn small" id="csv" type="button">Download CSV</button><button class="btn small" id="logout" type="button">Log out</button></div>
    <div class="scroll"><table><thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Phone</th><th>College</th><th>Events</th><th>Team</th><th>Size</th><th>Registered</th><th><span class="hint">Action</span></th></tr></thead><tbody id="rows"></tbody></table></div>
  </div>
</div></section>
</main>

<footer><div class="wrap">
  <p>© RoboFiesta. Original artwork and design. <a href="#organizers">Organizers</a></p>
</div></footer>

<dialog id="dlg" aria-labelledby="dTitle"><div class="dlg" id="dBody"></div></dialog>

<script>
const CFG=__CONFIG__;
const {FEST,EVENTS,EXTRA}=CFG;
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ph=s=>esc(s).replace(/\[[^\]]+\]/g,m=>`<mark class="ph" title="Placeholder: organizers to replace">${m}</mark>`);
const store={get(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};

// theme
function setTheme(t){document.documentElement.dataset.theme=t;const b=$("#theme");b.setAttribute("aria-pressed",t==="dark");b.setAttribute("aria-label",t==="dark"?"Switch to light mode":"Switch to dark mode");$("#themeLbl").textContent=t==="dark"?"Light":"Dark";store.set("rf_theme",t)}
setTheme(store.get("rf_theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"));
$("#theme").onclick=()=>setTheme(document.documentElement.dataset.theme==="dark"?"light":"dark");

// hero
$("#dates").textContent=FEST.datesText;
$("#venue").innerHTML=ph(FEST.venue);
$("#entry").innerHTML=`${EVENTS.length} events · ${ph(FEST.fee)}`;
function tick(){
  const box=$("#count"),ms=new Date(FEST.start)-Date.now();
  if(ms<=0){box.innerHTML="<b>RoboFiesta is on!</b>";return}
  const d=Math.floor(ms/864e5),h=Math.floor(ms/36e5)%24,m=Math.floor(ms/6e4)%60,s=Math.floor(ms/1e3)%60;
  box.innerHTML=[[d,"days"],[h,"hrs"],[m,"min"],[s,"sec"]].map(([v,l])=>`<div><b>${String(v).padStart(2,"0")}</b><small>${l}</small></div>`).join("");
}
tick();setInterval(tick,1000);

// events
let cat="All";
const cats=["All",...new Set(EVENTS.map(e=>e.cat))];
$("#chips").innerHTML=cats.map(c=>`<button type="button" class="chip" aria-pressed="${c==="All"}" data-c="${c}">${c}</button>`).join("");
$("#chips").onclick=e=>{const b=e.target.closest("button");if(!b)return;cat=b.dataset.c;[...$("#chips").children].forEach(x=>x.setAttribute("aria-pressed",x===b));renderEvents()};
$("#q").oninput=renderEvents;
function renderEvents(){
  const q=$("#q").value.trim().toLowerCase();
  const list=EVENTS.filter(e=>(cat==="All"||e.cat===cat)&&(e.name+e.desc+e.cat).toLowerCase().includes(q));
  $("#evCount").textContent=list.length+" of "+EVENTS.length+" events";
  $("#cards").innerHTML=list.length?list.map(e=>`<article class="card"><span class="badge">${e.cat}</span><h3>${e.name}</h3><p class="meta">${FEST.days[e.day]} · ${e.time} · Team ${e.team[0]}–${e.team[1]}</p><p>${e.desc}</p><button class="btn small" type="button" data-id="${e.id}" aria-label="View details for ${e.name}">View details</button></article>`).join(""):"<p>No events match. Clear the search or pick All.</p>";
}
$("#cards").onclick=e=>{const b=e.target.closest("button[data-id]");if(b)openEvent(b.dataset.id)};
function openEvent(id){
  const e=EVENTS.find(x=>x.id===id);
  $("#dBody").innerHTML=`<h2 id="dTitle">${e.name}</h2><p>${e.desc}</p>
  <dl><dt>When</dt><dd>${FEST.days[e.day]}, ${e.time}</dd><dt>Where</dt><dd>${e.place}</dd><dt>Team size</dt><dd>${e.team[0]}–${e.team[1]} people</dd><dt>Prize</dt><dd>${ph(e.prize)}</dd><dt>Contact</dt><dd>${ph(e.contact)}</dd></dl>
  <h3>Rules</h3><ul>${e.rules.map(r=>`<li>${r}</li>`).join("")}</ul>
  <div class="cta"><button class="btn primary" type="button" id="dReg">Register for this event</button><button class="btn" type="button" id="dClose">Close</button></div>`;
  $("#dClose").onclick=()=>$("#dlg").close();
  $("#dReg").onclick=()=>{$("#dlg").close();const c=$("#ev-"+id);if(c)c.checked=true;location.hash="register";setTimeout(()=>$("#name").focus(),400)};
  $("#dlg").showModal();
}
$("#dlg").addEventListener("click",e=>{if(e.target===$("#dlg"))$("#dlg").close()});

// schedule
let day=0;
$("#days").innerHTML=FEST.days.map((d,i)=>`<button role="tab" type="button" id="t${i}" aria-selected="${i===0}" aria-controls="tl" tabindex="${i?-1:0}" data-i="${i}">Day ${i+1} · ${d}</button>`).join("");
function renderSched(){
  const items=[...EXTRA.filter(x=>x.day===day),...EVENTS.filter(x=>x.day===day).map(e=>({time:e.time,title:e.name,place:e.place,id:e.id}))].sort((a,b)=>a.time.localeCompare(b.time));
  $("#tl").setAttribute("aria-labelledby","t"+day);
  $("#tl").innerHTML=items.map(i=>`<li><time>${i.time}</time>${i.id?`<a href="#events" data-id="${i.id}">${i.title}</a>`:i.title}<span class="where">${i.place}</span></li>`).join("");
}
function selDay(i,focus){day=i;[...$("#days").children].forEach((b,j)=>{b.setAttribute("aria-selected",j===i);b.tabIndex=j===i?0:-1});if(focus)$("#t"+i).focus();renderSched()}
$("#days").onclick=e=>{const b=e.target.closest("button");if(b)selDay(+b.dataset.i)};
$("#days").onkeydown=e=>{const n=FEST.days.length;if(e.key==="ArrowRight")selDay((day+1)%n,1);else if(e.key==="ArrowLeft")selDay((day+n-1)%n,1)};
$("#tl").onclick=e=>{const a=e.target.closest("a[data-id]");if(a){e.preventDefault();openEvent(a.dataset.id)}};

// registration form (saved by the server)
$("#evOpts").innerHTML=EVENTS.map(e=>`<label class="opt"><input type="checkbox" name="ev" id="ev-${e.id}" value="${e.id}"> ${e.name} <span class="hint">${FEST.days[e.day]}, ${e.time}</span></label>`).join("");
function setErr(id,msg){const el=$("#e-"+id),inp=$("#"+id);el.textContent=msg||"";if(inp)inp.setAttribute("aria-invalid",!!msg)}
const FIELDS=["name","email","phone","college","events","size","agree"];
function focusField(k){(k==="events"?document.querySelector("[name=ev]"):$("#"+k)).focus()}
$("#form").onsubmit=async e=>{
  e.preventDefault();
  const v=id=>$("#"+id).value.trim(),chosen=[...document.querySelectorAll("[name=ev]:checked")].map(x=>x.value);
  const picked=EVENTS.filter(x=>chosen.includes(x.id)),maxTeam=picked.length?Math.min(...picked.map(x=>x.team[1])):4;
  const size=Number(v("size")),digits=v("phone").replace(/\D/g,"");
  const errs={
    name:v("name").length<2?"Enter your full name.":"",
    email:/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v("email"))?"":"Enter a valid email, like name@example.com.",
    phone:digits.length<10||digits.length>13?"Enter a phone number with 10 digits.":"",
    college:v("college").length<2?"Enter your college or school.":"",
    events:chosen.length?"":"Pick at least one event.",
    size:(!Number.isInteger(size)||size<1||size>maxTeam)?`Team size must be 1 to ${maxTeam} for the events you picked.`:"",
    agree:$("#agree").checked?"":"Tick the box to continue."
  };
  FIELDS.forEach(k=>setErr(k,errs[k]));
  $("#e-form").textContent="";
  const first=FIELDS.find(k=>errs[k]);
  if(first){focusField(first);return}
  const btn=$("#submitBtn");btn.disabled=true;btn.textContent="Saving…";
  try{
    const res=await fetch("/api/register",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name:v("name"),email:v("email"),phone:v("phone"),college:v("college"),events:chosen,team:v("team"),size,agree:true})});
    const data=await res.json().catch(()=>({}));
    if(res.status===201){
      const r=data.registration;
      $("#form").hidden=true;
      const ok=$("#ok");ok.hidden=false;
      ok.innerHTML=`<h3>You're in, ${esc(r.name.split(" ")[0])}!</h3><p>Your registration ID is <code>${esc(r.id)}</code>. Save it and show it at the desk.</p><p>Events: ${r.events.map(esc).join(", ")}</p><button class="btn" type="button" id="again">Register another team</button>`;
      ok.focus();
      $("#again").onclick=()=>{$("#form").reset();FIELDS.forEach(k=>setErr(k,""));$("#form").hidden=false;ok.hidden=true;$("#name").focus()};
    }else if(res.status===409){setErr("email",data.error);focusField("email")}
    else if(res.status===400&&data.errors){FIELDS.forEach(k=>setErr(k,data.errors[k]));const f=FIELDS.find(k=>data.errors[k]);if(f)focusField(f)}
    else $("#e-form").textContent=data.error||"Something went wrong. Please try again.";
  }catch(err){$("#e-form").textContent="Can't reach the server. Check your connection and try again."}
  finally{btn.disabled=false;btn.textContent="Complete registration"}
};

// organizers
let token=null;try{token=sessionStorage.getItem("rf_tok")}catch(e){}
const api=(p,o)=>fetch(p,{...(o||{}),headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"}});
function showAdmin(){
  const on=location.hash==="#organizers";
  $("#admin").classList.toggle("show",on);
  if(on){$("#admin").scrollIntoView();if(token)load()}
}
function logout(msg){token=null;try{sessionStorage.removeItem("rf_tok")}catch(e){}$("#tableBox").hidden=true;$("#pass").hidden=false;$("#admMsg").textContent=msg||""}
async function load(){
  try{
    const r=await api("/api/admin/registrations");
    if(r.status===401)return logout("Session expired. Log in again.");
    const {registrations:rows}=await r.json();
    $("#pass").hidden=true;$("#tableBox").hidden=false;$("#admMsg").textContent="";
    const people=rows.reduce((n,x)=>n+x.size,0);
    const by=EVENTS.map(ev=>`${ev.name}: ${rows.filter(x=>x.events.includes(ev.name)).length}`).join(" · ");
    $("#stats").textContent=`${rows.length} registrations · ${people} participants. ${by}`;
    $("#rows").innerHTML=rows.length?rows.map(x=>`<tr><td>${esc(x.id)}</td><td>${esc(x.name)}</td><td>${esc(x.email)}</td><td>${esc(x.phone)}</td><td>${esc(x.college)}</td><td>${x.events.map(esc).join(", ")}</td><td>${esc(x.team)}</td><td>${esc(x.size)}</td><td>${esc(new Date(x.created).toLocaleString())}</td><td><button class="btn small" type="button" data-del="${esc(x.id)}" aria-label="Delete registration ${esc(x.id)}">Delete</button></td></tr>`).join(""):'<tr><td colspan="10">No registrations yet.</td></tr>';
  }catch(e){$("#admMsg").textContent="Can't reach the server."}
}
$("#pass").onsubmit=async e=>{
  e.preventDefault();
  try{
    const r=await fetch("/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:$("#pw").value})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok){$("#admMsg").textContent=d.error||"Login failed.";return}
    token=d.token;try{sessionStorage.setItem("rf_tok",token)}catch(x){}
    $("#pw").value="";load();
  }catch(x){$("#admMsg").textContent="Can't reach the server."}
};
$("#refresh").onclick=load;
$("#logout").onclick=()=>logout("Logged out.");
$("#rows").onclick=async e=>{
  const b=e.target.closest("[data-del]");if(!b||!confirm("Delete registration "+b.dataset.del+"?"))return;
  await api("/api/admin/registrations/"+encodeURIComponent(b.dataset.del),{method:"DELETE"});load();
};
$("#csv").onclick=async()=>{
  const r=await api("/api/admin/export.csv");
  if(r.status===401)return logout("Session expired. Log in again.");
  const a=document.createElement("a");a.href=URL.createObjectURL(await r.blob());a.download="robofiesta-registrations.csv";a.click();
};
addEventListener("hashchange",showAdmin);
renderEvents();renderSched();showAdmin();
</script>
</body>
</html>
HTML@@*/