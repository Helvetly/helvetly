#!/usr/bin/env python3
"""Refresh French and Spanish bank codes and join unambiguous BICs by LEI."""

from collections import defaultdict
import csv
from datetime import datetime
import gzip
import io
import re
from zipfile import ZipFile

from bank_directory import BIC, download, find_link, write_extract


ECB = "https://www.ecb.europa.eu/stats/financial_corporations/list_of_financial_institutions/html/daily_list-MID.en.html"
SWIFT = "https://www.gleif.org/en/lei-data/lei-mapping/download-bic-to-lei-relationship-files"


def swift_bics():
    url = find_link(SWIFT, r'href="(https://mapping\.gleif\.org/api/v2/bic-lei/[^"/]+/download)"')
    with ZipFile(io.BytesIO(download(url))) as archive:
        title, = archive.namelist()
        date = datetime.strptime(title.lower(), "lei-bic-%Y%m%dt%H%M%S.csv")
        rows = csv.DictReader(archive.read(title).decode("utf-8-sig").splitlines())

    bics = defaultdict(set)
    for row in rows:
        bic = row["BIC"]
        # Only institution-level BICs. A branch BIC alone cannot identify a whole bank.
        if BIC.fullmatch(bic) and (len(bic) == 8 or bic.endswith("XXX")) and bic[7] not in "01":
            bics[row["LEI"], bic[4:6]].add(bic[:8] + "XXX")
    return bics, date


def main():
    url = find_link(ECB, r'href="([^"]+/mfi_csv_[0-9]+\.csv\.gz)"')
    rows = list(csv.DictReader(io.StringIO(gzip.decompress(download(url)).decode("utf-16")), delimiter="\t"))
    bics, date = swift_bics()
    sources = [
        f"Source: European Central Bank MFI list, selected fields, BICs joined by LEI: {url}",
        f"SWIFT © and database rights {date:%B %Y}. All rights reserved.",
        "This Mapping Table has been developed by SWIFT. Any use of this Mapping Table, in whole or in part,",
        "is subject to the BIC/LEI Mapping Table License Agreement published together with the Mapping Table",
        f"and available on GLEIF’s website: {SWIFT}",
        "This Mapping Table is updated monthly. For the latest BIC information and updates, always refer to www.swift.com/bic.",
    ]
    for country, code_length, minimum in [("FR", 5, 300), ("ES", 4, 100)]:
        banks = []
        for row in rows:
            if row["COUNTRY_OF_REGISTRATION"] != country or row["CATEGORY"] == "Money Market Fund":
                continue
            code = row["RIAD_CODE"].removeprefix(country)
            if not re.fullmatch(rf"[0-9]{{{code_length}}}", code):
                continue
            candidates = bics[row["LEI"], country]
            bic = next(iter(candidates)) if len(candidates) == 1 else ""
            banks.append((code, row["NAME"], bic))
        write_extract(country, sources, banks, rf"[0-9]{{{code_length}}}", minimum)


if __name__ == "__main__":
    main()
