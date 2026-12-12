// 試しの道具（捨てる前提）: 絵を切り抜いて、1 つの HTML（plaza-demo.html）にまとめる。画像生成は使わない。
//   node docs/superpowers/specs/2026-12-12-plaza-spike/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
const HERE = import.meta.dirname;
const IN = path.join(HERE, '../2026-11-28-pose-spike/in');

// 白い背景を、ふちからつながっている所だけ透明にする
async function cutWhite(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const white = (i) => data[i * 4] > 238 && data[i * 4 + 1] > 238 && data[i * 4 + 2] > 238;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop();
    if (seen[i] || !white(i)) continue;
    seen[i] = 1;
    data[i * 4 + 3] = 0;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < w * (h - 1)) stack.push(i + w);
  }
  return sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}
const sprite = async (buf) => {
  const out = await sharp(buf).trim().resize({ height: 330 }).webp({ quality: 88 }).toBuffer();
  return 'data:image/webp;base64,' + out.toString('base64');
};
const sprites = {
  idol: await sprite(readFileSync(path.join(IN, 'idol.png'))),
  cheer: await sprite(readFileSync(path.join(IN, 'cheer.png'))),
  cinderella: await sprite(readFileSync(path.join(IN, 'cinderella.png'))),
  idolFront: await sprite(await cutWhite(path.join(HERE, 'out/idol-front.png'))),
  idolBack: await sprite(await cutWhite(path.join(HERE, 'out/idol-back.png'))),
};
const html = readFileSync(path.join(HERE, 'demo.template.html'), 'utf8').replace('/*SPRITES*/', 'const SPRITES = ' + JSON.stringify(sprites) + ';');
writeFileSync(path.join(HERE, 'plaza-demo.html'), html);
console.log('ok', Math.round(html.length / 1024) + 'KB');
