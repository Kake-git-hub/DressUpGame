#!/usr/bin/env node
/**
 * E2E 用の、にせのペイントソフト（playwright.config.ts が、スタジオの PAINT_APP に指定する）
 * 渡されたファイル（.ora か .png）を開いて、服の「左半分」を消して、すぐ上書き保存する。
 * .ora は、Krita の保存のまねをして、服のレイヤーを中身のある所だけに切りつめ、位置を x・y に書く。
 */
import fs from 'node:fs';
import sharp from 'sharp';
import { readOra, zipWrite } from '../tools/studio/ora.ts';

const file = process.argv[2];

// 絵の、透明でない所の左半分を消す。残った所だけを切り出した PNG と、その位置を返す
async function eraseLeftHalf(png: Buffer): Promise<{ png: Buffer; x: number; y: number; full: Buffer }> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  let minX = width;
  let maxX = -1;
  for (let p = 0; p < width * height; p++) {
    if (data[p * 4 + 3] === 0) continue;
    minX = Math.min(minX, p % width);
    maxX = Math.max(maxX, p % width);
  }
  const middle = Math.floor((minX + maxX + 1) / 2);
  for (let y = 0; y < height; y++) for (let x = 0; x < middle; x++) data[(y * width + x) * 4 + 3] = 0;
  const raw = { raw: { width, height, channels: 4 as const } };
  const full = await sharp(data, raw).png().toBuffer();
  const part = await sharp(data, raw).extract({ left: middle, top: 0, width: width - middle, height }).png().toBuffer();
  return { png: part, x: middle, y: 0, full };
}

if (file.endsWith('.ora')) {
  const ora = readOra(fs.readFileSync(file));
  const entries = [{ name: 'mimetype', data: Buffer.from('image/openraster'), store: true }];
  const lines: string[] = [];
  for (const [i, layer] of ora.layers.entries()) {
    let { png, x = 0, y = 0 } = layer;
    // 「服」のレイヤー（後ろに描く分も）だけを直す
    if (layer.name.includes('服')) ({ png, x, y } = await eraseLeftHalf(png));
    entries.push({ name: `data/layer${i}.png`, data: png, store: true });
    lines.push(`<layer name="${layer.name}" src="data/layer${i}.png" x="${x}" y="${y}" visibility="${layer.visible === false ? 'hidden' : 'visible'}"/>`);
  }
  entries.splice(1, 0, { name: 'stack.xml', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<image w="${ora.width}" h="${ora.height}"><stack>\n${lines.join('\n')}\n</stack></image>\n`), store: false });
  fs.writeFileSync(file, zipWrite(entries));
} else {
  fs.writeFileSync(file, (await eraseLeftHalf(fs.readFileSync(file))).full);
}
