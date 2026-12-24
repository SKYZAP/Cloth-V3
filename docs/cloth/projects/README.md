# Projects

A project groups chats. It can give them a shared folder, instructions, a design system and starting settings.

## Code map

| File | Role |
|---|---|
| `src/main/agent/projects.ts` | `ProjectService`: CRUD, `chatConfig`, `instructions`, the built-in Automation project, migrations |
| `src/shared/types/projects.ts` | `Project`, `ProjectDefaults`, `PROJECT_COLORS` |
| `src/renderer/src/pages/chat/Projects.tsx` | Project editor (name, folder, instructions, design system, defaults) |
| `src/renderer/src/components/chats/` | The chat list on the desktop and the phone: projects, rows, menus, dragging |
| `src/shared/chat-order.ts` | `groupChats`, `shortList`, `countWaiting`: which chats go where, and which show first |
| `src/renderer/src/pages/chat/Switcher.tsx` | Project picker in the chat header |

## Data model

Table `projects`: `id`, `name`, `folder` (nullable), `color` (hex), `instructions`, `defaults` (JSON
`ProjectDefaults`), `design_id`, timestamps.

`ProjectDefaults` is a partial chat setup: `model`, `thinking`, `permissions`, knowledge (`collectionIds`,
`knowledgeEnabled`), skills, web, custom tools, subagents, code intelligence, images, `container` and
`mcpServers`. (Old `fileAccess`/`shell`/`autoApprove` defaults still map to a permission mode.)

## Behaviour

### Starting a chat in a project

`chat.create({projectId})` applies `projects.chatConfig(id)` = the defaults + `projectId` + `workspace: folder`.
Defaults rank above the shared setup and below what the caller asked for (see [chat](../chat/README.md)).

The keys a project decides stay with it. When the user changes a shared setting in another chat,
`shareSetup` skips those keys for this project's chats (`projectKeys`).

### What the agent is told

`instructions(projectId)` returns:
- "This chat belongs to the project «name»." plus the project's instructions;
- with a design system, "The project follows the design system below…" plus the design's Markdown (tokens and
  rules); see [design-systems](../design-systems/README.md).

The folder's `AGENTS.md`/`CLAUDE.md` comes separately, with the workspace (`rules.ts › folderNotes`).

A project's design system also styles the swatches and mockups its chats publish (`swatches.designFor`).

### Moving chats

| How | What it sets |
|---|---|
| Drag a chat onto a project heading, or right-click › Move to | `projectId`, `sortOrder: null`, and the project's folder as the chat's workspace. A toast confirms |
| The chat header's ··· menu | Move |
| Chat header project picker | Opens that project's newest chat, or creates one |

### Removing a project

`remove(id, {deleteChats})`: chats are deleted, or (by default) moved out of the project. The built-in project
can't be removed.

### The Automation project

`automationProject()` creates a project named "Automation" on first use and keeps its id in kv
(`automation.projectId`), so renaming it is safe. It's marked `builtin: 'automation'`: it can be edited but not
deleted, and one deleted before that rule existed is recreated.
- Chats an automation reports into are filed there (`workflows.deliver`).
- `migrateAutomationChats` once filed older automation chats there.

## UI

### Chat list groups

Pinned chats come first, then one row per project (coloured dot, name, count) with its chats under it on a line,
then "No project" when there are projects, for the chats outside them. Projects have no folders of chats inside. They
fold, and the state is remembered.
- An amber number on a project counts its chats, and their background jobs, that need you.
- A project shows its first 5 chats, then "N more". A chat that is open, running or needs you always shows.
- A chat's row shows an amber dot when it needs you, a blue one while it runs, and otherwise a green ± with its changed
  files. A background job sits under the chat that started it. A name that is cut shows whole in a tooltip.
- **Filter chats** (⌘⇧F) keeps each result under its project.
- The row's **+** starts a chat in the project; its ··· menu, or a right-click, gives New chat, Edit project, Design
  system, Export chats and Sort by date.
- From the keyboard: ↑↓, Home and End move between rows, ←→ fold and open a project, Enter opens a chat, F2 renames it
  and Shift+F10 opens the menu.

### Project editor

Name, folder picker, instructions, design system, and default chat settings. There's no colour picker: new
projects are blue (`PROJECT_BLUE`), and a project keeps the colour it already has.

### Order

Within a group, chats show in the manual order or newest first; see [chat](../chat/README.md).

## API

`projects.list`, `get`, `create`, `update`, `remove`.

## Tests

`projects` and `design-projects` (both `tests/<name>.test.ts`).
