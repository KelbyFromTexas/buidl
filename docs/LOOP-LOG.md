# Improvement loop log

What each round of the improvement loop put into the `better` branch. Nothing here is deployed by the loop.

## Round 1, 2026-12-24

**Went in**

1. Shared game links show the game's name, words and picture; restoring a version also rewinds what the genie remembers.
2. A described new game becomes that game instead of being built around the starter; attached code and errors reach the genie whole.
3. A wish keeps its last working version when the AI drops out or time ends, and is tried with two players before it is called done.
4. Stop, Undo and true progress beside the wish line, and a question before deleting a game.
5. Other players and shared things move smoothly.
6. Phone play: taps work on the whole screen, corner texts keep apart, and sound starts more reliably.
7. Players get back into the room by themselves, slow loading is not called a crash, and progress survives signing in.
8. Text files are compressed, and unchanged files are not sent again.
9. Create says before the button is pressed whether a wish can be made, and never loses the idea.
10. The front page starts with an idea, or one press into a real game.

One fix was made while merging: the two-player repair of 3 still cut the whole wish at 2,000 characters, which would have
chopped the attached code that 2 now lets through. It now shortens only the player's words.

**Left out:** none of the ten approved changes. No money, sign-in or refusal file was changed.

**Tests** on the merged code: 599 tests in all 113 test files, 599 passed, 0 failed, 0 skipped, run in groups of at most
two files at a time. `npm run typecheck` and `npm run build` pass. An earlier run had one failure
(`graphics-pipeline-browser`) because `node_modules` was not linked into the folder; it passed once linked.

**Not tried:** real phones, real networks between people, real AI replies, and real link-preview crawlers.

**Before release**

- `engine/` and `genie/` changed, so the tester computer needs the identical code at the same time as the server.
- The two-player repair is one more short round of AI work, paid for like the rest of the wish. It is skipped when the
  wish's money is used up.
- For the owner: when a provider blocks a reply with its own error after a version has passed, that version is kept. If
  such an error should count as a refusal, that is a rule to decide.
- For the owner: progress made while signed out goes to the next account on that browser with no save for the game, which
  matters on shared computers.
- `docs/BUIDL-LANDING-PAGE.md` still describes the old main button on the front page.

## Round 2, 2026-12-24

**Went in**

1. The genie is fully dressed, in the studio and in every shared game.
2. The waiting sign no longer says that carrying blocks speeds up the wish, and someone who only watches is told so and
   is offered only controls that work.
3. The wish line can be read and keeps the genie's answer.
4. Create opens on the idea and the Generate button, and a blank name is taken from the idea.
5. Publishing is explained in plain words, with a name that can still be chosen and a whole Share button.
6. A deleted game can be brought back from a bar on the front page, and games with people in them can be found first.
7. On a phone the game gets the screen, with everything else under More.
8. Visitors keep their name for as long as the tab is open, joining and leaving are shown, and a full room offers another
   way to play.
9. No AI work starts for a wish that cannot be tested, and a short drop of the tester computer no longer ends a wish.
10. Physics works for guests who drive and push, when a game turns the new option on.

One fix was made while merging: the joined/left message of 8 would have covered the watching line of 2 and the "use"
prompt, so it now sits higher.

**Left out:** none of the ten approved changes. No money, sign-in or refusal rule was changed; `web/src/auth.ts` changed
only in how a visitor's random name is kept.

**Tests** on the merged code: 661 tests in all 123 test files, 661 passed, 0 failed, 0 skipped, at most two files at a
time. The message position was changed after that run; `room-news`, `play-phone-browser` and `room-reliability-browser`
were then run again and pass. `npm run typecheck` and `npm run build` pass.

**Not tried:** real phones, guest physics between two real browsers, real AI replies, and the joined/left message and
full-room buttons as seen on a screen (no test opens them).

**Before release**

- `engine/` and `genie/` changed, with new files `engine/genie-clothes.js` and `engine/watching.js`, so the tester
  computer needs the identical code at the same time as the server.
- For the owner: a wish refused because the test robot is away still uses one of the day's wishes. That is a limit rule,
  so it was left alone.
