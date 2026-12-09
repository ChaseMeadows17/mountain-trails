/* Mountain Trails Wellness Studio — Apothecary tracker
   Data is kept on the device (localStorage) and synced to her private Supabase account,
   so it still works offline and catches up when the phone is back online. */
'use strict';

/* ================= Storage ================= */

const STORE_KEY = 'mtws-apothecary-v1';

function defaultState() {
  return {
    tinctures: [],
    salves: [],
    inventory: [],
    recipes: [],
    ingredients: [],
    settings: { notifications: false, shakeReminders: false },
    shaken: {},            // batch id -> date last shaken
    lastShakeNotice: null,
  };
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    if (saved) {
      const base = defaultState();
      return { ...base, ...saved, settings: { ...base.settings, ...saved.settings } };
    }
  } catch (e) { /* fall through to a fresh state */ }
  return defaultState();
}

let state = load();
applyTheme();

// Look: the original Parchment look is the default; "mountain" is the Mountain Apothecary palette (this device only).
function applyTheme() {
  const t = ['mountain', 'dusk'].includes(state.settings.theme) ? state.settings.theme : 'parchment';
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', { parchment: '#2E4B32', mountain: '#243C30', dusk: '#262E29' }[t]);
}

// An old emailed link leaves "#error=...otp_expired" in the address. The sign-in library
// treats that as a failed sign-in and clears the saved session, so it must be removed
// before the library starts (it starts further down this file).
tidyAuthError();

// Automatic updates (see "Automatic updates" near the end of the file).
const UPDATED_KEY = 'mtws-just-updated';
let updateWaiting = false;

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('Could not save on this device. Check that storage is not blocked.'); }
  scheduleSync();
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ================= Dates ================= */

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(s, n) { const d = parseDate(s); d.setDate(d.getDate() + n); return iso(d); }
const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);
const fmtDate = s => s ? parseDate(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtTime = d => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
// "2:15 PM", "tomorrow 2:15 AM", or "Dec 12, 2:15 PM"
function fmtWhen(d) {
  const day = iso(new Date(d));
  if (day === today()) return fmtTime(d);
  if (day === addDays(today(), 1)) return `tomorrow ${fmtTime(d)}`;
  if (day === addDays(today(), -1)) return `yesterday ${fmtTime(d)}`;
  return `${new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${fmtTime(d)}`;
}

function fmtDuration(days) {
  if (!days) return '—';
  if (days % 7 === 0) return plural(days / 7, 'week');
  return plural(days, 'day');
}

// Salves are hot-brewed for hours: brewStart/brewEnd are exact times (ISO). Tinctures use days.
function batchInfo(b) {
  if (b.brewEnd) {
    const start = new Date(b.brewStart).getTime(), end = new Date(b.brewEnd).getTime(), now = Date.now();
    const pct = Math.min(100, Math.max(0, Math.round((now - start) / Math.max(1, end - start) * 100)));
    return { total: 0, left: daysBetween(today(), b.ready), pct, ready: now >= end, msLeft: end - now, brew: true };
  }
  const total = Math.max(1, daysBetween(b.start, b.ready));
  const left = daysBetween(today(), b.ready);
  const pct = Math.min(100, Math.max(0, Math.round((total - left) / total * 100)));
  const ready = left <= 0;
  return { total, left, pct, ready };
}

function leftText(info) {
  if (info.brew) {
    if (info.ready) return 'Time to add the beeswax';
    const mins = Math.max(1, Math.ceil(info.msLeft / 60000));
    return mins < 60 ? `${mins} min left` : `${Math.floor(mins / 60)}h ${pad(mins % 60)}m left`;
  }
  if (info.left < 0) return `Ready ${plural(-info.left, 'day')} ago`;
  if (info.left === 0) return 'Ready today';
  return `${plural(info.left, 'day')} left`;
}

/* ================= Helpers ================= */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, ms = 3800) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/* ================= Icons & art ================= */

const ICONS = {
  trend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>',
  leaf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20c0-9 6-15 15-15 0 9-6 15-15 15z"/><path d="M5 20 14 11"/><path d="M9 16h4M11 13v3"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>',
  tea: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10h13v4a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6z"/><path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 7c0-1.5 1.5-2 1.5-3.5M12 7c0-1.5 1.5-2 1.5-3.5"/><path d="M3 21h16"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 20 9 9l3.5 5L16 8l6 12z"/><circle cx="6.5" cy="6" r="2"/></svg>',
  bottle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2h4v3h-4z"/><path d="M9 5h6v2.5c2 .8 3 2.3 3 4.2V20a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-8.3c0-1.9 1-3.4 3-4.2z"/><path d="M8.5 13h7v5h-7z"/></svg>',
  tin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="9" rx="9" ry="3.2"/><path d="M3 9v6c0 1.8 4 3.2 9 3.2s9-1.4 9-3.2V9"/><path d="M3 12c0 1.8 4 3.2 9 3.2s9-1.4 9-3.2"/></svg>',
  shelf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 21h20M3 21v-2h18v2"/><path d="M5 19v-7h4v7M10 19v-9h4v9M15 19v-7h4v7"/><path d="M6 12V10.5h2V12M11 10V8.5h2V10M16 12v-1.5h2V12"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6c-2-1.5-5-2-9-2v14c4 0 7 .5 9 2 2-1.5 5-2 9-2V4c-4 0-7 .5-9 2z"/><path d="M12 6v14"/><path d="M5.5 8.5c1.5 0 3 .3 4 .8M5.5 11.5c1.5 0 3 .3 4 .8M14.5 9.3c1-.5 2.5-.8 4-.8"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 6-6 6 6 6"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  jar: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 2h10v3H7zM6 6h12l1 3v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V9z"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
};

