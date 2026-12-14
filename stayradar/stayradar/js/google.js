/* StayRadar — Google Maps loader + Places helpers (details, reviews, park calibration) */
(function () {
  const PGF = (window.PGF = window.PGF || {});
  const { sleep } = PGF.util;
  const L = {};

  function loadMaps(key) {
    return new Promise((resolve, reject) => {
      if (window.google && google.maps && google.maps.importLibrary) return resolve();
      window.__pgfMapsReady = () => resolve();
      window.gm_authFailure = () => { PGF.google.authFailed = true; PGF.ui && PGF.ui.showAuthError && PGF.ui.showAuthError(); };
      const s = document.createElement('script');
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&libraries=places,marker&callback=__pgfMapsReady&language=en&region=IN`;
      s.async = true;
      s.onerror = () => reject(new Error('Could not load Google Maps. Check your internet connection or ad-blocker.'));
      document.head.appendChild(s);
    });
  }

  async function loadLibs() {
    const [maps, marker, places, core] = await Promise.all([
      google.maps.importLibrary('maps'), google.maps.importLibrary('marker'),
      google.maps.importLibrary('places'), google.maps.importLibrary('core'),
    ]);
    Object.assign(L, {
      Map: maps.Map, Polygon: maps.Polygon, Polyline: maps.Polyline, Circle: maps.Circle, Rectangle: maps.Rectangle,
      AdvancedMarkerElement: marker.AdvancedMarkerElement, Place: places.Place, LatLngBounds: core.LatLngBounds,
    });
    return L;
  }

  /* ---- Place details (rating, phone, website) ----------------------------- */
  async function enrich(id) {
    const store = PGF.store;
    const p = store.state.places[id];
    if (!p || p.source === 'manual') return false;
    const place = new L.Place({ id });
    await place.fetchFields({ fields: ['rating', 'userRatingCount', 'nationalPhoneNumber', 'internationalPhoneNumber', 'websiteURI', 'googleMapsURI'] });
    store.patchPlace(id, {
      mapsUri: place.googleMapsURI || p.mapsUri,
      google: Object.assign({}, p.google, {
        rating: place.rating ?? null,
        ratingCount: place.userRatingCount ?? null,
        phone: place.nationalPhoneNumber || '',
        intlPhone: place.internationalPhoneNumber || '',
        website: place.websiteURI || '',
        fetchedAt: Date.now(),
      }),
    });
    return true;
  }

  async function enrichMany(ids, onProgress, isCancelled) {
    let done = 0, failed = 0, i = 0;
    const worker = async () => {
      while (i < ids.length && !(isCancelled && isCancelled())) {
        const id = ids[i++];
        try { await enrich(id); } catch (e) { failed++; console.warn('enrich failed', id, e); if (/PERMISSION|403|not enabled|denied/i.test(String(e))) { i = ids.length; } }
        done++;
        onProgress && onProgress(done, ids.length, failed);
        await sleep(40);
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    return { done, failed };
  }

  async function loadReviews(id) {
    const place = new L.Place({ id });
    await place.fetchFields({ fields: ['reviews'] });
    const reviews = (place.reviews || []).slice(0, 5).map((r) => ({
      author: (r.authorAttribution && r.authorAttribution.displayName) || 'Google user',
      rating: r.rating,
      when: r.relativePublishTimeDescription || '',
      text: String(r.text || '').slice(0, 420),
    }));
    const p = PGF.store.state.places[id];
    PGF.store.patchPlace(id, { google: Object.assign({}, p.google, { reviews, reviewsAt: Date.now() }) });
    return reviews;
  }

  /* ---- Park calibration: ask Google where the business park is ------------ */
  async function calibratePark() {
    const store = PGF.store;
    const park = store.state.park;
    if (park.calibrated) return false;
    const { places } = await L.Place.searchByText({
      textQuery: 'Bagmane Constellation Business Park, Bengaluru',
      fields: ['displayName', 'location', 'viewport'],
      maxResultCount: 5, region: 'in', language: 'en',
      locationBias: { center: park.center, radius: 3000 },
    });
    const cand = (places || [])
      .map((x) => ({ x, d: PGF.util.haversine(park.center, { lat: x.location.lat(), lng: x.location.lng() }) }))
      .filter((c) => c.d < 3000 && /bagmane|constellation/i.test(String(c.x.displayName)))
      .sort((a, b) => a.d - b.d)[0];
    if (!cand) { store.setPark({ calibrated: true }); return false; }

    const loc = { lat: cand.x.location.lat(), lng: cand.x.location.lng() };
    const dLat = loc.lat - park.center.lat, dLng = loc.lng - park.center.lng;
    let polygon = park.polygon.map((v) => ({ lat: v.lat + dLat, lng: v.lng + dLng }));
    const vp = cand.x.viewport;
    if (vp) {
      const ne = vp.getNorthEast(), sw = vp.getSouthWest();
      const hM = (ne.lat() - sw.lat()) * PGF.util.mPerDegLat();
      const wM = (ne.lng() - sw.lng()) * PGF.util.mPerDegLng(loc.lat);
      if (hM > 150 && hM < 1500 && wM > 150 && wM < 1500) {
        polygon = [
          { lat: ne.lat(), lng: sw.lng() }, { lat: ne.lat(), lng: ne.lng() },
          { lat: sw.lat(), lng: ne.lng() }, { lat: sw.lat(), lng: sw.lng() },
        ];
      }
    }
    store.setPark({
      center: loc, polygon, calibrated: true,
      entrance: { lat: park.entrance.lat + dLat, lng: park.entrance.lng + dLng },
    });
    return true;
  }

  PGF.google = { L, loadMaps, loadLibs, enrich, enrichMany, loadReviews, calibratePark, authFailed: false };
})();
