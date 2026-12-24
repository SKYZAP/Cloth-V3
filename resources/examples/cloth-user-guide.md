# Cloth user guide

Cloth is a desktop workbench for AI work. You chat with any model, let agents work on your files, give them your own documents, build skills and tools, automate tasks, and run local models, all from one app. Chats, documents, skills and settings stay on your computer: in `%APPDATA%\Cloth` on Windows and `~/Library/Application Support/Cloth` on macOS. The only things that leave it are requests to the model providers and websites you use.

The sidebar has **New chat**, **Boards** and **Automations** at the top, your chats and projects in the middle, and four places at the bottom:

- **Models:** On this Mac (On this computer elsewhere), All models and Test models.
- **Library:** Agents, Skills, Knowledge, Memories, Swatches and Design.
- **Extensions:** Connections, Tools and Activity.
- **Settings:** General, Models, Privacy, Phone, Usage and Advanced.

**Ctrl+K** (Cmd+K on macOS) jumps to any chat, page or setting.

## First-run setup

The first time Cloth opens, a short setup has three steps:

- **Where Cloth runs:** on this computer, or with an online account.
- **Your model:** on this computer, Cloth offers the best model that fits its memory and shows the download size before anything downloads. Then it checks that the model can do real file tasks. With an account, pick a provider and paste its API key.
- **First chat:** opens a new chat with that model.

**Set up later** keeps your place. Cloth asks for the rest when it's needed: which languages you use, and whether to copy skills, agents and connected apps from Claude Code, Claude Desktop, Cursor, Codex or GitHub Copilot. **Settings › Advanced › Data & about** opens each of these again, and **Run setup again** starts over.

## Which way to work

The **Mode** button in the message box has three modes:

- **Chat:** questions and small fixes. Cloth works directly and shows each change.
- **Plan:** Cloth reads first and writes a plan. Nothing changes until you press **Approve and start**.
- **Build:** larger features. Cloth settles the decisions, writes a spec and waits for your OK, then builds and reviews it.

Two more ways to work are commands you type in the message box:

- **/openspec** takes a change from proposal to a committed branch with OpenSpec.
- **/squads** gives one feature to a team of agents. It's experimental.

**Boards** suit a defined goal broken into tickets that agents pick up.

## Providers and models

Open **Models** and choose **Add model** to run one on this computer or connect an online service. **All models** lists every model with where it runs, what it can do and what it costs.

- **OpenAI** uses the Responses API; **Anthropic** uses the Messages API. Both need an API key.
- **OpenAI-compatible** covers LM Studio (`http://localhost:1234/v1`), Ollama (`http://localhost:11434/v1`), llama.cpp, vLLM and OpenRouter.
- **LiteLLM** connects to a LiteLLM Proxy (`http://localhost:4000/v1`) with a virtual key or the master key. **Fetch list** reads each model's context size, output limit, price (cache prices included), vision and the reasoning levels it takes from the proxy, and leaves out speech, transcription and rerank models. Models on the proxy are priced even when it runs on this computer.
- **Fetch list** lists a provider's models. Each model shows its context size and what it can do: **Reasoning**, **Vision**, **Embed** (embedding model) and **Images** (image generation). Click a chip to correct it.
- The star marks the default chat model. **Settings › Models** sets which model does each job (chat, embeddings, images and chat titles).
- Set a price (USD per 1M input and output tokens) for models the built-in price list doesn't know; **Settings › Usage** uses it for cost.
- API keys and secret headers are encrypted with your system keychain and are never shown in the app.

## Local models

**Models › On this Mac** (On this computer elsewhere) shows the memory in use, the models ready to use, and ones that fit. Models run with Lemonade Server or llama.cpp, and a running model is available in every chat like any other model.

- **Load** starts a model and **Unload** frees its memory. **How much it can remember** sets its context length.
- **Check it** under "Can it do agent work?" gives the model five small file tasks in a throwaway folder and shows how it did.
- **Test models** asks up to four models the same thing side by side, or runs a test set and scores it.