function hashHue(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
const FLOWER_TINTS = ['#D4A258', '#8B3A3A', '#9A7BB5', '#E0B84A', '#C77B5A', '#7C8FB5'];

// Engraved-style botanical sprig used for headers, recipes and empty states.
function sprigArt(seed = '', w = 64, h = 72) {
  const tint = FLOWER_TINTS[hashHue(seed) % FLOWER_TINTS.length];
  return `<svg viewBox="0 0 64 72" width="${w}" height="${h}" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M32 70C31 52 30 36 33 14" stroke="#2E4B32" stroke-width="1.6"/>
    <path d="M32 54c-8-2-14-8-16-15 8 1 14 6 16 15z" fill="#9BAE82" stroke="#2E4B32" stroke-width="1.1"/>
    <path d="M31.5 42c8-2 13-8 15-14-8 1-13 6-15 14z" fill="#9BAE82" stroke="#2E4B32" stroke-width="1.1"/>
    <path d="M31 30c-6-2-10-6-11-12 6 1 10 5 11 12z" fill="#b6c49f" stroke="#2E4B32" stroke-width="1.1"/>
    <path d="M27 49l-6-6M37 37l5-5M28 25l-4-4" stroke="#2E4B32" stroke-width=".7"/>
    <g transform="translate(33 12)">
      ${[0, 60, 120, 180, 240, 300].map(a => `<ellipse rx="3.2" ry="6.5" cy="-6" transform="rotate(${a})" fill="${tint}" stroke="#3E2F1F" stroke-width=".7"/>`).join('')}
      <circle r="3.2" fill="#E0B84A" stroke="#3E2F1F" stroke-width=".7"/>
    </g>
  </svg>`;
}

function mountainArt() {
  return `<svg viewBox="0 0 150 90" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
    <path d="M10 78 48 30l14 16 20-30 30 40 8-8 20 30" stroke-width="1.6"/>
    <path d="M74 28l8-12 9 12-5-2-4 4-4-4z" fill="#F7EBD6" stroke-width="1.2"/>
    <path d="M42 38l6-8 6 7" stroke-width="1"/>
    <path d="M30 78c3-8 3-14 0-20M30 64c-5-1-8-4-9-8 5 0 8 3 9 8zM30 68c5-1 8-4 9-8-5 0-8 3-9 8z" stroke="#2E4B32" stroke-width="1.2" fill="#9BAE82"/>
    <path d="M120 78c-3-8-3-14 0-20M120 64c5-1 8-4 9-8-5 0-8 3-9 8zM120 68c-5-1-8-4-9-8 5 0 8 3 9 8z" stroke="#2E4B32" stroke-width="1.2" fill="#9BAE82"/>
    <path d="M4 82h142" stroke-width="1"/>
  </svg>`;
}

// Amber dropper bottle with a parchment label; liquid level follows progress.
function bottleArt(pct = 100, label = '') {
  const top = 30 + (1 - pct / 100) * 28;
  const id = 'b' + Math.random().toString(36).slice(2, 7);
  return `<svg viewBox="0 0 48 80">
    <defs><clipPath id="${id}"><path d="M14 22h20v4c5 2 8 6 8 11v34a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5V37c0-5 3-9 8-11z"/></clipPath></defs>
    <rect x="18" y="2" width="12" height="13" rx="5" fill="#2a2018"/>
    <rect x="16" y="14" width="16" height="8" rx="1" fill="#3E2F1F"/>
    <path d="M14 22h20v4c5 2 8 6 8 11v34a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5V37c0-5 3-9 8-11z" fill="#c98f4a" opacity=".45"/>
    <rect x="0" y="${top}" width="48" height="80" fill="#7a3f12" clip-path="url(#${id})"/>
    <path d="M14 22h20v4c5 2 8 6 8 11v34a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5V37c0-5 3-9 8-11z" fill="none" stroke="#3E2F1F" stroke-width="1.2"/>
    <rect x="10" y="44" width="28" height="18" rx="1.5" fill="#F7EBD6" stroke="#3E2F1F" stroke-width=".8"/>
    <path d="M13 50h22M13 55h16" stroke="#6B5844" stroke-width=".9"/>
    <path d="M10 34c1-3 2-5 4-6" stroke="#fff" stroke-opacity=".45" stroke-width="2" fill="none"/>
    ${label ? `<title>${esc(label)}</title>` : ''}
  </svg>`;
}

function tinArt() {
  return `<svg viewBox="0 0 64 56">
    <ellipse cx="32" cy="40" rx="26" ry="9" fill="#8e8a82" stroke="#3E2F1F" stroke-width="1"/>
    <rect x="6" y="28" width="52" height="12" fill="#b9b4a9"/>
    <path d="M6 28v12M58 28v12" stroke="#3E2F1F" stroke-width="1"/>
    <ellipse cx="32" cy="28" rx="26" ry="9" fill="#d8d3c8" stroke="#3E2F1F" stroke-width="1"/>
    <ellipse cx="32" cy="28" rx="21" ry="6.5" fill="#E2B85E" stroke="#a37a2c" stroke-width=".8"/>
    <path d="M20 26c5-2 12-2 18 0" stroke="#f6dc9a" stroke-width="1.6" fill="none" stroke-linecap="round"/>
    <path d="M14 10c3 6 5 10 10 13M18 6c2 5 2 9 1 13" stroke="#2E4B32" stroke-width="1.2" fill="none" stroke-linecap="round"/>
    <path d="M14 10c-4 0-6 3-6 5 3 0 6-1 6-5zM18 6c3-2 6-1 7 1-3 1-5 1-7-1z" fill="#9BAE82" stroke="#2E4B32" stroke-width=".8"/>
    <circle cx="44" cy="12" r="4" fill="#E0B84A" stroke="#3E2F1F" stroke-width=".7"/>
    <path d="M44 16c0 4-2 7-6 10" stroke="#2E4B32" stroke-width="1" fill="none"/>
  </svg>`;
}

// Teacup with a sprig, for tea blends and tea batches.
function teaArt() {
  return `<svg viewBox="0 0 64 60">
    <path d="M10 26h36v8a16 16 0 0 1-16 16h-4a16 16 0 0 1-16-16z" fill="#F7EBD6" stroke="#3E2F1F" stroke-width="1.2"/>
    <path d="M12 30h32" stroke="#C98F4A" stroke-width="5" opacity=".55"/>
    <path d="M46 29h3.5a5.5 5.5 0 0 1 0 11H44" fill="none" stroke="#3E2F1F" stroke-width="1.2"/>
    <ellipse cx="28" cy="54" rx="22" ry="3.5" fill="#E6D3AF" stroke="#3E2F1F" stroke-width="1"/>
    <path d="M20 20c0-4 4-5 4-9M28 20c0-4 4-5 4-9" fill="none" stroke="#6B5844" stroke-width="1.1" stroke-linecap="round"/>
    <path d="M44 22c3-6 8-9 14-9-1 6-6 10-14 9z" fill="#9BAE82" stroke="#2E4B32" stroke-width=".9"/>
    <path d="M44 22c4-3 7-5 10-7" fill="none" stroke="#2E4B32" stroke-width=".7"/>
  </svg>`;
}

function inventoryArt(type) {
  return type === 'salve' ? tinArt() : type === 'tincture' ? bottleArt(70) : type === 'tea' ? teaArt() : sprigArt('other');
}

/* ================= Navigation ================= */

const ui = {
  tab: 'home',
  filters: { infusing: 'all', salves: 'all', inventory: 'all', recipes: 'all', todo: 'all', trend: '30', ing: 'all' },
  search: { inventory: '', recipes: '', ing: '', batches: '' },
  recipeId: null,
  recipeTab: 'details',
};

function go(tab) {
  if (tab !== ui.tab) ui.search.batches = '';
  ui.tab = tab;
  ui.recipeId = null;
  render();
  window.scrollTo(0, 0);
}

function render() {
  $$('.tabbar button, .sidebar [data-tab]').forEach(b => b.setAttribute('aria-current', b.dataset.tab === ui.tab ? 'page' : 'false'));
  const who = $('#side-user');
  if (who) who.innerHTML = session ? `<b>${esc(session.user.user_metadata?.name || session.user.email)}</b><small>${member ? ROLE_LABEL[member.role] : ''}</small>` : '';
  const v = $('#view');
  if (ui.tab === 'home') v.innerHTML = state.settings.homeStyle === 'classic' ? viewHome() : viewHomeCal();
  else if (ui.tab === 'infusing') v.innerHTML = viewBatches('tincture');
  else if (ui.tab === 'salves') v.innerHTML = viewBatches('salve');
  else if (ui.tab === 'inventory') v.innerHTML = viewInventory();
  else if (ui.tab === 'recipes') v.innerHTML = ui.recipeId ? viewRecipe() : viewRecipes();
  else if (ui.tab === 'teas') v.innerHTML = ui.recipeId ? viewRecipe() : viewTeas();
  else if (ui.tab === 'alerts') v.innerHTML = viewAlerts();
  else if (ui.tab === 'trending') v.innerHTML = viewTrending();
  else if (ui.tab === 'ingredients') v.innerHTML = viewIngredients();
  else v.innerHTML = viewSettings();
  bindView();
}

// Which collection an "add" button writes to, so it can be hidden for people who can't.
function actAllowed(act) {
  const coll = { 'add-item': 'inventory', 'add-ingredient': 'ingredients', 'add-recipe': 'recipes', 'add-tea': 'recipes', 'add-batch': ui.tab === 'salves' ? 'salves' : 'tinctures' }[act];
  return !coll || canEdit(coll);
}

function pageHead(art, title, sub, addAction) {
  if (addAction && !actAllowed(addAction)) addAction = null;
  return `<header class="page-head">
    <div class="art">${art}</div>
    <div><h1>${title}</h1><p>${sub}</p></div>
    ${addAction ? `<button class="fab" data-act="${addAction}" aria-label="Add">${ICONS.plus}</button>` : '<span></span>'}
  </header><div class="rule"></div>`;
}

function chips(group, options) {
  return `<div class="chips" role="group">${options.map(([val, label]) =>
    `<button class="chip" data-filter="${group}" data-val="${val}" aria-pressed="${ui.filters[group] === val}">${label}</button>`).join('')}</div>`;
}

function emptyState(title, text, act, btn) {
  if (act && !actAllowed(act)) act = null;
  return `<div class="empty">${sprigArt(title, 70, 70)}<h3>${title}</h3><p>${text}</p>
    ${act ? `<button class="btn" data-act="${act}">${ICONS.plus}${btn}</button>` : ''}</div>`;
}

/* ================= Home ================= */

function allBatches() {
  return [
    ...state.tinctures.map(b => ({ b, kind: 'tincture' })),
    ...state.salves.map(b => ({ b, kind: 'salve' })),
  ].map(x => ({ ...x, info: batchInfo(x.b) })).sort((a, z) => a.b.ready.localeCompare(z.b.ready));
}

function whenText(left) {
  if (left === 1) return 'Tomorrow';
  if (left < 7) return `In ${left} days`;
  if (left % 7 === 0) return `In ${plural(left / 7, 'week')}`;
  return `In ${left} days`;
}

/* ---------- Calendar Home: this week at a glance, today's to-dos, what's coming ---------- */

// Short sayings for the desktop quote card; one per day.
const HOME_SAYINGS = [
  'Good things take time to steep.',
  'Every herb has its season.',
  'Slow and steady fills the jar.',
  'Patience is the best preservative.',
  'Tend the small things, and the shelf fills itself.',
  'Gathered by hand, made with care.',
  'Let it rest. The best work happens quietly.',
];

function viewHomeCal() {
  const now = new Date();
  const h = now.getHours();
  const part = h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : 'evening';
  const name = session?.user?.user_metadata?.name;
  const greeting = `Good ${part}${name ? `, ${esc(name)}` : ''}`;
  const dateText = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  const batches = allBatches();
  const ready = batches.filter(x => x.info.ready);
  const upcoming = batches.filter(x => !x.info.ready);
  const toBottle = state.inventory.filter(needsBottling);
  const toLabel = state.inventory.filter(needsLabel);
  const month = today().slice(0, 7);
  const madeMonth = state.inventory.filter(i => isComplete(i) && (i.date || '').startsWith(month)).length;
  const shakeNeed = state.settings.shakeReminders
    ? state.tinctures.filter(b => !batchInfo(b).ready && state.shaken[b.id] !== today()).length : 0;
  const tabFor = list => TAB_FOR_TYPE[list[0]?.type] || 'inventory';
  const goAttrs = (tab, filter) => `data-go="${tab}" ${filter && (tab === 'infusing' || tab === 'salves') ? `data-go-filter="${filter}"` : ''}`;
  const batchWord = n => n === 1 ? 'batch' : 'batches';

  // This week (Sunday to Saturday), moved with the arrows.
  const t = parseDate(today());
  const weekStart = addDays(today(), -t.getDay() + (ui.calWeek || 0) * 7);
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const monthLabel = parseDate(week[3]).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const days = week.map(d => {
    const dt = parseDate(d);
    const due = batches.filter(x => x.b.ready === d);
    return `<button class="wk-day ${d === today() ? 'today' : ''} ${due.length ? 'has' : ''}" ${due.length ? `data-day="${d}"` : 'tabindex="-1"'}
        aria-label="${dt.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${due.length ? `: ${due.map(x => esc(x.b.name)).join(', ')}` : ''}">
      <span>${dt.toLocaleDateString(undefined, { weekday: 'short' })}</span><b>${dt.getDate()}</b><i></i></button>`;
  }).join('');

  const stat = (icon, n, label, attrs, hot) =>
    `<button class="hc-stat ${hot ? 'hot' : ''}" ${attrs}><span class="hc-stat-ico">${icon}</span><b>${n}</b><small>${label}</small></button>`;

  // Today: only what actually needs doing.
  const todo = [
    ...ready.map(x => [ICONS.jar, x.kind === 'tincture' ? `${x.b.name} is ready to strain` : x.b.brewEnd ? `${x.b.name} is done brewing` : `${x.b.name} oil is ready to make`, `data-open-batch="${x.b.id}" data-kind="${x.kind}"`]),
    toBottle.length ? [ICONS.bottle, `${toBottle.every(i => i.type === 'salve') ? 'Tin' : 'Bottle'} ${toBottle.length} ${batchWord(toBottle.length)}`, goAttrs(tabFor(toBottle), 'finish')] : null,
    toLabel.length ? [ICONS.tag, `Label ${toLabel.length} ${batchWord(toLabel.length)}`, goAttrs(tabFor(toLabel), 'finish')] : null,
    shakeNeed ? [ICONS.bottle, `Shake ${plural(shakeNeed, 'jar')}`, 'data-go="infusing"'] : null,
  ].filter(Boolean);

  // Coming up: grouped by ready date.
  const groups = [];
  for (const x of upcoming) {
    const g = groups[groups.length - 1];
    if (g && g.date === x.b.ready) g.items.push(x); else groups.push({ date: x.b.ready, left: x.info.left, items: [x] });
  }
  const coming = groups.slice(0, 5).map(g => {
    const d = parseDate(g.date);
    return `<li><button class="tl2" ${g.items.length === 1 ? `data-open-batch="${g.items[0].b.id}" data-kind="${g.items[0].kind}"` : `data-day="${g.date}"`}>
      <span class="tl2-date"><b>${d.toLocaleDateString(undefined, { weekday: 'short' })}</b><small>${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small></span>
      <span class="tl2-dot" aria-hidden="true"></span>
      <span class="tl2-names">${g.items.map(x => esc(x.b.name)).join(', ')}${totalGallons(g.items.map(x => x.b)) ? `<small class="tl2-gal"> · ${fmtQty(totalGallons(g.items.map(x => x.b)))} gal</small>` : ''}</span>
      <span class="tl2-when">${whenText(g.left).replace(/^In /, 'in ')}</span></button></li>`;
  }).join('');

  const recent = state.inventory.filter(isComplete).sort((a, z) => (z.date || '').localeCompare(a.date || '')).slice(0, 3);
  const saying = HOME_SAYINGS[Math.floor(Date.now() / 864e5) % HOME_SAYINGS.length];

  const lowCard = lowStockCard('hc-low');
  return `<div class="hc ${todo.length ? '' : 'no-today'} ${lowCard ? 'has-low' : ''}">
    <header class="hc-head">
      <span class="hc-sprig left" aria-hidden="true">${sprigArt('lavender', 70, 90)}</span>
      <span class="hc-sprig right" aria-hidden="true">${sprigArt('chamomile', 70, 90)}</span>
      <button class="iconbtn gear phone-only" data-go="settings" aria-label="Settings">${ICONS.gear}</button>
      <img class="hc-logo phone-only" src="icons/logo.png" alt="Mountain Trails Wellness Studio">
      <h1 class="hc-greet">${greeting}<span class="hc-date-inline"> · ${dateText}</span></h1>
      <p class="hc-date">${dateText}</p>
    </header>

    <section class="panel hc-cal">
      <div class="wk-top">
        <h2>${monthLabel}</h2>
        <div class="wk-nav">
          <button class="iconbtn" data-week="-1" aria-label="Previous week">${ICONS.back}</button>
          <button class="chip" data-week="0" aria-pressed="${!(ui.calWeek || 0)}">Today</button>
          <button class="iconbtn" data-week="1" aria-label="Next week">${ICONS.chev}</button>
        </div>
      </div>
      <div class="wk">${days}</div>
    </section>

    ${lowCard}
    ${trendHomeCard('hc-trend')}

    <aside class="panel hc-quote" aria-label="Saying of the day">
      <p>${saying}</p>
      <span aria-hidden="true">${sprigArt('quote', 60, 70)}</span>
    </aside>

    <div class="hc-stats">
      ${stat(ICONS.leaf, upcoming.filter(x => x.kind === 'tincture').length, 'Infusing', goAttrs('infusing', 'infusing'))}
      ${stat(ICONS.jar, ready.length, 'Ready', goAttrs(ready.length && ready.every(x => x.kind === 'salve') ? 'salves' : 'infusing', 'ready'), ready.length > 0)}
      ${stat(ICONS.tin, state.salves.length, 'Salves', 'data-go="salves"')}
      ${stat(ICONS.leaf, madeMonth, 'Made this month', 'data-go="inventory"')}
    </div>

    ${canEdit('tinctures') ? `<div class="hc-actions">
      <button class="btn" data-act="home-add-tincture">${ICONS.bottle}New tincture</button>
      <button class="btn ghost" data-act="home-add-salve">${ICONS.tin}New salve</button>
    </div>` : ''}

    ${todo.length ? `<section class="panel hc-today">
      <div class="hc-sec"><h2>Today</h2><span class="hc-count">${todo.length} ${todo.length === 1 ? 'item' : 'items'}</span></div>
      ${todo.map(([icon, text, attrs]) => `<button class="td-row" ${attrs}>
        <span class="td-box" aria-hidden="true"></span><span class="td-ico">${icon}</span><span class="td-text">${esc(text)}</span><span class="chev">${ICONS.chev}</span></button>`).join('')}
    </section>` : ''}

    <section class="panel hc-coming">
      <div class="hc-sec"><h2>Coming up</h2><button class="linkbtn" data-go="infusing">View all</button></div>
      ${coming ? `<ol class="tl2-list">${coming}</ol>` : '<p class="caught"><span>Nothing infusing right now.</span></p>'}
    </section>

    ${recent.length ? `<section class="panel hc-recent">
      <div class="hc-sec"><h2>Recently finished</h2><button class="linkbtn" data-go="inventory">See all</button></div>
      ${recent.map(i => `<button class="rf-row" data-open-item="${i.id}">
        <span class="rf-thumb">${picFor(i, 160) ? `<img src="${picFor(i, 160)}" alt="" loading="lazy">` : inventoryArt(i.type)}</span>
        <span class="rf-text"><b>${esc(i.name)}</b><small>${i.qty != null ? `${i.qty} made` : TYPE_LABEL[i.type]}</small></span>
        <span class="rf-date">${shortDate(i.date)}</span></button>`).join('')}
    </section>` : ''}
  </div>`;
}

// Tapping a calendar day with more than one batch: list them.
function dayList(date) {
  const due = allBatches().filter(x => x.b.ready === date);
  openSheet(`
    <div class="sheet-head"><h2>${parseDate(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
      <button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <div class="list">${due.map(x => batchCard(x.kind, x.b)).join('')}</div>`, sheet => {
    sheet.addEventListener('click', e => {
      const c = e.target.closest('[data-open-batch]');
      if (c) batchDetail(c.dataset.kind, c.dataset.openBatch);
    });
  });
}

function viewHome() {
  const now = new Date();
  const h = now.getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const dateText = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  const batches = allBatches();
  const ready = batches.filter(x => x.info.ready);
  const upcoming = batches.filter(x => !x.info.ready);
  const infusingCount = state.tinctures.filter(b => !batchInfo(b).ready).length;
  const month = today().slice(0, 7);
  const finishedMonth = state.inventory.filter(i => isComplete(i) && (i.date || '').startsWith(month)).length;
  const shakeNeed = state.settings.shakeReminders
    ? state.tinctures.filter(b => !batchInfo(b).ready && state.shaken[b.id] !== today()).length : 0;

  const tile = (n, label, tab, filter) =>
    `<button class="tile" data-go="${tab}" ${filter ? `data-go-filter="${filter}"` : ''}><b>${n}</b><span>${label}</span></button>`;

  // Finished batches still waiting to be bottled or labeled.
  const todoRow = (list, what, todo, icon) => {
    if (!list.length) return '';
    const names = list.map(i => i.name);
    const preview = names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3} more` : '');
    const tab = TAB_FOR_TYPE[list[0].type] || 'inventory';
    return `<button class="hrow" data-go="${tab}" ${tab === 'infusing' || tab === 'salves' ? 'data-go-filter="finish"' : ''}>
        <span class="hico todo">${icon}</span>
        <span><b>${list.length} ${list.length === 1 ? 'batch' : 'batches'} ${what}</b><small>${esc(preview)}</small></span>
        <span class="chev">${ICONS.chev}</span></button>`;
  };
  const todos = todoRow(state.inventory.filter(needsBottling), 'to bottle', 'bottle', ICONS.bottle)
    + todoRow(state.inventory.filter(needsLabel), 'to label', 'label', ICONS.tag);

  // Needs attention: things she can act on today.
  const attention = [
    ...ready.map(x => `<button class="hrow" data-open-batch="${x.b.id}" data-kind="${x.kind}">
        <span class="hico ready">${ICONS.jar}</span>
        <span><b>${esc(x.b.name)}</b><small>${x.kind === 'tincture' ? 'Ready to strain' : 'Oil ready, time to make'} · ${leftText(x.info)}</small></span>
        <span class="chev">${ICONS.chev}</span></button>`),
    shakeNeed ? `<button class="hrow" data-go="infusing">
        <span class="hico">${ICONS.bottle}</span>
        <span><b>Shake ${plural(shakeNeed, 'jar')}</b><small>Daily shake</small></span>
        <span class="chev">${ICONS.chev}</span></button>` : '',
    todos,
  ].join('');

  // Coming up: upcoming batches grouped by ready date.
  const groups = [];
  for (const x of upcoming) {
    const g = groups[groups.length - 1];
    if (g && g.date === x.b.ready) g.items.push(x); else groups.push({ date: x.b.ready, left: x.info.left, items: [x] });
  }
  const timeline = groups.slice(0, 8).map(g => {
    const d = parseDate(g.date);
    return `<li class="tl">
      <div class="tl-date"><b>${d.getDate()}</b><span>${d.toLocaleDateString(undefined, { month: 'short' })}</span></div>
      <div class="tl-body">
        <div class="tl-when">${whenText(g.left)} · ${d.toLocaleDateString(undefined, { weekday: 'long' })}</div>
        <div class="tl-items">${g.items.map(x => `<button class="pill" data-open-batch="${x.b.id}" data-kind="${x.kind}">
          ${x.kind === 'salve' ? ICONS.tin : ICONS.bottle}${esc(x.b.name)}</button>`).join('')}</div>
      </div></li>`;
  }).join('');

  const recent = state.inventory.filter(isComplete).sort((a, z) => (z.date || '').localeCompare(a.date || '')).slice(0, 3);

  return `
    <header class="home-head">
      <button class="iconbtn gear" data-go="settings" aria-label="Settings">${ICONS.gear}</button>
      <img class="home-logo" src="icons/logo.png" alt="Mountain Trails Wellness Studio">
      <p class="greet">${greet} · ${dateText}</p>
    </header>
    <div class="rule"></div>

    <div class="tiles">
      ${tile(infusingCount, 'Infusing', 'infusing', 'infusing')}
      ${tile(ready.length, 'Ready', ready.length && !ready.some(x => x.kind === 'tincture') ? 'salves' : 'infusing', 'ready')}
      ${tile(state.salves.length, 'Salves', 'salves')}
      ${tile(finishedMonth, 'Made this month', 'inventory')}
    </div>
    ${lowStockCard('classic-low')}
    ${trendHomeCard('classic-low')}

    <div class="home-grid">
    ${attention ? `<section class="panel att">
      <h2>Needs attention</h2>
      ${attention}
    </section>` : ''}

    <section class="panel com">
      <h2>Coming up</h2>
      ${timeline ? `<ol class="timeline">${timeline}</ol>` : '<p class="caught"><span>Nothing infusing right now.</span></p>'}
      ${groups.length > 8 ? `<button class="linkbtn" data-go="infusing">See all ${upcoming.length} batches</button>` : ''}
    </section>

    ${recent.length ? `<section class="panel rec">
      <h2>Recently finished</h2>
      ${recent.map(i => `<button class="hrow" data-open-item="${i.id}">
        <span class="hico">${i.type === 'salve' ? ICONS.tin : ICONS.bottle}</span>
        <span><b>${esc(i.name)}</b><small>${fmtDate(i.date)}${i.qty != null ? ` · ${i.qty} made` : ''}</small></span>
        <span class="chev">${ICONS.chev}</span></button>`).join('')}
      <button class="linkbtn" data-go="inventory">See everything finished</button>
    </section>` : ''}

    ${canEdit('tinctures') ? `<div class="btnrow act">
      <button class="btn" data-act="home-add-tincture">${ICONS.plus}New tincture</button>
      <button class="btn ghost" data-act="home-add-salve">${ICONS.plus}New salve</button>
    </div>` : ''}
    </div>`;
}

/* ================= Infusing & Salves ================= */

const KIND = {
  tincture: { list: 'tinctures', filterKey: 'infusing', liquid: 'Menstruum', liquidHint: 'e.g. 80 proof vodka', infusingLabel: 'Infusing', readyLabel: 'Ready to strain', finishBtn: 'Strain & bottle', started: 'Started' },
  salve: { list: 'salves', filterKey: 'salves', liquid: 'Carrier oil', liquidHint: 'e.g. olive oil', infusingLabel: 'Brewing', readyLabel: 'Done brewing', finishBtn: 'Finish salve', started: 'Oil started' },
};

// Tinctures list A–Z by default (Settings-free switch on the Tinctures tab); salves by soonest.
function sortedBatches(kind) {
  const az = kind === 'tincture' && (state.settings.tinctureSort || 'az') === 'az';
  return [...state[KIND[kind].list]].sort((a, b) => az
    ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.ready.localeCompare(b.ready)
    : (a.brewEnd || a.ready).localeCompare(b.brewEnd || b.ready));
}

function viewBatches(kind) {
  const k = KIND[kind];
  const all = sortedBatches(kind);
  const readyCount = all.filter(b => batchInfo(b).ready).length;
  const pending = stillToFinish(kind);
  if (ui.filters[k.filterKey] === 'finish' && !pending.length) ui.filters[k.filterKey] = 'all'; // all done
  const f = ui.filters[k.filterKey];
  const q = ui.search.batches.trim().toLowerCase();
  const shown = f === 'finish' ? [] : all.filter(b => (f === 'all' || (f === 'ready') === batchInfo(b).ready) && (!q || b.name.toLowerCase().includes(q)));

  const head = kind === 'tincture'
    ? pageHead(sprigArt('lavender', 56, 56), 'Tinctures', all.length
        ? [totalGallons(all) ? `${fmtQty(totalGallons(all))} gal brewing` : '',
           all.filter(b => batchInfo(b).ready).length ? `${all.filter(b => batchInfo(b).ready).length} ready to strain` : ''].filter(Boolean).join(' · ')
          || 'Track your tinctures and never miss a harvest.'
        : 'Track your tinctures and never miss a harvest.', 'add-batch')
    : pageHead(sprigArt('calendula', 56, 56), 'Salves', 'Track your salve batches from start to finish.', 'add-batch');

  if (!all.length && !pending.length) {
    return head + (kind === 'tincture'
      ? emptyState('No jars infusing yet', 'Add a tincture when you set a jar on the shelf. You\'ll see a countdown, and a reminder a week before it\'s ready.', 'add-batch', 'Start a tincture')
      : emptyState('No salves brewing', 'Tap Brew when the herbs go into the oil: a timer starts right away. When it\'s done, add the beeswax and pour, then check off Tinned and Labeled.', 'add-batch', 'Brew a salve'));
  }

  let shakeNote = '';
  if (kind === 'tincture' && state.settings.shakeReminders) {
    const need = all.filter(b => !batchInfo(b).ready && state.shaken[b.id] !== today()).length;
    if (need) shakeNote = `<div class="notice">${ICONS.jar}<span>${plural(need, 'jar')} still need a shake today.</span></div>`;
  }

  const cards = shown.map(b => batchCard(kind, b)).join('') ||
    (f === 'finish' ? '' : q ? '<p class="fineprint">No batches match.</p>' : `<p class="fineprint">Nothing ${f === 'all' ? 'infusing' : 'here'} right now.</p>`);

  const stat = (icon, n, label, val) => `<button class="hc-stat ${f === val ? 'on' : ''}" data-filter="${k.filterKey}" data-val="${val}"><span class="hc-stat-ico">${icon}</span><b>${n}</b><small>${label}</small></button>`;
  const stats = all.length + pending.length > 1 ? `<div class="hc-stats batch-stats">
      ${stat(ICONS.leaf, all.length + pending.length, 'Total batches', 'all')}
      ${stat(ICONS.jar, all.length - readyCount, k.infusingLabel, 'infusing')}
      ${stat(ICONS.clock, readyCount, kind === 'salve' ? 'Done brewing' : 'Ready to strain', 'ready')}
      ${stat(ICONS.bottle, pending.length, kind === 'salve' ? 'To tin &amp; label' : 'To bottle &amp; label', 'finish')}</div>` : '';
  const search = all.length > 4 && f !== 'finish' ? `<div class="searchrow"><label class="search">${ICONS.search}<input type="search" id="batch-q" placeholder="Search ${kind === 'salve' ? 'salves' : 'tinctures'}…" value="${esc(ui.search.batches)}" aria-label="Search batches"></label></div>` : '';

  return head + stats + search +
    chips(k.filterKey, [['all', `All (${all.length + pending.length})`], ['infusing', `${k.infusingLabel} (${all.length - readyCount})`], ['ready', `Ready (${readyCount})`],
      ...(pending.length ? [['finish', `${kind === 'salve' ? 'To tin' : 'To bottle'} &amp; label (${pending.length})`]] : [])]) +
    (kind === 'tincture' && all.length > 1 && f !== 'finish' ? `<div class="sortrow"><span>Sort</span>
      <button class="chip sm" data-act="tsort" data-val="az" aria-pressed="${(state.settings.tinctureSort || 'az') === 'az'}">A–Z</button>
      <button class="chip sm" data-act="tsort" data-val="ready" aria-pressed="${state.settings.tinctureSort === 'ready'}">Soonest ready</button></div>` : '') +
    shakeNote + (cards ? `<div class="list">${cards}</div>` : '') +
    (f === 'all' || f === 'finish' ? toFinishSection(kind) : '');
}

function batchCard(kind, b) {
  const k = KIND[kind];
  const info = batchInfo(b);
  const barCls = info.ready ? 'ready' : '';
  let badge = '';
  if (info.ready) badge = `<span class="badge ready">${ICONS.jar}${k.readyLabel}</span>`;

  let shake = '';
  if (kind === 'tincture' && state.settings.shakeReminders && !info.ready) {
    const done = state.shaken[b.id] === today();
    shake = `<span class="badge shake ${done ? 'done' : ''}" role="button" tabindex="0" data-shake="${b.id}">${done ? '✓ Shaken today' : 'Tap when shaken'}</span>`;
  }

  return `<button class="card" data-open-batch="${b.id}" data-kind="${kind}">
    <div class="thumb">${picFor(b) ? `<img class="photo portrait" src="${picFor(b)}" alt="" loading="lazy">` : kind === 'tincture' ? bottleArt(info.pct) : tinArt()}</div>
    <div>
      <h3>${esc(b.name)}</h3>
      ${batchSize(b) ? `<span class="tag size-tag">${batchSize(b)}</span>` : ''}
      ${kind === 'tincture' && stockFor(b.name) ? `<span class="tag shop-tag ${stockFor(b.name).low ? 'low' : ''}">${stockFor(b.name).available} in shop</span>` : ''}
      <p class="meta">${info.brew ? `Brewing since ${fmtWhen(b.brewStart)}<br>Done ${fmtWhen(b.brewEnd)}` : `${k.started} ${fmtDate(b.start)}<br>Ready ${fmtDate(b.ready)}`}</p>
      <div class="progress"><div class="bar ${barCls}"><i style="width:${info.pct}%" ${info.brew ? `data-brew-bar="${b.id}"` : ''}></i></div><span class="pct" ${info.brew ? `data-brew-pct="${b.id}"` : ''}>${info.pct}%</span></div>
      <div class="left" ${info.brew ? `data-brew-left="${b.id}"` : ''}>${leftText(info)}</div>
    </div>
    <span class="chev">${ICONS.chev}</span>
    ${badge || shake ? `<div class="wide">${badge} ${shake}</div>` : ''}
  </button>`;
}

// Batch size (tinctures only): batchAmount + batchUnit ('gal' | 'qt' | 'oz').
const TO_GAL = { gal: 1, qt: 0.25, oz: 1 / 128 };
const SIZE_PICKS = [0.5, 1, 1.5, 2];
// 0.5 -> "½", 1.5 -> "1½", 2 -> "2"
function fmtQty(n) {
  const quarters = Math.round(n * 4);
  if (Math.abs(quarters / 4 - n) > 0.01) return String(Math.round(n * 100) / 100);
  const whole = Math.floor(quarters / 4), frac = ['', '¼', '½', '¾'][quarters % 4];
  return (whole || !frac ? String(whole) : '') + frac;
}
const batchSize = b => b.batchAmount ? `${fmtQty(b.batchAmount)} ${b.batchUnit || 'gal'}` : '';
const totalGallons = list => list.reduce((n, b) => n + (b.batchAmount || 0) * (TO_GAL[b.batchUnit || 'gal'] || 0), 0);

function findBatch(kind, id) { return state[KIND[kind].list].find(b => b.id === id); }

function batchForm(kind, existing, presetRecipeId, presetName) {
  if (kind === 'salve' && (!existing || existing.brewStart)) return salveBrewForm(existing, presetRecipeId, presetName);
  const k = KIND[kind];
  const recipes = state.recipes.filter(r => r.type === kind);
  const b = existing || { name: presetName || '', liquid: '', start: today(), notes: '', recipeId: presetRecipeId || '' };
  let days = existing ? daysBetween(existing.start, existing.ready) : kind === 'tincture' ? 56 : 42; // tinctures default to 8 weeks
  if (!existing && presetRecipeId) {
    const r = state.recipes.find(x => x.id === presetRecipeId);
    if (r) { b.name = r.name; if (r.infuseDays) days = r.infuseDays; if (r.photo) b.photo = r.photo; }
  }
  const useWeeks = days % 7 === 0;

  openSheet(`
    <div class="sheet-head"><h2>${existing ? 'Edit' : 'New'} ${kind === 'tincture' ? 'tincture' : 'salve batch'}</h2>
      <button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <form id="bf" data-guard="Discard this batch? What you've typed will be lost.">
      ${recipes.length ? `<label class="field"><span>From recipe (optional)</span>
        <select name="recipeId"><option value="">— None —</option>
        ${recipes.map(r => `<option value="${r.id}" ${r.id === b.recipeId ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>Name</span><input name="name" required value="${esc(b.name)}" placeholder="${kind === 'tincture' ? 'e.g. Elderberry' : 'e.g. Calendula Salve'}"></label>
      ${photoFieldHTML(b.photo)}
      ${kind === 'tincture' ? `<div class="field" id="size-field"><span>Batch size</span>
        <div class="size-picks">${SIZE_PICKS.map(v => `<button type="button" class="chip" data-size="${v}" aria-pressed="${b.batchAmount === v && (b.batchUnit || 'gal') === 'gal'}">${fmtQty(v)} gal</button>`).join('')}</div>
        <div class="two"><input type="number" name="batchAmount" min="0" step="any" inputmode="decimal" placeholder="Other amount" value="${b.batchAmount ?? ''}">
          <select name="batchUnit">${['gal', 'qt', 'oz'].map(u => `<option value="${u}" ${(b.batchUnit || 'gal') === u ? 'selected' : ''}>${u === 'gal' ? 'gallons' : u === 'qt' ? 'quarts' : 'ounces'}</option>`).join('')}</select></div></div>` : ''}
      ${kind === 'tincture' ? '' : `<label class="field"><span>${k.liquid}</span><input name="liquid" value="${esc(b.liquid)}" placeholder="${k.liquidHint}"></label>`}
      <label class="field"><span>${kind === 'tincture' ? 'Start date' : 'Oil start date'}</span><input type="date" name="start" required value="${b.start}"></label>
      <div class="field"><span>${kind === 'tincture' ? 'Infuse for' : 'Oil infuses for'}</span>
        <div class="two"><input type="number" name="amount" min="1" max="730" required value="${useWeeks ? days / 7 : days}" inputmode="numeric">
          <select name="unit"><option value="7" ${useWeeks ? 'selected' : ''}>weeks</option><option value="1" ${useWeeks ? '' : 'selected'}>days</option></select></div></div>
      <div class="calc" id="calc"></div>
      <label class="field"><span>Notes</span><textarea name="notes" placeholder="Herb weight, ratio, where the jar is…">${esc(b.notes)}</textarea></label>
      <button class="btn block" type="submit">${existing ? 'Save changes' : (kind === 'tincture' ? 'Start infusing' : 'Start batch')}</button>
    </form>`, sheet => {
    const form = $('#bf', sheet);
    const getPhoto = bindPhotoField(sheet, b.photo);
    const calc = () => {
      const n = Number(form.amount.value) * Number(form.unit.value);
      $('#calc', sheet).textContent = form.start.value && n > 0 ? `Ready on ${fmtDate(addDays(form.start.value, n))}` : '';
    };
    form.addEventListener('input', calc);
    // Quick-pick sizes fill the amount box; typing a different amount clears the highlight.
    const markSize = () => $$('[data-size]', sheet).forEach(c => c.setAttribute('aria-pressed',
      String(Number(form.batchAmount.value) === Number(c.dataset.size) && form.batchUnit.value === 'gal')));
    $$('[data-size]', sheet).forEach(c => c.onclick = () => { form.batchAmount.value = c.dataset.size; form.batchUnit.value = 'gal'; markSize(); });
    if (form.batchAmount) { form.batchAmount.oninput = markSize; form.batchUnit.onchange = markSize; }
    form.recipeId?.addEventListener('change', () => {
      const r = state.recipes.find(x => x.id === form.recipeId.value);
      if (!r) return;
      form.name.value = r.name;
      // Use the recipe's photo, unless she already chose her own for this batch.
      if (r.photo && !getPhoto.touched() && !(existing && existing.photo)) getPhoto.set(r.photo);
      if (r.infuseDays) {
        const w = r.infuseDays % 7 === 0;
        form.amount.value = w ? r.infuseDays / 7 : r.infuseDays;
        form.unit.value = w ? '7' : '1';
      }
      calc();
    });
    calc();
    form.addEventListener('submit', e => {
      e.preventDefault();
      const n = Number(form.amount.value) * Number(form.unit.value);
      const data = {
        name: form.name.value.trim(),
        liquid: form.liquid ? form.liquid.value.trim() : (b.liquid || ''),
        start: form.start.value,
        ready: addDays(form.start.value, n),
        notes: form.notes.value.trim(),
        recipeId: form.recipeId ? form.recipeId.value : '',
        photo: getPhoto(),
      };
      if (form.batchAmount) {
        const amt = Number(form.batchAmount.value);
        data.batchAmount = amt > 0 ? amt : null;
        data.batchUnit = form.batchUnit.value;
      }
      if (existing) {
        if (existing.ready !== data.ready) existing.notifiedReady = false;
        Object.assign(existing, data);
      } else {
        state[k.list].push({ id: uid(), ...data, notifiedReady: false });
      }
      save(); closeSheet(); render(); checkReminders();
      toast(existing ? 'Saved' : `${data.name} is ${kind === 'tincture' ? 'infusing' : 'started'} — ready ${fmtDate(data.ready)}`);
    });
  });
}

// New salve batch = "Brew": the timer starts the moment she saves it.
function salveBrewForm(existing, presetRecipeId, presetName) {
  const recipes = state.recipes.filter(r => r.type === 'salve');
  const b = existing || { name: presetName || '', notes: '', recipeId: presetRecipeId || '' };
  let hours = existing?.brewHours || 9;
  if (!existing && presetRecipeId) {
    const r = state.recipes.find(x => x.id === presetRecipeId);
    if (r) { b.name = r.name; hours = r.brewHours || 9; if (r.photo) b.photo = r.photo; }
  }
  openSheet(`
    <div class="sheet-head"><h2>${existing ? 'Edit salve batch' : 'Brew a salve'}</h2>
      <button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <form id="bf" data-guard="Discard this batch? What you've typed will be lost.">
      ${recipes.length ? `<label class="field"><span>From recipe (optional)</span>
        <select name="recipeId"><option value="">— None —</option>
        ${recipes.map(r => `<option value="${r.id}" ${r.id === b.recipeId ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>Name</span><input name="name" required value="${esc(b.name)}" placeholder="e.g. Calendula Salve"></label>
      <div id="salve-recipe"></div>
      ${photoFieldHTML(b.photo)}
      <div class="field"><span>Brew time</span>
        <div class="two"><input type="number" name="hours" min="0.25" max="72" step="any" required inputmode="decimal" value="${hours}"><span class="unit-label">hours</span></div></div>
      <div class="calc" id="calc"></div>
      <label class="field"><span>Notes</span><textarea name="notes" placeholder="Anything to remember about this batch…">${esc(b.notes)}</textarea></label>
      <button class="btn block" type="submit" id="brew-go"></button>
    </form>`, sheet => {
    const form = $('#bf', sheet);
    const getPhoto = bindPhotoField(sheet, b.photo);
    const start = existing ? new Date(existing.brewStart) : null;
    const showRecipe = () => {
      const r = state.recipes.find(x => x.id === form.recipeId?.value);
      $('#salve-recipe', sheet).innerHTML = r ? salveRecipeSummary(r) : '';
    };
    const calc = () => {
      const h = Number(form.hours.value);
      const end = new Date((start || new Date()).getTime() + h * 36e5);
      $('#calc', sheet).textContent = h > 0 ? `Done ${existing ? '' : 'about '}${fmtWhen(end)}` : '';
      $('#brew-go', sheet).textContent = existing ? 'Save changes' : `Brew · start the ${h > 0 ? fmtQty(h) + '-hour ' : ''}timer`;
    };
    form.addEventListener('input', calc);
    form.recipeId?.addEventListener('change', () => {
      const r = state.recipes.find(x => x.id === form.recipeId.value);
      if (r) {
        form.name.value = r.name;
        if (r.photo && !getPhoto.touched() && !(existing && existing.photo)) getPhoto.set(r.photo);
        if (!existing) form.hours.value = r.brewHours || 9;
      }
      showRecipe(); calc();
    });
    showRecipe(); calc();
    form.addEventListener('submit', e => {
      e.preventDefault();
      const h = Number(form.hours.value) || 9;
      const begin = start || new Date();
      const end = new Date(begin.getTime() + h * 36e5);
      const data = {
        name: form.name.value.trim(), notes: form.notes.value.trim(),
        recipeId: form.recipeId ? form.recipeId.value : '', photo: getPhoto(),
        brewHours: h, brewStart: begin.toISOString(), brewEnd: end.toISOString(),
        start: iso(begin), ready: iso(end), liquid: '',
      };
      if (existing) {
        if (existing.brewEnd !== data.brewEnd) existing.notifiedReady = false;
        Object.assign(existing, data);
      } else {
        state.salves.push({ id: uid(), ...data, notifiedReady: false });
      }
      save(); closeSheet(); render(); checkReminders();
      toast(existing ? 'Saved' : `${data.name} is brewing. Done ${fmtWhen(end)}.`);
    });
  });
}

// "Olive oil 2 cups · Beeswax 2 oz · Calendula 1 part" box for the brew / finish forms.
function salveRecipeSummary(r) {
  const sp = salveParts(r);
  const line = (label, list) => list.length ? `<div><small>${label}</small> ${list.map(x => `${esc(x.name)}${x.amount !== '' && x.amount != null ? ` <b>${fmtAmt(x.amount, x.unit)}</b>` : ''}`).join(' · ')}</div>` : '';
  return `<div class="salve-sum">${line('Oils', sp.oils)}${line('Butters', sp.butters)}${sp.wax.amount !== '' && sp.wax.amount != null ? `<div><small>Beeswax</small> <b>${fmtAmt(sp.wax.amount, sp.wax.unit)}</b></div>` : ''}${line('Herbs', sp.herbs)}${line('Other', sp.misc)}</div>`;
}

function batchDetail(kind, id) {
  const k = KIND[kind];
  const b = findBatch(kind, id);
  if (!b) return;
  const info = batchInfo(b);
  const recipe = state.recipes.find(r => r.id === b.recipeId);
  openSheet(`
    <div class="sheet-head"><h2>${esc(b.name)}</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <div class="detail-bottle">
      ${picFor(b, 800) ? `<img class="detail-photo" src="${picFor(b, 800)}" alt="">` : kind === 'tincture' ? bottleArt(info.pct) : tinArt()}
      <div>
        <div class="big-left" ${info.brew ? `data-brew-left="${b.id}"` : ''}>${leftText(info)}</div>
        <div class="progress"><div class="bar ${info.ready ? 'ready' : ''}"><i style="width:${info.pct}%" ${info.brew ? `data-brew-bar="${b.id}"` : ''}></i></div><span class="pct" ${info.brew ? `data-brew-pct="${b.id}"` : ''}>${info.pct}%</span></div>
        ${info.ready ? `<span class="badge ready">${ICONS.jar}${k.readyLabel}</span>` : ''}
      </div>
    </div>
    <dl class="kv">
      ${info.brew ? `<dt>Brew started</dt><dd>${fmtWhen(b.brewStart)}</dd>
      <dt>Done</dt><dd>${fmtWhen(b.brewEnd)}</dd>
      <dt>Brew time</dt><dd>${fmtQty(b.brewHours || 9)} hours</dd>` : `<dt>${k.started}</dt><dd>${fmtDate(b.start)}</dd>
      <dt>Ready</dt><dd>${fmtDate(b.ready)}</dd>
      <dt>Steep time</dt><dd>${fmtDuration(info.total)}</dd>`}
      ${kind === 'tincture' ? `<dt>Batch size</dt><dd>${batchSize(b) || (canEdit(k.list) ? '<button class="linkbtn" data-add-size>Add batch size</button>' : 'Not set')}</dd>` : ''}
      ${b.liquid && kind !== 'tincture' ? `<dt>${k.liquid}</dt><dd>${esc(b.liquid)}</dd>` : ''}
      ${recipe ? `<dt>Recipe</dt><dd>${esc(recipe.name)}</dd>` : ''}
    </dl>
    ${kind === 'salve' && recipe ? salveRecipeSummary(recipe) : ''}
    ${b.notes ? `<div class="note-box">${esc(b.notes)}</div>` : ''}
    ${canEdit(k.list) ? `<button class="btn block ${info.ready ? '' : 'ghost'}" data-finish style="margin-top:14px">${ICONS.jar}${k.finishBtn}</button>
    <div class="btnrow">
      <button class="btn ghost" data-edit>Edit</button>
      <button class="btn danger" data-delete>Delete</button>
    </div>` : ''}`, sheet => {
    if (!canEdit(k.list)) return;
    $('[data-edit]', sheet).onclick = () => batchForm(kind, b);
    const addSize = $('[data-add-size]', sheet);
    if (addSize) addSize.onclick = () => { batchForm(kind, b); setTimeout(() => $('#size-field')?.scrollIntoView({ block: 'center' }), 50); };
    $('[data-finish]', sheet).onclick = () => finishForm(kind, b);
    $('[data-delete]', sheet).onclick = () => {
      if (!confirm(`Delete "${b.name}"? This can't be undone.`)) return;
      state[k.list] = state[k.list].filter(x => x.id !== b.id);
      delete state.shaken[b.id];
      save(); closeSheet(); render();
    };
  });
}

// Strain a tincture / pour a salve: the batch leaves the tracker and is logged as finished.
/* ---------- Bottled / Labeled checks on finished batches ---------- */

const bottledWord = type => type === 'salve' ? 'Tinned' : 'Bottled';
const shortDate = d => parseDate(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const needsBottling = i => !i.bottled;
const needsLabel = i => !!i.bottled && !i.labeled; // labels go on once it's bottled
const isComplete = i => !!i.bottled && !!i.labeled;
// Tinctures, salves and teas wait in their own tab until bottled and labeled; then they're Finished.
const TAB_FOR_TYPE = { tincture: 'infusing', salve: 'salves', tea: 'teas' };
const stillToFinish = type => state.inventory.filter(i => i.type === type && !isComplete(i))
  .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
const inFinished = i => isComplete(i) || !TAB_FOR_TYPE[i.type];

// A strained/poured/blended batch card, with its Bottled and Labeled buttons.
function finishedCard(i) {
  return `<div class="card" data-open-item="${i.id}" role="button" tabindex="0">
    <div class="thumb">${picFor(i) ? `<img class="photo portrait" src="${picFor(i)}" alt="" loading="lazy">` : inventoryArt(i.type)}</div>
    <div><h3>${esc(i.name)}</h3>
      <p class="meta">${i.type === 'salve' ? 'Poured' : i.type === 'tea' ? 'Blended' : i.type === 'tincture' ? 'Strained' : 'Made'} ${fmtDate(i.date)}${i.started ? `<br>Started ${fmtDate(i.started)}` : ''}${batchSize(i) ? `<br>From a ${batchSize(i)} batch` : ''}</p>
      ${i.size ? `<span class="tag">${esc(i.size)}</span>` : ''}</div>
    ${i.qty != null ? `<div class="made"><b>${i.qty}</b><small>made</small></div>` : `<span class="chev">${ICONS.chev}</span>`}
    ${checkChips(i)}
  </div>`;
}

// The "Bottling & labeling" section shown in the Tinctures, Salves and Teas tabs.
function toFinishSection(type) {
  const list = stillToFinish(type);
  if (!list.length) return '';
  return `<h2 class="section-h to-finish-h">${type === 'salve' ? 'Tinning' : 'Bottling'} &amp; labeling <span class="count">${list.length}</span></h2>
    <p class="fineprint to-finish-note">Check off <b>${bottledWord(type)}</b> and <b>Labeled</b>. Once both are done, it moves to Finished.</p>
    <div class="list">${list.map(finishedCard).join('')}</div>`;
}

// The two checkboxes used in the finish/add/edit forms.
function checkFields(i = {}, type = i.type) {
  return `<div class="field"><span>Progress</span><div class="checkrow">
    <label class="check"><input type="checkbox" name="bottled" ${i.bottled ? 'checked' : ''}> ${bottledWord(type)}</label>
    <label class="check"><input type="checkbox" name="labeled" ${i.labeled ? 'checked' : ''}> Labeled</label>
  </div></div>`;
}
// Keeps the original date when a box stays checked; today's date when newly checked.
const checkValue = (checked, prev) => checked ? (prev || today()) : null;

// The two tap-to-check buttons on a finished card.
function checkChips(i) {
  const chip = (field, label) => {
    const d = i[field];
    return `<button class="check-chip ${d ? 'done' : ''}" data-check="${field}" data-id="${i.id}" aria-pressed="${!!d}" ${canEdit('inventory') ? '' : 'disabled'}>
      ${d ? `✓ ${label} <small>${shortDate(d)}</small>` : `○ ${label}`}</button>`;
  };
  return `<div class="wide checks">${chip('bottled', bottledWord(i.type))}${chip('labeled', 'Labeled')}</div>`;
}

function finishForm(kind, b) {
  const isT = kind === 'tincture';
  openSheet(`
    <div class="sheet-head"><h2>${isT ? 'Strain & bottle' : 'Finish salve'}</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    ${!isT && state.recipes.find(r => r.id === b.recipeId) ? `<p class="fineprint" style="text-align:left;margin:0 0 6px">Add the beeswax and pour:</p>${salveRecipeSummary(state.recipes.find(r => r.id === b.recipeId))}` : ''}
    <p class="fineprint" style="text-align:left;margin:0 0 12px"><b>${esc(b.name)}</b> stays in this tab until it's ${isT ? 'bottled' : 'tinned'} and labeled, then moves to Finished.</p>
    <form id="ff">
      <label class="field"><span>Name</span><input name="name" required value="${esc(b.name)}"></label>
      <div class="two">
        <label class="field"><span>How many made</span><input type="number" name="qty" min="0" inputmode="numeric" placeholder="e.g. 32"></label>
        <label class="field"><span>Size</span><input name="size" placeholder="${isT ? 'e.g. 2 oz bottles' : 'e.g. 2 oz tins'}"></label>
      </div>
      <label class="field"><span>${isT ? 'Strained on' : 'Poured on'}</span><input type="date" name="date" required value="${today()}"></label>
      ${checkFields({}, kind)}
      <button class="btn block" type="submit">Mark as finished</button>
    </form>`, sheet => {
    $('#ff', sheet).addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target;
      state.inventory.push({
        id: uid(), type: kind, name: f.name.value.trim(), size: f.size.value.trim(),
        qty: f.qty.value === '' ? null : Math.max(0, Number(f.qty.value)), date: f.date.value,
        started: b.start, notes: b.notes || '',
        batchAmount: b.batchAmount || null, batchUnit: b.batchUnit || null, photo: b.photo || '',
        bottled: checkValue(f.bottled.checked), labeled: checkValue(f.labeled.checked),
      });
      const list = KIND[kind].list;
      state[list] = state[list].filter(x => x.id !== b.id);
      delete state.shaken[b.id];
      save(); closeSheet(); render();
      const done = f.bottled.checked && f.labeled.checked;
      toast(done ? `${f.name.value.trim()} moved to Finished` : isT ? `${f.name.value.trim()} strained. Bottle and label it below to finish.` : `${f.name.value.trim()} poured. Tin and label it below to finish.`);
    });
  });
}

/* ================= Finished ================= */

const OIL_UNITS = [['cups', 'cups'], ['oz', 'oz'], ['g', 'grams']];
const WAX_UNITS = [['oz', 'oz'], ['g', 'grams']];
const HERB_UNITS = [['parts', 'parts'], ['g', 'grams']];
const BUTTER_UNITS = OIL_UNITS;
const MISC_UNITS = [['tsp', 'tsp'], ['tbsp', 'tbsp'], ['cups', 'cups']];
// The repeatable rows on a salve recipe: [key, box id, units, "Add …" label, placeholder]
const SALVE_GROUPS = {
  oil: ['oils', OIL_UNITS, 'Add oil', 'e.g. Olive oil'],
  butter: ['butters', BUTTER_UNITS, 'Add butter', 'e.g. Shea butter'],
  herb: ['herbs', HERB_UNITS, 'Add herb', 'e.g. Calendula'],
  misc: ['misc', MISC_UNITS, 'Add other ingredient', 'e.g. Vitamin E'],
};
// 2, 'cups' -> "2 cups"; 1, 'parts' -> "1 part"; 28, 'g' -> "28 g"
function fmtAmt(a, unit) {
  if (a === '' || a == null) return '';
  const n = Number(a), one = n > 0 && n <= 1;
  const u = unit === 'g' ? 'g' : unit === 'parts' ? (one ? 'part' : 'parts') : unit === 'cups' ? (one ? 'cup' : 'cups') : unit || '';
  return `${fmtQty(n)} ${u}`.trim();
}
// A salve recipe's oils / beeswax / herbs. Older salve recipes kept one ingredient list: sort it.
function salveParts(r) {
  if (r.oils || r.herbs || r.wax) return { oils: r.oils || [], butters: r.butters || [], wax: r.wax || { amount: '', unit: 'oz' }, herbs: r.herbs || [], misc: r.misc || [], brewHours: r.brewHours || 9 };
  const oils = [], herbs = [], butters = [];
  let wax = { amount: '', unit: 'oz' };
  for (const i of r.ingredients || []) {
    const m = String(i.amount || '').match(/^\s*(\d+(?:\.\d+)?)\s*([a-z]*)/i);
    const amount = m ? Number(m[1]) : '', u = (m?.[2] || '').toLowerCase();
    if (/wax/i.test(i.name)) wax = { amount, unit: u.startsWith('g') ? 'g' : 'oz' };
    else if (/butter/i.test(i.name)) butters.push({ name: i.name, amount, unit: u.startsWith('cup') ? 'cups' : u.startsWith('g') ? 'g' : 'oz' });
    else if (/\boil\b|tallow|lard|lanolin/i.test(i.name)) oils.push({ name: i.name, amount, unit: u.startsWith('cup') ? 'cups' : u.startsWith('g') ? 'g' : 'oz' });
    else herbs.push({ name: i.name, amount, unit: u.startsWith('g') ? 'g' : 'parts' });
  }
  return { oils, butters, wax, herbs, misc: [], brewHours: r.brewHours || 9 };
}
function qtyRow(group, units, i = {}) {
  return `<div class="qrow"><input placeholder="${SALVE_GROUPS[group][3]}" value="${esc(i.name || '')}" data-q="name" list="ing-names" aria-label="Ingredient">
    <input type="number" step="any" min="0" inputmode="decimal" placeholder="Amt" value="${i.amount ?? ''}" data-q="amount" aria-label="Amount">
    <select data-q="unit" aria-label="Unit">${units.map(([v, l]) => `<option value="${v}" ${(i.unit || units[0][0]) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <button type="button" class="iconbtn" data-rm aria-label="Remove">${ICONS.close}</button></div>`;
}

const TYPE_LABEL = { tincture: 'Tincture', salve: 'Salve', tea: 'Tea', other: 'Other' };

function viewInventory() {
  const q = ui.search.inventory.toLowerCase();
  const f = ui.filters.inventory;
  const items = state.inventory
    .filter(inFinished)
    .filter(i => (f === 'all' || i.type === f) && (!q || i.name.toLowerCase().includes(q)))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.name.localeCompare(b.name));
  const head = `<div class="backbar phone-only"><button class="iconbtn" data-go="home" aria-label="Back to home">${ICONS.back}</button></div>` + pageHead(`<span style="color:var(--forest)">${ICONS.shelf}</span>`, 'Finished', 'A record of every batch you\'ve made.', 'add-item');

  if (!state.inventory.some(inFinished)) {
    return head + emptyState('Nothing finished yet', 'Batches land here once they\'re bottled and labeled: what you made, how many, and when. Until then they wait in their own tab.', 'add-item', 'Add a finished batch');
  }
  return head + `
    <div class="searchrow">
      <label class="search">${ICONS.search}<input type="search" id="inv-q" placeholder="Search finished…" value="${esc(ui.search.inventory)}" aria-label="Search finished batches"></label>
      <select id="inv-type" aria-label="Type">
        ${[['all', 'All Types'], ['tincture', 'Tinctures'], ['salve', 'Salves'], ['tea', 'Teas'], ['other', 'Other']].map(([v, l]) => `<option value="${v}" ${f === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
    </div>
    <div class="list">${items.map(finishedCard).join('') || '<p class="fineprint">No matches.</p>'}</div>`;
}

function itemForm(existing, preset = {}) {
  const i = existing || { name: '', type: 'tincture', size: '', qty: null, date: today(), started: '', notes: '', ...preset };
  openSheet(`
    <div class="sheet-head"><h2>${!canEdit('inventory') ? 'Finished batch' : existing ? 'Edit finished batch' : 'Add finished batch'}</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <form id="if">
      <label class="field"><span>Name</span><input name="name" required value="${esc(i.name)}"></label>
      ${photoFieldHTML(i.photo)}
      <div class="two">
        <label class="field"><span>Type</span><select name="type">${Object.entries(TYPE_LABEL).map(([v, l]) => `<option value="${v}" ${i.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>How many made</span><input type="number" name="qty" min="0" value="${i.qty ?? ''}" inputmode="numeric" placeholder="Optional"></label>
      </div>
      <label class="field"><span>Size</span><input name="size" value="${esc(i.size)}" placeholder="e.g. 2 oz bottles"></label>
      <div class="two">
        <label class="field"><span>Started</span><input type="date" name="started" value="${i.started || ''}"></label>
        <label class="field"><span>Finished</span><input type="date" name="date" required value="${i.date}"></label>
      </div>
      ${checkFields(i)}
      <label class="field"><span>Notes</span><textarea name="notes">${esc(i.notes)}</textarea></label>
      <button class="btn block" type="submit">${existing ? 'Save changes' : 'Add to Finished'}</button>
      ${existing ? '<button class="btn danger block" type="button" data-delete style="margin-top:10px">Delete</button>' : ''}
    </form>`, sheet => {
    const form = $('#if', sheet);
    const getPhoto = canEdit('inventory') ? bindPhotoField(sheet, i.photo) : () => i.photo;
    if (!canEdit('inventory')) { // viewers can look but not change
      $$('input, select, textarea', form).forEach(el => { el.disabled = true; });
      $$('button', form).forEach(el => el.remove());
      return;
    }
    form.addEventListener('submit', e => {
      e.preventDefault();
      const data = {
        name: form.name.value.trim(), type: form.type.value,
        qty: form.qty.value === '' ? null : Math.max(0, Number(form.qty.value)),
        size: form.size.value.trim(), started: form.started.value, date: form.date.value, notes: form.notes.value.trim(),
        bottled: checkValue(form.bottled.checked, i.bottled), labeled: checkValue(form.labeled.checked, i.labeled),
        photo: getPhoto(),
      };
      if (existing) Object.assign(existing, data); else state.inventory.push({ id: uid(), ...data });
      save(); closeSheet(); render();
    });
    const del = $('[data-delete]', sheet);
    if (del) del.onclick = () => {
      if (!confirm(`Delete "${i.name}" from Finished?`)) return;
      state.inventory = state.inventory.filter(x => x.id !== i.id);
      save(); closeSheet(); render();
    };
  });
}

/* ================= Recipes ================= */

function viewRecipes() {
  const q = ui.search.recipes.toLowerCase();
  const f = ui.filters.recipes;
  const head = pageHead(`<span style="color:var(--forest)">${ICONS.book}</span>`, 'Recipes', 'Your collection of herbal recipes.', 'add-recipe');
  if (!state.recipes.length) {
    return head + emptyState('Your recipe book is blank', 'Write down your formulas: ingredients, ratios, steps and steep times. Then start a batch straight from a recipe.', 'add-recipe', 'Add a recipe');
  }
  const items = state.recipes
    .filter(r => (f === 'all' || r.type === f) && (!q || [r.name, r.description, ...r.ingredients.map(i => i.name)].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
  return head + `
    <button class="ing-link" data-go="ingredients"><span>${ICONS.leaf}</span><span><b>Ingredients &amp; suppliers</b><small>${plural(state.ingredients.length, 'ingredient')} · where to order, and when you last did</small></span>${ICONS.chev}</button>
    <div class="searchrow"><label class="search">${ICONS.search}<input type="search" id="rec-q" placeholder="Search recipes or herbs…" value="${esc(ui.search.recipes)}" aria-label="Search recipes"></label></div>
    ${chips('recipes', [['all', 'All'], ['tincture', 'Tinctures'], ['salve', 'Salves'], ['tea', 'Teas'], ['other', 'Other']])}
    <div class="list">${items.map(recipeCard).join('') || '<p class="fineprint">No matches.</p>'}</div>`;
}

/* ---------- Ingredients, suppliers, orders ---------- */

const ING_KINDS = [['herb', 'Herb'], ['oil', 'Oil'], ['wax', 'Wax'], ['base', 'Alcohol / base'], ['supply', 'Supply'], ['other', 'Other']];
const ORDER_UNITS = ['oz', 'lb', 'g', 'kg', 'fl oz', 'gal', 'cups', 'each'];
const ingId = name => 'ing-' + name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function guessKind(name) {
  if (/wax/i.test(name)) return 'wax';
  if (/\boil\b|butter|tallow|lanolin/i.test(name)) return 'oil';
  if (/alcohol|vodka|brandy|everclear|grain|glycerin|vinegar|menstruum/i.test(name)) return 'base';
  if (/\b(bottles?|jars?|tins?|labels?|droppers?|caps?|lids?|bags?|boxes?|pouches?)\b/i.test(name)) return 'supply';
  return 'herb';
}
// Adds names that aren't on the list yet (ids come from the name, so two phones agree). Returns how many.
function addIngredientNames(names, quiet) {
  if (!canEdit('ingredients')) return 0;
  let n = 0;
  for (const raw of names) {
    const name = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 80) continue;
    if (state.ingredients.some(i => sameName(i.name, name) || i.id === ingId(name))) continue;
    state.ingredients.push({ id: ingId(name), name, kind: guessKind(name), notes: '', suppliers: [], orders: [] });
    n++;
  }
  if (n) { save(); if (!quiet) toast(`Added ${plural(n, 'new ingredient')} to your list.`); }
  return n;
}
const ingRecipes = ing => state.recipes.filter(r => r.ingredients.some(i => sameName(i.name, ing.name)));
const sortedOrders = ing => [...(ing.orders || [])].sort((a, b) => b.date.localeCompare(a.date));
// { last, every (days), next } from the order history
function orderPace(ing) {
  const o = sortedOrders(ing);
  if (!o.length) return null;
  const last = o[0].date;
  if (o.length < 2) return { last };
  const every = Math.round(daysBetween(o[o.length - 1].date, last) / (o.length - 1));
  return { last, every, next: every > 0 ? addDays(last, every) : null };
}
function paceText(p) {
  if (!p) return 'Never ordered';
  const ago = daysBetween(p.last, today());
  let s = `Last ordered ${ago <= 0 ? 'today' : ago === 1 ? 'yesterday' : ago < 60 ? ago + ' days ago' : fmtDate(p.last)}`;
  if (p.every) s += ` · usually every ${p.every < 14 ? plural(p.every, 'day') : '~' + plural(Math.round(p.every / 7), 'week')}`;
  return s;
}
const money = n => n === '' || n == null ? '' : '$' + Number(n).toFixed(2);

function viewIngredients() {
  const q = ui.search.ing.toLowerCase(), f = ui.filters.ing;
  const head = `<div class="backbar"><button class="iconbtn" data-go="recipes" aria-label="Back to recipes">${ICONS.back}</button></div>`
    + pageHead(`<span style="color:var(--forest)">${ICONS.leaf}</span>`, 'Ingredients', 'Your master list: suppliers, and when you order.', 'add-ingredient');
  if (!state.ingredients.length) return head + emptyState('No ingredients yet', 'Add herbs, oils, beeswax and supplies, with where you buy them. Names you type into recipes are added here too.', 'add-ingredient', 'Add an ingredient');
  const items = state.ingredients
    .filter(i => (f === 'all' || i.kind === f) && (!q || [i.name, i.notes, ...(i.suppliers || []).map(s => s.name)].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const kinds = ING_KINDS.filter(([k]) => state.ingredients.some(i => i.kind === k));
  return head + `
    <div class="searchrow"><label class="search">${ICONS.search}<input type="search" id="ing-q" placeholder="Search ingredients or suppliers…" value="${esc(ui.search.ing)}" aria-label="Search ingredients"></label></div>
    ${kinds.length > 1 ? chips('ing', [['all', 'All'], ...kinds]) : ''}
    <div class="list ing-list">${items.map(ingCard).join('') || '<p class="fineprint">No matches.</p>'}</div>`;
}
function ingCard(i) {
  const p = orderPace(i), n = ingRecipes(i).length, due = p?.next && p.next <= today();
  return `<button class="card ing-card" data-open-ing="${esc(i.id)}">
    <div class="ing-main"><b>${esc(i.name)}</b>
      <small>${esc(paceText(p))}${due ? ' · <span class="due">due?</span>' : ''}</small>
      <small>${(i.suppliers || []).length ? esc(i.suppliers.map(s => s.name).join(', ')) : '<i>No supplier yet</i>'}${n ? ` · in ${plural(n, 'recipe')}` : ''}</small></div>
    <span class="tag">${(ING_KINDS.find(k => k[0] === i.kind) || ING_KINDS[5])[1]}</span></button>`;
}

function ingredientDetail(id) {
  const i = state.ingredients.find(x => x.id === id);
  if (!i) return;
  const edit = canEdit('ingredients'), p = orderPace(i), used = ingRecipes(i);
  const link = s => { try { const u = new URL(/^https?:/i.test(s.url) ? s.url : 'https://' + s.url); return u.protocol.startsWith('http') ? u.href : ''; } catch (e) { return ''; } };
  openSheet(`
    <div class="sheet-head"><h2>${esc(i.name)}</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <p class="fineprint" style="text-align:left;margin:0 0 12px">${esc(paceText(p))}${p?.next ? ` · next around ${fmtDate(p.next)}` : ''}</p>
    <h3 class="mini-h">Suppliers</h3>
    ${(i.suppliers || []).length ? `<ul class="sup-list">${i.suppliers.map(s => `<li><b>${esc(s.name)}</b>${s.url && link(s) ? ` <a href="${esc(link(s))}" target="_blank" rel="noopener noreferrer">Open site ↗</a>` : ''}${s.notes ? `<small>${esc(s.notes)}</small>` : ''}</li>`).join('')}</ul>` : '<p class="fineprint" style="text-align:left">None yet. Tap Edit to add where you buy it.</p>'}
    <h3 class="mini-h">Orders</h3>
    ${(i.orders || []).length ? `<ul class="ord-list">${sortedOrders(i).map(o => `<li><div><b>${fmtDate(o.date)}</b> ${esc([o.amount !== '' && o.amount != null ? `${fmtQty(o.amount)} ${o.unit}` : '', o.supplier].filter(Boolean).join(' · '))}
        ${o.notes ? `<small>${esc(o.notes)}</small>` : ''}</div><span>${money(o.cost)}</span>
        ${edit ? `<button type="button" class="iconbtn" data-del-order="${esc(o.id)}" aria-label="Delete this order">${ICONS.close}</button>` : ''}</li>`).join('')}</ul>` : '<p class="fineprint" style="text-align:left">No orders logged yet.</p>'}
    ${used.length ? `<h3 class="mini-h">Used in</h3><p class="used-in">${used.map(r => esc(r.name)).join(', ')}</p>` : ''}
    ${i.notes ? `<div class="note-box">${esc(i.notes)}</div>` : ''}
    ${edit ? `<button class="btn block" data-log-order>${ICONS.plus}Log an order</button>
      <button class="btn block ghost" data-edit-ing>Edit ingredient &amp; suppliers</button>` : ''}`, sheet => {
    sheet.addEventListener('click', e => {
      if (e.target.closest('[data-log-order]')) return orderForm(i);
      if (e.target.closest('[data-edit-ing]')) return ingredientForm(i);
      const d = e.target.closest('[data-del-order]');
      if (d && confirm('Delete this order from the history?')) {
        i.orders = i.orders.filter(o => o.id !== d.dataset.delOrder);
        save(); render(); ingredientDetail(i.id);
      }
    });
  });
}

function supRow(s = {}) {
  return `<div class="sup-row" data-sid="${esc(s.id || uid())}"><input placeholder="Supplier, e.g. Mountain Rose Herbs" value="${esc(s.name || '')}" data-s="name" list="sup-names" aria-label="Supplier name">
    <input placeholder="Website (optional)" value="${esc(s.url || '')}" data-s="url" inputmode="url" autocapitalize="off" aria-label="Website">
    <button type="button" class="iconbtn" data-rm aria-label="Remove supplier">${ICONS.close}</button></div>`;
}
const allSuppliers = () => [...new Set(state.ingredients.flatMap(i => (i.suppliers || []).map(s => s.name)).filter(Boolean))].sort();

function ingredientForm(existing) {
  const i = existing || { name: '', kind: 'herb', notes: '', suppliers: [], orders: [] };
  openSheet(`
    <div class="sheet-head"><h2>${existing ? 'Edit ingredient' : 'New ingredient'}</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <form id="igf" data-guard="Discard your changes to this ingredient?">
      <label class="field"><span>Name</span><input name="name" required value="${esc(i.name)}" placeholder="e.g. Calendula flowers"></label>
      <label class="field"><span>Type</span><select name="kind">${ING_KINDS.map(([v, l]) => `<option value="${v}" ${i.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="field"><span>Suppliers</span><div id="sups">${(i.suppliers.length ? i.suppliers : [{}]).map(supRow).join('')}</div>
        <button type="button" class="btn ghost" data-add-sup>${ICONS.plus}Add supplier</button></div>
      <datalist id="sup-names">${allSuppliers().map(s => `<option value="${esc(s)}"></option>`).join('')}</datalist>
      <label class="field"><span>Notes</span><textarea name="notes" placeholder="Grade, cut, organic, how much you usually buy…">${esc(i.notes)}</textarea></label>
      <button class="btn block" type="submit">${existing ? 'Save' : 'Add ingredient'}</button>
      ${existing ? '<button type="button" class="btn block ghost danger" data-delete>Delete ingredient</button>' : ''}
    </form>`, sheet => {
    const form = $('#igf', sheet);
    sheet.addEventListener('click', e => {
      if (e.target.closest('[data-add-sup]')) { $('#sups', sheet).insertAdjacentHTML('beforeend', supRow()); $('#sups', sheet).lastElementChild.querySelector('input').focus(); }
      const rm = e.target.closest('.sup-row [data-rm]');
      if (rm) { rm.parentElement.remove(); sheet.dataset.dirty = '1'; }
    });
    form.addEventListener('submit', e => {
      e.preventDefault();
      const name = form.name.value.trim();
      const clash = state.ingredients.find(x => x !== existing && sameName(x.name, name));
      if (clash) { toast(`${clash.name} is already on the list.`); return; }
      const data = {
        name, kind: form.kind.value, notes: form.notes.value.trim(),
        suppliers: $$('.sup-row', sheet).map(row => ({ id: row.dataset.sid, name: $('[data-s=name]', row).value.trim(), url: $('[data-s=url]', row).value.trim() })).filter(s => s.name),
      };
      if (existing) Object.assign(existing, data);
      else state.ingredients.push({ id: state.ingredients.some(x => x.id === ingId(name)) ? 'ing-' + uid() : ingId(name), ...data, orders: [] });
      save(); closeSheet(); render();
      toast(existing ? 'Saved' : `${name} added`);
    });
    const del = $('[data-delete]', sheet);
    if (del) del.onclick = () => {
      if (!confirm(`Delete ${i.name} and its order history?`)) return;
      state.ingredients = state.ingredients.filter(x => x !== existing);
      save(); closeSheet(); render();
    };
  });
}

function orderForm(ing) {
  const last = sortedOrders(ing)[0] || {};
  const sups = [...new Set([...(ing.suppliers || []).map(s => s.name), ...allSuppliers()])];
  openSheet(`
    <div class="sheet-head"><h2>Log an order</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <p class="fineprint" style="text-align:left;margin:0 0 12px"><b>${esc(ing.name)}</b></p>
    <form id="of" data-guard="Discard this order?">
      <label class="field"><span>Date ordered</span><input type="date" name="date" required value="${today()}"></label>
      <label class="field"><span>Supplier</span><input name="supplier" list="ord-sups" value="${esc(last.supplier || ing.suppliers?.[0]?.name || '')}" placeholder="Where from"></label>
      <datalist id="ord-sups">${sups.map(s => `<option value="${esc(s)}"></option>`).join('')}</datalist>
      <div class="field"><span>Amount</span><div class="two"><input type="number" name="amount" step="any" min="0" inputmode="decimal" value="${last.amount ?? ''}" placeholder="e.g. 1">
        <select name="unit">${ORDER_UNITS.map(u => `<option ${(last.unit || 'lb') === u ? 'selected' : ''}>${u}</option>`).join('')}</select></div></div>
      <label class="field"><span>Cost (optional)</span><input type="number" name="cost" step="0.01" min="0" inputmode="decimal" placeholder="$"></label>
      <label class="field"><span>Notes</span><input name="notes" placeholder="Order #, lot, anything to remember"></label>
      <button class="btn block" type="submit">Save order</button>
    </form>`, sheet => {
    const form = $('#of', sheet);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const supplier = form.supplier.value.trim();
      ing.orders = [...(ing.orders || []), {
        id: uid(), date: form.date.value, supplier,
        amount: form.amount.value === '' ? '' : Number(form.amount.value), unit: form.unit.value,
        cost: form.cost.value === '' ? '' : Number(form.cost.value), notes: form.notes.value.trim(),
      }];
      // A new supplier typed here joins the ingredient's supplier list.
      if (supplier && !(ing.suppliers || []).some(s => sameName(s.name, supplier))) ing.suppliers = [...(ing.suppliers || []), { id: uid(), name: supplier, url: '' }];
      save(); closeSheet(); render(); ingredientDetail(ing.id);
      toast(`Order logged for ${ing.name}`);
    });
  });
}

// "Shopify: Settle (calming drops for dogs) · 7 in stock", or a quiet "Not linked to Shopify".
function shopLinkLine(r) {
  if (!shop.products.length) return '';
  const linked = shop.products.filter(p => p.match_name && !p.ignored && sameName(p.match_name, r.name));
  if (!linked.length) return '<p class="shop-link none">Not linked to Shopify</p>';
  return linked.map(p => `<p class="shop-link ${p.available <= p.low_at ? 'low' : ''}"><span>Shopify:</span> ${esc(p.title)} · <b>${p.available}</b> in stock</p>`).join('');
}

function recipeCard(r) {
  return `<button class="card" data-open-recipe="${r.id}">
    <div class="thumb">${picFor(r) ? `<img class="photo" src="${picFor(r)}" alt="" loading="lazy">` : r.type === 'tea' ? teaArt() : sprigArt(r.name)}</div>
    <div><h3>${esc(r.name)}</h3><span class="tag">${TYPE_LABEL[r.type]}</span>
      <p class="meta">${esc(r.description || r.ingredients.map(i => i.name).filter(Boolean).join(', '))}</p>
      ${shopLinkLine(r)}</div>
    <span class="chev">${ICONS.chev}</span>
  </button>`;
}

/* ---------- Trending (Shopify sales) ---------- */

// Sales per product for 7 / 30 / 90 days, from shop_trending() (units, the period before, a daily
// series, and the recent pace used for the sell-out estimate). Cached per period on this device.
const TREND_KEY = 'mtws-trend-v1';
let trend = (() => { try { return JSON.parse(localStorage.getItem(TREND_KEY)) || {}; } catch (e) { return {}; } })();
let trendLoading = null;
async function loadTrending(days) {
  if (!sb || !session || !member) return;
  if (trendLoading === days) return;
  trendLoading = days;
  try {
    const { data, error } = await sb.rpc('shop_trending', { p_days: days, p_today: today() });
    if (error) throw error;
    trend[days] = { at: Date.now(), rows: data };
    try { localStorage.setItem(TREND_KEY, JSON.stringify(trend)); } catch (e) { /* cache only */ }
    if (ui.tab === 'trending' && !$('#sheet-root').firstChild) render();
    else if (ui.tab === 'home' && !$('#sheet-root').firstChild) render();
  } catch (e) { /* offline: keep what we had */ }
  finally { trendLoading = null; }
}
const trendFresh = days => trend[days] && Date.now() - trend[days].at < 10 * 60 * 1000;

// "Papa Hops (hops tincture to settle down)" → "Papa Hops"
const shortTitle = t => String(t || '').replace(/\s*[([].*$/, '').trim() || t;

// Days until it sells out at the recent pace, or null if it isn't selling.
function sellOut(p, r) {
  if (!r || !(r.per_day > 0)) return null;
  if (p.available <= 0) return { soldOut: true };
  const days = Math.round(p.available / r.per_day);
  const when = new Date(); when.setDate(when.getDate() + days);
  return { days, when };
}
function sellOutText(s) {
  if (!s) return '';
  if (s.soldOut) return 'Sold out';
  if (s.days > 365) return 'Sells out: over a year';
  const span = s.days < 14 ? (s.days <= 1 ? 'about a day' : `${s.days} days`) : `${Math.round(s.days / 7)} weeks`;
  return `Sells out ~${s.when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} (${span})`;
}

// Little line chart; 90 days are grouped by week so it isn't a comb.
function sparkline(series, w = 84, h = 26) {
  let pts = series || [];
  if (pts.length > 45) { const wk = []; for (let i = 0; i < pts.length; i += 7) wk.push(pts.slice(i, i + 7).reduce((a, b) => a + b, 0)); pts = wk; }
  if (pts.length < 2) return '';
  const max = Math.max(1, ...pts);
  const xy = pts.map((v, i) => `${(i / (pts.length - 1) * (w - 2) + 1).toFixed(1)},${(h - 2 - v / max * (h - 4)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${xy}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

function changeBadge(r) {
  if (!r.prev_units && r.units) return '<span class="chg up">New</span>';
  if (!r.prev_units) return '';
  const pct = Math.round((r.units - r.prev_units) / r.prev_units * 100);
  if (Math.abs(pct) < 5) return '<span class="chg flat">steady</span>';
  return `<span class="chg ${pct > 0 ? 'up' : 'down'}">${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}%</span>`;
}

// Sales rows joined to physical products she sells.
function trendRows(days) {
  const rows = trend[days]?.rows || [];
  const byId = new Map(rows.map(r => [r.product_id, r]));
  return shop.products.filter(p => p.physical !== false).map(p => ({ p, r: byId.get(p.product_id) || { units: 0, prev_units: 0, series: [], per_day: 0 } }));
}

function trendRow({ p, r }, rank) {
  const img = p.image ? (() => { try { const u = new URL(p.image); u.searchParams.set('width', 120); return u.href; } catch (e) { return ''; } })() : '';
  const so = sellOutText(sellOut(p, r));
  return `<div class="tr-row">
    ${rank ? `<span class="tr-rank">${rank}</span>` : ''}
    <span class="tr-img">${img ? `<img src="${img}" alt="" loading="lazy">` : ICONS.tag}</span>
    <span class="tr-main"><b>${esc(shortTitle(p.title))}</b>
      <small>${p.available} in stock${so ? ` · <span class="tr-so ${/Sold out/.test(so) || sellOut(p, r)?.days < 21 ? 'soon' : ''}">${so}</span>` : ''}</small></span>
    <span class="tr-spark">${sparkline(r.series)}</span>
    <span class="tr-num"><b>${r.units}</b><small>sold</small>${changeBadge(r)}</span>
  </div>`;
}

function viewTrending() {
  const days = Number(ui.filters.trend) || 30;
  if (!trendFresh(days)) setTimeout(() => loadTrending(days), 0);
  const head = pageHead(`<span style="color:var(--forest)">${ICONS.trend}</span>`, 'Trending', 'What\'s selling in the shop, and when it might sell out.', null);
  const status = shop.status || {};
  const all = trendRows(days);
  const selling = all.filter(x => x.r.units > 0).sort((a, b) => b.r.units - a.r.units || a.p.title.localeCompare(b.p.title));
  if (!selling.length) {
    const why = status.sales_error
      ? (/approved order access/.test(status.sales_error)
        ? 'Waiting for the Shopify store to approve order access for the app. Once it\'s approved, sales show up within the hour.'
        : `Couldn't read sales from Shopify: ${esc(status.sales_error)}`)
      : trend[days] ? `No sales in the last ${days} days.` : 'Loading sales…';
    return head + chips('trend', [['7', '7 days'], ['30', '30 days'], ['90', '90 days']]) + `<div class="empty">${sprigArt('trend', 70, 70)}<h3>No sales to show yet</h3><p>${why}</p></div>`;
  }
  const total = selling.reduce((n, x) => n + x.r.units, 0);
  const prevTotal = all.reduce((n, x) => n + x.r.prev_units, 0);
  const heating = all.filter(x => x.r.units >= 3 && (x.r.prev_units === 0 || x.r.units >= x.r.prev_units * 1.25))
    .sort((a, b) => (b.r.units - b.r.prev_units) - (a.r.units - a.r.prev_units)).slice(0, 5);
  const slowing = all.filter(x => x.r.prev_units >= 3 && x.r.units <= x.r.prev_units * 0.6)
    .sort((a, b) => (a.r.units - a.r.prev_units) - (b.r.units - b.r.prev_units)).slice(0, 5);
  const showAll = ui.trendAll;
  const top = showAll ? selling : selling.slice(0, 10);
  const totalChange = prevTotal ? Math.round((total - prevTotal) / prevTotal * 100) : null;
  return head + chips('trend', [['7', '7 days'], ['30', '30 days'], ['90', '90 days']]) + `
    <p class="tr-total"><b>${total}</b> sold in the last ${days} days${totalChange !== null ? ` · <span class="chg ${totalChange >= 0 ? 'up' : 'down'}">${totalChange >= 0 ? '↑' : '↓'} ${Math.abs(totalChange)}%</span> vs the ${days} days before` : ''}</p>
    <div class="tr-grid">
      <section class="panel tr-top"><div class="hc-sec"><h2>Top sellers</h2></div>
        ${top.map((x, i) => trendRow(x, i + 1)).join('')}
        ${selling.length > 10 ? `<button class="linkbtn tr-more" data-act="trend-all">${showAll ? 'Show top 10' : `Show all ${selling.length}`}</button>` : ''}
      </section>
      <div class="tr-side">
        ${heating.length ? `<section class="panel"><div class="hc-sec"><h2>Heating up</h2></div>${heating.map(x => trendRow(x)).join('')}</section>` : ''}
        ${slowing.length ? `<section class="panel"><div class="hc-sec"><h2>Slowing down</h2></div>${slowing.map(x => trendRow(x)).join('')}</section>` : ''}
      </div>
    </div>
    <p class="tr-foot">Sell-out dates use the last 30 days' pace (or 90, for slower sellers). Refunds and cancelled orders don't count. Updated hourly.</p>`;
}

// Home: a small "Best sellers" card linking to the Trending page (only once there are sales).
function trendHomeCard(cls = '') {
  if (!trendFresh(30)) setTimeout(() => loadTrending(30), 0);
  const top = trendRows(30).filter(x => x.r.units > 0).sort((a, b) => b.r.units - a.r.units).slice(0, 3);
  if (!top.length) return '';
  return `<section class="panel tr-home ${cls}">
    <div class="hc-sec"><h2>Best sellers · 30 days</h2><button class="linkbtn" data-go="trending">See trends</button></div>
    ${top.map((x, i) => trendRow(x, i + 1)).join('')}
  </section>`;
}

/* ---------- Stock alerts ---------- */

// One row per linked product: its Shopify stock, the number that triggers an alert, and
// whether it's alerting now (low with nothing brewing shows on Home and in the 9 AM notice).
function viewAlerts() {
  const head = `<div class="backbar"><button class="iconbtn" data-go="settings" aria-label="Back to settings">${ICONS.back}</button></div>`
    + pageHead(`<span style="color:var(--forest)">${ICONS.bell}</span>`, 'Stock alerts', 'Choose how low each product can get before it shows on Home.', null);
  const linked = shop.products.filter(p => p.match_name && !p.ignored);
  if (!linked.length) {
    return head + `<div class="empty">${sprigArt('alerts', 70, 70)}<h3>No linked products yet</h3>
      <p>Link Shopify products to your tinctures first, from a recipe's Edit form or Settings → Shopify → Products &amp; links.</p>
      <button class="btn" data-act="shop-links">Link products</button></div>`;
  }
  const editable = canEdit('inventory');
  const state3 = p => p.unreleased ? 'unreleased' : p.available > p.low_at ? 'ok' : brewingFor(p.match_name) ? 'brewing' : 'alert';
  const order = { alert: 0, brewing: 1, ok: 2, unreleased: 3 };
  const rows = [...linked].sort((a, b) => order[state3(a)] - order[state3(b)] || a.match_name.localeCompare(b.match_name)).map(p => {
    const s = state3(p);
    return `<div class="alert-row ${s}">
      <div class="alert-info">
        <b>${esc(p.match_name)}</b>
        <small>${esc(p.title)}</small>
        <span class="alert-status ${s}">${s === 'alert' ? 'Alerting · low, nothing brewing' : s === 'brewing' ? 'Low · a batch is on the way' : s === 'unreleased' ? 'Not released · no alerts' : 'OK'}</span>
        <label class="unrel"><input type="checkbox" data-unreleased="${esc(p.product_id)}" ${p.unreleased ? 'checked' : ''} ${editable ? '' : 'disabled'}> Not released yet</label>
      </div>
      <div class="alert-nums">
        <div class="alert-stock"><b>${p.available}</b><small>in stock</small></div>
        <label class="alert-at"><small>Alert at</small>
          <input type="number" min="0" max="9999" inputmode="numeric" data-alertat="${esc(p.product_id)}" value="${p.low_at}" ${editable ? '' : 'disabled'} aria-label="Alert at for ${esc(p.match_name)}"></label>
      </div>
    </div>`;
  }).join('');
  const alerting = linked.filter(p => state3(p) === 'alert').length;
  return head + `
    <div class="notice">${ICONS.bell}<span>${alerting ? `<b>${alerting}</b> ${alerting === 1 ? 'product is' : 'products are'} alerting now.` : 'Nothing is alerting right now.'} An alert shows when stock is <b>at or below</b> its number and nothing is brewing. Tick <b>Not released yet</b> for products you aren't selling yet.</span></div>
    ${editable ? `<div class="alert-bulk"><span>Set all to</span><input type="number" min="0" max="9999" inputmode="numeric" id="alert-all" value="10" aria-label="Alert number for every product"><button class="btn ghost" data-act="alert-all" style="min-height:40px">Apply to all</button></div>` : ''}
    <div class="alert-list">${rows}</div>`;
}

function viewTeas() {
  const head = pageHead(`<span style="color:var(--forest)">${ICONS.tea}</span>`, 'Teas', 'Your tea blends and how to brew them.', 'add-tea');
  const teas = state.recipes.filter(r => r.type === 'tea').sort((a, b) => a.name.localeCompare(b.name));
  const pending = toFinishSection('tea');
  if (!teas.length && !pending) {
    return head + emptyState('No tea blends yet', 'Add a blend with its herbs, ratios and grams per pack. When you mix a batch, log it, then bottle and label it.', 'add-tea', 'Add a tea blend');
  }
  return head + (teas.length ? `<div class="list">${teas.map(recipeCard).join('')}</div>` : '') + pending;
}

function viewRecipe() {
  const r = state.recipes.find(x => x.id === ui.recipeId);
  if (!r) { ui.recipeId = null; return viewRecipes(); }
  const t = ui.recipeTab;
  const canBatch = r.type === 'tincture' || r.type === 'salve';
  const isTea = r.type === 'tea';
  let body = '';
  if (t === 'details') {
    body = `<div class="facts">
        ${isTea ? `<div class="fact">${ICONS.tag}<div><small>Grams per pack</small><b>${r.packGrams !== '' && r.packGrams != null ? `${fmtQty(r.packGrams)} g` : 'Not set'}</b></div></div>`
          : `<div class="fact">${ICONS.clock}<div><small>${r.type === 'salve' ? 'Brew time' : 'Infuse time'}</small><b>${esc(r.type === 'salve' ? `${fmtQty(salveParts(r).brewHours)} hours` : fmtDuration(r.infuseDays))}</b></div></div>`}
      </div>
      ${!isTea && r.steps.length ? `<h2 class="section-h">Steps</h2><ol class="steps">${r.steps.map(s => `<li><span>${esc(s)}</span></li>`).join('')}</ol>` : ''}`;
  } else if (t === 'ingredients' && r.type === 'salve' && (r.oils || r.herbs || r.wax || r.butters || r.misc)) {
    const sp = salveParts(r);
    const group = (title, list) => list.length ? `<h2 class="section-h">${title}</h2><ul class="ing">${list.map(i => `<li><span>${esc(i.name)}</span><span>${esc(fmtAmt(i.amount, i.unit))}</span></li>`).join('')}</ul>` : '';
    body = group('Carrier oils', sp.oils) + group('Butters', sp.butters)
      + (sp.wax.amount !== '' && sp.wax.amount != null ? `<h2 class="section-h">Beeswax</h2><ul class="ing"><li><span>Beeswax</span><span>${esc(fmtAmt(sp.wax.amount, sp.wax.unit))}</span></li></ul>` : '')
      + group('Herbs', sp.herbs) + group('Other ingredients', sp.misc) || '<p class="fineprint">No ingredients listed yet.</p>';
  } else if (t === 'ingredients') {
    body = r.ingredients.length
      ? `<h2 class="section-h">Ingredients &amp; Ratios</h2><ul class="ing">${r.ingredients.map(i => `<li><span>${esc(i.name)}</span><span>${esc(i.amount)}</span></li>`).join('')}</ul>`
      : '<p class="fineprint">No ingredients listed yet.</p>';
  } else {
    body = r.notes ? `<div class="note-box">${esc(r.notes)}</div>` : '<p class="fineprint">No notes yet.</p>';
  }
  return `
    <div class="backbar"><button class="iconbtn" data-act="recipe-back" aria-label="Back">${ICONS.back}</button>
      ${canEdit('recipes') ? '<button class="btn ghost" data-act="edit-recipe" style="min-height:40px">Edit</button>' : ''}</div>
    <div class="recipe-hero">${picFor(r, 1000) ? `<img class="hero-photo" src="${picFor(r, 1000)}" alt="">` : mountainArt()}
      <h1>${esc(r.name)}</h1><div class="kind">${TYPE_LABEL[r.type]}</div>
      ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}
      ${stockFor(r.name) ? `<p class="recipe-stock"><span class="tag shop-tag ${stockFor(r.name).low ? 'low' : ''}">${stockFor(r.name).available} in Shopify</span></p>` : ''}</div>
    <div class="seg">${[['details', 'Details'], ['ingredients', 'Ingredients'], ['notes', 'Notes']].map(([v, l]) =>
      `<button data-rtab="${v}" aria-pressed="${t === v}">${l}</button>`).join('')}</div>
    ${body}
    ${isTea && canEdit('inventory') ? `<button class="btn block" data-act="log-tea">${ICONS.plus}Log a batch of this tea</button>` : ''}
    ${canBatch && canEdit(r.type === 'salve' ? 'salves' : 'tinctures') ? `<button class="btn block" data-act="batch-from-recipe">${ICONS.plus}${r.type === 'salve' ? 'Brew this salve' : 'Start a tincture from this recipe'}</button>` : ''}`;
}

// Center-crops a picture to w×h (portrait 3:4 for batch cards) as a small JPEG.
function cropPhoto(file, w = 300, h = 400) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const sw = w / scale, sh = h / scale;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.78));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

// Photo picker used by the batch and finished forms. Returns a getter for the chosen photo.
function photoFieldHTML(photo) {
  return `<div class="field"><span>Photo (optional)</span>
    <div class="photo-pick">
      <div class="photo-prev portrait" data-photo-prev>${photo ? `<img src="${photo}" alt="">` : ICONS.bottle}</div>
      <div class="photo-btns">
        <label class="btn ghost"><span data-photo-label>${photo ? 'Change photo' : 'Add photo'}</span><input type="file" accept="image/*" data-photo-in hidden></label>
        <button type="button" class="btn danger" data-photo-rm ${photo ? '' : 'hidden'}>Remove</button>
      </div>
    </div></div>`;
}
function bindPhotoField(sheet, initial) {
  let photo = initial || '';
  const show = () => {
    $('[data-photo-prev]', sheet).innerHTML = photo ? `<img src="${photo}" alt="">` : ICONS.bottle;
    $('[data-photo-rm]', sheet).hidden = !photo;
    $('[data-photo-label]', sheet).textContent = photo ? 'Change photo' : 'Add photo';
  };
  $('[data-photo-in]', sheet).onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { photo = await cropPhoto(file); show(); } catch (err) { toast('Couldn\'t open that picture. Try a different one.'); }
  };
  $('[data-photo-rm]', sheet).onclick = () => { photo = ''; touched = true; show(); };
  let touched = false; // she picked or removed a photo herself
  $('[data-photo-in]', sheet).addEventListener('change', () => { touched = true; });
  const get = () => photo;
  get.set = p => { photo = p || ''; show(); };
  get.touched = () => touched;
  return get;
}

// Center-crops a picture to a small square JPEG so many recipes fit in phone storage.
function squarePhoto(file, size = 360) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = c.height = size;
      c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

// Unsaved recipe work is kept on this phone as she types, so a reload (the iPhone photo picker
// can cause one), a crash or a dead battery never loses it. Cleared on save, delete or discard.
const RECIPE_DRAFT_KEY = 'mtws-recipe-draft-v1';
function readRecipeDraft() { try { return JSON.parse(localStorage.getItem(RECIPE_DRAFT_KEY)); } catch (e) { return null; } }
function clearRecipeDraft() { try { localStorage.removeItem(RECIPE_DRAFT_KEY); } catch (e) { /* ignore */ } }
// After the app (re)opens: bring back a recipe she was in the middle of.
function resumeRecipeDraft() {
  const d = readRecipeDraft();
  if (!d || !canEdit('recipes') || $('#sheet-root').firstChild) return;
  if (Date.now() - (d.savedAt || 0) > 14 * 864e5) { clearRecipeDraft(); return; }
  const existing = d.forId === 'new' ? null : state.recipes.find(x => x.id === d.forId);
  if (d.forId !== 'new' && !existing) { clearRecipeDraft(); return; }
  recipeForm(existing, d.data?.type || 'tincture');
}

function recipeForm(existing, presetType = 'tincture') {
  const base = existing || { name: '', type: presetType, description: '', infuseDays: presetType === 'tea' ? 0 : presetType === 'tincture' ? 56 : 42, infuseText: '', yield: '', ingredients: [{ name: '', amount: '' }], steps: [], notes: '' };
  const forId = existing ? existing.id : 'new';
  const draft = readRecipeDraft();
  const restored = draft && draft.forId === forId && draft.data ? draft : null;
  const r = restored ? { ...base, ...restored.data } : base;
  const days = r.infuseDays || 0;
  const useWeeks = days % 7 === 0;
  const ingRow = (i = { name: '', amount: '' }) => `<div class="ingrow"><input placeholder="Herb or ingredient" value="${esc(i.name)}" data-ing="name" list="ing-names"><input placeholder="1 part" value="${esc(i.amount)}" data-ing="amount"><button type="button" class="iconbtn" data-rm aria-label="Remove">${ICONS.close}</button></div>`;
  openSheet(`
    <div class="sheet-head"><h2>${existing ? 'Edit recipe' : 'New recipe'}</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    ${restored ? `<p class="draft-note">${ICONS.leaf}<span>Picked up where you left off.</span><button type="button" class="linkbtn" data-draft-reset>Start over</button></p>` : ''}
    <form id="rf" data-guard="Discard this recipe? What you've typed will be lost.">
      <label class="field"><span>Name</span><input name="name" required value="${esc(r.name)}" placeholder="e.g. Immune Support Tincture"></label>
      <div class="field"><span>Photo (optional)</span>
        <div class="photo-pick">
          <div class="photo-prev" id="photo-prev">${r.photo ? `<img src="${r.photo}" alt="">` : sprigArt(r.name || 'new', 48, 54)}</div>
          <div class="photo-btns">
            <label class="btn ghost">${r.photo ? 'Change photo' : 'Add photo'}<input type="file" accept="image/*" id="photo-in" hidden></label>
            <button type="button" class="btn danger" id="photo-rm" ${r.photo ? '' : 'hidden'}>Remove</button>
          </div>
        </div></div>
      <label class="field"><span>Type</span><select name="type">${Object.entries(TYPE_LABEL).map(([v, l]) => `<option value="${v}" ${r.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${shop.products.length ? `<div class="field"><span>Shopify product</span>
        <input type="hidden" name="shopProduct" value="${esc(r.shopProduct !== undefined ? r.shopProduct : linkedProductId(r.name))}">
        <div class="pp">
          <div class="pp-chosen" id="pp-chosen"></div>
          <label class="search pp-search">${ICONS.search}<input type="search" id="pp-q" placeholder="Search Shopify products…" autocomplete="off" aria-label="Search Shopify products"></label>
          <div class="pp-list" id="pp-list" hidden></div>
        </div>
        <small>Shows this recipe's Shopify stock, and flags it when it runs low with nothing brewing.</small></div>` : ''}
      <label class="field"><span>Short description</span><input name="description" value="${esc(r.description)}" placeholder="What it's for"></label>
      <div class="field" id="infuse-days" ${r.type === 'tea' || r.type === 'salve' ? 'hidden' : ''}><span>Infuse time</span>
        <div class="two"><input type="number" name="amount" min="0" value="${days ? (useWeeks ? days / 7 : days) : ''}" inputmode="numeric">
        <select name="unit"><option value="7" ${useWeeks ? 'selected' : ''}>weeks</option><option value="1" ${useWeeks ? '' : 'selected'}>days</option></select></div>
        <small>Used as the default countdown when you start a batch.</small></div>
      <div class="field" id="pack-grams" ${r.type === 'tea' ? '' : 'hidden'}><span>Grams per pack</span>
        <div class="two"><input type="number" name="packGrams" min="0" step="any" inputmode="decimal" placeholder="e.g. 30" value="${r.packGrams ?? ''}"><span class="unit-label">grams</span></div></div>
      ${(() => { const sp = salveParts(r); return `<div class="salve-only" ${r.type === 'salve' ? '' : 'hidden'}>
        <div class="field"><span>Carrier oils</span><div id="oils">${(sp.oils.length ? sp.oils : [{}]).map(i => qtyRow('oil', OIL_UNITS, i)).join('')}</div>
          <button type="button" class="btn ghost" data-add-q="oil">${ICONS.plus}Add oil</button></div>
        <div class="field"><span>Butters</span><div id="butters">${sp.butters.map(i => qtyRow('butter', BUTTER_UNITS, i)).join('')}</div>
          <button type="button" class="btn ghost" data-add-q="butter">${ICONS.plus}Add butter</button></div>
        <div class="field"><span>Beeswax</span><div class="two"><input type="number" step="any" min="0" inputmode="decimal" name="waxAmount" placeholder="Amount" value="${sp.wax.amount ?? ''}">
          <select name="waxUnit">${WAX_UNITS.map(([v, l]) => `<option value="${v}" ${(sp.wax.unit || 'oz') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
        <div class="field"><span>Herbs</span><div id="herbs">${(sp.herbs.length ? sp.herbs : [{}]).map(i => qtyRow('herb', HERB_UNITS, i)).join('')}</div>
          <button type="button" class="btn ghost" data-add-q="herb">${ICONS.plus}Add herb</button></div>
        <div class="field"><span>Other ingredients</span><div id="misc">${sp.misc.map(i => qtyRow('misc', MISC_UNITS, i)).join('')}</div>
          <button type="button" class="btn ghost" data-add-q="misc">${ICONS.plus}Add other ingredient</button></div>
        <div class="field"><span>Brew time</span><div class="two"><input type="number" name="brewHours" min="0.25" max="72" step="any" inputmode="decimal" value="${sp.brewHours}"><span class="unit-label">hours</span></div>
          <small>The timer starts when you tap Brew on a new batch.</small></div>
      </div>`; })()}
      <div class="field" id="ings-field" ${r.type === 'salve' ? 'hidden' : ''}><span>Ingredients &amp; ratios</span><div id="ings">${(r.ingredients.length ? r.ingredients : [{ name: '', amount: '' }]).map(ingRow).join('')}</div>
        <button type="button" class="btn ghost" data-add-ing>${ICONS.plus}Add ingredient</button></div>
      <label class="field" id="steps-field" ${r.type === 'tea' ? 'hidden' : ''}><span>Steps</span><textarea name="steps" rows="5" placeholder="One step per line">${esc(r.steps.join('\n'))}</textarea></label>
      <label class="field"><span>Notes</span><textarea name="notes" placeholder="Dosage, cautions, sourcing, label text…">${esc(r.notes)}</textarea></label>
      <datalist id="ing-names">${state.ingredients.map(i => `<option value="${esc(i.name)}"></option>`).join('')}</datalist>
      <button class="btn block" type="submit">${existing ? 'Save recipe' : 'Add recipe'}</button>
      ${existing ? '<button class="btn danger block" type="button" data-delete style="margin-top:10px">Delete recipe</button>' : ''}
    </form>`, sheet => {
    const form = $('#rf', sheet);
    const ings = $('#ings', sheet);
    bindProductPicker(sheet, form);
    // Teas are brewed, not infused: no countdown, and "Brew time" wording.
    form.type.addEventListener('change', () => {
      const tea = form.type.value === 'tea', salve = form.type.value === 'salve';
      $('#infuse-days', sheet).hidden = tea || salve;
      $('#pack-grams', sheet).hidden = !tea;
      $('#steps-field', sheet).hidden = tea;
      $('#ings-field', sheet).hidden = salve;
      $('.salve-only', sheet).hidden = !salve;
    });
    sheet.addEventListener('click', e => {
      const add = e.target.closest('[data-add-q]');
      if (add) {
        const [boxId, units] = SALVE_GROUPS[add.dataset.addQ];
        const box = $('#' + boxId, sheet);
        box.insertAdjacentHTML('beforeend', qtyRow(add.dataset.addQ, units));
        box.lastElementChild.querySelector('input').focus();
        return;
      }
      const rm = e.target.closest('.qrow [data-rm]');
      if (rm) { rm.parentElement.remove(); sheet.dataset.dirty = '1'; form.dispatchEvent(new Event('input')); }
    });
    const readQ = sel => $$(`${sel} .qrow`, sheet).map(row => ({
      name: $('[data-q=name]', row).value.trim(),
      amount: $('[data-q=amount]', row).value === '' ? '' : Number($('[data-q=amount]', row).value),
      unit: $('[data-q=unit]', row).value,
    }));
    const salveData = () => ({
      oils: readQ('#oils').filter(x => x.name || x.amount !== ''),
      wax: { amount: form.waxAmount.value === '' ? '' : Number(form.waxAmount.value), unit: form.waxUnit.value },
      herbs: readQ('#herbs').filter(x => x.name || x.amount !== ''),
      butters: readQ('#butters').filter(x => x.name || x.amount !== ''),
      misc: readQ('#misc').filter(x => x.name || x.amount !== ''),
      brewHours: Number(form.brewHours.value) || 9,
    });
    $('[data-add-ing]', sheet).onclick = () => { ings.insertAdjacentHTML('beforeend', ingRow()); ings.lastElementChild.querySelector('input').focus(); };
    ings.addEventListener('click', e => { const rm = e.target.closest('[data-rm]'); if (rm) rm.parentElement.remove(); });
    let photo = r.photo || '';
    const showPhoto = () => {
      $('#photo-prev', sheet).innerHTML = photo ? `<img src="${photo}" alt="">` : sprigArt(form.name.value || 'new', 48, 54);
      $('#photo-rm', sheet).hidden = !photo;
      $('#photo-in', sheet).parentElement.firstChild.textContent = photo ? 'Change photo' : 'Add photo';
    };
    $('#photo-in', sheet).onchange = async e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try { photo = await squarePhoto(file); showPhoto(); sheet.dataset.dirty = '1'; saveDraft(); }
      catch (err) { toast('Couldn\'t open that picture. Try a different one.'); }
    };
    $('#photo-rm', sheet).onclick = () => { photo = ''; showPhoto(); saveDraft(); };

    const collect = () => ({
      name: form.name.value, type: form.type.value, description: form.description.value,
      infuseDays: form.type.value === 'tea' ? 0 : (Number(form.amount.value) || 0) * Number(form.unit.value),
      infuseText: base.infuseText || '',
      packGrams: form.packGrams.value === '' ? '' : Number(form.packGrams.value),
      ingredients: $$('.ingrow', ings).map(row => ({ name: $('[data-ing=name]', row).value, amount: $('[data-ing=amount]', row).value })).filter(i => i.name || i.amount),
      steps: form.steps.value.split('\n'), notes: form.notes.value, photo,
      ...(form.type.value === 'salve' ? salveData() : {}),
      ...(form.shopProduct ? { shopProduct: form.shopProduct.value } : {}),
    });
    let draftTimer;
    function saveDraft() {
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        if (!form.isConnected) return;
        const data = collect();
        try { localStorage.setItem(RECIPE_DRAFT_KEY, JSON.stringify({ forId, savedAt: Date.now(), data })); }
        catch (e) { try { localStorage.setItem(RECIPE_DRAFT_KEY, JSON.stringify({ forId, savedAt: Date.now(), data: { ...data, photo: base.photo || '' } })); } catch (e2) { /* full */ } }
      }, 250);
    }
    form.addEventListener('input', saveDraft);
    form.addEventListener('change', saveDraft);
    ings.addEventListener('click', e => { if (e.target.closest('[data-rm]')) { sheet.dataset.dirty = '1'; saveDraft(); } });
    $('[data-add-ing]', sheet).addEventListener('click', saveDraft);
    sheet.addEventListener('discard', () => { clearTimeout(draftTimer); clearRecipeDraft(); });
    if (restored) sheet.dataset.dirty = '1';
    const reset = $('[data-draft-reset]', sheet);
    if (reset) reset.onclick = () => {
      if (!confirm('Start over? What you typed before will be cleared.')) return;
      clearRecipeDraft(); closeSheet(); recipeForm(existing, presetType);
    };
    // The keyboard's Go/Return key moves to the next box instead of saving half a recipe.
    form.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !e.target.matches('input')) return;
      e.preventDefault();
      const boxes = $$('input:not([type=file]):not([hidden]), select, textarea', form).filter(x => x.offsetParent !== null);
      const next = boxes[boxes.indexOf(e.target) + 1];
      if (next) next.focus(); else e.target.blur();
    });

    form.addEventListener('submit', e => {
      e.preventDefault();
      clearTimeout(draftTimer);
      const data = {
        name: form.name.value.trim(),
        type: form.type.value,
        description: form.description.value.trim(),
        infuseDays: form.type.value === 'tea' ? 0 : (Number(form.amount.value) || 0) * Number(form.unit.value),
        infuseText: base.infuseText || '',
        packGrams: form.type.value === 'tea' ? form.packGrams.value === '' ? '' : Number(form.packGrams.value) : undefined,
        yield: base.yield || '',
        ingredients: $$('.ingrow', ings).map(row => ({ name: $('[data-ing=name]', row).value.trim(), amount: $('[data-ing=amount]', row).value.trim() })).filter(i => i.name),
        steps: form.type.value === 'tea' ? (base.steps || []) : form.steps.value.split('\n').map(s => s.trim()).filter(Boolean),
        notes: form.notes.value.trim(),
        photo,
      };
      if (data.type === 'salve') {
        const sp = salveData();
        for (const k of ['oils', 'butters', 'herbs', 'misc']) sp[k] = sp[k].filter(x => x.name);
        Object.assign(data, sp, { infuseDays: 0 });
        const flat = list => list.map(x => ({ name: x.name, amount: fmtAmt(x.amount, x.unit) }));
        data.ingredients = [...flat(sp.oils), ...flat(sp.butters),
          ...(sp.wax.amount !== '' ? [{ name: 'Beeswax', amount: fmtAmt(sp.wax.amount, sp.wax.unit) }] : []),
          ...flat(sp.herbs), ...flat(sp.misc)];
      } else Object.assign(data, { oils: undefined, butters: undefined, wax: undefined, herbs: undefined, misc: undefined, brewHours: undefined });
      // Shopify link: point the chosen product at this recipe's name (and let go of the old one).
      if (form.shopProduct) {
        const before = linkedProductId(base.name), chosen = form.shopProduct.value;
        if (before && before !== chosen) saveShopLink(before, { match_name: null, ignored: false });
        if (chosen && (chosen !== before || data.name !== base.name)) saveShopLink(chosen, { match_name: data.name, ignored: false });
      }
      if (existing) Object.assign(existing, data);
      else { const id = uid(); state.recipes.push({ id, ...data }); ui.recipeId = id; ui.recipeTab = 'details'; }
      addIngredientNames(data.ingredients.map(i => i.name));
      clearRecipeDraft();
      save(); closeSheet(); render();
    });
    const del = $('[data-delete]', sheet);
    if (del) del.onclick = () => {
      if (!confirm(`Delete the recipe "${base.name}"?`)) return;
      clearRecipeDraft();
      state.recipes = state.recipes.filter(x => x.id !== r.id);
      ui.recipeId = null;
      save(); closeSheet(); render();
    };
  });
}

/* ================= Settings ================= */

function viewSettings() {
  const s = state.settings;
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const permNote = perm === 'unsupported'
    ? 'This browser can\'t show notifications. On iPhone, add the app to your Home Screen first (Share → Add to Home Screen).'
    : perm === 'denied' ? 'Notifications are blocked for this app in your phone\'s settings.'
    : pushSupported() ? 'A notification at 9 AM the day a batch is ready, even with the app closed.'
    : 'Alerts pop up when you open the app and a batch is ready.';
  const toggle = (key, label, sub) => `<div class="row"><div class="label">${label}<small>${sub}</small></div>
    <label class="switch"><input type="checkbox" data-setting="${key}" ${s[key] ? 'checked' : ''} aria-label="${label}"><span></span></label></div>`;
  return `
    <div class="backbar phone-only"><button class="iconbtn" data-go="home" aria-label="Back to home">${ICONS.back}</button></div>
    <header class="page-head"><div class="art" style="color:var(--forest)">${ICONS.gear}</div><div><h1>Settings</h1><p>Reminders and backups.</p></div><span></span></header>
    <div class="rule"></div>
    <section class="group"><h2>Account</h2>
      <div class="row"><div class="label">Signed in${member ? ` · ${ROLE_LABEL[member.role]}` : ''}<small>${esc(session?.user?.email || 'Not signed in')}</small></div>
        <button class="btn ghost" data-act="sign-out" style="min-height:40px">Sign out</button></div>
      <div class="row"><div class="label">Your name<small>Used to greet you when the app opens.</small></div>
        <input class="name-input" id="my-name" value="${esc(session?.user?.user_metadata?.name || '')}" placeholder="First name" autocomplete="given-name" aria-label="Your name"></div>
      <div class="row"><div class="label">Cloud backup<small id="sync-status">${esc(syncText())}</small></div>
        <button class="btn ghost" data-act="sync-now" style="min-height:40px">Sync now</button></div>
    </section>
    ${member?.role === 'owner' ? `<section class="group"><h2>People</h2>
      <div id="people-list"><p class="fineprint" style="padding:8px 14px">Loading…</p></div>
      <form id="add-person" class="add-person">
        <div class="label">Add someone<small>Create their login in Supabase first (Authentication → Users → Add user), then add their email here.</small></div>
        <input type="email" name="email" placeholder="their@email.com" required aria-label="Their email">
        <div class="two">
          <select name="role" aria-label="Role"><option value="editor">Editor</option><option value="viewer">Viewer</option><option value="owner">Owner</option></select>
          <button class="btn" type="submit">Add</button>
        </div>
        <p class="role-help"><b>Owner:</b> everything, plus managing people. <b>Editor:</b> everything except changing recipes. <b>Viewer:</b> can look, can't change.</p>
      </form>
    </section>` : ''}
    ${session && window.crypto?.subtle ? `<section class="group"><h2>Security</h2>
      <div class="row"><div class="label">PIN unlock${pinRecord() ? ' · On' : ''}<small>${pinRecord()
        ? 'Opening the app on this device asks for your PIN instead of your password.'
        : 'Set a 4-digit PIN to open the app on this device without signing in.'}</small></div>
        <div class="row-btns">
          <button class="btn ghost" data-act="set-pin" style="min-height:40px">${pinRecord() ? 'Change' : 'Set PIN'}</button>
          ${pinRecord() ? '<button class="btn danger" data-act="clear-pin" style="min-height:40px">Turn off</button>' : ''}
        </div></div>
    </section>` : ''}
    <section class="group"><h2>Reminders</h2>
      ${toggle('notifications', 'Phone notifications', permNote)}
      ${toggle('shakeReminders', 'Daily shake reminders', 'Show a "shaken today" check on each infusing jar.')}
    </section>
    ${shop.status || shop.products.length ? `<section class="group"><h2>Shopify</h2>
      <div class="row"><div class="label">Stock sync<small>${shop.status?.last_error
          ? `Last sync had a problem: ${esc(shop.status.last_error.slice(0, 140))}`
          : shop.status?.last_ok ? `${shop.status.products} products · synced ${timeAgo(shop.status.last_ok)}. Updates every hour.` : 'Updates every hour.'}</small></div>
        ${canEdit('tinctures') ? '<button class="btn ghost" data-act="shop-sync" style="min-height:40px">Sync now</button>' : ''}</div>
      <div class="row"><div class="label">Sales<small>${shop.status?.sales_error ? esc(shop.status.sales_error) : shop.status?.sales_ok ? `Order totals synced ${timeAgo(shop.status.sales_ok)}. Product, quantity and date only.` : 'Not synced yet.'}</small></div>
        <button class="btn ghost" data-go="trending" style="min-height:40px">Trending</button></div>
      <div class="row"><div class="label">Stock alerts<small>How low each product can get before it shows on Home.</small></div>
        <button class="btn ghost" data-go="alerts" style="min-height:40px">Open</button></div>
      <div class="row"><div class="label">Products &amp; links<small>${shop.products.filter(p => p.match_name && !p.ignored).length} products linked to tinctures. Linked products alert you when they run low and nothing is brewing.</small></div>
        <button class="btn ghost" data-act="shop-links" style="min-height:40px">Open</button></div>
    </section>` : ''}
    <section class="group"><h2>App</h2>
      <div class="row"><div class="label">Look<small>Parchment, Mountain colors, or the softer dark Forest dusk. Just changes this device.</small></div>
        <select id="theme" class="name-input" aria-label="Look">
          <option value="parchment" ${!['mountain', 'dusk'].includes(s.theme) ? 'selected' : ''}>Parchment</option>
          <option value="mountain" ${s.theme === 'mountain' ? 'selected' : ''}>Mountain</option>
          <option value="dusk" ${s.theme === 'dusk' ? 'selected' : ''}>Forest dusk</option>
        </select></div>
      <div class="row"><div class="label">Home style<small>Calendar (this week at a glance) or the classic Home. Just changes this device.</small></div>
        <select id="home-style" class="name-input" aria-label="Home style">
          <option value="calendar" ${s.homeStyle !== 'classic' ? 'selected' : ''}>Calendar</option>
          <option value="classic" ${s.homeStyle === 'classic' ? 'selected' : ''}>Classic</option>
        </select></div>
      <div class="row"><div class="label">Get the latest version<small>Reloads the app with any new updates. Your data and sign-in stay as they are.</small></div>
        <button class="btn ghost" data-act="refresh-app" style="min-height:40px">Update</button></div>
    </section>
    <section class="group"><h2>Backup file</h2>
      <div class="row"><div class="label">Save a backup<small>Everything is already saved to your account. This makes an extra copy as a file.</small></div>
        <button class="btn ghost" data-act="export" style="min-height:40px">Save</button></div>
      ${canEdit('tinctures') ? `<div class="row"><div class="label">Load a file<small>Restore a backup, or add items from a file someone sends you.</small></div>
        <label class="btn ghost" style="min-height:40px">Load<input type="file" accept="application/json,.json" id="import" hidden></label></div>` : ''}
    </section>
    <p class="fineprint">${state.tinctures.length} tinctures · ${state.salves.length} salves · ${state.inventory.length} finished · ${state.recipes.length} recipes</p>`;
}

/* ================= Cloud sync (Supabase) ================= */

const COLLECTIONS = ['tinctures', 'salves', 'inventory', 'recipes', 'ingredients'];
const SYNCED_KEY = 'mtws-synced-v1';
const TABLE = 'apothecary_items';
const cfg = window.MTWS_CONFIG || {};
const sb = cfg.supabaseUrl && cfg.supabaseKey && window.supabase
  ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey)
  : null;
let session = null;
let syncTimer = null;
let syncing = false;
let syncState = 'idle'; // idle | saving | offline | error
const MEMBER_KEY = 'mtws-member-v1';
let member = (() => { try { return JSON.parse(localStorage.getItem(MEMBER_KEY)); } catch (e) { return null; } })(); // { studioId, role }

const ROLE_LABEL = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' };

// Mirrors the database rules: owners change anything, editors everything but recipes, viewers nothing.
function canEdit(collection) {
  if (!member) return !sb; // no account set up (offline fallback): allow local edits
  return member.role === 'owner' || (member.role === 'editor' && collection !== 'recipes');
}

function syncText() {
  if (!sb) return 'Offline. Changes are saved on this phone and will upload later.';
  if (syncState === 'saving') return 'Saving…';
  if (syncState === 'offline') return 'Offline. Changes will upload when you\'re back online.';
  if (syncState === 'error') return 'Couldn\'t reach your account. Will try again.';
  return pendingChanges().count ? 'Waiting to upload changes…' : 'All changes saved to the studio.';
}

function setSyncState(s) {
  syncState = s;
  const el = $('#sync-status');
  if (el) el.textContent = syncText();
}

// Small string hash, so we can tell which items changed since the last upload.
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

function loadSynced() { try { return JSON.parse(localStorage.getItem(SYNCED_KEY)) || {}; } catch (e) { return {}; } }
function storeSynced(map) { try { localStorage.setItem(SYNCED_KEY, JSON.stringify(map)); } catch (e) { /* retried next sync */ } }

function currentMap() {
  const map = {};
  for (const c of COLLECTIONS) for (const item of state[c]) map[`${c}/${item.id}`] = hash(JSON.stringify(item));
  return map;
}

function pendingChanges() {
  const synced = loadSynced(), now = currentMap();
  const allowed = k => canEdit(k.slice(0, k.indexOf('/')));
  const changed = Object.keys(now).filter(k => synced[k] !== now[k] && allowed(k));
  const removed = Object.keys(synced).filter(k => !(k in now) && allowed(k));
  return { changed, removed, now, count: changed.length + removed.length };
}

function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => pushChanges(), 800);
}

