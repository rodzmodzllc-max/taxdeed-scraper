import { chromium } from 'playwright';
const out = process.argv[2];
const cards = [
 ['01-launch', 'Every county tax sale list.<br>One search.', 'Auctions, land the county sells directly, and tax liens — 66,000+ listings across 13 states, each linked to its official source.', 'taxacq.com'],
 ['02-guides', '300 free county guides', 'Who runs each tax sale, when and where it happens, how to register and pay — answered from the county\'s own pages, every answer linked and dated.', 'taxacq.com/guides'],
 ['03-otc', 'Skip the auction', 'Many counties sell land they took for taxes straight off a list. Lands available, land bank, struck-off, adjudicated — TAXACQ collects them with each county\'s own steps to buy.', 'taxacq.com'],
 ['04-michigan', 'Michigan: 31,000+ land bank parcels', 'Detroit, Wayne, Saginaw, Calhoun, Oceana and more — every parcel with its program and how to apply.', 'taxacq.com/mi'],
 ['05-texas', 'Texas: 6,000 tax sale listings', 'Sheriff sales and struck-off property from county and vendor lists, read every day.', 'taxacq.com/tx'],
 ['06-alerts', 'Get told when your county posts its list', 'Pick a county on any TAXACQ guide, leave your e-mail, and get one alert the day listings appear. Free.', 'taxacq.com/guides'],
];
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1080, height: 1080 } });
for (const [n, h, s, u] of cards) {
  await p.setContent(`<html><head><link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@300;500&family=Inter:wght@400;500&display=block" rel="stylesheet"></head>
  <body style="margin:0;width:1080px;height:1080px;background:#1F3A2E;color:#F8F8F5;font-family:Inter,sans-serif;display:flex;flex-direction:column;justify-content:space-between;padding:90px;box-sizing:border-box">
  <div style="font-family:Montserrat;font-weight:500;letter-spacing:.3em;font-size:34px">TAXACQ<div style="font-weight:300;letter-spacing:.18em;font-size:18px;color:#B9CDBF;margin-top:10px">TAX ACQUISITION INTELLIGENCE</div></div>
  <div><div style="font-family:Montserrat;font-weight:300;font-size:${h.length>34?78:92}px;line-height:1.08">${h}</div>
  <div style="width:120px;height:4px;background:#8FB397;margin:44px 0"></div>
  <div style="font-size:34px;line-height:1.45;color:#D8DED6">${s}</div></div>
  <div style="font-family:Montserrat;font-weight:500;letter-spacing:.12em;font-size:30px;color:#8FB397">${u.toUpperCase()}</div></body></html>`, { waitUntil: 'networkidle' });
  await p.screenshot({ path: `${out}/${n}.png` });
}
await b.close(); console.log('done');
