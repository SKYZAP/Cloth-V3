This is a test version of Cloth 2.0. It installs over the Cloth you have and uses the same chats and settings. People on a stable version are not updated to it.

## New
- Cloth for VS Code: your chats and agents in a sidebar next to your code. Download the `cloth-vscode-2.0.0-alpha.3` file for your computer below. Most Windows PCs need the one ending in `win32-x64.vsix`. In VS Code, open Extensions, click the three dots and choose Install from VSIX. Do not double-click the file: it can open in Visual Studio, which cannot install it. It needs VS Code 1.106 or later.
- Cloth for VS Code now also works without the Cloth app. At first start, choose Use it in VS Code only and add your models there, or connect it to the app.
- Your settings, models and agents can be copied from Cloth to VS Code: Settings › Code › Copy settings. API keys are copied only if you switch that on, and chats stay in Cloth.
- Cloth for VS Code can build a feature from a spec. Choose Build a feature, describe it, and approve the spec that Cloth writes. Cloth then builds, tests and reviews it. The spec and its diagram open in a tab.
- In VS Code, a swatch that Cloth makes in a chat has a Preview button that opens it in a tab.
- Settings opens in a window, groups its options and finds single settings.
- MCP servers are managed inside Settings, and Add server browses the GitHub MCP Registry.
- Chats can be pinned.
- The Swatches side panel is simpler and has Open in browser.

## Changed
- Cloth has a redesigned chat bar, sidebar and pages on desktop and phone.
- Models is one list, and adding a provider takes two steps.
- On Windows the window buttons sit in the page header.
- Chat compares its result with the exact wording of your request before it finishes.