- Dressing the genie took about 280 ms once, as measured by its builder on this PC; look at it on a slow phone.

## Round 3, 2026-12-24

**Went in**

1. Every play button fits on a laptop, and a watcher on a phone can see Join in.
2. The genie's answer is shown once, on the page, while in the game she says "Done! Have a look."; the publish panel
   stays true and offers to ask the genie to fix a failed test.
3. Someone who comes to watch sees the players, and is not treated as one.
4. Touch buttons stay where your thumb is, and nothing sits on the controls or the health bar.
5. My Games keeps a list of deleted games you can bring back.
6. A game's name taken from the idea reads like a name, and the first panels are tidier.
7. The genie has guides for the kinds of games newcomers ask for first.
8. The phone test uses emulated fingers, and lists keys a phone player cannot press.
9. The game keeps going for everyone when the first player looks away.
10. The browser is told at once about the files a game needs.

One fix was made while merging: `test/e2e.test.ts` still looked for the genie's full answer in the game, which 2 moved to
the page. The test now checks the card on the page and her short line in the game.

**Left out:** none of the ten approved changes. No money, sign-in or refusal rule was changed.

**Tests** on the merged code: 709 tests in all 128 test files, at most two files at a time. The first run had 707 passed
and 2 failed, both in `e2e` and both from the outdated check above. After the fix `e2e` was run again twice, 9 of 9 passed
each time; the other 127 files were not run again, as only that test file changed. 0 skipped. `npm run typecheck` and
`npm run build` pass.

**Not tried:** real phones or tablets, real networks, and real AI replies, so whether the new guides improve first results
is not known.

**Known limits**

- The phone test does not report a game that reads WASD or the arrow keys directly, digit keys used for weapon slots,
  `KeyE` without a prompt, Space when there is no jump button, or keys read through `input.bind` or `input.action`.
- "Ask the genie to fix it" goes away when the publish panel is closed, until the next try.
- A game that sets `controller.mode` every frame does not get the new view for watchers.

**Before release**

- `engine/`, `genie/` and `games-templates/` changed, so the tester computer needs the identical code at the same time as
  the server. `genie/candidate-quality.ts` now needs the new `genie/professional-skills.ts`; copy both together.

## Round 4, 2026-12-24

**Went in**

1. Play page: your name is told in the toolbar, never over the game, and someone watching an empty game is told so.
2. Studio: the floating Undo goes once you close the answer (it stays in the menu), and the delete question says where
   deleted games go.
3. One "Test my game" button that tries the game alone, with two players and on a phone size.
4. A full room lets you in by itself when a place comes free.
5. The genie's speech bubble keeps clear of phone buttons and game text.
6. A one-row header on small laptops, and a first greeting that covers nothing.
7. Game links end on a whole word, Newest means first published, and search also finds kinds of games.
8. Players can turn the sound down or off, and set how fast they look around.
9. Cards and shared links say who made a game, when the maker has chosen a name.
10. The wish history in plain words.

Two things were fixed while merging. The new sound button of 8 took the room that 1 needed for a long game name on a
1600-pixel screen, so the full toolbar is a little tighter up to 1700 pixels. In `test/play-phone-browser.test.ts` the
one-row check no longer counts buttons inside the closed sound panel, and the laptop sizes are measured only once the page
has taken up that size's layout.

**Left out:** none of the ten approved changes. No money, sign-in or refusal rule was changed.

**Tests** on the merged code: 752 tests in all 135 test files, at most two files at a time. The first run had 751 passed
and 1 failed, `play-phone-browser`, which failed again alone for the reasons above. After the fix all 31 files that open a
browser and `ux-budget` were run again and all passed; the other 103 files were not, as only a style sheet and that test
changed. 0 skipped. `npm run typecheck` and `npm run build` pass. `creator-browser` and `tour`, which failed in lane 6's own folder,
pass here.

**Not tried:** real phones, Safari or Firefox, real speakers, real AI replies, the real tester computer.

**Known limits**

- A 38-letter game name is still cut on a 1024-pixel screen.
- A game that makes its own sound player is not turned down or muted.
- In a public game with several rooms, "Nobody is playing right now" is about the watcher's own room.
- Every search word must match, so "racing game" misses a racing game that does not say "game".
- For the owner: makers' names are free text and not unique, so somebody could use another maker's name, and names are now
  shown in public. No content check on guest names was found. That is a rule to decide, so it was left alone.