- **Search models** finds GGUF models and marks how well each fits your hardware ("Fits on the GPU", "Fits on the GPU even at full length", or partial offload).
- **Advanced options** sets the **context window** (up to the model's limit), the **reasoning level** for models that think (or turn thinking off), the context cache and extra server arguments.
- Downloads resume if interrupted. Reset Cloth can keep downloaded models.

## Image generation

Models marked **Images** generate pictures: OpenAI `gpt-image` and DALL·E, open models such as Flux or SDXL on compatible servers, and OpenRouter models that output images.

- **Generate** on an image model opens a playground: type a prompt, pick square, landscape or portrait.
- In a chat the agent can call `generate_image`. It uses the image model set in Settings › Models, or the first model marked Images. **Open** shows the image in your viewer; **Save as…** copies it anywhere.

## Chat

Chats are listed in the sidebar. The conversation is in the middle, and a side panel opens on the right.

### Starting and finding chats

- **Ctrl+N** (Cmd+N on macOS), or **+** beside **Chats**, starts a chat in the project you see. A new chat offers four starting points: ask about a folder, fix or build something, write from your files, or do something regularly.
- **Ctrl+K** finds chats, messages, pages and settings. **Ctrl+P** switches between chats. **Ctrl+B** folds the sidebar to icons.
- Chats get a short AI-written title after the first answer (Settings › Advanced › Chat).
- **Projects** group chats under a shared folder, instructions and starting settings. The sidebar shows one project at a time: click its name to switch, or pick **Other chats** for chats in no project. New chats start in the project you see, with its settings. Background jobs show under the chat that started them.
- **Needs you** by a chat means it waits for your answer. A small spinner means it is working.
- Chats are **archived** rather than deleted: **Ctrl+E** archives the open chat, with Undo. The chat's **···** menu has Rename, Move to project, Archive and Delete.

### The message box

- **+** adds files and images, a folder, skills and commands, or an agent. You can also drop or paste files.
- **Mode** picks Chat, Plan or Build. **Permissions** picks Manual or Auto, and has the **Private chat** switch.
- The amount beside the ring is what this chat has cost so far, including agents. It stays at $0.00 for models without a price.
- The ring shows how full the model's context is; click it to summarise the chat.
- **Send** becomes **Stop** while Cloth works. You can still type: **Enter** adds a message Cloth reads after the current step, and **Alt+Enter** queues it until the work is done.
- The line under the box has a **folder** button, a **branch** button when the folder uses git, and the model with its reasoning level on the right. Click one to change it. The folder menu's **Run commands in** picks this computer or a container. The branch menu switches or creates branches and worktrees.
- The strip above the box says what is happening: the current step, a question, a plan to approve, or how the last run ended. A soft glow passes across it: blue while Cloth works, amber when it needs you, and once in green when it's done.
- Type **/** for commands and skills, and **@** for agents and files.

### Private chat

A private chat stays on this computer. It only uses local models, and web tools, custom tools, connected apps, image generation and computer use are off. Commands the agent runs in the folder can still go online.

### Permissions and plans

- **Manual** (the default) asks before risky actions: deleting, writing outside the chat's folder, installing packages, publishing and similar. The request says what each part of a command does. **Run it all** runs it, **Run only the safe part** leaves out the risky rest when that's possible, and **Deny** refuses it.
- **Auto** acts without asking.
- In **Plan** mode the agent only reads, then shows its plan on the message box with the steps and the files that will change. **View Plan** opens it in full. **Approve and start** switches the chat to Chat mode and carries the plan out with your Permissions; **Ask for changes** sends it back.

### Working on files

Give a chat a folder (under the message box, or from a project) and the agent can read, search and edit files there.

- **AST tools:** `ast_grep` searches code by structure with ast-grep patterns, such as `console.log($$ARGS)`; `ast_edit` rewrites every match (for example to `logger.debug($$ARGS)`), with one approval and one Undo. Languages: TypeScript, TSX, JavaScript, HTML, CSS, Python, Go, Rust and Java.
- **Code intel** starts language servers when first needed: bundled ones for TypeScript and Python, plus gopls, rust-analyzer, clangd or jdtls (Java) for the languages you picked. **Settings › Advanced › Languages** installs, updates or removes Cloth's own copy of each (rust-analyzer and clangd from their official releases, jdtls from Eclipse, gopls built with your Go toolchain); a copy already on PATH works too, and Cloth's own copy is used first. jdtls needs Java 21 or newer and keeps its project data in Cloth's data folder; the first check in a Maven or Gradle project waits while it imports. The `lsp` tool gives diagnostics, go to definition, find references, hover types, outlines and project-wide rename. New type errors after a change go straight back to the agent.
- **Shell** runs commands in the folder: PowerShell 7 (or Windows PowerShell) on Windows, your login shell on macOS and Linux. On macOS the agent uses your login shell's PATH. With Git for Windows installed, Windows chats also get a **bash** tool (Git Bash) beside PowerShell; WSL's bash is never used.
  - `cd` carries over: the next command starts where the last one ended, as long as it stays inside the chat's folder. A command that leaves the folder sends the next one back to the folder itself. Approvals show the folder each command runs in.
  - **Background commands:** the agent starts dev servers, watchers and long builds with `run_in_background`, then reads their new output (`shell_output`) and stops them (`shell_stop`). Each one opens as a tab in the chat's **Terminal** panel with its live output: **Stop** on the tab ends it (the output stays to read), and closing the tab ends it too. They also stop when you stop or delete the chat or quit Cloth. They ask for approval like any other command.
- **Coding rules** (Settings › Advanced › Coding rules) and a folder's `AGENTS.md` or `CLAUDE.md` are part of every agent's instructions there. ast-grep rule files (the folder's `sgconfig.yml`, and a global rules folder) are checked on every file the agent changes.
- Every change is checkpointed. Trace cards list the files changed with +/− counts; **Undo** restores them.
- File paths in replies are links: click one to open the file in the side panel.

### Agents in a chat

- The chat agent can hand a job to a subagent with the `task` tool, at an access level (Reader, Writer or Operator) and reasoning level that suits the job. Several run in parallel, each with a fresh context; each shows as a card that streams its steps and ends with its report.
- Settings › Models › Subagents sets how many run at once, how many steps each may take, the most they may do, and the model that runs review checks.
- For multi-step work the agent keeps a **plan** with `todo_write`, shown in the strip above the message box while it works, and can ask you questions with `ask_user`.
- The chat agent can also read your other chats (`session_list`, `session_read`) and set up agents, automations, MCP servers and model providers for you. In Manual it asks first.

### Long chats

Near the model's context limit, older turns are summarised (goal, progress, decisions, next steps). Turn this off in Settings › Advanced › Chat.

### Chat backgrounds

Settings › Advanced › Chat › Background puts an animated background behind the conversation. Five built-in themes, one per style: **Crimson flow** (the default), **waves**, **mesh**, **swirl** and **halftone**. **Strength** sets how much shows through. Ask a chat for a new look ("make the background slower and blue") and it makes or adjusts a theme with its `chat_theme` tool. Backgrounds hold still when your system is set to reduce motion.

### The side panel

**Ctrl+.** shows or hides the side panel. Up to three tabs can be stacked in it.

- **Setup:** the chat's agent, instructions and context, knowledge, skills, tools and MCP servers, with the token cost of each.
- **Terminal:** interactive shells in the chat's folder or container. **Ctrl+`** opens it. Copy with **Ctrl+C** when text is selected (otherwise it stops the running program) or **Ctrl+Shift+C**, and paste with **Ctrl+V**; on a Mac, **Cmd+C** and **Cmd+V**. The agent can read what a terminal shows (`terminal_read`), for example an error you want it to look at, but never types into it.
- **Files:** the folder's tree and a file viewer.
- **Git:** changes, staged and unstaged diffs, discard, an AI-written commit message, and commit.
- **Agents:** the subagents working for this chat.
- **Documents:** the chat's plans, Build's documents and the folder's OpenSpec changes.
- **Swatches:** the chat's swatches, live (see Swatches).

### Build mode

For building features properly. It has three stages: settle the decisions and write the spec, build, and review.

- It always waits for you to approve the spec before it builds.
- The main agent does the work itself. When tickets can be built at the same time, agents build them in their own git worktrees and their work merges back into the chat's branch. Unfinished work is kept on its branch.
- Review checks must prove each finding by running a command and showing its output. Build isn't done while the project's own checks fail, unless you choose **Finish anyway**.
- At the end it commits the finished work and removes its worktrees and worker branches. Branches dropped with unmerged work are logged with their commit, so they can be restored.

### OpenSpec

Type **/openspec** to start it. It takes a change from proposal to a committed local branch with the OpenSpec command-line tool (it pushes and opens a pull request only when you ask for one), which ships with Cloth. A progress strip and step cards show where it is, and you can pause after Propose to review the proposal.

### Containers

Under the message box, open the folder menu and set **Run commands in** to **Container** to run a chat's commands there instead of on your computer. Cloth copies the folder in (skipping what `.gitignore` excludes), forwards ports the container opens, and offers the changes back to your real folder for review. If there's no container app, Cloth offers to set one up.

### Computer use

With computer use on, the agent sees the screen and controls the mouse and keyboard. A banner shows while it works, and a keyboard shortcut stops it at once. On macOS, grant Screen Recording and Accessibility when asked.

## Boards

**Boards** drives tickets through agents. Tickets sit in four columns: To do, Working, Needs you and Done. Until you have a board, a sample shows how it works; no agent runs and no files change. **Use my folder** starts your own.

- Connect **Plane** or **Jira**, or use a **Cloth board**: an offline board in Cloth's own storage, with no account or token.
- A **planner** researches what the ticket depends on (web and docs) and writes requirements into it. A **reviewer** checks them against the goal. An **implementer** builds in its own copy of the code: a git worktree when the code folder is a git repository, otherwise a plain copy. Git is optional.
- **Edit project** sets a project's name, the agent for each step (Requirements, Review, Build: any of your agents, or the built-in ones) and its code folder. On a Cloth board it also deletes the project with its tickets.
- Per project, choose what agents may do: no commits (changes wait in their copy for you to apply), commit locally, or commit and open a PR. Commits and PRs need a git repository. Also: whether to sync ticket changes back to the tracker, whether to approve requirements before building, how many review rounds, and how many check fixes to try.
- When a PR fails its checks, the implementer reads the CI logs, finds the cause and pushes a fix to the same PR.
- Each feature lands as one conventional commit, with PRs titled `[Cloth][KEY] Title`.
- **Open in chat** starts a chat for a ticket with its requirements and PR in the message box.

## Swatches

A swatch is a page, document or image a chat publishes with `publish_swatch`: an HTML page, Markdown or SVG.

- It shows live in the conversation. **Open** shows it in the chat's Swatches tab; close it there to pick another of the chat's swatches.
- **Library › Swatches** lists every swatch, with versions, renaming, a new link, and deletion.
- Each swatch has a private link. Turn on **Share on your network** to open it from phones and other computers on the same network.
- Swatches are served on port 7841. If another app (or another copy of Cloth) already uses it, the Swatches page says so; **Change the port** opens **Settings › Advanced › Swatches**, where you can also turn network sharing on or off.
- Swatch pages run sandboxed: they can't read Cloth's data or each other's.

## Automations

An **automation** is a task an agent does on its own: a prompt with the tools, knowledge, folder and commands it may use.

- **New automation** drafts one from a description, such as "Every weekday at 8:30, run the tests in my project folder and explain any failures." Check its steps, **Try it now**, then **Turn on**.
- Cloth must be running. It can keep running in the menu bar or tray after you close the window, and open when you log in (Settings › General › Running). If a run was missed, Cloth asks, runs it once or skips it, as you choose there.
- **When it runs:** only when you run it, or on a schedule. It can also run when files in its folder change, a web page changes, or an MCP check changes.
- **Folder:** none, a folder on this computer, or an empty folder in a container (it starts with nothing, needs Docker, and keeps the files you keep from its runs).
- **Reports:** it reports in a chat (one per run, in the Automation project), with a desktop notification, or as a note in one of its knowledge collections.
- Risky actions are refused, since nobody is there to approve them.
- **Export as app** packages an automation as its own Windows installer to share.

## Agents

**Library › Agents** shows Cloth's helpers. Each has one job. Cloth is the main agent in every chat; the others take jobs it hands out, or answer when you type **@** and their name. **Start chat** opens a chat with one.

- Built in: **Designer** (builds UI, following the project's design system), **Researcher** (searches the web and knowledge and cites sources; read-only), **Code reviewer** (reports findings with file and line; never edits) and **Merge confidence** (scores how safe a change is to merge; read-only).
- Each agent has a purpose, instructions, an **access level** (Reader, Writer or Operator), a **reasoning level** (Low, Medium, High or Max), a model, and the skills, tools, connections and knowledge it can use.
- **New agent** drafts one from a sentence. **Import file** adds one from a file someone shared.
- **Compare what they can do** shows the whole team side by side.

## Memories

Chats save lasting facts on their own, and **Add memory** adds yours. Each applies to every chat, a project, a folder or an agent. **Library › Memories** shows where each came from, and lets you edit or forget it.

## Knowledge

**Library › Knowledge** holds collections of documents: files, whole folders (code-aware), PDFs, Word documents, web pages (with optional crawling) and pasted text.

- Pages built with React, Angular or Vue are rendered with the bundled Obscura browser (**JS rendering: Auto**); **Always** renders every page, **Off** uses plain HTTP.
- Documents are split along Markdown headings; each chunk keeps its heading path, such as `Guide › Install`. Settings › Advanced › Knowledge sets chunk size and overlap.
- **Keyword** search uses SQLite FTS5 with BM25 ranking. **Vector** search needs an embedding model on the collection. **Hybrid** fuses both. **Agentic** search plans several sub-queries, checks coverage, runs follow-ups and reranks.
- **Get an answer** answers a question from your collections with its sources. **Find passages** shows the matching text.
- **Find by meaning** turns on search that isn't limited to the exact words, with a small local model.
- Changing a collection's embedding model drops its vectors; **Embed missing** rebuilds them.
- The **Cloth examples** collection (this guide plus Git, HTTP, regex, cron and SQL references) can be reloaded from the Knowledge page.

## Skills

A skill is a folder with a `SKILL.md` file: YAML front matter (`name`, `description`) and Markdown instructions. Extra files load on demand.

- **Add skills** imports from `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills` or any folder, or installs from the skills.sh registry. Skills with the same name from different sets install side by side.
- **Write one** drafts a skill with AI.
- **Tests** run eval cases against a model, graded by a judge model. **Baseline** reruns each case without the skill; **Freshness audit** looks for outdated advice.
- Verdicts: **fresh**, **stale** (below 80%, a 20-point drop, or a high-severity audit finding), **failing** (under 50%) and **redundant** (the model does as well without it).

## Tools

**Extensions › Tools** shows how many tokens a new chat starts with, the tool packs, and your custom tools. A pack loads when a task needs it, so chats start small. Every pack is on; turn one off and chats can't load it.

- **HTTP** tools call an API; URL, headers and body are templates such as `https://api.example.com/items/{{id}}`.
- **JavaScript** tools run an async function body with `args`, `fetch` and `console`.
- **Command** tools run a program with one argument per line, with no shell, so values can't inject commands.
- **Prompt** tools call a model with a templated prompt.
- Every tool has a **Test** panel. A tool a chat makes with `tool_create` is reviewed by you before it can run code, then works everywhere.

## Web search

New chats can search the web when a task needs it. To stop that, turn off **Web** in **Extensions › Tools**, or start a private chat.

Pick an engine in **Settings › Advanced › Web search**.

- **Obscura** is a headless browser that searches DuckDuckGo. It starts instantly and also renders pages for `web_fetch`.
- **SearXNG** queries several search engines at once. Cloth starts its bundled copy on first use, bound to 127.0.0.1, or you can point it at your own instance.
- `web_fetch` blocks localhost and private network addresses unless you allow them.
- Images from the web in replies wait for a click before they load.
- Downloads and searches trust your computer's certificates, so antivirus or company proxies don't break them.

## Connections (MCP servers)

**Extensions › Connections** connects Cloth to other apps and lets other apps use Cloth. Both use MCP.

- **Connected servers** give chats and agents more tools. Add them by command or address; their secrets are stored encrypted. A server that is **On** is available in every chat and agent; a chat can still turn it off for itself, or narrow it to some tools, in Setup. **Off** means no chat gets it and it isn't started. Servers added anywhere (a chat, setup's import) show on the page at once.
- Servers at a web address that sign in through the browser (Datadog, Linear, Notion and others) need no token: when one asks, the server shows **Sign in**, which opens its sign-in page. Cloth keeps the sign-in and refreshes it; **Sign out** forgets it. For servers that need a client made by hand, add `"oauth": { "clientId": "…", "callbackPort": 8080 }` to its JSON.
- Configs can read environment variables as `${VAR}` or `${VAR:-default}`, as in Claude Code and Cursor.
- Changing **Ask me first** or **Run without asking** applies straight away without restarting the server.
- **Cloth's MCP server** at `http://127.0.0.1:7811/mcp` lets other apps use Cloth: `skill_list`, `skill_use`, `skill_create`, `rag_search`, `rag_collections`, `rag_index`, `tool_create` and `web_search`. **Extensions › Activity** shows each call.
- **Connect an app** makes a key for Claude Code, Claude Desktop, Cursor, GitHub Copilot or another app, with the setup text to paste into it. You choose what each app may do, and can disconnect it at any time.

## Usage

**Settings › Usage** covers the last 24 hours, 7, 30 or 90 days, or all time: how much ran on this computer, tokens, estimated cost, model calls and failures, response time and tool calls. Below are usage over time, which parts of Cloth use the most tokens, busiest hours and a per-model table. **Set a limit** warns you when online models cost more than you choose.

## Phone

Settings › Phone pairs the Android app by QR code. Use Cloth from your phone on the same Wi-Fi, or anywhere with Tailscale. Only paired phones can connect, and they never see your saved secrets.

## Settings

- **General:** theme (system, light or dark), text size, whether Cloth keeps running after you close the window, and backup.
- **Models:** which model does each job, spending limits, and subagents.
- **Privacy:** what Cloth sent out, where and why, and whether to ask before sending.
- **Phone** and **Usage**.
- **Advanced:** Chat, Knowledge, Design systems, Coding rules, Languages, Web search, Network, Swatches, MCP server, Dependencies, and Data & about.
- **Ctrl+F** finds a setting. The line at the bottom counts the settings you've changed and can reset each one.

### Back up, restore and move

**Settings › General › Backup** saves your chats, skills, agents and settings to one file. API keys, downloaded models and project folders are left out. **Move to a new computer** makes the same file locked with a password, which can't be recovered. **Restore** checks the file, then restarts Cloth with it; **Go back** returns to what you had before.

### Reset

**Settings › Advanced › Data & about › Reset Cloth** deletes everything and restarts with defaults, optionally keeping downloaded models.

Installed Windows builds update themselves from Cloth's releases; Settings shows when an update is ready.

## Keyboard shortcuts

On macOS use Cmd instead of Ctrl.

| Shortcut | Does |
|---|---|
| Ctrl+N | New chat |
| Ctrl+K | Find chats, pages and settings |
| Ctrl+P | Switch chats |
| Ctrl+B | Fold or unfold the sidebar |
| Ctrl+, | Open Settings |
| Ctrl+/ | Show the shortcuts |
| Ctrl+E | Archive the open chat |
| Ctrl+. | Hide or show the side panel |
| Ctrl+` | Open the terminal |
| Ctrl+F | Find a setting (on Settings) |
| Alt+Enter | Send when the current work is done |
| / | Commands and skills (in the message box) |
| @ | Agents and files (in the message box) |
