/* StayRadar — state, persistence and filtering */
(function () {
  const PGF = (window.PGF = window.PGF || {});
  const { storage, debounce } = PGF.util;

  const DEFAULT_PARK = {
    name: 'RMZ NXT, Campus 1A (3rd Floor), Whitefield',
    company: 'Caterpillar',
    address: '3rd Floor, Campus 1A, RMZ NXT, Whitefield Road, Bangalore',
    // Approximate (EPIP Zone, Whitefield) — the app refines this from Google on first run, and you can drag everything to exact spots.
    center: { lat: 12.9805, lng: 77.7255 },
    entrance: { lat: 12.9795, lng: 77.7255 },
    polygon: [
      { lat: 12.9815, lng: 77.7245 }, { lat: 12.9815, lng: 77.7265 },
      { lat: 12.9795, lng: 77.7265 }, { lat: 12.9795, lng: 77.7245 },
    ],
    calibrated: false,
  };

  const DEFAULT_SETTINGS = {
    apiKey: '',
    mapId: 'DEMO_MAP_ID',
    radiusKm: 2.5,
    depth: 'standard',
    maxCalls: 3000,
    autoEnrich: true,
    autoRoutes: true,
    driveTraffic: false, // false = typical (no live traffic); true = weekday 9:30 AM forecast
  };

  const DEFAULT_FILTERS = {
    q: '', chip: 'all', hideWomen: false, showEliminated: false, showPossible: true,
    maxWalkMin: 0, maxDriveMin: 0, minRating: 0, ac: 'any', meals: { breakfast: false, lunch: false, dinner: false },
    maxRent: 0, gender: 'all', sort: 'walk',
  };

  const DEFAULT_USER = () => ({
    enabled: true,
    priority: false,
    forced: false, // user promoted a "rejected" candidate to a real PG
    status: 'new', // new | contacted | visit | visited | shortlisted | rejected
    visitDate: '',
    myRating: 0,
    ac: 'unknown', // unknown | yes | no | optional
    pricing: {
      single: { nonAc: '', ac: '' },
      twin: { nonAc: '', ac: '' },
      triple: { nonAc: '', ac: '' },
    },
    deposit: '', maintenance: '', lockIn: '', availableFrom: '',
    food: { breakfast: false, lunch: false, dinner: false },
    amenities: [],
    phone: '', email: '', website: '', contactName: '',
    notes: '',
  });

  const listeners = new Set();
  const state = {
    settings: Object.assign({}, DEFAULT_SETTINGS, storage.get('settings', {})),
    // A park saved for a different company (e.g. an older Amazon/Bagmane setup) is discarded so the new office is used.
    park: (() => {
      const saved = storage.get('park', {});
      return Object.assign({}, DEFAULT_PARK, saved.company === DEFAULT_PARK.company && saved.name === DEFAULT_PARK.name ? saved : {});
    })(),
    places: storage.get('places', {}),
    user: storage.get('user', {}),
    coverage: storage.get('coverage', []),
    lastScan: storage.get('lastScan', null),
    filters: Object.assign({}, DEFAULT_FILTERS, storage.get('filters', {}), {}),
    selectedId: null,
    compare: [],
  };
  state.filters.meals = Object.assign({}, DEFAULT_FILTERS.meals, state.filters.meals || {});

  function emit(kind, payload) { listeners.forEach((fn) => { try { fn(kind, payload); } catch (e) { console.error(e); } }); }
  function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  const persist = {
    settings: debounce(() => storage.set('settings', state.settings), 200),
    park: debounce(() => storage.set('park', state.park), 200),
    places: debounce(() => { if (!storage.set('places', state.places)) PGF.util.toast('Browser storage is full — export a backup (menu → Export).', 'warn'); }, 600),
    user: debounce(() => storage.set('user', state.user), 300),
    coverage: debounce(() => storage.set('coverage', state.coverage), 600),
    lastScan: debounce(() => storage.set('lastScan', state.lastScan), 300),
    filters: debounce(() => storage.set('filters', state.filters), 300),
  };

  /* ---- user records (rent, notes, flags) ------------------------------- */
  function deepMerge(base, patch) {
    for (const k of Object.keys(patch || {})) {
      if (patch[k] && typeof patch[k] === 'object' && !Array.isArray(patch[k])) base[k] = deepMerge(base[k] && typeof base[k] === 'object' ? base[k] : {}, patch[k]);
      else base[k] = patch[k];
    }
    return base;
  }
  function getUser(id) {
    const u = state.user[id];
    if (!u) return DEFAULT_USER();
    return deepMerge(DEFAULT_USER(), u);
  }
  function setUser(id, patch, silent) {
    const cur = state.user[id] ? state.user[id] : DEFAULT_USER();
    state.user[id] = deepMerge(cur, patch);
    persist.user();
    if (!silent) emit('user', id);
  }
  function setUserPath(id, path, value, silent) {
    const patch = {};
    let o = patch;
    const parts = path.split('.');
    parts.forEach((p, i) => { if (i === parts.length - 1) o[p] = value; else o = o[p] = {}; });
    setUser(id, patch, silent);
  }

  /* ---- places (discovered by scanning / added manually) ---------------- */
  function upsertPlaces(list) {
    let added = 0;
    for (const p of list) {
      const prev = state.places[p.id];
      if (prev) {
        // keep routes/google details, refresh classification-derived fields
        state.places[p.id] = Object.assign({}, prev, p, { walk: prev.walk, drive: prev.drive, google: prev.google, foundBy: Array.from(new Set([...(prev.foundBy || []), ...(p.foundBy || [])])) });
      } else { state.places[p.id] = p; added++; }
    }
    persist.places();
    emit('places');
    return added;
  }
  function touchPlaces() { persist.places(); emit('places'); }
  function patchPlace(id, patch, silent) {
    if (!state.places[id]) return;
    Object.assign(state.places[id], patch);
    persist.places();
    if (!silent) emit('place', id);
  }
  function removePlace(id) { delete state.places[id]; delete state.user[id]; persist.places(); persist.user(); emit('places'); }

  function effTier(p) { return state.user[p.id] && state.user[p.id].forced ? 'match' : p.tier; }
  const isFlagged = (p) => effTier(p) !== 'reject';

  /* ---- filtering ------------------------------------------------------- */
  function minRent(u) {
    const vals = [];
    for (const k of ['single', 'twin', 'triple']) for (const a of ['nonAc', 'ac']) {
      const v = Number(u.pricing[k][a]); if (v > 0) vals.push(v);
    }
    return vals.length ? Math.min(...vals) : null;
  }

  function matchesFilters(p, u, f, forMap) {
    if (!isFlagged(p)) return false;
    if (effTier(p) === 'possible' && !f.showPossible) return false;
    if (!u.enabled && !f.showEliminated && f.chip !== 'eliminated') return false;
    if (f.chip === 'priority' && !u.priority) return false;
    if (f.chip === 'shortlist' && u.status !== 'shortlisted') return false;
    if (f.chip === 'eliminated' && u.enabled) return false;
    if (p.gender === 'women' && f.hideWomen) return false;
    if (f.gender !== 'all' && p.gender !== f.gender && !(f.gender === 'men' && p.gender === 'coed') && !(f.gender === 'women' && p.gender === 'coed')) return false;
    if (f.q) {
      const q = f.q.toLowerCase();
      if (!((p.name || '').toLowerCase().includes(q) || (p.address || '').toLowerCase().includes(q) || (u.notes || '').toLowerCase().includes(q))) return false;
    }
    if (f.maxWalkMin && p.walk && p.walk.s > f.maxWalkMin * 60) return false;
    if (f.maxDriveMin && p.drive && p.drive.s > f.maxDriveMin * 60) return false;
    if (f.minRating && !(p.google && p.google.rating >= f.minRating)) return false;
    if (f.ac === 'yes' && !['yes', 'optional'].includes(u.ac)) return false;
    if (f.ac === 'no' && u.ac !== 'no') return false;
    for (const m of ['breakfast', 'lunch', 'dinner']) if (f.meals[m] && !u.food[m]) return false;
    if (f.maxRent) { const r = minRent(u); if (r != null && r > f.maxRent) return false; }
    return true;
  }

  function sortFn(f) {
    const num = (v, dflt = Infinity) => (v == null || isNaN(v) ? dflt : v);
    const by = {
      walk: (a, b) => num(a.p.walk && a.p.walk.s) - num(b.p.walk && b.p.walk.s),
      drive: (a, b) => num(a.p.drive && a.p.drive.s) - num(b.p.drive && b.p.drive.s),
      distance: (a, b) => num(a.p.walk && a.p.walk.m) - num(b.p.walk && b.p.walk.m),
      rating: (a, b) => num(b.p.google && b.p.google.rating, -1) - num(a.p.google && a.p.google.rating, -1),
      rent: (a, b) => num(minRent(a.u)) - num(minRent(b.u)),
      name: (a, b) => (a.p.name || '').localeCompare(b.p.name || ''),
    }[f.sort] || (() => 0);
    return (a, b) => {
      if (a.u.priority !== b.u.priority) return a.u.priority ? -1 : 1;
      if (a.u.enabled !== b.u.enabled) return a.u.enabled ? -1 : 1;
      const w = (a.p.gender === 'women') - (b.p.gender === 'women');
      if (w) return w;
      return by(a, b) || num(a.p.straightM) - num(b.p.straightM);
    };
  }

  function visible() {
    const f = state.filters;
    const out = [];
    for (const id of Object.keys(state.places)) {
      const p = state.places[id];
      const u = getUser(id);
      if (matchesFilters(p, u, f)) out.push({ p, u });
    }
    out.sort(sortFn(f));
    return out;
  }

  function counts() {
    const c = { total: 0, match: 0, possible: 0, priority: 0, eliminated: 0, women: 0, rejected: 0, shortlisted: 0 };
    for (const id of Object.keys(state.places)) {
      const p = state.places[id]; const u = getUser(id); const t = effTier(p);
      if (t === 'reject') { c.rejected++; continue; }
      c.total++; if (t === 'match') c.match++; else c.possible++;
      if (u.priority) c.priority++; if (!u.enabled) c.eliminated++; if (p.gender === 'women') c.women++;
      if (u.status === 'shortlisted') c.shortlisted++;
    }
    return c;
  }

  /* ---- settings / park / filters --------------------------------------- */
  function setSettings(patch) { Object.assign(state.settings, patch); persist.settings(); emit('settings'); }
  function setPark(patch) { Object.assign(state.park, patch); persist.park(); emit('park'); }
  function setFilters(patch) { Object.assign(state.filters, patch); persist.filters(); emit('filters'); }
  function resetFilters() { state.filters = Object.assign({}, DEFAULT_FILTERS, { meals: Object.assign({}, DEFAULT_FILTERS.meals), sort: state.filters.sort }); persist.filters(); emit('filters'); }
  function setCoverage(list) { state.coverage = list; persist.coverage(); }
  function setLastScan(s) { state.lastScan = s; persist.lastScan(); emit('scan'); }

  /* ---- backup ----------------------------------------------------------- */
  function exportAll() {
    return JSON.stringify({ app: 'stayradar', version: 1, exportedAt: new Date().toISOString(), park: state.park, places: state.places, user: state.user, lastScan: state.lastScan }, null, 1);
  }
  function importAll(text) {
    const d = JSON.parse(text);
    if (d.app !== 'stayradar') throw new Error('This file is not a StayRadar backup.');
    if (d.park) state.park = Object.assign({}, DEFAULT_PARK, d.park);
    state.places = Object.assign({}, state.places, d.places || {});
    for (const [id, u] of Object.entries(d.user || {})) state.user[id] = u;
    state.lastScan = d.lastScan || state.lastScan;
    Object.values(persist).forEach((f) => f.flush && f.flush());
    storage.set('park', state.park); storage.set('places', state.places); storage.set('user', state.user);
    emit('places'); emit('park'); emit('user');
  }
  function clearScan() {
    state.places = {}; state.coverage = []; state.lastScan = null;
    // Keep personal user data (notes/rent) — it is keyed by Google place id and re-attaches on the next scan.
    storage.set('places', {}); storage.set('coverage', []); storage.remove('lastScan');
    emit('places'); emit('scan');
  }
  function clearEverything() {
    ['settings', 'park', 'places', 'user', 'coverage', 'lastScan', 'filters'].forEach((k) => storage.remove(k));
    location.reload();
  }

  PGF.store = {
    state, subscribe, emit, getUser, setUser, setUserPath, upsertPlaces, patchPlace, touchPlaces, removePlace,
    visible, counts, matchesFilters, effTier, isFlagged, minRent, setSettings, setPark, setFilters, resetFilters,
    setCoverage, setLastScan, exportAll, importAll, clearScan, clearEverything,
    DEFAULT_PARK, DEFAULT_USER, DEFAULT_FILTERS, DEFAULT_SETTINGS,
  };
})();
