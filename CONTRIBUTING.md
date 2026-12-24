# Changing the station

This is the open version of playmcp station. It is MIT licensed: use it, change it, build your own on top of it. It comes as it is, without support. The supported version is the one at https://playmcpstation.pages.dev.

It is made from the same code as the supported version and is updated when a new version goes out, so a pull request that is taken shows up here with the next version.

## Working on it

```
npm install
npm start
npm test
```

`npm test` uses a stand-in for PlayMCP, so it needs no account and spends nothing. `npm run test:browser` also tests the screens with a real mouse and keyboard, and needs Google Chrome.

- `src` is the local program: sign-in, calls to PlayMCP, the canvas's reading and writing of games.
- `web` is the screens, plain JavaScript without a build step.
- `hosted` is the small bridge the website uses to reach the program on your computer.
- `catalog` holds each tool's plain description and whether it spends credits or posts in public. A tool PlayMCP adds later still shows up, marked as new.

A few things hold everywhere: anything that spends credits says its price or asks first, the sign-in never leaves the computer, and a game's files are backed up before they are changed.

This project is not made by PlayMCP. PlayMCP's own guide pages are not included; the station reads them from your account when you open one.
