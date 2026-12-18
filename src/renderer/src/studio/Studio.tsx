import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { Diagram, DiagramNode, NodeType } from '@shared/types'
import { HandTracker } from '../vision/HandTracker'
import type { Pose } from '../../../vision/gestures'

const TYPES: NodeType[] = ['Service', 'Database', 'Cache', 'Queue', 'Client', 'AI Agent']

interface SceneApi {
  pick(nx: number, ny: number): string | null
  planePoint(nx: number, ny: number, z: number): THREE.Vector3 | null
}

interface Cam {
  az: number
  el: number
  dist: number
}

const labelCache = new Map<string, THREE.CanvasTexture>()
function labelTexture(text: string, color: string): THREE.CanvasTexture {
  const key = `${text}|${color}`
  const hit = labelCache.get(key)
  if (hit) return hit
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 128
  const g = c.getContext('2d')!
  g.font = '600 52px Segoe UI, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.shadowColor = color
  g.shadowBlur = 18
  g.fillStyle = '#ffffff'
  g.fillText(text, 256, 64, 490)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  labelCache.set(key, tex)
  return tex
}

function Geometry({ type }: { type: NodeType }) {
  switch (type) {
    case 'Database':
      return <cylinderGeometry args={[0.7, 0.7, 1.1, 32]} />
    case 'Cache':
      return <octahedronGeometry args={[0.8]} />
    case 'Queue':
      return <boxGeometry args={[1.8, 0.6, 0.6]} />
    case 'Client':
      return <sphereGeometry args={[0.7, 32, 16]} />
    case 'AI Agent':
      return <icosahedronGeometry args={[0.8, 0]} />
    default:
      return <boxGeometry args={[1.3, 1, 1]} />
  }
}

function NodeMesh({ node, selected, grabbed }: { node: DiagramNode; selected: boolean; grabbed: boolean }) {
  const ref = useRef<THREE.Group>(null)
  const color = useMemo(() => new THREE.Color(node.color), [node.color])
  useFrame(({ clock }) => {
    if (!ref.current) return
    const t = clock.getElapsedTime()
    ref.current.rotation.y = node.type === 'AI Agent' || node.type === 'Cache' ? t * 0.6 : Math.sin(t * 0.5 + node.x) * 0.15
    const s = grabbed ? 1.15 : selected ? 1.08 : 1
    ref.current.scale.lerp(new THREE.Vector3(s, s, s), 0.2)
  })
  return (
    <group position={[node.x, node.y, node.z]}>
      <group ref={ref}>
        <mesh userData={{ nodeId: node.id }}>
          <Geometry type={node.type} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={selected || grabbed ? 1.1 : 0.55} roughness={0.35} metalness={0.2} transparent opacity={0.92} />
        </mesh>
        <mesh scale={1.25}>
          <Geometry type={node.type} />
          <meshBasicMaterial color={color} transparent opacity={selected ? 0.22 : 0.1} blending={THREE.AdditiveBlending} depthWrite={false} wireframe />
        </mesh>
      </group>
      <sprite position={[0, -1.05, 0]} scale={[2.6, 0.65, 1]}>
        <spriteMaterial map={labelTexture(node.label, node.color)} transparent depthWrite={false} />
      </sprite>
      <pointLight color={color} intensity={2} distance={4} />
    </group>
  )
}

function Edge({ a, b, color }: { a: DiagramNode; b: DiagramNode; color: string }) {
  const dots = useRef<THREE.Mesh[]>([])
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z)])
    return new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45 }))
  }, [a.x, a.y, a.z, b.x, b.y, b.z, color])
  useEffect(() => () => line.geometry.dispose(), [line])
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime()
    dots.current.forEach((m, i) => {
      if (!m) return
      const k = (t * 0.45 + i / 4) % 1
      m.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k)
    })
  })
  return (
    <group>
      <primitive object={line} />
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} ref={(m) => void (dots.current[i] = m!)}>
          <sphereGeometry args={[0.07, 8, 8]} />
          <meshBasicMaterial color={color} />
        </mesh>
      ))}
    </group>
  )
}

