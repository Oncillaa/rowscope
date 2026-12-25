const groups = ['Paper', 'Optics', 'Tools', 'Audio', 'Electronics', 'Textile'];
const hubs = ['North', 'Central', 'Harbour', 'West'];
const statuses = ['Fulfilled', 'Fulfilled', 'Fulfilled', 'Staged', 'Review', 'In transit', 'Fulfilled', 'Staged'];
const featured = [
  ['OR-1042', 'Paper', 'North', 128, '4612.80', 'Fulfilled', '2026-04-04'],
  ['OR-1043', 'Optics', 'Harbour', 64, '2976.00', 'Fulfilled', '2026-04-04'],
  ['OR-1044', 'Tools', 'Central', 42, '1638.00', 'Staged', '2026-04-05'],
  ['OR-1045', 'Audio', 'West', 96, '3744.00', 'Fulfilled', '2026-04-05'],
  ['OR-1046', 'Electronics', 'North', 18, '1125.00', 'Review', '2026-04-05'],
  ['OR-1047', 'Paper', 'Central', 205, '5904.00', 'Fulfilled', '2026-04-06'],
  ['OR-1048', 'Textile', 'Harbour', 56, '1848.00', 'In transit', '2026-04-07'],
  ['OR-1049', 'Optics', 'West', 72, '3888.00', 'Staged', '2026-04-07'],
  ['OR-1050', 'Tools', 'North', 36, '1548.00', 'Fulfilled', '2026-04-08'],
  ['OR-1051', 'Audio', 'Harbour', 83, '3154.00', 'Fulfilled', '2026-04-08'],
  ['OR-1052', 'Textile', 'Central', 120, '4296.00', 'Staged', '2026-04-08'],
  ['OR-1053', 'Paper', 'West', 144, '5184.00', 'Fulfilled', '2026-04-09'],
];

function demoCSV() {
  const records = featured.map(row => [...row]);
  for (let i = 0; i < 58; i++) {
    const units = 15 + (i * 73 + i * i * 7) % 156;
    const rate = 24.7 + ((i * 9 + i * i * 3) % 243) / 10;
    const day = String(9 + ((i * 5) % 20)).padStart(2, '0');
    records.push([
      `OR-${1054 + i}`, i === 9 ? '"Paper, coated"' : groups[(i * 11 + i * i) % groups.length],
      i === 18 ? '' : hubs[(i * 3 + Math.floor(i / 3)) % hubs.length],
      i === 21 ? '' : units,
      i === 7 || i === 28 ? '' : (units * rate).toFixed(2),
      statuses[(i * 13 + Math.floor(i / 4)) % statuses.length],
      `2026-04-${day}`,
    ]);
  }
  records.push([...records[2]], [...records[17]], ['OR-1112', 'Tools', 'West', 22, '950.40', 'Review']);
  return ['Order ID,Category,Hub,Units,Net EUR,Status,Date', ...records.map(row => row.join(','))].join('\r\n');
}
export const DEMO = demoCSV();
export const DEMO_NAME = 'orbit-orders.csv';
