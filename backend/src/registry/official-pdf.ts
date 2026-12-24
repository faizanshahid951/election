import { BadRequestException } from "@nestjs/common";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { assertPdfContent } from "../common/import-file";

const MAX_PAGES = 100;

export type OfficialKind = "parties" | "symbols" | "elections" | "constituencies" | "voters" | "stations";

export type OfficialRow = { values: Record<string, string>; uncertain: string[] };

type Word = { text: string; x: number; y: number };

const CODE = /\b(NA|PP|PS|PK|PB|LA|GBLA|GBA|GB)-?\d{1,3}\b/i;

function bin(name: string) {
  for (const root of ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]) {
    const full = path.join(root, name);
    if (fs.existsSync(full)) return full;
  }
  return name;
}

function cleanCode(value: string) {
  const found = value.toUpperCase().replace(/\s+/g, "").match(CODE);
  if (!found) return "";
  return found[0].replace(/^([A-Z]+)(\d)/, "$1-$2");
}

function digits(value: string) {
  const cleaned = value.replace(/,/g, "").trim();
  return /^\d+$/.test(cleaned) ? cleaned : "";
}

function linesOf(words: Word[], tolerance = 4) {
  const sorted = [...words].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Word[][] = [];
  for (const word of sorted) {
    const line = lines.find((row) => Math.abs(row[0].y - word.y) <= tolerance);
    if (line) line.push(word);
    else lines.push([word]);
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

function textOf(words: Word[]) {
  return linesOf(words).map((line) => line.map((word) => word.text).join(" ")).join("\n");
}

async function textPages(file: Buffer): Promise<Word[][]> {
  assertPdfContent(file);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const standardFontDataUrl = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts/");
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(file), disableWorker: true, isEvalSupported: false, standardFontDataUrl } as never).promise;
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException("This PDF could not be read. Upload a valid official PDF.");
  }
  if (doc.numPages > MAX_PAGES) {
    throw new BadRequestException(`This document has ${doc.numPages} pages. The limit is ${MAX_PAGES} pages, so nothing was imported.`);
  }
  const pages: Word[][] = [];
  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    pages.push(content.items.flatMap((item) => {
      if (!("str" in item) || !item.str.trim()) return [];
      const tx = pdfjs.Util.transform(viewport.transform, item.transform);
      return [{ text: item.str.trim(), x: tx[4], y: tx[5] }];
    }));
  }
  return pages;
}

function ocrImage(image: string): Word[] {
  const base = image.replace(/\.[^.]+$/, "");
  execFileSync(bin("tesseract"), [image, base, "-l", "eng", "--psm", "4", "tsv"], { stdio: "ignore" });
  return fs.readFileSync(`${base}.tsv`, "utf8").split("\n").slice(1).flatMap((line) => {
    const cols = line.split("\t");
    const text = cols[11]?.trim();
    const conf = Number(cols[10]);
    if (!text || !Number.isFinite(conf) || conf < 0) return [];
    return [{ text, x: Number(cols[6]) || 0, y: Number(cols[7]) || 0 }];
  });
}

function ocrPage(file: Buffer, pageNumber: number): Word[] {
  const dir = fs.mkdtempSync(path.join(process.cwd(), ".ecp-tmp-"));
  try {
    execFileSync(bin("pdftoppm"), ["-f", String(pageNumber), "-l", String(pageNumber), "-r", "120", "-png", "-", path.join(dir, "page")], {
      input: file,
      stdio: ["pipe", "ignore", "pipe"],
    });
    const image = fs.readdirSync(dir).find((name) => name.endsWith(".png"));
    if (!image) return [];
    const imagePath = path.join(dir, image);
    let words = ocrImage(imagePath);
    if (!readable(words)) {
      const turned = path.join(dir, "turned.png");
      try {
        execFileSync("sips", ["-r", "270", imagePath, "--out", turned], { stdio: "ignore" });
        const rotated = ocrImage(turned);
        if (useful(rotated) > useful(words)) words = rotated;
      } catch {
        return words;
      }
    }
    return words;
  } catch {
    throw new BadRequestException("This scanned PDF could not be read. Poppler and Tesseract are required for pages without a text layer.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function useful(words: Word[]) {
  return words.filter((word) => /[A-Za-z0-9]/.test(word.text)).length;
}

function readable(words: Word[]) {
  const joined = words.map((word) => word.text).join(" ");
  return useful(words) >= 12 && /\b(polling|poling|constituency|census|election|school|party|voter|symbol|extent|form)\b/i.test(joined);
}

function textLayerUsable(words: Word[]) {
  const letters = words.reduce((sum, word) => sum + (word.text.match(/[A-Za-z]/g)?.length || 0), 0);
  return useful(words) >= 8 && letters >= 20;
}

async function pagesOf(file: Buffer, preferText = false) {
  const text = await textPages(file);
  return text.map((words, index) => (readable(words) || (preferText && textLayerUsable(words)) ? words : ocrPage(file, index + 1)));
}

function blank(headers: string[], values: Record<string, string>, uncertain: string[]): OfficialRow {
  const row: Record<string, string> = {};
  for (const header of headers) row[header] = values[header] || "";
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith("_") && value) row[key] = value;
  }
  return { values: row, uncertain };
}