function Scene({ diagram, cam, apiRef, selected, grabbed }: { diagram: Diagram; cam: React.RefObject<Cam>; apiRef: React.RefObject<SceneApi | null>; selected: string | null; grabbed: string | null }) {
  const { camera, scene } = useThree()
  const ray = useMemo(() => new THREE.Raycaster(), [])
  useFrame(() => {
    const c = cam.current
    camera.position.set(c.dist * Math.sin(c.az) * Math.cos(c.el), c.dist * Math.sin(c.el), c.dist * Math.cos(c.az) * Math.cos(c.el))
    camera.lookAt(0, 0, 0)
  })
  useEffect(() => {
    apiRef.current = {
      pick(nx, ny) {
        ray.setFromCamera(new THREE.Vector2(nx * 2 - 1, -(ny * 2 - 1)), camera)
        const hit = ray.intersectObjects(scene.children, true).find((h) => h.object.userData.nodeId)
        if (hit) return hit.object.userData.nodeId as string
        // forgiving pick for hands: nearest node within ~9% of the screen
        let best: string | null = null
        let bestD = 0.09
        for (const n of diagram.nodes) {
          const p = new THREE.Vector3(n.x, n.y, n.z).project(camera)
          const dd = Math.hypot((p.x + 1) / 2 - nx, (1 - p.y) / 2 - ny)
          if (dd < bestD) {
            bestD = dd
            best = n.id
          }
        }
        return best
      },
      planePoint(nx, ny, z) {
        ray.setFromCamera(new THREE.Vector2(nx * 2 - 1, -(ny * 2 - 1)), camera)
        const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -z)
        return ray.ray.intersectPlane(plane, new THREE.Vector3())
      }
    }
  })
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]))
  return (
    <>
      <ambientLight intensity={0.25} />
      <directionalLight position={[5, 8, 6]} intensity={0.6} />
      <gridHelper args={[40, 40, '#1d2a33', '#11161b']} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -1.2]} />
      {diagram.nodes.map((n) => (
        <NodeMesh key={n.id} node={n} selected={selected === n.id} grabbed={grabbed === n.id} />
      ))}
      {diagram.edges.map((e) => {
        const a = byId.get(e.from)
        const b = byId.get(e.to)
        return a && b ? <Edge key={e.id} a={a} b={b} color={a.color} /> : null
      })}
    </>
  )
}

interface HandCursor {
  x: number
  y: number
  pose: Pose
}

