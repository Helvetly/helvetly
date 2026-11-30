---
title: Zoom für Online-Termine nutzen
description: Verbinden Sie Ihr eigenes Zoom-Konto, damit jeder Online-Termin sein Zoom-Meeting erhält und der Kunde den Link mit der Einladung bekommt.
category: Engagements
order: 7
updated: 2026-11-30
---

## Was es tut

Wenn Sie einen Online-Termin auf Zoom planen, erstellt Helvetly beim Speichern das Zoom-Meeting in Ihrem Zoom-Konto. Der Teilnahmelink geht mit der Einladungs-E-Mail und deren Kalenderdatei (.ics) an den Kunden und erscheint beim Termin und in Ihrem verbundenen Kalender. Verschieben Sie den Termin oder ändern Sie seine Dauer, zieht das Meeting mit. Sagen Sie den Termin ab, löscht Helvetly das Meeting in Zoom.

## Was Sie brauchen

- Einen bezahlten Tarif. Zoom gehört zur Kalendersynchronisation, die der Tarif Free nicht enthält.
- Ein eigenes Zoom-Konto. Jedes Mitglied verbindet sein eigenes; das Meeting eines Termins entsteht im Zoom-Konto des Hosts.
- Zoom muss in Ihrer Installation angeboten werden. Fehlt die Zeile Zoom in den Einstellungen, fragen Sie Ihre Administration.

## Zoom hinzufügen

1. Öffnen Sie **Einstellungen → Terminplanung**. Wählen Sie unter **Ihre Kalender** bei **Zoom** die Schaltfläche **Verbinden**.
2. Ein Zoom-Fenster öffnet sich. Melden Sie sich mit dem gewünschten Zoom-Konto an.
3. Prüfen Sie den Zugriff, den Helvetly erbittet, und wählen Sie **Allow**. Das Fenster schliesst sich, und die Zeile Zoom zeigt Ihre Zoom-E-Mail-Adresse.

Sie können auch beim Planen verbinden: Wählen Sie im Terminformular Zoom und dann **Zoom verbinden**. Ihre Eingaben bleiben erhalten.

## Zoom für einen Termin verwenden

1. Öffnen Sie **Terminplanung → Neuer Termin** und erfassen Sie Kunde, Host, Beginn und Titel.
2. Wählen Sie unter **Wo** die Option **Online** und als Meeting-Plattform **Zoom**.
3. Speichern Sie. Helvetly erstellt das Meeting und zeigt seinen Link beim Termin.

- Eine Terminserie hat ein Zoom-Meeting für alle Termine, der Kunde behält also einen Link.
- Hat der Host Zoom nicht verbunden, zeigt die Option **Nicht verbunden**, und der Termin lässt sich nicht mit Zoom speichern. Verbinden Sie zuerst Zoom oder wählen Sie eine andere Plattform.
- Antwortet Zoom nicht, wird der Termin nicht gespeichert, und ein Hinweis unter der Plattform erklärt es. Warten Sie eine Minute und speichern Sie erneut.

## Zoom entfernen

- **In Helvetly:** Öffnen Sie **Einstellungen → Terminplanung**, wählen Sie in der Zeile Zoom **Trennen** und bestätigen Sie. Bereits erstellte Meetings bleiben in Ihrem Zoom-Konto, ihre Links funktionieren weiter. Für neue Zoom-Termine muss Zoom wieder verbunden sein.
- **In Zoom:** Melden Sie sich im Zoom App Marketplace an, öffnen Sie **Manage → Added Apps** und wählen Sie neben Helvetly **Remove**. Zoom informiert Helvetly; Zoom wird dann in jedem Arbeitsbereich getrennt, in dem Sie es verbunden haben, und Sie werden benachrichtigt.

Beim Trennen löscht Helvetly seinen Zugriff auf Ihr Zoom-Konto und seine Liste der erstellten Meetings. Ihre Termine behalten ihre Meeting-Links, und in Ihrem Zoom-Konto wird nichts gelöscht.

## Daten und Berechtigungen

Helvetly erbittet von Zoom nur diese Berechtigungen:

- **meeting:write:meeting**, um ein Meeting für einen Termin zu erstellen
- **meeting:update:meeting**, um ein Meeting mit seinem Termin zu verschieben
- **meeting:delete:meeting**, um ein Meeting zu löschen, wenn sein Termin abgesagt wird
- **user:read:user**, um anzuzeigen, welches Zoom-Konto verbunden ist

Helvetly sendet Zoom den Titel des Termins, den Namen des Kunden, Beginn, Dauer und Zeitzone. Es liest keine Meetings, Aufzeichnungen, Chats oder Kontakte. Der Zugriff auf Ihr Zoom-Konto wird verschlüsselt gespeichert und nie angezeigt. Mehr dazu in der [Datenschutzerklärung](/privacy).

## Hilfe nötig?

Siehe [Hilfe erhalten und Feedback senden](/help/get-help-and-send-feedback).
