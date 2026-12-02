import { chromium } from 'playwright';
const cards = [
 ['ph-1', 'Every county tax sale list. One search.', 'Auctions, county land for sale and tax liens: 66,000+ listings in 13 states, each linked to its official source.'],
 ['ph-2', 'Buy land the county already owns', 'Lands available, land bank, struck-off and adjudicated lists, each parcel with the county\'s own steps to buy.'],
 ['ph-3', '300 free county guides', 'Who runs each sale, when, how to register and pay: answered from official pages, every answer linked and dated.'],
];
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1270, height: 760 } });
for (const [n, h, s] of cards) {
  await p.setContent(`<html><head><link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@300;500&family=Inter:wght@400&display=block" rel="stylesheet"></head>
  <body style="margin:0;width:1270px;height:760px;background:#1F3A2E;color:#F8F8F5;font-family:Inter;padding:80px 90px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between">
  <div style="font-family:Montserrat;font-weight:500;letter-spacing:.3em;font-size:30px">TAXACQ</div>
  <div><div style="font-family:Montserrat;font-weight:300;font-size:70px;line-height:1.1">${h}</div>
  <div style="width:110px;height:4px;background:#8FB397;margin:36px 0"></div>
  <div style="font-size:30px;line-height:1.45;color:#D8DED6;max-width:1000px">${s}</div></div>
  <div style="font-family:Montserrat;font-weight:500;letter-spacing:.12em;font-size:24px;color:#8FB397">TAXACQ.COM</div></body></html>`, { waitUntil: 'networkidle' });
  await p.screenshot({ path: `docs/marketing/social/${n}.png` });
}
await b.close(); console.log('ok');