function flatten(pages: Word[][]) {
  return pages.flatMap((words, index) => words.map((word) => ({ ...word, y: word.y + index * 10000 })));
}

function cellText(words: Word[]) {
  return linesOf(words, 2).map((line) => line.map((word) => word.text).join(" ")).join(" ").replace(/\s+/g, " ").trim();
}

function partyCellText(words: Word[]) {
  return cellText(words).replace(/\+/g, "-").replace(/\s+/g, " ").trim();
}

function readParties(pages: Word[][]): OfficialRow[] {
  let headerPage = -1;
  let headerY = 0;
  let serialX = 0;
  let nameX = 0;
  let headX = 0;
  let addressX = 0;
  pages.forEach((words, index) => {
    if (headerPage >= 0) return;
    for (const line of linesOf(words, 8)) {
      const text = line.map((word) => word.text).join(" ");
      if (!/political/i.test(text) || !/head|leader|president|chairman/i.test(text)) continue;
      const name = line.find((word) => /name/i.test(word.text));
      const head = line.find((word) => /head|leader|president|chairman/i.test(word.text));
      if (!name || !head) continue;
      headerPage = index;
      headerY = Math.min(...line.map((word) => word.y));
      serialX = line.find((word) => /^s(r)?\.?$/i.test(word.text) || /serial/i.test(word.text))?.x ?? name.x - 50;
      nameX = name.x;
      headX = head.x;
      addressX = line.find((word) => /address/i.test(word.text))?.x ?? head.x + 160;
    }
  });
  if (headerPage < 0 || !(headX > nameX)) return [];
  const bodyX = new Map<number, number>();
  pages.forEach((words, index) => {
    for (const word of words) {
      if (index === headerPage && word.y <= headerY + 8) continue;
      if (!/[A-Za-z]{2,}/.test(word.text)) continue;
      const bin = Math.floor(word.x / 10) * 10;
      bodyX.set(bin, (bodyX.get(bin) || 0) + 1);
    }
  });
  const valley = (from: number, to: number) => {
    let best = from;
    let least = Number.POSITIVE_INFINITY;
    const start = Math.floor(from / 10) * 10;
    for (let x = start; x < to; x += 10) {
      const count = bodyX.get(x) || 0;
      if (count < least) {
        least = count;
        best = x;
      }
    }
    return best;
  };
  const serialEnd = valley(serialX, nameX + 20);
  const nameEnd = valley(nameX + 40, headX);
  const headEnd = valley(headX, addressX);
  const headers = ["source_reference", "full_name", "party_head", "short_name", "party_code", "election_symbol", "needs_review"];
  const rows: OfficialRow[] = [];
  pages.forEach((words, index) => {
    const names = words
      .filter((word) => word.x >= serialEnd && word.x < nameEnd && (index !== headerPage || word.y > headerY + 8) && /[A-Za-z]{2,}/.test(word.text))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const clusters: Word[][] = [];
    for (const word of names) {
      const last = clusters[clusters.length - 1];
      const maxY = last ? Math.max(...last.map((item) => item.y)) : Number.NEGATIVE_INFINITY;
      if (!last || word.y - maxY > 8) clusters.push([word]);
      else last.push(word);
    }
    clusters.forEach((cluster, clusterIndex) => {
      const full = partyCellText(cluster);
      if (!/[A-Za-z]{4,}/.test(full)) return;
      const minY = Math.min(...cluster.map((word) => word.y));
      const maxY = Math.max(...cluster.map((word) => word.y));
      const previous = clusters[clusterIndex - 1];
      const next = clusters[clusterIndex + 1];
      const top = previous ? (Math.max(...previous.map((word) => word.y)) + minY) / 2 : minY - 8;
      const bottom = next ? (maxY + Math.min(...next.map((word) => word.y))) / 2 : maxY + 12;
      const serialWords = words.filter((word) => word.x < serialEnd && word.x > serialX - 30 && word.y >= minY - 8 && word.y <= maxY + 8);
      const serial = cellText(serialWords);
      const head = partyCellText(words.filter((word) => word.x >= nameEnd && word.x < headEnd && word.y >= top && word.y < bottom))
        .replace(/(?:^|\s)\+?\d[\d\s-]{5,}\d/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const review = /[A-Za-z]{4,}/.test(serial) && !/\d/.test(serial);
      rows.push(blank(
        headers,
        { source_reference: serial, full_name: full, party_head: head, needs_review: review ? "yes" : "" },
        review ? ["source_reference", "full_name", "party_head"] : [],
      ));
    });
  });
  return rows;
}

function readSymbols(words: Word[]): OfficialRow[] {
  const lines = linesOf(words, 3);
  const header = lines.find((line) => /symbol/i.test(line.map((word) => word.text).join(" ")) && /party|name/i.test(line.map((word) => word.text).join(" ")));
  if (!header) return [];
  const nameX = (header.find((word) => /party/i.test(word.text))?.x ?? 150) - 40;
  const symbolWord = header.filter((word) => /symbol/i.test(word.text)).sort((a, b) => a.x - b.x)[0];
  const symbolX = (symbolWord?.x ?? 390) - 20;
  const codeX = (header.find((word) => /cod/i.test(word.text))?.x ?? symbolX + 110) - 16;
  const rows: OfficialRow[] = [];
  for (const line of lines) {
    if (line[0].y <= header[0].y + 2) continue;
    const serial = line.find((word) => word.x < nameX - 4 && /^\d{1,3}$/.test(word.text));
    if (!serial) continue;
    const name = line.filter((word) => word.x >= nameX && word.x < symbolX).map((word) => word.text).join(" ").trim();
    const symbol = line.filter((word) => word.x >= symbolX && word.x < codeX).map((word) => word.text).join(" ").trim();
    if (!name) continue;
    rows.push(blank(
      ["party_code", "short_name", "full_name", "election_symbol", "party_head"],
      { full_name: name, election_symbol: symbol },
      ["party_code", "short_name"],
    ));
  }
  return rows;
}

function readDate(text: string) {
  const month = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(\d{4})\b/i);
  if (month) {
    const names = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const index = names.indexOf(month[2].toLowerCase());
    return `${month[3]}-${String(index + 1).padStart(2, "0")}-${month[1].padStart(2, "0")}`;
  }
  const dotted = text.match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/);
  if (dotted) return `${dotted[3]}-${dotted[2]}-${dotted[1]}`;
  return "";
}

