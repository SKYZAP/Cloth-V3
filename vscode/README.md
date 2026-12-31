# Cloth for VS Code

Your Cloth chats and agents, beside your code.

You need the Cloth desktop app on the same computer. Cloth runs the agents and keeps your chats, models and keys. This
extension shows them in a side panel and adds a few buttons to the editor.

## Connect

1. Open Cloth and go to Settings › Code.
2. Click **Connect VS Code**, then **Connect** in VS Code.

If VS Code does not open, open the Cloth panel in VS Code and paste a code from Cloth.

## What you can do

- Chat with Cloth or any of your agents about the folder you have open. Type `@` for an agent and `/` for a skill.
- Attach the selected lines or the open file with the dashed button above the message box, or with right-click › Ask Cloth.
- Click the light bulb on a problem and choose **Fix with Cloth**.
- Ask the Code reviewer to check your uncommitted changes from the Source Control view.
- See each change in VS Code's own diff view, and undo it.
- Open a swatch (a page, app, diagram or mockup Cloth made in the chat) in an editor tab with **Preview**.
- Make a new agent by describing it.

The status bar shows when a chat is waiting for your answer.

## Privacy

The extension only talks to Cloth on this computer, over an encrypted connection. It sends nothing anywhere else.
Disconnect it in Cloth under Settings › Code, or with the command **Cloth: Disconnect from Cloth**.

## Limits

Cloth reads files on this computer. In a remote window (SSH, WSL or a dev container) you can chat, but Cloth cannot open
the files of that folder.
