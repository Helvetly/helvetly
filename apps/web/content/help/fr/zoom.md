---
title: Utiliser Zoom pour les séances en ligne
description: Connectez votre propre compte Zoom pour que chaque séance en ligne ait sa réunion Zoom et que le client reçoive le lien avec l’invitation.
category: Engagements
order: 7
updated: 2026-11-30
---

## Ce que cela fait

Quand vous planifiez une séance en ligne sur Zoom, Helvetly crée la réunion Zoom dans votre compte Zoom à l’enregistrement. Le lien pour rejoindre part chez le client avec l’e-mail d’invitation et son fichier de calendrier (.ics), et il s’affiche avec la séance et dans votre calendrier connecté. Si vous déplacez la séance ou changez sa durée, la réunion suit. Si vous annulez la séance, Helvetly supprime la réunion dans Zoom.

## Ce qu’il vous faut

- Un abonnement payant. Zoom fait partie de la synchronisation des calendriers, que l’offre Free ne comprend pas.
- Votre propre compte Zoom. Chaque membre connecte le sien ; la réunion d’une séance est créée dans le compte Zoom de la personne qui l’anime.
- Zoom proposé par votre installation. Si les paramètres n’affichent pas de ligne Zoom, demandez à votre administrateur.

## Ajouter Zoom

1. Ouvrez **Paramètres → Planification**. Sous **Vos calendriers**, repérez **Zoom** et choisissez **Connecter**.
2. Une fenêtre Zoom s’ouvre. Connectez-vous avec le compte Zoom voulu.
3. Vérifiez l’accès demandé par Helvetly et choisissez **Allow**. La fenêtre se ferme et la ligne Zoom affiche votre adresse e-mail Zoom.

Vous pouvez aussi connecter Zoom en planifiant : choisissez Zoom dans le formulaire de séance puis **Connecter Zoom**. Le formulaire garde ce que vous avez saisi.

## Utiliser Zoom pour une séance

1. Ouvrez **Planification → Nouvelle séance** et indiquez le client, la personne qui anime, le début et le titre.
2. Sous **Où**, choisissez **En ligne**, puis **Zoom** comme plateforme de réunion.
3. Enregistrez. Helvetly crée la réunion et affiche son lien avec la séance.

- Une série a une seule réunion Zoom pour toutes ses séances : le client garde un seul lien.
- Si la personne qui anime n’a pas connecté Zoom, l’option affiche **Non connecté** et la séance ne peut pas être enregistrée avec Zoom. Connectez d’abord Zoom ou choisissez une autre plateforme.
- Si Zoom ne répond pas, la séance n’est pas enregistrée et un message l’indique sous la plateforme. Attendez une minute et enregistrez à nouveau.

## Retirer Zoom

- **Dans Helvetly :** ouvrez **Paramètres → Planification**, choisissez **Déconnecter** sur la ligne Zoom et confirmez. Les réunions déjà créées restent dans votre compte Zoom et leurs liens fonctionnent toujours. Les nouvelles séances Zoom exigent de reconnecter Zoom.
- **Dans Zoom :** connectez-vous au Zoom App Marketplace, ouvrez **Manage → Added Apps** et choisissez **Remove** à côté de Helvetly. Zoom en informe Helvetly, qui déconnecte Zoom dans chaque espace de travail où vous l’aviez connecté et vous prévient.

À la déconnexion, Helvetly supprime son accès à votre compte Zoom et sa liste des réunions créées. Vos séances gardent leurs liens de réunion, et rien n’est supprimé dans votre compte Zoom.

## Données et autorisations

Helvetly ne demande à Zoom que ces autorisations :

- **meeting:write:meeting** pour créer la réunion d’une séance
- **meeting:update:meeting** pour déplacer une réunion quand sa séance change
- **meeting:delete:meeting** pour supprimer une réunion quand sa séance est annulée
- **user:read:user** pour indiquer quel compte Zoom est connecté

Helvetly transmet à Zoom le titre de la séance, le nom du client, le début, la durée et le fuseau horaire. Il ne lit ni vos réunions, ni vos enregistrements, ni vos conversations, ni vos contacts. Son accès à votre compte Zoom est stocké chiffré et n’est jamais affiché. Pour en savoir plus, lisez la [politique de confidentialité](/privacy).

## Besoin d’aide ?

Voir [Obtenir de l’aide et envoyer un avis](/help/get-help-and-send-feedback).
