/* StayRadar — decides whether a Google place is a PG / hostel / co-living / dorm.
 * Works in the browser (window.PGF.classifier) and in Node (module.exports) so it can be unit-tested.
 *
 * Output tiers
 *   match    – strong evidence (name keyword like "PG"/"hostel"/"co-living", or Google category says so)
 *   possible – weaker evidence (lodging-type place, words like "stay", "residency", "boys", "rooms"…)
 *   reject   – everything else (kept only if it had *some* signal, so you can review & promote it)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.PGF = root.PGF || {}; root.PGF.classifier = factory(); }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  // ---- Strong name keywords (each worth +3) -------------------------------
  const STRONG = [
    ['PG', /\bp\.?\s?g\.?s?\b(?!\s*(?:college|university|motors|hospital))/i],
    ['paying guest', /paying[\s-]?guests?/i],
    ['hostel', /\bhost(?:el|al)s?\b/i],
    ['co-living', /\bco[\s-]?liv(?:e|ing)\b|\bcoliv(?:e|ing)\b/i],
    ['dorm', /\bdorm(?:itor(?:y|ies))?s?\b/i],
    ['shared accommodation', /\b(?:shared|sharing)\s+(?:accommodation|living|rooms?|stay|flat|apartment)s?\b/i],
    ['sharing', /\b(?:single|double|twin|triple|three|four|2|3|4)[\s-]?(?:sharing|share)\b/i],
    ['bachelor accommodation', /\bbachelors?\s+(?:accommodation|rooms?|pg|stay|hostel|housing)\b/i],
    ['working professionals', /\bworking\s+(?:men|women|ladies|gents|boys|girls|professionals?)\b/i],
    ['student housing', /\bstudents?\s+(?:housing|living|accommodation|stay|residence|hostel)\b/i],
    ['brand', /\b(?:zolo|stanza\s+living|oyo\s*life|housr|placio|nestaway|zostel|gostops|hosteller|settl)\b/i],
  ];

  // ---- Weak name keywords (each worth +1, capped) -------------------------
  const WEAK = [
    ['boys/girls/gents/ladies', /\b(?:boys?|girls?|gents?|ladies|lady'?s?|men'?s?|mens|women'?s?|womens|bachelors?)\b/i],
    ['residency/residence', /\bresiden(?:cy|ce|ces|tial)\b/i],
    ['stay', /\bstays?\b|\bhomestay\b|\bhome\s?stay\b/i],
    ['rooms', /\brooms?\b|\bsuites?\b|\blodg(?:e|ing)\b|\baccommodations?\b/i],
    ['guest house', /\bguest\s?houses?\b|\bservice[d]?\s+apartments?\b/i],
    ['nest/abode/mansion', /\b(?:nest|abode|mansion|inn|dwelling|boarding)\b/i],
    ['living', /\bliving\b/i],
  ];

  // ---- Google place types -------------------------------------------------
  const TYPE_SCORE = {
    hostel: 3, student_dormitory: 3, dormitory: 3,
    guest_house: 1.5, private_guest_room: 1.5, extended_stay_hotel: 1.5, bed_and_breakfast: 1.5, inn: 1,
    lodging: 1, apartment_building: 0.5, apartment_complex: 0.5, housing_complex: 0.5, residential: 0.25,
  };
  const TYPE_LABEL_STRONG = /paying\s*guest|hostel|dorm|co-?living|student\s*housing|boarding\s*house|pg\b/i;
  const NEGATIVE_TYPES = new Set([
    'restaurant', 'cafe', 'coffee_shop', 'bar', 'bakery', 'meal_takeaway', 'meal_delivery', 'fast_food_restaurant',
    'store', 'clothing_store', 'shoe_store', 'supermarket', 'grocery_store', 'convenience_store', 'shopping_mall',
    'school', 'primary_school', 'secondary_school', 'university', 'hospital', 'doctor', 'dentist', 'pharmacy',
    'bank', 'atm', 'gym', 'beauty_salon', 'hair_care', 'spa', 'car_repair', 'car_dealer', 'gas_station',
    'bus_station', 'transit_station', 'subway_station', 'church', 'hindu_temple', 'mosque', 'park',
  ]);

  const WOMEN_RE = /\b(?:ladies|lady'?s?|women'?s?|womens|woman|girls?|female|females)\b/i;
  const MEN_RE = /\b(?:gents?|men'?s?|mens|boys?|male|males)\b/i;
  const COED_RE = /\bco[\s-]?ed\b|\bunisex\b|\bboys?\s*(?:&|and|\/|\+)\s*girls?\b|\bgirls?\s*(?:&|and|\/|\+)\s*boys?\b|\bladies\s*(?:&|and|\/|\+)\s*gents?\b|\bgents?\s*(?:&|and|\/|\+)\s*ladies\b|\bmen\s*(?:&|and|\/|\+)\s*women\b|\bwomen\s*(?:&|and|\/|\+)\s*men\b|\bboth\b/i;

  function normName(name) {
    return String(name || '').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim();
  }

  function detectGender(name) {
    const n = normName(name);
    if (COED_RE.test(n)) return 'coed';
    const w = WOMEN_RE.test(n), m = MEN_RE.test(n);
    if (w && m) return 'coed';
    if (w) return 'women';
    if (m) return 'men';
    return 'unspecified';
  }

  function detectKind(name, types, label) {
    const n = normName(name).toLowerCase();
    const l = String(label || '').toLowerCase();
    if (/hostel|hostal|hosteller/.test(n) || types.includes('hostel') || /hostel/.test(l)) return 'Hostel';
    if (/co[\s-]?liv|coliv|zolo|stanza|housr|placio|nestaway/.test(n) || /co-?living/.test(l)) return 'Co-living';
    if (/dorm/.test(n) || /dorm/.test(l)) return 'Dorm';
    if (/\bp\.?\s?g\.?s?\b|paying/.test(n) || /paying/.test(l)) return 'PG';
    if (/guest\s?house|homestay|home stay/.test(n) || types.includes('guest_house')) return 'Guest house';
    return 'Stay';
  }

  /**
   * @param {{name:string,types?:string[],primaryType?:string,primaryTypeLabel?:string,businessStatus?:string}} p
   */
  function classify(p) {
    const name = normName(p.name);
    const types = (p.types || []).slice();
    if (p.primaryType && !types.includes(p.primaryType)) types.push(p.primaryType);
    const label = p.primaryTypeLabel || '';
    const reasons = [];
    let score = 0;

    // Name – strong
    let strongHits = 0;
    for (const [label_, re] of STRONG) {
      if (re.test(name)) { strongHits++; reasons.push(`name: “${label_}”`); }
    }
    if (strongHits) score += 3 + Math.min(strongHits - 1, 1) * 0.5;

    // Name – weak
    let weak = 0;
    for (const [label_, re] of WEAK) {
      if (re.test(name)) { weak++; reasons.push(`name: ${label_}`); }
    }
    score += Math.min(weak, 2);

    // Google category label ("Paying guest accommodation", "Hostel"…)
    if (TYPE_LABEL_STRONG.test(label)) { score += 3; reasons.push(`category: ${label}`); }

    // Google types
    let typeScore = 0, typeHit = '';
    for (const t of types) {
      const v = TYPE_SCORE[t] || 0;
      if (v > typeScore) { typeScore = v; typeHit = t; }
    }
    if (typeScore) { score += typeScore; reasons.push(`type: ${typeHit}`); }

    // Obvious non-lodging categories pull the score down (but a strong name still keeps it reviewable)
    const primary = p.primaryType || types[0] || '';
    if (NEGATIVE_TYPES.has(primary) && !types.includes('lodging') && !types.includes('hostel')) {
      score -= 2.5; reasons.push(`category looks like ${primary.replace(/_/g, ' ')}`);
    }

    // Proper hotels/resorts/motels are not PGs unless the name or category says so
    const HOTEL = ['hotel', 'resort_hotel', 'motel', 'luxury_hotel', 'five_star_hotel'];
    if (HOTEL.includes(primary) && !strongHits && !TYPE_LABEL_STRONG.test(label)) score = Math.min(score, 2);

    const closed = p.businessStatus === 'CLOSED_PERMANENTLY';
    let tier = score >= 3 ? 'match' : score >= 1.5 ? 'possible' : 'reject';
    if (closed) { tier = 'reject'; reasons.push('permanently closed'); }

    return {
      tier,
      score: Math.round(score * 100) / 100,
      reasons,
      gender: detectGender(name),
      kind: detectKind(name, types, label),
      closed,
      tempClosed: p.businessStatus === 'CLOSED_TEMPORARILY',
    };
  }

  return { classify, detectGender, detectKind, STRONG, WEAK };
});