export function Studio(): React.JSX.Element {
  const [diagram, setDiagram] = useState<Diagram>({ nodes: [], edges: [] })
  const [selected, setSelected] = useState<string | null>(null)
  const [grabbed, setGrabbed] = useState<string | null>(null)
  const [handMode, setHandMode] = useState<'off' | 'studio' | 'pet'>('off')
  const [handState, setHandState] = useState<'off' | 'starting' | 'on' | 'error'>('off')
  const [cursors, setCursors] = useState<HandCursor[]>([])
  const [label, setLabel] = useState('')
  const [type, setType] = useState<NodeType>('Service')
  const [note, setNote] = useState('')
  const cam = useRef<Cam>({ az: 0, el: 0.25, dist: 12 })
  const apiRef = useRef<SceneApi | null>(null)
  const diagramRef = useRef(diagram)
  diagramRef.current = diagram
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const drag = useRef<{ kind: 'node' | 'orbit'; id?: string; x: number; y: number } | null>(null)
  const handGrab = useRef<Record<number, string | null>>({})
  const [paused, setPaused] = useState(false)
  const pausedRef = useRef(false)
  const touched = useRef<string[]>([])
  const lastFocus = useRef(0)
  const touch = (id: string | null): void => {
    if (!id) return
    touched.current = [...touched.current.filter((k) => k !== id), id].slice(-4)
    window.luna.studio.reportFocus(null, touched.current)
  }
  const previewRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const s = window.luna.studio
    void s.getDiagram().then(setDiagram)
    const offs = [
      s.onHandPaused((p) => {
        pausedRef.current = p
        setPaused(p)
        if (p) {
          // drop anything held so nothing keeps moving while frozen
          for (const h of Object.keys(handGrab.current)) {
            const id = handGrab.current[+h]
            if (id) commit(id)
            handGrab.current[+h] = null
          }
          setGrabbed(null)
        }
      }),
      s.onDiagram(setDiagram),
      s.onHandMode(setHandMode), window.luna.onKill(() => setHandMode('off'))]
    return () => offs.forEach((o) => o())
  }, [])

  const moveLocal = (id: string, p: THREE.Vector3): void =>
    setDiagram((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, x: p.x, y: p.y } : n)) }))

  const commit = (id: string): void => {
    const n = diagramRef.current.nodes.find((k) => k.id === id)
    if (n) window.luna.studio.moveNode(n.id, n.x, n.y, n.z)
  }

  const peaceOn = (id: string | null): void => {
    if (!id) return
    const first = selectedRef.current
    if (first && first !== id) {
      window.luna.studio.connect(first, id)
      setSelected(null)
    } else setSelected(id)
  }

  // hand tracking lifecycle: camera exists only while mode === 'studio'
  useEffect(() => {
    if (handMode !== 'studio') return
    const tracker = new HandTracker('studio')
    setHandState('starting')
    tracker.onEvents = (events) => {
      if (pausedRef.current) return // "wait": camera stays warm, input is frozen
      const api = apiRef.current
      const cur: HandCursor[] = []
      for (const e of events) {
        if (e.type === 'cursor') cur[e.hand] = { x: e.x, y: e.y, pose: e.pose }
        else if (e.type === 'pinch-start' && api) {
          const id = api.pick(e.x, e.y)
          handGrab.current[e.hand] = id
          setGrabbed(id)
          touch(id)
        } else if (e.type === 'pinch-move' && api) {
          const id = handGrab.current[e.hand]
          const n = id && diagramRef.current.nodes.find((k) => k.id === id)
          if (n) {
            const p = api.planePoint(e.x, e.y, n.z)
            if (p) moveLocal(n.id, p)
          }
        } else if (e.type === 'pinch-end') {
          const id = handGrab.current[e.hand]
          if (id) commit(id)
          handGrab.current[e.hand] = null
          setGrabbed(null)
        } else if (e.type === 'zoom') {
          cam.current.dist = Math.min(40, Math.max(4, cam.current.dist / e.factor))
        } else if (e.type === 'orbit') {
          cam.current.az -= e.dx * 5
          cam.current.el = Math.min(1.3, Math.max(-1.3, cam.current.el + e.dy * 4))
        } else if (e.type === 'peace' && api) {
          const id = api.pick(e.x, e.y)
          touch(id)
          peaceOn(id)
        }
      }
      setCursors(cur.filter(Boolean))
      const c0 = cur.find(Boolean)
      const now = performance.now()
      if (c0 && api && now - lastFocus.current > 250) {
        lastFocus.current = now
        const p = api.planePoint(c0.x, c0.y, 0)
        if (p) window.luna.studio.reportFocus({ x: p.x, y: p.y, z: 0 }, touched.current)
      }
    }
    tracker
      .start()
      .then(() => {
        setHandState('on')
        const v = tracker.videoElement
        if (v && previewRef.current) {
          v.className = 'h-full w-full -scale-x-100 object-cover opacity-70'
          previewRef.current.replaceChildren(v)
        }
      })
      .catch((err: Error) => {
        setHandState('error')
        setNote(`Camera/hand model failed: ${err.message}`)
      })
    const stopAll = (): void => tracker.stop()
    window.addEventListener('beforeunload', stopAll)
    return () => {
      window.removeEventListener('beforeunload', stopAll)
      tracker.stop()
      previewRef.current?.replaceChildren()
      setCursors([])
      setHandState('off')
    }
  }, [handMode])

  const norm = (e: React.PointerEvent | React.WheelEvent): { nx: number; ny: number } => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { nx: (e.clientX - r.left) / r.width, ny: (e.clientY - r.top) / r.height }
  }

  const onDown = (e: React.PointerEvent): void => {
    const { nx, ny } = norm(e)
    const id = apiRef.current?.pick(nx, ny) ?? null
    touch(id)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (id && e.shiftKey) {
      peaceOn(id)
      return
    }
    if (id) {
      setSelected(id)
      setGrabbed(id)
      drag.current = { kind: 'node', id, x: nx, y: ny }
    } else {
      setSelected(null)
      drag.current = { kind: 'orbit', x: nx, y: ny }
    }
  }

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const { nx, ny } = norm(e)
    if (d.kind === 'orbit') {
      cam.current.az -= (nx - d.x) * 4
      cam.current.el = Math.min(1.3, Math.max(-1.3, cam.current.el + (ny - d.y) * 3))
      d.x = nx
      d.y = ny
      return
    }
    const n = diagramRef.current.nodes.find((k) => k.id === d.id)
    const p = n && apiRef.current?.planePoint(nx, ny, n.z)
    if (n && p) moveLocal(n.id, p)
  }

  const onUp = (): void => {
    const d = drag.current
    drag.current = null
    setGrabbed(null)
    if (d?.kind === 'node' && d.id) commit(d.id)
  }

  const onWheel = (e: React.WheelEvent): void => {
    cam.current.dist = Math.min(40, Math.max(4, cam.current.dist * (e.deltaY > 0 ? 1.1 : 0.9)))
  }

  const add = (): void => {
    window.luna.studio.addNode(label.trim() || type, type)
    setLabel('')
  }

  const doExport = async (f: 'png' | 'json' | 'mermaid'): Promise<void> => {
    const r = await window.luna.studio.exportDiagram(f)
    setNote(r.ok ? `Saved ${String(r.path)}` : String(r.error))
  }

  const btn = 'rounded-md border border-white/10 bg-white/[0.05] px-2.5 py-1 text-xs text-zinc-200 hover:border-luna/50 hover:bg-luna/10'
  const selectedNode = diagram.nodes.find((n) => n.id === selected)

  return (
    <div className="flex h-full w-full flex-col bg-ink text-zinc-200">
      <header className="drag flex items-center gap-2 border-b border-white/5 px-3 py-2">
        <div className="h-2.5 w-2.5 rounded-full bg-[#ff8a3d] shadow-[0_0_10px_#ff8a3d]" />
        <span className="text-sm font-semibold">Luna Studio</span>
        <span className="text-[11px] text-zinc-500">
          {diagram.nodes.length} nodes, {diagram.edges.length} links
        </span>
        <div className="no-drag ml-4 flex items-center gap-1.5">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            placeholder="Label"
            className="w-32 rounded-md border border-white/10 bg-black/40 px-2 py-1 text-xs outline-none focus:border-luna/50"
          />
          <select value={type} onChange={(e) => setType(e.target.value as NodeType)} className="rounded-md border border-white/10 bg-black/60 px-1.5 py-1 text-xs">
            {TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <button className={btn} onClick={add}>
            + Node
          </button>
          {selectedNode && (
            <button className={btn} onClick={() => window.luna.studio.removeNode(selectedNode.id)}>
              Delete "{selectedNode.label}"
            </button>
          )}
        </div>
        <div className="no-drag ml-auto flex items-center gap-1.5">
          <button
            className={`${btn} ${handMode === 'studio' ? 'border-luna/60 text-luna' : ''}`}
            onClick={() => window.luna.studio.setHandMode(handMode === 'studio' ? 'off' : 'studio')}
          >
            {handMode === 'studio' ? (handState === 'starting' ? 'Starting camera...' : 'Hands: ON') : 'Hands: off'}
          </button>
          {handMode === 'studio' && (
            <button className={`${btn} ${paused ? 'border-amber-400/60 text-amber-300' : ''}`} onClick={() => window.luna.studio.setHandPaused(!paused)}>
              {paused ? 'Resume' : 'Pause'}
            </button>
          )}
          <button className={btn} onClick={() => void doExport('png')}>
            PNG
          </button>
          <button className={btn} onClick={() => void doExport('json')}>
            JSON
          </button>
          <button className={btn} onClick={() => void doExport('mermaid')}>
            Mermaid
          </button>
          <button className="grid h-7 w-7 place-items-center rounded-md text-zinc-500 hover:bg-white/5 hover:text-white" onClick={() => window.luna.studio.closeStudio()}>
            x
          </button>
        </div>
      </header>

      <div className="relative min-h-0 flex-1" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel}>
        <Canvas camera={{ fov: 50, near: 0.1, far: 200 }} gl={{ preserveDrawingBuffer: true, antialias: true }} dpr={[1, 2]}>
          <color attach="background" args={['#08080B']} />
          <fog attach="fog" args={['#08080B', 18, 45]} />
          <Scene diagram={diagram} cam={cam} apiRef={apiRef} selected={selected} grabbed={grabbed} />
        </Canvas>

        {cursors.map((c, i) => (
          <div
            key={i}
            className="pointer-events-none absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-colors"
            style={{
              left: `${c.x * 100}%`,
              top: `${c.y * 100}%`,
              borderColor: c.pose === 'pinch' ? '#ff8a3d' : c.pose === 'peace' ? '#a78bfa' : '#5ae8ff',
              boxShadow: `0 0 14px ${c.pose === 'pinch' ? '#ff8a3d' : '#5ae8ff'}`
            }}
          />
        ))}

        <div
          ref={previewRef}
          className={`pointer-events-none absolute bottom-3 right-3 h-28 w-36 overflow-hidden rounded-lg border border-white/10 bg-black ${handState === 'on' ? '' : 'hidden'}`}
        />

        <div className="pointer-events-none absolute bottom-3 left-3 max-w-md text-[11px] leading-5 text-zinc-500">
          {note && <div className="text-zinc-300">{note}</div>}
          <div>Mouse: drag node to move, drag empty space to orbit, wheel to zoom, Shift+click two nodes to connect.</div>
          <div>Hands: pinch = grab, two-hand pinch spread = zoom, open palm = orbit, peace sign on two nodes = connect.</div>
          {selected && <div className="text-luna">Selected - peace sign / Shift+click another node to connect.</div>}
        </div>
      </div>
    </div>
  )
}
