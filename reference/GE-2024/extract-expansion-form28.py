"""Extract the first 10 Form-28 stations whose area rows match the printed station total."""

import csv
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PDF_DIR = ROOT / "form-28" / "expansion"
OUT_SEATS = ROOT / "GE-2024-Expansion-Constituencies.csv"
OUT_STATIONS = ROOT / "GE-2024-Expansion-Polling-Stations.csv"

PLANNED = [
    ("NA-104.pdf", "Punjab", "National"),
    ("NA-105.pdf", "Punjab", "National"),
    ("NA-60.pdf", "Punjab", "National"),
    ("PP-06.pdf", "Punjab", "Provincial"),
    ("PP-10.pdf", "Punjab", "Provincial"),
    ("NA-193.pdf", "Sindh", "National"),
    ("NA-195.pdf", "Sindh", "National"),
    ("NA-196.pdf", "Sindh", "National"),
    ("PS-03.pdf", "Sindh", "Provincial"),
    ("PS-04.pdf", "Sindh", "Provincial"),
    ("NA-24.pdf", "Khyber Pakhtunkhwa", "National"),
    ("NA-26.pdf", "Khyber Pakhtunkhwa", "National"),
    ("PK-100.pdf", "Khyber Pakhtunkhwa", "Provincial"),
    ("PK-101.pdf", "Khyber Pakhtunkhwa", "Provincial"),
    ("PK-105.pdf", "Khyber Pakhtunkhwa", "Provincial"),
    ("NA-256.pdf", "Balochistan", "National"),
    ("NA-257.pdf", "Balochistan", "National"),
    ("PB-05.pdf", "Balochistan", "Provincial"),
    ("PB-10.pdf", "Balochistan", "Provincial"),
    ("PB-11.pdf", "Balochistan", "Provincial"),
]

TOTAL_RE = re.compile(r"\bTotal\s+(\d+)\s+(\d+)\s+(\d+)\b", re.I)
TRIPLE_RE = re.compile(r"(?<!\d)(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})(?!\d)")
CODE_RE = re.compile(r"\b((?:NA|PP|PS|PK|PB)-\d+)\b", re.I)
HEADER_WORDS = ("s.no", "electoral", "census", "in case", "polling booth", "number of", "name of", "block code", "form-28", "election commission")


def left_text(line: str) -> str:
    return re.sub(r"\s+", " ", line[:48]).strip()


def station_type(name: str, male: int, female: int) -> str:
    lowered = name.lower()
    if "combined" in lowered:
        return "Combined"
    if "female" in lowered and "male" not in lowered.replace("female", ""):
        return "Female"
    if "male" in lowered and "female" not in lowered:
        return "Male"
    if female == 0 and male > 0:
        return "Male"
    if male == 0 and female > 0:
        return "Female"
    return "Combined"


def clean_name(number: str, parts: list[str]) -> tuple[str, str]:
    text = re.sub(r"\s+", " ", " ".join(parts)).strip(" -")
    text = re.sub(r"^(?:\d+\s+)+\d*\s*", "", text)
    match = re.search(r"(\d+)\s*[-–]\s+(.+)", text)
    if match and len(match.group(2)) >= 6:
        number = match.group(1)
        text = match.group(2).strip()
    if number:
        text = re.sub(rf"(?<=\s){re.escape(number)}(?=\s)", " ", text)
    text = re.sub(r"\s+", " ", text).strip(" -.,")
    return number, text


def station_label(block: list[str]) -> tuple[str, str, int]:
    number = ""
    parts: list[str] = []
    start = len(block)
    for offset, line in enumerate(reversed(block)):
        left = left_text(line)
        if not left:
            continue
        lowered = left.lower()
        if any(word in lowered for word in HEADER_WORDS):
            break
        if re.fullmatch(r"\d+", left):
            if parts and not number:
                number = left
                break
            continue
        if re.search(r"\d{6,}", left):
            continue
        parts.append(left)
        start = len(block) - offset - 1
    parts.reverse()
    return (*clean_name(number, parts), start)


