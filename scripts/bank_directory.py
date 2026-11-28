"""Shared output format for the bank directory refresh scripts."""

import csv
import gzip
from html import unescape
import io
from pathlib import Path
import re
from urllib.parse import urljoin
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zipfile import ZipFile


TARGET = Path(__file__).resolve().parents[1] / "apps/api/internal/banks/data"
BIC = re.compile(r"[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?")
XLSX_NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def download(url):
    with urlopen(Request(url, headers={"User-Agent": "Helvetly bank directory refresh"}), timeout=45) as response:
        return response.read()


def find_link(page, pattern):
    match = re.search(pattern, download(page).decode("utf-8"))
    if not match:
        raise ValueError(f"Could not find the current download at {page}")
    return urljoin(page, unescape(match[1]))


def workbook_rows(payload):
    with ZipFile(io.BytesIO(payload)) as workbook:
        strings = [
            "".join(item.itertext())
            for item in ElementTree.fromstring(workbook.read("xl/sharedStrings.xml")).findall("s:si", XLSX_NS)
        ]
        sheet = ElementTree.fromstring(workbook.read("xl/worksheets/sheet1.xml"))
    for row in sheet.findall(".//s:row", XLSX_NS):
        cells = {}
        for cell in row.findall("s:c", XLSX_NS):
            value = cell.findtext("s:v", "", XLSX_NS)
            if value:
                column = re.match(r"[A-Z]+", cell.attrib["r"])[0]
                cells[column] = strings[int(value)] if cell.get("t") == "s" else value
        if cells:
            yield cells


def write_extract(country, sources, rows, code_pattern, minimum):
    data = {}
    for code, name, bic in rows:
        name = " ".join(name.split())
        if not re.fullmatch(code_pattern, code) or not name or bic and not BIC.fullmatch(bic):
            raise ValueError(f"Invalid {country} record for {code!r}")
        if code in data and data[code] != (name, bic):
            raise ValueError(f"Duplicate {country} bank code {code}")
        data[code] = (name, bic)
    if len(data) < minimum:
        raise ValueError(f"Unexpectedly few {country} records: {len(data)}")

    output = io.StringIO()
    for line in sources:
        output.write(f"# {line}\n")
    writer = csv.writer(output, lineterminator="\n")
    for code, (name, bic) in sorted(data.items()):
        writer.writerow((code, name, bic))

    TARGET.mkdir(parents=True, exist_ok=True)
    payload = gzip_bytes(output.getvalue().encode("utf-8"))
    (TARGET / f"{country}.csv.gz").write_bytes(payload)
    print(f"{country}: {len(data)} codes, {sum(bool(bic) for _, bic in data.values())} with BIC, {len(payload)} bytes")


def gzip_bytes(payload):
    compressed = io.BytesIO()
    with gzip.GzipFile(fileobj=compressed, mode="wb", filename="", mtime=0) as output:
        output.write(payload)
    return compressed.getvalue()
