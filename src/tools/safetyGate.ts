// Hardcoded safety gate. Every tool call and every computer-use action passes through here.
// Decisions are made in code, never delegated to a model.
import path from 'node:path'

export type GateDecision =
  | { action: 'allow' }
  | { action: 'confirm'; reason: string }
  | { action: 'block'; reason: string }

const allow: GateDecision = { action: 'allow' }
const confirm = (reason: string): GateDecision => ({ action: 'confirm', reason })
const block = (reason: string): GateDecision => ({ action: 'block', reason })

// ---------- shell commands ----------

const DESTRUCTIVE_COMMANDS: [RegExp, string][] = [
  [/\brm\s+(-[a-z]*[rf][a-z]*\s+)+/i, 'rm -r / -f'],
  [/\brm\s+-[a-z]*\s*--no-preserve-root/i, 'rm --no-preserve-root'],
  [/\b(rmdir|rd)\s+.*\/s\b/i, 'rmdir /s'],
  [/\bdel\s+.*\/[fsq]\b/i, 'del /f /s /q'],
  [/\berase\s+.*\/[fsq]\b/i, 'erase /f /s /q'],
  [/\bremove-item\b.*-recurse/i, 'Remove-Item -Recurse'],
  [/\b(ri|rm|del|rmdir)\b.*-recurse/i, 'recursive delete alias'],
  [/\bformat(\.com)?\s+[a-z]:/i, 'format drive'],
  [/\bformat-volume\b/i, 'Format-Volume'],
  [/\b(clear-disk|initialize-disk|remove-partition|set-partition)\b/i, 'disk management'],
  [/\bdiskpart\b/i, 'diskpart'],
  [/\bmkfs(\.\w+)?\b/i, 'mkfs'],
  [/\bdd\s+if=/i, 'dd'],
  [/\breg(\.exe)?\s+(add|delete|import|load|unload|restore|copy)\b/i, 'registry edit'],
  [/\bregedit\b/i, 'regedit'],
  [/\b(set|new|remove|rename)-itemproperty\b/i, 'registry property edit'],
  [/\b(hklm|hkcu|hkey_local_machine|hkey_current_user|hkcr|hku)[:\\]/i, 'registry path'],
  [/\bbcdedit\b/i, 'bcdedit'],
  [/\bcipher\s+\/w/i, 'cipher /w'],
  [/\bvssadmin\s+delete\b/i, 'shadow copy delete'],
  [/\bwmic\s+shadowcopy\b/i, 'shadow copy'],
  [/\bsdelete\b/i, 'sdelete'],
  [/\b(shutdown|stop-computer|restart-computer)\b/i, 'shutdown'],
  [/\btakeown\b/i, 'takeown'],
  [/\bicacls\b.*\/(grant|reset|remove)/i, 'icacls'],
  [/\bnet\s+(user|localgroup)\b/i, 'account changes'],
  [/\bset-executionpolicy\b/i, 'execution policy'],
  [/-(enc|encodedcommand|e)\s+[a-z0-9+/=]{16,}/i, 'encoded command'],
  [/\b(powershell|pwsh)(\.exe)?\b.*\s-(enc|encodedcommand|ec|e)\b/i, 'encoded powershell command'],
  [/\b(iex|invoke-expression)\b/i, 'Invoke-Expression'],
  [/\b(iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget)\b.*\|\s*(iex|sh|bash|powershell|pwsh|cmd)/i, 'download and execute'],
  [/:\(\)\s*\{\s*:\|:&\s*\};:/, 'fork bomb'],
  [/\bgit\s+clean\s+-[a-z]*f[a-z]*d/i, 'git clean -fd'],
  [/>\s*\/dev\/sd[a-z]/i, 'raw disk write'],
  [/\bschtasks\s+\/(create|delete|change)/i, 'scheduled task change'],
  [/\bsc(\.exe)?\s+(delete|config|create)\b/i, 'service change'],
  [/\b(disable|set)-(mppreference|netfirewallprofile)\b/i, 'security settings']
]

