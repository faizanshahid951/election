import { BadRequestException } from '@nestjs/common';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { assertPdfContent } from '../common/import-file';

export const uploadBytes = 8 * 1024 * 1024;
const maxPages = 15;

export type Form33Field = 'name' | 'symbol' | 'party' | 'serial' | 'constituency';

export type Form33ExtractedRow = {
  serial: string;
  name: string;
  symbol: string;
  party: string;
  constituency: string;
  uncertain: Form33Field[];
};

type Word = { text: string; x: number; y: number; w: number; h: number; conf: number };
type Column = 'serial' | 'name' | 'address' | 'symbol' | 'party';

function bin(name: string) {
  for (const root of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) {
    const full = path.join(root, name);
    if (fs.existsSync(full)) return full;
  }
  return name;
}

function centerY(word: Word) {
  return word.y + word.h / 2;
}

function linesOf(words: Word[]) {
  const sorted = [...words].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Word[][] = [];
  for (const word of sorted) {
    const line = lines.find((row) => Math.abs(row[0].y - word.y) <= Math.max(12, word.h * 0.6));
    if (line) line.push(word);
    else lines.push([word]);
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

function lineText(line: Word[]) {
  return line.map((word) => word.text).join(' ');
}

function nearest(words: Word[], pattern: RegExp, y: number) {
  return words
    .filter((word) => pattern.test(word.text))
    .sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y) || b.conf - a.conf)[0];
}

function constituencyOf(words: Word[], above: number) {
  let best: { code: string; conf: number } | null = null;
  for (const word of words) {
    if (word.y > above) continue;
    const found = word.text.toUpperCase().replace(/\s+/g, '').match(/\b(NA|PP|PS|PK|PB|LA|GBLA|GBA|GB)-?\d{1,3}\b/);
    if (!found) continue;
    const code = found[0].replace(/^([A-Z]+)(\d)/, '$1-$2');
    if (!best || word.conf > best.conf) best = { code, conf: word.conf };
  }
  return best;
}

function columnOf(word: Word, edges: Record<Column, number>): Column {
  const cuts: [Column, number][] = [
    ['name', edges.name - 15],
    ['address', edges.address - 50],
    ['symbol', edges.symbol - 40],
    ['party', edges.party - 30],
  ];
  let column: Column = 'serial';
  for (const [name, cut] of cuts) {
    if (word.x >= cut) column = name;
  }
  return column;
}

