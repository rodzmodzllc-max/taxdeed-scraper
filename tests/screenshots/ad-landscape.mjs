import { chromium } from 'playwright';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1200, height: 628 } });
await p.setContent(`<html><head><link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@300;500&family=Inter:wght@400&display=block" rel="stylesheet"></head>
<body style="margin:0;width:1200px;height:628px;background:#1F3A2E;color:#F8F8F5;font-family:Inter;padding:70px 80px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between">
<div style="font-family:Montserrat;font-weight:500;letter-spacing:.3em;font-size:28px">TAXACQ</div>
<div><div style="font-family:Montserrat;font-weight:300;font-size:64px;line-height:1.1">Every county tax sale list. One search.</div>
<div style="font-size:26px;color:#D8DED6;margin-top:28px">Auctions, county land for sale and tax liens · 66,000+ listings · 13 states</div></div>
<div style="font-family:Montserrat;font-weight:500;letter-spacing:.12em;font-size:24px;color:#8FB397">TAXACQ.COM</div></body></html>`, { waitUntil: 'networkidle' });
await p.screenshot({ path: 'docs/marketing/social/ad-landscape-1200x628.png' }); await b.close();
