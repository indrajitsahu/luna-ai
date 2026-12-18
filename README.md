# Luna

Expressive Windows desktop AI companion. Electron + React + TypeScript + Vite + Tailwind.

- Procedural spring-physics face, behaviors, roaming, petting, poke-to-anger, dizzy
- Real-time voice brain (Gemini Live): barge-in, lip-sync, English / Hindi / Hinglish
- Text brain (FreeLLMAPI, OpenAI-compatible) for memory, documents, interview scoring, text chat
- Local "Hey Luna" wake word, SQLite long-term memory with a Memory Inspector
- Safe tools behind a hardcoded safety gate (weather, apps, Spotify, files, docs, Alexa bridge...)
- Webcam hand tracking (MediaPipe, local) and a 3D architecture Studio
- Screen reading / watching with a privacy shield, screen recording + AI analysis
- Computer-use agent (Dry-Run by default) driving mouse and keyboard via a PowerShell SendInput helper

See [SETUP.md](SETUP.md) for first-time setup.

## Run

```
npm install
npm run dev
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Run with hot reload |
| `npm run build` | Bundle to `out/` |
| `npm run build:win` | Build the Windows installer to `release/` |
| `npm run typecheck` | Type-check main and renderer |
| `npm test` | Unit tests (safety gate, router, memory, gestures, studio, agent) |
| `npm run setup:assets` | Re-fetch the offline hand-tracking model |

## Controls

| Input | Effect |
| --- | --- |
| Alt + Space (fallback Alt + Shift + Space) | Talk: open workspace and start listening; again to stop |
| "Hey Luna" | Wake word (enable in Settings) |
| Alt + Shift + M | Mute / sleep (mic off) |
| Esc Esc | Kill switch: stops voice, agent, recording, screen watching, webcam |
| Click / hover mic button | Poke / click to talk |
| Rub top of head, fast shake drag, Ctrl + scroll | Pet, dizzy, resize |

## Layout

- `src/main` - windows, tray, hotkeys, settings + encrypted keys, tools, Studio, screen/agent glue
- `src/preload` - `window.luna` IPC bridge
- `src/pet` - face engine, behavior engine, expressions
- `src/renderer` - pet view, workspace drawer, voice (Live, audio, wake word), Studio, recorder
- `src/ai` - router client, Gemini REST, prompts
- `src/memory` - SQLite store (node:sqlite) and hygiene
- `src/tools` - safety gate, tool declarations, weather
- `src/vision` - gesture classification
- `src/screen` - capture service + privacy shield
- `src/agent` - computer-use loop, Windows input helper, overlay HUD
- `tests` - vitest suites
