#!/usr/bin/env python3
"""Refresh the embedded IID directory from the official SIX Bank Master CSV."""

import csv
import io
from pathlib import Path
import re
from urllib.request import urlopen


SOURCE = "https://api.six-group.com/api/epcd/bankmaster/v3/bankmaster_V3.csv"
TARGET = Path(__file__).resolve().parents[1] / "apps/api/internal/banks/bank-master.csv"


def main():
    with urlopen(SOURCE, timeout=30) as response:
        source = response.read().decode("utf-8-sig")

    rows = {}
    dates = set()
    for row in csv.DictReader(io.StringIO(source), delimiter=";"):
        dates.add(row["Valid on"])
        if row["Concatenation"] == "Y":  # SIX marks these IIDs as replaced.
            continue
        iid = row["IID/QR-IID"]
        name, bic = row["Name of bank/institution"].strip(), row["BIC"].strip()
        if (
            row["Concatenation"] != "N"
            or not re.fullmatch(r"[0-9]{3,5}", iid)
            or not name
            or (bic and not re.fullmatch(r"[A-Z]{6}[A-Z0-9]{5}", bic))
            or int(iid) in rows
        ):
            raise ValueError(f"Unexpected SIX Bank Master entry for IID {iid!r}")
        rows[int(iid)] = (name, bic)

    if not rows or len(dates) != 1:
        raise ValueError("Expected a single dated snapshot with active IIDs")

    output = io.StringIO()
    output.write(f"# SIX Bank Master, valid on {dates.pop()}\n")
    writer = csv.writer(output, lineterminator="\n")
    for iid, (name, bic) in sorted(rows.items()):
        writer.writerow((f"{iid:05d}", name, bic))
    TARGET.write_text(output.getvalue(), encoding="utf-8")


if __name__ == "__main__":
    main()
