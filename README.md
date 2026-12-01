# Recomp Training Log

A per-set workout checklist that runs in the browser as a home screen app and keeps working with no signal. It holds two programs, and you pick the active one in Settings under Program:

- **Recomp A, B, C:** three full-body lifts a week, plus the 12-3-30 incline walk on the off days.
- **Life Time 4-day:** upper strength Mon, lower strength Tue, upper volume Thu, lower volume Fri. Both upper days finish with a plank, 3 holds of 30–60 seconds. Wed and Sat are easy days (30–45 min of incline walk, bike, swim or a class, plus about 10 min of mobility), and Sun is recovery. For weeks 1–3, stop every set 2–3 reps short of failure.

Switching programs keeps everything: the other program's exercises, any workout in progress and your whole log. A lift that appears in both programs, like the back squat, shares its working weight and history.

## Put it on your phone

1. Open https://jsaintandre.github.io/recomp-log/ in Safari.
2. Tap Share, then Add to Home Screen.
3. Open it from the home screen icon from then on. The icon keeps its own copy of the log, separate from Safari.
4. To bring over an earlier log, go to Settings and tap Restore from a backup.

## Coming back after time off

Settings has a Comeback ramp. It starts every lift at 60, 70 or 80% of its program weight and climbs back to 100% in even weekly steps over 2 to 4 weeks. Each new week, a lift shows a button to step up to that week's weight. Starting the ramp resets the program start date to today, so the week count and the deload reminder start over.

## Body check-ins and photos

Log a check-in once a week from Your log. Body weight and waist are up front. More measurements holds chest, arm, thigh, and the body fat and muscle mass from Life Time's InBody scan. Each check-in can also take a front, side and back photo. Photos are shrunk to about 200 KB each and kept on the phone only. Compare in Your log puts two dates side by side.

## Progress charts

Tap any tile in Your log, for a lift or a body measurement, to open its chart. Lifts can show working weight, estimated 1-rep max or volume, over 1 month, 3 months or all time. Deload weeks are left out of lift charts.

## Adding and changing exercises

Tap + Add an exercise at the bottom of a day. Pick one from the list to bring its weights and history with it, or type a name for your own. Set the equipment, sets, reps (or seconds for a timed hold like a plank), rest, starting weight and weight jump, and whether reps count per side.

Tap the ⋯ on any exercise to change it. Changing the name keeps the same lift and its history. Picking a different one from the list replaces it on that day. Move up, Move down and Delete are at the bottom, and every change can be undone from the message that follows.

The form also has:

- **Also add it to:** tick other days to put the same exercise there too. It's the same lift everywhere, so it shares one weight and history.
- **Superset with the next exercise:** pairs it with the one below it. Checking a set skips the rest timer so you go straight to the partner, and the partner's rest runs after its set.

The cardio tab (12-3-30 or the easy day) takes exercises too, such as core or mobility work. They're logged with that session.

## Cardio and suggestions

Every day ends with a short checklist. On lift days, it starts with a suggested bit of cardio for that day, followed by daily suggestions: steps, protein, water and sleep. The cardio tab shows the suggestions too. These are optional. They don’t count toward the set total, but they’re saved with the workout and show up in the CSV export.

## Exercise swaps

If a machine is taken, tap the swap icon on an exercise and pick an alternative that trains the same muscles. The swap is for today only and logs under its own name, with its own weights and history. To keep the new exercise, open the swap again and tap Keep it in the program.

## Your data

The log is stored only on the phone, in the home screen app. Nothing is sent to GitHub or anywhere else, so the code in this repo never contains your workouts.

The app keeps automatic snapshots on the phone: one at the start of each day, one after each workout, and one before any restore or erase. Settings > Automatic snapshots puts the app back to any of them. They undo mistakes, but they are stored inside the app.

Removing the home screen icon or clearing website data erases the log and its snapshots. A web app on iPhone cannot save files on its own, so after a workout the app asks for a backup when the last one is more than a week old. One tap opens the share sheet; save it to Files or iCloud Drive. Backups include photos unless you turn that off in Settings.

## Files

- `index.html` is the whole app.
- `sw.js` caches the app for offline use.
- `manifest.webmanifest` and the `icon-*.png` files make it installable.
- `tests/smoke.test.js` loads the app in Chromium and checks that it opens, keeps a logged set after a reload, restores a backup after erasing everything, opens offline, steps the comeback ramp correctly, and covers charts, swaps, check-in photos and snapshots, and that a lift added to the program reaches a phone's saved program once.

## Tests

```
npm install
npx playwright install chromium
npm test
```

GitHub runs the same tests on every pull request and on pushes to `main`.

To update the app, replace `index.html`. If you change `sw.js`, bump the cache names at the top so phones pick up the new files.
