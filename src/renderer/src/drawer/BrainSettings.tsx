import { useEffect, useState } from 'react'
import type { LunaSettings, SecretName, VoiceState } from '@shared/types'
import { LIVE_MODELS, PROVIDER_IDS, PROVIDERS, type ProviderId } from '@shared/providers'
import { GROQ_VOICES, NEURAL_VOICES, VOICE_PRESETS, type NamedVoice } from '@shared/voices'
import { Card, Section, Slider, Toggle, btn } from './ui'
import { PcmPlayer, playTts } from '../voice/audio'
import { toneParams } from '@shared/voiceTone'


const input =
  'w-full min-w-0 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-sm outline-none focus:border-luna/50 disabled:opacity-50'

type Msg = { ok: boolean; text: string } | null

const SAMPLE = "Hey! This is how I sound when I read things out to you."

// Test read-aloud plays through the same player Luna uses: same EQ chain, fades and crossfades
const testPlayer = new PcmPlayer()

/** Installed Windows voices, cleaned up for the picker ("Microsoft Zira - English (United States)" -> "Zira"). */
function useSystemVoices(): { name: string; label: string }[] {
  const [list, setList] = useState<{ name: string; label: string }[]>([])
  useEffect(() => {
    const synth = window.speechSynthesis
    if (!synth) return
    const load = (): void =>
      setList(
        synth.getVoices().map((v) => ({
          name: v.name,
          label: `${v.name.replace(/^Microsoft\s+/, '').replace(/\s+-\s+.*$/, '').replace(/\s+Online \(Natural\)/, ' (natural)')} - ${v.lang}${v.localService ? '' : ' (online)'}`
        }))
      )
    load()
    synth.addEventListener('voiceschanged', load)
    return () => synth.removeEventListener('voiceschanged', load)
  }, [])
  return list
}

function VoiceOptions({ voices }: { voices: NamedVoice[] }) {
  return (
    <>
      {(['female', 'male'] as const).map((g) => (
        <optgroup key={g} label={g === 'female' ? 'Female' : 'Male'}>
          {voices
            .filter((v) => v.gender === g)
            .map((v) => (
              <option key={v.name} value={v.name}>
                {v.label}
              </option>
            ))}
        </optgroup>
      ))}
    </>
  )
}

function Status({ msg }: { msg: Msg }) {
  if (!msg) return null
  return <div className={`mt-1.5 break-words text-[11px] ${msg.ok ? 'text-emerald-400' : 'text-red-300'}`}>{msg.text}</div>
}

export function SecretInput({ name, has, hint, onSaved }: { name: SecretName; has: boolean; hint?: string; onSaved?: () => void }) {
  const [v, setV] = useState('')
  const [msg, setMsg] = useState('')
  useEffect(() => setMsg(''), [name])
  const save = async (value: string): Promise<void> => {
    const ok = await window.luna.setSecret(name, value)
    setV('')
    setMsg(ok ? (value ? 'Saved (encrypted)' : 'Removed') : 'Windows encryption unavailable')
    if (ok) onSaved?.()
  }
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs text-zinc-400">
        <span>API key</span>
        <span className={has ? 'text-emerald-400' : 'text-zinc-600'}>{msg || (has ? 'stored, encrypted' : 'not set')}</span>
      </div>
      <div className="flex gap-1.5">
        <input
          type="password"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && v.trim() && void save(v.trim())}
          onBlur={() => v.trim() && void save(v.trim())}
          placeholder={has ? '******** (paste to replace)' : 'paste key'}
          className={input}
        />
        <button className={btn} disabled={!v.trim()} onClick={() => void save(v.trim())}>
          Save
        </button>
        {has && (
          <button className={btn} onClick={() => void save('')}>
            Clear
          </button>
        )}
      </div>
      {hint && <div className="mt-0.5 text-[11px] text-zinc-500">{hint}</div>}
    </div>
  )
}

