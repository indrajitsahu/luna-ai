// Function declarations exposed to Gemini Live. Schema uses the Gemini OpenAPI subset.
import { MOODS } from '../pet/expressions'
import { SETTING_KEYS } from '../shared/settingCommands'

type Schema = {
  type: 'OBJECT' | 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY'
  description?: string
  enum?: string[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
}

export interface FunctionDeclaration {
  name: string
  description: string
  parameters?: Schema
}

const str = (description: string, e?: string[]): Schema => ({ type: 'STRING', description, ...(e ? { enum: e } : {}) })
const num = (description: string): Schema => ({ type: 'NUMBER', description })
const bool = (description: string): Schema => ({ type: 'BOOLEAN', description })
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({
  type: 'OBJECT',
  properties,
  required
})

export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'set_pet_mood',
    description:
      "Change Luna's face to match her emotional tone. Call it whenever your mood shifts (amused, annoyed, curious, excited, shy, sad...). Fast, no reply needed.",
    parameters: obj(
      { mood: str('expression', Object.keys(MOODS)), intensity: num('0.0 to 1.0') },
      ['mood']
    )
  },
  {
    name: 'get_weather',
    description: "Current weather and today's forecast. Omit city to use the user's home city.",
    parameters: obj({ city: str('city name, optional') })
  },
  {
    name: 'open_url',
    description: 'Open a website in the default browser. Accepts a full URL or a site name like youtube, github, gmail.',
    parameters: obj({ url: str('URL or known site name') }, ['url'])
  },
  {
    name: 'open_app',
    description: 'Launch an installed Windows app by name (e.g. notepad, calculator, chrome, vs code, spotify, terminal).',
    parameters: obj({ name: str('app name') }, ['name'])
  },
  {
    name: 'play_spotify',
    description:
      'Play music on Spotify right away on the active device. Checks the user\'s own playlists and Liked Songs first, then the whole catalog. "my liked songs" plays Liked Songs.',
    parameters: obj({ query: str('what to play: song, artist, playlist name, or "my liked songs"'), source: str('where to look first', ['any', 'liked', 'playlist', 'catalog']) }, ['query'])
  },
  {
    name: 'spotify_control',
    description: 'Control Spotify playback: pause, resume, next, previous, or now_playing (what is playing).',
    parameters: obj({ action: str('what to do', ['pause', 'resume', 'next', 'previous', 'now_playing']) }, ['action'])
  },
  { name: 'spotify_queue', description: 'Add a song to the Spotify queue (plays after the current one).', parameters: obj({ query: str('song to queue') }, ['query']) },
  {
    name: 'spotify_search',
    description: "Search the user's Spotify Liked Songs, playlists and the catalog without playing; use when they ask what they have or to choose.",
    parameters: obj({ query: str('search text') }, ['query'])
  },
  { name: 'read_clipboard', description: 'Read the text currently copied to the clipboard.' },
  {
    name: 'list_files',
    description: 'List files in a folder. Shortcuts: desktop, documents, downloads, workspace.',
    parameters: obj({ dir: str('folder path or shortcut') }, ['dir'])
  },
  {
    name: 'read_file',
    description: 'Read a text file (up to 200 KB).',
    parameters: obj({ path: str('file path') }, ['path'])
  },
  {
    name: 'write_workspace_doc',
    description:
      "Create or overwrite a Markdown, text or HTML document inside the user's Documents/Luna workspace and show it in the workspace viewer. No confirmation needed.",
    parameters: obj({ filename: str('e.g. notes.md'), content: str('full file content') }, ['filename', 'content'])
  },
  {
    name: 'generate_document',
    description:
      'Have the background model write a long document, detailed notes or a full code solution, saved into the workspace and shown to the user. Use for anything longer than a few paragraphs.',
    parameters: obj({ request: str('what to write, with all details'), filename: str('e.g. redis-notes.md') }, ['request', 'filename'])
  },
  {
    name: 'write_file',
    description: 'Write a file anywhere. Outside Documents/Luna this needs the user to confirm.',
    parameters: obj({ path: str('absolute path'), content: str('full content') }, ['path', 'content'])
  },
  {
    name: 'delete_file',
    description: 'Delete a file. Outside Documents/Luna this needs the user to confirm.',
    parameters: obj({ path: str('absolute path') }, ['path'])
  },
  {
    name: 'run_command',
    description:
      'Run a PowerShell command. Always requires the user to confirm; destructive commands are blocked.',
    parameters: obj({ command: str('PowerShell command'), cwd: str('working directory, optional') }, ['command'])
  },
  {
    name: 'confirm_action',
    description:
      'Approve or reject a pending action after the user clearly said yes or no out loud. Only call with approved=true after an explicit yes.',
    parameters: obj({ id: str('pending confirmation id'), approved: bool('true only on explicit yes') }, ['id', 'approved'])
  },
  {
    name: 'remember_fact',
    description: 'Save a durable fact about the user to long-term memory when they ask you to remember something.',
    parameters: obj(
      { content: str('one short sentence'), category: str('category', ['personal', 'preferences', 'coding', 'projects', 'habits', 'jokes', 'other']) },
      ['content']
    )
  },
  {
    name: 'recall_memory',
    description: 'Search long-term memory for facts about the user related to a topic (instant, local). Use before answering about something they told you earlier.',
    parameters: obj({ query: str('keywords to search for') }, ['query'])
  },
  {
    name: 'update_app_setting',
    description:
      'Change one of Luna\'s own settings and apply it immediately, e.g. "change your voice to Leda" (voice=Leda), "switch to male voice" (voice_gender=male), "turn on wake word" (wake_word=on), "use EMO eyes only" (visual_mode=eyes), "set humor to high" (humor=high).',
    parameters: obj(
      {
        setting: str('which setting', [...SETTING_KEYS]),
        value: str('new value: on/off, low/medium/high, a number, a voice name, male/female, hybrid/eyes/gifs, small/medium/large...')
      },
      ['setting', 'value']
    )
  },
  {
    name: 'start_mock_interview',
    description: 'Switch into technical interviewer mode.',
    parameters: obj({ topic: str('e.g. system design, React, DSA'), difficulty: str('level', ['easy', 'medium', 'hard']) }, ['topic'])
  },
  {
    name: 'end_mock_interview',
    description: 'Finish the mock interview; the background model writes rubric scores and feedback.'
  },
  {
    name: 'start_alexa_bridge',
    description:
      'Start talking to Alexa (or another voice assistant in the room) on the user\'s behalf. After calling, say "Alexa, <request>" out loud, then wait for Alexa\'s reply.',
    parameters: obj({ request: str('what to ask Alexa'), language: str('language', ['english', 'hindi']) }, ['request'])
  },
  { name: 'end_alexa_bridge', description: 'Stop talking to Alexa and report back to the user.' },
  {
    name: 'toggle_hand_tracking',
    description:
      'Turn webcam hand tracking on or off (runs locally). mode "studio" opens the 3D Studio for building diagrams with hands; mode "pet" lets the user wave at or pet Luna.',
    parameters: obj({ enabled: bool('true to turn on'), mode: str('where hands are used', ['studio', 'pet']) }, ['enabled'])
  },
  {
    name: 'hand_tracking_control',
    description:
      'Control webcam hand tracking for the 3D Studio. start = camera on + open Studio ("track my hands", "build a diagram"); pause = freeze the hand cursor, keep the diagram open ("wait", "hold on"); resume ("continue"); stop = turn the camera off and release it ("stop", "close camera").',
    parameters: obj({ action: str('what to do', ['start', 'pause', 'resume', 'stop']) }, ['action'])
  },
  {
    name: 'add_diagram_node',
    description: 'Add a glowing 3D block to the Studio architecture diagram (opens the Studio if needed). Returns the node id.',
    parameters: obj(
      {
        label: str('short label, e.g. "Auth Service"'),
        type: str('block type', ['Service', 'Database', 'Cache', 'Queue', 'Client', 'AI Agent']),
        color: str('optional CSS color, e.g. #ff8a3d'),
        here: bool('true when the user says "here": place it where their hand cursor is')
      },
      ['label', 'type']
    )
  },
  {
    name: 'connect_diagram_nodes',
    description: 'Draw an animated connection between two diagram nodes, by label or id. For "connect these two" leave from and to empty: the two nodes the user touched last are used.',
    parameters: obj({ from: str('source node label or id'), to: str('target node label or id'), label: str('optional edge label') })
  },
  { name: 'remove_diagram_node', description: 'Remove a node (and its edges) by label or id.', parameters: obj({ node: str('label or id') }, ['node']) },
  { name: 'clear_diagram', description: 'Remove every node and edge from the Studio diagram.' },
  {
    name: 'export_diagram',
    description: 'Save the Studio diagram to Documents/Luna/diagrams as png, json or mermaid.',
    parameters: obj({ format: str('file format', ['png', 'json', 'mermaid']), name: str('optional file name') }, ['format'])
  },
  {
    name: 'read_screen',
    description: "Take one snapshot of the user's screen (Luna hides herself for that frame) and look at it. Use when they ask what's on screen, to read an error, or need help with what they see."
  },
  {
    name: 'watch_screen',
    description: 'Start or stop continuously watching the screen (max 1 frame per second, only when it changes). Sensitive apps are blanked automatically.',
    parameters: obj({ enabled: bool('true to start, false to stop') }, ['enabled'])
  },
  {
    name: 'start_screen_recording',
    description: 'Start recording the screen to a WebM video in Documents/Luna/recordings.',
    parameters: obj({ label: str('optional short label for the file name') })
  },
  { name: 'stop_screen_recording', description: 'Stop the screen recording and save it.' },
  {
    name: 'run_computer_task',
    description:
      'Operate the computer (mouse and keyboard) to complete a task, e.g. "open Notepad and type a shopping list". Runs in the background in Dry-Run (preview) unless the user enabled Live Drive. Risky steps ask the user first.',
    parameters: obj({ task: str('the goal, in plain words') }, ['task'])
  },
  { name: 'stop_computer_task', description: 'Stop the running computer task immediately.' }
]
