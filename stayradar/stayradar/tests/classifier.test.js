// Run:  node tests/classifier.test.js
const { classify } = require('../js/classifier.js');
let pass = 0, fail = 0;
function t(_unused, a, b) {
  // t('', 'Name', {expect})  or  t('', 'Name', {extra fields}, {expect})
  const name = a;
  const extra = b && arguments.length === 4 ? b : {};
  const expect = arguments.length === 4 ? arguments[3] : b;
  const r = classify({ name, ...extra });
  const bad = Object.entries(expect).filter(([k, v]) => r[k] !== v);
  if (bad.length) { fail++; console.log('✗', name, JSON.stringify(extra), '→', r.tier, r.gender, r.kind, r.score, '| expected', JSON.stringify(expect)); }
  else pass++;
}

// --- Should be flagged as definite matches
t('', 'Sri Sai Boys PG', { tier: 'match', gender: 'men', kind: 'PG' });
t('', 'Lakshmi Ladies PG', { tier: 'match', gender: 'women', kind: 'PG' });
t('', "Women's PG in Doddanekundi", { tier: 'match', gender: 'women' });
t('', 'Elite Gents Hostel', { tier: 'match', gender: 'men', kind: 'Hostel' });
t('', 'P.G for working men', { tier: 'match', gender: 'men' });
t('', 'Sri P G Residency', { tier: 'match' });
t('', 'Zolo Flamingo', { tier: 'match', kind: 'Co-living' });
t('', 'Stanza Living Aurora', { tier: 'match', kind: 'Co-living' });
t('', 'Colive 1253 Marathahalli', { tier: 'match', kind: 'Co-living' });
t('', 'Urban Co-Living Space', { tier: 'match', kind: 'Co-living' });
t('', 'Urban Coliving', { tier: 'match', kind: 'Co-living' });
t('', 'Elite Dormitory', { tier: 'match', kind: 'Dorm' });
t('', 'Paying Guest Accommodation', { tier: 'match', kind: 'PG' });
t('', 'Boys and Girls PG', { tier: 'match', gender: 'coed' });
t('', 'Ladies & Gents PG', { tier: 'match', gender: 'coed' });
t('', 'Co-ed Hostel', { tier: 'match', gender: 'coed' });
t('', 'Triple sharing rooms', { tier: 'match' });
t('', 'ABC PGs', { tier: 'match' });
t('', "Balaji's PG", { tier: 'match' });
t('', 'Girls Hostel', { tier: 'match', gender: 'women', kind: 'Hostel' });
t('', 'Working Women Hostel', { tier: 'match', gender: 'women' });
t('', 'Some Name', { primaryType: 'hostel', types: ['hostel', 'lodging'] }, { tier: 'match', kind: 'Hostel' });
t('', 'Shanti Nivas', { primaryTypeLabel: 'Paying guest accommodation', types: ['lodging'] }, { tier: 'match' });

// --- Possible
t('', 'Green Residency', { types: ['lodging'] }, { tier: 'possible' });
t('', 'Sunshine Stay', { types: ['guest_house', 'lodging'] }, { tier: 'possible' });
t('', 'Royal Boys Rooms', { types: ['lodging'] }, { tier: 'match' });
t('', 'Comfort Inn Suites', { types: ['lodging', 'hotel'], primaryType: 'hotel' }, { tier: 'possible' });

// --- Should NOT match
t('', 'Ladies Tailor', { primaryType: 'clothing_store', types: ['clothing_store', 'store'] }, { tier: 'reject' });
t('', 'PG Motors', { primaryType: 'car_dealer', types: ['car_dealer'] }, { tier: 'reject' });
t('', 'Pizza Hut', { primaryType: 'restaurant', types: ['restaurant'] }, { tier: 'reject' });
t('', 'Radisson Blu', { primaryType: 'hotel', types: ['hotel', 'lodging'] }, { tier: 'reject' });
t('', 'Boys High School', { primaryType: 'school', types: ['school'] }, { tier: 'reject' });
t('', 'Closed PG', { businessStatus: 'CLOSED_PERMANENTLY' }, { tier: 'reject', closed: true });
t('', 'Upgrade Gym', { primaryType: 'gym', types: ['gym'] }, { tier: 'reject' });
t('', 'Pgr Traders', {}, { tier: 'reject' });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
