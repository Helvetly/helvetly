---
title: Esportare una fattura elettronica (XRechnung, Peppol, Factur-X / ZUGFeRD, e-Factura, KSeF)
description: Scarica le fatture emesse come XML XRechnung, Peppol BIS 3.0, e-Factura o KSeF e allega l’XML alle email delle fatture.
category: Invoices and getting paid
categoryLabel: Fatture e incassi
order: 13
updated: 2026-11-17
---

Alcuni clienti e autorità richiedono fatture in formato XML strutturato. Ecco come esportarle.

L’esportazione XML delle fatture elettroniche fa parte di **Business**. Helvetly crea i file; non li invia tramite Peppol, KSeF o la rete rumena.

1. Inserisci il numero di registrazione in **Impostazioni → Azienda**. In **Impostazioni → Documenti → Fatture elettroniche**, inserisci lo schema dell’indirizzo e l’indirizzo elettronico di fatturazione.
2. Apri una fattura emessa e il menu **…**.
3. In **Fattura elettronica XML**, scegli **XRechnung (UBL)**, **XRechnung (CII)**, **Peppol BIS 3.0** o **Factur-X / ZUGFeRD (PDF)**: il PDF emesso come PDF/A-3 con l'XML EN 16931 incorporato, un solo file per persone e software. Vedi anche **e-Factura (CIUS-RO)** per un cliente rumeno e **KSeF FA(3)** se la tua azienda è polacca.
4. Carica autonomamente il file scaricato nel portale del destinatario, ad esempio SPV per e-Factura o Aplikacja Podatnika per KSeF.
5. Per allegare automaticamente l’XML quando invii fatture via email, modifica il cliente e scegli il formato in **Fattura elettronica**. Per un ente pubblico tedesco, inserisci anche la **ID Leitweg**.

## Da sapere

- Helvetly non invia fatture elettroniche tramite una rete Peppol o un’API governativa. L’esportazione XML è soltanto un file.
- Se esiste una trasmissione, appare in **Trasmissioni di fatture elettroniche** sulla fattura.
