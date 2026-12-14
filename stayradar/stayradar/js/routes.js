/* StayRadar — real walking & driving directions via the Routes API (no straight-line shortcuts).
 * Direction is PG → park entrance (the commute you'd actually do; matters for one-way streets).
 */
(function () {
  const PGF = (window.PGF = window.PGF || {});
  const U = PGF.util;
  const ENDPOINT = 'https://routes.googleapis.com';

  const wp = (p) => ({ waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lng } } } });
  const secs = (d) => (d == null ? null : parseFloat(String(d).replace('s', '')));
  const key = () => PGF.store.state.settings.apiKey || (window.PGF_CONFIG && window.PGF_CONFIG.GOOGLE_MAPS_API_KEY) || '';

  async function post(path, body, mask) {
    const res = await fetch(ENDPOINT + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': mask },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch (e) { json = null; }
    if (!res.ok) {
      const msg = (json && (json.error && json.error.message || (Array.isArray(json) && json[0] && json[0].error && json[0].error.message))) || text.slice(0, 200);
      const err = new Error(`Routes API ${res.status}: ${msg}`); err.status = res.status; throw err;
    }
    return json;
  }

  /** Matrix: many origins → one destination. Returns [{distanceM, durationS} | null] aligned with `origins`. */
  async function matrix(origins, dest, mode, { traffic = false } = {}) {
    const out = new Array(origins.length).fill(null);
    const BATCH = 50;
    for (let i = 0; i < origins.length; i += BATCH) {
      const slice = origins.slice(i, i + BATCH);
      const body = { origins: slice.map(wp), destinations: [wp(dest)], travelMode: mode };
      if (mode === 'DRIVE') {
        body.routingPreference = traffic ? 'TRAFFIC_AWARE' : 'TRAFFIC_UNAWARE';
        if (traffic) body.departureTime = U.nextWeekdayRushISO();
      }
      const json = await post('/distanceMatrix/v2:computeRouteMatrix', body, 'originIndex,destinationIndex,duration,distanceMeters,status,condition');
      for (const el of json || []) {
        if (el.condition && el.condition !== 'ROUTE_EXISTS') continue;
        if (el.status && el.status.code) continue;
        out[i + (el.originIndex || 0)] = { distanceM: el.distanceMeters || 0, durationS: secs(el.duration) };
      }
    }
    return out;
  }

  /** Single route with geometry (to draw on the map). */
  async function route(origin, dest, mode, { traffic = false } = {}) {
    const body = { origin: wp(origin).waypoint, destination: wp(dest).waypoint, travelMode: mode, polylineQuality: 'HIGH_QUALITY' };
    if (mode === 'DRIVE') {
      body.routingPreference = traffic ? 'TRAFFIC_AWARE' : 'TRAFFIC_UNAWARE';
      if (traffic) body.departureTime = U.nextWeekdayRushISO();
    }
    let json;
    try { json = await post('/directions/v2:computeRoutes', body, 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline'); }
    catch (e) { if (e instanceof TypeError) return routeViaLibrary(origin, dest, mode); throw e; }
    const r = json && json.routes && json.routes[0];
    if (!r) throw new Error('No route found');
    return { distanceM: r.distanceMeters || 0, durationS: secs(r.duration), path: U.decodePolyline(r.polyline.encodedPolyline) };
  }

  async function routeViaLibrary(origin, dest, mode) {
    const { Route } = await google.maps.importLibrary('routes');
    const { routes } = await Route.computeRoutes({ origin, destination: dest, travelMode: mode === 'WALK' ? 'WALKING' : 'DRIVING', fields: ['path', 'distanceMeters', 'durationMillis'] });
    const r = routes && routes[0];
    if (!r) throw new Error('No route found');
    const ll = (p) => (typeof p.lat === 'function' ? { lat: p.lat(), lng: p.lng() } : { lat: p.lat, lng: p.lng });
    return { distanceM: r.distanceMeters, durationS: r.durationMillis / 1000, path: r.path.map(ll) };
  }

  /* Fallback if the REST endpoint is blocked (e.g. API key restricted away from Routes REST): JS library, one by one */
  async function viaLibrary(origins, dest, mode) {
    const { Route } = await google.maps.importLibrary('routes');
    const out = [];
    let i = 0;
    const worker = async () => {
      while (i < origins.length) {
        const k = i++;
        try {
          const { routes } = await Route.computeRoutes({ origin: origins[k], destination: dest, travelMode: mode === 'WALK' ? 'WALKING' : 'DRIVING', fields: ['distanceMeters', 'durationMillis'] });
          out[k] = routes && routes[0] ? { distanceM: routes[0].distanceMeters, durationS: routes[0].durationMillis / 1000 } : null;
        } catch (e) { out[k] = null; }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    return out;
  }

  /** Compute walking + driving PG → entrance for the given place ids and save to the store. */
  async function computeFor(ids, { onProgress } = {}) {
    const store = PGF.store;
    const entrance = store.state.park.entrance;
    const traffic = store.state.settings.driveTraffic;
    const list = ids.map((id) => store.state.places[id]).filter(Boolean);
    if (!list.length) return { ok: 0, failed: 0 };
    const origins = list.map((p) => ({ lat: p.lat, lng: p.lng }));
    let ok = 0, failed = 0;
    for (const [mode, field] of [['WALK', 'walk'], ['DRIVE', 'drive']]) {
      let res;
      try { res = await matrix(origins, entrance, mode, { traffic }); }
      catch (e) {
        if (e instanceof TypeError || (e.status === 403 && /referer|blocked|restrict/i.test(e.message))) res = await viaLibrary(origins, entrance, mode);
        else throw e;
      }
      list.forEach((p, i) => {
        const r = res[i];
        if (r && r.durationS != null) {
          p[field] = { m: r.distanceM, s: r.durationS, at: Date.now(), traffic: mode === 'DRIVE' && traffic };
          if (field === 'walk') ok++;
        } else if (field === 'walk') failed++;
      });
      onProgress && onProgress(field);
    }
    store.touchPlaces(); // persist + notify
    return { ok, failed };
  }

  PGF.routes = { matrix, route, computeFor };
})();
