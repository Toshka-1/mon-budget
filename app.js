'use strict';
/* Mon Budget — appli de suivi de budget, 100 % locale (IndexedDB). */

const APP_VERSION = '1.9.0';
const DATA_VERSION = 1;

/* ============================== Utilitaires ============================== */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = (n) => String(n).padStart(2, '0');
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (arr, f = (x) => x) => arr.reduce((a, x) => a + (f(x) || 0), 0);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const fmtEur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const fmtEur0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const eur = (n) => fmtEur.format(n || 0);
const eur0 = (n) => fmtEur0.format(Math.round(n || 0));
const signed = (n, zeroDec) => (n > 0 ? '+' : n < 0 ? '−' : '') + (zeroDec ? eur0(Math.abs(n)) : eur(Math.abs(n)));
const pct = (n) => (n > 0 ? '+' : '') + Math.round(n * 100) + ' %';

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

const toISO = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const todayISO = () => toISO(new Date());
const curMonth = () => todayISO().slice(0, 7);
const monthOf = (iso) => iso.slice(0, 7);
const monthLabel = (mk) => { const [y, m] = mk.split('-'); return cap(MONTHS[+m - 1]) + ' ' + y; };
const monthShort = (mk) => { const [y, m] = mk.split('-'); return MONTHS_SHORT[+m - 1] + (m === '01' ? ' ' + y.slice(2) : ''); };
const addMonths = (mk, n) => { const [y, m] = mk.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
const daysInMonth = (mk) => { const [y, m] = mk.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const dayLabel = (iso) => { const d = new Date(iso + 'T12:00:00'); const t = todayISO(); if (iso === t) return "Aujourd'hui"; const y = new Date(); y.setDate(y.getDate() - 1); if (iso === toISO(y)) return 'Hier'; return cap(DAYS[d.getDay()]) + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
const shortDate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return +d + ' ' + MONTHS_SHORT[+m - 1] + ' ' + y; };
const monthsBetween = (a, b) => { const out = []; let m = a; while (m <= b) { out.push(m); m = addMonths(m, 1); } return out; };

function parseAmount(s) {
  if (typeof s === 'number') return s;
  s = String(s ?? '').replace(/[\s  €]/g, '');
  if (!s) return null;
  // "1.234,56" -> "1234.56" ; "1,234.56" -> "1234.56"
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else s = s.replace(',', '.');
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}
const normalize = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/* ============================== Stockage ============================== */
const Store = {
  db: null,
  async open() {
    if (this.db) return this.db;
    this.db = await new Promise((res, rej) => {
      const r = indexedDB.open('mon-budget', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return this.db;
  },
  async get(k) {
    try {
      const db = await this.open();
      return await new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    } catch (e) { const v = localStorage.getItem('mb:' + k); return v ? JSON.parse(v) : undefined; }
  },
  async set(k, v) {
    try {
      const db = await this.open();
      await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); });
    } catch (e) { localStorage.setItem('mb:' + k, JSON.stringify(v)); }
  },
};

/* ============================== Données par défaut ============================== */
const DEFAULT_CATEGORIES = [
  // Dépenses
  { id: 'courses', name: 'Courses', icon: '🛒', type: 'expense' },
  { id: 'repas', name: 'Restos & fast-food', icon: '🍔', type: 'expense' },
  { id: 'cash', name: 'Retrait cash', icon: '💵', type: 'expense' },
  { id: 'cadeaux', name: 'Cadeaux', icon: '🎁', type: 'expense' },
  { id: 'voyages', name: 'Voyages', icon: '✈️', type: 'expense' },
  { id: 'sorties', name: 'Sorties & soirées', icon: '🍸', type: 'expense' },
  { id: 'abonnements', name: 'Abonnements & jeux', icon: '🎮', type: 'expense' },
  { id: 'telephone', name: 'Téléphone & internet', icon: '📱', type: 'expense' },
  { id: 'sante', name: 'Santé & sport', icon: '💪', type: 'expense' },
  { id: 'transport', name: 'Transport', icon: '🚗', type: 'expense' },
  { id: 'shopping', name: 'Shopping', icon: '🛍️', type: 'expense' },
  { id: 'ecole', name: 'École', icon: '🎓', type: 'expense' },
  { id: 'logement', name: 'Logement', icon: '🏠', type: 'expense' },
  { id: 'paris', name: 'Paris sportifs (mises)', icon: '🎲', type: 'expense' },
  { id: 'pret', name: 'Prêt', icon: '💳', type: 'expense' },
  { id: 'charges', name: 'Charges fixes', icon: '📄', type: 'expense' },
  { id: 'frais', name: 'Frais bancaires', icon: '🏦', type: 'expense' },
  { id: 'divers', name: 'Divers', icon: '📦', type: 'expense' },
  // Revenus
  { id: 'parents', name: 'Argent des parents', icon: '👪', type: 'income' },
  { id: 'salaire', name: 'Salaire', icon: '💼', type: 'income' },
  { id: 'cadeaux-recus', name: 'Cadeaux reçus', icon: '💝', type: 'income' },
  { id: 'ventes', name: 'Ventes & reventes', icon: '🏷️', type: 'income' },
  { id: 'gains-paris', name: 'Gains paris sportifs', icon: '🍀', type: 'income' },
  { id: 'remboursements', name: 'Remboursements', icon: '↩️', type: 'income' },
  { id: 'petits-revenus', name: 'Petits revenus en ligne', icon: '💻', type: 'income' },
  { id: 'autres-revenus', name: 'Autres revenus', icon: '➕', type: 'income' },
  // Mouvements internes (ni revenu ni dépense)
  { id: 'epargne', name: 'Épargne & virements internes', icon: '🔁', type: 'transfer' },
];

const DEFAULT_ASSETS = [
  { id: 'livret-a', name: 'Livret A', kind: 'livret' },
  { id: 'pea', name: 'PEA (titres)', kind: 'pea' },
  { id: 'pea-especes', name: 'PEA (espèces)', kind: 'cash' },
  { id: 'assurance-vie', name: 'Assurance vie', kind: 'av' },
];

const TRIP_CATS = [
  { id: 'vol', name: 'Vols', icon: '🛫' },
  { id: 'hebergement', name: 'Hébergement', icon: '🏨' },
  { id: 'activite', name: 'Activités', icon: '🎟️' },
  { id: 'transport', name: 'Transport sur place', icon: '🚕' },
  { id: 'repas', name: 'Repas & boissons', icon: '🍽️' },
  { id: 'autre', name: 'Autres frais', icon: '🧾' },
];

function defaultState() {
  return {
    version: DATA_VERSION,
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c, budget: 0 })),
    transactions: [],
    recurring: [],
    trips: [],
    splits: [],
    periods: [],
    assets: DEFAULT_ASSETS.map((a) => ({ ...a })),
    snapshots: [],
    rules: [],
    settings: { lastBackup: null, createdAt: todayISO() },
  };
}

let S = null; // état courant
const UI = { month: curMonth(), recapMonth: curMonth(), search: '', catFilter: '', tripTab: 'budget' };

async function save() { await Store.set('state', S); }

function migrate(st) {
  const base = defaultState();
  st = { ...base, ...st };
  st.settings = { ...base.settings, ...(st.settings || {}) };
  for (const c of base.categories) if (!st.categories.find((x) => x.id === c.id)) st.categories.push(c);
  // Charges arrêtées : retirées une seule fois des récurrences et des abonnements repérés
  if (!st.settings.stopInit) {
    const re = /GAME ?PASS|OPTION INTERNATIONALE/; const hit = (x) => re.test(normalize(x.label));
    st.settings.stopped = { ...(st.settings.stopped || {}) };
    for (const x of [...st.recurring, ...st.transactions].filter(hit)) st.settings.stopped[subKey(x.label)] = '2026-12-24';
    st.recurring = st.recurring.filter((x) => !hit(x));
    st.settings.stopInit = true;
  }
  // Voyage à Bali : onglet des remboursements d'Emma activé une seule fois
  if (!st.settings.companionInit) {
    const bali = st.trips.filter((t) => /BALI/.test(normalize(t.name)));
    for (const t of bali) if (!t.companion) t.companion = 'Emma';
    if (bali.length) st.settings.companionInit = true;
  }
  st.version = DATA_VERSION;
  return st;
}

/* ============================== Accès données ============================== */
const cat = (id) => S.categories.find((c) => c.id === id) || { id, name: 'Sans catégorie', icon: '❔', type: 'expense' };
const catsOf = (type) => S.categories.filter((c) => c.type === type);
const txType = (t) => cat(t.categoryId).type;
const txOfMonth = (mk) => S.transactions.filter((t) => t.date.startsWith(mk));
function totals(txs) {
  let inc = 0, exp = 0, tr = 0;
  for (const t of txs) { const ty = txType(t); if (ty === 'income') inc += t.amount; else if (ty === 'expense') exp += t.amount; else tr += t.amount; }
  return { inc: round2(inc), exp: round2(exp), net: round2(inc - exp), tr: round2(tr) };
}
function byCategory(txs, type) {
  const m = new Map();
  for (const t of txs) if (txType(t) === type) m.set(t.categoryId, (m.get(t.categoryId) || 0) + t.amount);
  return [...m.entries()].map(([id, v]) => ({ id, v: round2(v) })).sort((a, b) => b.v - a.v);
}
function firstMonth() {
  let m = curMonth();
  for (const t of S.transactions) if (t.date.slice(0, 7) < m) m = t.date.slice(0, 7);
  return m;
}
/** Mois complets précédents (pour les moyennes), au plus n. */
function prevMonths(mk, n) {
  const fm = firstMonth(); const out = [];
  for (let i = 1; i <= n; i++) { const m = addMonths(mk, -i); if (m < fm) break; out.push(m); }
  return out;
}
function avgCatOver(months, catId) { if (!months.length) return 0; return sum(months, (m) => sum(txOfMonth(m).filter((t) => t.categoryId === catId), (t) => t.amount)) / months.length; }
function sortedSnapshots() { return [...S.snapshots].sort((a, b) => a.month.localeCompare(b.month)); }
function wealthMonths() { return [...new Set(S.snapshots.map((s) => s.month))].sort(); }
function wealthAt(mk) { return sum(S.snapshots.filter((s) => s.month === mk), (s) => s.value); }
function assetValueAt(assetId, mk) { const s = S.snapshots.find((x) => x.assetId === assetId && x.month === mk); return s ? s.value : null; }
function lastAssetValue(assetId) { const s = sortedSnapshots().filter((x) => x.assetId === assetId); return s.length ? s[s.length - 1] : null; }

/* ============================== Récurrences ============================== */
function applyRecurring() {
  const cm = curMonth(); const today = new Date().getDate(); let added = 0;
  for (const r of S.recurring) {
    if (!r.active) continue;
    let m = r.lastApplied ? addMonths(r.lastApplied, 1) : (r.startMonth || cm);
    while (m <= cm) {
      const day = Math.min(r.day || 1, daysInMonth(m));
      if (m === cm && today < day) break;
      S.transactions.push({ id: uid(), date: m + '-' + pad(day), amount: r.amount, categoryId: r.categoryId, label: r.label, note: '', source: 'recurring', recurringId: r.id });
      r.lastApplied = m; added++;
      m = addMonths(m, 1);
    }
  }
  return added;
}

/** Opérations fixes du mois en cours dont le jour n'est pas encore arrivé (pas encore dans S.transactions). */
function pendingRecurring(mk) {
  if (mk !== curMonth()) return [];
  return S.recurring.filter((r) => r.active && (r.lastApplied || '') < mk && (r.startMonth || mk) <= mk)
    .map((r) => ({ date: mk + '-' + pad(Math.min(r.day || 1, daysInMonth(mk))), amount: r.amount, categoryId: r.categoryId, label: r.label, pending: true }));
}
const isFixedTx = (t) => !!t.recurringId || t.source === 'recurring' || !!t.pending;
/** Mois complet : ce qui est passé (now) + le fixe encore à venir (pend) = prévu (all). */
function monthForecast(mk) {
  const txs = txOfMonth(mk); const pending = pendingRecurring(mk); const all = [...txs, ...pending];
  const fixedList = all.filter(isFixedTx).sort((a, b) => a.date.localeCompare(b.date));
  return { now: totals(txs), pend: totals(pending), all: totals(all), fixed: totals(fixedList), other: totals(all.filter((t) => !isFixedTx(t))), fixedList };
}

