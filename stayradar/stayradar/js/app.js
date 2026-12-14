/* StayRadar — boot */
(function () {
  const PGF = window.PGF;
  const U = PGF.util;
  const store = PGF.store;

  async function boot() {
    PGF.hydrateIcons();
    const cfgKey = (window.PGF_CONFIG && window.PGF_CONFIG.GOOGLE_MAPS_API_KEY) || '';
    const key = store.state.settings.apiKey || cfgKey;
    if (key && !store.state.settings.apiKey) store.state.settings.apiKey = key;

    if (!key) {
      PGF.ui.init();
      PGF.ui.openSetup(true);
      return;
    }

    try {
      await PGF.google.loadMaps(key);
      await PGF.google.loadLibs();
      await PGF.map.init(document.getElementById('map'));
    } catch (e) {
      console.error(e);
      PGF.ui.init();
      PGF.ui.banner('Could not start Google Maps: ' + (e.message || e), 'error');
      PGF.ui.openSetup(false);
      return;
    }
    PGF.ui.init();

    // First run: ask Google where the business park really is, then centre on it.
    if (!store.state.park.calibrated) {
      try {
        const moved = await PGF.google.calibratePark();
        if (moved) {
          PGF.map.drawPark();
          U.toast('Campus located via Google. Drag the green gate (✎ button) to the exact entrance you use.', 'ok', 7000);
        }
      } catch (e) {
        console.warn('Park calibration failed', e);
        PGF.ui.banner('Places API (New) is not reachable — enable it and billing for your key, then reload. (' + String(e.message || e).slice(0, 90) + ')', 'error');
      }
    }

    const ids = store.visible().map((x) => x.p.id);
    if (ids.length) PGF.map.fitPlaces(ids); else PGF.map.fitPark();
    if (!ids.length) U.toast('Ready. Press “Scan area” to find every PG around the park.', 'info', 6000);
  }

  window.addEventListener('DOMContentLoaded', boot);
})();