/** Commits on blur or Enter so typing does not spam settings writes. */
function Committed(props: { value: string; commit: (v: string) => void; list?: string; placeholder?: string; disabled?: boolean }) {
  const [v, setV] = useState(props.value)
  useEffect(() => setV(props.value), [props.value])
  const done = (): void => {
    if (v.trim() !== props.value) props.commit(v.trim())
  }
  return (
    <input
      value={v}
      list={props.list}
      disabled={props.disabled}
      placeholder={props.placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => e.key === 'Enter' && done()}
      className={input}
    />
  )
}

function wakeLabel(v: VoiceState): string {
  switch (v.wake) {
    case 'listening':
      return 'Local listener: listening for "Hey Luna"'
    case 'downloading':
      return `Downloading offline speech model... ${v.wakeDetail ?? ''}`
    case 'loading':
      return 'Local listener: loading model...'
    case 'error':
      return `Local listener error: ${v.wakeDetail || 'unknown'}`
    default:
      return 'Local listener: paused (resumes when voice is idle and Luna is not muted)'
  }
}

export function BrainSettings({ settings: s, patch, voice }: { settings: LunaSettings; patch: (p: Partial<LunaSettings>) => void; voice: VoiceState }) {
  const [advanced, setAdvanced] = useState(!!s.visionModel || s.textProvider === 'custom')
  const [textMsg, setTextMsg] = useState<Msg>(null)
  const [voiceMsg, setVoiceMsg] = useState<Msg>(null)
  const [testing, setTesting] = useState<'' | 'text' | 'voice' | 'say'>('')
  const [extraVoices, setExtraVoices] = useState<string[]>([])
  const [sayMsg, setSayMsg] = useState<Msg>(null)
  const [models, setModels] = useState<string[]>([])
  const sysVoices = useSystemVoices()
  const [customModel, setCustomModel] = useState(false)
  const preset = PROVIDERS[s.textProvider]
  const has = (n: SecretName): boolean => s.secretsSet.includes(n)
  const groqOk = s.textProvider === 'groq' || has('groq')
  const modelList = [...new Set([...preset.models, ...models, s.routerModel].filter(Boolean))]

  // cascade: a provider (or its key) change refreshes the model list right away
  const keyed = has(preset.secret)
  useEffect(() => {
    let live = true
    setModels([])
    setCustomModel(s.textProvider === 'custom')
    void window.luna.listModels().then((m) => live && setModels(m))
    return () => {
      live = false
    }
  }, [s.textProvider, keyed, s.routerBaseUrl])

  useEffect(() => setTextMsg(null), [s.textProvider, s.routerModel, s.routerBaseUrl])
  useEffect(() => setVoiceMsg(null), [s.liveModel, s.hasGeminiKey])
  // optional: voices Google lists for this key beyond the presets
  useEffect(() => {
    if (!s.hasGeminiKey) return
    void window.luna.listVoices().then((v) => setExtraVoices(v.filter((n) => !VOICE_PRESETS.some((p) => p.name === n))))
  }, [s.hasGeminiKey])

  const pickProvider = (id: ProviderId): void => {
    const p = PROVIDERS[id]
    patch({ textProvider: id, routerBaseUrl: p.baseUrl, routerModel: p.model, visionModel: '' })
    if (id === 'custom') setAdvanced(true)
  }

  const testText = async (): Promise<void> => {
    setTesting('text')
    setTextMsg({ ok: true, text: 'Sending a tiny test request (10s limit)...' })
    const r = await window.luna.testRouter()
    setTextMsg(r.ok ? { ok: true, text: `Connected (${String(r.ms)}ms, ${String(r.model)})` } : { ok: false, text: String(r.error) })
    setTesting('')
  }

  const testVoice = async (): Promise<void> => {
    setTesting('voice')
    setVoiceMsg({ ok: true, text: 'Opening a Live session...' })
    const r = await window.luna.testVoice()
    if (r.ok) {
      const switched = r.model !== s.liveModel
      setVoiceMsg({ ok: true, text: `Voice Ready (${String(r.model)}, ${String(r.ms)}ms)${switched ? ` - ${s.liveModel} unavailable, Luna falls back to ${String(r.model)} automatically` : ''}` })
    } else setVoiceMsg({ ok: false, text: `Voice failed: ${String(r.error)}${(r.tried as string[])?.length ? ` (tried ${(r.tried as string[]).join(', ')})` : ''}` })
    setTesting('')
  }

  const testSay = async (): Promise<void> => {
    setTesting('say')
    setSayMsg({ ok: true, text: 'Generating speech...' })
    if (s.ttsProvider === 'system') {
      window.luna.say(SAMPLE)
      setSayMsg({ ok: true, text: 'System voice' })
    } else {
      const t0 = Date.now()
      const r = await window.luna.tts(SAMPLE)
      testPlayer.setTone(toneParams(s.voiceSoftness, s.voiceTreble, s.voicePace))
      if (r.ok && playTts(testPlayer, r)) {
        setSayMsg({ ok: true, text: `Speaking (${Date.now() - t0}ms to generate)` })
        while (testPlayer.playing) await new Promise((res) => setTimeout(res, 150))
      } else {
        setSayMsg({ ok: false, text: `${r.error ?? 'failed'}; playing the system voice instead` })
        window.luna.say(SAMPLE)
      }
    }
    setTesting('')
  }

  const testGroqVoice = async (): Promise<void> => {
    setTesting('voice')
    setVoiceMsg({ ok: true, text: 'Checking Whisper and the text brain...' })
    const silence = btoa(String.fromCharCode(...new Uint8Array(8000)))
    const [stt, llm] = await Promise.all([window.luna.transcribe(silence), window.luna.testRouter()])
    const hear = stt.ok ? 'Groq Whisper ok' : has('groq') ? `Groq Whisper failed: ${String(stt.error)}` : 'no Groq key: offline English listener'
    setVoiceMsg(
      llm.ok
        ? { ok: stt.ok || !has('groq'), text: `${hear}; brain ok (${String(llm.model)}, ${String(llm.ms)}ms)` }
        : { ok: false, text: `${hear}; brain failed: ${String(llm.error)}` }
    )
    setTesting('')
  }

  return (
    <Section title="AI Brain & Voice" save validate>
      <Card>
        <div className="mb-2 flex items-center justify-between">
          <div className="text-sm font-medium">Text & Vision Brain</div>
          <div className="text-[10px] text-zinc-500">Chat, Docs, Memory, Screen</div>
        </div>
        <div className="space-y-2.5">
          <div>
            <div className="mb-1 text-xs text-zinc-400">1. Provider</div>
            <select value={s.textProvider} onChange={(e) => pickProvider(e.target.value as ProviderId)} className={input}>
              {PROVIDER_IDS.map((id) => (
                <option key={id} value={id}>
                  {PROVIDERS[id].label}
                </option>
              ))}
            </select>
          </div>
          <SecretInput name={preset.secret} has={has(preset.secret)} hint={preset.keyHint} />
          <div>
            <div className="mb-1 text-xs text-zinc-400">3. Model</div>
            {customModel || !modelList.length ? (
              <div className="flex gap-1.5">
                <Committed value={s.routerModel} commit={(v) => patch({ routerModel: v || preset.model })} placeholder={preset.model || 'model id'} />
                {modelList.length > 0 && (
                  <button className={btn} onClick={() => setCustomModel(false)}>
                    List
                  </button>
                )}
              </div>
            ) : (
              <select
                value={s.routerModel}
                onChange={(e) => (e.target.value === '__custom' ? setCustomModel(true) : patch({ routerModel: e.target.value }))}
                className={input}
              >
                {modelList.map((m) => (
                  <option key={m} value={m}>
                    {m}
                    {m === preset.model ? ' (default)' : ''}
                  </option>
                ))}
                <option value="__custom">Other model id...</option>
              </select>
            )}
            <div className="mt-0.5 text-[11px] text-zinc-500">{models.length > preset.models.length ? `${modelList.length} models available from ${preset.label.split(' (')[0]}` : 'Suggested models (add a key to load the live list)'}</div>
          </div>
          <button className="text-[11px] text-zinc-500 hover:text-zinc-300" onClick={() => setAdvanced(!advanced)}>
            {advanced ? '- Hide advanced' : '+ Advanced'}
          </button>
          {advanced && (
            <div className="space-y-2 rounded-lg border border-white/5 bg-black/20 p-2">
              {s.textProvider !== 'google' && (
                <div>
                  <div className="mb-1 text-xs text-zinc-400">Base URL{s.textProvider !== 'custom' && ' (preset)'}</div>
                  <Committed value={s.routerBaseUrl} commit={(v) => patch({ routerBaseUrl: v || preset.baseUrl })} disabled={s.textProvider !== 'custom'} />
                </div>
              )}
              <div>
                <div className="mb-1 text-xs text-zinc-400">Vision model override</div>
                <Committed value={s.visionModel} commit={(v) => patch({ visionModel: v })} placeholder="empty = same as Model" />
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button className={btn} disabled={!!testing} onClick={() => void testText()}>
              {testing === 'text' ? 'Testing...' : 'Test connection'}
            </button>
            <span className="text-[11px] text-zinc-500">
              {s.textProvider !== 'google' && (s.hasGeminiKey ? 'Falls back to Gemini automatically if this provider fails' : 'Add a Gemini key below for automatic fallback')}
            </span>
          </div>
          <Status msg={textMsg} />
        </div>
      </Card>

      <Card>
        <div className="mb-2 flex items-center justify-between">
          <div className="text-sm font-medium">Voice</div>
          <div className="text-[10px] text-zinc-500">Talk, Alt+Space, "Hey Luna"</div>
        </div>
        <div className="space-y-2.5">
          <div>
            <div className="mb-1 text-xs text-zinc-400">Voice engine</div>
            <select value={s.voiceEngine} onChange={(e) => patch({ voiceEngine: e.target.value as LunaSettings['voiceEngine'] })} className={input}>
              <option value="live">Gemini Live (native audio)</option>
              <option value="groq">Groq Whisper (whisper-large-v3-turbo) + active LLM + read-aloud voice</option>
            </select>
          </div>
          {s.voiceEngine === 'groq' && (
            <>
              {!has('groq') && <SecretInput name="groq" has={false} hint="gsk_... from console.groq.com/keys. Without it Luna hears you with the offline English model." />}
              <div className="text-[11px] text-zinc-500">
                Hears you with Groq Whisper, answers with {preset.label.split(' (')[0]} ({s.routerModel || preset.model}) and speaks with the read-aloud voice below. No Gemini quota used.
              </div>
              <div className="flex items-center gap-2">
                <button className={btn} disabled={!!testing} onClick={() => void testGroqVoice()}>
                  {testing === 'voice' ? 'Testing...' : 'Test voice engine'}
                </button>
              </div>
              <Status msg={voiceMsg} />
            </>
          )}
          {s.voiceEngine === 'live' && (
          <>
          <SecretInput name="gemini" has={s.hasGeminiKey} hint="aistudio.google.com/apikey. Also the automatic fallback brain." />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="mb-1 text-xs text-zinc-400">Live model</div>
              <Committed value={s.liveModel} commit={(v) => patch({ liveModel: v || LIVE_MODELS[0] })} list="live-models" />
              <datalist id="live-models">
                {LIVE_MODELS.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
            <div>
              <div className="mb-1 text-xs text-zinc-400">Voice</div>
              <select value={s.voice} onChange={(e) => patch({ voice: e.target.value })} className={input}>
                {(['female', 'male'] as const).map((g) => (
                  <optgroup key={g} label={g === 'female' ? 'Female (Sweet / Warm 25-30yo)' : 'Male (Warm 25-30yo)'}>
                    {VOICE_PRESETS.filter((v) => v.gender === g).map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name} - {v.feel}
                      </option>
                    ))}
                  </optgroup>
                ))}
                {[...new Set([...extraVoices, s.voice])].filter((n) => !VOICE_PRESETS.some((p) => p.name === n)).length > 0 && (
                  <optgroup label="More voices">
                    {[...new Set([...extraVoices, s.voice])]
                      .filter((n) => !VOICE_PRESETS.some((p) => p.name === n))
                      .map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>
          <div className="text-[11px] text-zinc-500">If a model is out of quota or unavailable Luna tries {LIVE_MODELS.join(' > ')} automatically.</div>
          <div className="flex items-center gap-2">
            <button className={btn} disabled={!!testing || !s.hasGeminiKey} onClick={() => void testVoice()}>
              {testing === 'voice' ? 'Testing...' : 'Test Voice Connection'}
            </button>
            {voice.model && voice.status !== 'off' && <span className="text-[11px] text-zinc-500">session: {voice.model}</span>}
          </div>
          <Status msg={voiceMsg} />
          </>
          )}
        </div>
      </Card>

      <Card>
        <div className="mb-2 flex items-center justify-between">
          <div className="text-sm font-medium">Read-aloud voice</div>
          <div className="text-[10px] text-zinc-500">Chat replies when Live is not running</div>
        </div>
        <div className="space-y-2.5">
          <select value={s.ttsProvider} onChange={(e) => patch({ ttsProvider: e.target.value as LunaSettings['ttsProvider'] })} className={input}>
            <option value="neural">Edge Neural Voices (Microsoft Ava, Emma, Neerja, Andrew, Prabhat)</option>
            {(groqOk || s.ttsProvider === 'groq') && <option value="groq">Groq Orpheus TTS (canopylabs/orpheus-v1-english)</option>}
            {(s.hasGeminiKey || s.ttsProvider === 'gemini') && <option value="gemini">Gemini TTS - same voice as Live ({s.voice}), uses Gemini quota</option>}
            {(has('elevenlabs') || s.ttsProvider === 'elevenlabs') && <option value="elevenlabs">ElevenLabs (paid, your own voice ID)</option>}
            <option value="system">System voice (offline fallback)</option>
          </select>
          {s.ttsProvider === 'gemini' && (
            <div>
              <div className="mb-1 text-xs text-zinc-400">Gemini voice (also Luna's Live voice)</div>
              <select value={s.voice} onChange={(e) => patch({ voice: e.target.value })} className={input}>
                {(['female', 'male'] as const).map((g) => (
                  <optgroup key={g} label={g === 'female' ? 'Female' : 'Male'}>
                    {VOICE_PRESETS.filter((v) => v.gender === g).map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name} - {v.feel}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          )}
          {s.ttsProvider === 'system' && (
            <div>
              <div className="mb-1 text-xs text-zinc-400">Windows voice</div>
              <select value={s.systemVoice} onChange={(e) => patch({ systemVoice: e.target.value })} className={input}>
                <option value="">Auto - best voice for your language</option>
                {sysVoices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.label}
                  </option>
                ))}
              </select>
              <div className="mt-0.5 text-[11px] text-zinc-500">Offline. Speaking pace and Expressiveness set its rate and pitch.</div>
            </div>
          )}
          {s.ttsProvider === 'groq' && (
            <>
              <div>
                <div className="mb-1 text-xs text-zinc-400">Orpheus voice</div>
                <select value={s.groqVoice} onChange={(e) => patch({ groqVoice: e.target.value })} className={input}>
                  <VoiceOptions voices={GROQ_VOICES} />
                </select>
              </div>
              {!has('groq') && <SecretInput name="groq" has={false} hint="gsk_... from console.groq.com/keys" />}
              <div className="text-[11px] text-zinc-500">English voice. Long replies are sent in short sentence chunks (under 200 characters each) and played back as one.</div>
            </>
          )}
          {s.ttsProvider === 'neural' && (
            <>
              <div>
                <div className="mb-1 text-xs text-zinc-400">Neural voice</div>
                <select value={s.neuralVoice} onChange={(e) => patch({ neuralVoice: e.target.value })} className={input}>
                  <option value="">Auto - follows your language (English / Hindi / Odia) and Luna's gender</option>
                  <VoiceOptions voices={NEURAL_VOICES} />
                </select>
              </div>
              <SecretInput name="azure" has={has('azure')} hint="Azure portal > Speech service (Free F0: 500k characters a month) > Keys and Endpoint > Key 1" />
              <div>
                <div className="mb-1 text-xs text-zinc-400">Region</div>
                <Committed value={s.azureRegion} commit={(v) => patch({ azureRegion: v.trim().toLowerCase() })} placeholder="e.g. centralindia, eastus" />
              </div>
              <div className="text-[11px] text-zinc-500">The same Microsoft neural voices Edge reads aloud with, through Azure Speech's free tier (500k characters a month). Until a key and region are saved Luna uses the Windows voice. Odia and Hindi replies switch to a voice of that language.</div>
            </>
          )}
          {s.ttsProvider === 'elevenlabs' && (
            <>
              <SecretInput name="elevenlabs" has={has('elevenlabs')} hint="elevenlabs.io > Profile > API key" />
              <div>
                <div className="mb-1 text-xs text-zinc-400">Voice ID</div>
                <Committed value={s.elevenVoiceId} commit={(v) => patch({ elevenVoiceId: v })} placeholder="e.g. from elevenlabs.io > Voices > ID" />
              </div>
            </>
          )}
          <div className="flex items-center gap-2">
            <button className={btn} disabled={testing === 'say'} onClick={() => void testSay()}>
              {testing === 'say' ? 'Speaking...' : 'Test read-aloud'}
            </button>
            {!sayMsg && <span className="text-[11px] text-zinc-500">Falls back to the system voice if the provider fails</span>}
          </div>
          <Status msg={sayMsg} />
        </div>
      </Card>

      <Card>
        <div className="mb-1 flex items-center justify-between">
          <div className="text-sm font-medium">Live web search</div>
          <div className="text-[10px] text-zinc-500">{s.textProvider === 'google' ? 'Google Search built in' : 'Used by other providers'}</div>
        </div>
        <div className="mb-2 text-[11px] leading-snug text-zinc-500">
          Voice and Gemini chat search Google by themselves. Other providers search through Gemini when a Gemini key is set, then Tavily (optional free key), then Wikipedia.
        </div>
        <SecretInput name="tavily" has={has('tavily')} hint="Optional: tavily.com > API keys (free tier)" />
      </Card>

      <Card>
        <div className="mb-1 text-sm font-medium">Voice tone</div>
        <div className="text-[11px] text-zinc-500">Live EQ on Luna's voice (Live and read-aloud). Changes apply instantly and save on their own; 50 is neutral.</div>
      </Card>
      <Slider label="Softness / warmth" hint="More low-mid warmth and a gentler top end" value={s.voiceSoftness} set={(v) => patch({ voiceSoftness: v })} />
      <Slider label="Treble / clarity" hint="Brighter and crisper above 50, darker below" value={s.voiceTreble} set={(v) => patch({ voiceTreble: v })} />
      <Slider label="Speaking pace" hint="Slower or faster speech (instruction + a slight playback nudge)" value={s.voicePace} set={(v) => patch({ voicePace: v })} />
      <Slider label="Expressiveness" hint="Calm and even, or lively with laughs and feeling" value={s.voiceExpressiveness} set={(v) => patch({ voiceExpressiveness: v })} />

      <Toggle
        label="Thinking hum"
        hint="A soft, warm hum while Luna waits on a tool or a slow answer (fades out the moment she speaks)"
        on={s.thinkingHum}
        set={(v) => patch({ thinkingHum: v })}
      />
      <Toggle label='Wake word "Hey Luna"' hint={s.wakeWord ? wakeLabel(voice) : 'Runs 100% offline (Vosk). Mic stays on while enabled; muting turns it off.'} on={s.wakeWord} set={(v) => patch({ wakeWord: v })} />
    </Section>
  )
}