function readableName(value: string) {
  const words = value.split(/\s+/).filter(Boolean);
  return words.length >= 2 && words.length <= 6 && words.every((word) => /^[A-Za-z][A-Za-z.'-]{1,}$/.test(word));
}

function readableSymbol(value: string) {
  if (!value || /[,;|]/.test(value)) return false;
  if ((value.match(/\(\d+\)/g) || []).length > 1) return false;
  if (/\b(street|mohallah|house|district|tehsil|bazaar)\b|\bno\./i.test(value)) return false;
  return /[A-Za-z]{3,}/.test(value) && /^[A-Za-z0-9][A-Za-z0-9 .()'-]*$/.test(value);
}

function cleanSymbol(value: string) {
  const trimmed = value.trim();
  const allocated = trimmed.match(/^(.*?)\s*\(no\.?\s*\d+\)\s*$/i);
  return (allocated?.[1] || trimmed).trim();
}

function joinCell(words: Word[], kind: 'name' | 'symbol' | 'party') {
  const readable = words.filter((word) => {
    if (word.conf < 45) return false;
    if (kind === 'symbol' && /^\(?\d{2,3}\)?$/.test(word.text)) return word.conf >= 70;
    return /[A-Za-z]{3,}/.test(word.text);
  });
  const strong = readable.filter((word) => word.conf >= 70);
  const shown = strong.length ? strong : readable;
  const text = linesOf(shown).map(lineText).join(' ').replace(/\s+/g, ' ').trim();
  const uncertain = !strong.length || readable.some((word) => word.conf < 70);
  return { text, uncertain };
}

function isAnchor(word: Word) {
  return /^[0-9]{1,2}$/.test(word.text) || /^[il][o0]$/i.test(word.text);
}

function parsePage(words: Word[], carried: string) {
  const lines = linesOf(words);
  const joined = lines.map(lineText).join('\n');
  const form = /form\s*-?\s*33/i.test(joined) || /contesting candidates/i.test(joined);
  const symbolHeader = words.filter((word) => /symbol/i.test(word.text)).sort((a, b) => b.conf - a.conf)[0];
  if (!symbolHeader) {
    const found = constituencyOf(words, Number.POSITIVE_INFINITY);
    return { form, rows: [] as Form33ExtractedRow[], constituency: found?.code || carried };
  }
  const nameHeader = nearest(words, /name/i, symbolHeader.y);
  const addressHeader = nearest(words, /address/i, symbolHeader.y);
  const partyHeader = nearest(words, /^party\b/i, symbolHeader.y) || nearest(words, /party|affil|affit/i, symbolHeader.y);
  const serialHeader = nearest(words, /serial|senal|^no\.?$/i, symbolHeader.y);
  if (!nameHeader) return { form, rows: [] as Form33ExtractedRow[], constituency: carried };
  const edges: Record<Column, number> = {
    serial: serialHeader?.x ?? nameHeader.x * 0.6,
    name: nameHeader.x,
    address: addressHeader?.x ?? nameHeader.x + (symbolHeader.x - nameHeader.x) * 0.45,
    symbol: symbolHeader.x,
    party: partyHeader?.x ?? symbolHeader.x + symbolHeader.w + 40,
  };
  const found = constituencyOf(words, symbolHeader.y - 10);
  const constituency = found?.code || carried;
  const constituencyUncertain = !found || found.conf < 70;
  const notice = words.filter((word) => /^(notice|place)$/i.test(word.text)).sort((a, b) => a.y - b.y)[0];
  const noticeY = notice?.y ?? Number.POSITIVE_INFINITY;
  const headerNoise = new Set(lines.filter((line) => /alphabetical|allocated|affiliation|contesting|symbol|address/i.test(lineText(line))).flat());
  const usable = words.filter((word) => !headerNoise.has(word) && word.y < noticeY);
  const columnNumberRows = lines.filter((line) => line.filter((word) => /^[1-5]$/.test(word.text)).length >= 3);
  const indexY = columnNumberRows.length ? Math.max(...columnNumberRows.map((line) => line[0].y)) : symbolHeader.y;
  const anchors = usable
    .filter((word) => columnOf(word, edges) === 'serial' && word.y > indexY + 12 && word.conf >= 30 && isAnchor(word))
    .sort((a, b) => a.y - b.y);
  const kept: Word[] = [];
  for (const anchor of anchors) {
    const previous = kept[kept.length - 1];
    if (previous && Math.abs(previous.y - anchor.y) < Math.max(8, Math.min(previous.h, anchor.h) * 0.8)) {
      if (anchor.conf > previous.conf) kept[kept.length - 1] = anchor;
      continue;
    }
    kept.push(anchor);
  }
  if (kept.length >= 3) {
    const gaps = kept.slice(1).map((anchor, index) => anchor.y - kept[index].y).sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)];
    const expanded: Word[] = [];
    kept.forEach((anchor, index) => {
      expanded.push(anchor);
      const next = kept[index + 1];
      if (!next || next.y - anchor.y <= median * 1.75) return;
      const missing = Math.min(3, Math.round((next.y - anchor.y) / median) - 1);
      for (let step = 1; step <= missing; step += 1) {
        expanded.push({ text: '', x: anchor.x, y: anchor.y + ((next.y - anchor.y) * step) / (missing + 1), w: anchor.w, h: anchor.h, conf: 0 });
      }
    });
    kept.splice(0, kept.length, ...expanded.sort((a, b) => a.y - b.y));
  }
  if (kept.length >= 2) {
    const gaps = kept.slice(1).map((anchor, index) => anchor.y - kept[index].y).sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)];
    if (kept[0].y - indexY > median * 1.2) {
      kept.unshift({ text: '', x: edges.serial, y: indexY + 18, w: 10, h: 10, conf: 0 });
    }
  }
  if (!kept.length) return { form, rows: [] as Form33ExtractedRow[], constituency };
  const bounds = [symbolHeader.y + symbolHeader.h + 8];
  for (let index = 0; index < kept.length - 1; index += 1) bounds.push((kept[index].y + kept[index + 1].y) / 2);
  bounds.push(noticeY);
  const rows: Form33ExtractedRow[] = [];
  let previousSerial = 0;
  kept.forEach((anchor, index) => {
    const bandWords = words.filter((word) => {
      const y = centerY(word);
      return !headerNoise.has(word) && y >= bounds[index] && y < bounds[index + 1] && word.y < noticeY;
    });
    const inColumn = (column: Column) => bandWords.filter((word) => columnOf(word, edges) === column && !(/^\d$/.test(word.text) && word.y < kept[0].y + 24));
    const nameWords = inColumn('name').filter((word) => word.conf >= 45 && /[A-Za-z]{4,}/.test(word.text));
    const nameGroups: Word[][] = [];
    for (const word of [...nameWords].sort((a, b) => a.y - b.y)) {
      const group = nameGroups[nameGroups.length - 1];
      if (!group || word.y - group[group.length - 1].y <= 90) group ? group.push(word) : nameGroups.push([word]);
      else nameGroups.push([word]);
    }
    const slices = nameGroups.length > 1 ? nameGroups : [null];
    slices.forEach((group, groupIndex) => {
      const lower = groupIndex === 0 || !group ? bounds[index] : (nameGroups[groupIndex - 1][nameGroups[groupIndex - 1].length - 1].y + group[0].y) / 2;
      const upper = !group || groupIndex === nameGroups.length - 1 ? bounds[index + 1] : (group[group.length - 1].y + nameGroups[groupIndex + 1][0].y) / 2;
      const slice = bandWords.filter((word) => centerY(word) >= lower && centerY(word) < upper);
      const closest = !group || nameGroups.reduce((best, item) => Math.abs(item[0].y - anchor.y) < Math.abs(best[0].y - anchor.y) ? item : best) === group;
      const serialText = closest && /^[0-9]{1,2}$/.test(anchor.text) ? anchor.text : '';
      const serialNumber = Number(serialText);
      const serialUncertain = !serialText || anchor.conf < 70 || serialNumber <= previousSerial;
      if (serialText && !serialUncertain) previousSerial = serialNumber;
      const columnWords = (column: Column) => slice.filter((word) => columnOf(word, edges) === column && !(/^\d$/.test(word.text) && word.y < kept[0].y + 24));
      const name = joinCell(columnWords('name'), 'name');
      const symbol = joinCell(columnWords('symbol'), 'symbol');
      const party = joinCell(columnWords('party'), 'party');
      const symbolText = cleanSymbol(symbol.text);
      const partyText = party.text;
      const independent = /^independent$/i.test(partyText.trim());
      const uncertain: Form33Field[] = [];
      if (serialUncertain) uncertain.push('serial');
      if (!name.text || name.uncertain || !readableName(name.text)) uncertain.push('name');
      if (!symbolText || symbol.uncertain || !readableSymbol(symbolText)) uncertain.push('symbol');
      if (!partyText || party.uncertain || (/independent/i.test(partyText) && !independent) || (!independent && !/^[A-Za-z][A-Za-z .()-]{2,}$/.test(partyText))) uncertain.push('party');
      if (!constituency || constituencyUncertain) uncertain.push('constituency');
      if (!name.text && !symbolText && !partyText) return;
      rows.push({
        serial: serialText,
        name: name.text,
        symbol: symbolText,
        party: independent && !uncertain.includes('party') ? 'Independent' : partyText,
        constituency,
        uncertain: [...new Set(uncertain)],
      });
    });
  });
  return { form, rows, constituency };
}