/* ============================== Catégorisation automatique ============================== */
const BUILTIN_RULES = [
  [/RETRAIT|DAB\b/, 'cash'],
  [/CARREFOUR|LECLERC|AUCHAN|LIDL|INTERMARCHE|MONOPRIX|FRANPRIX|CASINO|SUPER U|HYPER U|\bU EXPRESS|ALDI|NETTO|PICARD|GRAND FRAIS|SPAR\b|MAXI ?MARCHE|COOP\b|BIOCOOP|NATURALIA|PRIMEUR|BOULANGERIE|MASSY/, 'courses'],
  [/MC ?DO|MCDONALD|KFC|BURGER|QUICK\b|UBER ?EATS|DELIVEROO|JUST ?EAT|RESTAU|PIZZ|SUSHI|KEBAB|TACOS|STARBUCKS|SUBWAY|BRASSERIE|CAFE\b|O'TACOS|FIVE GUYS|SHAKE ?SHACK/, 'repas'],
  [/BETCLIC|WINAMAX|UNIBET|PMU|PARIONS|FDJ|ZEBET|BWIN|PARIONSSPORT/, 'paris'],
  [/FREE MOBILE|FREE TELECOM|\bFREE\b|SFR|ORANGE|BOUYGUES|SOSH|RED BY/, 'telephone'],
  [/NETFLIX|SPOTIFY|DEEZER|XBOX|GAME ?PASS|MICROSOFT|PLAYSTATION|SONY|STEAM|NINTENDO|DISNEY|PRIME VIDEO|AMAZON PRIME|CANAL|APPLE\.COM|ITUNES|GOOGLE PLAY|YOUTUBE|TWITCH|CHATGPT|OPENAI|ANTHROPIC|CLAUDE/, 'abonnements'],
  [/SNCF|RATP|NAVIGO|UBER(?! ?EATS)|BOLT|BLABLACAR|TOTAL ?ENERGIES|ESSO|SHELL|BP\b|AVIA|STATION|PEAGE|VINCI|SANEF|APRR|PARKING|INDIGO|TRANSDEV|TCL|STAS|LIME\b|DOTT/, 'transport'],
  [/AIRBNB|BOOKING|EXPEDIA|HOTEL|AIR ?FRANCE|EASYJET|RYANAIR|TRANSAVIA|VUELING|SCOOT|GETYOURGUIDE|GET YOUR GUIDE|12GO|AGODA|TRIP\.COM|OPODO|LASTMINUTE/, 'voyages'],
  [/PHARMA|DOCTOLIB|MEDECIN|DENTISTE|OPTIC|BASIC ?FIT|FITNESS|KEEP COOL|ON AIR|MYPROTEIN|DECATHLON|CREATINE|NUTRIMUSCLE|PROZIS/, 'sante'],
  [/AMAZON|FNAC|DARTY|BOULANGER|ZARA|H ?& ?M|UNIQLO|NIKE|ADIDAS|JD SPORTS|SEPHORA|ACTION\b|IKEA|CDISCOUNT|ALIEXPRESS|SHEIN|VINTED|LEBONCOIN/, 'shopping'],
  [/CVEC|ECOLE|UNIVERSITE|CROUS|SCOLARITE|BDE/, 'ecole'],
  [/LOYER|EDF|ENGIE|TOTALENERGIES ELEC|ASSURANCE HABITATION|VEOLIA/, 'logement'],
  [/ECHEANCE PRET|ECH PRET|REMBOURSEMENT PRET|\bPRET\b/, 'pret'],
  [/FRAIS|COTISATION|COMMISSION|OPTION|AGIOS|JAZZ|CARTE VISA|ABONNEMENT BANCAIRE|SOBRIO/, 'frais'],
  [/BAR\b|PUB\b|NICOLAS|V AND B|CINEMA|UGC|PATHE|GAUMONT|FNAC SPECTACLE|TICKETMASTER|DISCOTHEQUE|CLUB\b/, 'sorties'],
];
const BUILTIN_INCOME_RULES = [
  [/BETCLIC|WINAMAX|UNIBET|PMU|PARIONS|FDJ|ZEBET|BWIN/, 'gains-paris'],
  [/FREECASH|PAYPAL|LYDIA|SUMERIA/, 'petits-revenus'],
  [/SALAIRE|PAIE\b|PAYE\b/, 'salaire'],
  [/REMBOURS|AVOIR|CAUTION|CPAM|AMELI|MUTUELLE|RETOUR/, 'remboursements'],
  [/VINTED|LEBONCOIN|TICKETSWAP|REVENTE/, 'ventes'],
];
const TRANSFER_RE = /LIVRET|LDDS|PEA\b|ASSURANCE VIE|EPARGNE|VIR(EMENT)? (PERM|INTERNE)|BOURSORAMA|TRADE REPUBLIC|BOURSE DIRECT/;

function cleanLabel(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^CARTE\s+X\d{4}\s*/i, '')
    .replace(/^(PRLV|PRELEVEMENT)\s+SEPA\s*/i, 'Prélèvement ')
    .replace(/^VIR(EMENT)?\s+(INST(ANTANE)?\s+)?(RECU|EMIS|SEPA)?\s*/i, 'Virement ')
    .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, ' ')
    .replace(/\b(COMMERCE ELECTRONIQUE|PAIEMENT PAR CARTE|CB|DE:|POUR:|REF:|MOTIF:|ID:)\b/gi, ' ')
    .replace(/\b[A-Z0-9]{14,}\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const title = (x) => x.toLowerCase().replace(/(^|[\s\-'])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
  const m = s.match(/^(Prélèvement |Virement )(.*)$/);
  if (m) { if (m[2] === m[2].toUpperCase()) s = m[1] + title(m[2]); }
  else if (s === s.toUpperCase()) s = title(s);
  return s || String(raw || '').trim();
}
function merchantKey(label) {
  const words = normalize(label).replace(/[^A-Z ]/g, ' ').split(' ').filter((w) => w.length >= 3 && !['PRELEVEMENT', 'VIREMENT', 'CARTE', 'PAIEMENT', 'SEPA'].includes(w));
  return words.slice(0, 2).join(' ');
}
function guessCategory(label, isIncome) {
  const n = normalize(label);
  for (const r of S.rules) if (r.pattern && n.includes(r.pattern)) { const ty = cat(r.categoryId).type; if (ty === 'transfer' || (ty === 'income') === isIncome) return r.categoryId; }
  if (TRANSFER_RE.test(n)) return 'epargne';
  const rules = isIncome ? BUILTIN_INCOME_RULES : BUILTIN_RULES;
  for (const [re, id] of rules) if (re.test(n) && S.categories.find((c) => c.id === id)) return id;
  // Même libellé déjà catégorisé à la main ?
  const prev = S.transactions.slice().reverse().find((t) => normalize(t.label) === n && (txType(t) === 'income') === isIncome);
  if (prev) return prev.categoryId;
  return isIncome ? 'autres-revenus' : 'divers';
}
function learnRule(label, categoryId) {
  const key = merchantKey(label);
  if (!key || key.length < 3) return false;
  const ex = S.rules.find((r) => r.pattern === key);
  if (ex) ex.categoryId = categoryId; else S.rules.push({ pattern: key, categoryId });
  return true;
}

/* ============================== CSV ============================== */
function decodeFile(buf) {
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
  return text.replace(/^﻿/, '');
}
function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const sample = lines.slice(0, 10).join('\n');
  const delim = [';', ',', '\t'].map((d) => [d, (sample.match(new RegExp(d === '\t' ? '\t' : '\\' + d, 'g')) || []).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((x) => x.replace(/^="?|"$/g, '').trim())).filter((r) => r.some((x) => x));
}
function parseDate(s) {
  s = String(s || '').trim();
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (m) { let y = +m[3]; if (y < 100) y += 2000; return y + '-' + pad(+m[2]) + '-' + pad(+m[1]); }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  return null;
}
/** Détecte les colonnes d'un relevé bancaire (Société Générale et formats proches). */
function analyzeBankCSV(rows) {
  const hIdx = rows.findIndex((r) => r.some((c) => /date/i.test(c)) && r.some((c) => /montant|d[ée]bit|cr[ée]dit/i.test(c)));
  if (hIdx < 0) throw new Error("Je ne trouve pas la ligne d'en-tête (Date, Libellé, Montant…) dans ce fichier.");
  const h = rows[hIdx].map((c) => normalize(c));
  const find = (...res) => { for (const re of res) { const i = h.findIndex((c) => re.test(c)); if (i >= 0) return i; } return -1; };
  const col = {
    date: find(/DATE (DE L.)?OPERATION/, /DATE DE COMPTABILISATION/, /^DATE$/, /DATE/),
    label: find(/LIBELLE (DE L.)?OPERATION/, /^LIBELLE$/, /LIBELLE/, /DESCRIPTION/),
    detail: find(/DETAIL/, /INFORMATIONS COMPLEMENTAIRES/),
    amount: find(/MONTANT/),
    debit: find(/^DEBIT/),
    credit: find(/^CREDIT/),
  };
  if (col.date < 0 || col.label < 0 || (col.amount < 0 && col.debit < 0 && col.credit < 0)) throw new Error("Colonnes non reconnues. Il me faut au moins Date, Libellé et Montant (ou Débit/Crédit).");
  const out = [];
  for (const r of rows.slice(hIdx + 1)) {
    const date = parseDate(r[col.date]); if (!date) continue;
    let amt;
    if (col.amount >= 0 && r[col.amount]) amt = parseAmount(r[col.amount]);
    else { const d = parseAmount(r[col.debit] || '') || 0; const c = parseAmount(r[col.credit] || '') || 0; amt = round2(c - Math.abs(d)); }
    if (amt == null || amt === 0) continue;
    let rawLabel = r[col.label] || '';
    if (col.detail >= 0 && r[col.detail] && rawLabel.length < 12) rawLabel += ' ' + r[col.detail];
    out.push({ date, amount: amt, raw: rawLabel });
  }
  return out;
}
function prepareImport(items) {
  return items.map((it) => {
    const isIncome = it.amount > 0;
    const label = cleanLabel(it.raw);
    const amount = round2(Math.abs(it.amount));
    const importKey = it.date + '|' + amount.toFixed(2) + '|' + normalize(it.raw);
    let dup = null;
    if (S.transactions.some((t) => t.importKey === importKey)) dup = 'Déjà importée';
    else {
      const d0 = new Date(it.date + 'T12:00:00').getTime();
      const near = S.transactions.find((t) => t.source !== 'csv' && Math.abs(t.amount - amount) < 0.01 && (txType(t) === 'income') === isIncome && Math.abs(new Date(t.date + 'T12:00:00').getTime() - d0) <= 4 * 86400000);
      if (near) dup = 'Déjà saisie ? (' + esc(near.label || cat(near.categoryId).name) + ')';
    }
    return { ...it, label, amount, isIncome, categoryId: guessCategory(it.raw, isIncome), importKey, dup, include: !dup };
  }).sort((a, b) => b.date.localeCompare(a.date));
}

/* ============================== Code d'import (copier / coller) ============================== */
async function decodeImportCode(code) {
  code = String(code || '').trim().replace(/\s+/g, '');
  const m = code.match(/MB1:([A-Za-z0-9_\-=]+)/);
  if (!m) throw new Error('Code non reconnu. Copie bien le bloc entier qui commence par MB1:');
  if (typeof DecompressionStream === 'undefined') throw new Error('Ton navigateur est trop ancien pour ce code : utilise « Restaurer une sauvegarde » avec le fichier.');
  const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
  const bin = Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const data = JSON.parse(await new Response(stream).text());
  if (!data || (!Array.isArray(data.transactions) && !Array.isArray(data.merge))) throw new Error('Code invalide');
  return data;
}
function restoreData(data, onDone) {
  if (Array.isArray(data.merge)) {
    const keys = data.merge.filter((k) => ['trips', 'assets', 'snapshots', 'recurring', 'periods'].includes(k) && Array.isArray(data[k]));
    const doMerge = async () => {
      for (const k of keys) for (const it of data[k]) {
        const idx = k === 'snapshots' ? S.snapshots.findIndex((x) => x.assetId === it.assetId && x.month === it.month) : S[k].findIndex((x) => x.id === it.id);
        if (idx >= 0) S[k][idx] = it; else S[k].push(it);
      }
      await save(); toast('Mise à jour appliquée ✓'); history.replaceState(null, '', location.pathname + '#/home'); render(); if (onDone) onDone();
    };
    const what = keys.map((k) => ({ trips: 'tes voyages', assets: 'tes placements', snapshots: 'les valeurs de tes placements', recurring: 'tes opérations récurrentes' }[k])).join(', ');
    return confirmSheet('Appliquer la mise à jour ?', `Ce code met à jour ${what}. Tes opérations ne sont pas modifiées.`, 'Mettre à jour', doMerge, false);
  }
  const apply = async () => {
    delete data.app; delete data.exportedAt;
    S = migrate(data); applyRecurring(); await save();
    toast('Données chargées ✓ (' + S.transactions.length + ' opérations)');
    if (location.hash.startsWith('#import=')) history.replaceState(null, '', location.pathname + '#/home');
    location.hash = '#/home'; render(); if (onDone) onDone();
  };
  if (!S.transactions.length && !S.snapshots.length) return apply();
  confirmSheet('Remplacer tes données ?', `Ces données contiennent ${data.transactions.length} opérations${data.trips ? ', ' + data.trips.length + ' voyage(s)' : ''}. Ce qui est actuellement dans l'appli sera remplacé.`, 'Remplacer', apply, false);
}
async function encodeExportCode() {
  if (typeof CompressionStream === 'undefined') throw new Error('Non disponible sur ce navigateur : utilise « Exporter une sauvegarde ».');
  const json = JSON.stringify({ app: 'mon-budget', exportedAt: new Date().toISOString(), ...S });
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return 'MB1:' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function shareCode() {
  try {
    const code = await encodeExportCode();
    S.settings.lastBackup = todayISO(); await save();
    const text = 'Mes données Mon Budget du ' + shortDate(todayISO()) + ' :\n' + code;
    if (navigator.share && /iPhone|iPad|Android/i.test(navigator.userAgent)) { await navigator.share({ text }).catch(() => {}); return; }
    await navigator.clipboard.writeText(code); toast('Code copié ✓ Colle-le dans ton message à Claude');
  } catch (err) {
    try { const code = await encodeExportCode(); await navigator.clipboard.writeText(code); toast('Code copié ✓'); } catch (e) { toast(err.message || 'Impossible de créer le code'); }
  }
}
async function pasteImport() {
  let text = '';
  try { if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText(); } catch (e) { text = ''; }
  if (text && text.includes('MB1:')) {
    try { return restoreData(await decodeImportCode(text)); } catch (err) { toast(err.message); }
  }
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>Coller le code</h3><span style="width:50px"></span></div>
    <p class="small muted" style="margin-top:0">Copie le code envoyé par Claude (il commence par <b>MB1:</b>), puis colle-le ici.</p>
    <textarea class="input" id="codeIn" rows="6" placeholder="MB1:…" style="font-family:ui-monospace,monospace;font-size:12px"></textarea>
    <button class="btn primary block" data-a="ok" style="margin-top:12px">Charger les données</button>`, (sh) => {
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      try { const d = await decodeImportCode($('#codeIn', sh).value); closeSheet(); restoreData(d); } catch (err) { toast(err.message); }
    };
  });
}

/* ============================== Export ============================== */
function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const file = new File([blob], filename, { type: mime });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
    navigator.share({ files: [file], title: filename }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function exportJSON() {
  S.settings.lastBackup = todayISO(); save();
  download('budget-sauvegarde-' + todayISO() + '.json', JSON.stringify({ app: 'mon-budget', exportedAt: new Date().toISOString(), ...S }, null, 1), 'application/json');
}
function exportCSV() {
  const lines = [['Date', 'Type', 'Catégorie', 'Libellé', 'Montant', 'Voyage', 'Note'].join(';')];
  for (const t of [...S.transactions].sort((a, b) => a.date.localeCompare(b.date))) {
    const c = cat(t.categoryId); const ty = c.type === 'income' ? 'Revenu' : c.type === 'expense' ? 'Dépense' : 'Virement interne';
    const trip = t.tripId ? (S.trips.find((x) => x.id === t.tripId) || {}).name || '' : '';
    lines.push([t.date, ty, c.name, t.label, String(c.type === 'expense' ? -t.amount : t.amount).replace('.', ','), trip, t.note || ''].map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(';'));
  }
  download('budget-operations-' + todayISO() + '.csv', '﻿' + lines.join('\r\n'), 'text/csv');
}

/* ============================== Analyses ============================== */
function computeInsights() {
  const out = [];
  const cm = curMonth();
  const full = prevMonths(cm, 6); // mois complets précédents
  if (!S.transactions.length) return out;
  const nFull = full.length || 1;
  const avgExp = full.length ? sum(full, (m) => totals(txOfMonth(m)).exp) / nFull : totals(txOfMonth(cm)).exp;
  const avgInc = full.length ? sum(full, (m) => totals(txOfMonth(m)).inc) / nFull : totals(txOfMonth(cm)).inc;

  const avgTrips = avgCatOver(full, 'voyages');
  // 1. Taux d'épargne
  if (avgInc > 0) {
    const rate = (avgInc - avgExp) / avgInc;
    out.push({ ic: rate >= 0.2 ? '🟢' : rate >= 0 ? '🟡' : '🔴', title: "Taux d'épargne : " + Math.round(rate * 100) + ' %',
      text: `Sur les ${full.length || 1} derniers mois, tu gagnes en moyenne ${eur0(avgInc)}/mois et tu dépenses ${eur0(avgExp)}/mois` + (avgTrips > 20 ? ` (dont ${eur0(avgTrips)}/mois de voyages : hors voyages, ton taux serait de ${Math.round(((avgInc - avgExp + avgTrips) / avgInc) * 100)} %)` : '') + (rate < 0.2 ? '. Viser 20 % est un bon repère.' : '. Bien joué, continue comme ça.'), score: rate < 0 ? 900 : 100 });
  }

  // 2. Frais bancaires et de placement
  const months12 = prevMonths(cm, 12);
  if (months12.length) {
    const frais = sum(months12, (m) => sum(txOfMonth(m).filter((t) => t.categoryId === 'frais'), (t) => t.amount)) / months12.length * 12;
    if (frais > 30) out.push({ ic: '🏦', title: `${eur0(frais)}/an de frais bancaires et de placement`, text: "Carte, options, commissions… Vérifie ce que couvre chaque frais. Une banque en ligne avec carte gratuite et un contrat d'assurance vie sans frais d'entrée ni frais fixes peuvent faire tomber une bonne partie de ce montant.", gain: frais * 0.6, score: frais * 0.6 });
  }

  // 3. Cash non suivi
  const cashAvg = avgCatOver(full, 'cash');
  if (cashAvg > 40) out.push({ ic: '💵', title: `${eur0(cashAvg)}/mois retirés en liquide`, text: `Soit environ ${eur0(cashAvg * 12)}/an dont tu ne sais pas où ils partent. Note tes dépenses en espèces dans l'appli, ou paye par carte : c'est souvent là que se cachent les petites fuites.`, gain: cashAvg * 12 * 0.2, score: cashAvg * 12 * 0.2 });

  // 4. Catégories en hausse ce mois-ci (comparé à la moyenne) — projection sur le mois entier
  const dayFrac = Math.min(1, new Date().getDate() / daysInMonth(cm));
  if (full.length >= 2) {
    for (const { id, v } of byCategory(txOfMonth(cm), 'expense')) {
      if (['voyages', 'pret', 'charges', 'frais'].includes(id)) continue;
      const avg = avgCatOver(full, id);
      if (avg > 15 && v > avg * 1.3 && v - avg > 20) out.push({ ic: '📈', title: `${cat(id).name} : déjà ${eur0(v)} ce mois-ci`, text: `C'est ${Math.round((v / avg - 1) * 100)} % de plus que ta moyenne (${eur0(avg)}/mois), alors que le mois n'est fait qu'à ${Math.round(dayFrac * 100)} %.`, score: v - avg });
    }
  }

  // 5. Courses : potentiel si tu restais au niveau de ton meilleur mois
  if (full.length >= 3) {
    const vals = full.map((m) => sum(txOfMonth(m).filter((t) => t.categoryId === 'courses'), (t) => t.amount)).filter((v) => v > 0);
    if (vals.length >= 3) {
      const avg = sum(vals) / vals.length; const best = Math.min(...vals);
      if (avg - best > 25) out.push({ ic: '🛒', title: `Courses : ${eur0(avg)}/mois en moyenne`, text: `Ton mois le plus économe était à ${eur0(best)}. Faire une liste, comparer avec un drive (Leclerc, Lidl) et cuisiner en lot peut te rapprocher de ce niveau.`, gain: (avg - best) * 12 * 0.5, score: (avg - best) * 6 });
    }
  }

  // 6. Restos / fast-food
  const repasAvg = avgCatOver(full, 'repas');
  if (repasAvg > 30) out.push({ ic: '🍔', title: `Restos & fast-food : ${eur0(repasAvg)}/mois`, text: `Diviser par deux te ferait gagner environ ${eur0(repasAvg * 6)}/an.`, gain: repasAvg * 6, score: repasAvg * 6 });

  // 6b. Abonnements détectés et hausses de prix
  const detected = detectSubscriptions().filter((x) => x.active && !x.fixed);
  for (const x of detected.filter((y) => y.increase > 0)) out.push({ ic: '⬆️', title: `${x.label} a augmenté de ${eur(x.increase)}`, text: `Il passe de ${eur(x.prevAmount)} à ${eur(x.monthly)} par mois, soit ${eur0(x.increase * 12)} de plus par an. C'est le bon moment pour vérifier si tu l'utilises assez.`, gain: x.increase * 12, score: 200 + x.increase * 12 });
  // 7. Abonnements
  const subs = avgCatOver(full, 'abonnements') + avgCatOver(full, 'telephone');
  if (subs > 15) out.push({ ic: '🎮', title: `Abonnements & téléphone : ${eur0(subs * 12)}/an`, text: "Fais le tri dans ce que tu utilises vraiment. Un forfait mobile à 10 € et un abonnement jeu en pause pendant les périodes chargées, ça compte sur l'année. Attention aussi aux hors forfait.", gain: subs * 12 * 0.25, score: subs * 3 });

  // 8. Paris sportifs
  const bets = betStats();
  if (bets.staked > 0 || bets.won > 0) out.push({ ic: '🎲', title: `Paris sportifs : bilan ${signed(bets.net, true)}`, text: `Tu as misé ${eur0(bets.staked)} et récupéré ${eur0(bets.won)} au total.` + (bets.net < 0 ? ' Fixe-toi un plafond mensuel et tiens-le.' : ' Tu es gagnant pour l’instant, mais sur la durée les bookmakers gagnent presque toujours : retire tes gains régulièrement.'), score: bets.net < 0 ? -bets.net : 20 });

  // 9. Placements : espèces qui dorment, épargne de précaution
  const pc = lastAssetValue('pea-especes');
  if (pc && pc.value > 500) out.push({ ic: '😴', title: `${eur0(pc.value)} dorment en espèces sur ton PEA`, text: "Des espèces sur un PEA ne rapportent rien. Si elles ne sont pas réservées à un achat prévu, les investir (par exemple sur un ETF monde, en plusieurs fois) les fait travailler. À toi de voir selon ton horizon et ton appétit pour le risque.", gain: pc.value * 0.05, score: pc.value * 0.05 });
  const la = lastAssetValue('livret-a');
  const monthlyNeed = Math.max(avgExp - avgTrips, 300); // dépenses courantes, hors voyages
  if (la && la.value > monthlyNeed * 6 + 1000) {
    const surplus = la.value - monthlyNeed * 6;
    out.push({ ic: '🛟', title: 'Ton Livret A dépasse ton épargne de précaution', text: `Avec ${eur0(monthlyNeed)}/mois de dépenses courantes (hors voyages), 6 mois de sécurité représentent environ ${eur0(monthlyNeed * 6)}. Les ${eur0(surplus)} au-dessus pourraient être placés sur un support plus rémunérateur à long terme (PEA, assurance vie).`, gain: surplus * 0.03, score: surplus * 0.03 });
  } else if (la && la.value < monthlyNeed * 3) {
    out.push({ ic: '🛟', title: 'Épargne de précaution un peu juste', text: `Ton Livret A (${eur0(la.value)}) couvre moins de 3 mois de dépenses courantes. Garder 3 à 6 mois de côté évite de devoir vendre tes placements au mauvais moment.`, score: 50 });
  }

  // 10. Patrimoine
  const wm = wealthMonths();
  if (wm.length >= 2) {
    const first = wealthAt(wm[0]); const last = wealthAt(wm[wm.length - 1]);
    out.push({ ic: last >= first ? '📊' : '📉', title: `Patrimoine : ${signed(last - first, true)} depuis ${monthLabel(wm[0]).toLowerCase()}`, text: `De ${eur0(first)} à ${eur0(last)}. Pense à mettre à jour les valeurs chaque fin de mois pour suivre l'évolution.`, score: 10 });
  }

  // 11. Voyages
  if (months12.length) {
    const trav = sum(months12, (m) => sum(txOfMonth(m).filter((t) => t.categoryId === 'voyages'), (t) => t.amount));
    const all = sum(months12, (m) => totals(txOfMonth(m)).exp);
    if (all > 0 && trav / all > 0.2) out.push({ ic: '✈️', title: `Les voyages = ${Math.round(trav / all * 100)} % de tes dépenses`, text: `${eur0(trav)} sur ${eur0(all)} sur la période. C'est un choix, pas forcément un problème : l'important est de les budgétiser à l'avance dans l'onglet Voyages.`, score: 15 });
  }

  // 12. Projection fin de mois
  const ct = totals(txOfMonth(cm));
  if (ct.exp > 0 && dayFrac < 1) {
    const fixedIds = ['pret', 'charges', 'frais', 'voyages'];
    const passed = sum(txOfMonth(cm).filter((t) => txType(t) === 'expense' && (isFixedTx(t) || fixedIds.includes(t.categoryId))), (t) => t.amount);
    const pend = totals(pendingRecurring(cm));
    const fixed = passed + pend.exp;
    const variable = ct.exp - passed;
    const proj = fixed + variable / dayFrac;
    out.push({ ic: '🔮', title: `Projection fin ${MONTHS[+cm.slice(5) - 1]} : ${eur0(proj)} de dépenses`, text: `Au rythme actuel, ton solde du mois serait d'environ ${signed(ct.inc + pend.inc - proj, true)}.`, score: 30 });
  }

  return out.sort((a, b) => (b.score || 0) - (a.score || 0));
}
function betStats() {
  const staked = sum(S.transactions.filter((t) => t.categoryId === 'paris'), (t) => t.amount);
  const won = sum(S.transactions.filter((t) => t.categoryId === 'gains-paris'), (t) => t.amount);
  return { staked: round2(staked), won: round2(won), net: round2(won - staked) };
}

/* ============================== Graphiques (SVG) ============================== */
function barChartIncExp(months) {
  const data = months.map((m) => ({ m, ...totals(txOfMonth(m)) }));
  const W = 340, H = 180, pl = 8, pr = 8, pt = 10, pb = 24;
  const max = Math.max(1, ...data.map((d) => Math.max(d.inc, d.exp)));
  const step = (W - pl - pr) / data.length; const bw = Math.min(16, step / 2 - 3);
  const y = (v) => pt + (H - pt - pb) * (1 - v / max);
  const gl = niceTicks(max, 3);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Revenus et dépenses par mois">`;
  for (const g of gl) s += `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${y(g)}" y2="${y(g)}"/><text x="${W - pr}" y="${y(g) - 3}" text-anchor="end">${eur0(g)}</text>`;
  data.forEach((d, i) => {
    const cx = pl + step * i + step / 2;
    const tip = `${monthLabel(d.m)}\nRevenus : ${eur(d.inc)}\nDépenses : ${eur(d.exp)}\nSolde : ${signed(d.net)}`;
    s += `<rect x="${cx - step / 2}" y="${pt}" width="${step}" height="${H - pt - pb}" fill="transparent" data-tip="${esc(tip)}"/>`;
    s += barPath(cx - bw - 1, y(d.inc), bw, H - pb - y(d.inc), 'var(--series-1)', tip);
    s += barPath(cx + 1, y(d.exp), bw, H - pb - y(d.exp), 'var(--series-2)', tip);
    s += `<text x="${cx}" y="${H - 7}" text-anchor="middle">${monthShort(d.m)}</text>`;
  });
  s += `<line class="base" x1="${pl}" x2="${W - pr}" y1="${H - pb}" y2="${H - pb}"/></svg>`;
  return `<div class="legend"><span><i style="background:var(--series-1)"></i>Revenus</span><span><i style="background:var(--series-2)"></i>Dépenses</span></div>` + s;
}
function barPath(x, y, w, h, fill, tip) {
  if (h <= 0.5) return '';
  const r = Math.min(4, w / 2, h);
  return `<path d="M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z" fill="${fill}" data-tip="${esc(tip)}"/>`;
}
function niceTicks(max, n) {
  const raw = max / n; const mag = Math.pow(10, Math.floor(Math.log10(raw))); const f = raw / mag;
  const st = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
  const out = []; for (let v = st; v <= max * 1.001; v += st) out.push(v); return out;
}
function lineChart(points, label) {
  // points: [{x: label, v: number, tip}]
  const W = 340, H = 170, pl = 8, pr = 8, pt = 14, pb = 24;
  if (points.length < 2) return '<p class="muted small">Ajoute au moins deux mois de valeurs pour voir la courbe.</p>';
  const vs = points.map((p) => p.v); let min = Math.min(...vs), max = Math.max(...vs);
  const padV = (max - min) * 0.15 || max * 0.05 || 1; min -= padV; max += padV;
  const x = (i) => pl + (W - pl - pr) * (i / (points.length - 1));
  const y = (v) => pt + (H - pt - pb) * (1 - (v - min) / (max - min));
  let d = points.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(p.v).toFixed(1)).join(' ');
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`;
  s += `<line class="base" x1="${pl}" x2="${W - pr}" y1="${H - pb}" y2="${H - pb}"/>`;
  s += `<path d="${d}" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  points.forEach((p, i) => {
    s += `<circle cx="${x(i)}" cy="${y(p.v)}" r="4" fill="var(--series-1)" stroke="var(--surface)" stroke-width="2"/>`;
    s += `<rect x="${x(i) - (W / points.length) / 2}" y="0" width="${W / points.length}" height="${H}" fill="transparent" data-tip="${esc(p.tip)}"/>`;
    if (i === 0 || i === points.length - 1 || points.length <= 7) s += `<text x="${x(i)}" y="${H - 7}" text-anchor="${i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}">${esc(p.x)}</text>`;
  });
  const last = points[points.length - 1];
  s += `<text x="${x(points.length - 1)}" y="${y(last.v) - 9}" text-anchor="end" style="fill:var(--text);font-weight:600">${eur0(last.v)}</text>`;
  return s + '</svg>';
}

/* ============================== Interface : bases ============================== */
const view = () => $('#view');
function setTitle(t, back) {
  $('#title').textContent = t;
  $('#backBtn').hidden = !back;
  $('#backBtn').onclick = () => { if (typeof back === 'string') location.hash = back; else history.back(); };
  $('#topRight').innerHTML = '';
}
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2600); }