// Uploads anything added or changed since the last sync, and removes deleted items.
async function pushChanges() {
  if (!sb || !session || !member || syncing) return false;
  const { changed, removed, now } = pendingChanges();
  if (!changed.length && !removed.length) { setSyncState('idle'); return true; }
  if (!navigator.onLine) { setSyncState('offline'); return false; }
  syncing = true;
  setSyncState('saving');
  try {
    const stamp = new Date().toISOString();
    const rows = changed.map(k => {
      const [collection, id] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)];
      return { studio_id: member.studioId, collection, id, data: state[collection].find(x => x.id === id), updated_at: stamp };
    });
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await sb.from(TABLE).upsert(rows.slice(i, i + 200), { onConflict: 'studio_id,collection,id' });
      if (error) throw error;
    }
    for (const c of COLLECTIONS) {
      const ids = removed.filter(k => k.startsWith(c + '/')).map(k => k.slice(c.length + 1));
      if (!ids.length) continue;
      const { error } = await sb.from(TABLE).delete().eq('studio_id', member.studioId).eq('collection', c).in('id', ids);
      if (error) throw error;
    }
    const synced = loadSynced();
    for (const k of changed) synced[k] = now[k];
    for (const k of removed) delete synced[k];
    storeSynced(synced);
    syncing = false;
    setSyncState('idle');
    if (pendingChanges().count) scheduleSync(); // edits made while uploading
    return true;
  } catch (e) {
    syncing = false;
    setSyncState(navigator.onLine ? 'error' : 'offline');
    return false;
  }
}

