# Bank directory

The signed-in platform validates the IBAN locally, then sends its country and national bank code
as `country` and `iid` to `GET /api/v1/banks/lookup`. The lookup uses embedded data, requires
`read:invoice-settings` and is limited to 60 requests per user per minute. A match can include just
the bank name. A bank-level BIC is a suggestion and may differ from an account's branch BIC.

## Sources and refresh

Run the listed script with `python3 -B scripts/<script>` from the repository root, review the code and
BIC counts it prints, and run `go test ./internal/banks` in `apps/api`. Review changes to the bank code
and BIC in each country fixture before committing a new snapshot. The refresh scripts fetch the
current files. Lookups never contact a provider.

Positions are one-based within the full IBAN. Sizes are embedded bytes. Counts are distinct lookup
codes, including branch identifiers where the national directory uses them.
[SWIFT IBAN Registry](https://www.swift.com/standards/data-standards/iban)

| Country | IBAN positions |        Codes | With BIC |  Bytes | Refresh script               | Source and redistribution terms                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | -------------- | -----------: | -------: | -----: | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BE      | 5–7            |          782 |      771 |  4,712 | `refresh-bank-nbb.py`        | National Bank of Belgium, attributed reuse. [Directory](https://www.nbb.be/en/payments-and-securities/bank-identification-codes) · [terms](https://www.nbb.be/en/disclaimer-and-legal-information/copyright-and-use-information)                                                                                                                                                                  |
| CH / LI | 5–9            | 1,138 shared |    1,125 | 50,995 | `refresh-bank-master.py`     | SIX Interbank Clearing, free use of the published IID and QR-IID information. [Directory](https://www.six-group.com/en/products-services/banking-services/interbank-clearing/online-services/download-bank-master.html) · [record specification](https://www.six-group.com/dam/download/banking-services/interbank-clearing/bc-bank-master/bankmaster-v3.0-record-description-en.pdf)             |
| CZ      | 5–8            |           47 |       35 |  1,196 | `refresh-bank-cnb.py`        | Czech National Bank, attributed distribution. [Directory](https://www.cnb.cz/en/payments/accounts-bank-codes/) · [terms](https://www.cnb.cz/en/privacy-statement-and-disclaimer/disclaimer-copyright/)                                                                                                                                                                                            |
| DE      | 5–12           |        3,505 |    3,503 | 45,227 | `refresh-bank-bundesbank.py` | Deutsche Bundesbank, attributed professional reuse of unchanged information. The extract carries the current active bank-code carrier rows. [Directory](https://www.bundesbank.de/en/tasks/payment-systems/services/bank-sort-codes/download-bank-sort-codes-626218) · [terms](https://www.bundesbank.de/en/homepage/user-information/terms-of-use-642972?index=2#dossierItem)                    |
| ES      | 5–8            |          229 |       60 |  4,735 | `refresh-bank-ecb.py`        | ECB monetary financial institutions directory and SWIFT BIC/LEI mapping. [Directory](https://www.ecb.europa.eu/stats/financial_corporations/list_of_financial_institutions/html/daily_list-MID.en.html) · [ECB terms](https://www.ecb.europa.eu/services/disclaimer/html/index.en.html#c) · [SWIFT licence](https://www.gleif.org/en/lei-data/lei-mapping/download-bic-to-lei-relationship-files) |
| FR      | 5–9            |          506 |      154 |  8,594 | `refresh-bank-ecb.py`        | ECB monetary financial institutions directory and SWIFT BIC/LEI mapping. [Directory](https://www.ecb.europa.eu/stats/financial_corporations/list_of_financial_institutions/html/daily_list-MID.en.html) · [ECB terms](https://www.ecb.europa.eu/services/disclaimer/html/index.en.html#c) · [SWIFT licence](https://www.gleif.org/en/lei-data/lei-mapping/download-bic-to-lei-relationship-files) |
| MT      | 5–8            |           62 |       55 |  1,087 | `refresh-bank-cbm.py`        | Central Bank of Malta, attributed redistribution of unchanged information. Where one code has multiple BICs, the extract carries the name if it is shared. [Directory](https://www.centralbankmalta.org/iban) · [terms](https://www.centralbankmalta.org/disclaimercopyright)                                                                                                                     |
| SI      | 5–9            |          821 |      821 |  2,794 | `refresh-bank-bsi.py`        | Banka Slovenije, attributed reuse. The extract selects the five-digit national payment account identifier, name and BIC. [Directory](https://www.bsi.si/en/payment-systems/payment-accounts-and-transaction-accounts) · [terms](https://www.bsi.si/en/disclaimer-and-copyright)                                                                                                                   |
| SK      | 5–8            |           38 |       35 |    931 | `refresh-bank-nbs.py`        | Národná banka Slovenska, attributed reuse of the intact file. Decompressing the snapshot gives the original CSV bytes. [Directory](https://nbs.sk/en/payments/general-information/directories-and-registers/directory-identification-codes-domestic-payment-system-in-sr/) · [terms](https://nbs.sk/en/disclaimer_en/)                                                                            |

ECB names and national codes come from matching FR and ES entries in the monetary financial
institutions list. This extract selects fields and joins by Legal Entity Identifier. It supplies a
BIC only for a single same-country institution-level match from SWIFT. The ECB and Banka Slovenije
source information is available free of charge via the directory links. Their terms require notice
to buyers when incorporating the information into documents sold.

SWIFT © and database rights November 2026. All rights reserved. This Mapping Table has been
developed by SWIFT. Any use of this Mapping Table, in whole or in part, is subject to the BIC/LEI
Mapping Table License Agreement published together with the Mapping Table and available on GLEIF’s
website. This Mapping Table is updated monthly. For the latest BIC information and updates, always
refer to [swift.com/bic](https://www.swift.com/bic). The FR and ES extracts carry the snapshot-specific
notice.

## Coverage gaps

- **NL**. The Dutch Payments Association publishes a BIC list. Its site terms limit use to personal,
  non-commercial purposes and require consent for republication.
  [Directory](https://www.betaalvereniging.nl/en/knowledge-base/iban-and-bic/) ·
  [terms](https://www.betaalvereniging.nl/en/disclaimer/)
- **GB / IE**. Public lookup and licensed sort-code directories exist. Redistribution permission for
  a bulk sort-code directory has not been verified.
  [Pay.UK sort-code checker](https://www.wearepay.uk/what-we-do/payment-systems/sort-code-checker/)
- **AT, DK, FI, HR, HU, IS, IT, LU, NO, PL, PT, SE**. A current official bank-code mapping with
  verified redistribution terms was not established for these countries. Other SEPA jurisdictions
  also use manual entry until a suitable source is added.
- **US**. The Federal Reserve Banks' E-Payments Routing Directory terms prohibit commercial gain
  and restrict use to authorized users processing transactions. FDIC BankFind and the NCUA public
  quarterly data did not provide a usable ABA routing-number mapping.
  [Federal Reserve terms](https://www.frbservices.org/resources/e-payments-routing-directory/terms-of-use/) ·
  [FDIC BankFind API](https://api.fdic.gov/banks/docs/) ·
  [NCUA quarterly data](https://ncua.gov/analysis/credit-union-corporate-call-report-data/quarterly-data)