def header_meta(text: str, filename: str) -> tuple[str, str]:
    compact = re.sub(r"\s+", " ", text[:8000])
    code = ""
    name = ""
    patterns = [
        r"Constituency No\.?\s+((?:NA|PP|PS|PK|PB)-\d+)\s+([A-Za-z][A-Za-z0-9 .,'/-]{2,80}?)(?:\s+for\b|\s+the conduct)",
        r"constituency\s*:\s*((?:NA|PP|PS|PK|PB)-[\d]+)\s*[-–]\s*([A-Z0-9 .,'/-]{2,80})",
        r"Election to the:?\s*((?:NA|PP|PS|PK|PB)-[\d]+\s+[A-Za-z][A-Za-z0-9 .,'/-]{2,60})",
    ]
    for pattern in patterns:
        found = re.search(pattern, compact, re.I)
        if not found:
            continue
        if found.lastindex == 2:
            code = found.group(1).upper()
            name = found.group(2).strip(" -.")
        else:
            blob = found.group(1)
            code_match = CODE_RE.search(blob)
            if code_match:
                code = code_match.group(1).upper()
                name = blob[code_match.end() :].strip(" -.")
        break
    if not code:
        stem = Path(filename).stem.upper().replace("_", "-")
        code_match = CODE_RE.search(stem)
        code = code_match.group(1).upper() if code_match else stem
    name = re.sub(r"\s+", " ", name).strip(" -.")
    name = re.sub(r"\s+for$", "", name, flags=re.I)
    if name.isupper():
        name = name.title()
    name = name.replace("T.T.Singh", "T.T. Singh").replace("T.T. Singh", "Toba Tek Singh")
    return code, name or code


def district_of(name: str) -> str:
    head = re.split(r"\s*-\s*|\s+cum\s+", name, maxsplit=1, flags=re.I)[0]
    head = re.sub(r"\s+[IVX]+$", "", head).strip()
    return head or name


def ocr_text(path: Path, max_pages: int = 14) -> str:
    info = subprocess.check_output(["pdfinfo", str(path)], text=True, errors="replace")
    pages = 1
    match = re.search(r"Pages:\s+(\d+)", info)
    if match:
        pages = min(int(match.group(1)), max_pages)
    work = Path("/tmp/ge2024-ocr") / path.stem
    work.mkdir(parents=True, exist_ok=True)
    subprocess.check_call(["pdftoppm", "-r", "130", "-f", "1", "-l", str(pages), "-png", str(path), str(work / "page")])
    chunks = []
    for image in sorted(work.glob("page-*.png")):
        chunks.append(subprocess.check_output(["tesseract", str(image), "stdout", "--psm", "6"], text=True, errors="replace"))
        chunks.append("\f")
    return "".join(chunks)


def document_text(path: Path) -> tuple[str, str]:
    text = subprocess.check_output(["pdftotext", "-layout", str(path), "-"], text=True, errors="replace")
    if len(TOTAL_RE.findall(text)) >= 8 and len(text) > 4000:
        return text, "pdftotext"
    return ocr_text(path), "tesseract"