**Before release**

- `engine/anim.js`, `engine/client.js` and `engine/genie.js` changed, so the tester computer needs the identical code at
  the same time as the server.
- In a working copy without its own `node_modules`, `three` and `@dimforge` must be linked there for the tests that serve
  them. The links used for this run were removed.

## Round 5, 2026-12-24

**Went in**

1. Studio: a paused game says so, the menu says "Test my game", and the genie does not repeat the status line.
2. Play page: who made the game, what a remix came from, and no keyboard hint on phones.
3. A full room: one short line, buttons on their own row, and only words that apply to you.
4. Search finds the maker's name, and History names the starter or game it came from.
5. Friends beside you get an arrow when off screen, and a jump pressed slightly late or early still counts.
6. Players who chose no look get different shirts.
7. The wandering genie carries a small "Genie" name tag.
8. The bar at the top of the screen shows its whole label on small phones.
9. The code editor keeps typed code, and moving an object no longer blocks saving.
10. Forge: Undo takes back one change, and an unsaved model waits when you leave the page.

**Left out:** none of the ten approved changes. They merged without conflicts and needed no fixes. No money, sign-in or
refusal rule was changed.

**Tests** on the merged code: 806 tests in all 146 test files, at most two files at a time: 806 passed, 0 failed, 0
skipped, in one run with no reruns. `npm run typecheck` and `npm run build` pass.

**Not tried:** real phones, Safari or Firefox, real AI replies, the real tester computer. Nobody has looked at the new
shirts (6) or the name tag (7) on a screen. The code editor (9) was not tried by hand in a browser: coming back after a
reload, the question on closing the tab, and the phone layout.

**Known limits**

- Forge: a job still running when you leave the page is not shown as running when you come back, so a second one, which
  may cost money, can be started. This was already so. It is worth its own item.
- Forge: when a sign-in runs out, the unsaved model is dropped without asking.
- A game that uses Space in mid-air for something else, such as a slam, can get a jump if the player lands within 0.12
  seconds.
- Code editor: closing and reopening it while a save is under way, and typing more, can show a false "code was changed"
  message. The typed text is kept.
- A remix of an unlisted game says "Community remix" and does not name the game.
- Searching "by Dusk" finds nothing, because only the name itself is searched.
- To check: in games with glow, the genie and her tag may be hidden, from reading the code only. Not from this round.

**Before release**

- `engine/frame.html`, `engine/genie.js`, `engine/kit.js`, `engine/person.js`, `engine/runtime.js` and `engine/API.md`
  changed, so the tester computer needs the identical code at the same time as the server.

## Round 6, 2026-12-24

**Went in**

1. A friend walking behind you no longer breaks the game, and friend arrows are clear and carry the whole name.
2. Reloading or reopening the studio gives you your own place back at once.
3. The play page says who made the game on ordinary laptops too.
4. The studio says when typed code is not saved, before you publish without it.
5. Things added in the world editor land beside the start point, not on top of the player.
6. The first screen on a small phone shows the idea question, with no button on top of it.
7. A friend who comes back wears the same shirt, and screen shake is off for people who asked for less motion.
8. Forge: a model still being made is shown when you come back, and a finished one can be opened.
9. Makers are told when their published game breaks for players, with one press to ready a fix for the genie.
10. Search understands "racing game", "by Dusk" and "cars", and puts the best match first.

**Left out:** none of the ten approved changes. They merged without conflicts. No money, sign-in or refusal rule was
changed. The check in `server/api.ts` for who may use the genie moved into a shared function and decides the same as before.

**Tests** on the merged code: 852 tests in all 154 test files, at most two files at a time. The first run had 850 passed,
2 failed, 0 skipped, and both failed again when run alone. Both were test steps that two changes had made out of date, so
only the tests were changed:

- `player-problems`: "Players had a problem" (9) now opens the Test panel by itself, because of (4). The test pressed
  "Test my game" as well, which closed the panel again.
