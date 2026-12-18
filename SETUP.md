# Luna setup

## 1. Install and run

```
npm install
npm run dev
```

Or install the app: run `npm run build:win`, then `release\Luna Setup 0.1.0.exe`. The installer is unsigned, so Windows SmartScreen will warn: click **More info > Run anyway**.

On first launch the workspace opens with a setup card. You can rerun it from Settings > System > Show setup again.

## 2. Keys (entered by you, stored encrypted)

| Key | Where to get it | Used for |
| --- | --- | --- |
| Gemini API key | https://aistudio.google.com/apikey | Voice (Gemini Live), computer-use planning, recording analysis |
| FreeLLMAPI key | Your local FreeLLMAPI app (default base URL `http://127.0.0.1:31415/v1`) | Memory hygiene, long documents, interview scoring, text chat |
| Spotify token (optional) | Spotify Web API | Direct playback; without it Luna opens a Spotify search |

Keys are encrypted with Windows `safeStorage` into `%APPDATA%\luna\luna-secrets.json` and never written to the repo. Use Settings > Text brain > **Test connection** to check the router.

## 3. Check the model IDs

The defaults are `gemini-4-live` (voice) and `gemini-3.5-flash` (router, vision, agent). If voice fails to connect with a "model not found" error, change **Settings > Voice > Live model ID** to a Live model your key can use. Do the same for the router models and the agent model (Screen tab). Your FreeLLMAPI app lists its models.

## 4. Permissions

- **Microphone / camera**: approve them when Windows asks. The webcam stays off until you enable hand tracking.
- **Controlled Folder Access**: Defender's ransomware protection is on for this PC, and it blocks Luna from writing to `Documents`. Luna then uses `C:\Users\<you>\Luna` instead. To use `Documents\Luna`, open Windows Security > Virus & threat protection > Ransomware protection > **Allow an app through Controlled folder access** and add `Luna.exe`, or `node_modules\electron\dist\electron.exe` for dev mode.

## 5. Optional features

- **Wake word**: Settings > Voice > "Hey Luna". The first time, it downloads a ~40 MB offline speech model. The mic stays open while this is enabled; muting closes it.
- **Hand tracking / 3D Studio**: Settings > Hands & Studio, or say "open the studio" / "let me pet you with my hands".
- **Screen tab**:
  - Watch my screen, Record, and recordings with Summarize / Debug / Make macro.
  - The computer agent and the privacy shield keyword list.
- **Live Drive**: the agent starts in Dry-Run (reticle only). Switch to Live Drive in the Screen tab when you trust it. To stop it, move the mouse (pauses) or press Esc Esc (stops).
- **Launch at startup**: Settings > System (installed app only).

## 6. What still needs your keys to verify

These paths are implemented but could not be exercised without your keys:
- The Gemini Live voice session
- Router calls (FreeLLMAPI)
- Memory hygiene
- Real model planning for the computer agent
- Recording analysis

Everything else was run on this machine:
- Pet and drawer UI
- Tools, weather, files and docs
- SQLite memory
- The 3D Studio and its exports
- Screen read, recording and playback
- Dry-run reticle accuracy
- Live typing into Notepad
- The installer build
