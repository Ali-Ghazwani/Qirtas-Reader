#!/usr/bin/env node
/**
 * generate-installer-art.mjs — rebuild the NSIS installer's bitmaps from the app icon.
 *
 * Outputs (overwritten, 24-bit uncompressed BMP, no alpha — the only format NSIS reads):
 *   build/installer/art/installer-sidebar.bmp   164x314  welcome and finish pages
 *   build/installer/art/uninstaller-sidebar.bmp 164x314  uninstaller welcome and finish pages
 *   build/installer/art/installer-header.bmp    150x57   top-right of every inner page
 *
 * The art uses the app icon's own palette (navy tile, coral and amber ink, cream reed),
 * so the setup looks like the app and not like a stock wizard. Each bitmap is drawn by
 * headless Chromium (Playwright) at its exact size: NSIS stretches bitmaps with a
 * nearest-neighbour filter, so a picture of any other size would look rough.
 *
 * Run (from anywhere):
 *   node scripts/generate-installer-art.mjs
 *   npm run installer-art:generate
 */
/* global Image, btoa -- used inside page.evaluate, which runs in the browser */
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'));

const OUT_DIR = 'build/installer/art';
const NAVY_TOP = '#22336E';
const NAVY_BOTTOM = '#0B1230';
const CORAL = '#FF5F7E';
const AMBER = '#FFC27A';
const CREAM = '#F8E6C0';
const MUTED = '#9FB0E0';
const FONT = '"Segoe UI", "Segoe UI Variable", Tahoma, "Noto Sans", Arial, sans-serif';

function sidebarHtml(iconDataUrl, { tagline }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;width:164px;height:314px;overflow:hidden;background:${NAVY_BOTTOM}}
    .sb{position:relative;width:164px;height:314px;font-family:${FONT};text-align:center;
        background:linear-gradient(180deg,${NAVY_TOP} 0%,${NAVY_BOTTOM} 100%)}
    .glow{position:absolute;left:0;top:0;width:164px;height:314px;
        background:radial-gradient(ellipse 120px 150px at 50% 76%,rgba(255,122,107,.30),rgba(255,122,107,0))}
    .logo{position:absolute;left:34px;top:46px;width:96px;height:96px;
        filter:drop-shadow(0 6px 8px rgba(0,0,0,.45))}
    .name{position:absolute;left:0;right:0;top:158px;font-size:19px;font-weight:700;
        letter-spacing:.2px;color:${CREAM}}
    .ar{position:absolute;left:0;right:0;top:186px;font-size:19px;font-weight:600;color:${AMBER};
        direction:rtl}
    .bar{position:absolute;left:50px;top:228px;width:64px;height:5px;border-radius:3px;
        background:linear-gradient(90deg,${AMBER},${CORAL})}
    .tag{position:absolute;left:0;right:0;top:244px;font-size:10px;letter-spacing:1.4px;
        text-transform:uppercase;color:${MUTED}}
  </style></head><body><div class="sb"><div class="glow"></div>
    <img class="logo" src="${iconDataUrl}" alt="">
    <div class="name">Qirtas Reader</div><div class="ar">قارئ القرطاس</div>
    <div class="bar"></div><div class="tag">${tagline}</div>
  </div></body></html>`;
}

function headerHtml(iconDataUrl) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;width:150px;height:57px;overflow:hidden;background:#fff}
    .logo{position:absolute;left:96px;top:6px;width:45px;height:45px}
  </style></head><body><img class="logo" src="${iconDataUrl}" alt=""></body></html>`;
}

/** Encode top-down RGBA pixels as a 24-bit bottom-up BMP (BITMAPINFOHEADER, BI_RGB). */
export function encodeBmp24(width, height, rgba) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowSize * height;
  const out = Buffer.alloc(54 + pixelBytes);
  out.write('BM', 0, 'latin1');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10); // offset to pixels
  out.writeUInt32LE(40, 14); // BITMAPINFOHEADER
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22); // positive = bottom-up
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(0, 30); // BI_RGB, no colour-space block (NSIS cannot read one)
  out.writeUInt32LE(pixelBytes, 34);
  out.writeInt32LE(2835, 38); // 72 dpi
  out.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y += 1) {
    const src = (height - 1 - y) * width * 4;
    const dst = 54 + y * rowSize;
    for (let x = 0; x < width; x += 1) {
      const a = rgba[src + x * 4 + 3] / 255; // flatten any transparency onto the page colour
      const over = (c, bg) => Math.round(c * a + bg * (1 - a));
      out[dst + x * 3] = over(rgba[src + x * 4 + 2], 255); // B
      out[dst + x * 3 + 1] = over(rgba[src + x * 4 + 1], 255); // G
      out[dst + x * 3 + 2] = over(rgba[src + x * 4], 255); // R
    }
  }
  return out;
}

async function rasterize(browser, html, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  try {
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({ type: 'png', omitBackground: false });
    const rgbaBase64 = await page.evaluate(async (pngBase64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let binary = '';
      for (let i = 0; i < data.length; i += 0x8000) {
        binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
      }
      return btoa(binary);
    }, png.toString('base64'));
    return encodeBmp24(width, height, Buffer.from(rgbaBase64, 'base64'));
  } finally {
    await page.close();
  }
}

const iconPng = await readFile('build/icons/icon.png');
const iconDataUrl = `data:image/png;base64,${iconPng.toString('base64')}`;
await mkdir(OUT_DIR, { recursive: true });

const browser = await chromium.launch();
try {
  const jobs = [
    ['installer-sidebar.bmp', sidebarHtml(iconDataUrl, { tagline: 'Markdown reader' }), 164, 314],
    ['uninstaller-sidebar.bmp', sidebarHtml(iconDataUrl, { tagline: 'Markdown reader' }), 164, 314],
    ['installer-header.bmp', headerHtml(iconDataUrl), 150, 57],
  ];
  for (const [name, html, width, height] of jobs) {
    const bmp = await rasterize(browser, html, width, height);
    await writeFile(`${OUT_DIR}/${name}`, bmp);
    console.log(`${OUT_DIR}/${name} (${width}x${height}, ${bmp.length} bytes)`);
  }
} finally {
  await browser.close();
}
