# First-run setup

On a fresh install with no cloud provider, Cloth opens "Set up Cloth": Where Cloth runs, Your model, First chat. It
can be finished later and reopened from the Dashboard or Settings. Folder, languages and imports are asked for later.

## Sub-features

- `fresh` the dialog opens by itself on a fresh instance and lists its three steps.
- `local-step` this computer › Choose a model shows a model that fits, with a sized download, a test or a start
  button; or says no model fits.
- `back` Back returns to the first step.
- `account-step` With an account › Choose a model asks for a provider and its key.
- `close-confirm` the X asks "Finish setup later?"; Keep going stays, Finish later closes and saves progress.

## How to get to it (user POV)

- Launch Cloth for the first time.
- Dashboard › Continue setup (covered in [dashboard](./dashboard.md)).

## Driving it with journeys.mjs

Preconditions:

- A brand-new instance (`down` then `up`); desktop target. On phones and on used instances it is SKIPPED.

- **Opens.** Wait up to 6 s for a dialog containing `Set up Cloth` and `Where should Cloth do its thinking?`.
- **This computer.** In `[role=group][aria-label="Where Cloth runs"]` tap `On this …`, then `Choose a model`. The
  title starts `This model fits`, `This model runs on` or `No model fits well`.
- **Back.** Tap `Back`; the first step returns.
- **Account.** Tap `With an account`, then `Choose a model`; `#setup-title` reads `Connect an account`.
- **Close.** Tap `Close setup`; an alertdialog `Finish setup later?` appears. `Keep going` keeps setup open; tap
  `Close setup` again and `Finish later`; no dialog remains and `settings.onboarding.where` is saved.

## Gotchas

- Never press `Download … GB` or `Test this model`: they fetch gigabytes, or load a model on the user's own Lemonade.
- Escape asks the same question as the X.
- The dialog opens a moment after the window is ready; don't conclude "not fresh" from an immediate check.
