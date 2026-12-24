# Pump Engine multiplayer community

The social hub is at `/discover`. Its companion pages are `/parties`, `/players`, `/chat`, and `/events`. The existing homepage, creator workspaces, game links and game simulation stay intact. A creator can open **Project tools → Community** in Studio and a player can open **Feedback** or **Chat** in a published, listed game.

## Discover and play together

Discovery ranks listed public releases by the number of connections in current public rooms, then distinct accounts that made an accepted public social action in approximately the last 24 hours, occupied public rooms, and lifetime likes. There is no fabricated online population or extrapolation. Players in private rooms, draft worlds, waiting reconnect reservations, spectators, and obsolete releases do not contribute to public occupancy. Private-room-only games can appear if publicly listed but their room activity is not advertised. This is the observed connected-player count, not a verified count of unique human beings. Search, declared genre/mode/style and size/origin filters, pagination and alternate sorts are available.

Party membership, leader and invitations persist across browser reload and process restart. Invite an opted-in player by their public code; acceptance is explicit. The leader chooses another listed published world that fits the party (up to eight party members). Members individually click **Follow party** to open one shared release-pinned private-room invitation. The normal Play entry still enforces game access, token requirements, current release, room limits and network conditions. Selecting a destination does **not** create reserved seats, bypass a gate or automatically move anyone. Party membership changes invalidate the stored destination, but any already-shared ordinary private-room link and already-connected session are governed by the existing game room rules.

## Social profiles and safety

Existing personal profiles, progress and avatar settings remain available. Public profiles are private by default; public visibility, discoverability, public achievements and contact invitations are explicit settings. Only achievements from currently publicly listed games appear in public profiles, and existing game-reported awards are not independently verified rankings. Ally requests require affirmative acceptance. Blocking denies contact and party following when a blocked pair is present, filters signed-in views where appropriate, and removes pending ally relationships; it does not delete someone's original public contribution for every other reader.

Chat is available to signed-in accounts. Public game messages are readable by signed-in players with access to that listed channel; they display the sender's name and player code. Private messages are accessible to their two participants only, with current recipient contact opt-in and no blocked pair for new sends. Public chat is not a private room conversation. No HTML rendering or automatic links. Per-account rate limits, bounded history, per-author local mute, block and report support are available. Messages are available for up to 30 days and subject to storage limits; reports have an independent 90-day retention window from reporting and can hold a copy of the reported message even after the original expires. At the age limit, rows stop appearing in reads and cannot be used to create new reports. The server removes expired rows at startup and during idle sweeps (scheduled every minute), even without chat activity. Physical removal from live tables occurs on the next successful sweep, not as a promise of forensic erasure. A game owner can review and hide/dismiss reported public game messages. Private reports are durable reporter receipts, not a claim that someone is staffing a moderation inbox. Do not enter secrets in public or private chat; storage is not end-to-end encrypted.

## Creator community

Players can submit a wish on the existing feedback board and vote once each. Owners move items through open, planned, in-progress, released or declined status. These editorial statuses do not automatically call Genie or guarantee a delivery date. Announcements are owner-authored and bounded. Release history contains only actual public listing/publish transitions; no unpublished code, draft version notes or private Genie history are exposed. An older existing release whose date was not recorded is marked without an invented date.

New projects default to remix disabled. A creator can opt in or out of other players copying their published version; existing games with no saved permission retain their previous behavior until changed. Owners may always duplicate their own projects. Disabling remixes stops new copies; it does not revoke already-created independent projects. Other applicable pack licenses remain unchanged.

## Weekly jams and multiplayer events

The weekly game jam has deterministic Monday-to-Monday UTC dates and a rotating theme. Sign up, develop your own game, and submit one of your own listed published games. Previous week's published entries remain visible when their games remain listed. No automatic publishing or rewards. Creators can schedule public multiplayer sessions for their own listed games, set real dates and RSVP capacity, and cancel. RSVPs represent intent rather than current who-is-online attendance or reserved room slots. Players choose to open the game, and the ordinary game access rules remain in effect. No general posting feed, payment or tournament prize system is introduced.

## Running and testing

The platform uses the same authenticated app server and data directory as existing games, with a separate SQLite social database and bounded public-activity records. Persist and back up the data directory just as for other game data. The chat retention scheduler deletes live SQLite rows, not historical files, snapshots, WAL remnants or backup copies; protect those files with least-privilege access and encryption, adopt a separate finite backup expiry policy, and run startup expiry cleanup on restored databases before making them accessible. Periodically review and retire backups in accordance with that policy. This also applies to report snapshots containing message text; a restore must not republish expired messages or reports. Public interaction measurements exclude private chats. All activity inputs are accepted server actions; the browser never claims a player count. The existing HTTP origin and request limits apply, and scoped API keys cannot access social actions.

```sh
npm run verify:social
GENIE_CHROME_PATH=/path/to/chromium npm run verify:social:browser
```

Tests use isolated temporary data directories and mocked Genie providers. Live provider performance, moderation staffing and real device/network load have not been certified. Run a representative production trial before treating any community metrics as operational guarantees.

Public events require an open, listed release. If the game changes eligibility, visitors cannot RSVP to that session; hosts and existing attendees retain management and withdrawal controls. Cancelled and ended sessions are separated from active results and shown in bounded history pages to hosts and attendees for up to 90 days.

## Player profile customization and showcases

Use **My profile** to preview and save avatar colors and style, select a banner,
theme, pattern and accent, and write an optional bio, tagline or pronouns.
Reset restores defaults without publishing the profile. Game and creator-team
showcases have separate opt-in switches, both off by default. Public visibility,
directory discovery, achievements and contact remain separately controlled.

Pin and reorder up to six of your currently published, listed games and six
earned achievements. Draft and unlisted projects remain available only in the
owner's own profile. Platform-recorded milestones use actual project and visit
records; game-reported awards are explicitly not platform-verified rankings.
Creator teams show actual ownership and builder membership rather than inferred
affiliation. Public team records exclude drafts, unlisted projects, private
member IDs and invitations. Blocking and privacy changes protect all sections,
including reads already in progress.
