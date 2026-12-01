---
title: Använd Zoom för onlinemöten
description: Koppla ditt eget Zoom-konto till Helvetly så att varje onlinemöte automatiskt får ett Zoom-möte och kunden får länken i inbjudan och kalenderfilen.
category: Engagements
order: 7
updated: 2026-11-30
---

## Vad det gör

När du bokar ett onlinemöte på Zoom skapar Helvetly Zoom-mötet i ditt Zoom-konto när du sparar. Länken skickas till kunden i inbjudan och i dess kalenderfil (.ics) och visas vid mötet och i din kopplade kalender. Flyttar du mötet eller ändrar längden följer Zoom-mötet med. Avbokar du mötet tar Helvetly bort det i Zoom.

## Det här behöver du

- Ett betalt abonnemang. Zoom ingår i kalendersynkroniseringen, som Free inte har.
- Ett eget Zoom-konto. Varje medlem kopplar sitt eget, och ett mötes Zoom-möte skapas i värdens Zoom-konto.
- Zoom måste erbjudas av din installation. Syns ingen Zoom-rad i inställningarna, fråga din administratör.

## Lägg till Zoom

1. Gå till **Settings → Scheduling**. Leta upp **Zoom** under **Your calendars** och välj **Connect**.
2. Ett Zoom-fönster öppnas. Logga in med det Zoom-konto du vill använda.
3. Kontrollera åtkomsten som Helvetly ber om och välj **Allow**. Fönstret stängs och Zoom-raden visar din e-postadress i Zoom.

Du kan också koppla medan du bokar: välj Zoom i mötesformuläret och sedan **Connect Zoom**. Det du har fyllt i finns kvar.

## Använd Zoom för ett möte

1. Gå till **Scheduling → New session** och fyll i kund, värd, start och rubrik.
2. Välj **Online** under **Where** och sedan **Zoom** som mötesplattform.
3. Spara. Helvetly skapar mötet och visar länken vid mötet.

- En serie har ett Zoom-möte för alla tillfällen, så kunden behåller en enda länk.
- Har värden inte kopplat Zoom står det **Not connected** vid Zoom och mötet kan inte sparas med Zoom. Koppla Zoom först eller välj en annan plattform.
- Svarar inte Zoom sparas mötet inte och ett meddelande under plattformen förklarar det. Vänta en minut och spara igen.

## Ta bort Zoom

- **I Helvetly:** gå till **Settings → Scheduling**, välj **Disconnect** på Zoom-raden och bekräfta. Möten som redan skapats finns kvar i ditt Zoom-konto och deras länkar fungerar fortfarande. Nya Zoom-möten kräver att Zoom kopplas igen.
- **I Zoom:** logga in på Zoom App Marketplace, öppna **Manage → Added Apps** och välj **Remove** bredvid Helvetly. Zoom meddelar Helvetly, som kopplar bort Zoom i alla arbetsytor där du kopplat det och meddelar dig.

När Zoom kopplas bort raderar Helvetly sin åtkomst till ditt Zoom-konto och sin lista över skapade möten. Dina möten behåller sina länkar och inget raderas i ditt Zoom-konto.

## Data och behörigheter

Helvetly ber Zoom endast om de här behörigheterna:

- **meeting:write:meeting** för att skapa ett möte
- **meeting:update:meeting** för att flytta ett möte när bokningen flyttas
- **meeting:delete:meeting** för att ta bort ett möte när bokningen avbokas
- **user:read:user** för att visa vilket Zoom-konto som är kopplat

Helvetly skickar mötets rubrik, kundens namn, start, längd och tidszon till Zoom. Det läser inte dina möten, inspelningar, chattar eller kontakter. Åtkomsten till ditt Zoom-konto lagras krypterad och visas aldrig. Läs mer i [integritetspolicyn](/privacy).

## Behöver du hjälp?

Se [Få hjälp och skicka feedback](/help/get-help-and-send-feedback).
