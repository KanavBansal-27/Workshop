# Workshop

**Type a few words and see how anything works.**

Workshop is a Windows desktop app. Name a thing ("v8", "turbo", "quicksort", "555 blinker", "habit tracker") and it builds one of these for you:

| You ask for | You get |
| --- | --- |
| A machine | An interactive 3D model you can play, slow down, take apart, cut open and listen to |
| An idea | An animated diagram that simulates the idea step by step, with settings to change and challenges to solve |
| A circuit | A live electronic circuit with moving current, a scope and a breadboard plan |
| An app | A working web app that runs inside Workshop |

You can then ask questions about it, change it in plain words, hear it explained aloud, or look at real photos of the machine with its parts labelled.

## What you need

- Windows 10 or 11
- A free Google Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey)
- [Node.js](https://nodejs.org) 20 or newer. The app also uses it to check what Gemini wrote; without it, builds are not checked.
- [Rust](https://rustup.rs) with the [Tauri prerequisites](https://tauri.app/start/prerequisites/)

## Run it

```powershell
npm install
npm run app:dev
```

## Build the installer

```powershell
npx tauri build
```

The app is written to `src-tauri/target/release/workshop.exe` and the installer to `src-tauri/target/release/bundle/nsis`.

## Your API key

Open **Settings** in the app and paste your key. It is saved in `data/settings.json` on your computer (`Documents\Workshop\settings.json` for the installed app) and is sent only to Google's Gemini API. You can use the `GEMINI_API_KEY` environment variable instead. The `data` folder is ignored by git, so the key and everything you build stay out of the repository.

## Tests

```powershell
npm run build
cd src-tauri
cargo test
```

`npm run build` comes first because the Rust side needs the built interface. The tests marked `ignored` talk to Gemini and need a key.

The checkers that test everything Gemini writes can also be run by hand, from the project folder:

```powershell
node runtime/check.mjs runtime/examples/engine.js
node runtime/diagram/check.mjs runtime/diagram/examples/cache.js
node runtime/circuit/check.mjs runtime/circuit/examples/blinker.json
```

## Project structure

| Folder | What is in it |
| --- | --- |
| `src/` | The interface (React, TypeScript, Vite) |
| `src-tauri/src/` | The backend (Rust, Tauri 2): planning, building, checking, the local server |
| `runtime/` | The 3D, diagram and circuit pages, their checkers and the sounds |
| `scripts/` | Small development helpers |

## Credits

- 3D pages use [three.js](https://threejs.org) (MIT, [licence](runtime/vendor/three/LICENSE)).
- The sounds are real recordings from Wikimedia Commons. Authors and licences are in [runtime/sounds/CREDITS.md](runtime/sounds/CREDITS.md).
- Real photos are found on Wikimedia Commons, and the app shows the author and licence of each one.
