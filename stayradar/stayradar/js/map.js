/* StayRadar — map layer: park boundary / entrance, PG pins, rings, routes, coverage */
(function () {
  const PGF = (window.PGF = window.PGF || {});
  const U = PGF.util;
  const { esc } = U;

  let L, map, mapEl, store;
  let parkPoly, parkGlow, parkMarker, gateMarker, scanLine;
  let rings = [], ringLabels = [], coverageRects = [], routeLine = null;
  const markers = new Map();
  const handlers = {};
  let selectedId = null, editing = false, showRingsFlag = true, showCoverageFlag = false;

  const toLL = (pos) => (!pos ? null : typeof pos.lat === 'function' ? { lat: pos.lat(), lng: pos.lng() } : { lat: pos.lat, lng: pos.lng });
  const on = (evt, fn) => { handlers[evt] = fn; };
  const fire = (evt, ...a) => handlers[evt] && handlers[evt](...a);

  /* ---- init ------------------------------------------------------------- */
  async function init(el) {
    store = PGF.store;
    L = PGF.google.L;
    mapEl = el;
    const park = store.state.park;
    map = new L.Map(el, {
      center: park.center, zoom: 15, mapId: store.state.settings.mapId || 'DEMO_MAP_ID',
      disableDefaultUI: true, zoomControl: false, clickableIcons: false, gestureHandling: 'greedy',
      minZoom: 12, maxZoom: 21, mapTypeId: 'roadmap',
    });
    const setZoomClass = () => { const z = map.getZoom(); el.dataset.z = z >= 18 ? 'near' : z >= 16 ? 'mid' : 'far'; };
    map.addListener('zoom_changed', setZoomClass);
    setZoomClass();
    map.addListener('click', () => fire('mapclick'));
    drawPark();
    syncMarkers();
  }

  /* ---- park: boundary, company badge, entrance gate, rings ---------------- */
  function parkContent() {
    const d = document.createElement('div');
    d.className = 'park-pin';
    d.innerHTML = `<div class="park-pulse"></div>
      <div class="park-badge">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="1.5"/><path d="M9 22v-4h6v4M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/></svg>
        <div><b>${esc(String(store.state.park.company || '').toUpperCase())}</b><small>${esc(store.state.park.name)}</small></div>
      </div><div class="park-stem"></div>`;
    return d;
  }
  function gateContent() {
    const d = document.createElement('div');
    d.className = 'gate-pin';
    d.innerHTML = `<div class="gate-badge"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V9l8-6 8 6v12M9 21v-7h6v7"/></svg><span>PARK ENTRANCE</span></div><div class="gate-stem"></div><div class="gate-dot"></div>`;
    return d;
  }
  function ringLabel(text) {
    const d = document.createElement('div'); d.className = 'ring-label'; d.textContent = text; return d;
  }

  function drawPark() {
    const park = store.state.park;
    [parkPoly, parkGlow, scanLine, ...rings].forEach((x) => x && x.setMap(null));
    [parkMarker, gateMarker, ...ringLabels].forEach((x) => x && (x.map = null));
    rings = []; ringLabels = [];

    parkGlow = new L.Polygon({ map, paths: park.polygon, strokeColor: '#FF9900', strokeOpacity: 0.28, strokeWeight: 16, fillOpacity: 0, clickable: false, zIndex: 1 });
    parkPoly = new L.Polygon({
      map, paths: park.polygon, strokeColor: '#E47911', strokeOpacity: 1, strokeWeight: 3.5,
      fillColor: '#FF9900', fillOpacity: 0.24, clickable: false, zIndex: 2, editable: editing,
    });
    parkMarker = new L.AdvancedMarkerElement({ map, position: park.center, content: parkContent(), zIndex: 2000, title: `${park.company} · ${park.name}` });
    gateMarker = new L.AdvancedMarkerElement({ map, position: park.entrance, content: gateContent(), zIndex: 2100, title: 'Park entrance (distances are measured to here)', gmpDraggable: editing });

    drawRings();
    drawScanRadius();
  }

  function drawRings() {
    rings.forEach((r) => r.setMap(null)); ringLabels.forEach((m) => (m.map = null)); rings = []; ringLabels = [];
    if (!showRingsFlag) return;
    const park = store.state.park;
    const maxR = store.state.settings.radiusKm * 1000;
    for (let r = 500; r <= maxR + 1; r += 500) {
      rings.push(new L.Circle({ map, center: park.entrance, radius: r, strokeColor: '#6366F1', strokeOpacity: r % 1000 === 0 ? 0.4 : 0.22, strokeWeight: 1.2, fillOpacity: 0, clickable: false, zIndex: 0 }));
      const mins = Math.round(r / 1000 / 5 * 60);
      ringLabels.push(new L.AdvancedMarkerElement({ map, position: U.offset(park.entrance, 0, r), content: ringLabel(`${r >= 1000 ? r / 1000 + ' km' : r + ' m'} · ~${mins} min walk`), zIndex: 1 }));
    }
  }

  function drawScanRadius() {
    if (scanLine) scanLine.setMap(null);
    const park = store.state.park, R = store.state.settings.radiusKm * 1000;
    const path = [];
    for (let a = 0; a <= 360; a += 3) path.push(U.offset(park.center, Math.cos(a * Math.PI / 180) * R, Math.sin(a * Math.PI / 180) * R));
    scanLine = new L.Polyline({
      map, path, strokeOpacity: 0, clickable: false, zIndex: 0,
      icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.85, strokeColor: '#E47911', scale: 2.4 }, offset: '0', repeat: '14px' }],
    });
  }

  /* ---- PG pins ----------------------------------------------------------- */
  function band(p) {
    if (!p.walk) return 'unk';
    const m = p.walk.s / 60;
    return m <= 10 ? 'g1' : m <= 20 ? 'g2' : m <= 30 ? 'g3' : 'g4';
  }
  function pinHTML(p) {
    const w = p.walk ? `${Math.round(p.walk.s / 60)}m` : '…';
    const short = p.name.length > 24 ? p.name.slice(0, 23) + '…' : p.name;
    return `<span class="pin-dot"><i class="pin-star">★</i></span><span class="pin-label"><b>${esc(short)}</b><em>🚶 ${w}</em></span>`;
  }
  function pinClass(p, u) {
    const t = store.effTier(p);
    return ['pin', 'band-' + band(p), p.gender === 'women' ? 'women' : '', !u.enabled ? 'off' : '', u.priority ? 'priority' : '', t === 'possible' ? 'possible' : '', selectedId === p.id ? 'selected' : '', u.status === 'shortlisted' ? 'short' : ''].filter(Boolean).join(' ');
  }
  function zFor(p, u) {
    return (selectedId === p.id ? 1000 : 0) + (u.priority ? 500 : 0) + (u.enabled ? 100 : 0) + (p.gender === 'women' ? 0 : 50) + (p.walk ? Math.max(0, 40 - Math.round(p.walk.s / 90)) : 0);
  }

  function syncMarkers() {
    if (!map) return;
    const vis = store.visible();
    const keep = new Set();
    for (const { p, u } of vis) {
      keep.add(p.id);
      let m = markers.get(p.id);
      const cls = pinClass(p, u);
      const html = pinHTML(p);
      if (!m) {
        const el = document.createElement('div');
        el.className = cls; el.innerHTML = html; el.dataset.id = p.id;
        const marker = new L.AdvancedMarkerElement({ map, position: { lat: p.lat, lng: p.lng }, content: el, zIndex: zFor(p, u), title: p.name, gmpClickable: true });
        el.addEventListener('click', (ev) => { ev.stopPropagation(); fire('select', p.id); });
        m = { marker, el, html };
        markers.set(p.id, m);
      } else {
        if (m.el.className.replace(' hover', '') !== cls) m.el.className = cls;
        if (m.html !== html) { m.el.innerHTML = html; m.html = html; }
        m.marker.zIndex = zFor(p, u);
        if (!m.marker.map) m.marker.map = map;
      }
    }
    for (const [id, m] of markers) {
      if (!keep.has(id)) { m.marker.map = null; markers.delete(id); }
    }
  }

  function select(id, { pan = true } = {}) {
    const prev = selectedId;
    selectedId = id;
    [prev, id].forEach((x) => { const m = markers.get(x); if (m) { const p = store.state.places[x]; m.el.className = pinClass(p, store.getUser(x)); m.marker.zIndex = zFor(p, store.getUser(x)); } });
    if (id && pan) {
      const p = store.state.places[id];
      if (p) {
        map.panTo({ lat: p.lat, lng: p.lng });
        if (map.getZoom() < 16) map.setZoom(17);
        // keep the pin visible beside the detail panel
        if (window.innerWidth > 980) setTimeout(() => map.panBy(210, 0), 280);
      }
    }
  }
  function hover(id, on_) { const m = markers.get(id); if (m) { m.el.classList.toggle('hover', on_); m.marker.zIndex = on_ ? 900 : zFor(store.state.places[id], store.getUser(id)); } }

  /* ---- routes / overlays ------------------------------------------------- */
  function showRoute(path, mode) {
    clearRoute();
    const color = mode === 'WALK' ? '#2563EB' : '#7C3AED';
    routeLine = new L.Polyline({ map, path, strokeColor: color, strokeOpacity: 0.95, strokeWeight: 6, zIndex: 50 });
    const b = new L.LatLngBounds();
    path.forEach((pt) => b.extend(pt));
    map.fitBounds(b, { top: 90, bottom: 60, left: 60, right: window.innerWidth > 980 ? 500 : 60 });
  }
  function clearRoute() { if (routeLine) { routeLine.setMap(null); routeLine = null; } }

  function showCoverage(flag) {
    showCoverageFlag = flag;
    coverageRects.forEach((r) => r.setMap(null)); coverageRects = [];
    if (!flag) return;
    for (const c of store.state.coverage) {
      coverageRects.push(new L.Rectangle({
        map, bounds: c.b, clickable: false, strokeColor: c.full ? '#F59E0B' : '#10B981', strokeOpacity: 0.55, strokeWeight: 1,
        fillColor: c.full ? '#F59E0B' : '#10B981', fillOpacity: 0.05 + Math.min(c.depth, 3) * 0.04, zIndex: 0,
      }));
    }
  }
  function toggleRings(flag) { showRingsFlag = flag; drawRings(); }

  function setSatellite(flag) { map.setMapTypeId(flag ? 'hybrid' : 'roadmap'); }
  function zoomBy(d) { map.setZoom(map.getZoom() + d); }

  function fitPark() {
    const b = new L.LatLngBounds();
    store.state.park.polygon.forEach((v) => b.extend(v));
    map.fitBounds(b, 120);
    setTimeout(() => { if (map.getZoom() > 18) map.setZoom(18); }, 50);
  }
  function fitScan() {
    const park = store.state.park, R = store.state.settings.radiusKm * 1000;
    const sw = U.offset(park.center, -R, -R), ne = U.offset(park.center, R, R);
    const b = new L.LatLngBounds(sw, ne);
    map.fitBounds(b, { top: 70, bottom: 30, left: 30, right: 30 });
  }
  function fitPlaces(ids) {
    if (!ids.length) return fitScan();
    const b = new L.LatLngBounds();
    ids.forEach((id) => { const p = store.state.places[id]; if (p) b.extend({ lat: p.lat, lng: p.lng }); });
    store.state.park.polygon.forEach((v) => b.extend(v));
    map.fitBounds(b, 70);
  }

  /* ---- editing the park -------------------------------------------------- */
  function startEdit() {
    editing = true;
    parkPoly.setEditable(true);
    parkGlow.setMap(null);
    gateMarker.gmpDraggable = true;
    gateMarker.content.classList.add('editing');
  }
  function finishEdit(save) {
    if (!editing) return;
    editing = false;
    if (save) {
      const path = parkPoly.getPath().getArray().map(toLL);
      const center = { lat: path.reduce((s, v) => s + v.lat, 0) / path.length, lng: path.reduce((s, v) => s + v.lng, 0) / path.length };
      const entrance = toLL(gateMarker.position);
      store.setPark({ polygon: path, center, entrance, calibrated: true });
    }
    drawPark();
    if (save) { drawRings(); fire('parkchanged'); }
  }

  function pickPoint(cursorMsg) {
    return new Promise((resolve) => {
      map.setOptions({ draggableCursor: 'crosshair' });
      mapEl.classList.add('picking');
      const l = map.addListener('click', (e) => {
        l.remove(); map.setOptions({ draggableCursor: null }); mapEl.classList.remove('picking');
        resolve({ lat: e.latLng.lat(), lng: e.latLng.lng() });
      });
      fire('picking', cursorMsg);
    });
  }

  function refreshAll() { drawPark(); syncMarkers(); showCoverage(showCoverageFlag); }

  PGF.map = {
    init, on, syncMarkers, select, hover, showRoute, clearRoute, showCoverage, toggleRings, setSatellite, zoomBy,
    fitPark, fitScan, fitPlaces, startEdit, finishEdit, pickPoint, drawPark, drawRings, drawScanRadius, refreshAll,
    get editing() { return editing; }, get instance() { return map; },
  };
})();
