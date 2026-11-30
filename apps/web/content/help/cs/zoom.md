---
title: Zoom pro online schůzky
description: Propojte svůj účet Zoom, aby každá online schůzka měla svou schůzku v Zoomu a klient dostal odkaz spolu s pozvánkou.
category: Engagements
order: 7
updated: 2026-11-30
---

## Co to dělá

Když naplánujete online schůzku přes Zoom, Helvetly při uložení vytvoří schůzku ve vašem účtu Zoom. Odkaz pro připojení dostane klient v e-mailové pozvánce a v jejím kalendářovém souboru (.ics) a zobrazí se u schůzky i ve vašem propojeném kalendáři. Když schůzku přesunete nebo změníte její délku, schůzka v Zoomu se posune s ní. Když schůzku zrušíte, Helvetly ji v Zoomu smaže.

## Co potřebujete

- Placený tarif. Zoom patří k synchronizaci kalendářů, kterou tarif Free nezahrnuje.
- Vlastní účet Zoom. Každý člen propojuje svůj vlastní; schůzka se vytvoří v účtu Zoom toho, kdo ji vede.
- Zoom musí být ve vaší instalaci dostupný. Pokud v nastavení řádek Zoom nevidíte, obraťte se na správce.

## Přidání Zoomu

1. Otevřete **Settings → Scheduling**. V části **Your calendars** najděte **Zoom** a zvolte **Connect**.
2. Otevře se okno Zoomu. Přihlaste se účtem Zoom, který chcete používat.
3. Zkontrolujte přístup, který Helvetly žádá, a zvolte **Allow**. Okno se zavře a řádek Zoom ukáže vaši e-mailovou adresu v Zoomu.

Propojit můžete i při plánování: ve formuláři schůzky zvolte Zoom a potom **Connect Zoom**. Vyplněné údaje zůstanou zachované.

## Použití Zoomu pro schůzku

1. Otevřete **Scheduling → New session** a vyplňte klienta, vedoucího schůzky, začátek a název.
2. V části **Where** zvolte **Online** a jako platformu schůzky **Zoom**.
3. Uložte. Helvetly vytvoří schůzku v Zoomu a zobrazí její odkaz u schůzky.

- Série má jednu schůzku v Zoomu pro všechny termíny, takže klient má jediný odkaz.
- Pokud vedoucí schůzky Zoom nepropojil, u volby Zoom je **Not connected** a schůzku nelze se Zoomem uložit. Nejdřív propojte Zoom, nebo zvolte jinou platformu.
- Pokud Zoom neodpoví, schůzka se neuloží a pod platformou se zobrazí zpráva. Počkejte minutu a uložte znovu.

## Odebrání Zoomu

- **V Helvetly:** otevřete **Settings → Scheduling**, v řádku Zoom zvolte **Disconnect** a potvrďte. Už vytvořené schůzky zůstanou ve vašem účtu Zoom a jejich odkazy dál fungují. Pro nové schůzky přes Zoom je potřeba Zoom znovu propojit.
- **V Zoomu:** přihlaste se do Zoom App Marketplace, otevřete **Manage → Added Apps** a u Helvetly zvolte **Remove**. Zoom to oznámí Helvetly, který Zoom odpojí ve všech pracovních prostorech, kde jste jej propojili, a dá vám vědět.

Při odpojení Helvetly smaže svůj přístup k vašemu účtu Zoom a svůj seznam vytvořených schůzek. Schůzky si ponechají své odkazy a ve vašem účtu Zoom se nic nesmaže.

## Data a oprávnění

Helvetly žádá Zoom jen o tato oprávnění:

- **meeting:write:meeting** k vytvoření schůzky
- **meeting:update:meeting** k přesunutí schůzky, když se přesune termín
- **meeting:delete:meeting** ke smazání schůzky, když se termín zruší
- **user:read:user** k zobrazení, který účet Zoom je propojený

Helvetly posílá Zoomu název schůzky, jméno klienta, začátek, délku a časové pásmo. Nečte vaše schůzky, nahrávky, chaty ani kontakty. Přístup k vašemu účtu Zoom je uložen šifrovaně a nikdy se nezobrazuje. Více v [zásadách ochrany osobních údajů](/privacy).

## Potřebujete pomoc?

Viz [Získat pomoc a poslat zpětnou vazbu](/help/get-help-and-send-feedback).
