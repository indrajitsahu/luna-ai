// Short spoken commands that control webcam hand tracking. Matched locally on the live transcript
// so "wait" / "stop" act instantly instead of waiting for the model to call a tool.
export type HandCommand = 'start' | 'pause' | 'resume' | 'stop'

export function handCommand(text: string): HandCommand | null {
  const t = text
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(ok|okay|hey|luna|please)\s+/, '')
    .replace(/^(luna)\s+/, '')
  if (!t || t.split(' ').length > 7) return null
  if (/^(stop|close|turn off|switch off|disable|end)\b.*\b(camera|tracking|hands?|webcam)\b/.test(t) || /^(stop|stop it|stop now|close camera)$/.test(t)) return 'stop'
  if (/^(wait|hold on|hold it|hang on|pause|freeze|one sec|one second|just a sec)\b/.test(t)) return 'pause'
  if (/^(resume|continue|carry on|go on|go ahead|unpause|unfreeze|okay continue)\b/.test(t)) return 'resume'
  if (/\b(track|start tracking|turn on|enable|use)\b.*\bhands?\b|^(start|turn on) hand tracking|^(let s )?build (a|the) diagram/.test(t)) return 'start'
  return null
}