function readElection(text: string): OfficialRow[] {
  const poll = text.match(/(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s+\d{4}|\d{2}\.\d{2}\.\d{4})(?:\s+\S+){0,6}\s+poll date|poll date[\s\S]{0,80}?(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s+\d{4}|\d{2}\.\d{2}\.\d{4})/i);
  const everyDate = [...text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(\d{4})\b/gi)].map((match) => readDate(match[0]));
  const uniqueDates = [...new Set(everyDate.filter(Boolean))];
  const date = readDate(poll?.[1] || poll?.[2] || "") || (uniqueDates.length === 1 ? uniqueDates[0] : "");
  const title = /general election/i.test(text) ? "General Elections" : /election programme/i.test(text) ? "Election Programme" : "Election";
  const uncertain = ["election_code", "election_category", "assembly_code", "status"];
  if (!date) uncertain.push("election_date");
  return [blank(
    ["election_code", "title", "election_category", "assembly_code", "election_date", "year", "status"],
    { title, election_date: date, year: date.slice(0, 4) },
    uncertain,
  )];
}

function provinceOf(text: string) {
  if (/islamabad/i.test(text) && /capital/i.test(text)) return "Islamabad";
  if (/gilgit/i.test(text)) return "Gilgit-Baltistan";
  if (/ajk|azad jammu/i.test(text)) return "AJK";
  if (/khyber/i.test(text)) return "Khyber Pakhtunkhwa";
  if (/balochistan/i.test(text)) return "Balochistan";
  if (/sindh/i.test(text)) return "Sindh";
  if (/punjab/i.test(text)) return "Punjab";
  return "";
}