// Uploads local changes first, then replaces local data with what's in her account
// (so edits made on another device show up here).
async function pullChanges() {
  if (!sb || !session || !member) return;
  if (!(await pushChanges())) return;
  try {
    const { data, error } = await sb.from(TABLE).select('collection,id,data').eq('studio_id', member.studioId).limit(5000);
    if (error) throw error;
    if (pendingChanges().count) return; // she edited something mid-download; next sync catches up
    if ($('#sheet-root').firstChild) { heldWhileEditing = true; return; } // a form is open; catch up when it closes
    const fresh = Object.fromEntries(COLLECTIONS.map(c => [c, []]));
    for (const row of data) if (fresh[row.collection]) fresh[row.collection].push(row.data);
    // Nothing new from the studio: leave the screen alone (redrawing every minute looks like a flicker).
    const before = currentMap();
    const changed = Object.keys(before).length !== data.length
      || COLLECTIONS.some(c => fresh[c].some(item => before[`${c}/${item.id}`] !== hash(JSON.stringify(item))));
    if (changed) {
      Object.assign(state, fresh);
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* cache only */ }
    }
    // Anything this person can't change is now exactly what's in the studio.
    storeSynced(currentMap());
    if (!state.ingredients.length && state.recipes.length && canEdit('ingredients') && addIngredientNames(state.recipes.flatMap(r => r.ingredients.map(i => i.name)), true)) render();
    setSyncState('idle');
    if (changed && !$('#sheet-root').firstChild && !document.activeElement?.matches('input, textarea, select')) render();
  } catch (e) {
    setSyncState(navigator.onLine ? 'error' : 'offline');
  }
}

