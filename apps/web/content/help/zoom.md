---
title: Use Zoom for online sessions
description: Connect your own Zoom account so each online session gets its Zoom meeting and the client gets the link with the invitation.
category: Engagements
order: 7
updated: 2026-11-30
---

## What it does

When you schedule an online session on Zoom, Helvetly creates the Zoom meeting in your Zoom account as you save. The join link goes to the client in the invitation email and in its calendar file (.ics), and it shows with the session and in your connected calendar. If you move the session or change its length, the meeting moves with it. If you cancel the session, Helvetly deletes the meeting in Zoom.

## What you need

- A paid plan. Zoom comes with calendar sync, which the Free plan does not include.
- Your own Zoom account. Each member connects their own, and a session's meeting is created in its host's Zoom account.
- Zoom offered by your installation. If Settings shows no Zoom row, ask your administrator.

## Add Zoom

1. Go to **Settings → Scheduling**. Under **Your calendars**, find **Zoom** and select **Connect**.
2. A Zoom window opens. Sign in to Zoom with the account you want to use.
3. Check the access Helvetly asks for and select **Allow**. The window closes and the Zoom row shows your Zoom email address.

You can also connect while scheduling: choose Zoom in the session form and select **Connect Zoom**. The form keeps what you entered.

## Use Zoom for a session

1. Go to **Scheduling → New session** and fill in the client, host, start and title.
2. Under **Where**, choose **Online**, then choose **Zoom** as the meeting platform.
3. Save. Helvetly creates the meeting and shows its link with the session.

- A series has one Zoom meeting for all its sessions, so the client keeps one link.
- If the host has not connected Zoom, the Zoom option says **Not connected** and the session cannot be saved with Zoom. Connect Zoom first or choose another platform.
- If Zoom does not answer, the session is not saved and a message under the platform says so. Wait a minute and save again.

## Remove Zoom

- **In Helvetly:** go to **Settings → Scheduling**, select **Disconnect** in the Zoom row and confirm. Meetings already created stay in your Zoom account and their links keep working. New Zoom sessions need Zoom connected again.
- **In Zoom:** sign in to the Zoom App Marketplace, open **Manage → Added Apps** and select **Remove** next to Helvetly. Zoom tells Helvetly, which disconnects Zoom in every workspace where you connected it and lets you know.

When Zoom is disconnected, Helvetly deletes its access to your Zoom account and its list of the meetings it created. Your sessions keep their meeting links, and nothing is deleted from your Zoom account.

## Data and permissions

Helvetly asks Zoom only for these permissions:

- **meeting:write:meeting** to create a meeting for a session
- **meeting:update:meeting** to move a meeting when its session moves
- **meeting:delete:meeting** to delete a meeting when its session is cancelled
- **user:read:user** to show which Zoom account you connected

Helvetly sends Zoom the session's title, the client's name, the start, the length and the time zone. It does not read your meetings, recordings, chats or contacts. Its access to your Zoom account is stored encrypted and is never shown. Read more in the [privacy policy](/privacy).

## Need help?

See [Get help and send feedback](/help/get-help-and-send-feedback).
