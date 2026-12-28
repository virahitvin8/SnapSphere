import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const baseUrl = process.env.SNAPSPHERE_TOUR_URL || 'http://127.0.0.1:8138';
const outDir = path.resolve(__dirname, '../../docs/screens');
const selfiePath = path.resolve(__dirname, '../public/assets/gallery-01.jpg');

fs.mkdirSync(outDir, { recursive: true });

async function run() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();

    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Enter Demo Studio/i }).first().click();
    await page.locator('main').getByText(/Gangotri & Sambasiva/i).first().waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(outDir, '01-host-overview.png'), fullPage: false });

    const routes = [
      ['/events/new', '02-create-event.png'],
      ['/banner', '03-banner-studio.png'],
      ['/qr', '04-qr-sharing.png'],
      ['/archive/import', '05-archive-import.png'],
      ['/storage', '06-storage-backup.png'],
    ];

    for (const [route, file] of routes) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(outDir, file), fullPage: false });
    }

    // Grab demo slug from /qr
    await page.goto(`${baseUrl}/qr`, { waitUntil: 'networkidle' });
    const qrText = await page.locator('body').innerText();
    const match = qrText.match(/\/e\/([a-z0-9]+)/i);
    if (!match) throw new Error('Failed to extract event slug from /qr');
    const slug = match[1];

    // Mobile guest flow
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] });
    const mpage = await mctx.newPage();
    await mpage.goto(`${baseUrl}/e/${slug}`, { waitUntil: 'networkidle' });
    await mpage.waitForTimeout(500);
    await mpage.screenshot({ path: path.join(outDir, '07-guest-landing.png'), fullPage: false });

    await mpage.goto(`${baseUrl}/e/${slug}/scan`, { waitUntil: 'networkidle' });
    await mpage.getByRole('button', { name: /Open live camera/i }).click();
    await mpage.waitForSelector('video', { timeout: 10000 });
    await mpage.waitForTimeout(500);
    await mpage.screenshot({ path: path.join(outDir, '08-guest-face-scan.png'), fullPage: false });

    // Upload a face crop if available or single-face PNG via file input
    const cropPng = process.env.SNAPSPHERE_TOUR_SELFIE_PNG;
    if (cropPng && fs.existsSync(cropPng)) {
      const fileInput = mpage.locator('input[type="file"]');
      await fileInput.setInputFiles(cropPng);
      const consentSwitch = mpage.getByRole('switch').first();
      await consentSwitch.click();
      await mpage.getByRole('button', { name: /Find my photos/i }).click();
      await mpage.waitForURL(`**/e/${slug}/gallery`, { timeout: 15000 });
      await mpage.waitForTimeout(700);
      await mpage.screenshot({ path: path.join(outDir, '09-guest-gallery.png'), fullPage: false });
    }

    console.log('TOUR_SCREENSHOTS_CAPTURED:', fs.readdirSync(outDir).join(', '));
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
