/* StayRadar — user interface: sidebar, detail panel, dialogs, scanning dock */
(function () {
  const PGF = (window.PGF = window.PGF || {});
  const U = PGF.util;
  const { esc, $, $$, fmtDist, fmtDur, fmtRupee, toast } = U;
  const icon = PGF.icon;
  const store = PGF.store;
  const st = store.state;

  let detailId = null;
  let typing = false;
  const view = { filtersOpen: false };
  let scanner = null;
  let busy = false;

  const AMENITIES = ['WiFi', 'Laundry', 'Power backup', 'Hot water', 'Housekeeping', 'CCTV', 'Parking', 'Gym', 'TV', 'Fridge', 'RO water', 'Lift', 'Attached bath', 'Furnished', 'Near metro/bus'];
  const STATUSES = [['new', 'New'], ['contacted', 'Contacted'], ['visit', 'Visit scheduled'], ['visited', 'Visited'], ['shortlisted', 'Shortlisted'], ['rejected', 'Rejected by me']];

  const band = (p) => (!p.walk ? 'unk' : p.walk.s / 60 <= 10 ? 'g1' : p.walk.s / 60 <= 20 ? 'g2' : p.walk.s / 60 <= 30 ? 'g3' : 'g4');
  const shortAddr = (a) => String(a || '').replace(/,?\s*(Bengaluru|Bangalore)[^,]*,?.*$/i, '').replace(/,?\s*Karnataka.*$/i, '');
  const mapsLink = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}${p.source === 'google' ? '&query_place_id=' + encodeURIComponent(p.id) : ''}`;
  const dirLink = (p, mode) => { const e = st.park.entrance; return `https://www.google.com/maps/dir/?api=1&origin=${p.lat},${p.lng}&destination=${e.lat},${e.lng}&travelmode=${mode}`; };
  const genderLabel = { women: 'Women only', men: 'Men', coed: 'Co-ed', unspecified: '' };

  /* ======================== modal helper ======================== */
  function modal(html, { cls = '', closable = true, onClose } = {}) {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div>`;
    $('#modal-root').appendChild(ov);
    PGF.hydrateIcons(ov);
    const close = () => { ov.remove(); onClose && onClose(); };
    if (closable) ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
    else ov.dataset.locked = '1';
    $$('[data-close]', ov).forEach((b) => b.addEventListener('click', close));
    return { el: ov, close, $: (s) => $(s, ov), $$: (s) => $$(s, ov) };
  }
  const confirmBox = (title, text, okLabel = 'Confirm', danger = false) => new Promise((res) => {
    const m = modal(`<div class="m-head"><div><h3>${esc(title)}</h3><p>${text}</p></div></div>
      <div class="m-foot"><button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="ok">${esc(okLabel)}</button></div>`, { cls: 'narrow', onClose: () => res(false) });
    m.$('#ok').onclick = () => { m.el.remove(); res(true); };
  });

  /* ======================== banner ======================== */
  function banner(text, kind = '') {
    const b = $('#map-banner');
    if (!text) { b.hidden = true; return; }
    b.hidden = false; b.className = 'map-banner ' + kind; b.textContent = text;
  }
  function showAuthError() {
    banner('Google rejected the API key — check billing, enabled APIs and the website restriction (Settings → API key).', 'error');
  }

  /* ======================== top bar ======================== */
  function renderTop() {
    const c = store.counts();
    $('#topstats').innerHTML = `
      <span class="stat-pill"><b>${c.total}</b> stays found</span>
      <span class="stat-pill">★ <b>${c.priority}</b> priority</span>
      <span class="stat-pill"><b>${st.settings.radiusKm}</b> km radius</span>`;
  }

  /* ======================== sidebar ======================== */
  function renderSideHead() {
    const ae = document.activeElement;
    if (ae && ae.matches && ae.matches('[data-range]') && $('#side-head').contains(ae)) {
      // keep the slider alive while dragging: refresh only the readouts
      const key = ae.dataset.range, f = st.filters;
      const o = ae.parentElement.querySelector('output');
      const lab = { maxWalkMin: f.maxWalkMin ? `≤ ${f.maxWalkMin}m` : 'Any', maxDriveMin: f.maxDriveMin ? `≤ ${f.maxDriveMin}m` : 'Any', minRating: f.minRating ? '★ ' + f.minRating : 'Any', maxRent: f.maxRent ? '₹' + f.maxRent / 1000 + 'k' : 'Any' };
      if (o) o.textContent = lab[key];
      const sp = $('#side-head .side-title span'); if (sp) sp.textContent = `${store.visible().length} shown`;
      return;
    }
    const c = store.counts(), f = st.filters;
    const chip = (key, label, n) => `<button class="chip ${f.chip === key ? 'on' : ''}" data-chip="${key}">${label}<span class="n">${n}</span></button>`;
    const vis = store.visible().length;
    $('#side-head').innerHTML = `
      <div class="side-title"><h2>Stays near the park</h2><span>${vis} shown${c.rejected ? ` · ${c.rejected} to review` : ''}</span></div>
      <div class="chips">
        ${chip('all', 'All', c.total - (f.showEliminated ? 0 : c.eliminated))}
        ${chip('priority', '★ Priority', c.priority)}
        ${chip('shortlist', 'Shortlist', c.shortlisted)}
        ${chip('eliminated', 'Eliminated', c.eliminated)}
      </div>
      <div class="side-tools">
        <button class="btn small ${view.filtersOpen ? 'primary' : ''}" id="btn-filters">${icon('filter', 14)} Filters</button>
        <select id="sort" title="Sort by">
          ${[['walk', 'Sort: walking time'], ['drive', 'Sort: driving time'], ['distance', 'Sort: walking distance'], ['rating', 'Sort: Google rating'], ['rent', 'Sort: lowest rent'], ['name', 'Sort: name']].map(([v, l]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>
      ${view.filtersOpen ? filtersHTML() : ''}`;
  }

  function filtersHTML() {
    const f = st.filters;
    const lab = (v, unit, any = 'Any') => (v ? `≤ ${v}${unit}` : any);
    const seg = (name, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<button data-seg="${name}" data-v="${v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    return `<div class="filters">
      <div class="frow"><span>Max walk</span><input type="range" min="0" max="60" step="5" value="${f.maxWalkMin}" data-range="maxWalkMin"><output>${lab(f.maxWalkMin, 'm')}</output></div>
      <div class="frow"><span>Max drive</span><input type="range" min="0" max="45" step="5" value="${f.maxDriveMin}" data-range="maxDriveMin"><output>${lab(f.maxDriveMin, 'm')}</output></div>
      <div class="frow"><span>Min rating</span><input type="range" min="0" max="5" step="0.5" value="${f.minRating}" data-range="minRating"><output>${f.minRating ? '★ ' + f.minRating : 'Any'}</output></div>
      <div class="frow"><span>Max rent</span><input type="range" min="0" max="40000" step="1000" value="${f.maxRent}" data-range="maxRent"><output>${f.maxRent ? '₹' + f.maxRent / 1000 + 'k' : 'Any'}</output></div>
      <div class="frow wide"><span>AC</span>${seg('ac', [['any', 'Any'], ['yes', 'AC'], ['no', 'Non-AC']], f.ac)}</div>
      <div class="frow wide"><span>For</span>${seg('gender', [['all', 'All'], ['men', 'Men'], ['women', 'Women']], f.gender)}</div>
      <div class="frow wide"><span>Meals</span><div class="tags">${['breakfast', 'lunch', 'dinner'].map((m) => `<button class="tag meal ${f.meals[m] ? 'on' : ''}" data-meal="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div></div>
      <div style="display:flex;flex-wrap:wrap;gap:6px 16px">
        <label class="toggle"><input type="checkbox" data-flag="hideWomen" ${f.hideWomen ? 'checked' : ''}> Hide women-only</label>
        <label class="toggle"><input type="checkbox" data-flag="showEliminated" ${f.showEliminated ? 'checked' : ''}> Show eliminated</label>
        <label class="toggle"><input type="checkbox" data-flag="showPossible" ${f.showPossible ? 'checked' : ''}> Include “possible” matches</label>
      </div>
      <div><button class="btn small" id="f-reset">Reset filters</button></div>
    </div>`;
  }

  function cardHTML({ p, u }) {
    const g = p.google || {};
    const rent = store.minRent(u);
    const t = store.effTier(p);
    const badges = [`<span class="badge kind">${esc(p.kind)}</span>`];
    if (p.gender === 'women') badges.push('<span class="badge women">Women only</span>');
    else if (p.gender === 'men') badges.push('<span class="badge men">Men</span>');
    else if (p.gender === 'coed') badges.push('<span class="badge coed">Co-ed</span>');
    if (t === 'possible') badges.push('<span class="badge possible">Possible</span>');
    const meals = ['breakfast', 'lunch', 'dinner'].filter((m) => u.food[m]).map((m) => m[0].toUpperCase()).join('·');
    const pills = [
      p.walk ? `<span class="pill walk">${icon('walk', 13)} ${fmtDur(p.walk.s)} · ${fmtDist(p.walk.m)}</span>` : `<span class="pill soft">${icon('walk', 13)} ${p.straightM != null ? '~' + fmtDist(p.straightM) + ' straight' : 'not routed'}</span>`,
      p.drive ? `<span class="pill drive">${icon('car', 13)} ${fmtDur(p.drive.s)} · ${fmtDist(p.drive.m)}</span>` : '',
      g.rating ? `<span class="pill star">★ ${g.rating.toFixed(1)}${g.ratingCount ? ` <span style="opacity:.7">(${g.ratingCount})</span>` : ''}</span>` : '',
      rent ? `<span class="pill rent">from ${fmtRupee(rent)}</span>` : '',
      u.ac === 'yes' || u.ac === 'optional' ? '<span class="pill">❄ AC</span>' : '',
      meals ? `<span class="pill">🍽 ${meals}</span>` : '',
      u.status !== 'new' ? `<span class="pill soft">${esc((STATUSES.find((s) => s[0] === u.status) || [])[1])}</span>` : '',
      p.tempClosed ? '<span class="pill warn">Temporarily closed</span>' : '',
    ].join('');
    return `<div class="card ${p.gender === 'women' ? 'women' : ''} ${!u.enabled ? 'off' : ''} ${detailId === p.id ? 'selected' : ''}" data-id="${esc(p.id)}">
      <div class="card-top">
        <div class="card-rank ${band(p)}"></div>
        <div class="card-main">
          <div class="card-name"><span class="t">${esc(p.name)}</span></div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin:4px 0 2px">${badges.join('')}</div>
          <div class="card-sub">${esc(shortAddr(p.address) || '—')}</div>
        </div>
        <div class="card-actions">
          <button class="mini ${u.priority ? 'on-star' : ''}" data-act="pri" title="${u.priority ? 'Remove priority' : 'Mark as high priority'}">${icon('star', 17)}</button>
          <button class="mini ${!u.enabled ? 'on-off' : ''}" data-act="off" title="${u.enabled ? 'Eliminate' : 'Re-enable'}">${icon(u.enabled ? 'eye' : 'eyeoff', 17)}</button>
          <input type="checkbox" class="cmp" data-cmp title="Add to compare" ${st.compare.includes(p.id) ? 'checked' : ''}>
        </div>
      </div>
      <div class="card-meta">${pills}</div>
    </div>`;
  }

  function renderList() {
    const items = store.visible();
    const list = $('#list');
    const top = list.scrollTop;
    if (!items.length) {
      const any = Object.keys(st.places).length;
      list.innerHTML = any
        ? `<div class="empty"><div class="big">🔎</div><h3>Nothing matches these filters</h3><p>Loosen a filter or reset them.</p><button class="btn" id="f-reset2">Reset filters</button></div>`
        : `<div class="empty"><div class="big">📡</div><h3>No stays yet</h3><p>Run a scan to sweep a ${st.settings.radiusKm} km radius around the park, cell by cell, and flag every PG, hostel and co-living space on the map.</p><button class="btn primary" id="empty-scan">${icon('radar')} Scan the area</button></div>`;
      return;
    }
    list.innerHTML = items.map(cardHTML).join('');
    list.scrollTop = top;
    renderCompareBar();
  }

  function renderCompareBar() {
    const bar = $('#compare-bar');
    const n = st.compare.length;
    bar.hidden = n === 0;
    if (n) bar.innerHTML = `<div class="grow">${n} selected <span style="opacity:.6">(max 4)</span></div><button class="btn small" id="cmp-clear" style="background:transparent;color:#fff;border-color:#334155">Clear</button><button class="btn small" id="cmp-go" ${n < 2 ? 'disabled' : ''}>${icon('compare', 14)} Compare</button>`;
  }

  /* ======================== detail panel ======================== */
  function openDetail(id, { pan = true } = {}) {
    detailId = id;
    st.selectedId = id;
    PGF.map.select(id, { pan });
    PGF.map.clearRoute();
    renderDetail();
    $('#detail').classList.add('open');
    $('#detail').setAttribute('aria-hidden', 'false');
    $('.mapwrap').classList.add('panel-open');
    renderList();
    const card = $(`.card[data-id="${CSS.escape(id)}"]`);
    if (card) card.scrollIntoView({ block: 'nearest' });
    const p = st.places[id];
    if (p && !p.google && p.source === 'google' && PGF.google.L.Place) PGF.google.enrich(id).catch(() => {});
  }
  function closeDetail() {
    detailId = null; st.selectedId = null;
    PGF.map.select(null, { pan: false }); PGF.map.clearRoute();
    $('#detail').classList.remove('open');
    $('#detail').setAttribute('aria-hidden', 'true');
    $('.mapwrap').classList.remove('panel-open');
    renderList();
  }

  const val = (v) => esc(v == null ? '' : v);
  function rentRow(label, sub, key, u) {
    return `<div class="rowl">${label}<small>${sub}</small></div>
      ${['nonAc', 'ac'].map((a) => `<div class="money"><input class="in" type="number" min="0" step="500" inputmode="numeric" placeholder="—" data-bind="pricing.${key}.${a}" data-type="num" value="${val(u.pricing[key][a])}"></div>`).join('')}`;
  }

  function detailHTML(p, u) {
    const g = p.google || {};
    const t = store.effTier(p);
    const walk = p.walk, drive = p.drive;
    const stars = g.rating ? '★'.repeat(Math.round(g.rating)) + '☆'.repeat(5 - Math.round(g.rating)) : '';
    const reviewsHTML = g.reviews && g.reviews.length
      ? g.reviews.map((r) => `<div class="review"><span class="who">${esc(r.author)}</span> <span class="stars">${'★'.repeat(r.rating || 0)}</span> <span class="when">${esc(r.when)}</span><div>${esc(r.text)}</div></div>`).join('')
      : '';
    return `
    <div class="d-head">
      <button class="icon-btn d-close" data-act="close" title="Close (Esc)">${icon('x')}</button>
      <h2 class="d-name">${esc(p.name)}</h2>
      <div class="d-addr">${esc(p.address || 'Address not available')}</div>
      <div class="d-badges">
        <span class="badge kind">${esc(p.kind)}</span>
        ${p.gender !== 'unspecified' ? `<span class="badge ${p.gender}">${genderLabel[p.gender]}</span>` : ''}
        ${t === 'possible' ? '<span class="badge possible">Possible match</span>' : ''}
        ${p.source === 'manual' ? '<span class="badge coed">Added by me</span>' : ''}
        ${p.tempClosed ? '<span class="pill warn">Temporarily closed</span>' : ''}
      </div>
      <div class="d-toggles">
        <button class="tbtn ${u.priority ? 'on-pri' : ''}" data-act="pri">${icon('star', 16)} ${u.priority ? 'High priority' : 'Mark priority'}</button>
        <button class="tbtn ${!u.enabled ? 'on-off' : ''}" data-act="off">${icon(u.enabled ? 'eye' : 'eyeoff', 16)} ${u.enabled ? 'Enabled' : 'Eliminated'}</button>
      </div>
    </div>
    <div class="d-body">

      <section class="sec">
        <h4>Distance to park entrance <span class="right">PG → gate, real roads</span></h4>
        <div class="dist-grid">
          <div class="dist walk"><div class="lbl">${icon('walk', 15)} Walking</div>
            <div class="val">${walk ? fmtDur(walk.s) : '—'}</div><div class="sub">${walk ? fmtDist(walk.m) : 'not calculated'}</div>
            ${walk ? '<button data-act="route-walk">Show route</button>' : ''}</div>
          <div class="dist drive"><div class="lbl">${icon('car', 15)} Driving</div>
            <div class="val">${drive ? fmtDur(drive.s) : '—'}</div><div class="sub">${drive ? fmtDist(drive.m) : 'not calculated'}</div>
            ${drive ? '<button data-act="route-drive">Show route</button>' : ''}</div>
        </div>
        ${!walk ? '<div style="margin-top:10px"><button class="btn small primary" data-act="calc">Calculate directions</button></div>' : ''}
        <div class="d-note">${drive && drive.traffic ? 'Driving uses a weekday 9:30 AM traffic forecast.' : 'Driving time is typical, without live traffic.'} One-way streets are respected.</div>
      </section>

      <section class="sec">
        <h4>Google Maps <span class="right"><a href="${esc(mapsLink(p))}" target="_blank" rel="noopener">Open ${icon('external', 12)}</a></span></h4>
        ${g.rating
          ? `<div class="rate-big"><span class="num">${g.rating.toFixed(1)}</span><div><div class="stars">${stars}</div><div style="color:var(--muted);font-size:12px">${g.ratingCount || 0} Google reviews</div></div></div>`
          : (g.fetchedAt ? '<div style="color:var(--muted)">No Google rating yet.</div>' : '<div style="color:var(--muted)">Rating &amp; contacts not fetched yet.</div>')}
        <div class="d-actions" style="margin-top:10px">
          ${p.source === 'google' ? `<button class="btn small" data-act="enrich">${icon('refresh', 14)} ${g.fetchedAt ? 'Refresh' : 'Fetch'} rating &amp; contacts</button>
          <button class="btn small" data-act="reviews">${icon('chat', 14)} ${reviewsHTML ? 'Refresh' : 'Load'} reviews</button>` : ''}
        </div>
        ${reviewsHTML ? `<div style="margin-top:8px">${reviewsHTML}</div>` : ''}
      </section>

      <section class="sec">
        <h4>Rent per month <span class="right"><span class="saved" id="saved-rent">Saved ✓</span></span></h4>
        <div class="rent-table">
          <div></div><div class="h">Non-AC</div><div class="h">AC</div>
          ${rentRow('Single', 'private room', 'single', u)}
          ${rentRow('Twin', '2 sharing', 'twin', u)}
          ${rentRow('Triple', '3 sharing', 'triple', u)}
        </div>
        <div class="kv" style="margin-top:12px">
          <div class="field"><label>Security deposit</label><div class="money"><input class="in" type="number" min="0" step="500" data-bind="deposit" data-type="num" placeholder="—" value="${val(u.deposit)}"></div></div>
          <div class="field"><label>Maintenance / electricity</label><input class="in" data-bind="maintenance" placeholder="e.g. included / ₹500" value="${val(u.maintenance)}"></div>
          <div class="field"><label>Lock-in / notice</label><input class="in" data-bind="lockIn" placeholder="e.g. 3 months, 1 month notice" value="${val(u.lockIn)}"></div>
          <div class="field"><label>Available from</label><input class="in" type="date" data-bind="availableFrom" value="${val(u.availableFrom)}"></div>
        </div>
      </section>

      <section class="sec">
        <h4>Air-conditioning &amp; food</h4>
        <div class="field" style="margin-bottom:12px"><label>AC available?</label>
          <div class="seg">${[['yes', 'Yes'], ['no', 'No'], ['optional', 'Optional'], ['unknown', '?']].map(([v, l]) => `<button data-seg-user="ac" data-v="${v}" class="${u.ac === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="field"><label>Meals included</label>
          <div class="tags">${['breakfast', 'lunch', 'dinner'].map((m) => `<button class="tag meal ${u.food[m] ? 'on' : ''}" data-bool="food.${m}">${{ breakfast: '🍳', lunch: '🍛', dinner: '🍽' }[m]} ${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div></div>
      </section>

      <section class="sec">
        <h4>Amenities</h4>
        <div class="tags">${AMENITIES.map((a) => `<button class="tag ${u.amenities.includes(a) ? 'on' : ''}" data-amenity="${esc(a)}">${esc(a)}</button>`).join('')}</div>
      </section>

      <section class="sec">
        <h4>Contact</h4>
        ${g.phone ? `<div class="contact-row"><span class="ci">${icon('phone', 16)}</span><div class="cv"><a href="tel:${esc(g.intlPhone || g.phone)}">${esc(g.phone)}</a><small>From Google Maps</small></div></div>` : ''}
        ${g.website ? `<div class="contact-row"><span class="ci">${icon('globe', 16)}</span><div class="cv"><a href="${esc(g.website)}" target="_blank" rel="noopener">${esc(g.website.replace(/^https?:\/\/(www\.)?/, '').slice(0, 44))}</a><small>From Google Maps</small></div></div>` : ''}
        ${!g.phone && !g.website ? `<div style="color:var(--muted);font-size:12.5px;margin-bottom:8px">${g.fetchedAt ? 'Google has no phone or website for this listing.' : 'Fetch Google details to pull phone &amp; website.'}</div>` : ''}
        <div class="kv" style="margin-top:8px">
          <div class="field"><label>My phone / WhatsApp</label><input class="in" data-bind="phone" placeholder="Number you reached them on" value="${val(u.phone)}"></div>
          <div class="field"><label>Contact person</label><input class="in" data-bind="contactName" placeholder="Owner / warden" value="${val(u.contactName)}"></div>
          <div class="field"><label>Email</label><input class="in" type="email" data-bind="email" placeholder="Google doesn't list emails" value="${val(u.email)}"></div>
          <div class="field"><label>Website / listing</label><input class="in" data-bind="website" placeholder="https://…" value="${val(u.website)}"></div>
        </div>
      </section>

      <section class="sec">
        <h4>My tracking</h4>
        <div class="kv">
          <div class="field"><label>Status</label><select class="in" data-bind="status">${STATUSES.map(([v, l]) => `<option value="${v}" ${u.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field"><label>Visit date</label><input class="in" type="date" data-bind="visitDate" value="${val(u.visitDate)}"></div>
        </div>
        <div class="field" style="margin-top:12px"><label>My rating after visiting</label>
          <div class="my-stars">${[1, 2, 3, 4, 5].map((n) => `<button data-my="${n}" class="${u.myRating >= n ? 'on' : ''}" title="${n}">${icon('star', 22)}</button>`).join('')}</div></div>
      </section>

      <section class="sec">
        <h4>My notes <span class="right"><span class="saved" id="saved-notes">Saved ✓</span></span></h4>
        <div class="field"><textarea data-bind="notes" placeholder="Smells, noise, owner vibes, what the warden said, questions to ask…">${esc(u.notes)}</textarea></div>
      </section>

      <section class="sec">
        <h4>Actions</h4>
        <div class="d-actions">
          <a class="btn small" href="${esc(mapsLink(p))}" target="_blank" rel="noopener">${icon('pin', 14)} Google Maps</a>
          <a class="btn small" href="${esc(dirLink(p, 'walking'))}" target="_blank" rel="noopener">${icon('walk', 14)} Walk directions</a>
          <a class="btn small" href="https://wa.me/?text=${encodeURIComponent(`${p.name} — ${walk ? fmtDur(walk.s) + ' walk' : ''} to ${st.park.company} (${st.park.name}). ${mapsLink(p)}`)}" target="_blank" rel="noopener">${icon('share', 14)} Share</a>
          ${p.source === 'manual' ? `<button class="btn small danger" data-act="remove">${icon('trash', 14)} Delete</button>` : ''}
          ${t === 'match' && p.tier === 'reject' ? '' : ''}
        </div>
      </section>

      <section class="sec why">
        <h4>Why it was flagged</h4>
        ${(p.reasons || []).map((r) => `<code>${esc(r)}</code>`).join(' ') || 'Added manually.'}
        ${p.foundBy && p.foundBy.length ? `<div style="margin-top:8px">Found by: ${Array.from(new Set(p.foundBy)).slice(0, 8).map((q) => `<code>${esc(q)}</code>`).join(' ')}</div>` : ''}
        ${p.primaryTypeLabel ? `<div style="margin-top:8px">Google category: <code>${esc(p.primaryTypeLabel)}</code></div>` : ''}
      </section>
    </div>`;
  }

  function renderDetail() {
    if (!detailId) return;
    const p = st.places[detailId];
    if (!p) return closeDetail();
    const el = $('#detail');
    const body = $('.d-body', el);
    const top = body ? body.scrollTop : 0;
    el.innerHTML = detailHTML(p, store.getUser(detailId));
    PGF.hydrateIcons(el);
    const nb = $('.d-body', el); if (nb) nb.scrollTop = top;
  }

  const flashSaved = U.debounce((id) => { const e = document.getElementById(id); if (e) { e.classList.add('show'); setTimeout(() => e.classList.remove('show'), 1100); } }, 250);

  function onDetailInput(e) {
    const t = e.target.closest('[data-bind]');
    if (!t || !detailId) return;
    let v = t.value;
    if (t.dataset.type === 'num') v = v === '' ? '' : Number(v);
    typing = true;
    store.setUserPath(detailId, t.dataset.bind, v);
    typing = false;
    flashSaved(t.dataset.bind === 'notes' ? 'saved-notes' : t.dataset.bind.startsWith('pricing') ? 'saved-rent' : '');
  }

  async function onDetailClick(e) {
    const id = detailId; if (!id) return;
    const p = st.places[id];
    const u = store.getUser(id);
    const act = e.target.closest('[data-act]');
    if (act) {
      const a = act.dataset.act;
      if (a === 'close') return closeDetail();
      if (a === 'pri') return store.setUser(id, { priority: !u.priority });
      if (a === 'off') return store.setUser(id, { enabled: !u.enabled });
      if (a === 'calc') return runRoutes([id], true);
      if (a === 'enrich') return doEnrich([id], act);
      if (a === 'reviews') {
        act.disabled = true; act.textContent = 'Loading…';
        try { await PGF.google.loadReviews(id); } catch (err) { toast('Could not load reviews: ' + (err.message || err), 'error'); }
        return renderDetail();
      }
      if (a === 'route-walk' || a === 'route-drive') {
        const mode = a === 'route-walk' ? 'WALK' : 'DRIVE';
        act.textContent = '…';
        try {
          const r = await PGF.routes.route({ lat: p.lat, lng: p.lng }, st.park.entrance, mode, { traffic: st.settings.driveTraffic });
          PGF.map.showRoute(r.path, mode);
        } catch (err) { toast('Route failed: ' + err.message, 'error'); }
        act.textContent = 'Show route';
        return;
      }
      if (a === 'remove') { if (await confirmBox('Delete this place?', 'This removes your manually added entry and its notes.', 'Delete', true)) { store.removePlace(id); closeDetail(); } return; }
    }
    const seg = e.target.closest('[data-seg-user]');
    if (seg) return store.setUser(id, { [seg.dataset.segUser]: seg.dataset.v });
    const bool = e.target.closest('[data-bool]');
    if (bool) { const [a, b] = bool.dataset.bool.split('.'); return store.setUser(id, { [a]: { [b]: !u[a][b] } }); }
    const am = e.target.closest('[data-amenity]');
    if (am) { const s = new Set(u.amenities); const k = am.dataset.amenity; s.has(k) ? s.delete(k) : s.add(k); return store.setUser(id, { amenities: Array.from(s) }); }
    const my = e.target.closest('[data-my]');
    if (my) { const n = Number(my.dataset.my); return store.setUser(id, { myRating: u.myRating === n ? 0 : n }); }
  }

  /* ======================== data actions ======================== */
  async function doEnrich(ids, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Fetching…'; }
    try {
      if (ids.length === 1) { await PGF.google.enrich(ids[0]); }
      else {
        const dock = openDock('Fetching ratings & contacts');
        await PGF.google.enrichMany(ids, (d, n, f) => dock.set(d / n, `${d} / ${n} places${f ? ` · ${f} failed` : ''}`));
        dock.done(`Updated ${ids.length} places.`);
      }
    } catch (e) { toast('Could not fetch details: ' + (e.message || e), 'error'); }
    if (detailId) renderDetail();
  }

  async function runRoutes(ids, force) {
    const todo = ids.filter((id) => st.places[id] && (force || !st.places[id].walk));
    if (!todo.length) return toast('All directions are already calculated.', 'ok');
    const dock = ids.length > 1 ? openDock('Calculating walking & driving directions') : null;
    try {
      let done = 0;
      for (let i = 0; i < todo.length; i += 100) {
        const chunk = todo.slice(i, i + 100);
        await PGF.routes.computeFor(chunk);
        done += chunk.length;
        dock && dock.set(done / todo.length, `${done} / ${todo.length} places`);
      }
      dock ? dock.done(`Directions ready for ${todo.length} places.`) : toast('Directions calculated.', 'ok');
    } catch (e) {
      dock && dock.close();
      toast(String(e.message || e).slice(0, 220), 'error', 8000);
    }
    if (detailId) renderDetail();
  }

  /* ======================== scan flow ======================== */
  function openScan() {
    if (busy) return toast('A scan is already running.');
    const s = st.settings;
    let radius = s.radiusKm, depth = s.depth;
    const m = modal(`
      <div class="m-head"><div><h3>Scan the area</h3><p>Sweeps the circle around the park cell by cell, and keeps splitting any cell Google reports as “full”, so nothing hides behind the 20-result cap.</p></div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="m-body">
        <div class="field"><label>Search radius from the park centre: <b id="rad-v">${radius} km</b></label><input type="range" id="rad" min="1" max="5" step="0.5" value="${radius}"></div>
        <div><div class="field"><label>Thoroughness</label></div><div class="opt-grid" id="depths"></div></div>
        <div class="kv">
          <div class="field"><label>Hard cap on API calls</label><input class="in" id="cap" type="number" min="100" step="100" value="${s.maxCalls}"></div>
          <div class="field"><label>After scanning</label>
            <label class="toggle"><input type="checkbox" id="a-routes" ${s.autoRoutes ? 'checked' : ''}> Calculate walking &amp; driving directions</label>
            <label class="toggle"><input type="checkbox" id="a-enrich" ${s.autoEnrich ? 'checked' : ''}> Fetch ratings, phone &amp; website</label></div>
        </div>
        <div class="note info">Google gives each billing account a free monthly allowance per API product (currently 5,000 Text Search Pro calls). A Standard scan normally fits inside it, but check your billing page — the cap above stops the scan before it can run away.</div>
      </div>
      <div class="m-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="go">${icon('radar')} Start scan</button></div>`, { cls: '' });

    const renderDepths = () => {
      m.$('#depths').innerHTML = Object.entries(PGF.Scanner.DEPTHS).map(([k, d]) => {
        const e = PGF.Scanner.estimate(st.park.center, radius * 1000, k);
        const sub = { quick: 'Core keywords only', standard: 'Recommended — boys/girls/dorm/co-living variants', exhaustive: 'Every synonym; slowest' }[k];
        return `<button class="opt ${depth === k ? 'on' : ''}" data-d="${k}"><b>${d.label}</b><span>${sub}</span><em>${d.text.length + 1} searches/cell · ~${e.typical.toLocaleString()} calls</em></button>`;
      }).join('');
    };
    renderDepths();
    m.$('#depths').onclick = (e) => { const b = e.target.closest('[data-d]'); if (b) { depth = b.dataset.d; renderDepths(); } };
    m.$('#rad').oninput = (e) => { radius = Number(e.target.value); m.$('#rad-v').textContent = radius + ' km'; renderDepths(); };
    m.$('#go').onclick = () => {
      const cfg = { radiusKm: radius, depth, maxCalls: Number(m.$('#cap').value) || 3000, autoRoutes: m.$('#a-routes').checked, autoEnrich: m.$('#a-enrich').checked };
      store.setSettings(cfg);
      m.close();
      startScan(cfg);
    };
  }

  function openDock(title) {
    let dock = $('#dock');
    if (dock) dock.remove();
    dock = document.createElement('div');
    dock.id = 'dock';
    dock.className = 'dock';
    dock.innerHTML = `<div class="dock-head"><b id="dock-title">${esc(title)}</b><span id="dock-sub"></span></div><div class="progress"><i id="dock-bar"></i></div><div id="dock-body"></div><div class="dock-foot" id="dock-foot"></div>`;
    $('.mapwrap').appendChild(dock);
    return {
      el: dock,
      title: (t) => ($('#dock-title').textContent = t),
      set: (frac, sub) => { $('#dock-bar').style.width = Math.max(2, Math.min(100, frac * 100)) + '%'; $('#dock-sub').textContent = sub || ''; },
      body: (html) => ($('#dock-body').innerHTML = html),
      foot: (html) => ($('#dock-foot').innerHTML = html),
      done: (msg) => { $('#dock-bar').style.width = '100%'; $('#dock-sub').textContent = msg; setTimeout(() => dock.remove(), 2600); },
      close: () => dock.remove(),
    };
  }

  async function startScan(cfg) {
    busy = true;
    const center = st.park.center;
    const dock = openDock('Scanning for PGs, hostels & co-living…');
    dock.foot(`<button class="btn small" id="scan-cancel">Stop scan</button>`);
    $('#scan-cancel').onclick = () => { scanner && scanner.cancel(); };
    const t0 = Date.now();
    const est = PGF.Scanner.estimate(center, cfg.radiusKm * 1000, cfg.depth);
    const renderStats = (s, q = 0) => {
      const frac = s.jobsDone / Math.max(1, s.jobsDone + q);
      dock.set(frac, `${s.jobsDone.toLocaleString()} searches · ${q.toLocaleString()} queued`);
      dock.body(`<div class="stat-grid">
        <div class="stat"><b>${s.matched}</b><span>PGs / hostels</span></div>
        <div class="stat"><b>${s.possible}</b><span>possible</span></div>
        <div class="stat"><b>${s.splits}</b><span>cells split finer</span></div>
        <div class="stat"><b>${s.calls}</b><span>API calls</span></div></div>`);
    };
    scanner = new PGF.Scanner({
      center, radiusM: cfg.radiusKm * 1000, depth: cfg.depth, maxCalls: cfg.maxCalls,
      hooks: {
        onPlaces: (fresh) => store.upsertPlaces(fresh),
        onProgress: renderStats,
        onFatal: (msg) => {
          banner('Google API error — ' + msg.slice(0, 160), 'error');
          toast('Scan stopped: ' + msg.slice(0, 200) + '  → Enable “Places API (New)” + billing, and check the key restrictions.', 'error', 12000);
        },
      },
    });
    let result;
    try { result = await scanner.run(); }
    catch (e) { toast('Scan failed: ' + (e.message || e), 'error', 9000); busy = false; dock.close(); return; }
    const sc = scanner; scanner = null;
    store.setCoverage(result.coverage);
    store.setLastScan({ at: Date.now(), radiusKm: cfg.radiusKm, depth: cfg.depth, stats: result.stats, ms: Date.now() - t0 });
    PGF.map.drawScanRadius(); PGF.map.drawRings();
    PGF.map.fitScan();

    const flagged = Object.values(st.places).filter((p) => store.isFlagged(p)).map((p) => p.id);
    const s = result.stats;
    dock.title(sc.cancelled && !sc.fatal ? 'Scan stopped' : s.capped ? 'Scan hit the call cap' : 'Scan complete');

    if (cfg.autoRoutes && flagged.length && !sc.fatal) {
      dock.title('Calculating walking & driving directions…');
      try {
        const todo = flagged.filter((id) => !st.places[id].walk);
        for (let i = 0; i < todo.length; i += 100) { await PGF.routes.computeFor(todo.slice(i, i + 100)); dock.set((i + 100) / Math.max(todo.length, 1), `directions ${Math.min(i + 100, todo.length)} / ${todo.length}`); }
      } catch (e) { toast('Directions failed: ' + String(e.message || e).slice(0, 200) + ' — enable “Routes API” and retry via the Directions button.', 'error', 10000); }
    }
    if (cfg.autoEnrich && flagged.length && !sc.fatal) {
      dock.title('Fetching ratings, phone numbers & websites…');
      await PGF.google.enrichMany(flagged.filter((id) => !(st.places[id].google && st.places[id].google.fetchedAt)), (d, n, f) => dock.set(d / n, `${d} / ${n} places${f ? ` · ${f} failed` : ''}`));
    }
    busy = false;
    const c = store.counts();
    dock.title(s.capped ? 'Call cap reached — results so far saved' : 'Done');
    dock.set(1, `${Math.round((Date.now() - t0) / 1000)}s · ${s.calls} API calls`);
    dock.body(`<div class="stat-grid">
        <div class="stat"><b>${c.match}</b><span>PGs / hostels / co-living</span></div>
        <div class="stat"><b>${c.possible}</b><span>possible matches</span></div>
        <div class="stat"><b>${c.women}</b><span>women-only (greyed)</span></div>
        <div class="stat"><b>${c.rejected}</b><span>borderline to review</span></div></div>
      ${s.saturated ? `<div class="note" style="margin-top:10px">${s.saturated} very dense spots were still “full” at the finest zoom — re-run with Exhaustive for those.</div>` : ''}`);
    dock.foot(`${c.rejected ? '<button class="btn small" id="dock-rej">Review borderline</button>' : ''}<button class="btn small primary" id="dock-ok">Close</button>`);
    const ok = $('#dock-ok'); if (ok) ok.onclick = () => dock.close();
    const rj = $('#dock-rej'); if (rj) rj.onclick = () => { dock.close(); openRejected(); };
    PGF.map.fitPlaces(flagged);
    renderAll();
  }

  /* ======================== review rejected ======================== */
  function openRejected() {
    const rejects = Object.values(st.places).filter((p) => store.effTier(p) === 'reject' && !p.closed).sort((a, b) => b.score - a.score);
    const dropped = st.lastScan && st.lastScan.stats ? st.lastScan.stats.dropped : 0;
    const m = modal(`
      <div class="m-head"><div><h3>Borderline candidates</h3><p>These came back from Google with a weak signal but didn't look like a PG. Promote anything that is — nothing is hidden from you. ${dropped ? `${dropped} clearly unrelated results (shops, restaurants…) were discarded.` : ''}</p></div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="m-body" id="rej-list"></div>
      <div class="m-foot"><button class="btn primary" data-close>Done</button></div>`, { cls: 'wide' });
    const render = () => {
      const list = Object.values(st.places).filter((p) => store.effTier(p) === 'reject' && !p.closed).sort((a, b) => b.score - a.score);
      m.$('#rej-list').innerHTML = list.length ? list.map((p) => `<div class="rej-row"><div class="grow"><b>${esc(p.name)}</b><small>${esc(p.primaryTypeLabel || p.primaryType || '—')} · ${esc(shortAddr(p.address))} · score ${p.score}</small></div>
        <a class="btn small" href="${esc(mapsLink(p))}" target="_blank" rel="noopener">${icon('external', 13)} Map</a>
        <button class="btn small primary" data-promote="${esc(p.id)}">It's a PG — add</button></div>`).join('') : '<div class="empty"><div class="big">✅</div><h3>Nothing left to review</h3></div>';
    };
    render();
    m.$('#rej-list').onclick = async (e) => {
      const b = e.target.closest('[data-promote]'); if (!b) return;
      const id = b.dataset.promote;
      store.setUser(id, { forced: true });
      runRoutes([id], false);
      render();
    };
  }

  /* ======================== manual add ======================== */
  async function addManual() {
    banner('Click the map where the place is  ·  Esc to cancel');
    const pt = await PGF.map.pickPoint();
    banner(null);
    const m = modal(`<div class="m-head"><div><h3>Add a place</h3><p>For PGs that aren't on Google Maps (found on a flyer, a friend, a broker…).</p></div></div>
      <div class="m-body"><div class="field"><label>Name</label><input class="in" id="mn" placeholder="e.g. Sri Sai Residency PG" autofocus></div>
      <div class="field"><label>Address / landmark</label><input class="in" id="ma" placeholder="Optional"></div></div>
      <div class="m-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ok">Add</button></div>`, { cls: 'narrow' });
    m.$('#ok').onclick = () => {
      const name = m.$('#mn').value.trim(); if (!name) return;
      const c = PGF.classifier.classify({ name });
      const id = U.uid();
      store.upsertPlaces([{ id, name, lat: pt.lat, lng: pt.lng, types: [], address: m.$('#ma').value.trim(), source: 'manual', tier: 'match', score: 9, reasons: [], gender: c.gender, kind: c.kind === 'Stay' ? 'PG' : c.kind, straightM: Math.round(U.haversine(st.park.center, pt)), foundBy: [] }]);
      m.close(); openDetail(id); runRoutes([id], true);
    };
  }

  /* ======================== compare ======================== */
  function openCompare() {
    const rows = st.compare.map((id) => ({ p: st.places[id], u: store.getUser(id) })).filter((x) => x.p);
    if (rows.length < 2) return;
    const bestMin = (vals, lowest = true) => { const n = vals.filter((v) => v != null && !isNaN(v)); if (!n.length) return null; return lowest ? Math.min(...n) : Math.max(...n); };
    const best = {
      walk: bestMin(rows.map((r) => r.p.walk && r.p.walk.s)), drive: bestMin(rows.map((r) => r.p.drive && r.p.drive.s)),
      rating: bestMin(rows.map((r) => r.p.google && r.p.google.rating), false), rent: bestMin(rows.map((r) => store.minRent(r.u))),
    };
    const cell = (v, b, txt) => `<td class="${v != null && v === b ? 'best' : ''}">${txt}</td>`;
    const R = (label, fn) => `<tr><th>${label}</th>${rows.map(fn).join('')}</tr>`;
    const m = modal(`<div class="m-head"><div><h3>Compare</h3><p>Green marks the best value in each row.</p></div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="m-body" style="overflow:auto"><table class="cmp-table"><thead><tr><th></th>${rows.map((r) => `<td>${esc(r.p.name)}<div class="why">${esc(r.p.kind)}${r.p.gender !== 'unspecified' ? ' · ' + genderLabel[r.p.gender] : ''}</div></td>`).join('')}</tr></thead><tbody>
        ${R('Walk', (r) => cell(r.p.walk && r.p.walk.s, best.walk, r.p.walk ? `${fmtDur(r.p.walk.s)} · ${fmtDist(r.p.walk.m)}` : '—'))}
        ${R('Drive', (r) => cell(r.p.drive && r.p.drive.s, best.drive, r.p.drive ? `${fmtDur(r.p.drive.s)} · ${fmtDist(r.p.drive.m)}` : '—'))}
        ${R('Google rating', (r) => cell(r.p.google && r.p.google.rating, best.rating, r.p.google && r.p.google.rating ? `★ ${r.p.google.rating.toFixed(1)} (${r.p.google.ratingCount})` : '—'))}
        ${R('Single (non-AC / AC)', (r) => `<td>${fmtRupee(r.u.pricing.single.nonAc)} / ${fmtRupee(r.u.pricing.single.ac)}</td>`)}
        ${R('Twin (non-AC / AC)', (r) => `<td>${fmtRupee(r.u.pricing.twin.nonAc)} / ${fmtRupee(r.u.pricing.twin.ac)}</td>`)}
        ${R('Lowest rent', (r) => cell(store.minRent(r.u), best.rent, fmtRupee(store.minRent(r.u))))}
        ${R('Deposit', (r) => `<td>${fmtRupee(r.u.deposit)}</td>`)}
        ${R('AC', (r) => `<td>${{ yes: 'Yes', no: 'No', optional: 'Optional', unknown: '?' }[r.u.ac]}</td>`)}
        ${R('Meals', (r) => `<td>${['breakfast', 'lunch', 'dinner'].filter((x) => r.u.food[x]).join(', ') || '—'}</td>`)}
        ${R('Amenities', (r) => `<td>${esc(r.u.amenities.join(', ') || '—')}</td>`)}
        ${R('Phone', (r) => `<td>${esc(r.u.phone || (r.p.google && r.p.google.phone) || '—')}</td>`)}
        ${R('My rating', (r) => `<td>${r.u.myRating ? '★'.repeat(r.u.myRating) : '—'}</td>`)}
        ${R('Notes', (r) => `<td style="white-space:pre-wrap">${esc(r.u.notes || '—')}</td>`)}
      </tbody></table></div><div class="m-foot"><button class="btn primary" data-close>Close</button></div>`, { cls: 'wide' });
  }

  /* ======================== settings & setup ======================== */
  function setupSteps() {
    return `<ol class="steps">
      <li>Open <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud Console</a>, create a project and <b>turn on billing</b> (needed even for the free allowance).</li>
      <li>Enable three APIs: <a href="https://console.cloud.google.com/apis/library/maps-backend.googleapis.com" target="_blank" rel="noopener"><code>Maps JavaScript API</code></a>, <a href="https://console.cloud.google.com/apis/library/places.googleapis.com" target="_blank" rel="noopener"><code>Places API (New)</code></a> and <a href="https://console.cloud.google.com/apis/library/routes.googleapis.com" target="_blank" rel="noopener"><code>Routes API</code></a>.</li>
      <li>Go to <i>APIs &amp; Services → Credentials → Create credentials → API key</i>. Restrict it to those three APIs, and under <i>Websites</i> allow <code>http://localhost:8080/*</code> (or leave unrestricted while testing from a double-clicked file).</li>
      <li>Paste the key below.</li></ol>`;
  }

  function openSetup(first) {
    const m = modal(`
      <div class="m-head"><div><h3>${first ? 'Welcome to StayRadar 👋' : 'Google Maps API key'}</h3><p>This app talks to Google Maps directly from your browser. Your key never leaves your computer.</p></div>${first ? '' : `<button class="icon-btn" data-close>${icon('x')}</button>`}</div>
      <div class="m-body">${setupSteps()}
        <div class="field"><label>API key</label><input class="in" id="key" placeholder="AIza…" value="${esc(st.settings.apiKey)}" spellcheck="false" autocomplete="off"></div>
      </div>
      <div class="m-foot">${first ? '' : '<button class="btn" data-close>Cancel</button>'}<button class="btn primary" id="save">Save &amp; launch</button></div>`, { closable: !first });
    m.$('#save').onclick = () => {
      const key = m.$('#key').value.trim();
      if (!/^AIza[0-9A-Za-z_\-]{20,}$/.test(key)) return toast('That doesn\'t look like a Google API key (it starts with “AIza”).', 'warn');
      store.setSettings({ apiKey: key });
      setTimeout(() => location.reload(), 150);
    };
  }

  function openSettings() {
    const s = st.settings;
    const m = modal(`
      <div class="m-head"><div><h3>Settings</h3></div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="m-body">
        <div class="field"><label>Google Maps API key</label><div style="display:flex;gap:8px"><input class="in" id="s-key" type="password" value="${esc(s.apiKey)}" spellcheck="false"><button class="btn" id="s-show">Show</button></div></div>
        <div class="field"><label>Map ID (optional — for your own Cloud map style)</label><input class="in" id="s-mapid" value="${esc(s.mapId)}"></div>
        <label class="toggle"><input type="checkbox" id="s-traffic" ${s.driveTraffic ? 'checked' : ''}> Driving time = weekday 9:30 AM traffic forecast (instead of typical, no traffic)</label>
        <label class="toggle"><input type="checkbox" id="s-routes" ${s.autoRoutes ? 'checked' : ''}> Calculate directions automatically after a scan</label>
        <label class="toggle"><input type="checkbox" id="s-enrich" ${s.autoEnrich ? 'checked' : ''}> Fetch ratings, phone &amp; website automatically after a scan</label>
        <div class="note">Your rents, notes and flags are stored in this browser (localStorage). Use <b>Backup (JSON)</b> in the ⋯ menu to keep a copy.</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn danger" id="s-clear">Clear scan results (keep my notes)</button><button class="btn danger" id="s-reset">Reset everything</button></div>
      </div>
      <div class="m-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="s-save">Save</button></div>`);
    m.$('#s-show').onclick = () => { const i = m.$('#s-key'); i.type = i.type === 'password' ? 'text' : 'password'; };
    m.$('#s-save').onclick = () => {
      const keyChanged = m.$('#s-key').value.trim() !== s.apiKey || m.$('#s-mapid').value.trim() !== s.mapId;
      const trafficChanged = m.$('#s-traffic').checked !== s.driveTraffic;
      store.setSettings({ apiKey: m.$('#s-key').value.trim(), mapId: m.$('#s-mapid').value.trim() || 'DEMO_MAP_ID', driveTraffic: m.$('#s-traffic').checked, autoRoutes: m.$('#s-routes').checked, autoEnrich: m.$('#s-enrich').checked });
      m.close();
      if (keyChanged) setTimeout(() => location.reload(), 150);
      else if (trafficChanged) toast('Driving basis changed — press “Directions” to recalculate.', 'ok');
    };
    m.$('#s-clear').onclick = async () => { if (await confirmBox('Clear scan results?', 'Found places and routes are removed. Your notes/rents stay and re-attach if the same places are found again.', 'Clear', true)) { store.clearScan(); m.close(); closeDetail(); renderAll(); } };
    m.$('#s-reset').onclick = async () => { if (await confirmBox('Reset everything?', 'Deletes ALL data including notes, rents and your API key from this browser.', 'Delete everything', true)) store.clearEverything(); };
  }

  function openHelp() {
    modal(`<div class="m-head"><div><h3>Shortcuts &amp; tips</h3></div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="m-body">
        <div class="kv" style="gap:8px 24px"><span><kbd>/</kbd> search</span><span><kbd>Esc</kbd> close panel</span><span><kbd>J</kbd> / <kbd>K</kbd> next / previous</span><span><kbd>P</kbd> toggle priority</span><span><kbd>E</kbd> eliminate / restore</span><span><kbd>C</kbd> add to compare</span></div>
        <div class="note info"><b>Boundary &amp; entrance:</b> the campus outline and gate start from approximate coordinates, refined from Google on first run. Use the ✎ button on the map to drag the corners and the green gate to the exact entrance you use — all walking/driving distances are measured to that gate.</div>
        <div class="note info"><b>Dots colour</b> = walking time to the gate. <b>Grey</b> = women-only. <b>Dashed ring</b> = possible match. <b>Star</b> = your priority.</div>
        <div class="note info"><b>Directions</b> are PG → gate along real roads and footpaths from Google's Routes API, so one-way streets and Whitefield's main roads are accounted for.</div>
      </div><div class="m-foot"><button class="btn primary" data-close>Got it</button></div>`, { cls: 'narrow' });
  }

  /* ======================== export / import ======================== */
  function exportCSV() {
    const rows = Object.values(st.places).filter(store.isFlagged);
    const head = ['Name', 'Type', 'For', 'Match', 'Status', 'Priority', 'Enabled', 'Walk min', 'Walk km', 'Drive min', 'Drive km', 'Google rating', 'Reviews', 'Single non-AC', 'Single AC', 'Twin non-AC', 'Twin AC', 'Triple non-AC', 'Triple AC', 'Deposit', 'AC', 'Breakfast', 'Lunch', 'Dinner', 'Amenities', 'Phone (Google)', 'Phone (mine)', 'Email', 'Website', 'Contact person', 'My rating', 'Visit date', 'Address', 'Maps link', 'Notes'];
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = [head.map(q).join(',')];
    for (const p of rows) {
      const u = store.getUser(p.id), g = p.google || {};
      lines.push([p.name, p.kind, p.gender, store.effTier(p), u.status, u.priority ? 'yes' : '', u.enabled ? 'yes' : 'eliminated',
        p.walk ? (p.walk.s / 60).toFixed(0) : '', p.walk ? (p.walk.m / 1000).toFixed(2) : '', p.drive ? (p.drive.s / 60).toFixed(0) : '', p.drive ? (p.drive.m / 1000).toFixed(2) : '',
        g.rating ?? '', g.ratingCount ?? '', u.pricing.single.nonAc, u.pricing.single.ac, u.pricing.twin.nonAc, u.pricing.twin.ac, u.pricing.triple.nonAc, u.pricing.triple.ac, u.deposit,
        u.ac, u.food.breakfast ? 'yes' : '', u.food.lunch ? 'yes' : '', u.food.dinner ? 'yes' : '', u.amenities.join('; '), g.phone || '', u.phone, u.email, g.website || u.website, u.contactName, u.myRating || '', u.visitDate, p.address, mapsLink(p), u.notes].map(q).join(','));
    }
    U.download('stayradar-shortlist.csv', '﻿' + lines.join('\n'), 'text/csv;charset=utf-8');
  }

  /* ======================== park editing ======================== */
  function startEditPark() {
    if (PGF.map.editing) return;
    closeDetail();
    PGF.map.startEdit();
    $('#edit-bar').hidden = false;
    $('#c-edit').classList.add('active');
    PGF.map.fitPark();
  }
  function endEditPark(save) {
    PGF.map.finishEdit(save);
    $('#edit-bar').hidden = true;
    $('#c-edit').classList.remove('active');
  }
  async function onParkChanged() {
    for (const p of Object.values(st.places)) p.straightM = Math.round(U.haversine(st.park.entrance, p));
    store.touchPlaces();
    const ids = Object.values(st.places).filter((p) => store.isFlagged(p)).map((p) => p.id);
    if (ids.length) { toast('Entrance updated — recalculating directions…'); await runRoutes(ids, true); }
    else toast('Campus saved.', 'ok');
  }

  /* ======================== render orchestration ======================== */
  let raf = 0;
  function renderAll() {
    renderTop(); renderSideHead(); renderList();
    PGF.map.syncMarkers();
  }
  function scheduleRender(kind) {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; renderAll(); });
  }

  function navigate(dir) {
    const items = store.visible();
    if (!items.length) return;
    const i = items.findIndex((x) => x.p.id === detailId);
    const next = items[Math.max(0, Math.min(items.length - 1, i + dir))] || items[0];
    openDetail(next.p.id);
  }

  /* ======================== init ======================== */
  function init() {
    PGF.hydrateIcons();
    renderAll();

    store.subscribe((kind, payload) => {
      scheduleRender(kind);
      if (kind === 'park') return;
      if (detailId && !typing && ['user', 'place', 'places', 'scan'].includes(kind)) renderDetail();
    });

    PGF.map.on('select', (id) => openDetail(id));
    PGF.map.on('mapclick', () => { /* keep panel open on map click */ });
    PGF.map.on('parkchanged', onParkChanged);

    // ---- top bar
    $('#btn-scan').onclick = openScan;
    $('#btn-routes').onclick = () => runRoutes(Object.values(st.places).filter(store.isFlagged).map((p) => p.id), true);
    $('#q').value = st.filters.q;
    $('#q').addEventListener('input', U.debounce((e) => store.setFilters({ q: e.target.value.trim() }), 120));
    $('#btn-menu').onclick = (e) => { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; };
    document.addEventListener('click', (e) => { if (!e.target.closest('.menu-wrap')) $('#menu').hidden = true; });
    $('#menu').onclick = (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      $('#menu').hidden = true;
      ({
        rejected: openRejected, add: addManual, csv: exportCSV, settings: openSettings, help: openHelp,
        enrich: () => doEnrich(Object.values(st.places).filter(store.isFlagged).map((p) => p.id)),
        export: () => U.download('stayradar-backup.json', store.exportAll()),
        import: () => $('#file-import').click(),
      })[b.dataset.act]();
    };
    $('#file-import').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { store.importAll(await f.text()); toast('Backup restored.', 'ok'); renderAll(); PGF.map.refreshAll(); } catch (err) { toast(err.message, 'error'); }
      e.target.value = '';
    };

    // ---- sidebar
    $('#side-head').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-chip]'); if (chip) return store.setFilters({ chip: chip.dataset.chip });
      if (e.target.closest('#btn-filters')) { view.filtersOpen = !view.filtersOpen; return renderSideHead(); }
      const seg = e.target.closest('[data-seg]'); if (seg) return store.setFilters({ [seg.dataset.seg]: seg.dataset.v });
      const meal = e.target.closest('[data-meal]'); if (meal) return store.setFilters({ meals: Object.assign({}, st.filters.meals, { [meal.dataset.meal]: !st.filters.meals[meal.dataset.meal] }) });
      if (e.target.closest('#f-reset')) return store.resetFilters();
    });
    $('#side-head').addEventListener('input', (e) => {
      const r = e.target.closest('[data-range]');
      if (r) { store.setFilters({ [r.dataset.range]: Number(r.value) }); }
    });
    $('#side-head').addEventListener('change', (e) => {
      if (e.target.id === 'sort') store.setFilters({ sort: e.target.value });
      const fl = e.target.closest('[data-flag]'); if (fl) store.setFilters({ [fl.dataset.flag]: fl.checked });
    });

    $('#list').addEventListener('click', (e) => {
      if (e.target.id === 'f-reset2') return store.resetFilters();
      if (e.target.closest('#empty-scan')) return openScan();
      const card = e.target.closest('.card'); if (!card) return;
      const id = card.dataset.id;
      const act = e.target.closest('[data-act]');
      if (act) { const u = store.getUser(id); return act.dataset.act === 'pri' ? store.setUser(id, { priority: !u.priority }) : store.setUser(id, { enabled: !u.enabled }); }
      if (e.target.closest('[data-cmp]')) {
        const c = st.compare; const i = c.indexOf(id);
        if (i >= 0) c.splice(i, 1); else if (c.length < 4) c.push(id); else { toast('You can compare up to 4 places.'); e.target.checked = false; }
        return renderCompareBar();
      }
      openDetail(id);
    });
    let hovCard = null;
    $('#list').addEventListener('mouseover', (e) => { const c = e.target.closest('.card'); if (c && c !== hovCard) { if (hovCard) PGF.map.hover(hovCard.dataset.id, false); hovCard = c; PGF.map.hover(c.dataset.id, true); } });
    $('#list').addEventListener('mouseleave', () => { if (hovCard) { PGF.map.hover(hovCard.dataset.id, false); hovCard = null; } });
    $('#compare-bar').addEventListener('click', (e) => {
      if (e.target.closest('#cmp-clear')) { st.compare.length = 0; renderList(); }
      if (e.target.closest('#cmp-go')) openCompare();
    });

    // ---- detail
    const det = $('#detail');
    det.addEventListener('click', onDetailClick);
    det.addEventListener('input', onDetailInput);
    det.addEventListener('change', onDetailInput);

    // ---- map controls
    let sat = false;
    $('#c-zoom-in').onclick = () => PGF.map.zoomBy(1);
    $('#c-zoom-out').onclick = () => PGF.map.zoomBy(-1);
    $('#c-park').onclick = () => PGF.map.fitPark();
    $('#c-fit').onclick = () => PGF.map.fitScan();
    $('#c-sat').onclick = (e) => { sat = !sat; PGF.map.setSatellite(sat); e.currentTarget.classList.toggle('active', sat); };
    $('#c-rings').onclick = (e) => { const on = !e.currentTarget.classList.contains('active'); e.currentTarget.classList.toggle('active', on); PGF.map.toggleRings(on); };
    $('#c-cov').onclick = (e) => { const on = !e.currentTarget.classList.contains('active'); e.currentTarget.classList.toggle('active', on); PGF.map.showCoverage(on); if (on && !st.coverage.length) toast('Run a scan first to see which areas were covered.'); };
    $('#c-edit').onclick = () => (PGF.map.editing ? endEditPark(false) : startEditPark());
    $('#edit-save').onclick = () => endEditPark(true);
    $('#edit-cancel').onclick = () => endEditPark(false);
    $('#edit-google').onclick = async () => {
      try { store.setPark({ calibrated: false }); const ok = await PGF.google.calibratePark(); PGF.map.drawPark(); PGF.map.startEdit(); toast(ok ? 'Re-fitted from Google. Drag the gate to the exact entrance.' : 'Google did not return a better match.', ok ? 'ok' : 'warn'); }
      catch (e) { toast('Could not reach Google: ' + e.message, 'error'); }
    };

    // ---- keyboard
    document.addEventListener('keydown', (e) => {
      const typingIn = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      if (e.key === 'Escape') {
        const ov = $$('.overlay:not([data-locked])'); if (ov.length) return ov[ov.length - 1].remove();
        if (PGF.map.editing) return endEditPark(false);
        if (typingIn) return document.activeElement.blur();
        if (detailId) closeDetail();
        return;
      }
      if (typingIn || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
      else if (e.key === 'j') navigate(1);
      else if (e.key === 'k') navigate(-1);
      else if (detailId && e.key === 'p') { const u = store.getUser(detailId); store.setUser(detailId, { priority: !u.priority }); }
      else if (detailId && e.key === 'e') { const u = store.getUser(detailId); store.setUser(detailId, { enabled: !u.enabled }); }
      else if (detailId && e.key === 'c') { const c = st.compare; const i = c.indexOf(detailId); if (i >= 0) c.splice(i, 1); else if (c.length < 4) c.push(detailId); renderList(); }
    });
  }

  PGF.ui = { init, renderAll, openScan, openSetup, openDetail, closeDetail, showAuthError, banner, modal, runRoutes };
})();
