#!/usr/bin/env python3
"""Refresh Slovenian national payment account identifiers from Banka Slovenije."""

import csv
import io

from bank_directory import download, find_link, write_extract


SOURCE = "https://www.bsi.si/en/payment-systems/payment-accounts-and-transaction-accounts"


def main():
    url = find_link(SOURCE, r'href="([^"]+/list-of-identifiers-of-psp)"')
    rows = csv.reader(io.StringIO(download(url).decode("cp1250")), delimiter=";")
    if next(rows) != ["NATIONAL ID", "NAME", "ADDRESS", "ZIP CODE", "CITY", "BIC11"]:
        raise ValueError("Unexpected Banka Slovenije CSV layout")
    banks = [(code, name, bic.strip()) for code, name, _, _, _, bic in rows]
    write_extract("SI", ["Source: Banka Slovenije, selected fields", url], banks, r"[0-9]{5}", 500)


if __name__ == "__main__":
    main()