def extract_pdf(path, text=None, source=None):
    if text is None:
        text, source = document_text(path)
    code, name = header_meta(text, path.name)
    file_code = CODE_RE.search(path.stem.upper().replace("_", "-"))
    if file_code and (not CODE_RE.fullmatch(code) or code.split("-")[0] != file_code.group(1).split("-")[0]):
        code = file_code.group(1)
    pages = text.split("\f")
    accepted = []
    skipped = []
    seen_numbers = set()
    for page_no, page in enumerate(pages, 1):
        lines = page.splitlines()
        totals = []
        for index, line in enumerate(lines):
            match = TOTAL_RE.search(line.strip())
            if not match:
                continue
            male, female, total = (int(match.group(i)) for i in (1, 2, 3))
            if male + female != total or total < 1:
                continue
            totals.append((index, male, female, total))
        for order, (index, male, female, total) in enumerate(totals):
            start = totals[order - 1][0] + 1 if order else 0
            block = lines[start:index]
            area_male = area_female = area_total = 0
            area_rows = 0
            for line in block:
                if re.search(r"\bTotal\b", line, re.I):
                    continue
                triples = []
                for triple in TRIPLE_RE.finditer(line):
                    row_male, row_female, row_total = (int(triple.group(i)) for i in (1, 2, 3))
                    if row_male + row_female == row_total and 20 <= row_total < 20000:
                        triples.append((row_male, row_female, row_total))
                if not triples:
                    continue
                row_male, row_female, row_total = triples[-1]
                area_male += row_male
                area_female += row_female
                area_total += row_total
                area_rows += 1
            number, station_name, _start = station_label(block)
            if not number or not station_name or len(station_name) < 6:
                skipped.append(f"page {page_no} unnamed total {total}")
                continue
            if area_rows == 0 or area_male != male or area_female != female or area_total != total:
                skipped.append(f"{number} {station_name[:40]} area {area_male}/{area_female}/{area_total} printed {male}/{female}/{total}")
                continue
            if number in seen_numbers:
                skipped.append(f"duplicate station {number}")
                continue
            seen_numbers.add(number)
            accepted.append(
                {
                    "station_number": number,
                    "station_name": station_name,
                    "station_type": station_type(station_name, male, female),
                    "male_registered_voters": male,
                    "female_registered_voters": female,
                    "total_registered_voters": total,
                    "source_filename": path.name,
                    "source_page": page_no,
                }
            )
            if len(accepted) == 10:
                return code, name, accepted, skipped
    if source == "pdftotext":
        print(f"  text layer kept {len(accepted)} stations for {path.name}; trying OCR", flush=True)
        text = ocr_text(path)
        return extract_pdf(path, text, "tesseract")
    return code, name, accepted, skipped


def main():
    seats = []
    stations = []
    problems = []
    for filename, province, assembly in PLANNED:
        path = PDF_DIR / filename
        if not path.exists():
            problems.append(f"missing {filename}")
            continue
        code, name, accepted, skipped = extract_pdf(path)
        print(f"{code} {name}: {len(accepted)} stations, skipped {len(skipped)}", flush=True)
        if len(accepted) < 10:
            problems.append(f"{filename} produced {len(accepted)} valid stations")
            for item in skipped[:8]:
                print("  skip", item)
            continue
        male = sum(row["male_registered_voters"] for row in accepted)
        female = sum(row["female_registered_voters"] for row in accepted)
        total = sum(row["total_registered_voters"] for row in accepted)
        if male + female != total:
            problems.append(f"{code} voter sum mismatch")
        seats.append(
            {
                "constituency_code": code,
                "constituency_name": name,
                "assembly": "NA" if assembly == "National" else "PA",
                "province": province,
                "election_code": "GE-2024",
                "simulation_male_voters": male,
                "simulation_female_voters": female,
                "simulation_registered_voters": total,
                "verified_station_count": 10,
                "status": "verified-selected-stations",
                "form28_filename": filename,
                "district": district_of(name),
                "notes": "Registered voters are the sum of 10 Form-28 stations whose area rows match the printed station total. They are not the official full-constituency total.",
            }
        )
        for row in accepted:
            stations.append({"constituency_code": code, **row})
    if problems:
        raise SystemExit("\n".join(problems))
    with OUT_SEATS.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(seats[0].keys()))
        writer.writeheader()
        writer.writerows(seats)
    with OUT_STATIONS.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(stations[0].keys()))
        writer.writeheader()
        writer.writerows(stations)
    print(f"wrote {len(seats)} constituencies and {len(stations)} stations")


if __name__ == "__main__":
    main()
