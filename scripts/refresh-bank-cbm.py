#!/usr/bin/env python3
"""Refresh Malta's published IBAN-to-BIC table from the Central Bank of Malta."""

from collections import defaultdict

from bank_directory import download, workbook_rows, write_extract


SOURCE = "https://www.centralbankmalta.org/site/Payment-Systems/BIC-from-IBAN.xlsx"
HEADERS = {
    "A": "BIC Found in IBAN (4 Characters)",
    "B": "Full BIC (8 Characters)",
    "C": "Financial Institution Name",
}


def main():
    sheet = workbook_rows(download(SOURCE))
    if next(sheet) != HEADERS:
        raise ValueError("Unexpected Central Bank of Malta workbook layout")
    institutions = defaultdict(set)
    for row in sheet:
        institutions[row["A"]].add((row["C"].strip(), row["B"].strip()))
    rows = []
    for code, matches in institutions.items():
        names = {name for name, _ in matches}
        if len(names) == 1:
            bic = next(iter(matches))[1] if len(matches) == 1 else ""
            rows.append((code, names.pop(), bic))
    write_extract("MT", ["Source: Central Bank of Malta", SOURCE], rows, r"[A-Z]{4}", 40)


if __name__ == "__main__":
    main()
