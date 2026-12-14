/* StayRadar — exhaustive, adaptive area scanner.
 *
 * Google returns at most 20 places per request, so one big search would silently miss most PGs.
 * Instead the circle around the park is cut into small square cells; every cell is searched once per
 * keyword (Text Search) and once by place type (Nearby Search). Whenever a cell comes back "full"
 * (i.e. there are probably more results hidden behind the 20-result cap) it is split into four
 * smaller cells and searched again — recursively — until nothing is being cut off.
 */
(function () {
  const PGF = (window.PGF = window.PGF || {});
  const U = PGF.util;
  const classifier = PGF.classifier;

  const FIELDS = ['id', 'displayName', 'location', 'types', 'primaryType', 'primaryTypeDisplayName', 'formattedAddress', 'businessStatus', 'googleMapsURI'];
  const MAX_RESULTS = 20;
  const CONCURRENCY = 4;

  const BASE = ['PG', 'paying guest accommodation', 'hostel', 'co-living'];
  const MORE = ['boys PG', 'ladies PG', 'gents hostel', 'girls hostel', 'coliving space', 'dormitory', 'shared accommodation'];
  const EXTRA = [
    'PG for men', 'PG for women', 'working men hostel', 'working women hostel', 'bachelor accommodation',
    'student accommodation', 'guest house', 'service apartment', 'rooms for rent', 'dorm', 'co living',
    'single sharing room', 'twin sharing room', 'triple sharing PG', 'PG with food', 'men hostel', 'women hostel',
  ];
  const DEPTHS = {
    quick: { label: 'Quick', text: BASE, initialCell: 800, minCell: 160, nearby: true },
    standard: { label: 'Standard', text: [...BASE, ...MORE], initialCell: 600, minCell: 110, nearby: true },
    exhaustive: { label: 'Exhaustive', text: [...BASE, ...MORE, ...EXTRA], initialCell: 500, minCell: 80, nearby: true },
  };
  const NEARBY_TYPES = ['hostel', 'guest_house', 'private_guest_room', 'extended_stay_hotel', 'bed_and_breakfast', 'inn', 'lodging'];

  function estimate(center, radiusM, depth) {
    const cfg = DEPTHS[depth];
    const cells = U.makeGrid(center, radiusM, cfg.initialCell).length;
    const base = cells * (cfg.text.length + (cfg.nearby ? 1 : 0));
    return { cells, base, typical: Math.round(base * 1.9), queries: cfg.text.length };
  }

  class Scanner {
    constructor({ center, radiusM, depth, maxCalls, hooks }) {
      this.center = center; this.radiusM = radiusM; this.depth = depth; this.maxCalls = maxCalls;
      this.cfg = DEPTHS[depth]; this.hooks = hooks || {};
      this.cancelled = false; this.queue = []; this.active = 0; this.consecutiveErrors = 0;
      this.found = new Map();
      this.coverage = [];
      this.stats = { calls: 0, jobsDone: 0, queued: 0, raw: 0, unique: 0, matched: 0, possible: 0, review: 0, dropped: 0, splits: 0, saturated: 0, errors: 0, capped: false };
      this.log = [];
    }

    cancel() { this.cancelled = true; }
    note(msg) { this.log.push(msg); this.hooks.onLog && this.hooks.onLog(msg); }

    async run() {
      this.Place = PGF.google.L.Place;
      const grid = U.makeGrid(this.center, this.radiusM, this.cfg.initialCell);
      grid.sort((a, b) => U.haversine(this.center, U.cellCenter(a)) - U.haversine(this.center, U.cellCenter(b)));
      // Closest cells first, so useful results stream in immediately.
      for (const cell of grid) {
        for (const q of this.cfg.text) this.queue.push({ kind: 'text', query: q, cell });
        if (this.cfg.nearby) this.queue.push({ kind: 'nearby', query: 'lodging types', cell });
      }
      this.stats.queued = this.queue.length;
      this.note(`Scanning ${grid.length} cells × ${this.cfg.text.length} keywords + type sweep`);

      const workers = Array.from({ length: CONCURRENCY }, () => this._worker());
      await Promise.all(workers);
      this.hooks.onProgress && this.hooks.onProgress(this.stats);
      return { stats: this.stats, coverage: this.coverage, found: Array.from(this.found.values()) };
    }

    async _worker() {
      while (!this.cancelled) {
        if (this.stats.calls >= this.maxCalls) { this.stats.capped = true; break; }
        const job = this.queue.shift();
        if (!job) { if (this.active === 0) break; await U.sleep(60); continue; }
        this.active++;
        try { await this._exec(job); }
        finally { this.active--; }
        if (this.fatal) break;
      }
    }

    async _throttle() {
      const gap = PGF.Scanner.MIN_GAP_MS;
      if (!gap) return;
      const now = Date.now();
      this.nextSlot = Math.max(now, this.nextSlot || 0);
      const wait = this.nextSlot - now;
      this.nextSlot += gap;
      if (wait > 0) await U.sleep(wait);
    }

    async _search(job) {
      await this._throttle();
      const lang = { region: 'in', language: 'en' };
      if (job.kind === 'text') {
        const { places } = await this.Place.searchByText({
          textQuery: job.query, fields: FIELDS, maxResultCount: MAX_RESULTS,
          locationRestriction: U.cellBounds(job.cell), ...lang,
        });
        return places || [];
      }
      const c = U.cellCenter(job.cell);
      const req = {
        fields: FIELDS, maxResultCount: MAX_RESULTS,
        locationRestriction: { center: c, radius: Math.min(U.cellRadiusM(job.cell), 50000) }, ...lang,
      };
      try {
        const { places } = await this.Place.searchNearby({ ...req, includedPrimaryTypes: this.nearbyTypes || NEARBY_TYPES });
        return places || [];
      } catch (e) {
        if (!this.nearbyTypes && /INVALID_ARGUMENT|not a valid|invalid/i.test(String(e))) {
          this.nearbyTypes = ['hostel', 'lodging']; // some projects reject newer type names — fall back
          const { places } = await this.Place.searchNearby({ ...req, includedPrimaryTypes: this.nearbyTypes });
          return places || [];
        }
        throw e;
      }
    }

    async _exec(job) {
      let places, attempt = 0;
      for (;;) {
        try { this.stats.calls++; places = await this._search(job); this.consecutiveErrors = 0; break; }
        catch (e) {
          const msg = String((e && e.message) || e);
          this.stats.errors++; this.consecutiveErrors++;
          if (/PERMISSION_DENIED|API_KEY|REQUEST_DENIED|not authorized|has not been used|blocked|billing/i.test(msg)) {
            this.fatal = true; this.cancelled = true;
            this.hooks.onFatal && this.hooks.onFatal(msg); return;
          }
          if (/RESOURCE_EXHAUSTED|429|quota|rate/i.test(msg) && attempt < 4) { attempt++; await U.sleep(800 * 2 ** attempt); continue; }
          if (attempt < 1) { attempt++; await U.sleep(500); continue; }
          this.note(`Skipped a request after errors: ${msg.slice(0, 120)}`);
          if (this.consecutiveErrors >= 8) { this.fatal = true; this.cancelled = true; this.hooks.onFatal && this.hooks.onFatal(msg); }
          return;
        }
      }

      this.stats.jobsDone++;
      this.stats.raw += places.length;
      const fresh = [];
      const flags = [];
      for (const gp of places) {
        const loc = gp.location && { lat: gp.location.lat(), lng: gp.location.lng() };
        if (!loc) continue;
        const straightM = U.haversine(this.center, loc);
        if (straightM > this.radiusM * 1.02) continue; // outside the requested circle
        const rec = {
          id: gp.id, name: String(gp.displayName || ''), lat: loc.lat, lng: loc.lng,
          types: gp.types || [], primaryType: gp.primaryType || '', primaryTypeLabel: gp.primaryTypeDisplayName || '',
          address: gp.formattedAddress || '', businessStatus: gp.businessStatus || '', mapsUri: gp.googleMapsURI || '',
          straightM: Math.round(straightM), source: 'google', foundBy: [job.kind === 'text' ? job.query : 'type sweep'],
        };
        const c = classifier.classify(rec);
        Object.assign(rec, { tier: c.tier, score: c.score, reasons: c.reasons, gender: c.gender, kind: c.kind, closed: c.closed, tempClosed: c.tempClosed });
        flags.push(c.tier !== 'reject');
        if (this.found.has(rec.id)) { this.found.get(rec.id).foundBy.push(rec.foundBy[0]); continue; }
        if (c.tier === 'reject' && c.score <= 0) { this.stats.dropped++; continue; }
        this.found.set(rec.id, rec); fresh.push(rec);
        this.stats.unique++;
        if (c.tier === 'match') this.stats.matched++; else if (c.tier === 'possible') this.stats.possible++; else this.stats.review++;
      }
      if (fresh.length) this.hooks.onPlaces && this.hooks.onPlaces(fresh);

      // Was this cell "full"? Text results are relevance-ranked, so hits near the tail mean more may be hidden.
      let saturated = false;
      if (places.length >= MAX_RESULTS) {
        saturated = job.kind === 'text' ? flags.slice(-8).some(Boolean) : true;
      }
      const size = U.cellSizeM(job.cell);
      if (saturated) {
        if (size / 2 >= this.cfg.minCell) {
          this.stats.splits++;
          for (const child of U.splitCell(job.cell)) { this.queue.push({ kind: job.kind, query: job.query, cell: child }); this.stats.queued++; }
        } else { this.stats.saturated++; }
      }
      if (job.kind === 'text' && job.query === this.cfg.text[0]) this.coverage.push({ b: U.cellBounds(job.cell), depth: job.cell.depth, full: saturated });
      this.hooks.onCell && this.hooks.onCell(job, saturated);
      this.hooks.onProgress && this.hooks.onProgress(this.stats, this.queue.length);
    }
  }

  PGF.Scanner = Scanner;
  PGF.Scanner.DEPTHS = DEPTHS;
  PGF.Scanner.estimate = estimate;
  PGF.Scanner.MIN_GAP_MS = 110; // ≈ 9 requests/second, under Google's 600/min default quota
})();
