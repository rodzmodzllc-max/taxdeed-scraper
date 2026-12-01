import { chromium } from 'playwright';
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
await pg.goto('http://127.0.0.1:8935/index.html?tier=pro#/auctions/p1', { waitUntil: 'networkidle' }); await pg.waitForTimeout(2500);
await pg.screenshot({ path: 'D:/tmp/az/filler-detail.png' });
await pg.goto('http://127.0.0.1:8935/index.html#/auctions', { waitUntil: 'networkidle' }); await pg.waitForTimeout(2500);
await pg.screenshot({ path: 'D:/tmp/az/filler-cards.png' });
await b.close();
