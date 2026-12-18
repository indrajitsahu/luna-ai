// Copies MediaPipe WASM and fetches the hand landmark model so hand tracking runs fully offline.
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const dest = path.join(root, 'src/renderer/public/mediapipe')
const wasmSrc = path.join(root, 'node_modules/@mediapipe/tasks-vision/wasm')
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task'

fs.mkdirSync(path.join(dest, 'wasm'), { recursive: true })
if (fs.existsSync(wasmSrc)) {
  for (const f of fs.readdirSync(wasmSrc)) {
    if (f.startsWith('vision_wasm_internal')) fs.copyFileSync(path.join(wasmSrc, f), path.join(dest, 'wasm', f))
  }
}

const model = path.join(dest, 'hand_landmarker.task')
if (!fs.existsSync(model)) {
  try {
    const res = await fetch(MODEL_URL)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    fs.writeFileSync(model, Buffer.from(await res.arrayBuffer()))
    console.log('[luna] hand landmark model downloaded')
  } catch (e) {
    console.warn(`[luna] could not download the hand model (${e.message}); run "npm run setup:assets" when online`)
  }
}