export function checkCommand(command: string): GateDecision {
  const cmd = command.trim()
  if (!cmd) return block('empty command')
  for (const [re, label] of DESTRUCTIVE_COMMANDS) if (re.test(cmd)) return block(`destructive command blocked: ${label}`)
  // every shell command needs explicit approval, even harmless-looking ones
  return confirm('runs a shell command')
}

// ---------- files ----------

const SENSITIVE_PATHS = [
  /[\\/]\.ssh([\\/]|$)/i,
  /[\\/]\.aws([\\/]|$)/i,
  /[\\/]\.gnupg([\\/]|$)/i,
  /[\\/]\.azure([\\/]|$)/i,
  /[\\/]\.kube([\\/]|$)/i,
  /[\\/]\.docker[\\/]config\.json$/i,
  /[\\/]\.git-credentials$/i,
  /[\\/]\.npmrc$/i,
  /[\\/]\.netrc$/i,
  /(^|[\\/])\.env(\.[\w-]+)?$/i,
  /\.(pem|key|pfx|p12|kdbx|ovpn)$/i,
  /id_(rsa|dsa|ecdsa|ed25519)/i,
  /[\\/](login data|cookies|web data|local state)$/i,
  /[\\/]microsoft[\\/](credentials|protect|crypto)([\\/]|$)/i,
  /luna-secrets\.json$/i,
  /[\\/]wallet/i
]

const SYSTEM_DIRS = [
  /^[a-z]:[\\/]windows([\\/]|$)/i,
  /^[a-z]:[\\/]program files( \(x86\))?([\\/]|$)/i,
  /^[a-z]:[\\/]programdata([\\/]|$)/i,
  /^[a-z]:[\\/]?$/i,
  /^[a-z]:[\\/](boot|recovery|system volume information|\$recycle\.bin)([\\/]|$)/i
]

export function normalize(p: string): string {
  return path.win32.resolve(p)
}

export function isInside(child: string, parent: string): boolean {
  const rel = path.win32.relative(normalize(parent).toLowerCase(), normalize(child).toLowerCase())
  return rel === '' || (!rel.startsWith('..') && !path.win32.isAbsolute(rel))
}

export function isSensitive(p: string): boolean {
  const n = normalize(p)
  return SENSITIVE_PATHS.some((re) => re.test(n))
}

export function checkFileRead(p: string): GateDecision {
  if (!p) return block('no path')
  if (isSensitive(p)) return block('sensitive file (credentials/keys) cannot be read')
  return allow
}

export function checkFileWrite(p: string, workspace: string): GateDecision {
  if (!p) return block('no path')
  const n = normalize(p)
  if (isSensitive(n)) return block('sensitive file cannot be modified')
  if (isInside(n, workspace)) return allow
  if (SYSTEM_DIRS.some((re) => re.test(n))) return block('system location is protected')
  return confirm(`writes outside the Luna workspace: ${n}`)
}

export function checkFileDelete(p: string, workspace: string): GateDecision {
  if (!p) return block('no path')
  const n = normalize(p)
  if (SYSTEM_DIRS.some((re) => re.test(n))) return block('system location is protected')
  if (isSensitive(n)) return block('sensitive file cannot be deleted')
  if (isInside(n, workspace) && normalize(workspace).toLowerCase() !== n.toLowerCase()) return allow
  return confirm(`deletes a file outside the Luna workspace: ${n}`)
}

// ---------- urls ----------

export function checkUrl(url: string): GateDecision {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return block('invalid url')
  }
  if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'spotify:' || u.protocol === 'mailto:') return allow
  return block(`scheme ${u.protocol} not allowed`)
}

// ---------- computer-use intents ----------

const SENSITIVE_INTENT: [RegExp, string][] = [
  [/\b(send|sending|sent|reply|forward|post|publish|tweet|share)\b/i, 'sends or publishes a message'],
  [/\b(e-?mail|gmail|outlook|whatsapp|telegram|slack|discord|message|dm|chat)\b.*\b(send|submit)\b/i, 'sends a message'],
  [/\b(delete|remove|erase|wipe|trash|uninstall|discard|empty)\b/i, 'deletes something'],
  [/\b(pay|payment|purchase|buy|checkout|order|place order|subscribe|donate|transfer|wire|invoice|card)\b/i, 'payment or order'],
  [/\b(settings|control panel|registry|regedit|firewall|defender|uac|permissions?|privacy|system preferences|bios)\b/i, 'changes system settings'],
  [/\b(rm -rf|format|del \/|rmdir|drop table|truncate|shutdown|restart|reboot)\b/i, 'destructive command'],
  [/\b(password|passcode|otp|2fa|sign in|log ?in|credential|api key|token)\b/i, 'credentials'],
  [/\b(confirm|accept|agree|allow|grant|authori[sz]e|approve)\b/i, 'grants or accepts something'],
  [/\b(submit)\b/i, 'submits a form']
]

