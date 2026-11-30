---
title: Usare Zoom per le sessioni online
description: Collega il tuo account Zoom perché ogni sessione online abbia la sua riunione Zoom e il cliente riceva il link con l’invito.
category: Engagements
order: 7
updated: 2026-11-30
---

## Che cosa fa

Quando pianifichi una sessione online su Zoom, Helvetly crea la riunione Zoom nel tuo account Zoom al salvataggio. Il link per partecipare arriva al cliente con l’e-mail di invito e il suo file di calendario (.ics) e compare con la sessione e nel tuo calendario collegato. Se sposti la sessione o ne cambi la durata, la riunione la segue. Se annulli la sessione, Helvetly elimina la riunione in Zoom.

## Che cosa serve

- Un piano a pagamento. Zoom fa parte della sincronizzazione dei calendari, che il piano Free non comprende.
- Il tuo account Zoom. Ogni membro collega il proprio; la riunione di una sessione viene creata nell’account Zoom di chi la conduce.
- Zoom offerto dalla tua installazione. Se nelle impostazioni non vedi la riga Zoom, chiedi all’amministratore.

## Aggiungere Zoom

1. Apri **Impostazioni → Pianificazione**. In **I tuoi calendari** trova **Zoom** e scegli **Collega**.
2. Si apre una finestra di Zoom. Accedi con l’account Zoom che vuoi usare.
3. Controlla l’accesso richiesto da Helvetly e scegli **Allow**. La finestra si chiude e la riga Zoom mostra il tuo indirizzo e-mail Zoom.

Puoi collegare Zoom anche mentre pianifichi: scegli Zoom nel modulo della sessione e poi **Collega Zoom**. Il modulo conserva quanto hai inserito.

## Usare Zoom per una sessione

1. Apri **Pianificazione → Nuova sessione** e indica cliente, conduttore, inizio e titolo.
2. In **Dove** scegli **Online** e poi **Zoom** come piattaforma della riunione.
3. Salva. Helvetly crea la riunione e mostra il suo link con la sessione.

- Una serie ha una sola riunione Zoom per tutte le sessioni, così il cliente tiene un solo link.
- Se il conduttore non ha collegato Zoom, l’opzione mostra **Non collegato** e la sessione non si può salvare con Zoom. Collega prima Zoom o scegli un’altra piattaforma.
- Se Zoom non risponde, la sessione non viene salvata e un messaggio sotto la piattaforma lo spiega. Attendi un minuto e salva di nuovo.

## Rimuovere Zoom

- **In Helvetly:** apri **Impostazioni → Pianificazione**, scegli **Scollega** nella riga Zoom e conferma. Le riunioni già create restano nel tuo account Zoom e i loro link continuano a funzionare. Per nuove sessioni Zoom va collegato di nuovo.
- **In Zoom:** accedi allo Zoom App Marketplace, apri **Manage → Added Apps** e scegli **Remove** accanto a Helvetly. Zoom lo comunica a Helvetly, che scollega Zoom in ogni spazio di lavoro in cui l’avevi collegato e ti avvisa.

Quando Zoom viene scollegato, Helvetly elimina il proprio accesso al tuo account Zoom e l’elenco delle riunioni create. Le sessioni mantengono i loro link e nel tuo account Zoom non viene eliminato nulla.

## Dati e autorizzazioni

Helvetly chiede a Zoom solo queste autorizzazioni:

- **meeting:write:meeting** per creare la riunione di una sessione
- **meeting:update:meeting** per spostare una riunione quando si sposta la sua sessione
- **meeting:delete:meeting** per eliminare una riunione quando la sua sessione viene annullata
- **user:read:user** per mostrare quale account Zoom è collegato

Helvetly invia a Zoom il titolo della sessione, il nome del cliente, l’inizio, la durata e il fuso orario. Non legge riunioni, registrazioni, chat o contatti. L’accesso al tuo account Zoom è conservato cifrato e non viene mai mostrato. Leggi di più nell’[informativa sulla privacy](/privacy).

## Serve aiuto?

Vedi [Ricevere aiuto e inviare un feedback](/help/get-help-and-send-feedback).