function openSheet(html, onMount) {
  const sh = $('#sheet');
  sh.innerHTML = '<div class="grab"></div>' + html;
  sh.hidden = false; $('#sheetBackdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  if (onMount) onMount(sh);
}
function closeSheet() { $('#sheet').hidden = true; $('#sheetBackdrop').hidden = true; $('#sheet').innerHTML = ''; document.body.style.overflow = ''; }
function confirmSheet(title, text, okLabel, onOk, danger = true) {
  openSheet(`<div class="sheet-head"><h3>${esc(title)}</h3></div><p class="muted">${text}</p>
    <div class="btn-row"><button class="btn" data-a="no">Annuler</button><button class="btn ${danger ? 'primary' : 'primary'}" data-a="ok" style="${danger ? 'background:var(--bad)' : ''}">${esc(okLabel)}</button></div>`, (sh) => {
    sh.querySelector('[data-a=no]').onclick = closeSheet;
    sh.querySelector('[data-a=ok]').onclick = async () => { closeSheet(); await onOk(); };
  });
}

function monthNav(mk, key) {
  const next = addMonths(mk, 1);
  return `<div class="month-nav"><button data-mnav="-1" aria-label="Mois précédent">‹</button><span class="m">${monthLabel(mk)}</span><button data-mnav="1" aria-label="Mois suivant" ${next > curMonth() ? 'disabled style="opacity:.3"' : ''}>›</button></div>`;
}
function bindMonthNav(key) {
  $$('[data-mnav]').forEach((b) => (b.onclick = () => { const n = addMonths(UI[key], +b.dataset.mnav); if (n > curMonth()) return; UI[key] = n; render(); }));
}

function txRow(t) {
  const c = cat(t.categoryId); const ty = c.type;
  const amt = ty === 'income' ? `<span class="amt pos">+${eur(t.amount)}</span>` : ty === 'transfer' ? `<span class="amt muted">${eur(t.amount)}</span>` : `<span class="amt">−${eur(t.amount)}</span>`;
  const trip = t.tripId ? S.trips.find((x) => x.id === t.tripId) : null;
  const sub = [c.name, trip ? '✈️ ' + trip.name : '', t.source === 'recurring' ? '🔁' : ''].filter(Boolean).join(' · ');
  return `<li class="row" data-tx="${t.id}"><span class="emoji">${c.icon}</span><span class="main"><div class="t1">${esc(t.label || c.name)}</div><div class="t2">${esc(sub)}</div></span>${amt}</li>`;
}
function bindTxRows(root = document) { $$('[data-tx]', root).forEach((el) => (el.onclick = () => openTxSheet(S.transactions.find((t) => t.id === el.dataset.tx)))); }

/* ============================== Saisie d'une opération ============================== */
function usageOrder(type) {
  const since = toISO(new Date(Date.now() - 120 * 86400000));
  const count = {};
  for (const t of S.transactions) if (t.date >= since && t.source !== 'recurring') count[t.categoryId] = (count[t.categoryId] || 0) + 1;
  return catsOf(type).slice().sort((a, b) => (count[b.id] || 0) - (count[a.id] || 0));
}
function openTxSheet(tx, preset = {}) {
  const editing = !!tx;
  const st = {
    type: editing ? txType(tx) : preset.type || 'expense',
    amount: editing ? String(tx.amount).replace('.', ',') : '',
    categoryId: editing ? tx.categoryId : preset.categoryId || null,
    label: editing ? tx.label : '',
    date: editing ? tx.date : todayISO(),
    tripId: editing ? tx.tripId || '' : preset.tripId || '',
    periodId: editing ? tx.periodId || '' : preset.periodId || '',
    note: editing ? tx.note || '' : '',
  };
  const labels = [...new Set(S.transactions.slice(-400).map((t) => t.label).filter(Boolean))].slice(-150);

  const draw = () => {
    const cats = usageOrder(st.type);
    if (st.categoryId && cat(st.categoryId).type !== st.type) st.categoryId = null;
    const trips = S.trips.filter((t) => !t.archived || t.id === st.tripId);
    openSheet(`
      <div class="sheet-head"><button data-a="cancel">Annuler</button><h3>${editing ? 'Modifier' : 'Nouvelle opération'}</h3><button data-a="save">OK</button></div>
      <div class="seg" role="tablist">
        <button data-type="expense" class="${st.type === 'expense' ? 'on' : ''}">Dépense</button>
        <button data-type="income" class="${st.type === 'income' ? 'on' : ''}">Revenu</button>
        <button data-type="transfer" class="${st.type === 'transfer' ? 'on' : ''}">Épargne</button>
      </div>
      <div class="amount-wrap"><input class="amount-input" id="fAmount" inputmode="decimal" placeholder="0,00" value="${esc(st.amount)}" autocomplete="off" aria-label="Montant"><span class="cur">€</span></div>
      <div class="chips" id="fCats">${cats.map((c) => `<button class="chip ${c.id === st.categoryId ? 'on' : ''}" data-cat="${c.id}"><span class="e">${c.icon}</span>${esc(c.name)}</button>`).join('')}</div>
      <label class="field"><span>Description</span><input class="input" id="fLabel" list="fLabels" value="${esc(st.label)}" placeholder="Ex. Carrefour, KFC, cadeau…" autocomplete="off"></label>
      <datalist id="fLabels">${labels.map((l) => `<option value="${esc(l)}">`).join('')}</datalist>
      <div class="inline-fields">
        <label class="field"><span>Date</span><input class="input" type="date" id="fDate" value="${st.date}"></label>
        ${st.type === 'expense' && trips.length ? `<label class="field"><span>Voyage</span><select class="input" id="fTrip"><option value="">Aucun</option>${trips.map((t) => `<option value="${t.id}" ${t.id === st.tripId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>` : ''}
      </div>
      ${S.periods.length ? `<label class="field"><span>Séjour</span><select class="input" id="fPeriod"><option value="">Selon la date</option>${S.periods.map((p) => `<option value="${p.id}" ${p.id === st.periodId ? 'selected' : ''}>${esc((p.icon || '') + ' ' + p.name)}</option>`).join('')}<option value="none" ${st.periodId === 'none' ? 'selected' : ''}>Hors séjour</option></select></label>` : ''}
      <label class="field"><span>Note (facultatif)</span><input class="input" id="fNote" value="${esc(st.note)}"></label>
      <button class="btn primary block" data-a="save">${editing ? 'Enregistrer' : 'Ajouter'}</button>
      ${editing ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer cette opération</button>' : ''}
    `, (sh) => {
      const amountEl = $('#fAmount', sh);
      const sync = () => { st.amount = amountEl.value; st.label = $('#fLabel', sh).value; st.date = $('#fDate', sh).value; st.note = $('#fNote', sh).value; const tr = $('#fTrip', sh); if (tr) st.tripId = tr.value; const pe = $('#fPeriod', sh); if (pe) st.periodId = pe.value; };
      $$('[data-type]', sh).forEach((b) => (b.onclick = () => { sync(); st.type = b.dataset.type; draw(); }));
      $$('[data-cat]', sh).forEach((b) => (b.onclick = () => { st.categoryId = b.dataset.cat; $$('[data-cat]', sh).forEach((x) => x.classList.toggle('on', x === b)); if (st.categoryId === 'voyages' && $('#fTrip', sh) && !$('#fTrip', sh).value && S.trips.length) $('#fTrip', sh).focus(); }));
      $('#fLabel', sh).addEventListener('change', () => {
        const l = normalize($('#fLabel', sh).value); if (!l || st.categoryId) return;
        const prev = S.transactions.slice().reverse().find((t) => normalize(t.label) === l && txType(t) === st.type);
        const guess = prev ? prev.categoryId : null;
        if (guess) { st.categoryId = guess; $$('[data-cat]', sh).forEach((x) => x.classList.toggle('on', x.dataset.cat === guess)); }
      });
      $('[data-a=cancel]', sh).onclick = closeSheet;
      $$('[data-a=save]', sh).forEach((b) => (b.onclick = async () => {
        sync();
        const amount = parseAmount(st.amount);
        if (!amount || amount <= 0) { toast('Indique un montant'); amountEl.focus(); return; }
        if (!st.categoryId) { toast('Choisis une catégorie'); return; }
        if (!st.date) { toast('Indique une date'); return; }
        const data = { amount: round2(amount), categoryId: st.categoryId, label: st.label.trim(), date: st.date, note: st.note.trim(), tripId: st.type === 'expense' ? st.tripId || undefined : undefined, periodId: st.periodId || undefined };
        const prevTrip = editing ? tx.tripId : undefined;
        let saved = tx;
        if (editing) Object.assign(tx, data); else { saved = { id: uid(), source: 'manual', ...data }; S.transactions.push(saved); }
        syncTripItem(saved, prevTrip, !editing);
        await save(); closeSheet(); render(); toast((editing ? 'Modifié' : 'Ajouté ✓') + budgetAlertAfterAdd(saved.categoryId, monthOf(saved.date)) + capAlertAfterAdd(saved));
      }));
      if (editing) $('[data-a=del]', sh).onclick = () => confirmSheet('Supprimer ?', 'Cette opération sera supprimée définitivement.', 'Supprimer', async () => { S.transactions = S.transactions.filter((t) => t !== tx); for (const tr of S.trips) if (tr.items) tr.items = tr.items.filter((i) => i.txId !== tx.id); await save(); render(); toast('Supprimé'); });
      if (!editing) setTimeout(() => amountEl.focus(), 250);
    });
  };
  draw();
}

/* ============================== Vues ============================== */
const ROUTES = {};

/* Solde du mois en cours : tout le fixe compte dès le 1er, avec le détail fixe / autre et ce qui reste à passer */
function monthBalanceHTML(mk) {
  const f = monthForecast(mk); const a = f.all; const day = new Date().getDate();
  const line = (name, k, sign) => `<div class="bal"><div class="kv"><b>${name}</b><b class="num">${a[k] ? sign : ''}${eur(a[k])}</b></div>
    <div class="sub"><span>Fixes</span><span class="num">${eur(f.fixed[k])}${f.pend[k] ? ` <span class="todo">dont ${eur(f.pend[k])} à venir</span>` : ''}</span></div>
    <div class="sub"><span>Autres</span><span class="num">${eur(f.other[k])}</span></div></div>`;
  const row = (t) => { const ty = txType(t); return `<div class="kv small"><span>${t.pending ? '⏳' : '✅'} ${esc(t.label || cat(t.categoryId).name)} <span class="muted">${t.pending ? 'prévu le' : 'le'} ${+t.date.slice(8)}${ty === 'transfer' ? ' · épargne' : ''}</span></span><span class="num ${ty === 'income' ? 'pos' : ''}">${ty === 'income' ? '+' : ty === 'expense' ? '−' : ''}${eur(t.amount)}</span></div>`; };
  const hasPend = f.fixedList.some((t) => t.pending);
  return `<div class="muted small">${hasPend ? 'Solde du mois, opérations fixes à venir comprises' : 'Solde du mois'}</div>
    <div class="hero ${a.net >= 0 ? 'pos' : 'neg'}">${signed(a.net)}</div>
    <div class="progress ${a.exp > a.inc ? 'over' : ''}"><span style="width:${a.inc > 0 ? Math.min(100, (a.exp / a.inc) * 100) : 0}%"></span></div>
    <div class="muted small" style="margin-top:4px">${a.inc > 0 ? Math.round((a.exp / a.inc) * 100) + ' % de tes revenus dépensés' + (hasPend ? ' ou déjà engagés' : '') + ' · ' : ''}jour ${day}/${daysInMonth(mk)}</div>
    ${line('Revenus', 'inc', '+')}${line('Dépenses', 'exp', '−')}
    ${a.tr ? `<div class="bal"><div class="kv"><b>Épargné</b><b class="num">${eur(a.tr)}</b></div><div class="sub"><span>À part, pas compté dans le solde</span>${f.pend.tr ? `<span class="todo num">dont ${eur(f.pend.tr)} à venir</span>` : ''}</div></div>` : ''}
    ${hasPend ? `<div class="muted small" style="margin-top:8px">Aujourd'hui, sans ce qui est à venir : <b class="num">${signed(f.now.net)}</b></div>` : ''}
    ${f.fixedList.length ? `<details style="margin-top:10px"><summary class="small muted">Voir mes opérations fixes (${f.fixedList.length})</summary>${f.fixedList.map(row).join('')}<a class="small" href="#/recurring" style="display:inline-block;margin-top:6px">Modifier mes opérations fixes ›</a></details>` : '<a class="small" href="#/recurring" style="display:inline-block;margin-top:10px">Ajouter mes revenus et dépenses fixes ›</a>'}`;
}

ROUTES.home = () => {
  setTitle('Mon Budget');
  const cm = curMonth(); const txs = txOfMonth(cm);
  if (!S.transactions.length && !S.snapshots.length) {
    view().innerHTML = `<div class="empty"><div class="big">👋</div><h2>Bienvenue !</h2><p>Commence par ajouter une dépense avec le bouton <b>+</b>, importer ton relevé bancaire, ou restaurer une sauvegarde.</p>
      <div class="btn-row" style="flex-direction:column"><button class="btn primary" id="pasteCode">📋 Coller mon code de données</button><a class="btn" href="#/import">Importer un relevé CSV</a><a class="btn" href="#/settings">Restaurer une sauvegarde</a></div></div>`;
    $('#pasteCode').onclick = pasteImport;
    return;
  }
  const top = byCategory(txs, 'expense').slice(0, 5); const topMax = top.length ? top[0].v : 1;
  const wm = wealthMonths(); const wLast = wm.length ? wealthAt(wm[wm.length - 1]) : 0; const wPrev = wm.length > 1 ? wealthAt(wm[wm.length - 2]) : null;
  const ins = computeInsights().slice(0, 2);
  const recent = [...S.transactions].sort((a, b) => b.date.localeCompare(a.date) || 0).slice(0, 5);
  const needBackup = S.transactions.length > 5 && (!S.settings.lastBackup || (Date.now() - new Date(S.settings.lastBackup).getTime()) > 30 * 86400000);
  const day = new Date().getDate(); const dim = daysInMonth(cm);
  const tripsReserved = round2(sum(S.trips, (tr) => tripStats(tr).reserved));
  const deadlines = upcomingDeadlines(14);
  const lastM = addMonths(cm, -1);
  const showReport = day <= 10 && S.settings.reportSeen !== lastM && txOfMonth(lastM).length > 0;
  const bstat = budgetStatus(cm); const dayFrac = day / dim;
  const incs = recentIncreases().filter((x) => !(S.settings.incSeen || []).includes(x.key + x.lastDate));
  const tripsDue = round2(sum(S.trips, (tr) => { const x = tripStats(tr); return x.reserved + x.toBook; }));

  view().innerHTML = `
    ${needBackup ? `<div class="banner"><span>💾</span><span style="flex:1">Tes données ne sont que sur ce téléphone. Fais une sauvegarde de temps en temps.</span><button class="btn small" id="bkp">Sauvegarder</button></div>` : ''}
    <div class="card">
      <h2><span>${monthLabel(cm)}</span><a href="#/recap">Détail ›</a></h2>
      ${monthBalanceHTML(cm)}
    </div>
    ${periodHomeCard()}
    ${showReport ? `<div class="card"><h2><span>📅 Bilan de ${MONTHS[+lastM.slice(5) - 1]}</span><button class="btn small" id="reportOk">OK, vu</button></h2>${reportHTML(monthReport(lastM))}<a class="small" href="#/recap" id="reportMore" style="display:inline-block;margin-top:8px">Voir le détail ›</a></div>` : ''}
    ${deadlines.map((x) => `<div class="banner" data-trip-link="${x.tr.id}" style="cursor:pointer"><span>⏰</span><span style="flex:1"><b>${esc(x.i.label)}</b> (${esc(x.tr.name)}) : date limite ${x.d === 0 ? "aujourd'hui" : 'dans ' + x.d + ' jour' + (x.d > 1 ? 's' : '')}</span><span class="chev">›</span></div>`).join('')}
    ${tripsDue > 0 ? `<a class="card" href="#/trips" style="display:block;color:inherit"><h2><span>🧳 Voyages : reste à payer</span><span class="chev">›</span></h2><div class="hero small">${eur0(tripsDue)}</div><div class="muted small">${eur0(tripsReserved)} déjà réservés, ${eur0(tripsDue - tripsReserved)} pas encore réservés. Garde cette somme de côté.</div></a>` : ''}
    ${top.length ? `<div class="card"><h2><span>Où part ton argent ce mois-ci</span><a href="#/recap">Tout ›</a></h2>
      ${top.map((c) => `<div class="cbar" data-cat-link="${c.id}"><div class="top"><span class="name">${cat(c.id).icon} ${esc(cat(c.id).name)}</span><span class="num">${eur(c.v)}</span></div><div class="bar"><span style="width:${(c.v / topMax) * 100}%"></span></div></div>`).join('')}
    </div>` : ''}
    ${wm.length ? `<a class="card" href="#/wealth" style="display:block;color:inherit">
      <h2><span>Patrimoine</span><span class="chev">›</span></h2>
      <div class="hero small">${eur0(wLast)}</div>
      <div class="small ${wPrev != null && wLast - wPrev >= 0 ? 'pos' : 'neg'}">${wPrev != null ? signed(wLast - wPrev, true) + ' vs ' + monthLabel(wm[wm.length - 2]).toLowerCase() : ''}</div>
      <div class="muted small">Valeurs à fin ${monthLabel(wm[wm.length - 1]).toLowerCase()}${wm[wm.length - 1] < addMonths(cm, -1) ? ' · pense à les mettre à jour' : ''}</div>
    </a>` : ''}
    ${bstat.length ? `<div class="card"><h2><span>🎯 Budgets du mois</span><a href="#/budgets">Gérer ›</a></h2>${bstat.slice(0, 4).map((b) => budgetBar(b, dayFrac)).join('')}</div>` : ''}
    ${incs.map((x) => `<div class="banner" data-subs-link style="cursor:pointer"><span>⬆️</span><span style="flex:1"><b>${esc(x.label)}</b> a augmenté : ${eur(x.prevAmount)} → ${eur(x.monthly)} (${eur0(x.increase * 12)}/an de plus)</span><span class="chev">›</span></div>`).join('')}
    ${ins.length ? `<div class="card"><h2><span>💡 Conseils</span><a href="#/insights">Tous ›</a></h2>${ins.map(insightHTML).join('')}</div>` : ''}
    <div class="card"><h2><span>Dernières opérations</span><a href="#/ops">Tout ›</a></h2><ul class="list">${recent.map(txRow).join('')}</ul></div>
  `;
  bindTxRows();
  $$('[data-cat-link]').forEach((el) => (el.onclick = () => { UI.month = cm; UI.catFilter = el.dataset.catLink; location.hash = '#/ops'; }));
  const b = $('#bkp'); if (b) b.onclick = exportJSON;
  const ro = $('#reportOk'); if (ro) ro.onclick = async () => { S.settings.reportSeen = lastM; await save(); render(); };
  const rm = $('#reportMore'); if (rm) rm.onclick = () => { UI.recapMonth = lastM; };
  $$('[data-subs-link]').forEach((el) => (el.onclick = async () => { S.settings.incSeen = (S.settings.incSeen || []).concat(incs.map((x) => x.key + x.lastDate)); await save(); location.hash = '#/subs'; }));
  $$('[data-trip-link]').forEach((el) => (el.onclick = () => (location.hash = '#/trip/' + el.dataset.tripLink)));
};

function insightHTML(i) {
  return `<div class="insight"><div class="ic">${i.ic}</div><div><div class="title">${esc(i.title)}</div><div class="text">${esc(i.text)}</div>${i.gain > 5 ? `<span class="gain">Jusqu'à ~${eur0(i.gain)}/an</span>` : ''}</div></div>`;
}

ROUTES.ops = () => {
  setTitle('Opérations');
  const mk = UI.month;
  let txs = txOfMonth(mk);
  const q = normalize(UI.search);
  if (q) txs = S.transactions.filter((t) => normalize(t.label + ' ' + cat(t.categoryId).name + ' ' + (t.note || '')).includes(q));
  if (UI.catFilter) txs = txs.filter((t) => t.categoryId === UI.catFilter);
  txs.sort((a, b) => b.date.localeCompare(a.date));
  const groups = {};
  for (const t of txs) (groups[t.date] = groups[t.date] || []).push(t);
  const tt = totals(txs);
  view().innerHTML = `
    ${q ? '' : monthNav(mk)}
    <input class="input" type="search" id="search" placeholder="🔍 Rechercher dans toutes les opérations" value="${esc(UI.search)}">
    ${UI.catFilter ? `<div style="margin-top:8px"><button class="btn small" id="clearCat">${cat(UI.catFilter).icon} ${esc(cat(UI.catFilter).name)} ✕</button></div>` : ''}
    <div class="muted small" style="margin:10px 4px 0">${txs.length} opération${txs.length > 1 ? 's' : ''} · ${tt.inc ? '+' + eur0(tt.inc) + ' · ' : ''}−${eur0(tt.exp)}</div>
    ${txs.length ? Object.keys(groups).map((d) => `<div class="day-head"><span>${dayLabel(d)}</span><span class="num">${(() => { const x = totals(groups[d]); return x.exp ? '−' + eur(x.exp) : ''; })()}</span></div><div class="card" style="margin:4px 0;padding:4px 16px"><ul class="list">${groups[d].map(txRow).join('')}</ul></div>`).join('') : `<div class="empty"><div class="big">🗒️</div><p>Aucune opération ${q ? 'trouvée' : 'ce mois-ci'}.</p></div>`}
  `;
  bindMonthNav('month');
  bindTxRows();
  const s = $('#search');
  s.oninput = () => { UI.search = s.value; clearTimeout(s._t); s._t = setTimeout(() => { render(); const n = $('#search'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
  const cc = $('#clearCat'); if (cc) cc.onclick = () => { UI.catFilter = ''; render(); };
};

ROUTES.recap = () => {
  setTitle('Récap mensuel');
  const mk = UI.recapMonth; const txs = txOfMonth(mk); const t = totals(txs);
  const prev = prevMonths(mk, 3);
  const exp = byCategory(txs, 'expense'); const inc = byCategory(txs, 'income');
  const maxE = exp.length ? exp[0].v : 1; const maxI = inc.length ? inc[0].v : 1;
  const months6 = monthsBetween(addMonths(mk, -5), mk).filter((m) => m >= firstMonth());
  const catBar = (c, max, type) => {
    const k = cat(c.id); const avg = avgCatOver(prev, c.id); const budget = type === 'expense' ? k.budget || 0 : 0;
    const over = budget && c.v > budget;
    const delta = avg > 0 ? (c.v - avg) / avg : null;
    const share = (type === 'expense' ? t.exp : t.inc) || 1;
    return `<div class="cbar" data-cat-link="${c.id}"><div class="top"><span class="name">${k.icon} ${esc(k.name)}</span><span class="num"><b>${eur(c.v)}</b></span></div>
      <div class="bar ${over ? 'over' : ''}"><span style="width:${budget ? Math.min(100, (c.v / budget) * 100) : (c.v / max) * 100}%"></span></div>
      <div class="sub"><span>${Math.round((c.v / share) * 100)} %${budget ? ' · budget ' + eur0(budget) + (over ? ' ⚠️ dépassé' : '') : ''}</span><span>${delta != null && type === 'expense' ? (delta > 0.1 ? '↑ ' : delta < -0.1 ? '↓ ' : '≈ ') + 'moy. ' + eur0(avg) : ''}</span></div></div>`;
  };
  view().innerHTML = `
    ${monthNav(mk)}
    ${mk < curMonth() ? `<div class="card"><h2><span>📅 Bilan de ${MONTHS[+mk.slice(5) - 1]}</span></h2>${reportHTML(monthReport(mk))}</div>` : mk === curMonth() ? `<div class="card">${monthBalanceHTML(mk)}</div>` : `<div class="card">
      <div class="stats" style="margin-top:0">
        <div class="stat"><div class="label">Revenus</div><div class="value">${eur0(t.inc)}</div></div>
        <div class="stat"><div class="label">Dépenses</div><div class="value">${eur0(t.exp)}</div></div>
        <div class="stat"><div class="label">Solde</div><div class="value ${t.net >= 0 ? 'pos' : 'neg'}">${signed(t.net, true)}</div></div>
      </div>
      ${t.tr ? `<div class="muted small" style="margin-top:8px">🔁 ${eur(t.tr)} de virements internes / épargne (non comptés comme dépenses)</div>` : ''}
    </div>`}
    ${budgetStatus(mk).length ? `<div class="section-title">Budgets</div><div class="card">${budgetStatus(mk).map((b) => budgetBar(b, mk === curMonth() ? new Date().getDate() / daysInMonth(mk) : null)).join('')}</div>` : ''}
    <div class="section-title">Dépenses par catégorie</div>
    <div class="card">${exp.length ? exp.map((c) => catBar(c, maxE, 'expense')).join('') : '<p class="muted">Aucune dépense ce mois-ci.</p>'}
      ${prev.length ? `<p class="muted small" style="margin:8px 0 0">↑ ↓ comparé à ta moyenne des ${prev.length} mois précédents.</p>` : ''}</div>
    <div class="section-title">Revenus par source</div>
    <div class="card">${inc.length ? inc.map((c) => catBar(c, maxI, 'income')).join('') : '<p class="muted">Aucun revenu ce mois-ci.</p>'}</div>
    ${months6.length > 1 ? `<div class="section-title">Évolution</div><div class="card">${barChartIncExp(months6)}</div>` : ''}
    <div class="section-title">Tableau des 12 derniers mois</div>
    <div class="card">${yearTable(mk)}</div>
  `;
  bindMonthNav('recapMonth');
  $$('[data-cat-link]').forEach((el) => (el.onclick = () => { UI.month = mk; UI.catFilter = el.dataset.catLink; UI.search = ''; location.hash = '#/ops'; }));
};

function yearTable(mk) {
  const months = monthsBetween(addMonths(mk, -11), mk).filter((m) => m >= firstMonth());
  const rows = catsOf('expense').map((c) => ({ c, vals: months.map((m) => round2(sum(txOfMonth(m).filter((t) => t.categoryId === c.id), (t) => t.amount))) })).filter((r) => r.vals.some((v) => v > 0));
  rows.sort((a, b) => sum(b.vals) - sum(a.vals));
  const max = Math.max(1, ...rows.flatMap((r) => r.vals));
  const shade = (v) => { if (!v) return ''; const k = Math.min(4, Math.floor((v / max) * 5)); return `background:color-mix(in srgb, var(--seq-2) ${8 + k * 14}%, transparent)`; };
  const totE = months.map((m) => totals(txOfMonth(m)).exp); const totI = months.map((m) => totals(txOfMonth(m)).inc);
  return `<div class="table-wrap"><table class="grid-table"><thead><tr><th>Catégorie</th>${months.map((m) => `<th>${monthShort(m)}</th>`).join('')}<th>Moy.</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${r.c.icon} ${esc(r.c.name)}</td>${r.vals.map((v) => `<td style="${shade(v)}">${v ? Math.round(v) : '·'}</td>`).join('')}<td><b>${Math.round(sum(r.vals) / months.length)}</b></td></tr>`).join('')}
    </tbody><tfoot><tr><td>Total dépenses</td>${totE.map((v) => `<td>${Math.round(v)}</td>`).join('')}<td>${Math.round(sum(totE) / months.length)}</td></tr>
    <tr><td>Total revenus</td>${totI.map((v) => `<td>${Math.round(v)}</td>`).join('')}<td>${Math.round(sum(totI) / months.length)}</td></tr>
    <tr><td>Solde</td>${months.map((m, i) => `<td class="${totI[i] - totE[i] >= 0 ? 'pos' : 'neg'}">${Math.round(totI[i] - totE[i])}</td>`).join('')}<td>${Math.round((sum(totI) - sum(totE)) / months.length)}</td></tr></tfoot></table></div>
    <p class="muted small" style="margin:8px 0 0">Montants en euros, arrondis. Fais défiler le tableau horizontalement.</p>`;
}

ROUTES.more = () => {
  setTitle('Plus');
  const items = [
    ['#/trips', '✈️', 'Voyages', 'Budgets et coûts de chaque voyage'],
    ['#/periods', '🌎', 'Séjours', 'Argentine… : budget du mois, gagné, dépensé, mis de côté'],
    ['#/split', '👥', 'Partage des frais', 'Qui a payé quoi, qui doit combien'],
    ['#/wealth', '📈', 'Patrimoine & placements', 'Livret A, PEA, assurance vie…'],
    ['#/insights', '💡', 'Analyses & conseils', 'Où économiser, comment mieux placer'],
    ['#/bets', '🎲', 'Paris sportifs', 'Bilan mises / gains'],
    ['#/import', '📥', 'Importer un relevé bancaire', 'Fichier CSV Société Générale'],
    ['#/recurring', '🔁', 'Opérations récurrentes', 'Argent des parents, prêt, frais…'],
    ['#/budgets', '🎯', 'Budgets & alertes', 'Plafonds par catégorie, alertes à 80 % et 100 %'],
    ['#/subs', '📺', 'Abonnements & prélèvements', 'Détectés automatiquement, hausses de prix'],
    ['#/categories', '🏷️', 'Catégories', 'Modifier, ajouter'],
    ['#/settings', '⚙️', 'Sauvegarde & réglages', 'Exporter, restaurer, envoyer à Claude'],
  ];
  view().innerHTML = `<div class="card menu" style="padding:4px 16px"><ul class="list">${items.map(([h, i, t, s]) => `<li class="row" onclick="location.hash='${h}'"><span class="emoji">${i}</span><span class="main"><div class="t1">${t}</div><div class="t2">${s}</div></span><span class="chev">›</span></li>`).join('')}</ul></div>
    <p class="muted small" style="text-align:center">Mon Budget v${APP_VERSION} · données stockées uniquement sur cet appareil</p>`;
};

/* ---------- Voyages ---------- */
function guessTripCat(label) {
  const n = normalize(label);
  if (/VOL\b|AVION|FLIGHT|AIR ?FRANCE|EASYJET|RYANAIR|SCOOT|TRANSAVIA/.test(n)) return 'vol';
  if (/HOTEL|AIRBNB|BOOKING|RESORT|HOSTEL|AUBERGE|VILLA|LOGEMENT|NUIT/.test(n)) return 'hebergement';
  if (/TAXI|UBER|GRAB|BOLT|BUS\b|METRO|TRAIN|BATEAU|FERRY|SCOOTER|VOITURE|ESSENCE|PARKING|TRANSPORT|NAVETTE/.test(n)) return 'transport';
  if (/RESTO|REPAS|RESTAURANT|FOOD|BOISSON|BAR\b|CAFE|DINER|DEJEUNER|PETIT DEJ|SNACK/.test(n)) return 'repas';
  if (/VISA|TAXE|ASSURANCE|SIM\b|ESIM|CHANGE/.test(n)) return 'autre';
  return 'activite';
}
/** Une dépense rattachée à un voyage apparaît aussi comme poste « payé » de ce voyage. */
function syncTripItem(tx, prevTripId, isNew) {
  for (const tr of S.trips) if (tr.items && tr.id !== tx.tripId) tr.items = tr.items.filter((i) => i.txId !== tx.id);
  if (!tx.tripId) return;
  const tr = S.trips.find((t) => t.id === tx.tripId); if (!tr) return;
  tr.items = tr.items || [];
  const it = tr.items.find((i) => i.txId === tx.id);
  if (it) { it.amount = tx.amount; it.label = tx.label || it.label; it.status = 'paye'; syncShareTx(it); return; }
  if (!isNew && prevTripId === tx.tripId) return; // ancienne dépense déjà comptée dans le budget du voyage
  tr.items.push({ id: uid(), cat: guessTripCat(tx.label), label: tx.label || 'Dépense', amount: tx.amount, note: 'Payé le ' + shortDate(tx.date), status: 'paye', txId: tx.id });
}
function daysUntil(iso) { return Math.round((new Date(iso + 'T12:00:00') - new Date(todayISO() + 'T12:00:00')) / 86400000); }
function tripWhen(tr) {
  if (!tr.start) return 'Dates à définir';
  const d = daysUntil(tr.start); const range = shortDate(tr.start) + (tr.end ? ' → ' + shortDate(tr.end) : '');
  if (d > 0) return range + ' · <b>J-' + d + '</b>';
  if (tr.end && daysUntil(tr.end) >= 0) return range + ' · <b>En cours</b>';
  return range + ' · Terminé';
}
function upcomingDeadlines(days = 21) {
  const out = [];
  for (const tr of S.trips) for (const i of tr.items || []) {
    if (!i.deadline || itemStatus(i) === 'paye') continue;
    const d = daysUntil(i.deadline);
    if (d >= 0 && d <= days) out.push({ tr, i, d });
  }
  return out.sort((a, b) => a.d - b.d);
}
const ITEM_STATUS = {
  paye: { icon: '✅', label: 'Payé' },
  reserve: { icon: '🟡', label: 'Réservé, à payer' },
  prevu: { icon: '⚪', label: 'Prévu, pas réservé' },
};
const itemStatus = (i) => (ITEM_STATUS[i.status] ? i.status : 'prevu');
function tripStats(trip) {
  const items = trip.items || [];
  const planned = round2(sum(items, (i) => i.amount));
  const paid = round2(sum(items.filter((i) => itemStatus(i) === 'paye'), (i) => i.amount));
  const reserved = round2(sum(items.filter((i) => itemStatus(i) === 'reserve'), (i) => i.amount));
  const toBook = round2(sum(items.filter((i) => itemStatus(i) === 'prevu'), (i) => i.amount));
  const itemsPaid = round2(sum(items.filter((i) => itemStatus(i) === 'paye'), (i) => i.amount));
  return { planned, paid, reserved, toBook, itemsPaid, remaining: round2(Math.max(0, planned - paid)) };
}
function tripProgress(s) {
  if (!s.planned) return '';
  const p = Math.min(100, (s.paid / s.planned) * 100); const r = Math.min(100 - p, (s.reserved / s.planned) * 100);
  return `<div class="progress split ${s.paid > s.planned ? 'over' : ''}"><span style="width:${p}%"></span><span class="res" style="width:${r}%"></span></div>
    <div class="legend small" style="margin:6px 0 0"><span><i style="background:var(--series-1)"></i>Payé</span><span><i style="background:var(--series-4)"></i>Réservé, à payer</span><span><i style="background:var(--surface-2);border:1px solid var(--axis)"></i>Pas encore réservé</span></div>`;
}
ROUTES.trips = () => {
  setTitle('Voyages', '#/more');
  $('#topRight').innerHTML = '<button class="btn small primary" id="newTrip">+ Voyage</button>';
  $('#newTrip').onclick = () => editTripSheet();
  const trips = [...S.trips].sort((a, b) => (b.start || '9999').localeCompare(a.start || '9999'));
  view().innerHTML = trips.length ? trips.map((tr) => {
    const s = tripStats(tr);
    return `<a class="card" href="#/trip/${tr.id}" style="display:block;color:inherit"><h2><span style="color:var(--text);font-size:17px">✈️ ${esc(tr.name)}</span><span class="chev">›</span></h2>
      <div class="muted small">${tripWhen(tr)}</div>
      <div class="stats"><div class="stat"><div class="label">Budget</div><div class="value">${eur0(s.planned)}</div></div><div class="stat"><div class="label">Payé</div><div class="value">${eur0(s.paid)}</div></div><div class="stat"><div class="label">Reste</div><div class="value">${eur0(s.remaining)}</div></div></div>
      ${tripProgress(s)}</a>`;
  }).join('') : `<div class="empty"><div class="big">🧳</div><p>Crée un voyage pour budgétiser tes vols, hôtels et activités, puis rattache tes paiements à ce voyage.</p></div>`;
};
function editTripSheet(trip) {
  const ed = !!trip;
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${ed ? 'Modifier le voyage' : 'Nouveau voyage'}</h3><span style="width:50px"></span></div>
    <label class="field"><span>Nom</span><input class="input" id="tName" value="${esc(trip ? trip.name : '')}" placeholder="Ex. Japon 2027"></label>
    <div class="inline-fields"><label class="field"><span>Départ</span><input class="input" type="date" id="tStart" value="${trip ? trip.start || '' : ''}"></label>
    <label class="field"><span>Retour</span><input class="input" type="date" id="tEnd" value="${trip ? trip.end || '' : ''}"></label></div>
    <label class="field"><span>Avec qui ? (pour suivre ses remboursements, facultatif)</span><input class="input" id="tWith" value="${esc(trip ? trip.companion || '' : '')}" placeholder="Un prénom"></label>
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Créer'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer le voyage</button>' : ''}`, (sh) => {
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const name = $('#tName', sh).value.trim(); if (!name) return toast('Donne un nom au voyage');
      const data = { name, start: $('#tStart', sh).value || null, end: $('#tEnd', sh).value || null, companion: $('#tWith', sh).value.trim() };
      if (ed) Object.assign(trip, data); else { trip = { id: uid(), items: [], ...data }; S.trips.push(trip); }
      await save(); closeSheet(); location.hash = '#/trip/' + trip.id; render();
    };
    if (ed) $('[data-a=del]', sh).onclick = () => confirmSheet('Supprimer le voyage ?', 'Le budget du voyage sera supprimé. Les paiements restent dans tes opérations.', 'Supprimer', async () => { S.trips = S.trips.filter((x) => x !== trip); S.transactions.forEach((t) => { if (t.tripId === trip.id) delete t.tripId; }); await save(); location.hash = '#/trips'; });
  });
}
ROUTES.trip = (id) => {
  const trip = S.trips.find((t) => t.id === id);
  if (!trip) { location.hash = '#/trips'; return; }
  setTitle(trip.name, '#/trips');
  $('#topRight').innerHTML = '<button class="btn small" id="editTrip">Modifier</button>';
  $('#editTrip').onclick = () => editTripSheet(trip);
  const tabs = trip.companion ? `<div class="seg" style="margin-bottom:12px"><button data-trip-tab="budget" class="${UI.tripTab !== 'share' ? 'on' : ''}">✈️ Budget</button><button data-trip-tab="share" class="${UI.tripTab === 'share' ? 'on' : ''}">🤝 ${esc(trip.companion)}</button></div>` : '';
  const bindTabs = () => $$('[data-trip-tab]').forEach((b) => (b.onclick = () => { UI.tripTab = b.dataset.tripTab; render(); window.scrollTo(0, 0); }));
  if (trip.companion && UI.tripTab === 'share') { renderTripShare(trip, tabs); bindTabs(); return; }
  const s = tripStats(trip);
  const groups = TRIP_CATS.map((c) => ({ c, items: (trip.items || []).filter((i) => (i.cat || 'autre') === c.id) })).filter((g) => g.items.length);
  const dl = upcomingDeadlines(60).filter((x) => x.tr === trip);
  const nDays = trip.start && trip.end ? daysUntil(trip.end) - daysUntil(trip.start) + 1 : 0;
  view().innerHTML = `${tabs}
    <div class="card"><div class="muted small">${tripWhen(trip)}</div>
      <div class="hero small" style="margin-top:6px">${eur0(s.planned)} <span class="muted small" style="font-weight:500">de budget total</span></div>
      <div class="stats"><div class="stat"><div class="label">✅ Payé</div><div class="value">${eur0(s.paid)}</div></div><div class="stat"><div class="label">🟡 Réservé, à payer</div><div class="value">${eur0(s.reserved)}</div></div><div class="stat"><div class="label">⚪ À réserver</div><div class="value">${eur0(s.toBook)}</div></div></div>
      ${tripProgress(s)}
      ${nDays > 0 ? `<p class="small muted" style="margin:8px 0 0">${nDays} jour${nDays > 1 ? 's' : ''} · ${eur0(s.planned / nDays)} par jour en moyenne</p>` : ''}
      <div class="btn-row"><button class="btn small" id="addItem">+ À prévoir</button><button class="btn small primary" id="addSpent">+ Dépense payée</button></div></div>
    ${S.splits.filter((g) => g.tripId === trip.id).map((g) => `<a class="card" href="#/split/${g.id}" style="display:flex;align-items:center;gap:10px;color:inherit;padding:12px 16px"><span style="font-size:20px">👥</span><span style="flex:1"><b>${esc(g.name)}</b><div class="small muted">${splitSummaryLine(g)}</div></span><span class="chev">›</span></a>`).join('')}
    ${dl.length ? `<div class="banner"><span>⏰</span><span style="flex:1">${dl.map((x) => `<b>${esc(x.i.label)}</b> : date limite ${x.d === 0 ? "aujourd'hui" : 'dans ' + x.d + ' j'} (${shortDate(x.i.deadline)})`).join('<br>')}</span></div>` : ''}
    ${groups.length ? groups.map((g) => `<div class="card" style="padding:8px 16px"><h2 style="margin:6px 0"><span>${g.c.icon} ${g.c.name}</span><span class="num">${eur(sum(g.items, (i) => i.amount))}</span></h2><ul class="list">
      ${g.items.map((i) => { const st = ITEM_STATUS[itemStatus(i)]; const sub = [st.label, i.deadline && itemStatus(i) !== 'paye' ? '⏰ ' + shortDate(i.deadline) : '', i.note ? esc(i.note) : ''].filter(Boolean).join(' · '); return `<li class="row" data-item="${i.id}"><span class="emoji" title="${st.label}" aria-label="${st.label}">${st.icon}</span><span class="main"><div class="t1">${esc(i.label)}</div><div class="t2">${sub}</div></span><span class="amt">${eur(i.amount)}</span></li>`; }).join('')}</ul></div>`).join('') : '<div class="card"><p class="muted" style="margin:0">Ajoute ce que tu prévois (vols, hôtels, activités…) avec leur statut : prévu, réservé ou payé. Le total te donne le coût du voyage.</p></div>'}
    <p class="muted small">Quand tu passes un poste en « Payé », il peut aussi être ajouté à tes dépenses du mois. Une dépense saisie avec le bouton + et ce voyage choisi apparaît ici toute seule.</p>`;
  bindTabs();
  $('#addItem').onclick = () => itemSheet(trip);
  $('#addSpent').onclick = () => itemSheet(trip, null, 'paye');
  $$('[data-item]').forEach((el) => (el.onclick = () => itemSheet(trip, trip.items.find((i) => i.id === el.dataset.item))));
};
/* ---------- Voyage à deux : ce que l'autre rembourse, ou ce qui est offert ----------
   trip.companion = prénom ; item.share = { status, amount?, txId? }.
   Sans amount, sa part est la moitié du poste et suit son montant. txId = revenu « Remboursements » créé par l'appli. */
const SHARE_STATUS = {
  attente: { icon: '⏳', label: 'À venir', long: 'Va me rembourser' },
  rembourse: { icon: '✅', label: 'Remboursé', long: 'M’a remboursé' },
  offert: { icon: '🎁', label: 'Offert', long: 'J’offre' },
  perso: { icon: '👤', label: 'Pour moi seul', long: 'Pour moi seul' },
};
const shareStatus = (i) => (i.share && SHARE_STATUS[i.share.status] ? i.share.status : null);
const sharePart = (i) => (i.share && i.share.amount != null ? Math.min(i.share.amount, i.amount) : round2(i.amount / 2));
/* L'onglet ne montre que les postes déjà payés ; un tri fait avant le paiement est gardé et réapparaît ensuite. */
const sharedItems = (trip) => (trip.items || []).filter((i) => itemStatus(i) === 'paye');
const shareTx = (i) => (i.share && i.share.txId ? S.transactions.find((t) => t.id === i.share.txId) : null);
function syncShareTx(item) { const tx = shareTx(item); if (tx) tx.amount = sharePart(item); }
function tripShareStats(trip) {
  const of = (k) => sharedItems(trip).filter((i) => shareStatus(i) === k);
  const tot = (k) => round2(sum(of(k), sharePart));
  const back = tot('rembourse'), due = tot('attente');
  return { back, due, gift: tot('offert'), todo: of(null), net: round2(tripStats(trip).paid - back - due) };
}
function renderTripShare(trip, tabs) {
  const who = esc(trip.companion); const st = tripShareStats(trip); const items = sharedItems(trip); const hidden = (trip.items || []).length - items.length;
  const row = (i) => {
    const k = shareStatus(i);
    return `<li class="row" data-share="${i.id}"><span class="emoji">${k ? SHARE_STATUS[k].icon : '❔'}</span><span class="main"><div class="t1">${esc(i.label)}</div><div class="t2">${k === 'perso' ? 'Rien à partager' : `sur ${eur(i.amount)}`}${shareTx(i) ? ' · 💳 en revenu' : ''}</div></span><span class="amt">${eur(k === 'perso' ? i.amount : sharePart(i))}</span></li>
      ${k ? '' : `<li class="share-quick">${['rembourse', 'attente', 'offert'].map((q) => `<button class="btn small" data-quick="${q}" data-id="${i.id}">${SHARE_STATUS[q].icon} ${SHARE_STATUS[q].label}</button>`).join('')}</li>`}`;
  };
  const block = (k, title) => {
    const list = items.filter((i) => shareStatus(i) === k); if (!list.length) return '';
    return `<div class="card" style="padding:8px 16px"><h2 style="margin:6px 0"><span>${title}</span><span class="num">${eur(sum(list, k === 'perso' ? (i) => i.amount : sharePart))}</span></h2><ul class="list">${list.map(row).join('')}</ul></div>`;
  };
  view().innerHTML = `${tabs}
    <div class="card"><div class="muted small">${who} doit encore te rembourser</div>
      <div class="hero small" style="margin-top:6px">${eur(st.due)}</div>
      <div class="stats"><div class="stat"><div class="label">✅ Reçu</div><div class="value">${eur0(st.back)}</div></div><div class="stat"><div class="label">⏳ À venir</div><div class="value">${eur0(st.due)}</div></div><div class="stat"><div class="label">🎁 Tu offres</div><div class="value">${eur0(st.gift)}</div></div></div>
      <p class="small muted" style="margin:10px 0 0">Sur les ${eur0(tripStats(trip).paid)} déjà payés, il te restera <b>${eur0(st.net)}</b> à ta charge une fois tout remboursé${st.todo.length ? `, avant de trier les ${st.todo.length} poste${st.todo.length > 1 ? 's' : ''} restant${st.todo.length > 1 ? 's' : ''}` : ''}.</p></div>
    ${items.length ? '' : '<div class="card"><p class="muted" style="margin:0">Rien de payé pour l’instant. Les postes apparaissent ici dès qu’ils passent en « Payé » dans l’onglet Budget.</p></div>'}
    ${block('attente', `⏳ ${who} va te rembourser`)}
    ${block('rembourse', `✅ ${who} t’a remboursé`)}
    ${block('offert', '🎁 Tu offres')}
    ${block(null, '❔ À trier')}
    ${block('perso', '👤 Pour toi seul')}
    <p class="muted small">Les montants sont la part de ${who} : la moitié du poste par défaut. Touche un poste pour changer sa part ou son état.${hidden && items.length ? ` ${hidden} poste${hidden > 1 ? 's' : ''} pas encore payé${hidden > 1 ? 's' : ''} : ${hidden > 1 ? 'ils apparaîtront' : 'il apparaîtra'} ici une fois en « Payé ».` : ''}</p>`;
  $$('[data-share]').forEach((el) => (el.onclick = () => shareSheet(trip, items.find((i) => i.id === el.dataset.share))));
  $$('[data-quick]').forEach((el) => (el.onclick = async () => {
    const i = items.find((x) => x.id === el.dataset.id);
    i.share = { ...(i.share || {}), status: el.dataset.quick };
    await save(); render(); toast(i.label + ' : ' + SHARE_STATUS[el.dataset.quick].label.toLowerCase() + ' ✓');
  }));
}
function shareSheet(trip, item) {
  let status = shareStatus(item); const linked = shareTx(item);
  const fmt = (v) => String(v).replace('.', ',');
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${esc(item.label)}</h3><span style="width:50px"></span></div>
    <p class="muted small">Prix total : ${eur(item.amount)}</p>
    <div class="chips" style="grid-template-columns:repeat(2,1fr);margin-bottom:14px">${['rembourse', 'attente', 'offert', 'perso'].map((k) => `<button class="chip ${k === status ? 'on' : ''}" data-ss="${k}"><span class="e">${SHARE_STATUS[k].icon}</span>${SHARE_STATUS[k].long}</button>`).join('')}</div>
    <div id="shPartWrap"><label class="field"><span>Part de ${esc(trip.companion)} (€)</span><input class="input" id="shAmt" inputmode="decimal" value="${fmt(sharePart(item))}"></label>
    <div class="btn-row" style="margin:0 0 14px"><button class="btn small" data-part="0.5">La moitié</button><button class="btn small" data-part="1">La totalité</button></div></div>
    <label class="field" id="shTxWrap" style="gap:10px;align-items:center"><input type="checkbox" id="shTx"> <span style="margin:0">Ajouter aussi en revenu (Remboursements), si ce n’est pas déjà noté</span></label>
    ${linked ? `<p class="small muted">💳 Compté dans tes revenus du ${shortDate(linked.date)}. Si tu changes l’état, ce revenu est retiré.</p>` : ''}
    <button class="btn primary block" data-a="ok">Enregistrer</button>
    ${status ? '<button class="btn block" data-a="reset" style="margin-top:8px">Remettre à trier</button>' : ''}`, (sh) => {
    const upd = () => {
      $('#shPartWrap', sh).style.display = status === 'perso' ? 'none' : 'block';
      $('#shTxWrap', sh).style.display = status === 'rembourse' && !linked ? 'flex' : 'none';
    };
    const dropTx = () => { if (linked) S.transactions = S.transactions.filter((t) => t !== linked); };
    upd();
    $$('[data-ss]', sh).forEach((b) => (b.onclick = () => { status = b.dataset.ss; $$('[data-ss]', sh).forEach((x) => x.classList.toggle('on', x === b)); upd(); }));
    $$('[data-part]', sh).forEach((b) => (b.onclick = () => { $('#shAmt', sh).value = fmt(round2(item.amount * +b.dataset.part)); }));
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      if (!status) return toast('Choisis remboursé, à venir ou offert');
      const share = { status };
      if (status !== 'perso') {
        const a = parseAmount($('#shAmt', sh).value);
        if (a == null || a < 0) return toast('Indique sa part');
        if (a > item.amount) return toast('Sa part dépasse le prix total');
        if (round2(a) !== round2(item.amount / 2)) share.amount = round2(a);
      }
      if (linked && status === 'rembourse') share.txId = linked.id; else dropTx();
      item.share = share;
      if (status === 'rembourse' && !linked && $('#shTx', sh).checked && sharePart(item) > 0) {
        const tx = { id: uid(), date: todayISO(), amount: sharePart(item), categoryId: 'remboursements', label: 'Remboursement de ' + trip.companion + ' (' + item.label + ')', note: trip.name, source: 'manual' };
        S.transactions.push(tx); share.txId = tx.id;
      }
      syncShareTx(item);
      await save(); closeSheet(); render(); toast('Enregistré ✓');
    };
    if ($('[data-a=reset]', sh)) $('[data-a=reset]', sh).onclick = async () => { dropTx(); delete item.share; await save(); closeSheet(); render(); };
  });
}
function itemSheet(trip, item, presetStatus) {
  const ed = !!item;
  let status = item ? itemStatus(item) : presetStatus || 'prevu';
  const linked = item && item.txId ? S.transactions.find((t) => t.id === item.txId) : null;
  const showDeduct = () => status === 'paye' && !linked;
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${ed ? 'Modifier' : presetStatus === 'paye' ? 'Dépense payée' : 'À prévoir'}</h3><span style="width:50px"></span></div>
    <div class="seg" id="iStatus">${['prevu', 'reserve', 'paye'].map((k) => `<button data-st="${k}" class="${k === status ? 'on' : ''}">${ITEM_STATUS[k].icon} ${k === 'prevu' ? 'Prévu' : k === 'reserve' ? 'Réservé' : 'Payé'}</button>`).join('')}</div>
    <label class="field"><span>Description</span><input class="input" id="iLabel" value="${esc(item ? item.label : '')}" placeholder="Ex. Vol Paris → Tokyo, taxi, resto…"></label>
    <div class="inline-fields">
      <label class="field"><span>Montant (€)</span><input class="input" id="iAmt" inputmode="decimal" value="${item ? String(item.amount).replace('.', ',') : ''}"></label>
      <label class="field"><span>Poste</span><select class="input" id="iCat">${TRIP_CATS.map((c) => `<option value="${c.id}" ${item && item.cat === c.id ? 'selected' : ''}>${c.icon} ${c.name}</option>`).join('')}</select></label>
    </div>
    <label class="field" id="iDlWrap" style="display:${status === 'paye' ? 'none' : 'block'}"><span>Date limite (annulation gratuite ou paiement)</span><input class="input" type="date" id="iDl" value="${item && item.deadline ? item.deadline : ''}"></label>
    <label class="field"><span>Note</span><input class="input" id="iNote" value="${esc(item ? item.note || '' : '')}" placeholder="Remboursable, à payer sur place…"></label>
    <label class="field" id="iTxWrap" style="display:${showDeduct() ? 'flex' : 'none'};gap:10px;align-items:center"><input type="checkbox" id="iTx" ${ed ? '' : 'checked'}> <span style="margin:0">Ajouter aussi à mes dépenses du mois (date d'aujourd'hui)</span></label>
    ${linked ? `<p class="small muted">💳 Compté dans tes dépenses du ${shortDate(linked.date)}. Les modifications de montant s'y appliquent aussi.</p>` : ''}
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Ajouter'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer</button>' : ''}`, (sh) => {
    if (!ed && !trip.items.length) setTimeout(() => $('#iLabel', sh).focus(), 250);
    $$('[data-st]', sh).forEach((b) => (b.onclick = () => {
      status = b.dataset.st; $$('[data-st]', sh).forEach((x) => x.classList.toggle('on', x === b));
      $('#iTxWrap', sh).style.display = showDeduct() ? 'flex' : 'none';
      $('#iDlWrap', sh).style.display = status === 'paye' ? 'none' : 'block';
      if (status === 'paye' && !linked && !ed) $('#iTx', sh).checked = true;
    }));
    $('#iLabel', sh).addEventListener('change', () => { if (!ed) $('#iCat', sh).value = guessTripCat($('#iLabel', sh).value); });
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const amount = parseAmount($('#iAmt', sh).value); const label = $('#iLabel', sh).value.trim();
      if (!label) return toast('Ajoute une description'); if (amount == null) return toast('Indique un montant');
      const data = { cat: $('#iCat', sh).value, label, amount: round2(amount), note: $('#iNote', sh).value.trim(), status, deadline: status === 'paye' ? null : $('#iDl', sh).value || null };
      if (ed) Object.assign(item, data); else { item = { id: uid(), ...data }; (trip.items = trip.items || []).push(item); }
      let added = false;
      if (linked) { linked.amount = data.amount; linked.label = label; }
      else if (status === 'paye' && $('#iTx', sh).checked) {
        const tx = { id: uid(), date: todayISO(), amount: data.amount, categoryId: 'voyages', label, note: '', source: 'manual', tripId: trip.id };
        S.transactions.push(tx); item.txId = tx.id; added = true;
      }
      syncShareTx(item);
      await save(); closeSheet(); render(); toast(added ? 'Enregistré et ajouté à tes dépenses ✓' : 'Enregistré');
    };
    if (ed) $('[data-a=del]', sh).onclick = () => {
      const go = async (withTx) => { trip.items = trip.items.filter((i) => i !== item); if (withTx && linked) S.transactions = S.transactions.filter((t) => t !== linked); await save(); render(); toast('Supprimé'); };
      if (linked) confirmSheet('Supprimer ce poste ?', `Il est aussi compté dans tes dépenses du ${shortDate(linked.date)}. Cette dépense sera supprimée aussi.`, 'Supprimer', () => go(true));
      else { closeSheet(); go(false); }
    };
  });
}

/* ---------- Budgets & alertes ---------- */
function budgetStatus(mk = curMonth()) {
  const txs = txOfMonth(mk);
  return catsOf('expense').filter((c) => c.budget > 0).map((c) => {
    const spent = round2(sum(txs.filter((t) => t.categoryId === c.id), (t) => t.amount));
    return { c, spent, ratio: spent / c.budget };
  }).sort((a, b) => b.ratio - a.ratio);
}
function budgetAlertAfterAdd(catId, mk) {
  const c = cat(catId); if (!c.budget || c.type !== 'expense') return '';
  const spent = sum(txOfMonth(mk).filter((t) => t.categoryId === catId), (t) => t.amount);
  const r = spent / c.budget;
  if (r >= 1) return ` · ⚠️ ${c.name} : budget dépassé (${eur0(spent)} / ${eur0(c.budget)})`;
  if (r >= 0.8) return ` · 🟠 ${c.name} : ${Math.round(r * 100)} % du budget`;
  return '';
}
function budgetBar(b, frac) {
  const over = b.ratio >= 1; const warn = b.ratio >= 0.8;
  return `<div class="cbar" data-cat-link="${b.c.id}"><div class="top"><span class="name">${b.c.icon} ${esc(b.c.name)}</span><span class="num">${over ? '⚠️ ' : warn ? '🟠 ' : ''}<b>${eur0(b.spent)}</b> / ${eur0(b.c.budget)}</span></div>
    <div class="bar ${over ? 'over' : ''}" style="position:relative"><span style="width:${Math.min(100, b.ratio * 100)}%;${warn && !over ? 'background:var(--series-4)' : ''}"></span>${frac != null ? `<i class="pace" style="left:${Math.min(100, frac * 100)}%"></i>` : ''}</div>
    <div class="sub"><span>${over ? 'Dépassé de ' + eur0(b.spent - b.c.budget) : 'Reste ' + eur0(b.c.budget - b.spent)}</span><span>${Math.round(b.ratio * 100)} %</span></div></div>`;
}
ROUTES.budgets = () => {
  setTitle('Budgets & alertes', '#/more');
  const cm = curMonth(); const prev = prevMonths(cm, 3); const frac = new Date().getDate() / daysInMonth(cm);
  const rows = catsOf('expense').map((c) => ({ c, avg: round2(avgCatOver(prev, c.id)), spent: round2(sum(txOfMonth(cm).filter((t) => t.categoryId === c.id), (t) => t.amount)) }))
    .filter((r) => r.avg > 0 || r.spent > 0 || r.c.budget).sort((a, b) => b.avg - a.avg);
  const others = catsOf('expense').filter((c) => !rows.find((r) => r.c === c));
  const bs = budgetStatus(cm);
  view().innerHTML = `
    ${bs.length ? `<div class="card"><h2><span>Ce mois-ci</span><span class="small">mois écoulé à ${Math.round(frac * 100)} %</span></h2>${bs.map((b) => budgetBar(b, frac)).join('')}<p class="muted small" style="margin:6px 0 0">Le trait vertical indique où tu devrais en être à cette date du mois.</p></div>` : ''}
    <p class="muted small">Fixe un plafond mensuel par catégorie. Tu es alerté à 80 % (🟠) et à 100 % (⚠️), sur l'accueil et quand tu ajoutes une dépense. Laisse vide pour aucun plafond.</p>
    <div class="card" style="padding:4px 16px">${rows.map((r) => `<div class="budget-row"><div><div class="t1">${r.c.icon} ${esc(r.c.name)}</div><div class="t2">Moyenne ${eur0(r.avg)}/mois · ce mois ${eur0(r.spent)}</div></div>
      <input class="input" inputmode="decimal" data-bud="${r.c.id}" data-avg="${r.avg}" value="${r.c.budget ? String(r.c.budget).replace('.', ',') : ''}" placeholder="—" aria-label="Plafond ${esc(r.c.name)}"></div>`).join('')}
      ${others.length ? `<details style="padding:10px 0"><summary class="small muted">Autres catégories (${others.length})</summary>${others.map((c) => `<div class="budget-row"><div><div class="t1">${c.icon} ${esc(c.name)}</div></div><input class="input" inputmode="decimal" data-bud="${c.id}" data-avg="0" value="${c.budget ? String(c.budget).replace('.', ',') : ''}" placeholder="—"></div>`).join('')}</details>` : ''}
    </div>
    <div class="btn-row"><button class="btn" id="suggest">Suggérer des plafonds</button><button class="btn primary" id="saveBud">Enregistrer</button></div>
    <p class="muted small">« Suggérer » propose ta moyenne des 3 derniers mois moins 10 %, pour les catégories courantes (hors voyages, prêt et charges fixes).</p>`;
  $('#suggest').onclick = () => {
    let n = 0;
    $$('[data-bud]').forEach((el) => { const avg = +el.dataset.avg; if (!el.value && avg >= 20 && !['voyages', 'pret', 'charges', 'frais', 'ecole', 'logement'].includes(el.dataset.bud)) { el.value = String(Math.max(5, Math.round((avg * 0.9) / 5) * 5)); n++; } });
    toast(n ? n + ' plafond(s) proposé(s), vérifie puis enregistre' : 'Rien à suggérer');
  };
  $('#saveBud').onclick = async () => {
    $$('[data-bud]').forEach((el) => { const c = S.categories.find((x) => x.id === el.dataset.bud); if (c) c.budget = el.value.trim() ? parseAmount(el.value) || 0 : 0; });
    await save(); render(); toast('Budgets enregistrés ✓');
  };
  $$('[data-cat-link]').forEach((el) => (el.onclick = () => { UI.month = cm; UI.catFilter = el.dataset.catLink; location.hash = '#/ops'; }));
};

/* ---------- Abonnements & prélèvements détectés ---------- */
const SUB_EXCLUDE = ['courses', 'cash', 'voyages', 'cadeaux', 'repas', 'divers', 'sorties', 'shopping', 'transport', 'paris'];
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const subKey = (label) => normalize(label).replace(/[0-9]/g, ' ').replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
/* Charge résiliée : plus de récurrence, et ses anciens paiements ne servent plus à la repérer. L'historique ne change pas.
   settings.stopped = { libellé : date d'arrêt } ; un réabonnement sera repéré par ses nouveaux paiements. */
function stopCharge(key) {
  (S.settings.stopped = S.settings.stopped || {})[key] = todayISO();
  S.recurring = S.recurring.filter((r) => subKey(r.label) !== key);
}
function detectSubscriptions() {
  const groups = new Map(); const ignored = S.settings.subIgnore || []; const stopped = S.settings.stopped || {};
  for (const t of S.transactions) {
    if (txType(t) !== 'expense' || SUB_EXCLUDE.includes(t.categoryId)) continue;
    const key = subKey(t.label) || t.categoryId;
    if (stopped[key] && t.date <= stopped[key]) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const out = [];
  for (const [key, txs] of groups) {
    if (ignored.includes(key)) continue;
    txs.sort((a, b) => a.date.localeCompare(b.date));
    const months = [...new Set(txs.map((t) => monthOf(t.date)))];
    if (months.length < 2) continue;
    const perMonth = months.map((m) => round2(sum(txs.filter((t) => monthOf(t.date) === m), (t) => t.amount)));
    const med = median(perMonth);
    if (perMonth.some((v) => Math.abs(v - med) > med * 0.25)) continue;
    const last = txs[txs.length - 1];
    const prevTx = [...txs].reverse().find((t) => monthOf(t.date) < monthOf(last.date));
    const increase = prevTx && last.amount > prevTx.amount * 1.01 ? round2(last.amount - prevTx.amount) : 0;
    const lastMonth = months[months.length - 1];
    out.push({ key, label: last.label, categoryId: last.categoryId, monthly: round2(perMonth[perMonth.length - 1]), lastDate: last.date, count: months.length, increase, prevAmount: prevTx ? prevTx.amount : null, active: lastMonth >= addMonths(curMonth(), -1), fixed: txs.some((t) => t.source === 'recurring') });
  }
  return out.sort((a, b) => b.monthly - a.monthly);
}
function recentIncreases() { return detectSubscriptions().filter((s) => s.increase > 0 && s.active && daysUntil(s.lastDate) >= -45); }
ROUTES.subs = () => {
  setTitle('Abonnements', '#/more');
  const all = detectSubscriptions(); const active = all.filter((s) => s.active); const old = all.filter((s) => !s.active);
  const subs = active.filter((s) => !s.fixed); const fixed = active.filter((s) => s.fixed);
  const tot = sum(active, (s) => s.monthly);
  const row = (s) => `<li class="row wrap" data-sub="${esc(s.key)}"><span class="emoji">${cat(s.categoryId).icon}</span><span class="main"><div class="t1">${esc(s.label)}</div>
    <div class="t2">${s.increase > 0 ? `<span class="badge">⬆️ +${eur(s.increase)} (avant ${eur(s.prevAmount)})</span> ` : ''}Vu ${s.count} mois · dernier le ${shortDate(s.lastDate)}${s.active ? '' : ' · plus vu depuis'}</div></span>
    <span style="text-align:right"><div class="amt">${eur(s.monthly)}</div><div class="t2 muted small">${eur0(s.monthly * 12)}/an</div></span></li>`;
  view().innerHTML = `
    <div class="card"><div class="muted small">Total de ce qui revient chaque mois</div><div class="hero">${eur(tot)}<span class="muted small" style="font-weight:500"> /mois</span></div><div class="muted">soit ${eur0(tot * 12)} par an</div></div>
    <p class="muted small">Détectés automatiquement : même libellé, au moins 2 mois de suite, montant stable. Touche une ligne si tu l'as résilié ou si ce n'est pas un abonnement.</p>
    ${subs.length ? `<div class="section-title">Abonnements</div><div class="card" style="padding:4px 16px"><ul class="list">${subs.map(row).join('')}</ul></div>` : ''}
    ${fixed.length ? `<div class="section-title">Prélèvements fixes</div><div class="card" style="padding:4px 16px"><ul class="list">${fixed.map(row).join('')}</ul></div>` : ''}
    ${old.length ? `<div class="section-title">Plus vus récemment (résiliés ?)</div><div class="card" style="padding:4px 16px"><ul class="list">${old.map(row).join('')}</ul></div>` : ''}
    ${!all.length ? '<div class="empty"><div class="big">📺</div><p>Aucun abonnement détecté pour l’instant. Il faut au moins deux mois de dépenses.</p></div>' : ''}
    ${(S.settings.subIgnore || []).length ? `<button class="btn block small" id="unIgnore">Réafficher les ${(S.settings.subIgnore || []).length} élément(s) masqué(s)</button>` : ''}`;
  $$('[data-sub]').forEach((el) => (el.onclick = () => {
    const s = all.find((x) => x.key === el.dataset.sub);
    openSheet(`<div class="sheet-head"><h3>${esc(s.label)}</h3><button data-a="x">Fermer</button></div>
      <div class="kv"><span>Montant mensuel</span><b>${eur(s.monthly)}</b></div><div class="kv"><span>Coût annuel</span><b>${eur(s.monthly * 12)}</b></div><div class="kv"><span>Vu</span><b>${s.count} mois</b></div>
      <div class="btn-row" style="flex-direction:column"><button class="btn" data-a="ops">Voir les opérations</button><button class="btn danger" data-a="stop">C'est résilié, je ne paie plus</button><button class="btn danger" data-a="ign">Ce n'est pas un abonnement</button></div>`, (sh) => {
      $('[data-a=x]', sh).onclick = closeSheet;
      $('[data-a=ops]', sh).onclick = () => { closeSheet(); UI.search = s.label; location.hash = '#/ops'; };
      $('[data-a=stop]', sh).onclick = async () => { stopCharge(s.key); await save(); closeSheet(); render(); toast(s.label + ' retiré ✓'); };
      $('[data-a=ign]', sh).onclick = async () => { (S.settings.subIgnore = S.settings.subIgnore || []).push(s.key); await save(); closeSheet(); render(); toast('Masqué'); };
    });
  }));
  const u = $('#unIgnore'); if (u) u.onclick = async () => { S.settings.subIgnore = []; await save(); render(); };
};

/* ---------- Bilan du mois ---------- */
function monthReport(mk) {
  const txs = txOfMonth(mk); const t = totals(txs); const pm = addMonths(mk, -1); const pt = totals(txOfMonth(pm));
  const prev = prevMonths(mk, 3);
  const cats = byCategory(txs, 'expense').map((c) => ({ ...c, avg: avgCatOver(prev, c.id) }));
  const ups = cats.filter((c) => c.id !== 'voyages' && c.avg > 0 && c.v - c.avg > 20 && c.v > c.avg * 1.25).sort((a, b) => (b.v - b.avg) - (a.v - a.avg)).slice(0, 2);
  const downs = cats.filter((c) => c.id !== 'voyages' && c.avg - c.v > 20 && c.v < c.avg * 0.75).sort((a, b) => (b.avg - b.v) - (a.avg - a.v)).slice(0, 2);
  const missing = prev.length ? catsOf('expense').filter((c) => c.id !== 'voyages' && !cats.find((x) => x.id === c.id) && avgCatOver(prev, c.id) > 30).map((c) => ({ id: c.id, v: 0, avg: avgCatOver(prev, c.id) })).slice(0, 1) : [];
  return { mk, t, pt, hasPrev: txOfMonth(pm).length > 0, top: cats.slice(0, 3), ups, downs: downs.concat(missing).slice(0, 2), over: budgetStatus(mk).filter((b) => b.ratio >= 1) };
}
function reportHTML(r) {
  const m = MONTHS[+r.mk.slice(5) - 1]; const pmName = MONTHS[+addMonths(r.mk, -1).slice(5) - 1];
  const expDelta = r.hasPrev && r.pt.exp ? (r.t.exp - r.pt.exp) / r.pt.exp : null;
  const line = (c, kind) => `<div class="kv"><span>${cat(c.id).icon} ${esc(cat(c.id).name)}</span><span class="num ${kind === 'up' ? 'neg' : 'pos'}">${eur0(c.v)} <span class="muted small">(moy. ${eur0(c.avg)})</span></span></div>`;
  return `<div class="stats" style="margin-top:0"><div class="stat"><div class="label">Revenus</div><div class="value">${eur0(r.t.inc)}</div></div><div class="stat"><div class="label">Dépenses</div><div class="value">${eur0(r.t.exp)}</div></div><div class="stat"><div class="label">Solde</div><div class="value ${r.t.net >= 0 ? 'pos' : 'neg'}">${signed(r.t.net, true)}</div></div></div>
    <p class="small" style="margin:10px 0 4px">${expDelta != null ? `Tu as dépensé <b>${expDelta >= 0 ? '+' : ''}${Math.round(expDelta * 100)} %</b> par rapport à ${pmName} (${eur0(r.pt.exp)}). ` : ''}${r.top.length ? `Tes plus gros postes en ${m} : ${r.top.map((c) => `${esc(cat(c.id).name)} (${eur0(c.v)})`).join(', ')}.` : ''}</p>
    ${r.ups.length ? `<div class="small muted" style="margin-top:8px">📈 En hausse</div>${r.ups.map((c) => line(c, 'up')).join('')}` : ''}
    ${r.downs.length ? `<div class="small muted" style="margin-top:8px">📉 En baisse, bien joué</div>${r.downs.map((c) => line(c, 'down')).join('')}` : ''}
    ${r.over.length ? `<div class="small muted" style="margin-top:8px">⚠️ Au-dessus de tes plafonds</div>${r.over.map((b) => `<div class="kv"><span>${b.c.icon} ${esc(b.c.name)}</span><span class="num neg">${eur0(b.spent)} / ${eur0(b.c.budget)}</span></div>`).join('')}` : ''}`;
}

/* ---------- Partage des frais ---------- */
const ME = 'me';
const pName = (g, id) => (g.people.find((p) => p.id === id) || { name: '?' }).name;
function splitBalances(g) {
  const bal = {}; g.people.forEach((p) => (bal[p.id] = 0));
  for (const e of g.entries) {
    if (e.kind === 'settle') { bal[e.paidBy] = (bal[e.paidBy] || 0) + e.amount; bal[e.to] = (bal[e.to] || 0) - e.amount; continue; }
    const among = e.among && e.among.length ? e.among : g.people.map((p) => p.id);
    bal[e.paidBy] = (bal[e.paidBy] || 0) + e.amount;
    const share = e.amount / among.length;
    among.forEach((id) => (bal[id] = (bal[id] || 0) - share));
  }
  Object.keys(bal).forEach((k) => (bal[k] = round2(bal[k])));
  return bal;
}
function splitTransfers(g) {
  const bal = splitBalances(g);
  const cred = Object.entries(bal).filter(([, v]) => v > 0.004).map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
  const debt = Object.entries(bal).filter(([, v]) => v < -0.004).map(([id, v]) => ({ id, v: -v })).sort((a, b) => b.v - a.v);
  const out = [];
  let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const x = round2(Math.min(debt[i].v, cred[j].v));
    if (x > 0) out.push({ from: debt[i].id, to: cred[j].id, amount: x });
    debt[i].v = round2(debt[i].v - x); cred[j].v = round2(cred[j].v - x);
    if (debt[i].v <= 0.004) i++;
    if (cred[j].v <= 0.004) j++;
  }
  return out;
}
function splitSummaryLine(g) {
  const b = splitBalances(g)[ME] || 0;
  if (Math.abs(b) < 0.01) return 'Tout est réglé ✓';
  return b > 0 ? `On te doit ${eur(b)}` : `Tu dois ${eur(-b)}`;
}
function splitStats(g) {
  const exp = g.entries.filter((e) => e.kind !== 'settle');
  const total = round2(sum(exp, (e) => e.amount));
  const mine = round2(sum(exp, (e) => { const among = e.among && e.among.length ? e.among : g.people.map((p) => p.id); return among.includes(ME) ? e.amount / among.length : 0; }));
  const paidByMe = round2(sum(exp.filter((e) => e.paidBy === ME), (e) => e.amount));
  return { total, mine, paidByMe };
}
ROUTES.split = (id) => {
  if (id) return splitDetail(id);
  setTitle('Partage des frais', '#/more');
  $('#topRight').innerHTML = '<button class="btn small primary" id="newGroup">+ Groupe</button>';
  $('#newGroup').onclick = () => groupSheet();
  const groups = [...S.splits].reverse();
  view().innerHTML = groups.length ? groups.map((g) => {
    const b = splitBalances(g)[ME] || 0; const st = splitStats(g);
    return `<a class="card" href="#/split/${g.id}" style="display:block;color:inherit"><h2><span style="color:var(--text);font-size:17px">👥 ${esc(g.name)}</span><span class="chev">›</span></h2>
      <div class="muted small">${g.people.map((p) => esc(p.name)).join(', ')}${g.tripId && S.trips.find((t) => t.id === g.tripId) ? ' · ✈️ ' + esc(S.trips.find((t) => t.id === g.tripId).name) : ''}</div>
      <div class="kv" style="margin-top:8px"><span>Total des dépenses</span><b class="num">${eur(st.total)}</b></div>
      <div class="kv"><span>${Math.abs(b) < 0.01 ? 'Équilibre' : b > 0 ? 'On te doit' : 'Tu dois'}</span><b class="num ${Math.abs(b) < 0.01 ? '' : b > 0 ? 'pos' : 'neg'}">${Math.abs(b) < 0.01 ? 'Réglé ✓' : eur(Math.abs(b))}</b></div></a>`;
  }).join('') : `<div class="empty"><div class="big">👥</div><p>Crée un groupe pour un voyage, une colocation ou une soirée : note qui paie quoi, l'appli calcule qui doit combien à qui.</p><button class="btn primary" id="newGroup2">Créer un groupe</button></div>`;
  const n2 = $('#newGroup2'); if (n2) n2.onclick = () => groupSheet();
};
function groupSheet(g) {
  const ed = !!g;
  const others = g ? g.people.filter((p) => p.id !== ME).map((p) => p.name).join(', ') : '';
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${ed ? 'Modifier le groupe' : 'Nouveau groupe'}</h3><span style="width:50px"></span></div>
    <label class="field"><span>Nom</span><input class="input" id="gName" value="${esc(g ? g.name : '')}" placeholder="Ex. Bali avec Emma"></label>
    <label class="field"><span>Avec qui ? (prénoms séparés par des virgules)</span><input class="input" id="gPeople" value="${esc(others)}" placeholder="Ex. Emma, Lucas"></label>
    ${S.trips.length ? `<label class="field"><span>Voyage lié (facultatif)</span><select class="input" id="gTrip"><option value="">Aucun</option>${S.trips.map((t) => `<option value="${t.id}" ${g && g.tripId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>` : ''}
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Créer'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer le groupe</button>' : ''}`, (sh) => {
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const name = $('#gName', sh).value.trim(); if (!name) return toast('Donne un nom au groupe');
      const names = $('#gPeople', sh).value.split(',').map((x) => x.trim()).filter(Boolean);
      if (!names.length) return toast('Ajoute au moins une personne');
      const tr = $('#gTrip', sh);
      if (ed) {
        const keep = g.people.filter((p) => p.id === ME || names.includes(p.name));
        for (const n of names) if (!keep.find((p) => p.name === n)) keep.push({ id: uid(), name: n });
        const removed = g.people.filter((p) => !keep.includes(p));
        if (removed.some((p) => g.entries.some((e) => e.paidBy === p.id || e.to === p.id || (e.among || []).includes(p.id)))) return toast('Impossible de retirer quelqu’un qui a déjà des dépenses');
        Object.assign(g, { name, people: keep, tripId: tr ? tr.value || null : g.tripId });
      } else {
        g = { id: uid(), name, tripId: tr ? tr.value || null : null, people: [{ id: ME, name: 'Moi' }, ...names.map((n) => ({ id: uid(), name: n }))], entries: [] };
        S.splits.push(g);
      }
      await save(); closeSheet(); location.hash = '#/split/' + g.id; render();
    };
    if (ed) $('[data-a=del]', sh).onclick = () => confirmSheet('Supprimer le groupe ?', 'Les dépenses du groupe seront supprimées. Celles ajoutées à tes opérations restent.', 'Supprimer', async () => { S.splits = S.splits.filter((x) => x !== g); await save(); location.hash = '#/split'; });
  });
}
function splitDetail(id) {
  const g = S.splits.find((x) => x.id === id);
  if (!g) { location.hash = '#/split'; return; }
  setTitle(g.name, '#/split');
  $('#topRight').innerHTML = '<button class="btn small" id="editGroup">Modifier</button>';
  $('#editGroup').onclick = () => groupSheet(g);
  const st = splitStats(g); const tr = splitTransfers(g); const bal = splitBalances(g);
  const entries = [...g.entries].sort((a, b) => b.date.localeCompare(a.date));
  view().innerHTML = `
    <div class="card"><div class="muted small">${g.people.map((p) => esc(p.name)).join(', ')}</div>
      <div class="stats"><div class="stat"><div class="label">Total</div><div class="value">${eur0(st.total)}</div></div><div class="stat"><div class="label">Ta part</div><div class="value">${eur0(st.mine)}</div></div><div class="stat"><div class="label">Tu as payé</div><div class="value">${eur0(st.paidByMe)}</div></div></div>
      <div class="hero small ${bal[ME] > 0.004 ? 'pos' : bal[ME] < -0.004 ? 'neg' : ''}" style="margin-top:10px">${splitSummaryLine(g)}</div>
      <div class="btn-row"><button class="btn small primary" id="addShared">+ Dépense</button><button class="btn small" id="shareSplit">📤 Partager le récap</button></div></div>
    <div class="section-title">Pour équilibrer</div>
    <div class="card" style="padding:4px 16px">${tr.length ? `<ul class="list">${tr.map((t, k) => `<li class="row" style="cursor:default"><span class="main"><div class="t1">${esc(pName(g, t.from))} → ${esc(pName(g, t.to))}</div><div class="t2">${t.from === ME ? 'Tu dois rembourser' : t.to === ME ? 'Te doit' : 'Entre eux'}</div></span><span class="amt">${eur(t.amount)}</span><button class="btn small" data-settle="${k}" style="margin-left:8px">Réglé</button></li>`).join('')}</ul>` : '<p class="muted">Tout le monde est à l’équilibre ✓</p>'}</div>
    <div class="section-title">Dépenses (${entries.length})</div>
    <div class="card" style="padding:4px 16px">${entries.length ? `<ul class="list">${entries.map((e) => {
      if (e.kind === 'settle') return `<li class="row wrap" data-entry="${e.id}"><span class="emoji">🤝</span><span class="main"><div class="t1">${esc(pName(g, e.paidBy))} a remboursé ${esc(pName(g, e.to))}</div><div class="t2">${shortDate(e.date)}</div></span><span class="amt muted">${eur(e.amount)}</span></li>`;
      const among = e.among && e.among.length ? e.among : g.people.map((p) => p.id);
      const forWho = among.length === g.people.length ? 'pour tout le monde' : 'pour ' + among.map((x) => pName(g, x)).join(', ');
      return `<li class="row wrap" data-entry="${e.id}"><span class="emoji">🧾</span><span class="main"><div class="t1">${esc(e.label)}</div><div class="t2">Payé par ${esc(pName(g, e.paidBy))}, ${esc(forWho)} · ${shortDate(e.date)}${e.txId ? ' · 💳' : ''}</div></span><span class="amt">${eur(e.amount)}</span></li>`;
    }).join('')}</ul>` : '<p class="muted">Ajoute la première dépense avec le bouton « + Dépense ».</p>'}</div>
    <p class="muted small">💳 = ajoutée à tes opérations. Quand tu paies pour le groupe, la dépense complète est comptée dans ton budget. Quand on te rembourse, l'appli peut ajouter le remboursement en revenu.</p>`;
  $('#addShared').onclick = () => sharedSheet(g);
  $$('[data-entry]').forEach((el) => (el.onclick = () => { const e = g.entries.find((x) => x.id === el.dataset.entry); if (e.kind === 'settle') settleSheet(g, null, e); else sharedSheet(g, e); }));
  $$('[data-settle]').forEach((el) => (el.onclick = () => settleSheet(g, tr[+el.dataset.settle])));
  $('#shareSplit').onclick = async () => {
    const lines = [`👥 ${g.name} : ${eur(st.total)} de dépenses`];
    for (const p of g.people) lines.push(`• ${p.name} : ${(bal[p.id] || 0) >= 0 ? '+' : ''}${eur(bal[p.id] || 0)}`);
    lines.push(tr.length ? 'Pour équilibrer :' : 'Tout est réglé ✓');
    for (const t of tr) lines.push(`→ ${pName(g, t.from)} doit ${eur(t.amount)} à ${pName(g, t.to)}`);
    const text = lines.join('\n');
    if (navigator.share && /iPhone|iPad|Android/i.test(navigator.userAgent)) navigator.share({ text }).catch(() => {});
    else { try { await navigator.clipboard.writeText(text); toast('Récap copié ✓'); } catch { toast('Copie impossible'); } }
  };
}
function sharedSheet(g, e) {
  const ed = !!e;
  const trip = g.tripId ? S.trips.find((t) => t.id === g.tripId) : null;
  const linked = e && e.txId ? S.transactions.find((t) => t.id === e.txId) : null;
  let among = e ? (e.among && e.among.length ? [...e.among] : g.people.map((p) => p.id)) : g.people.map((p) => p.id);
  let paidBy = e ? e.paidBy : ME;
  const catOpts = catsOf('expense').map((c) => `<option value="${c.id}" ${c.id === (trip ? 'voyages' : 'repas') ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('');
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${ed ? 'Modifier' : 'Dépense partagée'}</h3><span style="width:50px"></span></div>
    <label class="field"><span>Description</span><input class="input" id="sLabel" value="${esc(e ? e.label : '')}" placeholder="Ex. Resto, taxi, courses…"></label>
    <div class="inline-fields"><label class="field"><span>Montant (€)</span><input class="input" id="sAmt" inputmode="decimal" value="${e ? String(e.amount).replace('.', ',') : ''}"></label>
    <label class="field"><span>Date</span><input class="input" type="date" id="sDate" value="${e ? e.date : todayISO()}"></label></div>
    <label class="field"><span>Payé par</span><div class="seg" id="sPaid">${g.people.map((p) => `<button data-pb="${p.id}" class="${p.id === paidBy ? 'on' : ''}">${esc(p.name)}</button>`).join('')}</div></label>
    <label class="field"><span>Pour qui</span><div class="chips" id="sAmong" style="grid-template-columns:repeat(3,1fr)">${g.people.map((p) => `<button class="chip ${among.includes(p.id) ? 'on' : ''}" data-am="${p.id}" style="min-height:44px">${esc(p.name)}</button>`).join('')}</div></label>
    <p class="small muted" id="sShare"></p>
    <div id="sTxWrap" style="display:${paidBy === ME && !linked ? 'block' : 'none'}">
      <label class="field" style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="sTx" ${ed ? '' : 'checked'}> <span style="margin:0">Ajouter à mes dépenses (montant total payé)</span></label>
      <label class="field"><span>Catégorie</span><select class="input" id="sCat">${catOpts}</select></label>
    </div>
    ${linked ? `<p class="small muted">💳 Comptée dans tes opérations du ${shortDate(linked.date)}.</p>` : ''}
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Ajouter'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer</button>' : ''}`, (sh) => {
    const upd = () => {
      const a = parseAmount($('#sAmt', sh).value) || 0;
      $('#sShare', sh).textContent = among.length ? `${eur(a / among.length)} par personne (${among.length})` : 'Choisis au moins une personne';
      $('#sTxWrap', sh).style.display = paidBy === ME && !linked ? 'block' : 'none';
    };
    upd(); $('#sAmt', sh).oninput = upd;
    $$('[data-pb]', sh).forEach((b) => (b.onclick = () => { paidBy = b.dataset.pb; $$('[data-pb]', sh).forEach((x) => x.classList.toggle('on', x === b)); upd(); }));
    $$('[data-am]', sh).forEach((b) => (b.onclick = () => { const id = b.dataset.am; among = among.includes(id) ? among.filter((x) => x !== id) : [...among, id]; b.classList.toggle('on', among.includes(id)); upd(); }));
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const label = $('#sLabel', sh).value.trim(); const amount = parseAmount($('#sAmt', sh).value); const date = $('#sDate', sh).value || todayISO();
      if (!label) return toast('Ajoute une description'); if (!amount || amount <= 0) return toast('Indique un montant'); if (!among.length) return toast('Choisis pour qui');
      const data = { kind: 'expense', label, amount: round2(amount), date, paidBy, among: among.length === g.people.length ? [] : among };
      if (ed) Object.assign(e, data); else { e = { id: uid(), ...data }; g.entries.push(e); }
      if (linked) {
        if (paidBy === ME) Object.assign(linked, { amount: data.amount, label, date });
        else { S.transactions = S.transactions.filter((t) => t !== linked); delete e.txId; }
      } else if (paidBy === ME && $('#sTx', sh).checked) {
        const tx = { id: uid(), date, amount: data.amount, categoryId: $('#sCat', sh).value, label: label + ' (' + g.name + ')', note: 'Dépense partagée', source: 'manual', tripId: trip && $('#sCat', sh).value === 'voyages' ? trip.id : undefined };
        S.transactions.push(tx); e.txId = tx.id;
        if (tx.tripId) syncTripItem(tx, undefined, true);
      }
      await save(); closeSheet(); render(); toast('Enregistré');
    };
    if (ed) $('[data-a=del]', sh).onclick = () => confirmSheet('Supprimer cette dépense ?', linked ? 'Elle sera aussi retirée de tes opérations.' : 'Elle sera retirée du groupe.', 'Supprimer', async () => {
      g.entries = g.entries.filter((x) => x !== e);
      if (linked) { S.transactions = S.transactions.filter((t) => t !== linked); for (const t of S.trips) if (t.items) t.items = t.items.filter((i) => i.txId !== linked.id); }
      await save(); render();
    });
  });
}
function settleSheet(g, t, existing) {
  const ed = !!existing;
  const from = ed ? existing.paidBy : t.from; const to = ed ? existing.to : t.to;
  const linked = existing && existing.txId ? S.transactions.find((x) => x.id === existing.txId) : null;
  const involvesMe = from === ME || to === ME;
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>Remboursement</h3><span style="width:50px"></span></div>
    <p><b>${esc(pName(g, from))}</b> rembourse <b>${esc(pName(g, to))}</b></p>
    <label class="field"><span>Montant (€)</span><input class="input" id="rAmt" inputmode="decimal" value="${String(ed ? existing.amount : t.amount).replace('.', ',')}"></label>
    ${involvesMe && !linked ? `<label class="field" style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="rTx" ${ed ? '' : 'checked'}> <span style="margin:0">${to === ME ? 'Ajouter en revenu (Remboursements)' : 'Ajouter à mes dépenses'}</span></label>` : ''}
    ${linked ? `<p class="small muted">💳 Compté dans tes opérations du ${shortDate(linked.date)}.</p>` : ''}
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Marquer comme réglé'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Annuler ce remboursement</button>' : ''}`, (sh) => {
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const amount = parseAmount($('#rAmt', sh).value); if (!amount || amount <= 0) return toast('Indique un montant');
      let e = existing;
      if (ed) e.amount = round2(amount); else { e = { id: uid(), kind: 'settle', label: 'Remboursement', amount: round2(amount), date: todayISO(), paidBy: from, to }; g.entries.push(e); }
      if (linked) linked.amount = round2(amount);
      else if (involvesMe && $('#rTx', sh) && $('#rTx', sh).checked) {
        const trip = g.tripId ? S.trips.find((x) => x.id === g.tripId) : null;
        const tx = to === ME
          ? { id: uid(), date: todayISO(), amount: round2(amount), categoryId: 'remboursements', label: 'Remboursement de ' + pName(g, from) + ' (' + g.name + ')', note: 'Partage des frais', source: 'manual' }
          : { id: uid(), date: todayISO(), amount: round2(amount), categoryId: trip ? 'voyages' : 'divers', label: 'Remboursement à ' + pName(g, to) + ' (' + g.name + ')', note: 'Partage des frais', source: 'manual', tripId: trip ? trip.id : undefined };
        S.transactions.push(tx); e.txId = tx.id;
      }
      await save(); closeSheet(); render(); toast('Remboursement enregistré ✓');
    };
    if (ed) $('[data-a=del]', sh).onclick = async () => { g.entries = g.entries.filter((x) => x !== existing); if (linked) S.transactions = S.transactions.filter((x) => x !== linked); await save(); closeSheet(); render(); };
  });
}

/* ---------- Séjours (périodes à l'étranger, tout en euros) ---------- */
function activePeriod(date = todayISO()) { return S.periods.find((p) => p.start && p.start <= date && (!p.end || date <= p.end)) || null; }
function inPeriod(t, p) { if (t.periodId === 'none') return false; if (t.periodId) return t.periodId === p.id; return !!p.start && t.date >= p.start && (!p.end || t.date <= p.end); }
function periodTx(p) { return S.transactions.filter((t) => inPeriod(t, p)); }
function periodDates(p) { return p.start ? shortDate(p.start) + (p.end ? ' → ' + shortDate(p.end) : '') : ''; }
function periodPhase(p) {
  if (!p.start) return 'Dates à définir';
  const ds = daysUntil(p.start); const de = p.end ? daysUntil(p.end) : null;
  if (ds > 0) return `Départ dans ${ds} jour${ds > 1 ? 's' : ''}`;
  if (de != null && de < 0) return 'Terminé';
  const monthsTotal = p.end ? Math.max(1, Math.round((daysUntil(p.end) - ds + 1) / 30.44)) : null;
  const monthNow = Math.floor(-ds / 30.44) + 1;
  return `Mois ${monthNow}${monthsTotal ? ' sur ' + monthsTotal : ''}${de != null ? ` · retour dans ${de} jour${de > 1 ? 's' : ''}` : ''}`;
}
function periodStatsHTML(t) {
  return `<div class="stats"><div class="stat"><div class="label">Gagné</div><div class="value">${eur0(t.inc)}</div></div><div class="stat"><div class="label">Dépensé</div><div class="value">${eur0(t.exp)}</div></div><div class="stat"><div class="label">${t.net >= 0 ? 'Mis de côté' : 'Solde'}</div><div class="value ${t.net >= 0 ? 'pos' : 'neg'}">${signed(t.net, true)}</div></div></div>`;
}
/* Séjour à montrer sur l'accueil : en cours, départ dans moins de 45 jours, ou terminé depuis moins de 30 jours */
function homePeriod() {
  const a = activePeriod(); if (a) return a;
  const soon = S.periods.filter((p) => p.start && daysUntil(p.start) > 0 && daysUntil(p.start) <= 45).sort((a, b) => a.start.localeCompare(b.start))[0];
  if (soon) return soon;
  return S.periods.filter((p) => p.end && daysUntil(p.end) < 0 && daysUntil(p.end) >= -30).sort((a, b) => b.end.localeCompare(a.end))[0] || null;
}
function periodHomeCard() {
  const p = homePeriod(); if (!p) return '';
  const t = totals(periodTx(p)); const cm = curMonth();
  const cap = !p.budget || (p.end && p.end < todayISO()) ? '' : `<div style="margin-top:10px">${p.start > todayISO() ? capHTML(capPreview(p)) : `<div class="small"><b>🎯 ${monthLabel(cm)}</b></div>${capHTML(capMonth(p, cm))}`}</div>`;
  return `<a class="card" href="#/period/${p.id}" style="display:block;color:inherit"><h2><span>${esc(p.icon || '🌎')} ${esc(p.name)}</span><span class="chev">›</span></h2>
    <div class="muted small">${periodDates(p)} · <b>${periodPhase(p)}</b></div>${cap}${t.inc || t.exp ? periodStatsHTML(t) : '<div class="muted small" style="margin-top:6px">Tout ce que tu gagnes et dépenses pendant le séjour sera compté ici.</div>'}</a>`;
}
/* Compteur mensuel d'un séjour : budget du mois, charges fixes comprises.
   p.charges = { clé: true|false } garde les choix faits dans « Ce qui compte » ; sans choix, tout compte sauf l'épargne.
   Clés : 'r:<id>' opération récurrente, 's:<libellé>' abonnement détecté, 'trips' dépenses de voyages. */
const TRIPS_KEY = 'trips';
function capCharges() {
  const rec = S.recurring.filter((r) => r.active && cat(r.categoryId).type !== 'income')
    .map((r) => ({ key: 'r:' + r.id, label: r.label, amount: r.amount, icon: cat(r.categoryId).icon, type: cat(r.categoryId).type, rec: r }));
  const subs = detectSubscriptions().filter((x) => x.active && !x.fixed)
    .map((x) => ({ key: 's:' + x.key, label: x.label, amount: x.monthly, icon: cat(x.categoryId).icon, type: 'expense', sub: x }));
  return [...rec, ...subs];
}
function capCounts(p, key, type = 'expense') { const v = (p.charges || {})[key]; return v === undefined ? type === 'expense' : v; }
function capMonth(p, mk) {
  const cm = curMonth(); const charges = capCharges();
  const subKeys = new Set(detectSubscriptions().filter((x) => !x.fixed).map((x) => x.key));
  const fixed = new Map(); const seen = new Set(); let spent = 0;
  for (const t of txOfMonth(mk)) {
    const type = txType(t); if (type === 'income') continue;
    const sk = subKey(t.label) || t.categoryId;
    const key = t.recurringId ? 'r:' + t.recurringId : type === 'expense' && subKeys.has(sk) ? 's:' + sk : null;
    if (key) seen.add(key);
    // Une dépense d'avant le départ rattachée à la main (billet d'avion…) n'entame pas le budget du mois
    if (!inPeriod(t, p) || t.date < p.start) continue;
    if (key) {
      if (!capCounts(p, key, type)) continue;
      const f = fixed.get(key) || { key, label: t.label, icon: cat(t.categoryId).icon, amount: 0, paid: true };
      f.amount = round2(f.amount + t.amount); fixed.set(key, f);
    } else if (type === 'expense') {
      if ((t.tripId || t.categoryId === 'voyages') && !capCounts(p, TRIPS_KEY)) continue;
      spent += t.amount;
    }
  }
  // Charges du mois en cours pas encore passées : déjà retirées du reste
  if (mk === cm) for (const c of charges) {
    if (seen.has(c.key) || !capCounts(p, c.key, c.type)) continue;
    if (c.rec && ((c.rec.lastApplied || '') >= mk || (c.rec.startMonth || mk) > mk)) continue;
    const day = c.rec ? c.rec.day || 1 : +c.sub.lastDate.slice(8);
    const date = mk + '-' + pad(Math.min(day, daysInMonth(mk)));
    if (date < p.start || (p.end && date > p.end)) continue;
    fixed.set(c.key, { key: c.key, label: c.label, icon: c.icon, amount: c.amount, paid: false });
  }
  const list = [...fixed.values()].sort((a, b) => b.amount - a.amount);
  const fix = round2(sum(list, (f) => f.amount)); spent = round2(spent);
  return { budget: p.budget, list, fix, spent, left: round2(p.budget - fix - spent) };
}
/* Avant le départ : ce qu'il restera un mois normal */
function capPreview(p) {
  const list = capCharges().filter((c) => capCounts(p, c.key, c.type)).map((c) => ({ ...c, paid: null })).sort((a, b) => b.amount - a.amount);
  const fix = round2(sum(list, (c) => c.amount));
  return { budget: p.budget, list, fix, spent: 0, left: round2(p.budget - fix), preview: true };
}
function capHTML(c) {
  const over = c.left < 0; const w = (v) => Math.min(100, (v / Math.max(c.budget, c.fix + c.spent)) * 100);
  return `<div class="muted small">${over ? 'Dépassé de' : c.preview ? 'Il te restera chaque mois' : 'Il te reste'}</div>
    <div class="hero ${over ? 'neg' : ''}">${eur(Math.abs(c.left))}<span class="muted small" style="font-weight:500;letter-spacing:0"> sur ${c.budget % 1 ? eur(c.budget) : eur0(c.budget)}</span></div>
    <div class="cap-bar"><span class="fix" style="width:${w(c.fix)}%"></span><span class="${over ? 'over' : ''}" style="width:${w(c.spent)}%"></span></div>
    <div class="legend" style="margin:8px 0 0"><span><i style="background:var(--series-4)"></i>Charges fixes <b class="num">${eur(c.fix)}</b></span>${c.preview ? '' : `<span><i style="background:${over ? 'var(--bad)' : 'var(--accent)'}"></i>Dépensé en plus <b class="num">${eur(c.spent)}</b></span>`}</div>`;
}
function capAlertAfterAdd(t) {
  const p = activePeriod(); if (!p || !p.budget || txType(t) !== 'expense' || monthOf(t.date) !== curMonth() || !inPeriod(t, p)) return '';
  const c = capMonth(p, curMonth());
  return c.left < 0 ? ` · ⚠️ ${p.name} : dépassé de ${eur(-c.left)}` : ` · ${p.name} : reste ${eur(c.left)} ce mois-ci`;
}
function capSheet(p) {
  const charges = capCharges(); const choice = { ...(p.charges || {}) }; const tmp = { ...p, charges: choice };
  const row = (key, icon, t1, t2, amt, on) => `<li><label class="row wrap cap-row"><input type="checkbox" data-cap="${esc(key)}" ${on ? 'checked' : ''}><span class="emoji">${icon}</span><span class="main"><div class="t1">${esc(t1)}</div><div class="t2">${t2}</div></span>${amt != null ? `<span class="amt">${eur(amt)}</span>` : ''}</label></li>`;
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>Ce qui compte</h3><button data-a="ok">OK</button></div>
    <p class="small muted">Coche ce qui doit être retiré de ton budget du mois. Ce que tu décoches n'est plus compté du tout dans le compteur, mais reste dans tes opérations.</p>
    <div class="kv"><span>Charges fixes cochées</span><b class="num" id="capFix"></b></div>
    <div class="kv"><span>Reste pour le mois</span><b class="num" id="capLeft"></b></div>
    <ul class="list" style="margin-top:8px">${charges.map((c) => row(c.key, c.icon, c.label, c.rec ? `Récurrente, le ${c.rec.day} du mois${c.type === 'transfer' ? ' · épargne' : ''}` : `Abonnement repéré · dernier le ${shortDate(c.sub.lastDate)}`, c.amount, capCounts(p, c.key, c.type))).join('')}
      ${row(TRIPS_KEY, '✈️', 'Dépenses de voyages', 'Catégorie Voyages ou rattachées à un voyage', null, capCounts(p, TRIPS_KEY))}</ul>
    <p class="small muted">Une charge manque ou son montant a changé ? <a href="#/recurring">Opérations récurrentes ›</a></p>
    <button class="btn primary block" data-a="ok">Enregistrer</button>`, (sh) => {
    const upd = () => { const c = capPreview(tmp); $('#capFix', sh).textContent = eur(c.fix); $('#capLeft', sh).textContent = signed(c.left).replace('+', ''); $('#capLeft', sh).className = 'num ' + (c.left < 0 ? 'neg' : ''); };
    upd();
    $$('[data-cap]', sh).forEach((el) => (el.onchange = () => { choice[el.dataset.cap] = el.checked; upd(); }));
    $('[data-a=x]', sh).onclick = closeSheet;
    $$('[data-a=ok]', sh).forEach((b) => (b.onclick = async () => { p.charges = choice; await save(); closeSheet(); render(); toast('Enregistré ✓'); }));
  });
}
function capCard(p) {
  if (!p.start) return '';
  if (!p.budget) return p.end && p.end < todayISO() ? '' : `<div class="card"><h2><span>🎯 Budget du mois</span></h2><p class="small muted" style="margin:0">Fixe une somme par mois, charges fixes comprises, pour voir ce qu'il te reste.</p><button class="btn small primary" id="capSet" style="margin-top:10px">Fixer mon budget</button></div>`;
  const cm = curMonth(); const first = p.start.slice(0, 7); const last = p.end && p.end.slice(0, 7) < cm ? p.end.slice(0, 7) : cm;
  const started = p.start <= todayISO();
  const mk = UI.capMonth && UI.capMonth >= first && UI.capMonth <= last ? UI.capMonth : last;
  const c = started ? capMonth(p, mk) : capPreview(p);
  const nav = (d, on, lab) => `<button data-capnav="${d}" data-m="${mk}" aria-label="${lab}" ${on ? '' : 'disabled style="opacity:.3"'}>${d < 0 ? '‹' : '›'}</button>`;
  return `<div class="card"><h2><span>🎯 Budget du mois</span><a href="#" id="capEdit">Ce qui compte ›</a></h2>
    ${started ? `<div class="month-nav">${nav(-1, mk > first, 'Mois précédent')}<span class="m">${monthLabel(mk)}</span>${nav(1, mk < last, 'Mois suivant')}</div>` : ''}
    ${capHTML(c)}
    ${c.list.length ? `<details style="margin-top:10px"><summary class="small muted">Détail des charges fixes (${c.list.length})</summary>${c.list.map((f) => `<div class="kv"><span>${f.icon} ${esc(f.label)}${f.paid === false ? ' <span class="muted small">à venir</span>' : ''}</span><b class="num">${eur(f.amount)}</b></div>`).join('')}</details>` : ''}
  </div>`;
}
function bindCapCard(p) {
  const e = $('#capEdit'); if (e) e.onclick = (ev) => { ev.preventDefault(); capSheet(p); };
  const s = $('#capSet'); if (s) s.onclick = () => { periodSheet(p); $('#pBudget').focus(); };
  $$('[data-capnav]').forEach((b) => (b.onclick = () => { UI.capMonth = addMonths(b.dataset.m, +b.dataset.capnav); render(); }));
}
ROUTES.periods = () => {
  setTitle('Séjours', '#/more');
  $('#topRight').innerHTML = '<button class="btn small primary" id="newPeriod">+ Séjour</button>';
  $('#newPeriod').onclick = () => periodSheet();
  const ps = [...S.periods].sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  view().innerHTML = ps.length ? ps.map((p) => `<a class="card" href="#/period/${p.id}" style="display:block;color:inherit"><h2><span style="color:var(--text);font-size:17px">${esc(p.icon || '🌎')} ${esc(p.name)}</span><span class="chev">›</span></h2>
      <div class="muted small">${periodDates(p)} · <b>${periodPhase(p)}</b></div>${periodStatsHTML(totals(periodTx(p)))}</a>`).join('')
    : `<div class="empty"><div class="big">🌎</div><p>Crée un séjour (ex. 6 mois en Argentine) pour voir à part ce que tu gagnes, dépenses et mets de côté pendant cette période.</p><button class="btn primary" id="newPeriod2">Créer un séjour</button></div>`;
  const n2 = $('#newPeriod2'); if (n2) n2.onclick = () => periodSheet();
};
function periodSheet(p) {
  const ed = !!p;
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${ed ? 'Modifier le séjour' : 'Nouveau séjour'}</h3><span style="width:50px"></span></div>
    <div class="inline-fields"><label class="field" style="flex:0 0 72px"><span>Icône</span><input class="input" id="pIcon" value="${esc(p ? p.icon || '🌎' : '🇦🇷')}" style="text-align:center;font-size:22px"></label>
    <label class="field"><span>Nom</span><input class="input" id="pName" value="${esc(p ? p.name : '')}" placeholder="Ex. Argentine"></label></div>
    <div class="inline-fields"><label class="field"><span>Début</span><input class="input" type="date" id="pStart" value="${p ? p.start || '' : ''}"></label>
    <label class="field"><span>Fin</span><input class="input" type="date" id="pEnd" value="${p ? p.end || '' : ''}"></label></div>
    <label class="field"><span>Budget par mois, charges fixes comprises (€, facultatif)</span><input class="input" id="pBudget" inputmode="decimal" value="${p && p.budget ? String(p.budget).replace('.', ',') : ''}" placeholder="Aucun"></label>
    <p class="small muted">Toutes les opérations datées entre le début et la fin seront comptées dans ce séjour, automatiquement.</p>
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Créer'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer le séjour</button>' : ''}`, (sh) => {
    const st = $('#pStart', sh); const en = $('#pEnd', sh);
    st.addEventListener('change', () => { if (st.value && !en.value) { const d = new Date(st.value + 'T12:00:00'); d.setMonth(d.getMonth() + 6); d.setDate(d.getDate() - 1); en.value = toISO(d); } });
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const name = $('#pName', sh).value.trim(); const start = st.value; const end = en.value || null;
      if (!name) return toast('Donne un nom'); if (!start) return toast('Indique la date de début');
      if (end && end < start) return toast('La fin est avant le début');
      const data = { name, icon: $('#pIcon', sh).value.trim() || '🌎', start, end, budget: round2(parseAmount($('#pBudget', sh).value) || 0) };
      if (ed) Object.assign(p, data); else { p = { id: uid(), ...data }; S.periods.push(p); }
      await save(); closeSheet(); if (location.hash === '#/period/' + p.id) render(); else location.hash = '#/period/' + p.id;
    };
    if (ed) $('[data-a=del]', sh).onclick = () => confirmSheet('Supprimer le séjour ?', 'Le séjour est supprimé, tes opérations restent dans ton budget.', 'Supprimer', async () => { S.periods = S.periods.filter((x) => x !== p); S.transactions.forEach((t) => { if (t.periodId === p.id) delete t.periodId; }); await save(); location.hash = '#/periods'; });
  });
}
ROUTES.period = (id) => {
  const p = S.periods.find((x) => x.id === id);
  if (!p) { location.hash = '#/periods'; return; }
  setTitle((p.icon || '🌎') + ' ' + p.name, '#/periods');
  $('#topRight').innerHTML = '<button class="btn small" id="editPeriod">Modifier</button>';
  $('#editPeriod').onclick = () => periodSheet(p);
  const today = todayISO();
  const txs = periodTx(p).sort((a, b) => b.date.localeCompare(a.date));
  const t = totals(txs);
  const started = !!p.start && p.start <= today;
  const ongoing = started && (!p.end || today <= p.end);
  const lastDay = p.end && p.end < today ? p.end : today;
  const firstDay = txs.length && txs[txs.length - 1].date < p.start ? txs[txs.length - 1].date : p.start;
  const months = started ? monthsBetween(firstDay.slice(0, 7), lastDay.slice(0, 7)) : [];
  const dayMs = 86400000; const monthDays = 30.44;
  const elapsedMonths = started ? Math.max(1, (new Date(lastDay + 'T12:00:00') - new Date(p.start + 'T12:00:00') + dayMs) / (monthDays * dayMs)) : 1;
  const totalMonths = p.start && p.end ? Math.max(1, (new Date(p.end + 'T12:00:00') - new Date(p.start + 'T12:00:00') + dayMs) / (monthDays * dayMs)) : null;
  const avgExp = t.exp / elapsedMonths; const avgInc = t.inc / elapsedMonths;
  // Comparaison avec les 6 mois avant le départ, hors voyages des deux côtés
  const noTrip = (x) => x.categoryId !== 'voyages';
  const before = p.start ? prevMonths(p.start.slice(0, 7), 6) : [];
  const beforeExp = before.length ? sum(before, (m) => totals(txOfMonth(m).filter(noTrip)).exp) / before.length : 0;
  const avgExpNoTrip = totals(txs.filter(noTrip)).exp / elapsedMonths;
  const exp = byCategory(txs, 'expense'); const inc = byCategory(txs, 'income');
  const maxE = exp.length ? exp[0].v : 1; const maxI = inc.length ? inc[0].v : 1;
  const bar = (c, max, total) => `<div class="cbar" data-pcat="${c.id}"><div class="top"><span class="name">${cat(c.id).icon} ${esc(cat(c.id).name)}</span><span class="num"><b>${eur(c.v)}</b></span></div><div class="bar"><span style="width:${(c.v / max) * 100}%"></span></div><div class="sub"><span>${Math.round((c.v / (total || 1)) * 100)} %</span><span>${eur0(c.v / elapsedMonths)}/mois</span></div></div>`;
  const filt = UI.periodCat && txs.some((x) => x.categoryId === UI.periodCat) ? UI.periodCat : '';
  const shown = filt ? txs.filter((x) => x.categoryId === filt) : txs;
  view().innerHTML = `
    <div class="card"><div class="muted small">${periodDates(p)} · <b>${periodPhase(p)}</b></div>
      ${periodStatsHTML(t)}
      <div class="btn-row"><button class="btn small" id="pAddInc">+ Revenu</button><button class="btn small primary" id="pAddExp">+ Dépense</button></div></div>
    ${capCard(p)}
    ${started && txs.length ? `<div class="card"><h2><span>Par mois en moyenne</span></h2>
      <div class="kv"><span>Revenus</span><b class="num">${eur0(avgInc)}</b></div>
      <div class="kv"><span>Dépenses</span><b class="num">${eur0(avgExp)}</b></div>
      <div class="kv"><span>Mis de côté</span><b class="num ${avgInc - avgExp >= 0 ? 'pos' : 'neg'}">${signed(avgInc - avgExp, true)}</b></div>
      ${beforeExp > 0 && avgExpNoTrip > 0 ? `<p class="small" style="margin:10px 0 0">${avgExpNoTrip <= beforeExp ? '📉' : '📈'} Hors voyages, tu dépenses <b>${eur0(avgExpNoTrip)}/mois</b>, soit <b>${Math.abs(Math.round((avgExpNoTrip / beforeExp - 1) * 100))} % ${avgExpNoTrip <= beforeExp ? 'de moins' : 'de plus'}</b> qu'avant ton départ (${eur0(beforeExp)}/mois).</p>` : ''}
      ${ongoing && totalMonths ? `<p class="small muted" style="margin:6px 0 0">À ce rythme, sur tout le séjour : environ <b>${eur0(avgInc * totalMonths)}</b> gagnés, <b>${eur0(avgExp * totalMonths)}</b> dépensés, soit <b class="${avgInc >= avgExp ? 'pos' : 'neg'}">${signed((avgInc - avgExp) * totalMonths, true)}</b>.</p>` : ''}
    </div>` : ''}
    ${exp.length ? `<div class="section-title">Dépenses par catégorie</div><div class="card">${exp.map((c) => bar(c, maxE, t.exp)).join('')}</div>` : ''}
    ${inc.length ? `<div class="section-title">Revenus par source</div><div class="card">${inc.map((c) => bar(c, maxI, t.inc)).join('')}</div>` : ''}
    ${months.length > 1 ? `<div class="section-title">Mois par mois</div><div class="card"><div class="table-wrap"><table class="grid-table"><thead><tr><th>Mois</th><th>Revenus</th><th>Dépenses</th><th>Solde</th></tr></thead><tbody>
      ${months.map((m) => { const x = totals(txs.filter((y) => monthOf(y.date) === m)); return `<tr><td>${monthLabel(m)}</td><td>${Math.round(x.inc)}</td><td>${Math.round(x.exp)}</td><td class="${x.net >= 0 ? 'pos' : 'neg'}">${Math.round(x.net)}</td></tr>`; }).join('')}
      </tbody></table></div></div>` : ''}
    <div class="section-title">${filt ? `${cat(filt).icon} ${esc(cat(filt).name)} (${shown.length}) · <a href="#" id="pClear">tout voir</a>` : `Opérations du séjour (${txs.length})`}</div>
    <div class="card" style="padding:4px 16px">${shown.length ? `<ul class="list">${shown.slice(0, UI.periodAll ? 9999 : 20).map(txRow).join('')}</ul>${shown.length > 20 && !UI.periodAll ? '<button class="btn block small" id="pAll" style="margin:8px 0">Tout afficher</button>' : ''}` : `<p class="muted">${started ? 'Aucune opération pour l’instant.' : 'Les opérations datées pendant le séjour apparaîtront ici automatiquement.'}</p>`}</div>
    <p class="muted small">Les opérations datées entre le début et la fin du séjour sont comptées ici, et restent aussi dans ton budget habituel. Pour compter une dépense faite avant le départ (billet d'avion, caution…), ouvre-la et choisis ce séjour dans le champ « Séjour ».</p>`;
  bindTxRows(); bindCapCard(p);
  const preset = { periodId: ongoing ? '' : p.id };
  $('#pAddExp').onclick = () => openTxSheet(null, { type: 'expense', ...preset });
  $('#pAddInc').onclick = () => openTxSheet(null, { type: 'income', ...preset });
  const pa = $('#pAll'); if (pa) pa.onclick = () => { UI.periodAll = true; render(); };
  const pc = $('#pClear'); if (pc) pc.onclick = (e) => { e.preventDefault(); UI.periodCat = ''; render(); };
  $$('[data-pcat]').forEach((el) => (el.onclick = () => { UI.periodCat = UI.periodCat === el.dataset.pcat ? '' : el.dataset.pcat; render(); }));
};