export function classifyIntent(text: string): GateDecision {
  for (const [re, label] of SENSITIVE_INTENT) if (re.test(text)) return confirm(label)
  return allow
}

export interface AgentActionLike {
  type: string
  intent?: string
  text?: string
  keys?: string[]
  key?: string
  safety_decision?: string
}

const DANGEROUS_HOTKEYS = [
  ['alt', 'f4'],
  ['ctrl', 'alt', 'delete'],
  ['win', 'l'],
  ['win', 'r'],
  ['win', 'x'],
  ['shift', 'delete'],
  ['ctrl', 'shift', 'esc']
]

export function checkAgentAction(a: AgentActionLike, screenContext = ''): GateDecision {
  if (a.safety_decision === 'require_confirmation') return confirm('model requested confirmation')
  if (a.type === 'type' && a.text) {
    const cmd = DESTRUCTIVE_COMMANDS.find(([re]) => re.test(a.text!))
    if (cmd) return block(`destructive command typed: ${cmd[1]}`)
  }
  if (a.type === 'hotkey' && a.keys) {
    const ks = a.keys.map((k) => k.toLowerCase())
    if (DANGEROUS_HOTKEYS.some((combo) => combo.every((k) => ks.includes(k)) && combo.length === ks.length)) {
      return confirm(`hotkey ${ks.join('+')}`)
    }
  }
  if (a.type === 'press_key' && a.key && /^delete$/i.test(a.key)) return confirm('presses Delete')
  const intentCheck = classifyIntent(`${a.intent ?? ''} ${a.text ?? ''}`)
  if (intentCheck.action !== 'allow') return intentCheck
  if (screenContext) {
    const ctx = classifyIntent(screenContext)
    if (ctx.action !== 'allow' && /click|type|press_key|hotkey|double_click/.test(a.type)) {
      return confirm(`screen context: ${(ctx as { reason: string }).reason}`)
    }
  }
  return allow
}

// ---------- tool routing ----------

const AUTO_TOOLS = new Set([
  'set_pet_mood',
  'get_weather',
  'open_url',
  'open_app',
  'play_spotify',
  'spotify_control',
  'spotify_queue',
  'spotify_search',
  'read_clipboard',
  'list_files',
  'read_file',
  'write_workspace_doc',
  'generate_document',
  'start_mock_interview',
  'end_mock_interview',
  'remember_fact',
  'recall_memory',
  'update_app_setting',
  'search_web',
  'hand_tracking_control',
  'start_alexa_bridge',
  'end_alexa_bridge',
  'confirm_action',
  'toggle_hand_tracking',
  'add_diagram_node',
  'connect_diagram_nodes',
  'clear_diagram',
  'remove_diagram_node',
  'export_diagram',
  'read_screen',
  'watch_screen',
  'start_screen_recording',
  'stop_screen_recording',
  'run_computer_task',
  'stop_computer_task'
])

export function gateTool(name: string, args: Record<string, unknown>, workspace: string): GateDecision {
  const s = (k: string): string => String(args[k] ?? '')
  switch (name) {
    case 'run_command':
      return checkCommand(s('command'))
    case 'write_file':
      return checkFileWrite(s('path'), workspace)
    case 'delete_file':
      return checkFileDelete(s('path'), workspace)
    case 'read_file':
      return checkFileRead(s('path'))
    case 'list_files':
      return checkFileRead(s('dir'))
    case 'open_url':
      return checkUrl(s('url'))
  }
  if (AUTO_TOOLS.has(name)) return allow
  return block(`unknown tool ${name}`)
}
