# Luna setup

## 1. Install and run

```
npm install
npm run dev
```

Or install the app: run `npm run build:win`, then `release\Luna Setup 0.1.0.exe`. The installer is unsigned, so Windows SmartScreen will warn: click **More info > Run anyway**.

On first launch the workspace opens with a setup card. You can rerun it from Settings > System > Show setup again.

## 2. AI Brain & Voice (Settings, top section)

**Text & Vision Brain** (Chat, Docs, Memory, Screen): pick a **Provider**, paste its **API key**, set the **Model**. Presets:

| Provider | Base URL (auto) | Default model |
| --- | --- | --- |
| Google AI Studio | direct Gemini API | `gemini-3.5-flash-lite` (also `gemini-3.8-flash`, `gemini-4-hydrogen`) |
| FreeLLMAPI (local) | `http://127.0.0.1:31415/v1` | `auto` |
| Groq | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b` |
| OpenRouter | `https://openrouter.ai/api/v1` | `google/gemma-4-31b-it:free` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| Custom | your URL (Advanced) | your model |

If the provider errors (429/5xx), times out (15s) or is offline, Luna silently falls back to your Gemini key (`gemini-3.5-flash-lite`, then `gemini-3.8-flash`). **Test connection** sends one tiny request (10s limit) and shows latency + model or the exact error.

**Gemini Live Voice**: Gemini key from https://aistudio.google.com/apikey, Live model (default `gemini-live-1`; if it is out of quota or unavailable Luna tries `gemini-4-live`, then `gemini-3.8-live`). **Test Voice Connection** opens a real Live session and reports `Voice Ready` or the exact close reason.

Keys are encrypted with Windows `safeStorage` into `%APPDATA%\Luna\luna-secrets.json`. Every change saves instantly and applies to all windows without a restart.

## 4. Permissions

- **Microphone / camera**: approve them when Windows asks. The webcam stays off until you enable hand tracking.
- **Controlled Folder Access**: Defender's ransomware protection is on for this PC, and it blocks Luna from writing to `Documents`. Luna then uses `C:\Users\<you>\Luna` instead. To use `Documents\Luna`, open Windows Security > Virus & threat protection > Ransomware protection > **Allow an app through Controlled folder access** and add `Luna.exe`, or `node_modules\electron\dist\electron.exe` for dev mode.

## 5. Optional features

- **Wake word**: toggle "Hey Luna" in Settings. The first time it downloads a ~40 MB offline speech model with progress, then shows `Local listener: listening`. On detection Luna chimes, looks curious and starts a voice turn.
- **Hand tracking / 3D Studio**: Settings > Hands & Studio, or say "open the studio" / "let me pet you with my hands".
- **Screen tab**:
  - Watch my screen, Record, and recordings with Summarize / Debug / Make macro.
  - The computer agent and the privacy shield keyword list.
- **Live Drive**: the agent starts in Dry-Run (reticle only). Switch to Live Drive in the Screen tab when you trust it. To stop it, move the mouse (pauses) or press Esc Esc (stops).
- **Launch at startup**: Settings > System (installed app only).

## 6. Docs and Memory

- **Docs** tab lists the .md/.txt files in your workspace folder (shown at the top), with **+ New Doc**, **Open Folder**, a Markdown viewer and an editor (Ctrl+S saves). Asking Luna in chat "write a doc about..." creates the file and it appears immediately.
- **Memory** tab: type a fact and press Enter to teach Luna. Luna also distills memories from conversations after 90s of quiet (via the text brain with Gemini fallback), or press **Learn from recent chats**.
