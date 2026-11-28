#!/usr/bin/env python3
"""Archive Národná banka Slovenska's CSV byte for byte."""

import csv
import io
import re

from bank_directory import BIC, TARGET, download, find_link, gzip_bytes


SOURCE = "https://nbs.sk/en/payments/general-information/directories-and-registers/directory-identification-codes-domestic-payment-system-in-sr/"


def main():
    url = find_link(SOURCE, r'href="([^"]+/stiahnut/[^"]*)"[^>]*>\s*Directory of identification codes[^<]+\(CSV\)')
    original = download(url)
    rows = csv.reader(io.StringIO(original.decode("cp1250")), delimiter=";")
    if next(rows) != ["Payment system code SR", "Payment service provider", "SWIFT 8", "Payment system SIPS"]:
        raise ValueError("Unexpected Národná banka Slovenska CSV layout")
    banks = {}
    for code, name, bic, _ in rows:
        if not re.fullmatch(r"[0-9]{3,4}", code) or not name.strip() or bic and not BIC.fullmatch(bic):
            raise ValueError(f"Invalid Slovak record for {code!r}")
        banks[code.zfill(4)] = bic
    if len(banks) < 25:
        raise ValueError("Unexpectedly few Slovak bank codes")
    payload = gzip_bytes(original)
    TARGET.mkdir(parents=True, exist_ok=True)
    (TARGET / "SK.csv.gz").write_bytes(payload)
    print(f"SK: {len(banks)} codes, {sum(map(bool, banks.values()))} with BIC, {len(payload)} bytes")


if __name__ == "__main__":
    main()