async function textWords(data: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const standardFontDataUrl = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts/');
  let doc;
  try {
    doc = await pdfjs.getDocument({ data, disableWorker: true, isEvalSupported: false, standardFontDataUrl } as never).promise;
  } catch {
    throw new BadRequestException('This PDF does not look like an ECP Form-33 list of contesting candidates.');
  }
  if (doc.numPages > maxPages) throw new BadRequestException(`This Form-33 has more than ${maxPages} pages. Split the file.`);
  const pages: Word[][] = [];
  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    pages.push(content.items.flatMap((item) => {
      if (!('str' in item) || !item.str.trim()) return [];
      return [{
        text: item.str.trim(),
        x: item.transform[4],
        y: viewport.height - item.transform[5],
        w: 'width' in item && item.width ? item.width : item.str.length * 5,
        h: 'height' in item && item.height ? item.height : 10,
        conf: 100,
      }];
    }));
  }
  return pages;
}

function thresholdPpm(input: Buffer) {
  let offset = 0;
  const token = () => {
    while (offset < input.length && (input[offset] === 32 || input[offset] === 10 || input[offset] === 13 || input[offset] === 9)) offset += 1;
    if (input[offset] === 35) {
      while (offset < input.length && input[offset] !== 10) offset += 1;
      return token();
    }
    const start = offset;
    while (offset < input.length && input[offset] > 32) offset += 1;
    return input.slice(start, offset).toString();
  };
  if (token() !== 'P6') return input;
  const width = Number(token());
  const height = Number(token());
  token();
  if (input[offset] === 10) offset += 1;
  const out = Buffer.from(input);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const index = offset + pixel * 3;
    const light = out[index] * 0.3 + out[index + 1] * 0.59 + out[index + 2] * 0.11;
    const value = light < 120 ? 0 : 255;
    out[index] = value;
    out[index + 1] = value;
    out[index + 2] = value;
  }
  return out;
}