/* ---------- Shopify stock ---------- */

// Stock counts synced hourly from the Shopify store (read-only) by the shopify-sync function.
const SHOP_KEY = 'mtws-shop-v1';
let shop = (() => { try { return JSON.parse(localStorage.getItem(SHOP_KEY)) || { products: [], status: null }; } catch (e) { return { products: [], status: null }; } })();
let shopTimer = null;

async function loadShop() {
  if (!sb || !session || !member) return;
  try {
    const [p, s] = await Promise.all([
      sb.from('shop_products').select('product_id,title,status,available,variants,match_name,low_at,ignored,image,physical,unreleased')
        .eq('studio_id', member.studioId).order('title').limit(2000),
      sb.from('shop_sync_status').select('last_ok,last_error,products,sales_ok,sales_error').eq('studio_id', member.studioId).limit(1),
    ]);
    if (p.error) throw p.error;
    const next = { products: p.data, status: s.data?.[0] || null };
    const changed = JSON.stringify(next) !== JSON.stringify(shop);
    shop = next;
    try { localStorage.setItem(SHOP_KEY, JSON.stringify(shop)); } catch (e) { /* cache only */ }
    if (!changed) return;
    if ($('#shop-list')) renderShopList();
    else if (!$('#sheet-root').firstChild && !document.activeElement?.matches('input, textarea, select')) render();
  } catch (e) { /* offline or not set up yet: keep the last known numbers */ }
}
const scheduleShopLoad = () => { clearTimeout(shopTimer); shopTimer = setTimeout(loadShop, 1500); };

