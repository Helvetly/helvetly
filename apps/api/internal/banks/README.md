# Swiss Bank Master

`bank-master.csv` contains the active institution IDs (including QR-IIDs), bank names and BICs from
the [SIX Interbank Clearing Bank Master](https://www.six-group.com/en/products-services/banking-services/interbank-clearing/online-services/download-bank-master.html).
The [record specification](https://www.six-group.com/dam/download/banking-services/interbank-clearing/bc-bank-master/bankmaster-v3.0-record-description-en.pdf)
states that the published information may be used freely and identifies SWIFT SCRL as the owner of the BICs.
The bank name is the name published by SIX. A bank without a published BIC still has a name in the directory.

Run `python3 scripts/refresh-bank-master.py` from the repository root and review the CSV diff, then run
`go test ./internal/banks` from `apps/api`. The generated file records the source's validity date.
The API embeds it at build time. The signed-in platform sends only the IBAN's country and institution ID
and gets the matching bank back, keeping the directory out of the browser bundle.