/* ---------- Patrimoine ---------- */
ROUTES.wealth = () => {
  setTitle('Patrimoine', '#/more');
  $('#topRight').innerHTML = '<button class="btn small primary" id="upd">Mettre à jour</button>';
  $('#upd').onclick = () => snapshotSheet();
  const wm = wealthMonths();
  const last = wm[wm.length - 1]; const prev = wm[wm.length - 2];
  const total = last ? wealthAt(last) : 0;
  const pts = wm.map((m) => ({ x: monthShort(m), v: wealthAt(m), tip: monthLabel(m) + '\n' + S.assets.map((a) => a.name + ' : ' + eur0(assetValueAt(a.id, m) || 0)).join('\n') + '\nTotal : ' + eur0(wealthAt(m)) }));
  view().innerHTML = `
    <div class="card"><div class="muted small">Total ${last ? 'à fin ' + monthLabel(last).toLowerCase() : ''}</div><div class="hero">${eur0(total)}</div>
      ${prev ? `<div class="small ${total - wealthAt(prev) >= 0 ? 'pos' : 'neg'}">${signed(total - wealthAt(prev), true)} sur un mois · ${signed(total - wealthAt(wm[0]), true)} depuis ${monthLabel(wm[0]).toLowerCase()}</div>` : ''}
      <div style="margin-top:12px">${lineChart(pts, 'Évolution du patrimoine total')}</div></div>
    <div class="section-title">Par placement</div>
    <div class="card" style="padding:4px 16px"><ul class="list">${S.assets.map((a) => {
      const v = last ? assetValueAt(a.id, last) : null; const pv = prev ? assetValueAt(a.id, prev) : null;
      const first = wm.find((m) => assetValueAt(a.id, m) != null); const fv = first ? assetValueAt(a.id, first) : null;
      return `<li class="row wrap" data-asset="${a.id}"><span class="emoji">${{ livret: '🐷', pea: '📈', cash: '💶', av: '🛡️' }[a.kind] || '💰'}</span><span class="main"><div class="t1">${esc(a.name)}</div><div class="t2">${pv != null && v != null ? signed(v - pv, true) + ' sur un mois' : ''}${fv != null && v != null && first !== last ? ' · ' + signed(v - fv, true) + ' depuis ' + monthShort(first) : ''}</div></span><span class="amt">${v != null ? eur0(v) : '—'}</span></li>`;
    }).join('')}</ul></div>
    ${wm.length ? `<div class="section-title">Historique</div><div class="card"><div class="table-wrap"><table class="grid-table"><thead><tr><th>Placement</th>${wm.map((m) => `<th>${monthShort(m)}</th>`).join('')}</tr></thead><tbody>
      ${S.assets.map((a) => `<tr><td>${esc(a.name)}</td>${wm.map((m) => { const v = assetValueAt(a.id, m); return `<td>${v != null ? Math.round(v).toLocaleString('fr-FR') : '·'}</td>`; }).join('')}</tr>`).join('')}
      </tbody><tfoot><tr><td>Total</td>${wm.map((m) => `<td>${Math.round(wealthAt(m)).toLocaleString('fr-FR')}</td>`).join('')}</tr></tfoot></table></div></div>` : ''}
    <p class="muted small">Les variations incluent tes versements et retraits, pas seulement la performance. Touchez un placement pour le renommer ou le supprimer.</p>
    <button class="btn block" id="addAsset">+ Ajouter un placement</button>`;
  $('#addAsset').onclick = () => assetSheet();
  $$('[data-asset]').forEach((el) => (el.onclick = () => assetSheet(S.assets.find((a) => a.id === el.dataset.asset))));
};
function snapshotSheet() {
  const m0 = addMonths(curMonth(), new Date().getDate() >= 25 ? 0 : -1);
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>Valeurs de fin de mois</h3><span style="width:50px"></span></div>
    <label class="field"><span>Mois</span><input class="input" type="month" id="sMonth" value="${m0}"></label>
    <div id="sFields"></div>
    <button class="btn primary block" data-a="ok">Enregistrer</button>`, (sh) => {
    const fill = () => {
      const m = $('#sMonth', sh).value;
      $('#sFields', sh).innerHTML = S.assets.map((a) => { const cur = assetValueAt(a.id, m); const last = lastAssetValue(a.id); return `<label class="field"><span>${esc(a.name)}${last && cur == null ? ` <span class="muted">(dernier : ${eur(last.value)})</span>` : ''}</span><input class="input" inputmode="decimal" data-av="${a.id}" value="${cur != null ? String(cur).replace('.', ',') : ''}" placeholder="${last ? String(last.value).replace('.', ',') : '0'}"></label>`; }).join('');
    };
    fill(); $('#sMonth', sh).onchange = fill;
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const m = $('#sMonth', sh).value; if (!m) return toast('Choisis un mois');
      for (const el of $$('[data-av]', sh)) {
        const raw = el.value.trim(); const v = raw ? parseAmount(raw) : parseAmount(el.placeholder);
        if (v == null) continue;
        S.snapshots = S.snapshots.filter((s) => !(s.assetId === el.dataset.av && s.month === m));
        S.snapshots.push({ assetId: el.dataset.av, month: m, value: round2(v) });
      }
      await save(); closeSheet(); render(); toast('Valeurs enregistrées');
    };
  });
}
function assetSheet(a) {
  const ed = !!a;
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${ed ? 'Modifier' : 'Nouveau placement'}</h3><span style="width:50px"></span></div>
    <label class="field"><span>Nom</span><input class="input" id="aName" value="${esc(a ? a.name : '')}" placeholder="Ex. Compte-titres, Crypto, LDDS"></label>
    <label class="field"><span>Type</span><select class="input" id="aKind">${[['livret', 'Livret / épargne réglementée'], ['pea', 'Actions / PEA / CTO'], ['av', 'Assurance vie'], ['cash', 'Espèces / liquidités'], ['autre', 'Autre']].map(([k, n]) => `<option value="${k}" ${a && a.kind === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Ajouter'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer ce placement et son historique</button>' : ''}`, (sh) => {
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const name = $('#aName', sh).value.trim(); if (!name) return toast('Donne un nom');
      if (ed) { a.name = name; a.kind = $('#aKind', sh).value; } else S.assets.push({ id: uid(), name, kind: $('#aKind', sh).value });
      await save(); closeSheet(); render();
    };
    if (ed) $('[data-a=del]', sh).onclick = () => confirmSheet('Supprimer ?', `« ${esc(a.name)} » et toutes ses valeurs seront supprimés.`, 'Supprimer', async () => { S.assets = S.assets.filter((x) => x !== a); S.snapshots = S.snapshots.filter((s) => s.assetId !== a.id); await save(); render(); });
  });
}

/* ---------- Paris sportifs ---------- */
ROUTES.bets = () => {
  setTitle('Paris sportifs', '#/more');
  const b = betStats();
  const txs = S.transactions.filter((t) => t.categoryId === 'paris' || t.categoryId === 'gains-paris').sort((a, b) => b.date.localeCompare(a.date));
  const months = [...new Set(txs.map((t) => monthOf(t.date)))].sort().reverse();
  const sites = {};
  for (const t of txs) { const k = merchantKey(t.label).split(' ')[0] || 'Autre'; const s = (sites[k] = sites[k] || { staked: 0, won: 0 }); if (t.categoryId === 'paris') s.staked += t.amount; else s.won += t.amount; }
  view().innerHTML = `
    <div class="card"><div class="muted small">Bilan net depuis le début</div><div class="hero ${b.net >= 0 ? 'pos' : 'neg'}">${signed(b.net)}</div>
      <div class="stats"><div class="stat"><div class="label">Misé / déposé</div><div class="value">${eur0(b.staked)}</div></div><div class="stat"><div class="label">Récupéré</div><div class="value">${eur0(b.won)}</div></div><div class="stat"><div class="label">Retour</div><div class="value">${b.staked ? Math.round((b.won / b.staked) * 100) + ' %' : '—'}</div></div></div>
      <div class="btn-row"><button class="btn small" id="addBet">+ Mise / dépôt</button><button class="btn small primary" id="addWin">+ Gain / retrait</button></div></div>
    ${Object.keys(sites).length ? `<div class="section-title">Par site</div><div class="card">${Object.entries(sites).map(([k, s]) => `<div class="kv"><span>${esc(cap(k.toLowerCase()))}</span><span class="num ${s.won - s.staked >= 0 ? 'pos' : 'neg'}">${signed(round2(s.won - s.staked))}</span></div>`).join('')}</div>` : ''}
    ${months.length ? `<div class="section-title">Par mois</div><div class="card">${months.map((m) => { const x = txs.filter((t) => monthOf(t.date) === m); const n = sum(x.filter((t) => t.categoryId === 'gains-paris'), (t) => t.amount) - sum(x.filter((t) => t.categoryId === 'paris'), (t) => t.amount); return `<div class="kv"><span>${monthLabel(m)}</span><span class="num ${n >= 0 ? 'pos' : 'neg'}">${signed(round2(n))}</span></div>`; }).join('')}</div>` : ''}
    <div class="section-title">Opérations</div>
    <div class="card" style="padding:4px 16px">${txs.length ? `<ul class="list">${txs.map(txRow).join('')}</ul>` : '<p class="muted">Utilise la catégorie « Paris sportifs (mises) » pour tes dépôts et « Gains paris sportifs » pour tes gains.</p>'}</div>`;
  bindTxRows();
  $('#addBet').onclick = () => openTxSheet(null, { type: 'expense', categoryId: 'paris' });
  $('#addWin').onclick = () => openTxSheet(null, { type: 'income', categoryId: 'gains-paris' });
};

/* ---------- Analyses ---------- */
ROUTES.insights = () => {
  setTitle('Analyses & conseils', '#/more');
  const ins = computeInsights();
  view().innerHTML = `
    <div class="card">${ins.length ? ins.map(insightHTML).join('') : '<p class="muted">Ajoute quelques semaines d’opérations pour obtenir des analyses.</p>'}</div>
    <p class="muted small">Ces conseils sont calculés automatiquement à partir de tes données, directement sur ton téléphone. Les montants « jusqu'à » sont des ordres de grandeur, pas des promesses. Ce ne sont pas des conseils en investissement personnalisés.</p>
    <div class="card"><h2><span>🤖 Analyse approfondie avec Claude</span></h2>
      <p class="small" style="margin-top:0">Touche le bouton, puis colle le code dans ton message à Claude, dans ton projet « Banque ».</p>
      <button class="btn primary block" id="expAI">📤 Partager mes données avec Claude</button></div>`;
  $('#expAI').onclick = shareCode;
};

/* ---------- Import CSV ---------- */
let pendingImport = null;
ROUTES.import = () => {
  setTitle('Importer un relevé', '#/more');
  if (pendingImport) return renderImportPreview();
  view().innerHTML = `
    <div class="card"><h2><span>Depuis Société Générale</span></h2>
      <ol class="small" style="padding-left:18px;margin:0">
        <li>Sur le site SG (ordinateur ou navigateur du téléphone) : <b>Mes comptes</b> → ton compte → <b>Télécharger</b> (ou « Exporter »).</li>
        <li>Choisis la période et le format <b>CSV</b> (ou « Excel / tableur »), puis télécharge.</li>
        <li>Sélectionne le fichier ci-dessous.</li>
      </ol>
      <label class="btn primary block" style="margin-top:14px">📄 Choisir le fichier CSV<input type="file" id="csvFile" accept=".csv,text/csv,.txt" hidden></label>
      <p class="muted small" style="margin-bottom:0">Les doublons (opérations déjà importées ou déjà saisies à la main) sont détectés et décochés automatiquement. Le fichier est lu uniquement sur ton téléphone.</p>
    </div>`;
  $('#csvFile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const rows = parseCSV(decodeFile(await f.arrayBuffer()));
      const items = analyzeBankCSV(rows);
      if (!items.length) throw new Error('Aucune opération trouvée dans ce fichier.');
      pendingImport = prepareImport(items);
      render();
    } catch (err) { toast(err.message || 'Fichier illisible'); }
  };
};
function renderImportPreview() {
  const items = pendingImport;
  const n = items.filter((i) => i.include).length;
  const optList = (it) => ['expense', 'income', 'transfer'].map((ty) => `<optgroup label="${ty === 'expense' ? 'Dépenses' : ty === 'income' ? 'Revenus' : 'Interne'}">${catsOf(ty).map((c) => `<option value="${c.id}" ${c.id === it.categoryId ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
  const range = items.length ? shortDate(items[items.length - 1].date) + ' → ' + shortDate(items[0].date) : '';
  view().innerHTML = `
    <div class="card"><div><b>${items.length}</b> opérations trouvées <span class="muted small">(${range})</span></div>
      <div class="muted small">${items.filter((i) => i.dup).length} doublon(s) probable(s) décoché(s). Vérifie les catégories : quand tu en changes une, l'appli s'en souvient pour les prochains imports.</div>
      <div class="btn-row"><button class="btn" id="impCancel">Annuler</button><button class="btn primary" id="impGo">Importer ${n}</button></div></div>
    <div class="card" style="padding:4px 16px">${items.map((it, i) => `<div class="import-row ${it.dup ? 'dup' : ''}">
      <input type="checkbox" data-inc="${i}" ${it.include ? 'checked' : ''} aria-label="Importer">
      <div style="min-width:0"><div class="t1" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:550">${esc(it.label)}</div><div class="small muted">${shortDate(it.date)}${it.dup ? `<span class="badge">${it.dup}</span>` : ''}</div></div>
      <div class="num ${it.isIncome ? 'pos' : ''}" style="font-weight:600">${it.isIncome ? '+' : '−'}${eur(it.amount)}</div>
      <select class="input" data-ic="${i}">${optList(it)}</select></div>`).join('')}</div>`;
  $('#impCancel').onclick = () => { pendingImport = null; render(); };
  $$('[data-inc]').forEach((el) => (el.onchange = () => { items[+el.dataset.inc].include = el.checked; $('#impGo').textContent = 'Importer ' + items.filter((i) => i.include).length; }));
  $$('[data-ic]').forEach((el) => (el.onchange = () => {
    const it = items[+el.dataset.ic]; it.categoryId = el.value;
    if (learnRule(it.raw, el.value)) {
      // applique la règle aux autres lignes du même marchand
      const key = merchantKey(it.raw); let k = 0;
      items.forEach((o, j) => { if (o !== it && merchantKey(o.raw) === key && o.isIncome === it.isIncome) { o.categoryId = el.value; const s = $(`[data-ic="${j}"]`); if (s) s.value = el.value; k++; } });
      toast(k ? `Mémorisé, ${k} autre(s) ligne(s) mise(s) à jour` : 'Catégorie mémorisée');
    }
  }));
  $('#impGo').onclick = async () => {
    const sel = items.filter((i) => i.include);
    for (const it of sel) S.transactions.push({ id: uid(), date: it.date, amount: it.amount, categoryId: it.categoryId, label: it.label, note: '', source: 'csv', importKey: it.importKey, raw: it.raw });
    pendingImport = null; await save(); toast(sel.length + ' opérations importées ✓'); location.hash = '#/ops'; UI.month = sel.length ? monthOf(sel[0].date) : UI.month; render();
  };
}

/* ---------- Récurrences ---------- */
ROUTES.recurring = () => {
  setTitle('Opérations récurrentes', '#/more');
  $('#topRight').innerHTML = '<button class="btn small primary" id="addRec">+ Ajouter</button>';
  $('#addRec').onclick = () => recSheet();
  const list = S.recurring;
  const tExp = sum(list.filter((r) => r.active && cat(r.categoryId).type === 'expense'), (r) => r.amount);
  const tInc = sum(list.filter((r) => r.active && cat(r.categoryId).type === 'income'), (r) => r.amount);
  view().innerHTML = `
    <p class="muted small">Ces opérations sont ajoutées automatiquement chaque mois, le jour indiqué. Plus besoin de les saisir.</p>
    <div class="card"><div class="kv"><span>Revenus fixes / mois</span><b class="num pos">+${eur(tInc)}</b></div><div class="kv"><span>Charges fixes / mois</span><b class="num">−${eur(tExp)}</b></div><div class="kv"><span>Reste pour vivre</span><b class="num">${signed(round2(tInc - tExp))}</b></div></div>
    <div class="card" style="padding:4px 16px">${list.length ? `<ul class="list">${list.map((r) => `<li class="row" data-rec="${r.id}" style="${r.active ? '' : 'opacity:.5'}"><span class="emoji">${cat(r.categoryId).icon}</span><span class="main"><div class="t1">${esc(r.label)}</div><div class="t2">Le ${r.day} du mois · ${esc(cat(r.categoryId).name)}${r.active ? '' : ' · en pause'}</div></span><span class="amt ${cat(r.categoryId).type === 'income' ? 'pos' : ''}">${cat(r.categoryId).type === 'income' ? '+' : '−'}${eur(r.amount)}</span></li>`).join('')}</ul>` : '<p class="muted">Aucune opération récurrente.</p>'}</div>`;
  $$('[data-rec]').forEach((el) => (el.onclick = () => recSheet(S.recurring.find((r) => r.id === el.dataset.rec))));
};
function recSheet(r) {
  const ed = !!r;
  const opts = ['expense', 'income', 'transfer'].map((ty) => `<optgroup label="${ty === 'expense' ? 'Dépenses' : ty === 'income' ? 'Revenus' : 'Interne'}">${catsOf(ty).map((c) => `<option value="${c.id}" ${r && r.categoryId === c.id ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${ed ? 'Modifier' : 'Nouvelle récurrence'}</h3><span style="width:50px"></span></div>
    <label class="field"><span>Libellé</span><input class="input" id="rLabel" value="${esc(r ? r.label : '')}" placeholder="Ex. Forfait mobile"></label>
    <div class="inline-fields"><label class="field"><span>Montant (€)</span><input class="input" id="rAmt" inputmode="decimal" value="${r ? String(r.amount).replace('.', ',') : ''}"></label>
    <label class="field"><span>Jour du mois</span><input class="input" id="rDay" type="number" min="1" max="31" value="${r ? r.day : 1}"></label></div>
    <label class="field"><span>Catégorie</span><select class="input" id="rCat">${opts}</select></label>
    ${ed ? `<label class="field" style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="rActive" ${r.active ? 'checked' : ''}> <span style="margin:0">Active</span></label>` : `<label class="field"><span>À partir de</span><input class="input" type="month" id="rStart" value="${curMonth()}"></label>`}
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Ajouter'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer</button>' : ''}`, (sh) => {
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const label = $('#rLabel', sh).value.trim(); const amount = parseAmount($('#rAmt', sh).value); const day = Math.max(1, Math.min(31, +$('#rDay', sh).value || 1));
      if (!label || !amount) return toast('Libellé et montant requis');
      const data = { label, amount: round2(amount), day, categoryId: $('#rCat', sh).value };
      if (ed) { Object.assign(r, data); r.active = $('#rActive', sh).checked; }
      else S.recurring.push({ id: uid(), active: true, startMonth: $('#rStart', sh).value || curMonth(), lastApplied: null, ...data });
      const n = applyRecurring(); await save(); closeSheet(); render(); if (n) toast(n + ' opération(s) ajoutée(s)');
    };
    if (ed) $('[data-a=del]', sh).onclick = () => confirmSheet('Supprimer ?', 'Les opérations déjà créées restent dans ton historique.', 'Supprimer', async () => { S.recurring = S.recurring.filter((x) => x !== r); if (!S.recurring.some((x) => subKey(x.label) === subKey(r.label))) stopCharge(subKey(r.label)); await save(); render(); });
  });
}

/* ---------- Catégories ---------- */
ROUTES.categories = () => {
  setTitle('Catégories & budgets', '#/more');
  $('#topRight').innerHTML = '<button class="btn small primary" id="addCat">+ Ajouter</button>';
  $('#addCat').onclick = () => catSheet();
  const sec = (ty, title) => `<div class="section-title">${title}</div><div class="card" style="padding:4px 16px"><ul class="list">${catsOf(ty).map((c) => `<li class="row" data-c="${c.id}"><span class="emoji">${c.icon}</span><span class="main"><div class="t1">${esc(c.name)}</div>${c.budget ? `<div class="t2">Budget : ${eur0(c.budget)}/mois</div>` : ''}</span><span class="chev">›</span></li>`).join('')}</ul></div>`;
  view().innerHTML = `<p class="muted small">Fixe un budget mensuel sur une catégorie pour voir une barre de progression dans le récap et être alerté en cas de dépassement.</p>` + sec('expense', 'Dépenses') + sec('income', 'Revenus') + sec('transfer', 'Mouvements internes (ni revenu ni dépense)') +
    (S.rules.length ? `<div class="section-title">Règles d'import mémorisées</div><div class="card" style="padding:4px 16px"><ul class="list">${S.rules.map((r, i) => `<li class="row"><span class="main"><div class="t1">« ${esc(r.pattern)} »</div><div class="t2">→ ${cat(r.categoryId).icon} ${esc(cat(r.categoryId).name)}</div></span><button class="btn small danger" data-rule="${i}">Oublier</button></li>`).join('')}</ul></div>` : '');
  $$('[data-c]').forEach((el) => (el.onclick = () => catSheet(cat(el.dataset.c))));
  $$('[data-rule]').forEach((el) => (el.onclick = async (e) => { e.stopPropagation(); S.rules.splice(+el.dataset.rule, 1); await save(); render(); }));
};
function catSheet(c) {
  const ed = !!c;
  openSheet(`<div class="sheet-head"><button data-a="x">Annuler</button><h3>${ed ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</h3><span style="width:50px"></span></div>
    <div class="inline-fields"><label class="field" style="flex:0 0 80px"><span>Icône</span><input class="input" id="cIcon" value="${esc(c ? c.icon : '🏷️')}" style="text-align:center;font-size:22px"></label>
    <label class="field"><span>Nom</span><input class="input" id="cName" value="${esc(c ? c.name : '')}"></label></div>
    ${ed ? '' : `<label class="field"><span>Type</span><select class="input" id="cType"><option value="expense">Dépense</option><option value="income">Revenu</option><option value="transfer">Mouvement interne</option></select></label>`}
    ${!ed || c.type === 'expense' ? `<label class="field"><span>Budget mensuel (€, facultatif)</span><input class="input" id="cBudget" inputmode="decimal" value="${c && c.budget ? String(c.budget).replace('.', ',') : ''}" placeholder="Aucun"></label>` : ''}
    <button class="btn primary block" data-a="ok">${ed ? 'Enregistrer' : 'Ajouter'}</button>
    ${ed ? '<button class="btn danger block" data-a="del" style="margin-top:8px">Supprimer</button>' : ''}`, (sh) => {
    $('[data-a=x]', sh).onclick = closeSheet;
    $('[data-a=ok]', sh).onclick = async () => {
      const name = $('#cName', sh).value.trim(); if (!name) return toast('Donne un nom');
      const b = $('#cBudget', sh); const budget = b && b.value.trim() ? parseAmount(b.value) || 0 : 0;
      if (ed) Object.assign(c, { name, icon: $('#cIcon', sh).value.trim() || '🏷️', budget });
      else S.categories.push({ id: uid(), name, icon: $('#cIcon', sh).value.trim() || '🏷️', type: $('#cType', sh).value, budget });
      await save(); closeSheet(); render();
    };
    if (ed) $('[data-a=del]', sh).onclick = () => {
      const used = S.transactions.filter((t) => t.categoryId === c.id).length;
      const fallback = c.type === 'income' ? 'autres-revenus' : c.type === 'transfer' ? 'epargne' : 'divers';
      if (c.id === fallback) return toast('Cette catégorie ne peut pas être supprimée');
      confirmSheet('Supprimer la catégorie ?', used ? `${used} opération(s) seront déplacées dans « ${esc(cat(fallback).name)} ».` : 'Aucune opération ne l’utilise.', 'Supprimer', async () => {
        S.transactions.forEach((t) => { if (t.categoryId === c.id) t.categoryId = fallback; });
        S.recurring.forEach((r) => { if (r.categoryId === c.id) r.categoryId = fallback; });
        S.rules = S.rules.filter((r) => r.categoryId !== c.id);
        S.categories = S.categories.filter((x) => x !== c); await save(); render();
      });
    };
  });
}

/* ---------- Réglages ---------- */
ROUTES.settings = () => {
  setTitle('Sauvegarde & réglages', '#/more');
  view().innerHTML = `
    <div class="card"><h2><span>💾 Sauvegarde</span></h2>
      <p class="small" style="margin-top:0">Tes données sont stockées uniquement sur ce téléphone. Si tu supprimes l'appli ou changes de téléphone, elles sont perdues sans sauvegarde.${S.settings.lastBackup ? ' Dernière sauvegarde : <b>' + shortDate(S.settings.lastBackup) + '</b>.' : ''}</p>
      <button class="btn primary block" id="bShare">📤 Partager mes données (code)</button>
      <p class="muted small">Crée un code à envoyer à Claude pour une analyse, ou à coller dans l'appli sur un autre appareil.</p>
      <button class="btn block" id="bJson">Exporter une sauvegarde (.json)</button>
      <label class="btn block" style="margin-top:8px">Restaurer une sauvegarde<input type="file" id="restore" accept=".json,application/json" hidden></label>
      <button class="btn block" id="pasteCode2" style="margin-top:8px">📋 Coller un code de données</button>
    </div>
    <div class="card"><h2><span>📤 Export tableur</span></h2>
      <button class="btn block" id="bCsv">Exporter les opérations (.csv pour Excel)</button></div>
    <div class="card"><h2><span>ℹ️ Infos</span></h2>
      <div class="kv"><span>Opérations</span><b>${S.transactions.length}</b></div>
      <div class="kv"><span>Voyages</span><b>${S.trips.length}</b></div>
      <div class="kv"><span>Groupes de partage</span><b>${S.splits.length}</b></div>
      <div class="kv"><span>Version</span><b>${APP_VERSION}</b></div>
      <button class="btn block" id="persist" style="margin-top:8px">Protéger le stockage</button>
      <button class="btn danger block" id="wipe" style="margin-top:8px">Effacer toutes les données</button></div>`;
  $('#bJson').onclick = exportJSON;
  $('#bShare').onclick = shareCode;
  $('#bCsv').onclick = exportCSV;
  $('#pasteCode2').onclick = pasteImport;
  $('#persist').onclick = async () => { if (navigator.storage && navigator.storage.persist) { const ok = await navigator.storage.persist(); toast(ok ? 'Stockage protégé ✓' : 'Ajoute l’appli à l’écran d’accueil pour protéger le stockage'); } else toast('Non disponible sur ce navigateur'); };
  $('#restore').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || !Array.isArray(data.transactions)) throw new Error();
      restoreData(data);
    } catch { toast('Ce fichier n’est pas une sauvegarde valide'); }
    e.target.value = '';
  };
  $('#wipe').onclick = () => confirmSheet('Tout effacer ?', 'Toutes tes opérations, voyages et placements seront supprimés de ce téléphone. Fais une sauvegarde avant.', 'Tout effacer', async () => { S = defaultState(); await save(); location.hash = '#/home'; render(); });
};

