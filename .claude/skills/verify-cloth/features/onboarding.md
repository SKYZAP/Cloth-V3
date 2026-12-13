# First-run setup

On a fresh install with no cloud provider, Cloth opens "Set up Cloth": Welcome, then Model, Workspace and Start
chatting, with optional steps. It can be finished later and reopened from the Dashboard.

## Sub-features

- `fresh` the dialog opens by itself on a fresh instance and lists its steps.
- `get-started` Get started moves to "Connect a model" (Step 1 of 6).
- `back` Back returns to Welcome.
- `close-confirm` the X asks "Finish setup later?"; Keep going stays, Finish later closes and saves progress.

## How to get to it (user POV)

- Launch Cloth for the first time.
- Dashboard › Continue setup (covered in [dashboard](./dashboard.md)).

## Driving it with journeys.mjs

Preconditions:

- A brand-new instance (`down` then `up`); desktop target. On phones and on used instances it is SKIPPED.

- **Opens.** Wait up to 6 s for a dialog containing `Set up Cloth`; it lists Welcome, Model, Workspace, Start chatting.
- **Get started.** Tap button `Get started`; dialog shows `Connect a model` / `Step 1 of`.
- **Back.** Tap `Back` in the dialog; the Welcome text ("first chat") returns.
- **Close.** Tap `Close setup`; an alertdialog `Finish setup later?` appears. `Keep going` keeps setup open; tap
  `Close setup` again and `Finish later`; no dialog remains and `settings.onboarding.skipped` lists the steps.

## Gotchas

- Escape does not close setup; only the X (then Finish later) does.
- The dialog opens a moment after the window is ready; don't conclude "not fresh" from an immediate check.
- Local models are in Models › Local; the setup copy says so (it used to say "the Run page").
