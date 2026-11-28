#!/usr/bin/env python3
"""Refresh Belgium's institution codes from the National Bank of Belgium."""

from bank_directory import BIC, download, workbook_rows, write_extract


SOURCE = "https://www.nbb.be/doc/be/be/protocol/full_list_current.xlsx"


def main():
    sheet = iter(workbook_rows(download(SOURCE)))
    version = next(sheet)["A"]
    if next(sheet).get("A") != "T_Identification_Number":
        raise ValueError("Unexpected NBB workbook layout")
    rows = []
    for cells in sheet:
        name = next((cells[column] for column in "FCDE" if cells.get(column)), "")
        if not name or name in {"VRIJ", "Onbeschikbaar"}:
            continue
        bic = "".join(cells.get("B", "").split())
        rows.append((cells["A"].zfill(3), name, bic if BIC.fullmatch(bic) else ""))
    write_extract("BE", ["Source: National Bank of Belgium", f"{version}, {SOURCE}"], rows, r"[0-9]{3}", 500)


if __name__ == "__main__":
    main()
