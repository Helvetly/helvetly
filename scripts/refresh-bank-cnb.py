#!/usr/bin/env python3
"""Refresh Czech payment system codes from the Czech National Bank."""

import csv
import io

from bank_directory import download, write_extract


SOURCE = "https://www.cnb.cz/cs/platebni-styk/.galleries/ucty_kody_bank/download/kody_bank_CR.csv"


def main():
    records = csv.reader(io.StringIO(download(SOURCE).decode("utf-8-sig")), delimiter=";")
    if next(records)[:3] != ["Kód platebního styku", "Poskytovatel platebních služeb", "BIC kód (SWIFT)"]:
        raise ValueError("Unexpected Czech National Bank CSV layout")
    rows = [(code, name, bic.strip()) for code, name, bic, _ in records]
    write_extract("CZ", ["Source: Czech National Bank (www.cnb.cz)", SOURCE], rows, r"[0-9]{4}", 40)


if __name__ == "__main__":
    main()