/* ============================== Routeur ============================== */
function render() {
  const h = location.hash.replace(/^#\/?/, '') || 'home';
  const [name, arg] = h.split('/');
  const fn = ROUTES[name] || ROUTES.home;
  const tab = ['home', 'ops', 'recap'].includes(name) ? name : 'more';
  $$('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  fn(arg);
}
let lastRoute = '';
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#import=')) { decodeImportCode('MB1:' + location.hash.slice(8)).then((d) => restoreData(d)).catch((e) => toast(e.message)); return; }
  const r = location.hash.split('/')[1] || 'home';
  if (r !== 'ops' && lastRoute === 'ops') { UI.catFilter = ''; UI.search = ''; }
  if (r !== 'period') { UI.periodCat = ''; UI.periodAll = false; UI.capMonth = ''; }
  lastRoute = r; closeSheet(); render(); window.scrollTo(0, 0);
});

/* Infobulles des graphiques (toucher ou survol) */
function showTip(el, x, y) {
  const tip = $('#tooltip'); tip.textContent = el.getAttribute('data-tip'); tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x - r.width / 2)) + 'px';
  tip.style.top = Math.max(8, y - r.height - 14) + 'px';
}
document.addEventListener('pointermove', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el && e.pointerType === 'mouse') showTip(el, e.clientX, e.clientY); else if (e.pointerType === 'mouse') $('#tooltip').hidden = true; });
document.addEventListener('click', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el) showTip(el, e.clientX, e.clientY); else $('#tooltip').hidden = true; });
window.addEventListener('scroll', () => ($('#tooltip').hidden = true), { passive: true });

/* ============================== Démarrage ============================== */
async function init() {
  const stored = await Store.get('state');
  S = stored ? migrate(stored) : defaultState();
  const n = applyRecurring();
  await save();
  $('#fab').onclick = () => openTxSheet(null);
  $('#sheetBackdrop').onclick = closeSheet;
  lastRoute = location.hash.split('/')[1] || 'home';
  if (location.hash.startsWith('#import=')) {
    const code = 'MB1:' + location.hash.slice(8).replace(/^MB1:/, '');
    history.replaceState(null, '', location.pathname + '#/home');
    render();
    try { restoreData(await decodeImportCode(code)); } catch (err) { toast(err.message); }
  } else render();
  if (n) toast(n + ' opération(s) récurrente(s) ajoutée(s)');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.addEventListener('updatefound', () => {
        const w = reg.installing; if (!w) return;
        w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Nouvelle version disponible : ferme et rouvre l’appli'); });
      });
    }).catch(() => {});
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
init();
