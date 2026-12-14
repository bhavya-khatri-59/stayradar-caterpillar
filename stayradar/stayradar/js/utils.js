/* StayRadar — shared helpers (classic script, no modules so index.html works from a double-click) */
(function () {
  const PGF = (window.PGF = window.PGF || {});

  const R = 6371008.8;
  const toRad = (d) => (d * Math.PI) / 180;

  function haversine(a, b) {
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  const mPerDegLat = () => 111132;
  const mPerDegLng = (lat) => 111320 * Math.cos(toRad(lat));

  function offset(p, dxM, dyM) {
    return { lat: p.lat + dyM / mPerDegLat(), lng: p.lng + dxM / mPerDegLng(p.lat) };
  }

  /* ---- Scan grid -------------------------------------------------------- */
  // Square cells that together cover the circle. Each cell: {n,s,e,w,depth}
  function makeGrid(center, radiusM, cellM) {
    const n = Math.ceil(radiusM / cellM);
    const dLat = cellM / mPerDegLat();
    const dLng = cellM / mPerDegLng(center.lat);
    const cells = [];
    for (let iy = -n; iy < n; iy++) {
      for (let ix = -n; ix < n; ix++) {
        const x0 = ix * cellM, x1 = (ix + 1) * cellM;
        const y0 = iy * cellM, y1 = (iy + 1) * cellM;
        const nx = Math.max(x0, Math.min(0, x1));
        const ny = Math.max(y0, Math.min(0, y1));
        if (Math.hypot(nx, ny) > radiusM) continue; // cell doesn't touch the circle
        cells.push({
          s: center.lat + iy * dLat,
          n: center.lat + (iy + 1) * dLat,
          w: center.lng + ix * dLng,
          e: center.lng + (ix + 1) * dLng,
          depth: 0,
        });
      }
    }
    return cells;
  }
  const cellCenter = (c) => ({ lat: (c.n + c.s) / 2, lng: (c.e + c.w) / 2 });
  const cellSizeM = (c) =>
    Math.max((c.n - c.s) * mPerDegLat(), (c.e - c.w) * mPerDegLng((c.n + c.s) / 2));
  function cellRadiusM(c) {
    const h = (c.n - c.s) * mPerDegLat();
    const w = (c.e - c.w) * mPerDegLng((c.n + c.s) / 2);
    return Math.ceil(Math.hypot(h, w) / 2) + 1;
  }
  function splitCell(c) {
    const mLat = (c.n + c.s) / 2, mLng = (c.e + c.w) / 2, d = c.depth + 1;
    return [
      { s: c.s, n: mLat, w: c.w, e: mLng, depth: d },
      { s: c.s, n: mLat, w: mLng, e: c.e, depth: d },
      { s: mLat, n: c.n, w: c.w, e: mLng, depth: d },
      { s: mLat, n: c.n, w: mLng, e: c.e, depth: d },
    ];
  }
  const cellBounds = (c) => ({ north: c.n, south: c.s, east: c.e, west: c.w });

  /* ---- Encoded polyline (Google format) -------------------------------- */
  function decodePolyline(str) {
    let i = 0, lat = 0, lng = 0;
    const out = [];
    while (i < str.length) {
      for (const which of [0, 1]) {
        let result = 0, shift = 0, b;
        do {
          b = str.charCodeAt(i++) - 63;
          result |= (b & 0x1f) << shift;
          shift += 5;
        } while (b >= 0x20);
        const d = result & 1 ? ~(result >> 1) : result >> 1;
        if (which === 0) lat += d; else lng += d;
      }
      out.push({ lat: lat / 1e5, lng: lng / 1e5 });
    }
    return out;
  }

  /* ---- Formatting ------------------------------------------------------- */
  function fmtDist(m) {
    if (m == null || isNaN(m)) return '—';
    if (m < 950) return `${Math.round(m / 10) * 10} m`;
    return `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
  }
  function fmtDur(s) {
    if (s == null || isNaN(s)) return '—';
    if (s < 45) return '<1 min';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
  }
  const fmtRupee = (n) => (n === '' || n == null || isNaN(n) ? '—' : '₹' + Number(n).toLocaleString('en-IN'));

  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---- Misc ------------------------------------------------------------- */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function debounce(fn, ms) {
    let t;
    const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
    d.flush = (...a) => { clearTimeout(t); fn(...a); };
    return d;
  }
  const uid = () => 'm_' + Math.random().toString(36).slice(2, 10);
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // Safe localStorage
  const NS = 'pgf:v1:';
  const storage = {
    get(key, def) {
      try {
        const v = localStorage.getItem(NS + key);
        return v == null ? def : JSON.parse(v);
      } catch (e) { return def; }
    },
    set(key, val) {
      try { localStorage.setItem(NS + key, JSON.stringify(val)); return true; }
      catch (e) { console.warn('storage failed', key, e); return false; }
    },
    remove(key) { try { localStorage.removeItem(NS + key); } catch (e) {} },
  };

  function toast(msg, kind = 'info', ms = 4200) {
    const root = document.getElementById('toasts');
    if (!root) return;
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.textContent = msg;
    root.appendChild(t);
    requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, ms);
  }

  function download(filename, text, mime = 'application/json') {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // Next weekday 09:30 IST as ISO string (for "rush-hour" driving estimates)
  function nextWeekdayRushISO() {
    const now = new Date();
    let d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 4, 0, 0)); // 04:00Z = 09:30 IST
    while ([0, 6].includes(new Date(d.getTime() + 19800000).getUTCDay())) d = new Date(d.getTime() + 86400000);
    return d.toISOString();
  }

  PGF.util = {
    haversine, offset, makeGrid, cellCenter, cellSizeM, cellRadiusM, splitCell, cellBounds,
    decodePolyline, fmtDist, fmtDur, fmtRupee, esc, sleep, debounce, uid, $, $$, storage, toast,
    download, nextWeekdayRushISO, mPerDegLat, mPerDegLng,
  };
})();