function headingCode(pdf: Buffer, pageNumber: number, top: number, height: number, width: number): Word | null {
  const dir = fs.mkdtempSync(path.join(process.cwd(), '.form33-tmp-'));
  try {
    execFileSync(bin('pdftoppm'), ['-f', String(pageNumber), '-l', String(pageNumber), '-r', '300', '-x', '0', '-y', String(Math.max(0, Math.round(top))), '-W', String(Math.max(1, Math.round(width))), '-H', String(Math.max(40, Math.round(height))), '-', path.join(dir, 'head')], {
      input: pdf,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    const ppm = fs.readdirSync(dir).find((name) => name.endsWith('.ppm'));
    if (!ppm) return null;
    const source = path.join(dir, ppm);
    fs.writeFileSync(source, thresholdPpm(fs.readFileSync(source)));
    const base = path.join(dir, 'head-ocr');
    execFileSync(bin('tesseract'), [source, base, '-l', 'eng', '--psm', '6', 'tsv'], { stdio: 'pipe' });
    let best: Word | null = null;
    for (const line of fs.readFileSync(`${base}.tsv`, 'utf8').split('\n').slice(1)) {
      const cols = line.split('\t');
      const text = cols[11]?.trim() || '';
      const found = text.toUpperCase().replace(/\s+/g, '').match(/\b(NA|PP|PS|PK|PB|LA|GBLA|GBA|GB)-?\d{1,3}\b/);
      const conf = Number(cols[10]);
      if (!found || !Number.isFinite(conf)) continue;
      const code = found[0].replace(/^([A-Z]+)(\d)/, '$1-$2');
      if (!best || conf > best.conf) best = { text: code, x: Number(cols[6]) || 0, y: top, w: Number(cols[8]) || 40, h: 12, conf };
    }
    return best;
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function ocrPage(pdf: Buffer, pageNumber: number): Word[] {
  const dir = fs.mkdtempSync(path.join(process.cwd(), '.form33-tmp-'));
  try {
    execFileSync(bin('pdftoppm'), ['-f', String(pageNumber), '-l', String(pageNumber), '-r', '300', '-png', '-', path.join(dir, 'page')], {
      input: pdf,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    const image = fs.readdirSync(dir).find((name) => name.endsWith('.png'));
    if (!image) throw new Error('no page image');
    const imagePath = path.join(dir, image);
    const width = fs.readFileSync(imagePath).readUInt32BE(16);
    const base = path.join(dir, 'ocr');
    execFileSync(bin('tesseract'), [imagePath, base, '-l', 'eng', '--psm', '4', 'tsv'], { stdio: 'pipe' });
    const words = fs.readFileSync(`${base}.tsv`, 'utf8').split('\n').slice(1).flatMap((line) => {
      const cols = line.split('\t');
      const text = cols[11]?.trim();
      const conf = Number(cols[10]);
      if (!text || !Number.isFinite(conf) || conf < 0) return [];
      return [{ text, x: Number(cols[6]), y: Number(cols[7]), w: Number(cols[8]) || text.length * 8, h: Number(cols[9]) || 12, conf }];
    });
    const title = words.find((word) => /candidates|assembly/i.test(word.text));
    const symbol = words.find((word) => /symbol/i.test(word.text));
    if (title && symbol && symbol.y > title.y + 24) {
      const code = headingCode(pdf, pageNumber, Math.max(0, symbol.y - 135), 85, width);
      if (code && (!words.some((word) => word.text === code.text && word.conf >= code.conf))) words.push(code);
    }
    return words;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function readForm33Pdf(file: Buffer): Promise<Form33ExtractedRow[]> {
  if (file.length > uploadBytes) throw new BadRequestException('Upload a Form-33 PDF up to 8 MB.');
  assertPdfContent(file);
  const pages = await textWords(new Uint8Array(file));
  let carried = '';
  let sawForm = false;
  const rows: Form33ExtractedRow[] = [];
  for (let index = 0; index < pages.length; index += 1) {
    let words = pages[index];
    if (words.filter((word) => /[A-Za-z]/.test(word.text)).length < 12) {
      try {
        words = ocrPage(file, index + 1);
      } catch {
        throw new BadRequestException('This scanned Form-33 could not be read. Poppler and Tesseract are required for pages without a text layer.');
      }
    }
    const parsed = parsePage(words, carried);
    sawForm = sawForm || parsed.form;
    if (parsed.constituency) carried = parsed.constituency;
    rows.push(...parsed.rows);
  }
  if (!sawForm) throw new BadRequestException('This PDF does not look like an ECP Form-33 list of contesting candidates.');
  if (!rows.length) throw new BadRequestException('No contestant rows could be read from this Form-33. Unreadable cells were not guessed.');
  if (rows.length > 500) throw new BadRequestException('A Form-33 import can contain at most 500 contestants.');
  return rows;
}
