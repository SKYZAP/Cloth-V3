# Cloth for VS Code

AI agents that work on your code, with the models you choose.

## Start

Open the Cloth panel and choose:

- **Use it in VS Code only.** Then click **Add models**: sign in to a subscription, use an API key, or use a model server
  on this computer. You don't need the Cloth app.
- **Connect to the Cloth app.** The panel shows the chats, agents and models of the Cloth app on this computer. In Cloth,
  go to Settings › Code and click **Connect VS Code**, then **Connect** in VS Code.

To take the app's models, agents and settings along, go to Settings › Code in Cloth and click **Copy settings**. API keys
are copied only if you switch that on. Chats stay in the app.

If VS Code does not open, open the Cloth panel in VS Code and paste a code from Cloth.

## What you can do

- Chat with Cloth or any of your agents about the folder you have open. Type `@` for an agent and `/` for a skill.
- Build a feature from a spec: describe it, answer a few questions and approve the spec. Cloth then builds, tests and
  reviews it, and leaves the changes uncommitted for you. Start with **Build a feature** or `/build`.
- Attach the selected lines or the open file with the dashed button above the message box, or with right-click › Ask Cloth.
- Click the light bulb on a problem and choose **Fix with Cloth**.
- Ask the Code reviewer to check your uncommitted changes from the Source Control view.
- See each change in VS Code's own diff view, and undo it.
- Open a swatch (a page, app, diagram or mockup Cloth made in the chat) in an editor tab with **Preview**.
- Make a new agent by describing it.

The status bar shows when a chat is waiting for your answer.

## Privacy

With the Cloth app, the extension only talks to Cloth on this computer, over an encrypted connection. Disconnect it in
Cloth under Settings › Code, or with the command **Cloth: Disconnect from Cloth**.

Without the app, your chats stay on this computer, and your keys are stored encrypted. Messages go to the model provider
you choose.

## Limits

Cloth reads files on this computer. In a remote window (SSH, WSL or a dev container) you can chat, but Cloth cannot open
the files of that folder.