function assemblyOf(text: string) {
  if (/national assembly/i.test(text)) return "NA";
  if (/provincial assembly/i.test(text)) return "PA";
  return "";
}

function readConstituencies(text: string): OfficialRow[] {
  const provinces = [
    [/gilgit/i, "Gilgit-Baltistan"],
    [/ajk|azad jammu/i, "AJK"],
    [/khyber/i, "Khyber Pakhtunkhwa"],
    [/balochistan/i, "Balochistan"],
    [/sindh/i, "Sindh"],
    [/punjab/i, "Punjab"],
  ].filter(([pattern]) => (pattern as RegExp).test(text)).map(([, name]) => name as string);
  const province = provinces.length === 1 ? provinces[0] : "";
  const national = /national assembly/i.test(text);
  const provincial = /provincial assembly/i.test(text);
  const assembly = national && !provincial ? "NA" : provincial && !national ? "PA" : "";
  const rows: OfficialRow[] = [];
  const pattern = /\b((?:NA|PP|PS|PK|PB|LA|GBLA|GBA|GB)-?\d{1,3})\s+([^\n]+)/gi;
  const marks = [...text.matchAll(pattern)];
  marks.forEach((mark, index) => {
    const code = cleanCode(mark[1]);
    const start = (mark.index || 0) + matchLength(mark);
    const end = marks[index + 1]?.index ?? text.length;
    const rest = text.slice(start, end);
    let name = mark[2].replace(/\s+/g, " ").trim();
    const extentAt = rest.search(/\([a-z]\)|\([ivx]+\)/i);
    const following = (extentAt >= 0 ? rest.slice(0, extentAt) : rest.split(/\n\s*\n/)[0] || "").replace(/\s+/g, " ").trim();
    if (following && !/extent of constituency|no\. and name/i.test(following) && following.length < 80) name = `${name} ${following}`.replace(/\s+/g, " ").trim();
    const extent = (extentAt >= 0 ? rest.slice(extentAt) : "").replace(/\s+/g, " ").replace(/page\s+\d+\s+of\s+\d+/ig, "").trim();
    const uncertain = ["election_code", "district", "registered_voters"];
    if (!province) uncertain.push("province");
    if (!assembly) uncertain.push("assembly_code");
    rows.push(blank(
      ["election_code", "constituency_code", "constituency_name", "assembly_code", "province", "district", "male_registered_voters", "female_registered_voters", "registered_voters", "extent_of_constituency"],
      { constituency_code: code, constituency_name: name, assembly_code: assembly, province, extent_of_constituency: extent },
      uncertain,
    ));
  });
  return rows;
}

function matchLength(match: RegExpMatchArray) {
  return match[0].length;
}

function isTotalLine(line: Word[]) {
  const text = line.map((word) => word.text).join(" ");
  return /^\s*(grand\s+)?total\b/i.test(text) || line.some((word) => /^(grand|total)$/i.test(word.text));
}