// "Elderberry Tincture (immune support) - 2 oz" and "Elderberry" are the same tincture.
const shopNorm = t => String(t || '').replace(/\s*[([].*$/, '').replace(/\s*[-–—:]?\s*(tinctures?|extracts?)\b.*$/i, '').trim().toLowerCase();
const sameName = (a, b) => shopNorm(a) === shopNorm(b);

// Shopify stock for a tincture (all of its linked products added together), or null if none linked.
function stockFor(name) {
  const list = shop.products.filter(p => p.match_name && !p.ignored && sameName(p.match_name, name));
  if (!list.length) return null;
  return { available: list.reduce((n, p) => n + p.available, 0), low: list.some(p => !p.unreleased && p.available <= p.low_at) };
}
// The linked Shopify product's main image (resized by Shopify's CDN), or ''.
function shopImage(name, width = 400) {
  if (!name) return '';
  const p = shop.products.find(x => x.image && x.match_name && !x.ignored && sameName(x.match_name, name));
  if (!p) return '';
  try { const u = new URL(p.image); u.searchParams.set('width', width); return u.href; } catch { return ''; }
}
function productThumb(p, width = 96) {
  if (!p?.image) return ICONS.tag;
  try { const u = new URL(p.image); u.searchParams.set('width', width); return `<img src="${u.href}" alt="" loading="lazy">`; } catch (e) { return ICONS.tag; }
}

// Type-to-search product picker (replaces a 124-item dropdown). Writes the chosen id into
// the form's hidden "shopProduct" input and fires "change" so drafts and the discard guard see it.
function bindProductPicker(sheet, form) {
  const hidden = form.shopProduct, q = $('#pp-q', sheet), list = $('#pp-list', sheet), chosen = $('#pp-chosen', sheet);
  if (!hidden || !q) return;
  const showChosen = () => {
    const p = shop.products.find(x => x.product_id === hidden.value);
    chosen.innerHTML = p
      ? `<div class="pp-row chosen"><span class="pp-img">${productThumb(p)}</span><span class="pp-text"><b>${esc(p.title)}</b><small>${p.available} in stock</small></span>
          <button type="button" class="iconbtn" data-pp-clear aria-label="Unlink this product">${ICONS.close}</button></div>`
      : '<p class="pp-none">Not linked to Shopify</p>';
  };
  const pick = id => { hidden.value = id; hidden.dispatchEvent(new Event('change', { bubbles: true })); q.value = ''; list.hidden = true; showChosen(); };
  const matches = () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? shop.products.filter(p => words.every(w => p.title.toLowerCase().includes(w))).sort((a, b) => a.title.localeCompare(b.title)).slice(0, 8) : [];
  };
  q.addEventListener('input', () => {
    const m = matches();
    list.hidden = !q.value.trim();
    list.innerHTML = m.length
      ? m.map(p => `<button type="button" class="pp-row" data-pp="${esc(p.product_id)}"><span class="pp-img">${productThumb(p)}</span><span class="pp-text"><b>${esc(p.title)}</b><small>${p.available} in stock</small></span></button>`).join('')
      : '<p class="pp-none">No products match.</p>';
  });
  q.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); e.stopPropagation();
    const first = matches()[0];
    if (first) pick(first.product_id);
  });
  list.addEventListener('click', e => { const b = e.target.closest('[data-pp]'); if (b) pick(b.dataset.pp); });
  chosen.addEventListener('click', e => { if (e.target.closest('[data-pp-clear]')) pick(''); });
  showChosen();
}

// Her own photo wins; otherwise the Shopify product photo.
const picFor = (item, width) => item.photo || shopImage(item.name, width);

// The Shopify product currently linked to a name (first one, if several), or ''.
const linkedProductId = name => (name && shop.products.find(p => p.match_name && !p.ignored && sameName(p.match_name, name))?.product_id) || '';

// Something on the way: infusing, ready, or strained and waiting to be bottled/labeled.
const brewingFor = name => state.tinctures.some(b => sameName(b.name, name))
  || state.inventory.some(i => i.type === 'tincture' && !isComplete(i) && sameName(i.name, name));

// Every linked product at/below its alert number, with what's on the way for it.
//   none:    nothing brewing (needs a batch)
//   brewing: a jar is infusing (or ready) — soonest one shown
//   bottle / label: strained and waiting to be bottled / labeled
function lowStockList() {
  const out = new Map();
  for (const p of shop.products) {
    if (!p.match_name || p.ignored || (p.status && p.status !== 'ACTIVE')) continue;
    const key = shopNorm(p.match_name);
    if (out.has(key)) continue;
    const s = stockFor(p.match_name);
    if (!s?.low) continue;
    const jars = state.tinctures.filter(b => sameName(b.name, p.match_name)).sort((a, b) => a.ready.localeCompare(b.ready));
    const waiting = state.inventory.filter(i => i.type === 'tincture' && !isComplete(i) && sameName(i.name, p.match_name));
    const entry = { name: p.match_name, available: s.available };
    if (jars.length) Object.assign(entry, { state: 'brewing', batch: jars[0], more: jars.length - 1 });
    else if (waiting.length) Object.assign(entry, { state: waiting.some(needsBottling) ? 'bottle' : 'label' });
    else entry.state = 'none';
    out.set(key, entry);
  }
  const order = { none: 0, bottle: 1, label: 2, brewing: 3 };
  return [...out.values()].sort((a, b) => order[a.state] - order[b.state] || a.available - b.available);
}

// The "Low stock" card shown on Home (only when something is low).
function lowStockCard(cls = '') {
  const list = lowStockList();
  if (!list.length) return '';
  const SHOW = 4, folded = list.length > SHOW + 1 && !ui.lowAll;
  const rows = (folded ? list.slice(0, SHOW) : list).map(x => {
    let status, attrs, action = `<span class="chev">${ICONS.chev}</span>`;
    if (x.state === 'brewing') {
      const info = batchInfo(x.batch);
      const when = info.ready ? 'ready now' : `ready ${parseDate(x.batch.ready).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} (${info.left === 1 ? '1 day' : `${info.left} days`})`;
      status = `brewing${batchSize(x.batch) ? ` ${batchSize(x.batch)}` : ''}, ${when}${x.more ? ` · +${x.more} more` : ''}`;
      attrs = `data-open-batch="${x.batch.id}" data-kind="tincture"`;
    } else if (x.state === 'bottle' || x.state === 'label') {
      status = x.state === 'bottle' ? 'strained, waiting to bottle' : 'bottled, waiting to label';
      attrs = 'data-go="infusing" data-go-filter="finish"';
    } else {
      status = 'nothing brewing';
      attrs = `data-act="brew-low" data-name="${esc(x.name)}"`;
      if (canEdit('tinctures')) action = '<span class="low-start">Start a batch</span>';
    }
    return `<button class="low-row ${x.state}" ${attrs}>
      <span class="low-dot" aria-hidden="true"></span>
      <span class="low-text"><b>${esc(x.name)}</b><small><span class="low-left">${x.available} left</span> · ${esc(status)}</small></span>
      ${action}</button>`;
  }).join('');
  const needs = list.filter(x => x.state === 'none').length;
  return `<section class="panel low-card ${cls}">
    <div class="hc-sec"><h2>Low stock <span class="low-count ${needs ? 'urgent' : ''}">${list.length}</span></h2><button class="linkbtn" data-go="alerts">Alert settings</button></div>
    ${rows}
    ${list.length > SHOW + 1 ? `<button class="low-more" data-act="low-all">${folded ? `Show ${list.length - SHOW} more` : 'Show less'}</button>` : ''}
  </section>`;
}