- `room-reliability-browser`: a tab now keeps a short list of its places (2), and the test edited the old single one.

After that both files passed alone, 6 of 6 and 4 of 4. The other 152 files were not run again, as no product code had
changed. `npm run typecheck` and `npm run build` pass.

**Not tried:** real phones, Safari or Firefox, real AI replies, real model making, the real tester computer.

**Known limits**

- If the connection has already dropped when you go to another page of the site, your studio place can stay held for up to
  30 seconds.
- If the page is reloaded while a code save is under way, the studio can say "not saved" until Code is opened.
- World editor: saving reloads the editor, so a new thing loses its selection a few seconds later. Seen by the reviewer and
  thought to be older. It is worth its own item.
- A visitor who is not signed in gets a new random name in a new tab, and so perhaps a new shirt.
- Forge: after coming back, the Ultimate Create step list is not restored.
- Player problems: at most 600 reports an hour are taken for the whole site, so one busy source can crowd out others. A
  server that is killed can lose the last 2 seconds of repeat counts. The freeze report has no test of its own.
- Searching "cars" also matches words that begin with "car", such as "Card".

**Before release**

- `engine/client.js`, `engine/editor.js`, `engine/frame.html`, `engine/kit.js`, `engine/runtime.js` and `engine/API.md`
  changed, so the tester computer needs the identical code at the same time as the server.

## Round 7, 2026-12-24

**Went in**

1. Searching "cars" no longer finds "Card Castle" and "Scary Forest".
2. Things added in the world editor stand beside each other, however big they are.
3. A game with an error can still be opened in the world editor, and asking for a fix reads plainly.
4. The world editor stays open and keeps the selection and camera when it saves.
5. Players see one friendly message when a game breaks, not red code over their buttons.
6. The genie's name does not cover a friend's name.
7. Inviting a friend still makes sense when a new version comes out mid-game.
8. The first two screens say plainly what happens, and nothing covers them.
9. Scoreboards on phones keep each player on one line in the two starters.
10. The profile shows which game each achievement came from, with a way back in.

**Left out:** none of the ten approved changes. They merged without conflicts. No money, sign-in or refusal rule was
changed.

**Changed after merging:** (3) and (4) each gave a replaced editor frame its layout back. Only the way from (4) is kept, in
`Editor.tsx`, because it uses the newest layout. The other one, in `AuthoringFrame.tsx`, was taken out: from reading the
code, it could have brought back something the maker had just undone.

**Tests** on the final code: 878 tests in all 159 test files, at most two files at a time: 878 passed, 0 failed, 0 skipped.
`npm run typecheck` and `npm run build` pass. The first run on the merged code had three failing files:

- `editor-with-error-browser` waited for the editor frame to be replaced after a save. Because of (4) it now stays, so the
  test checks that instead.
- `editor-keeps-selection-browser` closed the editor by sending it an error. Because of (3) an error alone no longer does
  that, so the test reloads the frame instead.
- `physics` could not find Rapier, because this work folder has no packages of its own. It passed once the folder was
  linked. The browser tests need `node_modules/three` and `node_modules/@dimforge` linked here; the links were removed after.

**Not tried:** real phones, Safari or Firefox, real AI replies, the real tester computer.

**Known limits**

- A running game with an error refuses updates: the edit is saved, but the old version keeps playing until a restart. After
  a code save in that state, the world editor stays closed until then.
- World editor: spacing is generous, and only things added in the editor are avoided, not scenery made by the game's code.
- While the world editor is open it covers the "Preparing" and "Update failed" badges.
- A game that breaks before it is ready shows the message over an empty stage, with no "Try again" button.
- The play page looks for a new version every 15 seconds, so an invite copied in that time still has the old link.
- Colossus on short upright phones: rows take two lines while a message is in the middle. Games people already made get the
  wider scoreboard, but not the shorter names.
- The front page still says "No AI request required.", which (8) did not cover.
- An achievement from someone else's unpublished game shows under "Games no longer available", also for a co-builder.

**Before release**

- `engine/client.js`, `engine/editor.js`, `engine/frame.html` and `engine/genie.js` changed, so the tester computer needs
  the identical code at the same time as the server.