function readVoters(words: Word[]): OfficialRow[] {
  const lines = linesOf(words, 4);
  const document = textOf(words);
  const rows: OfficialRow[] = [];
  for (const line of lines) {
    if (isTotalLine(line)) continue;
    const codeWord = line.find((word) => cleanCode(word.text));
    if (!codeWord) continue;
    const code = cleanCode(codeWord.text);
    const nearby = lines.filter((item) => item[0].y >= line[0].y - 2 && item[0].y <= line[0].y + 36 && !isTotalLine(item));
    const numbers = nearby
      .flatMap((item) => item)
      .filter((word) => word.x > codeWord.x && digits(word.text) && !word.text.includes("%") && Number(digits(word.text)) >= 100)
      .sort((a, b) => a.x - b.x)
      .slice(0, 3)
      .map((word) => digits(word.text));
    if (numbers.length < 3) continue;
    const name = nearby
      .filter((item) => item !== line)
      .flatMap((item) => item)
      .filter((word) => word.x < 280 && /[A-Za-z]/.test(word.text) && !cleanCode(word.text) && !digits(word.text) && !/^(grand|total)$/i.test(word.text))
      .map((word) => word.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const [male, female, total] = numbers;
    rows.push(blank(
      ["election_code", "constituency_code", "constituency_name", "assembly_code", "province", "district", "male_registered_voters", "female_registered_voters", "registered_voters", "extent_of_constituency"],
      {
        constituency_code: code,
        constituency_name: name,
        male_registered_voters: male,
        female_registered_voters: female,
        registered_voters: total,
        province: provinceOf(document),
        assembly_code: assemblyOf(document) || (/^PP|^PS|^PK|^PB/i.test(code) ? "PA" : /^NA/i.test(code) ? "NA" : ""),
      },
      ["election_code", "district", ...(name ? [] : ["constituency_name"])],
    ));
  }
  return rows;
}

type Station = {
  no: string;
  name: string;
  gender: string;
  male: number;
  female: number;
  total: number;
  areas: number;
  subtotal: number | null;
};

function readStations(pages: Word[][]): { rows: OfficialRow[]; officialTotal: number | null } {
  const stations: (Station & { y: number })[] = [];
  const blocks: { y: number; male: number; female: number; total: number }[] = [];
  let grand: { male: number; female: number; total: number } | null = null;
  let constituency = "";
  const titled = (value: string) => value ? value[0].toUpperCase() + value.slice(1).toLowerCase() : "";
  for (const [pageIndex, words] of pages.entries()) {
    const shift = pageIndex * 10000;
    const joined = textOf(words);
    if (!constituency) {
      const found = joined.match(/((?:NA|PP|PS|PK|PB|LA|GBLA|GBA|GB)-?\d{1,3})/i);
      if (found && /constituency/i.test(joined)) constituency = cleanCode(found[1]);
    }
    const lines = linesOf(words, 3);
    const header = lines.find((line) => line.filter((word) => /^male$/i.test(word.text)).length >= 1 && line.some((word) => /^total$/i.test(word.text)));
    const males = (header || []).filter((word) => /^male$/i.test(word.text)).sort((a, b) => a.x - b.x);
    const females = (header || []).filter((word) => /^female$/i.test(word.text)).sort((a, b) => a.x - b.x);
    const totals = (header || []).filter((word) => /^total$/i.test(word.text)).sort((a, b) => a.x - b.x);
    const voter = males[0] && females[0] && totals[0]
      ? { male: males[0].x, female: females[0].x, total: totals[0].x, booth: males[1]?.x ?? totals[0].x + 80 }
      : null;
    const labels: { no: string; name: string; gender: string; y: number }[] = [];
    for (const line of lines) {
      const dashed = line.find((word) => word.x < 160 && /^\d{1,3}\s*[-–—•]/.test(word.text));
      const bare = line.find((word) => word.x < 90 && /^\d{1,3}$/.test(word.text));
      const dashWord = bare ? line.find((word) => word.x > bare.x && word.x < bare.x + 50 && /^[-–—•]/.test(word.text)) : undefined;
      const starter = dashed || (bare && dashWord ? { text: `${bare.text} ${dashWord.text}`, x: bare.x } : undefined);
      if (!starter) continue;
      const rest = line.filter((word) => word.x > starter.x + 2 && word.x < 200 && word !== dashWord).map((word) => word.text).join(" ");
      const after = starter.text.replace(/^\d{1,3}\s*[-–—•]\s*/, "");
      const blob = `${starter.text} ${rest}`;
      if (!/[A-Za-z]{4}/.test(`${after} ${rest}`)) continue;
      const gender = (blob.match(/\(\s*(male|female|combined)\s*\)/i) || [])[1] || "";
      const name = `${after} ${rest}`.replace(/\(\s*(male|female|combined)\s*\)/ig, " ").replace(/\s+/g, " ").trim();
      if (!name) continue;
      labels.push({ no: String(Number(starter.text.match(/\d+/)![0])), name, gender: titled(gender), y: line[0].y + shift });
    }
    for (const label of labels) {
      const same = stations.find((station) => station.no === label.no && Math.abs(station.y - label.y) < 30);
      if (same) {
        if (label.name && !same.name.toLowerCase().includes(label.name.toLowerCase())) same.name = `${same.name} ${label.name}`.replace(/\s+/g, " ").trim();
        if (label.gender) same.gender = label.gender;
      } else stations.push({ ...label, male: 0, female: 0, total: 0, areas: 0, subtotal: null });
    }
    for (const line of lines) {
      const lineText = line.map((word) => word.text).join(" ");
      const y = line[0].y + shift;
      if (/grand\s*total/i.test(lineText) && voter) {
        const cells = columnNumbers(line, voter);
        if (cells.male != null && cells.female != null && cells.total != null) grand = { male: cells.male, female: cells.female, total: cells.total };
        continue;
      }
      const nearest = stations
        .filter((station) => Math.abs(station.y - y) < 28 && station.y >= shift && station.y < shift + 10000)
        .sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0];
      const gender = (lineText.match(/\(\s*(male|female|combined)\s*\)/i) || [])[1] || "";
      const census = line.some((word) => /^\d{9}$/.test(word.text));
      if (nearest && !census && gender && line.some((word) => word.x < 180)) {
        const extra = line
          .filter((word) => word.x < 180 && /[A-Za-z]/.test(word.text) && !/^\d{1,3}(?:\s*[-–—•]|$)/.test(word.text) && !/^(total|male|female|grand|subtotal)$/i.test(word.text))
          .map((word) => word.text)
          .join(" ")
          .replace(/\(\s*(male|female|combined)\s*\)/ig, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (extra && extra.length < 80 && !nearest.name.toLowerCase().includes(extra.toLowerCase())) nearest.name = `${nearest.name} ${extra}`.replace(/\s+/g, " ").trim();
        if (gender) nearest.gender = titled(gender);
      }
      if (!voter || !census) continue;
      const cells = columnNumbers(line, voter);
      if (cells.male == null && cells.female == null && cells.total == null) continue;
      blocks.push({
        y,
        male: cells.male || 0,
        female: cells.female || 0,
        total: cells.total != null ? cells.total : (cells.male || 0) + (cells.female || 0),
      });
    }
  }
  for (const block of blocks) {
    const station = stations.slice().sort((a, b) => Math.abs(a.y - block.y) - Math.abs(b.y - block.y))[0];
    if (!station || Math.abs(station.y - block.y) > 260) continue;
    station.male += block.male;
    station.female += block.female;
    station.total += block.total;
    station.areas += 1;
  }
  if (stations.length < 10) {
    const seen = new Set(stations.map((station) => `${station.no}|${station.name.toLowerCase()}`));
    for (const [pageIndex, words] of pages.entries()) {
      const parts = textOf(words).split(/(?=\(\s*(?:male|female|combined)\s*\))/i);
      for (const part of parts) {
        const gender = (part.match(/\(\s*(male|female|combined)\s*\)/i) || [])[1] || "";
        if (!gender || !/school|office|college|station/i.test(part)) continue;
        const name = part.replace(/\(\s*(?:male|female|combined)\s*\)/ig, " ").replace(/[^A-Za-z0-9,.'() -]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
        if (name.length < 8) continue;
        const key = `|${name.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        stations.push({ no: "", name, gender: titled(gender), male: 0, female: 0, total: 0, areas: 0, subtotal: null, y: pageIndex * 10000 });
      }
    }
  }
  const rows = stations.filter((station) => station.name).map((station) => {
    const total = station.subtotal != null && station.subtotal !== station.total ? station.subtotal : station.total;
    const mismatch = station.subtotal != null && station.subtotal !== station.total;
    const uncertain = [
      ...(station.no ? [] : ["station_no"]),
      ...(station.areas ? [] : ["male_voters", "female_voters", "total_assigned_voters"]),
      ...(station.gender ? [] : ["gender_type"]),
      ...(constituency ? [] : ["constituency_code"]),
    ];
    return blank(
      ["constituency_code", "station_no", "station_name", "gender_type", "male_voters", "female_voters", "total_assigned_voters"],
      {
        constituency_code: constituency,
        station_no: station.no,
        station_name: station.name,
        gender_type: station.gender,
        male_voters: String(station.male),
        female_voters: String(station.female),
        total_assigned_voters: String(total),
        ...(mismatch ? { _reconciliation: `Station ${station.no} subtotal ${station.subtotal} does not match its areas.` } : {}),
      },
      uncertain,
    );
  });
  return { rows, officialTotal: grand?.total ?? null };
}

function columnNumbers(line: Word[], voter: { male: number; female: number; total: number; booth: number }) {
  const centers = [
    { name: "male" as const, x: voter.male },
    { name: "female" as const, x: voter.female },
    { name: "total" as const, x: voter.total },
  ];
  const found: { male: number | null; female: number | null; total: number | null } = { male: null, female: null, total: null };
  for (const word of line) {
    if (word.x >= (voter.total + voter.booth) / 2) continue;
    const value = digits(word.text);
    if (!value || value.length === 9 || value.length > 7) continue;
    const nearest = centers.slice().sort((a, b) => Math.abs(a.x - word.x) - Math.abs(b.x - word.x))[0];
    if (Math.abs(nearest.x - word.x) > 34) continue;
    if (found[nearest.name] == null) found[nearest.name] = Number(value);
  }
  return found;
}

function mergeConstituencies(rows: OfficialRow[]) {
  const byCode = new Map<string, OfficialRow>();
  const rest: OfficialRow[] = [];
  for (const row of rows) {
    const code = row.values.constituency_code;
    if (!code) {
      rest.push(row);
      continue;
    }
    const current = byCode.get(code.toLowerCase());
    if (!current) {
      byCode.set(code.toLowerCase(), row);
      continue;
    }
    for (const [key, value] of Object.entries(row.values)) {
      if (value && !current.values[key]) current.values[key] = value;
    }
    current.uncertain = current.uncertain.filter((field) => !current.values[field]);
  }
  return [...byCode.values(), ...rest];
}

export async function readOfficialPdf(file: Buffer, moduleName: string): Promise<{ rows: OfficialRow[]; officialTotal: number | null }> {
  const pages = await pagesOf(file, moduleName === "parties");
  const words = flatten(pages);
  const text = textOf(words);
  const hasSeat = /\b(NA|PP|PS|PK|PB|LA|GBLA|GBA|GB)-\d{1,3}\b/i.test(text);
  if (/form\s*-?\s*33|form\s*-?\s*32/i.test(text)) {
    throw new BadRequestException("Form-33 and Form-32 belong to the Candidates or Ballot import, not this list.");
  }
  let kind: OfficialKind | null = null;
  let rows: OfficialRow[] = [];
  let officialTotal: number | null = null;
  if (/form\s*-?\s*7|extent of constituency/i.test(text) && !/list of polling stations|form\s*-?\s*28/i.test(text)) {
    kind = "constituencies";
    rows = readConstituencies(text);
  } else if (/form\s*-?\s*28|list of pol+ing stations/i.test(text) || (/census bl/i.test(text) && /pol+ing station|voters assigned/i.test(text))) {
    kind = "stations";
    const stations = readStations(pages);
    rows = stations.rows;
    officialTotal = stations.officialTotal;
  } else if (/election symbol|name of symbol/i.test(text)) {
    const symbols = readSymbols(words);
    if (symbols.length) {
      kind = "symbols";
      rows = symbols;
    }
  }
  if (!kind && /political part/i.test(text) && /party head|party leader|enlisted political/i.test(text)) {
    kind = "parties";
    rows = readParties(pages);
  } else if (!kind && /registered men and women voters|disaggregated data of registered/i.test(text) && hasSeat) {
    kind = "voters";
    rows = readVoters(words);
  } else if (!kind && /district/i.test(text) && /voter/i.test(text) && !hasSeat) {
    throw new BadRequestException("This voter file is arranged by district. A constituency code is required, so nothing was imported.");
  } else if (!kind && /poll date|election programme|election program|general election/i.test(text)) {
    kind = "elections";
    rows = readElection(text);
  }
  if (!kind || rows.length < 1) {
    throw new BadRequestException("This PDF does not match a supported ECP party list, symbol list, election notice, Form-7, constituency voter list, or Form-28.");
  }
  const allowed: Record<string, OfficialKind[]> = {
    parties: ["parties"],
    elections: ["elections"],
    constituencies: ["constituencies", "voters"],
    stations: ["stations"],
  };
  if (!allowed[moduleName]?.includes(kind)) {
    throw new BadRequestException(`This file is a ${kind} document. Open the matching import.`);
  }
  if (kind === "constituencies" || kind === "voters") rows = mergeConstituencies(rows);
  return { rows, officialTotal };
}
