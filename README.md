# playmcp studio

A workstation screen for PlayMCP that runs on your own computer. It shows your projects, opens a song as its real recordings and notes so you can edit them, runs every PlayMCP tool with its settings, and keeps everything each tool has made.

It is a local program. You sign in with your own PlayMCP account, and the sign-in stays on your computer.

If you got this from the playmcp station site: that site is only a screen. It shows nothing until this program is running on your computer and you have pressed **connect this pc** there and said yes. Your sign-in, your songs and your files stay with this program; the site never receives them. You can also skip the site and use the program by itself at the address below.

## Run it

The short way, on Windows, in PowerShell:

```
irm https://playmcpstation.pages.dev/install.ps1 | iex
```

On a Mac or Linux:

```
curl -fsSL https://playmcpstation.pages.dev/install.sh | sh
```

It brings its own Node.js, puts everything in one folder and makes a desktop icon. Run it again to update.

From this folder instead, with [Node.js](https://nodejs.org) 20 or newer:

```
npm install
npm start
```

Your browser opens at http://127.0.0.1:5220/. Press **sign in** at the top right and approve it on playmcp.io. After that your own projects appear.

On Windows you can also double-click `playmcp.cmd serve`, or run `playmcp serve` from this folder.

## Working on a game by hand

The **canvas** screen opens a game from a folder on this computer, or one of your own games on PlayMCP. Click a thing in the game and drag it, pull its corner to resize it, or press delete to hide it. The tabs beside it hold the rest:

- **words**: type over any text in the game.
- **timing**: move, add and remove presses, and move where chapters start. This works when the game keeps its presses in `chart.json` and its chapters in `song.json`, the files PlayMCP itself uses.
- **files**: put another picture, sound or model in place of one in the game, or change a picture's colors.
- **numbers**: the named numbers, colors and switches in the game's code, which change while the game plays.

A 3D character can also be posed: pick it, press **pose it**, and drag its dots. The 48 ready moves in `web/moves` are from [Mesh2Motion](https://github.com/Mesh2Motion/mesh2motion-app), released under CC0.

What you save by hand is locked. The list is written to `station-locks.json` in the game's folder so an AI can read it, and if anything changes one of those parts later the canvas tells you and can put yours back.

Your changes are kept as a draft on this computer. The game itself changes only when you press **save into the game** and say yes. A folder keeps a backup of every file a save touches, and **undo last save** puts them back. Saving a game that is on PlayMCP updates it for everyone who plays it, and costs 2 credits.

Pictures drawn on a 2D canvas and objects in a three.js scene can be picked up. A game drawn entirely by its own shader has nothing separate to pick up, though its numbers still work. A project that needs a build step has to be built first.

The game runs at its own address, http://localhost:5222/, so that its code cannot reach your sign-in.

## Checking a game

The **checks** screen runs PlayMCP's check, its recording and its judge with one button each. The price is on the button, so pressing it is the yes. What came back is shown in plain words beside the recording, and **players** shows how far people got.

## What stays on your computer

- Your sign-in, in `.playmcp-ui/auth.json` in your home folder. Delete that file, or press **sign out**, to forget it.
- A log of the calls made from this computer, in `.playmcp-ui/calls.jsonl`.
- Drafts and backups from the canvas, in `.playmcp-ui/stage` in your home folder.
- Copies of pictures and sound you have opened, in the `cache` folder here, so they load quickly the second time.

**Blockrock** is a separate site shown inside the station. What you make there is kept by your browser, not by this program.

The program listens on 127.0.0.1 only, so nothing else on your network can reach it.

## What costs credits

Looking never costs anything. A tool that spends credits shows its price on its button, and pressing that button is the yes. Where no price is known yet, it asks you first. Anything public, such as publishing a game, asks you to type the tool's name before it runs.

## The AI chat

The **ai chat** screen talks to AI programs already installed on your computer (Claude Code, Codex). It uses your own sign-in and plan for those programs. If neither is installed, the screen says so and the rest of the studio works the same.

## The command line

Everything the screen does can be done from a terminal:

```
playmcp tools              the whole map of tools
playmcp describe paint     what a tool does and every option it takes
playmcp cost paint ...     what a call would cost; nothing runs
playmcp call paint ...     run it
```

`playmcp --help` lists the rest.

## New versions

`CHANGELOG.md` lists what changed in each version, and the number at the top right opens the same list. Each time the screen opens, the program asks playmcpstation.pages.dev which version is the newest. It sends nothing about you or your computer with that question.

## Leaving yourself notes

The speech-bubble button at the top right saves a note about the screen you are on, in a file on your computer.
