// Renders Luna's face into build/icon.png (256x256) without any image dependencies.
import fs from 'node:fs'
import zlib from 'node:zlib'

const N = 256
const px = Buffer.alloc(N * N * 4)
const mix = (a, b, t) => a + (b - a) * t
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const cx = x - N / 2 + 0.5
    const cy = y - N / 2 + 0.5
    // rounded square body
    const k = 100
    const qx = Math.max(Math.abs(cx) - (k - 40), 0)
    const qy = Math.max(Math.abs(cy) - (k - 40), 0)
    const sd = Math.hypot(qx, qy) - 40
    let r = 0, g = 0, b = 0, a = 0
    if (sd < 6) {
      const rim = sd > -6 ? 1 - Math.abs(sd) / 6 : 0
      r = mix(14, 90, rim); g = mix(14, 232, rim); b = mix(22, 255, rim); a = 255
      if (sd > 0) a = Math.round(255 * (1 - sd / 6))
      // eyes
      for (const ex of [-38, 38]) {
        const ey = -8
        const dx = (cx - ex) / 20
        const dy = (cy - ey) / 30
        const e = dx * dx + dy * dy
        if (e < 1) { r = 90; g = 232; b = 255 }
        else if (e < 1.6) { const t = (1.6 - e) / 0.6; r = mix(r, 90, t * 0.5); g = mix(g, 232, t * 0.5); b = mix(b, 255, t * 0.5) }
      }
      // smile
      const sy = cy - 40
      const arc = Math.abs(Math.hypot(cx, sy + 18) - 22)
      if (arc < 3 && sy > -8 && Math.abs(cx) < 20) { r = 90; g = 232; b = 255 }
    }
    const i = (y * N + x) * 4
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a
  }
}
const raw = Buffer.alloc((N * 4 + 1) * N)
for (let y = 0; y < N; y++) px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4)
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (buf) => { let c = 0xffffffff; for (const v of buf) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td))
  return Buffer.concat([len, td, c])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6
fs.mkdirSync('build', { recursive: true })
fs.writeFileSync('build/icon.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
console.log('build/icon.png written')
