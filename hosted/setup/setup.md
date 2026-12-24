# Setting up PlayMCP Station for somebody

You are an AI assistant with a terminal on this person's own computer, and they asked you to set up PlayMCP Station: a local workstation for making music games with PlayMCP. It is a program on their computer that opens in their browser. This page is the whole procedure. Tell them in a sentence what you are about to run before you run it.

## 1. Install or update it

Windows, in PowerShell:

    irm https://playmcpstation.pages.dev/install.ps1 | iex

Mac or Linux:

    curl -fsSL https://playmcpstation.pages.dev/install.sh | sh

It needs no administrator rights and no Node.js of their own. Everything goes in one folder: `%LOCALAPPDATA%\playmcp station` on Windows, `~/.local/share/playmcp-station` elsewhere. The same line updates it, and their drafts and sign-in are kept in `~/.playmcp-ui`. If you prefer to read a script before running it, download it first.

## 2. Check that it runs

`http://127.0.0.1:5220/station/hello` answers `{"ok":true,"app":"playmcp-station",...}`. If it does not, start it from the desktop icon and look at what its window says. If port 5220 is taken by something else, tell the person what is using it and let them decide.

## 3. What only the person can do

- Press **sign in** at the top right of the station and approve it on playmcp.io. Never ask for their password or a token.
- Choose who helps them, on the **ai chat** screen: Claude Code or Codex if they have a plan for one, or a free AI that runs on this computer.

## 4. Connect yourself to PlayMCP, if they want you to build games

The PlayMCP server is `https://playmcp.io/mcp`. In Claude Code: `claude mcp add --transport http playmcp https://playmcp.io/mcp`, then `/mcp` to sign in. The guide to working with it is https://playmcp-guide.pages.dev, which has a plain text version for you.

When you are done, tell them it is open at http://127.0.0.1:5220/ and that the desktop icon opens it again.