function lowNothingBrewing() {
  const out = new Map();
  for (const p of shop.products) {
    if (!p.match_name || p.ignored || (p.status && p.status !== 'ACTIVE')) continue;
    const key = shopNorm(p.match_name);
    if (out.has(key)) continue;
    const s = stockFor(p.match_name);
    if (s?.low && !brewingFor(p.match_name)) out.set(key, { name: p.match_name, available: s.available });
  }
  return [...out.values()].sort((a, b) => a.available - b.available);
}

function timeAgo(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : fmtDate(iso.slice(0, 10));
}

async function syncShopNow() {
  if (!sb || !navigator.onLine) { toast('Connect to the internet to sync with Shopify.'); return; }
  toast('Syncing with Shopify…');
  const { data, error } = await sb.functions.invoke('shopify-sync', { method: 'POST', body: {} });
  if (error || !data?.ok) toast(`Shopify sync didn't work${data?.error ? `: ${data.error.slice(0, 120)}` : '.'}`, 7000);
  else toast(`Synced ${data.products} products from Shopify.`);
  await loadShop();
  if (ui.tab === 'settings') render();
}

const LINK_NONE = '', LINK_IGNORE = '__ignore', LINK_SELF = '__self';
const looksLikeTincture = p => /tincture|drops|extract/i.test(p.title) || !!p.match_name;
const cleanTitle = t => String(t || '').replace(/\s*[([].*$/, '').replace(/\s*[-–—:]?\s*(tinctures?|extracts?)\b.*$/i, '').trim();

// Every tincture name she uses, for the link dropdowns.
function tinctureNames() {
  const names = new Map();
  const add = n => { if (n && !names.has(shopNorm(n))) names.set(shopNorm(n), n); };
  state.tinctures.forEach(b => add(b.name));
  state.inventory.filter(i => i.type === 'tincture').forEach(i => add(i.name));
  state.recipes.filter(r => r.type === 'tincture').forEach(r => add(r.name));
  shop.products.forEach(p => add(p.match_name));
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

function renderShopList() {
  const box = $('#shop-list');
  if (!box) return;
  const q = (ui.shopQ || '').toLowerCase();
  const f = ui.shopFilter || 'tinct';
  const editable = canEdit('inventory');
  const names = tinctureNames();
  const list = shop.products
    .filter(p => f === 'all' || (f === 'linked' ? p.match_name && !p.ignored : looksLikeTincture(p) && !p.ignored))
    .filter(p => !q || p.title.toLowerCase().includes(q) || (p.match_name || '').toLowerCase().includes(q));
  box.innerHTML = list.map(p => {
    const value = p.ignored ? LINK_IGNORE : p.match_name || LINK_NONE;
    const sizes = (p.variants || []).length > 1 ? ` · ${p.variants.map(v => `${esc(v.title)} ${v.available}`).join(', ')}` : '';
    const s = p.match_name && !p.ignored ? stockFor(p.match_name) : null;
    return `<div class="shop-row ${p.available <= p.low_at && p.match_name && !p.ignored ? 'low' : ''}">
      <div class="shop-info"><b>${esc(p.title)}</b><small>${p.available} in stock${sizes}${p.status && p.status !== 'ACTIVE' ? ' · not active' : ''}${s && !brewingFor(p.match_name) && s.low ? ' · <span class="shop-warn">low, nothing brewing</span>' : ''}</small></div>
      <div class="shop-ctrls">
        <select data-link="${esc(p.product_id)}" ${editable ? '' : 'disabled'} aria-label="Tincture for ${esc(p.title)}">
          <option value="${LINK_NONE}" ${value === LINK_NONE ? 'selected' : ''}>Not linked</option>
          <option value="${LINK_SELF}">Link as “${esc(cleanTitle(p.title))}”</option>
          ${names.map(n => `<option value="${esc(n)}" ${value === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
          <option value="${LINK_IGNORE}" ${value === LINK_IGNORE ? 'selected' : ''}>Not a tincture</option>
        </select>
        <label class="lowat">Low at <input type="number" min="0" max="9999" inputmode="numeric" data-lowat="${esc(p.product_id)}" value="${p.low_at}" ${editable ? '' : 'disabled'}></label>
      </div>
    </div>`;
  }).join('') || '<p class="fineprint">No products here.</p>';
}

async function saveShopLink(id, changes) {
  const p = shop.products.find(x => x.product_id === id);
  if (!p) return;
  Object.assign(p, changes);
  try { localStorage.setItem(SHOP_KEY, JSON.stringify(shop)); } catch (e) { /* cache only */ }
  const { error } = await sb.from('shop_products').update(changes).eq('studio_id', member.studioId).eq('product_id', id);
  if (error) toast(navigator.onLine ? 'Couldn\'t save that link. Try again.' : 'Connect to the internet to change links.');
}

function shopLinksSheet() {
  openSheet(`<div class="sheet-head"><h2>Shopify products</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <p class="fineprint" style="text-align:left;margin:0 0 12px">Link each Shopify product to the tincture it is. When a linked product drops to its “low at” number and nothing is brewing for it, it shows on Home and sends a morning notification.</p>
    <label class="search" style="margin-bottom:10px">${ICONS.search}<input type="search" id="shop-q" placeholder="Search products…" value="${esc(ui.shopQ || '')}" aria-label="Search Shopify products"></label>
    <div class="chips">${[['tinct', 'Tinctures'], ['linked', 'Linked'], ['all', 'All products']].map(([v, l]) =>
      `<button class="chip" data-shopf="${v}" aria-pressed="${(ui.shopFilter || 'tinct') === v}">${l}</button>`).join('')}</div>
    <div id="shop-list" class="shop-list"></div>`, sheet => {
    renderShopList();
    $('#shop-q', sheet).oninput = e => { ui.shopQ = e.target.value; renderShopList(); };
    sheet.addEventListener('click', e => {
      const c = e.target.closest('[data-shopf]');
      if (!c) return;
      ui.shopFilter = c.dataset.shopf;
      $$('[data-shopf]', sheet).forEach(x => x.setAttribute('aria-pressed', String(x === c)));
      renderShopList();
    });
    sheet.addEventListener('change', e => {
      const sel = e.target.closest('[data-link]');
      if (sel) {
        const p = shop.products.find(x => x.product_id === sel.dataset.link);
        const v = sel.value;
        const changes = v === LINK_IGNORE ? { match_name: null, ignored: true }
          : v === LINK_NONE ? { match_name: null, ignored: false }
          : { match_name: v === LINK_SELF ? cleanTitle(p.title) : v, ignored: false };
        saveShopLink(sel.dataset.link, changes).then(renderShopList);
        return;
      }
      const low = e.target.closest('[data-lowat]');
      if (low) saveShopLink(low.dataset.lowat, { low_at: Math.max(0, Math.round(Number(low.value) || 0)) });
    });
  });
}

/* ---------- Live updates (Supabase Realtime) ---------- */

// Every open app listens for changes to the studio's items and applies them the moment
// they happen. Only the changed item travels, not the whole studio.
let liveChannel = null;
let heldWhileEditing = false; // a change arrived while a form was open

function startLive() {
  if (!sb || !session || !member || liveChannel) return;
  const studio = member.studioId;
  liveChannel = sb.channel(`studio-${studio}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `studio_id=eq.${studio}` }, applyLive)
    // Deletes can't be filtered by Realtime, so take them all and check the studio here.
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: TABLE }, applyLive)
    // Shopify stock changes arrive in a burst each hourly sync; reload once it settles.
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shop_products', filter: `studio_id=eq.${studio}` }, scheduleShopLoad)
    .subscribe(status => {
      // On first connect and after any reconnect, catch up on anything missed.
      if (status === 'SUBSCRIBED') { pullChanges(); loadShop(); }
    });
}

function stopLive() {
  if (liveChannel) { sb?.removeChannel(liveChannel); liveChannel = null; }
}

function applyLive(payload) {
  if (!member) return;
  const row = payload.eventType === 'DELETE' ? payload.old : payload.new;
  if (!row || (row.studio_id && row.studio_id !== member.studioId) || !COLLECTIONS.includes(row.collection)) return;
  // Someone is mid-form: swapping data under an open form could lose their edits.
  if ($('#sheet-root').firstChild) { heldWhileEditing = true; return; }
  const key = `${row.collection}/${row.id}`;
  const synced = loadSynced();
  const list = state[row.collection];
  const idx = list.findIndex(x => x.id === row.id);
  // This phone has its own unsaved change to the same item: it uploads next and wins.
  if (idx >= 0 && synced[key] !== hash(JSON.stringify(list[idx]))) return;
  if (payload.eventType === 'DELETE') {
    if (idx < 0) return;
    list.splice(idx, 1);
    delete synced[key];
  } else {
    const h = hash(JSON.stringify(row.data));
    if (idx >= 0 && synced[key] === h) return; // our own change coming back
    if (idx >= 0) list[idx] = row.data; else list.push(row.data);
    synced[key] = h;
  }
  storeSynced(synced);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* cache only */ }
  if (!document.activeElement?.matches('input, textarea, select')) render();
}

/* ---------- PIN unlock ---------- */

// A PIN set on this device unlocks the app instead of typing the email and password.
// The sign-in itself stays saved on the device; the PIN is stored only as a salted hash.
const PIN_KEY = 'mtws-pin-v1';
const PIN_LEN = 4;
const LOCK_AFTER_MS = 5 * 60 * 1000; // lock again after 5 minutes in the background
let pinTries = 0;

function pinRecord() {
  try {
    const r = JSON.parse(localStorage.getItem(PIN_KEY));
    return r && session && r.user === session.user.id ? r : null;
  } catch (e) { return null; }
}

async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 150000, hash: 'SHA-256' }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

// The keypad, used both for unlocking and for setting a PIN.
function pinPadHTML(title, sub) {
  return `<div class="pin-box">
    <img class="pin-logo" src="icons/logo.png" alt="Mountain Trails Wellness Studio">
    <h2 class="pin-title">${title}</h2>
    <p class="pin-sub">${sub}</p>
    <div class="pin-dots" aria-hidden="true">${'<i></i>'.repeat(PIN_LEN)}</div>
    <p class="pin-msg" role="alert"></p>
    <div class="pin-keys">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-k="${n}">${n}</button>`).join('')}
      <span></span><button type="button" data-k="0">0</button>
      <button type="button" data-k="back" aria-label="Delete">${ICONS.back}</button>
    </div>
  </div>`;
}

// Wires a keypad; calls onDone(pin) once PIN_LEN digits are in. Returns a reset(msg) helper.
function bindPinPad(root, onDone) {
  let entry = '';
  const dots = () => $$('.pin-dots i', root).forEach((d, i) => d.classList.toggle('on', i < entry.length));
  const press = k => {
    if (k === 'back') entry = entry.slice(0, -1);
    else if (entry.length < PIN_LEN) entry += k;
    dots();
    if (entry.length === PIN_LEN) { const pin = entry; setTimeout(() => onDone(pin), 120); }
  };
  root.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); });
  const onKey = e => {
    if (!root.isConnected) return document.removeEventListener('keydown', onKey);
    if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('back');
  };
  document.addEventListener('keydown', onKey);
  return (msg = '', shake = false) => {
    entry = ''; dots();
    $('.pin-msg', root).textContent = msg;
    if (shake) { const d = $('.pin-dots', root); d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); }
  };
}

// Covers the app until the right PIN is entered.
function showLock() {
  const rec = pinRecord();
  if (!rec || $('#pin-lock')) return;
  const el = document.createElement('div');
  el.id = 'pin-lock';
  el.className = 'pin-lock';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  const name = session?.user?.user_metadata?.name;
  el.innerHTML = pinPadHTML(name ? `Welcome back, ${esc(name)}` : 'Welcome back', 'Enter your PIN') +
    '<button class="linkbtn pin-forgot" type="button">Forgot PIN? Sign in with password</button>';
  document.body.appendChild(el);
  const reset = bindPinPad(el, async pin => {
    if (await hashPin(pin, rec.salt) === rec.hash) { pinTries = 0; el.remove(); return; }
    pinTries++;
    if (pinTries >= 5) { pinTries = 0; el.remove(); forgetPinAndSignOut('Too many wrong PINs. Please sign in with your password.'); return; }
    reset(`That PIN isn't right. ${5 - pinTries} ${5 - pinTries === 1 ? 'try' : 'tries'} left.`, true);
  });
  $('.pin-forgot', el).onclick = () => { el.remove(); forgetPinAndSignOut(); };
}

async function forgetPinAndSignOut(message = '') {
  localStorage.removeItem(PIN_KEY);
  stopLive();
  await sb?.auth.signOut();
  session = null;
  showSignIn(message);
}

// Settings → Set / change PIN: enter it twice.
function setPinFlow() {
  openSheet(`<div class="sheet-head"><h2>${pinRecord() ? 'Change PIN' : 'Set a PIN'}</h2><button class="iconbtn" data-close aria-label="Close">${ICONS.close}</button></div>
    <div class="pin-sheet">${pinPadHTML('Choose a 4-digit PIN', 'You\'ll use it to open the app on this device.')}</div>`, sheet => {
    let first = null;
    const reset = bindPinPad(sheet, async pin => {
      if (!first) {
        first = pin;
        $('.pin-title', sheet).textContent = 'Enter it again';
        $('.pin-sub', sheet).textContent = 'Just to make sure.';
        reset();
        return;
      }
      if (pin !== first) {
        first = null;
        $('.pin-title', sheet).textContent = 'Choose a 4-digit PIN';
        $('.pin-sub', sheet).textContent = 'You\'ll use it to open the app on this device.';
        reset('Those didn\'t match. Try again.', true);
        return;
      }
      const salt = crypto.getRandomValues(new Uint32Array(4)).join('-');
      localStorage.setItem(PIN_KEY, JSON.stringify({ user: session.user.id, salt, hash: await hashPin(pin, salt) }));
      closeSheet(); render();
      toast('PIN set. Use it to open the app on this device.');
    });
  });
}

/* ---------- Sign in ---------- */

function showSignIn(message = '') {
  document.body.classList.add('signed-out');
  closeSheet();
  $('#view').innerHTML = `
    <div class="signin">
      <img class="home-logo" src="icons/logo.png" alt="Mountain Trails Wellness Studio">
      <div class="rule"></div>
      <h1>Welcome back</h1>
      <p class="fineprint">Sign in to see your tinctures, salves and recipes.</p>
      ${sb ? `<form id="signin-form">
        <label class="field"><span>Email</span><input type="email" name="email" autocomplete="username" required></label>
        <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
        <p class="form-error" id="signin-error" role="alert">${esc(message)}</p>
        <button class="btn block" type="submit">Sign in</button>
        <button class="linkbtn" type="button" id="forgot">Forgot password?</button>
      </form>` : `<p class="form-error">Can't reach the sign-in service right now. Check the internet connection and reopen the app.</p>`}
    </div>`;
  const form = $('#signin-form');
  if (!form) return;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Signing in…';
    const { error } = await sb.auth.signInWithPassword({ email: form.email.value.trim(), password: form.password.value });
    if (!error && !localStorage.getItem(PIN_KEY) && window.crypto?.subtle) setTimeout(() => toast('Tip: set a PIN in Settings → Security to skip signing in next time.', 7000), 2500);
    if (error) {
      btn.disabled = false; btn.textContent = 'Sign in';
      $('#signin-error').textContent = /invalid/i.test(error.message) ? 'That email or password isn\'t right.' : navigator.onLine ? error.message : 'You\'re offline. Connect to the internet to sign in.';
    }
  });
  $('#forgot').onclick = async () => {
    const email = form.email.value.trim();
    if (!email) { $('#signin-error').textContent = 'Type your email above first, then tap "Forgot password?"'; return; }
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    $('#signin-error').textContent = error ? 'Couldn\'t send the email. Try again in a minute.' : 'Check your email for a link to set a new password.';
  };
}

// Opened from the "reset password" email link.
function showNewPassword() {
  openSheet(`
    <div class="sheet-head"><h2>Set a new password</h2></div>
    <form id="np">
      <label class="field"><span>New password</span><input type="password" name="pw" minlength="8" autocomplete="new-password" required></label>
      <p class="form-error" id="np-error" role="alert"></p>
      <button class="btn block" type="submit">Save password</button>
    </form>`, sheet => {
    $('#np', sheet).addEventListener('submit', async e => {
      e.preventDefault();
      const { error } = await sb.auth.updateUser({ password: e.target.pw.value });
      if (error) { $('#np-error', sheet).textContent = error.message; return; }
      closeSheet();
      toast('Password saved. Use it next time you sign in.');
    });
  });
}

async function signOut() {
  if (pendingChanges().count && !confirm('Some changes haven\'t uploaded yet and will be lost if you sign out. Sign out anyway?')) return;
  if (!confirm('Sign out of the app on this phone?')) return;
  await unsubscribePush(); // stop this phone getting the studio's reminders
  stopLive();
  await sb?.auth.signOut();
  localStorage.removeItem(STORE_KEY);
  localStorage.removeItem(SYNCED_KEY);
  localStorage.removeItem(MEMBER_KEY);
  localStorage.removeItem(PIN_KEY);
  localStorage.removeItem(SHOP_KEY);
  shop = { products: [], status: null };
  state = defaultState();
  session = null;
  member = null;
  showSignIn();
}

// Finds which studio this login belongs to and with what role. Uses the last known
// answer when offline.
async function loadMembership() {
  if (!sb || !session) return member;
  try {
    const { data, error } = await sb.from('studio_members').select('studio_id, role').eq('user_id', session.user.id).limit(1);
    if (error) throw error;
    const m = data[0];
    if (member && (!m || m.studio_id !== member.studioId)) {
      // Removed from the studio, or moved: drop what's cached on this phone.
      localStorage.removeItem(STORE_KEY); localStorage.removeItem(SYNCED_KEY);
      state = { ...defaultState(), settings: state.settings };
    }
    member = m ? { studioId: m.studio_id, role: m.role } : null;
    if (member) localStorage.setItem(MEMBER_KEY, JSON.stringify(member)); else localStorage.removeItem(MEMBER_KEY);
  } catch (e) { /* offline: keep the cached membership */ }
  return member;
}

function showNotMember() {
  stopLive();
  document.body.classList.add('signed-out');
  $('#view').innerHTML = `
    <div class="signin">
      <img class="home-logo" src="icons/logo.png" alt="Mountain Trails Wellness Studio">
      <div class="rule"></div>
      <h1>Almost there</h1>
      <p class="fineprint">You're signed in as <b>${esc(session?.user?.email || '')}</b>, but you haven't been added to the studio yet. Ask an owner to add you in Settings → People.</p>
      <button class="btn block" id="retry-member" style="margin-top:16px">Check again</button>
      <button class="linkbtn" id="nm-signout">Sign out</button>
    </div>`;
  $('#retry-member').onclick = () => enterApp();
  $('#nm-signout').onclick = async () => { await sb?.auth.signOut(); session = null; showSignIn(); };
}

async function enterApp() {
  if (sb && session && !(await loadMembership())) return showNotMember();
  document.body.classList.remove('signed-out');
  ui.tab = 'home';
  render();
  setTimeout(checkReminders, 600);
  pullChanges();
  loadShop();
  startLive();
  setTimeout(resumeRecipeDraft, 300);
  // Phones can get a new push address after updates; re-register quietly.
  if (state.settings.notifications && 'Notification' in window && Notification.permission === 'granted') subscribePush();
}

/* ---------- Push notifications (reminders with the app closed) ---------- */

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && !!cfg.vapidPublicKey;

function keyBytes(b64url) {
  const s = atob(b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - b64url.length % 4) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

// Registers this phone with the studio so the daily job can reach it.
async function subscribePush() {
  if (!pushSupported() || !sb || !session || !member) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription()
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.vapidPublicKey) });
    const { error } = await sb.from('push_subscriptions').upsert(
      { endpoint: sub.endpoint, subscription: sub.toJSON(), user_id: session.user.id, studio_id: member.studioId },
      { onConflict: 'endpoint' });
    if (error) throw error;
    if (!state.settings.push) { state.settings.push = true; save(); }
    return true;
  } catch (e) {
    return false;
  }
}

async function unsubscribePush() {
  state.settings.push = false;
  save();
  if (!pushSupported()) return;
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!sub) return;
    if (sb && session) await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  } catch (e) { /* nothing left to clean up */ }
}

async function setNotifications(on, input) {
  if (!on) { state.settings.notifications = false; save(); unsubscribePush(); return; }
  if (!('Notification' in window)) { input.checked = false; toast('Add the app to your Home Screen to turn on notifications.'); return; }
  let perm = Notification.permission;
  if (perm === 'default') perm = await Notification.requestPermission();
  if (perm !== 'granted') { input.checked = false; state.settings.notifications = false; save(); render(); toast('Notifications were not allowed.'); return; }
  state.settings.notifications = true;
  save();
  const pushed = await subscribePush();
  notify('Reminders are on', pushed
    ? 'You\'ll get a notification the morning a batch is ready, even with the app closed.'
    : 'You\'ll get a heads-up when you open the app and a batch is ready.');
}

function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `apothecary-backup-${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function importData(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const lists = ['tinctures', 'salves', 'inventory', 'recipes'];
      if (!lists.some(k => Array.isArray(data[k]))) throw new Error('bad file');
      const count = lists.reduce((n, k) => n + (data[k]?.length || 0), 0);
      const hasData = lists.some(k => state[k].length);
      let mode = 'replace';
      if (hasData) {
        if (confirm(`This file has ${plural(count, 'item')}. Add them to what's already in the app?\n\nOK = add (keeps everything you have)\nCancel = more options`)) mode = 'add';
        else if (!confirm('Replace EVERYTHING in the app with this file instead? This can\'t be undone.')) return;
      }
      if (mode === 'add') {
        let added = 0;
        for (const k of lists) {
          const have = new Set(state[k].map(x => x.id));
          for (const item of data[k] || []) if (!have.has(item.id)) { state[k].push(item); added++; }
        }
        save(); render(); checkReminders(); toast(`Added ${plural(added, 'item')}`);
      } else {
        const base = defaultState();
        state = { ...base, ...data, settings: { ...base.settings, ...state.settings, ...data.settings } };
        save(); render(); checkReminders(); toast(`Loaded ${plural(count, 'item')}`);
      }
    } catch (e) { toast('That file isn\'t an apothecary backup.'); }
  };
  reader.readAsText(file);
}

/* ================= Reminders ================= */

async function notify(title, body) {
  if (!state.settings.notifications || !('Notification' in window) || Notification.permission !== 'granted') return false;
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) await reg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: title });
    else new Notification(title, { body, icon: 'icons/icon-192.png' });
    return true;
  } catch (e) { return false; }
}

