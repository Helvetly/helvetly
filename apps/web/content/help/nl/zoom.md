---
title: Zoom gebruiken voor online afspraken
description: Koppel je eigen Zoom-account, zodat elke online afspraak een Zoom-meeting krijgt en de klant de link met de uitnodiging ontvangt.
category: Engagements
order: 7
updated: 2026-11-30
---

## Wat het doet

Als je een online afspraak op Zoom plant, maakt Helvetly bij het opslaan de Zoom-meeting aan in je Zoom-account. De deelnamelink gaat naar de klant in de uitnodigingsmail en het agendabestand (.ics) en staat bij de afspraak en in je gekoppelde agenda. Verplaats je de afspraak of wijzig je de duur, dan schuift de meeting mee. Annuleer je de afspraak, dan verwijdert Helvetly de meeting in Zoom.

## Wat je nodig hebt

- Een betaald abonnement. Zoom hoort bij agendasynchronisatie, die het Free-abonnement niet bevat.
- Je eigen Zoom-account. Elk lid koppelt zijn eigen account; de meeting van een afspraak komt in het Zoom-account van de begeleider.
- Zoom moet in je installatie beschikbaar zijn. Zie je geen Zoom-regel in de instellingen, vraag het dan je beheerder.

## Zoom toevoegen

1. Ga naar **Settings → Scheduling**. Zoek onder **Your calendars** de regel **Zoom** en kies **Connect**.
2. Er opent een Zoom-venster. Log in met het Zoom-account dat je wilt gebruiken.
3. Controleer de toegang die Helvetly vraagt en kies **Allow**. Het venster sluit en de Zoom-regel toont je Zoom-e-mailadres.

Je kunt ook koppelen tijdens het plannen: kies Zoom in het afspraakformulier en daarna **Connect Zoom**. Wat je al invulde, blijft staan.

## Zoom gebruiken voor een afspraak

1. Ga naar **Scheduling → New session** en vul klant, begeleider, begintijd en titel in.
2. Kies onder **Where** de optie **Online** en daarna **Zoom** als meetingplatform.
3. Sla op. Helvetly maakt de meeting aan en toont de link bij de afspraak.

- Een reeks heeft één Zoom-meeting voor alle afspraken, zodat de klant één link houdt.
- Heeft de begeleider Zoom niet gekoppeld, dan staat bij Zoom **Not connected** en kan de afspraak niet met Zoom worden opgeslagen. Koppel eerst Zoom of kies een ander platform.
- Reageert Zoom niet, dan wordt de afspraak niet opgeslagen en staat er een melding onder het platform. Wacht een minuut en sla opnieuw op.

## Zoom verwijderen

- **In Helvetly:** ga naar **Settings → Scheduling**, kies **Disconnect** in de Zoom-regel en bevestig. Meetings die al zijn aangemaakt, blijven in je Zoom-account en hun links blijven werken. Voor nieuwe Zoom-afspraken moet Zoom weer gekoppeld zijn.
- **In Zoom:** log in op de Zoom App Marketplace, open **Manage → Added Apps** en kies **Remove** naast Helvetly. Zoom laat het Helvetly weten; Helvetly ontkoppelt Zoom dan in elke werkruimte waar je het had gekoppeld en stuurt je een melding.

Bij het ontkoppelen verwijdert Helvetly zijn toegang tot je Zoom-account en zijn lijst van aangemaakte meetings. Je afspraken houden hun meetinglinks en in je Zoom-account wordt niets verwijderd.

## Gegevens en machtigingen

Helvetly vraagt Zoom alleen om deze machtigingen:

- **meeting:write:meeting** om een meeting voor een afspraak aan te maken
- **meeting:update:meeting** om een meeting te verplaatsen als de afspraak verschuift
- **meeting:delete:meeting** om een meeting te verwijderen als de afspraak wordt geannuleerd
- **user:read:user** om te tonen welk Zoom-account gekoppeld is

Helvetly stuurt Zoom de titel van de afspraak, de naam van de klant, de begintijd, de duur en de tijdzone. Het leest geen meetings, opnames, chats of contacten. De toegang tot je Zoom-account wordt versleuteld bewaard en nooit getoond. Lees meer in het [privacybeleid](/privacy).

## Hulp nodig?

Zie [Hulp krijgen en feedback sturen](/help/get-help-and-send-feedback).
