/**
 * OpenRaster（.ora）の読み書き
 *
 * .ora は、レイヤーごとの PNG と、重なりを書いた stack.xml を、ZIP にまとめたもの。
 * Krita・GIMP・MyPaint が、そのまま開いて、上書き保存できる。
 * スタジオの候補を、ペイントソフトで直してもらうのに使う（paint.ts）。
 */
import zlib from 'node:zlib';
import sharp from 'sharp';

// ---- ZIP（.ora に要る分だけ: 無圧縮と Deflate、ZIP64 なし） ----

export interface ZipEntry {
  name: string;
  data: Buffer;
  store?: boolean; // 圧縮しない
}

export function zipWrite(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const packed = entry.store ? entry.data : zlib.deflateRawSync(entry.data);
    const crc = zlib.crc32(entry.data);
    const method = entry.store ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // 展開に要る版
    local.writeUInt16LE(0x0800, 6); // 名前は UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // 時刻
    local.writeUInt16LE(0x21, 12); // 日付（1980-01-01）
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(method, 10);
    head.writeUInt16LE(0, 12);
    head.writeUInt16LE(0x21, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(entry.data.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    central.push(head, name);
    offset += local.length + name.length + packed.length;
  }
  const centralSize = central.reduce((sum, b) => sum + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// ZIP の中身を読む（名前 → 中身）。読めなければ Error
export function zipRead(data: Buffer): Map<string, Buffer> {
  // 終わりの記録を、後ろから探す
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 0xffff); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('ZIP の形ではありません');
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (at + 46 > data.length || data.readUInt32LE(at) !== 0x02014b50) throw new Error('ZIP の一覧が壊れています');
    const method = data.readUInt16LE(at + 10);
    const packedSize = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const extraLength = data.readUInt16LE(at + 30);
    const commentLength = data.readUInt16LE(at + 32);
    const local = data.readUInt32LE(at + 42);
    const name = data.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    at += 46 + nameLength + extraLength + commentLength;
    if (local + 30 > data.length || data.readUInt32LE(local) !== 0x04034b50) throw new Error('ZIP の中身が壊れています');
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const packed = data.subarray(start, start + packedSize);
    if (packed.length !== packedSize) throw new Error('ZIP の中身が途中で切れています');
    if (name.endsWith('/')) continue;
    if (method === 0) files.set(name, Buffer.from(packed));
    else if (method === 8) files.set(name, zlib.inflateRawSync(packed));
    else throw new Error(`ZIP の圧縮の方式（${method}）は読めません`);
  }
  return files;
}

// ---- OpenRaster ----

export interface OraLayer {
  name: string;
  png: Buffer;
  visible?: boolean; // 既定は見える
  x?: number;
  y?: number;
}

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unescapeXml = (text: string) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

// layers は、上に重なるものから順に
export async function writeOra(width: number, height: number, layers: OraLayer[]): Promise<Buffer> {
  const stack = layers
    .map(
      (l, i) =>
        `  <layer name="${escapeXml(l.name)}" src="data/layer${i}.png" x="${l.x ?? 0}" y="${l.y ?? 0}" opacity="1.0" visibility="${l.visible === false ? 'hidden' : 'visible'}" composite-op="svg:src-over"/>`,
    )
    .join('\n');
  const xml = `<?xml version='1.0' encoding='UTF-8'?>\n<image version="0.0.3" w="${width}" h="${height}" xres="72" yres="72">\n <stack>\n${stack}\n </stack>\n</image>\n`;
  // 全部を重ねた絵と、小さい見本（決まりで要る）
  const shown = layers.filter((l) => l.visible !== false).reverse();
  const merged = await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(shown.map((l) => ({ input: l.png, left: l.x ?? 0, top: l.y ?? 0 })))
    .png()
    .toBuffer();
  const thumbnail = await sharp(merged).resize(256, 256, { fit: 'inside' }).png().toBuffer();
  return zipWrite([
    { name: 'mimetype', data: Buffer.from('image/openraster'), store: true }, // 先頭に、無圧縮で
    { name: 'stack.xml', data: Buffer.from(xml, 'utf8') },
    ...layers.map((l, i) => ({ name: `data/layer${i}.png`, data: l.png, store: true })),
    { name: 'mergedimage.png', data: merged, store: true },
    { name: 'Thumbnails/thumbnail.png', data: thumbnail, store: true },
  ]);
}

export interface OraFile {
  width: number;
  height: number;
  layers: OraLayer[]; // 上に重なるものから順に（グループの中も、平らに並べる）
}

export function readOra(data: Buffer): OraFile {
  const files = zipRead(data);
  const xml = files.get('stack.xml')?.toString('utf8');
  if (!xml) throw new Error('stack.xml がありません（OpenRaster の形ではありません）');
  const attributes = (tag: string) => {
    const out: Record<string, string> = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = unescapeXml(m[2] ?? m[3] ?? '');
    return out;
  };
  const image = /<image\b[^>]*>/.exec(xml);
  const size = image ? attributes(image[0]) : {};
  const width = Number(size.w);
  const height = Number(size.h);
  if (!(width > 0 && height > 0)) throw new Error('絵の大きさが読めません');
  const layers: OraLayer[] = [];
  for (const m of xml.matchAll(/<layer\b[^>]*>/g)) {
    const a = attributes(m[0]);
    const png = a.src ? files.get(a.src) : undefined;
    if (!png) continue;
    layers.push({ name: a.name ?? '', png, visible: a.visibility !== 'hidden', x: Math.round(Number(a.x) || 0), y: Math.round(Number(a.y) || 0) });
  }
  return { width, height, layers };
}

// レイヤー 1 枚を、絵の大きさの PNG にする（ソフトは、レイヤーを中身のある所だけに切りつめて、位置を x・y に書く）
export async function layerOnCanvas(layer: OraLayer, width: number, height: number): Promise<Buffer> {
  const blank = sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });
  const meta = await sharp(layer.png).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const x = layer.x ?? 0;
  const y = layer.y ?? 0;
  // キャンバスにかかる所だけを切り出して、置く
  const left = Math.max(0, -x);
  const top = Math.max(0, -y);
  const right = Math.min(w, width - x);
  const bottom = Math.min(h, height - y);
  if (right <= left || bottom <= top) return blank.png().toBuffer();
  const part = await sharp(layer.png).ensureAlpha().extract({ left, top, width: right - left, height: bottom - top }).png().toBuffer();
  return blank
    .composite([{ input: part, left: x + left, top: y + top }])
    .png()
    .toBuffer();
}