// Runs on open, when the app comes back to the foreground, and hourly while open.
// Each batch alerts once, when it's ready.
function checkReminders() {
  const alerts = [];
  for (const kind of ['tincture', 'salve']) {
    for (const b of state[KIND[kind].list]) {
      const info = batchInfo(b);
      if (info.ready && !b.notifiedReady) {
        alerts.push([`${b.name} is ready`, kind === 'tincture' ? 'Time to strain and bottle it.' : b.brewEnd ? 'Done brewing. Time to add the beeswax and pour.' : 'The oil is ready. Time to make the salve.', 'ready']);
        b.notifiedReady = true;
      }
    }
  }
  if (state.settings.shakeReminders && state.lastShakeNotice !== today()) {
    const need = state.tinctures.filter(b => !batchInfo(b).ready && state.shaken[b.id] !== today()).length;
    if (need) alerts.push(['Shake day', `${plural(need, 'jar')} could use a shake today.`]);
    state.lastShakeNotice = today();
  }
  if (!alerts.length) return;
  save();
  // With push on, the morning notification already covered "ready"; just show the in-app banner.
  alerts.forEach(([t, body, kind]) => { if (!(kind === 'ready' && state.settings.push)) notify(t, body); });
  toast(alerts.length === 1 ? `${alerts[0][0]}. ${alerts[0][1]}` : `Reminders: ${alerts.map(a => a[0]).join(' · ')}`, 6000);
}

/* ================= Sheet ================= */

function openSheet(html, mount) {
  const root = $('#sheet-root');
  root.innerHTML = `<div class="scrim"><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  const scrim = $('.scrim', root);
  const sheet = $('.sheet', root);
  // Forms (data-guard) close only with their X: on iPhone a scroll or text selection that ends
  // off the form, or the "ghost" tap after a dropdown or the keyboard closes, lands on the dim
  // background and used to close the form out from under her. Other sheets still close on a
  // real tap outside (one that started and ended on the background).
  const guarded = sheet.querySelector('form[data-guard]');
  let pressedScrim = false;
  scrim.addEventListener('pointerdown', e => { pressedScrim = e.target === scrim; });
  scrim.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) requestCloseSheet();
    else if (e.target === scrim && pressedScrim && !guarded) closeSheet();
    pressedScrim = false;
  });
  if (guarded) ['input', 'change'].forEach(t => guarded.addEventListener(t, () => { sheet.dataset.dirty = '1'; }));
  document.body.style.overflow = 'hidden';
  mount?.(sheet);
  const first = sheet.querySelector('input:not([type=hidden]), select, textarea, button');
  if (first && first.matches('input, select, textarea') && !matchMedia('(pointer: coarse)').matches) first.focus();
}

function requestCloseSheet() {
  const sheet = $('#sheet-root .sheet');
  const guarded = sheet?.querySelector('form[data-guard]');
  if (sheet && guarded && sheet.dataset.dirty && !confirm(guarded.dataset.guard)) return;
  sheet?.dispatchEvent(new Event('discard'));
  closeSheet();
}

function closeSheet() {
  const wasShopList = !!$('#shop-list');
  $('#sheet-root').innerHTML = '';
  document.body.style.overflow = '';
  if (heldWhileEditing) { heldWhileEditing = false; setTimeout(pullChanges, 50); }
  if (updateWaiting) setTimeout(reloadForUpdate, 300);
  if (wasShopList) render();
}

// Esc closes simple sheets only. Forms ignore it: on a Mac, Esc is also how you dismiss the
// browser's autofill and spelling pop-ups, which used to close the form (or ask to discard it).
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !$('#sheet-root').firstChild || $('#sheet-root form[data-guard]')) return;
  requestCloseSheet();
});

/* ================= View bindings ================= */

function kindForTab() { return ui.tab === 'salves' ? 'salve' : 'tincture'; }

function bindView() {
  const v = $('#view');

  v.onclick = e => {
    const t = e.target;
    const shake = t.closest('[data-shake]');
    if (shake) {
      e.stopPropagation();
      const id = shake.dataset.shake;
      if (state.shaken[id] === today()) delete state.shaken[id]; else state.shaken[id] = today();
      save(); render(); return;
    }
    const filter = t.closest('[data-filter]');
    if (filter) { ui.filters[filter.dataset.filter] = filter.dataset.val; render(); return; }
    const wk = t.closest('[data-week]');
    if (wk) { ui.calWeek = wk.dataset.week === '0' ? 0 : (ui.calWeek || 0) + Number(wk.dataset.week); render(); return; }
    const day = t.closest('[data-day]');
    if (day) {
      const due = allBatches().filter(x => x.b.ready === day.dataset.day);
      if (due.length === 1) batchDetail(due[0].kind, due[0].b.id); else if (due.length) dayList(day.dataset.day);
      return;
    }
    const check = t.closest('[data-check]');
    if (check) {
      const item = state.inventory.find(x => x.id === check.dataset.id);
      if (item && canEdit('inventory')) {
        const f = check.dataset.check;
        item[f] = item[f] ? null : today();
        save(); render();
        const bw = bottledWord(item.type).toLowerCase();
        toast(isComplete(item) && TAB_FOR_TYPE[item.type] ? `${item.name} is ${bw} and labeled. Moved to Finished ✓`
          : item[f] ? `${item.name}: ${f === 'bottled' ? bw : 'labeled'} ✓` : `${item.name}: unchecked ${f === 'bottled' ? bw : 'labeled'}`);
      }
      return;
    }
    const goBtn = t.closest('[data-go]');
    if (goBtn) {
      const tab = goBtn.dataset.go;
      if (tab === 'inventory') ui.filters.todo = goBtn.dataset.goTodo || 'all';
      if (goBtn.dataset.goFilter && ui.filters[tab] !== undefined) ui.filters[tab] = goBtn.dataset.goFilter;
      else if (ui.filters[tab] !== undefined && tab !== 'recipes') ui.filters[tab] = 'all';
      return go(tab);
    }
    const rtab = t.closest('[data-rtab]');
    if (rtab) { ui.recipeTab = rtab.dataset.rtab; render(); return; }

    const ob = t.closest('[data-open-batch]');
    if (ob) return batchDetail(ob.dataset.kind, ob.dataset.openBatch);
    const oi = t.closest('[data-open-item]');
    if (oi) return itemForm(state.inventory.find(i => i.id === oi.dataset.openItem));
    const orc = t.closest('[data-open-recipe]');
    if (orc) { ui.recipeId = orc.dataset.openRecipe; ui.recipeTab = 'details'; render(); window.scrollTo(0, 0); return; }

    const act = t.closest('[data-act]')?.dataset.act;
    if (act === 'add-batch') batchForm(kindForTab());
    else if (act === 'home-add-tincture') batchForm('tincture');
    else if (act === 'home-add-salve') batchForm('salve');
    else if (act === 'add-item') itemForm();
    else if (act === 'add-recipe') recipeForm();
    else if (act === 'add-ingredient') ingredientForm();
    else if (act === 'add-tea') recipeForm(null, 'tea');
    else if (act === 'log-tea') {
      const r = state.recipes.find(x => x.id === ui.recipeId);
      itemForm(null, { name: r.name, type: 'tea', date: today() });
    }
    else if (act === 'recipe-back') { ui.recipeId = null; render(); }
    else if (act === 'edit-recipe') recipeForm(state.recipes.find(r => r.id === ui.recipeId));
    else if (act === 'batch-from-recipe') {
      const r = state.recipes.find(x => x.id === ui.recipeId);
      ui.tab = r.type === 'salve' ? 'salves' : 'infusing';
      ui.recipeId = null;
      render();
      batchForm(r.type, null, r.id);
    }
    else if (act === 'export') exportData();
    else if (act === 'sign-out') signOut();
    else if (act === 'sync-now') pullChanges().then(() => toast(syncText()));
    else if (act === 'refresh-app') refreshApp();
    else if (act === 'set-pin') setPinFlow();
    else if (act === 'brew-low') {
      const name = t.closest('[data-act]').dataset.name;
      const recipe = state.recipes.find(r => r.type === 'tincture' && sameName(r.name, name));
      if (canEdit('tinctures')) batchForm('tincture', null, recipe?.id, name); else go('infusing');
    }
    else if (act === 'shop-links') shopLinksSheet();
    else if (act === 'shop-sync') syncShopNow();
    else if (act === 'trend-all') { ui.trendAll = !ui.trendAll; render(); }
    else if (act === 'low-all') { ui.lowAll = !ui.lowAll; render(); }
    else if (act === 'tsort') { state.settings.tinctureSort = t.closest('[data-act]').dataset.val; save(); render(); }
    else if (act === 'alert-all') {
      const n = Math.max(0, Math.min(9999, Math.round(Number($('#alert-all').value) || 0)));
      const linked = shop.products.filter(p => p.match_name && !p.ignored);
      if (confirm(`Set the alert number to ${n} for all ${linked.length} linked products?`)) {
        Promise.all(linked.map(p => saveShopLink(p.product_id, { low_at: n }))).then(() => { render(); toast(`All alerts set to ${n}.`); });
      }
    }
    else if (act === 'clear-pin') { if (confirm('Turn off the PIN on this device?')) { localStorage.removeItem(PIN_KEY); render(); toast('PIN turned off.'); } }
  };

  v.onkeydown = e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button]')) { e.preventDefault(); e.target.click(); }
  };

  const invQ = $('#inv-q', v);
  if (invQ) invQ.oninput = () => { ui.search.inventory = invQ.value; rerenderKeepingFocus('#inv-q'); };
  const invT = $('#inv-type', v);
  if (invT) invT.onchange = () => { ui.filters.inventory = invT.value; render(); };
  const batchQ = $('#batch-q', v);
  if (batchQ) batchQ.oninput = () => { ui.search.batches = batchQ.value; rerenderKeepingFocus('#batch-q'); };
  const ingQ = $('#ing-q', v);
  if (ingQ) ingQ.oninput = () => { ui.search.ing = ingQ.value; rerenderKeepingFocus('#ing-q'); };
  v.querySelectorAll('[data-open-ing]').forEach(el => { el.onclick = () => ingredientDetail(el.dataset.openIng); });
  const recQ = $('#rec-q', v);
  if (recQ) recQ.oninput = () => { ui.search.recipes = recQ.value; rerenderKeepingFocus('#rec-q'); };

  $$('[data-setting]', v).forEach(inp => inp.onchange = () => {
    const key = inp.dataset.setting;
    if (key === 'notifications') return setNotifications(inp.checked, inp);
    state.settings[key] = inp.checked;
    save();
  });
  const imp = $('#import', v);
  if (imp) imp.onchange = () => { if (imp.files[0]) importData(imp.files[0]); imp.value = ''; };
  if ($('#people-list', v)) bindPeople(v);
  $$('[data-unreleased]', v).forEach(cb => cb.onchange = async () => {
    await saveShopLink(cb.dataset.unreleased, { unreleased: cb.checked });
    render();
    toast(cb.checked ? 'Marked not released. It won\'t show in Low stock.' : 'Released. Low stock alerts are back on for it.');
  });
  $$('[data-alertat]', v).forEach(inp => inp.onchange = async () => {
    const n = Math.max(0, Math.min(9999, Math.round(Number(inp.value) || 0)));
    inp.value = n;
    await saveShopLink(inp.dataset.alertat, { low_at: n });
    render();
  });
  const themeSel = $('#theme', v);
  if (themeSel) themeSel.onchange = () => { state.settings.theme = themeSel.value; save(); applyTheme(); };
  const homeStyle = $('#home-style', v);
  if (homeStyle) homeStyle.onchange = () => {
    state.settings.homeStyle = homeStyle.value;
    save();
    toast(homeStyle.value === 'classic' ? 'Classic Home is on.' : 'Calendar Home is on.');
  };
  const myName = $('#my-name', v);
  if (myName) myName.onchange = async () => {
    const name = myName.value.trim();
    const { error } = sb && session ? await sb.auth.updateUser({ data: { name } }) : { error: true };
    toast(error ? 'Connect to the internet to save your name.' : name ? `Nice to meet you, ${name}.` : 'Name removed.');
  };
}

/* ---------- People (owners only) ---------- */

async function loadPeople() {
  const box = $('#people-list');
  if (!box) return;
  const { data, error } = await sb.from('studio_members').select('*').eq('studio_id', member.studioId).order('email');
  if (error) { box.innerHTML = `<p class="form-error" style="padding:8px 14px">${navigator.onLine ? 'Couldn\'t load people.' : 'Connect to the internet to manage people.'}</p>`; return; }
  box.innerHTML = data.map(p => {
    const me = p.user_id === session.user.id;
    return `<div class="row person">
      <div class="label">${esc(p.email)}${me ? ' <small style="display:inline">(you)</small>' : ''}</div>
      ${p.locked ? `<span class="locked-role">${ROLE_LABEL[p.role]} · Protected</span>` : `<select data-role-for="${p.user_id}" aria-label="Role for ${esc(p.email)}">
        ${['owner', 'editor', 'viewer'].map(r => `<option value="${r}" ${p.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}
      </select>`}
      ${me || p.locked ? '<span class="iconbtn-spacer"></span>' : `<button class="iconbtn" data-remove="${p.user_id}" data-email="${esc(p.email)}" aria-label="Remove ${esc(p.email)}">${ICONS.close}</button>`}
    </div>`;
  }).join('');
}

function bindPeople(v) {
  loadPeople();
  const rpc = async (fn, args, ok) => {
    const { error } = await sb.rpc(fn, args);
    if (error) toast(navigator.onLine ? error.message || 'That didn\'t work. Try again.' : 'Connect to the internet to manage people.');
    else if (ok) toast(ok);
    if (fn === 'set_member_role' && args.p_user === session.user.id) { await loadMembership(); render(); return !error; }
    loadPeople();
    return !error;
  };
  $('#people-list', v).addEventListener('change', e => {
    const sel = e.target.closest('[data-role-for]');
    if (sel) rpc('set_member_role', { p_user: sel.dataset.roleFor, p_role: sel.value }, 'Role updated');
  });
  $('#people-list', v).addEventListener('click', e => {
    const btn = e.target.closest('[data-remove]');
    if (btn && confirm(`Remove ${btn.dataset.email} from the studio? They'll lose access right away.`)) rpc('remove_member', { p_user: btn.dataset.remove }, 'Removed');
  });
  $('#add-person', v).addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    rpc('add_member', { p_email: f.email.value.trim(), p_role: f.role.value }, `Added ${f.email.value.trim()}`).then(ok => { if (ok) f.reset(); });
  });
}

function rerenderKeepingFocus(sel) {
  const pos = $(sel).selectionStart;
  render();
  const el = $(sel);
  el.focus();
  el.setSelectionRange(pos, pos);
}

// Settings → App → Update: saves anything pending, drops the phone's saved copy of the app
// files, and reloads so the newest version from GitHub is used. Data and sign-in are kept.
async function refreshApp() {
  if (!navigator.onLine) { toast('Connect to the internet to get updates.'); return; }
  toast('Getting the latest version…');
  await pushChanges();
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) await reg.update();
    if ('caches' in window) for (const key of await caches.keys()) await caches.delete(key);
  } catch (e) { /* reload anyway */ }
  location.reload();
}

/* ================= Welcome ================= */

// One helpful line for the welcome screen: what's ready, what needs doing, or what's next.
function welcomeLine() {
  const batches = allBatches();
  const ready = batches.filter(x => x.info.ready);
  if (ready.length === 1) return `${ready[0].b.name} is ready`;
  if (ready.length > 1) return `${ready.length} batches are ready`;
  const toBottle = state.inventory.filter(needsBottling).length;
  if (toBottle) return `${toBottle} ${toBottle === 1 ? 'batch' : 'batches'} to bottle`;
  const toLabel = state.inventory.filter(needsLabel).length;
  if (toLabel) return `${toLabel} ${toLabel === 1 ? 'batch' : 'batches'} to label`;
  const next = batches.find(x => !x.info.ready);
  if (next) return `Next up: ${next.b.name}, ${whenText(next.info.left).toLowerCase()}`;
  return '';
}

// Her logo, sketched in ink stroke by stroke (left to right, top to bottom), then filled in
// while the sun (or moon) rises into place. Art comes from logo-art.js (traced from her logo).
function welcomeArt(part) {
  const L = window.LOGO_ART;
  if (!L) return '<img class="w-logo" src="icons/logo.png" alt="">';
  const night = part === 'evening';
  const { cx, cy, r } = L.sun;
  const strokes = L.d.split(/(?=M)/).filter(Boolean).map(p => {
    const [x, y] = p.match(/-?[\d.]+/g).map(Number);
    const delay = (x / L.w) * 0.38 + (y / L.h) * 0.22;
    return `<path class="w-draw" pathLength="1" style="animation-delay:${delay.toFixed(2)}s" d="${p}"/>`;
  }).join('');
  const stars = night ? [[60, 70], [130, 30], [40, 170], [820, 60], [760, 110], [870, 150], [700, 30]].map(([x, y], i) =>
    `<circle class="w-star" style="animation-delay:${0.4 + i * 0.08}s" cx="${x}" cy="${y}" r="4"/>`).join('') : '';
  return `<svg viewBox="0 0 ${L.w} ${L.h}" aria-hidden="true">
    <defs><clipPath id="w-horizon"><rect x="0" y="0" width="${L.w}" height="${cy + r + 2}"/></clipPath></defs>
    ${stars}
    <g clip-path="url(#w-horizon)"><circle class="w-sun ${night ? 'w-moon' : 'w-sunball'}" cx="${cx}" cy="${cy}" r="${r}"/></g>
    <path class="w-ink" fill-rule="evenodd" d="${L.d}"/>
    <g class="w-strokes">${strokes}</g>
  </svg>`;
}

function showWelcome() {
  if ($('#welcome')) return;
  // Reloaded because a new version came out: skip the welcome, just say so.
  let justUpdated = false;
  try { justUpdated = sessionStorage.getItem(UPDATED_KEY) === '1'; sessionStorage.removeItem(UPDATED_KEY); } catch (e) { /* ignore */ }
  if (justUpdated) { setTimeout(() => toast('The app was updated to the latest version.'), 400); return; }
  const h = new Date().getHours();
  const part = h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : 'evening';
  const name = session?.user?.user_metadata?.name;
  const line = session && member ? welcomeLine() : '';
  const el = document.createElement('div');
  el.id = 'welcome';
  el.className = `welcome ${part}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <div class="w-scene">${welcomeArt(part)}</div>
    <div class="w-greet">Good ${part}${name ? `, ${esc(name)}` : ''}</div>
    ${line ? `<div class="w-line">${esc(line)}</div>` : ''}
    <div class="w-skip">Tap to skip</div>`;
  document.body.appendChild(el);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.classList.add('out');
    setTimeout(() => el.remove(), 250);
  };
  el.addEventListener('click', close);
  setTimeout(close, line ? 1800 : 1600);
}

/* ================= Boot ================= */

$$('.ti').forEach(el => { el.innerHTML = ICONS[el.dataset.icon]; });
$$('.tabbar button, .sidebar [data-tab]').forEach(b => b.addEventListener('click', () => { closeSheet(); go(b.dataset.tab); }));

// Supabase email links that expired come back as "#error=...otp_expired..." in the address.
function tidyAuthError() {
  if (!/[#&]error=/.test(location.hash)) return;
  const p = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
  const expired = p.get('error_code') === 'otp_expired';
  setTimeout(() => toast(expired
    ? 'That email link has expired. Sign in with your password, or ask an owner for a new link.'
    : 'That email link didn\'t work. Sign in with your password instead.', 7000), 1800);
}

async function boot() {
  if (sb) {
    const { data } = await sb.auth.getSession();
    session = data.session;
    sb.auth.onAuthStateChange((event, s) => {
      const wasSignedIn = !!session;
      session = s;
      // Supabase calls made directly inside this callback can stall, so defer them.
      if (event === 'PASSWORD_RECOVERY') setTimeout(() => { enterApp(); showNewPassword(); });
      else if (event === 'SIGNED_IN' && !wasSignedIn) setTimeout(enterApp);
      else if (event === 'SIGNED_OUT' && wasSignedIn) setTimeout(() => showSignIn('You\'ve been signed out. Please sign in again.'));
    });
    let updating = false;
    try { updating = sessionStorage.getItem(UPDATED_KEY) === '1'; } catch (e) { /* ignore */ }
    showWelcome();
    if (session) { enterApp(); if (!updating) showLock(); } else showSignIn();
  } else if (cfg.supabaseUrl && state.tinctures.concat(state.salves, state.inventory, state.recipes).length) {
    // The sign-in library couldn't load (offline, first open of the day): use what's on the phone.
    showWelcome();
    enterApp();
  } else {
    showWelcome();
    showSignIn();
  }
}

boot();
// Countdowns only change at midnight, so redraw then (checked hourly), not on a timer.
let renderedDay = today();
setInterval(() => {
  if (document.body.classList.contains('signed-out')) return;
  checkReminders();
  if (today() !== renderedDay && !$('#sheet-root').firstChild) { renderedDay = today(); render(); }
}, 60 * 60 * 1000);
const brewSeenDone = new Set();
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  let crossed = false;
  for (const b of state.salves) {
    if (!b.brewEnd) continue;
    const info = batchInfo(b);
    $$(`[data-brew-left="${b.id}"]`).forEach(el => { el.textContent = leftText(info); });
    $$(`[data-brew-bar="${b.id}"]`).forEach(el => { el.style.width = info.pct + '%'; });
    $$(`[data-brew-pct="${b.id}"]`).forEach(el => { el.textContent = info.pct + '%'; });
    if (info.ready && !brewSeenDone.has(b.id)) { brewSeenDone.add(b.id); crossed = true; }
  }
  if (!crossed) return;
  checkReminders();
  if (!$('#sheet-root').firstChild && !document.activeElement?.matches('input, textarea, select')) render();
}, 30 * 1000);

// Coming back to the app after a minute or more counts as opening it again.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 60 * 1000 && !$('#sheet-root').firstChild) showWelcome();
  if (hiddenAt && Date.now() - hiddenAt > LOCK_AFTER_MS && session) showLock();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || document.body.classList.contains('signed-out')) return;
  if (!$('#sheet-root').firstChild) { render(); checkReminders(); }
  pullChanges();
});
window.addEventListener('online', () => pullChanges());
// Live updates handle changes instantly; this is a safety net in case the connection dropped quietly.
setInterval(() => {
  if (document.visibilityState === 'visible' && !document.body.classList.contains('signed-out')) loadMembership().then(m => m ? (startLive(), pullChanges(), loadShop()) : showNotMember());
}, 5 * 60 * 1000);

/* ---------- Automatic updates ---------- */

// Every open app checks for a new version every few minutes and whenever it comes back on
// screen. When one is published, the service worker swaps in the new files and the app
// reloads itself, but never in the middle of a form or while someone is typing.
async function reloadForUpdate() {
  if ($('#sheet-root').firstChild || document.activeElement?.matches('input, textarea, select')) {
    updateWaiting = true; // closeSheet() or the next blur tries again
    return;
  }
  updateWaiting = false;
  await pushChanges(); // nothing unsaved gets left behind
  try { sessionStorage.setItem(UPDATED_KEY, '1'); } catch (e) { /* ignore */ }
  location.reload();
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; } // very first install, not an update
    reloadForUpdate();
  });
  navigator.serviceWorker.register('sw.js').then(reg => {
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    setInterval(check, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  }).catch(() => {});
  // Finished typing in a search box while an update was waiting.
  document.addEventListener('focusout', () => { if (updateWaiting) setTimeout(reloadForUpdate, 300); });
}
