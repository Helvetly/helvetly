#!/usr/bin/env python3
"""Refresh Germany's active bank sort code carriers from Deutsche Bundesbank."""

from bank_directory import download, find_link, write_extract


SOURCE = "https://www.bundesbank.de/en/tasks/payment-systems/services/bank-sort-codes/download-bank-sort-codes-626218"


def main():
    url = find_link(SOURCE, r'href="([^"]+/blz-aktuell-txt-data\.txt)"')
    rows = []
    for line in download(url).decode("cp1252").splitlines():
        if len(line) != 168 or line[8] not in "12":
            raise ValueError("Unexpected Bundesbank bank sort code file layout")
        # The carrier row (field 2) is authoritative for the BLZ. Field 11 marks deleted rows.
        if line[8] == "1" and line[158] != "D":
            rows.append((line[:8], line[9:67], line[139:150].strip()))
    write_extract("DE", ["Source: Deutsche Bundesbank", url], rows, r"[0-9]{8}", 2000)


if __name__ == "__main__":
    main()
