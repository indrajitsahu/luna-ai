# Luna

Expressive Windows desktop pet and companion. Electron + React + TypeScript + Vite + Tailwind.

## Run

```
npm install
npm run dev
```

`npm run build` bundles to `out/`, `npm run typecheck` checks types.

## Controls

| Input | Effect |
| --- | --- |
| Alt + Space (fallback Alt + Shift + Space) | Toggle workspace drawer + focus mode |
| Esc Esc | Kill switch: stop speech, gestures, anger, particles |
| Click | Poke. 4+ pokes in 3s escalates annoyed -> angry -> fuming |
| Hover / rub top of head | Petting, cools anger |
| Fast back-and-forth drag | Dizzy spin |
| Ctrl + scroll | Resize |
| Tray icon | Wake, Mute/Sleep, Open Workspace, Desktop Roaming, Reset Position, Quit |

Workspace > Debug has the test dock plus every mood and gesture.

## Layout

- `src/main` - windows, tray, hotkeys, drag/hop, cursor + CPU/battery pulse
- `src/preload` - `window.luna` IPC bridge
- `src/pet/FaceEngine.ts` - 60fps canvas spring-physics face + particles
- `src/pet/BehaviorEngine.ts` - state machine, autonomous play, reactions
- `src/pet/expressions.ts` - mood presets
- `src/renderer` - pet view and workspace drawer
