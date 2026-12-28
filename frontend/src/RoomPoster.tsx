import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeCanvas } from 'qrcode.react'
import { Download, ImagePlus, Minus, Plus, Printer, RotateCcw, Scan, X } from 'lucide-react'

type Props = { name: string; kind: string; url: string }
const themes = [
  ['Plum', '#241238', '#F8F5EF', '#C8A45D'],
  ['Ivory', '#F8F5EF', '#241238', '#C8A45D'],
  ['Lilac', '#E9E0F1', '#241238', '#8060A8'],
  ['Regal', '#513078', '#F8F5EF', '#C8A45D'],
  ['Wisteria', '#EFEAF6', '#241238', '#8A6BAE'],
  ['Rose', '#FAF0F2', '#4C3440', '#B58D99'],
  ['Haldi', '#FBF4DE', '#4B320E', '#D49B2A'],
  ['Mist Floral', '#F3F5FA', '#1F2440', '#6E7BA6'],
] as const

const borders = [
  ['mist', 'Watercolor Mist', '#7C89B0', '#D8A8B4', '#5F7189'],
  ['wisteria', 'Wisteria Blooms', '#8A6BAE', '#D7A7B8', '#5E7C64'],
  ['rose', 'Champagne Rose', '#C88D9B', '#E8C5CC', '#6E856B'],
  ['marigold', 'Marigold', '#D49B2A', '#F2C14E', '#4F7748'],
  ['gold', 'Gold Filigree', '#C8A45D', '#E6BF6B', '#8A6BAE'],
  ['none', 'Classic', '#C8A45D', '#C8A45D', '#C8A45D'],
] as const

const defaultLayout = {
  headerY: 260,
  qrPos: { x: 800, y: 1120 },
  artY: 1710,
  footerY: 2050,
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
function constrainQr(x: number, y: number, size: number) {
  const pad = size / 2 + 100
  return { x: clamp(x, pad, 1600 - pad), y: clamp(y, pad, 2400 - pad) }
}

function eventLink(value: string) {
  try {
    const u = new URL(value)
    if (u.protocol === 'https:' && !u.username && !u.password && !u.hash &&
        u.hostname.includes('.') && !/^[\d.]+$|\.local(host)?$/i.test(u.hostname) &&
        ( /^\/e\/[\w-]+$/.test(u.pathname) && !u.search || u.pathname === '/SnapSphere/' && /^\?e=[a-f0-9-]{36}$/.test(u.search) ) && u.href.length <= 512) return u.href
  } catch { return null }
  return null
}

function drawFloralCorner(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  sx: number,
  sy: number,
  petal1: string,
  petal2: string,
  leaf: string
) {
  c.save()
  c.translate(cx, cy)
  c.scale(sx, sy)
  // Soft watercolor wash behind corner florals
  const grad = c.createRadialGradient(90, 90, 10, 90, 90, 230)
  grad.addColorStop(0, petal2 + '55')
  grad.addColorStop(1, petal2 + '00')
  c.fillStyle = grad
  c.beginPath()
  c.arc(90, 90, 230, 0, Math.PI * 2)
  c.fill()
  // Classic curved botanical vine
  c.strokeStyle = leaf
  c.lineWidth = 3.5
  c.beginPath()
  c.moveTo(28, 250)
  c.quadraticCurveTo(44, 64, 250, 28)
  c.stroke()
  // Foliage sprigs
  const leaves: Array<[number, number, number, number, number]> = [
    [136, 44, 46, 14, -0.35],
    [206, 70, 38, 12, -0.2],
    [44, 140, 46, 14, 1.2],
    [72, 210, 38, 12, 1.35],
    [118, 118, 42, 13, 0.78],
  ]
  c.fillStyle = leaf
  for (const [lx, ly, rx, ry, rot] of leaves) {
    c.save()
    c.translate(lx, ly)
    c.rotate(rot)
    c.beginPath()
    c.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
    c.fill()
    c.restore()
  }
  // Layered classic blooms
  function bloom(bx: number, by: number, r: number, col: string) {
    c.save()
    c.translate(bx, by)
    c.fillStyle = col
    for (let i = 0; i < 8; i++) {
      c.rotate(Math.PI / 4)
      c.beginPath()
      c.ellipse(r * 0.52, 0, r * 0.5, r * 0.34, 0, 0, Math.PI * 2)
      c.fill()
    }
    c.fillStyle = '#FFFFFF66'
    for (let i = 0; i < 5; i++) {
      c.rotate((Math.PI * 2) / 5)
      c.beginPath()
      c.ellipse(r * 0.28, 0, r * 0.26, r * 0.16, 0, 0, Math.PI * 2)
      c.fill()
    }
    c.fillStyle = '#E6BF6B'
    c.beginPath()
    c.arc(0, 0, r * 0.22, 0, Math.PI * 2)
    c.fill()
    c.restore()
  }
  bloom(76, 76, 48, petal1)
  bloom(154, 62, 30, petal2)
  bloom(62, 154, 30, petal2)
  bloom(216, 46, 18, petal1)
  bloom(46, 216, 18, petal1)
  c.restore()
}

function drawOccasionArt(c: CanvasRenderingContext2D, occasion: string, y: number, accent: string, _ink: string) {
  const key = occasion.toLowerCase()
  c.save()
  c.translate(800, y)
  c.strokeStyle = accent
  c.fillStyle = accent
  c.lineWidth = 6
  if (/wedding|marriage|engagement|sangeet|reception|anniversary/.test(key)) {
    // Watercolor couple silhouette illustration (inspired by classic wedding welcome standee)
    c.fillStyle = accent + '26'
    c.beginPath(); c.ellipse(0, 12, 130, 118, 0, 0, Math.PI * 2); c.fill()
    // Bride silhouette (left)
    c.fillStyle = '#E8E3EE'
    c.beginPath(); c.moveTo(-46, -18); c.quadraticCurveTo(-82, 42, -96, 114); c.lineTo(-10, 114); c.quadraticCurveTo(-22, 40, -34, -18); c.closePath(); c.fill()
    c.strokeStyle = accent; c.lineWidth = 3; c.stroke()
    c.fillStyle = '#7A4F48'
    c.beginPath(); c.arc(-44, -46, 20, 0, Math.PI * 2); c.fill()
    // Groom silhouette (right)
    c.fillStyle = '#7A86A6'
    c.beginPath(); c.roundRect(14, -22, 48, 136, 16); c.fill()
    c.fillStyle = '#3B2F37'
    c.beginPath(); c.arc(36, -50, 21, 0, Math.PI * 2); c.fill()
    // Floral bouquet between couple
    c.fillStyle = '#D89AA8'
    c.beginPath(); c.arc(-2, 16, 14, 0, Math.PI * 2); c.fill()
    c.fillStyle = '#8FA68B'
    c.beginPath(); c.ellipse(-10, 24, 12, 6, -0.4, 0, Math.PI * 2); c.fill()
  } else if (/haldi|mehendi|festival/.test(key)) {
    // Lotus / marigold blossom
    for (let i = 0; i < 8; i++) {
      c.save()
      c.rotate((i * Math.PI) / 4)
      c.beginPath()
      c.ellipse(0, -30, 14, 28, 0, 0, Math.PI * 2)
      c.stroke()
      c.restore()
    }
    c.beginPath(); c.arc(0, 0, 12, 0, Math.PI * 2); c.fill()
  } else if (/birthday|anniversary/.test(key)) {
    // Celebration sparkle & crown arc
    c.beginPath()
    c.moveTo(-54, 20); c.lineTo(-34, -22); c.lineTo(0, 4); c.lineTo(34, -22); c.lineTo(54, 20); c.closePath()
    c.stroke()
  } else if (/baby|shower/.test(key)) {
    // Crescent moon & stars
    c.beginPath(); c.arc(0, 0, 38, 0.4, Math.PI * 1.65); c.stroke()
    c.beginPath(); c.arc(24, -18, 7, 0, Math.PI * 2); c.fill()
  } else if (/memorial|remembrance/.test(key)) {
    // Serene candle flame
    c.beginPath(); c.moveTo(0, -42); c.quadraticCurveTo(22, -10, 0, 14); c.quadraticCurveTo(-22, -10, 0, -42); c.stroke()
    c.strokeRect(-14, 18, 28, 30)
  } else {
    // Camera aperture mark (default)
    c.beginPath(); c.arc(0, 0, 40, 0, Math.PI * 2); c.stroke()
    c.beginPath(); c.arc(0, 0, 14, 0, Math.PI * 2); c.fill()
  }
  c.restore()
}

export default function RoomPoster({ name, kind, url }: Props) {
  return <Studio key={url} name={name} kind={kind} url={url} />
}

function Studio({ name, kind, url }: Props) {
  const link = eventLink(url)
  const storeKey = 'ss.poster.' + url
  const [initial] = useState(() => {
    try { return JSON.parse(localStorage.getItem(storeKey) || '{}') } catch { return {} }
  })
  const [title, setTitle] = useState<string>(initial.title ?? name)
  const [script, setScript] = useState<boolean>(initial.script ?? true)
  const [showLabel, setShowLabel] = useState<boolean>(initial.showLabel ?? true)
  const [showArt, setShowArt] = useState<boolean>(initial.showArt ?? true)
  const [note, setNote] = useState<string>(initial.note ?? '')
  const [custom, setCustom] = useState<string>(initial.custom ?? '')
  const [caption, setCaption] = useState<string>(initial.caption ?? 'Scan here, get your photos')
  const [label, setLabel] = useState<string>(initial.label ?? kind)
  const [theme, setTheme] = useState<number>(initial.theme ?? 0)
  const [borderStyle, setBorderStyle] = useState<number>(initial.borderStyle ?? 0)
  const [size, setSize] = useState<number>(initial.size ?? 760)
  const [pos, setPos] = useState<typeof defaultLayout.qrPos>(initial.pos ?? defaultLayout.qrPos)
  const [headerY, setHeaderY] = useState<number>(initial.headerY ?? defaultLayout.headerY)
  const [artY, setArtY] = useState<number>(initial.artY ?? defaultLayout.artY)
  const [footerY, setFooterY] = useState<number>(initial.footerY ?? defaultLayout.footerY)
  const [bgImg, setBgImg] = useState<HTMLImageElement | null>(null)
  const [borderImg, setBorderImg] = useState<HTMLImageElement | null>(null)
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null)
  const [logoPos, setLogoPos] = useState<{ x: number; y: number }>({ x: 800, y: 1850 })
  const [logoSize, setLogoSize] = useState<number>(220)
  const [occasionImg, setOccasionImg] = useState<HTMLImageElement | null>(null)

  const canvas = useRef<HTMLCanvasElement>(null)
  const qr = useRef<HTMLCanvasElement>(null)
  const printCanvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ target: 'qr' | 'header' | 'art' | 'footer' | 'logo'; id: number; dx: number; dy: number } | null>(null)
  const heading = title ?? name
  const occasion = label ?? kind

  function loadImageFile(file: File | undefined, setTarget: (img: HTMLImageElement | null) => void) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => setTarget(img)
      img.src = String(reader.result || '')
    }
    reader.readAsDataURL(file)
  }

  useEffect(() => {
    const c = canvas.current!.getContext('2d')!
    try {
      localStorage.setItem(
        storeKey,
        JSON.stringify({ title, label, theme, borderStyle, caption, size, pos, headerY, artY, footerY, script, showLabel, showArt, note, custom })
      )
    } catch { /* private browsing */ }

    const [, background, text, accent] = themes[clamp(theme, 0, themes.length - 1)]
    const paper = custom || background
    const weights = [0.2126, 0.7152, 0.0722]
    const light = weights.reduce((sum, w, i) => {
      const channel = parseInt(paper.slice(1 + i * 2, 3 + i * 2), 16) / 255
      return sum + w * (channel < .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
    }, 0)
    const ink = custom ? (light > .18 ? '#10091a' : '#ffffff') : text

    c.fillStyle = paper
    c.fillRect(0, 0, 1600, 2400)
    if (bgImg) {
      const scale = Math.max(1600 / bgImg.width, 2400 / bgImg.height)
      const dw = bgImg.width * scale
      const dh = bgImg.height * scale
      c.drawImage(bgImg, (1600 - dw) / 2, (2400 - dh) / 2, dw, dh)
    }
    c.strokeStyle = accent
    c.lineWidth = 4
    c.strokeRect(46, 46, 1508, 2308)
    c.lineWidth = 2
    c.strokeRect(63, 63, 1474, 2274)

    const [bKey, , p1, p2, leaf] = borders[clamp(borderStyle, 0, borders.length - 1)]
    if (borderImg) {
      // Clip custom border PNG strictly to the outer border band so it never covers the inside background
      c.save()
      c.beginPath()
      c.rect(0, 0, 1600, 2400)
      c.rect(200, 200, 1200, 2000)
      c.clip('evenodd')
      c.drawImage(borderImg, 0, 0, 1600, 2400)
      c.restore()
    } else if (bKey !== 'none') {
      if (bKey === 'mist') {
        for (const [wx, wy] of [[120, 1180], [1480, 1180], [140, 1980], [1460, 1980]]) {
          const wg = c.createRadialGradient(wx, wy, 20, wx, wy, 320)
          wg.addColorStop(0, p1 + '44')
          wg.addColorStop(1, p1 + '00')
          c.fillStyle = wg
          c.beginPath()
          c.arc(wx, wy, 320, 0, Math.PI * 2)
          c.fill()
        }
      }
      drawFloralCorner(c, 58, 58, 1, 1, p1, p2, leaf)
      drawFloralCorner(c, 1542, 58, -1, 1, p1, p2, leaf)
      drawFloralCorner(c, 58, 2342, 1.35, -1.35, p1, p2, leaf)
      drawFloralCorner(c, 1542, 2342, -1.35, -1.35, p1, p2, leaf)
    }

    c.textAlign = 'center'
    c.textBaseline = 'middle'
    function line(str: string, y: number, px: number, font: string) {
      c.fillStyle = ink
      c.font = px + 'px ' + font
      c.fillText(str.trim(), 800, y, 1340)
    }
    function ornament(y: number) {
      c.fillStyle = accent
      c.fillRect(520, y, 240, 3)
      c.fillRect(840, y, 240, 3)
      c.save()
      c.translate(800, y)
      c.rotate(Math.PI / 4)
      c.fillRect(-14, -14, 28, 28)
      c.restore()
    }

    if (showLabel) line(occasion.toUpperCase(), headerY - 95, 42, 'Arial, sans-serif')
    line(heading, headerY + (showLabel ? 45 : 0), script ? 176 : 138, script ? 'Allura, cursive' : 'Georgia, serif')
    ornament(headerY + 185)

    if (link && qr.current) {
      const x = Math.round(pos.x - size / 2)
      const y = Math.round(pos.y - size / 2)
      c.fillStyle = '#FFFFFF'
      c.fillRect(x - 18, y - 18, size + 36, size + 36)
      c.strokeStyle = accent
      c.lineWidth = 5
      c.strokeRect(x - 18, y - 18, size + 36, size + 36)
      c.imageSmoothingEnabled = false
      c.drawImage(qr.current, x, y, size, size)
    } else {
      line('Waiting for a public event link', pos.y, 54, 'Georgia, serif')
    }

    if (showArt) {
      if (occasionImg) {
        const r = 108
        c.save()
        c.beginPath()
        c.arc(800, artY, r + 10, 0, Math.PI * 2)
        c.strokeStyle = accent
        c.lineWidth = 5
        c.stroke()
        c.beginPath()
        c.arc(800, artY, r, 0, Math.PI * 2)
        c.clip()
        c.drawImage(occasionImg, 800 - r, artY - r, r * 2, r * 2)
        c.restore()
      } else {
        drawOccasionArt(c, occasion, artY, accent, ink)
      }
    }
    if (logoImg) {
      const ratio = logoImg.width / Math.max(1, logoImg.height)
      const lw = ratio >= 1 ? logoSize : logoSize * ratio
      const lh = ratio >= 1 ? logoSize / ratio : logoSize
      c.drawImage(logoImg, logoPos.x - lw / 2, logoPos.y - lh / 2, lw, lh)
    }
    ornament(footerY - 120)
    line(caption, footerY, 88, 'Georgia, serif')
    line(note || 'S N A P S P H E R E', footerY + 145, note ? 48 : 34, 'Arial, sans-serif')
  }, [heading, occasion, caption, theme, borderStyle, pos, headerY, artY, footerY, size, link, note, script, showLabel, showArt, custom, bgImg, borderImg, logoImg, logoPos, logoSize, occasionImg])

  function resize(delta: number) {
    const next = clamp(size + delta, 480, 1120)
    setSize(next)
    setPos(constrainQr(pos.x, pos.y, next))
  }

  function resetLayout() {
    setSize(760)
    setPos(defaultLayout.qrPos)
    setHeaderY(defaultLayout.headerY)
    setArtY(defaultLayout.artY)
    setFooterY(defaultLayout.footerY)
  }

  function download() {
    const a = document.createElement('a')
    a.download = 'SnapSphere-' + (new URL(link!).searchParams.get('e') || new URL(link!).pathname.slice(3)) + '.png'
    a.href = canvas.current!.toDataURL('image/png')
    a.click()
  }

  function print() {
    printCanvas.current!.getContext('2d')!.drawImage(canvas.current!, 0, 0)
    document.body.classList.add('ss-printing-poster')
    try { window.print() }
    finally { document.body.classList.remove('ss-printing-poster') }
  }

  return <section aria-label="Banner studio" className="ss-studio">
    <style>{`
      .ss-studio{display:flex;flex-wrap:wrap;gap:24px;background:#f8f5ef;color:#241238;padding:clamp(12px,3vw,32px);border-radius:22px;align-items:center;font:15px/1.45 "DM Sans",sans-serif}
      .ss-preview{flex:1 1 300px;min-width:0}
      .ss-sheet{position:relative;width:min(100%,410px);margin:auto;box-shadow:0 12px 32px #24123824}
      .ss-sheet canvas{display:block;width:100%;height:auto}
      .ss-studio button{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:10px;border-radius:10px;border:1px solid #c9bbd8;cursor:pointer;background:white;color:#241238;font-weight:600}
      .ss-studio button:disabled{opacity:.48;cursor:default}
      .ss-studio button:focus-visible,.ss-studio button:enabled:hover,.ss-studio button[aria-pressed=true]{outline:2px solid #513078;outline-offset:2px}
      .ss-sheet button{position:absolute;background:transparent;border:0;padding:0;touch-action:none;cursor:grab}
      .ss-sheet button:active{cursor:grabbing}
      .ss-sheet button:enabled:hover,.ss-sheet button:focus-visible{outline:3px dashed #c8a45d}
      .ss-controls{flex:1 1 300px;min-width:0;display:grid;gap:14px}
      .ss-controls label,.ss-controls legend{font-weight:600;font-size:14px}
      .ss-controls input{display:block;width:100%;margin-top:5px;background:white;border:1px solid #c9bbd8;border-radius:10px;padding:10px;font-size:16px;font-weight:400;color:#241238}
      .ss-controls input[type=file]{display:none}
      .ss-upload-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:11px 16px;border-radius:10px;min-height:46px;background:#321948;color:#fff;cursor:pointer;font-weight:600;flex:1 1 140px}
      .ss-upload-btn:hover{background:#513078}
      .ss-art-halo{position:absolute;left:50%;transform:translate(-50%,-50%);width:15%;aspect-ratio:1;border-radius:999px;border:2px solid #c8a45d99;pointer-events:none;animation:ss-pulse 2.8s ease-in-out infinite}
      @keyframes ss-pulse{0%,100%{transform:translate(-50%,-50%) scale(1);opacity:.75}50%{transform:translate(-50%,-50%) scale(1.08);opacity:.2}}
      .ss-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .ss-row button{flex:auto}
      .ss-row svg{width:18px;height:18px}
      .ss-row button.ss-save{background:#513078;color:white}
      .ss-print-sheet{display:none}
      @media print{
        body.ss-printing-poster > :not(.ss-print-sheet){display:none!important}
        body.ss-printing-poster .ss-print-sheet{display:block!important;width:100%;height:98vh;object-fit:contain}
      }
    `}</style>
    {link && <div hidden><QRCodeCanvas ref={qr} value={link} size={1200} marginSize={4} level="M" fgColor="#241238" /></div>}
    <div className="ss-preview">
      <div className="ss-sheet">
        <canvas ref={canvas} width={1600} height={2400} aria-label={heading + ' banner preview'} />
        {/* Draggable Header Block */}
        <button type="button" aria-label="Drag event names vertically"
          style={{ left: '10%', top: ((headerY - 140) / 24) + '%', width: '80%', height: '14%' }}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            drag.current = { target: 'header', id: e.pointerId, dx: 0, dy: headerY - ((e.clientY - r.top) * 2400) / r.height }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => {
            const d = drag.current
            if (!d || d.id !== e.pointerId || d.target !== 'header') return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            setHeaderY(clamp(((e.clientY - r.top) * 2400) / r.height + d.dy, 220, 2000))
          }}
          onLostPointerCapture={() => { drag.current = null }} />

        {/* Draggable QR Block */}
        {link && <button type="button" aria-label="Move QR with drag or arrow keys; Enter to center"
          style={{ left: (pos.x - size / 2) / 16 + '%', top: (pos.y - size / 2) / 24 + '%', width: size / 16 + '%', height: size / 24 + '%' }}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            drag.current = { target: 'qr', id: e.pointerId, dx: pos.x - (e.clientX - r.left) * 1600 / r.width, dy: pos.y - (e.clientY - r.top) * 2400 / r.height }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => {
            const d = drag.current
            if (!d || d.id !== e.pointerId || d.target !== 'qr') return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            setPos(constrainQr((e.clientX - r.left) * 1600 / r.width + d.dx, (e.clientY - r.top) * 2400 / r.height + d.dy, size))
          }}
          onLostPointerCapture={() => { drag.current = null }}
          onKeyDown={e => {
            const moves: Record<string, number[]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }
            const step = moves[e.key]
            if (!step) return
            e.preventDefault()
            setPos(constrainQr(pos.x + step[0], pos.y + step[1], size))
          }}
          onClick={e => { if (e.detail === 0) setPos(defaultLayout.qrPos) }} />}

        {/* Animated Occasion Image Halo + Draggable Handle */}
        {showArt && <div className="ss-art-halo" style={{ top: (artY / 24) + '%' }} aria-hidden="true" />}
        {showArt && <button type="button" aria-label="Drag occasion image vertically"
          style={{ left: '38%', top: ((artY - 115) / 24) + '%', width: '24%', height: '10%' }}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            drag.current = { target: 'art', id: e.pointerId, dx: 0, dy: artY - ((e.clientY - r.top) * 2400) / r.height }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => {
            const d = drag.current
            if (!d || d.id !== e.pointerId || d.target !== 'art') return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            setArtY(clamp(((e.clientY - r.top) * 2400) / r.height + d.dy, 220, 2200))
          }}
          onLostPointerCapture={() => { drag.current = null }} />}

        {/* Draggable Custom Logo / Sticker */}
        {logoImg && <button type="button" aria-label="Drag custom logo"
          style={{ left: (logoPos.x - logoSize / 2) / 16 + '%', top: (logoPos.y - logoSize / 2) / 24 + '%', width: logoSize / 16 + '%', height: logoSize / 24 + '%' }}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            drag.current = { target: 'logo', id: e.pointerId, dx: logoPos.x - ((e.clientX - r.left) * 1600) / r.width, dy: logoPos.y - ((e.clientY - r.top) * 2400) / r.height }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => {
            const d = drag.current
            if (!d || d.id !== e.pointerId || d.target !== 'logo') return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            setLogoPos({
              x: clamp(((e.clientX - r.left) * 1600) / r.width + d.dx, 140, 1460),
              y: clamp(((e.clientY - r.top) * 2400) / r.height + d.dy, 140, 2260),
            })
          }}
          onLostPointerCapture={() => { drag.current = null }} />}

        {/* Draggable Scan Message / Footer Block */}
        <button type="button" aria-label="Drag scan message vertically"
          style={{ left: '10%', top: ((footerY - 120) / 24) + '%', width: '80%', height: '14%' }}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            drag.current = { target: 'footer', id: e.pointerId, dx: 0, dy: footerY - ((e.clientY - r.top) * 2400) / r.height }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => {
            const d = drag.current
            if (!d || d.id !== e.pointerId || d.target !== 'footer') return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            setFooterY(clamp(((e.clientY - r.top) * 2400) / r.height + d.dy, 260, 2200))
          }}
          onLostPointerCapture={() => { drag.current = null }} />
      </div>
    </div>
    <div className="ss-controls">
      <h2 className="font-serif text-3xl">Banner studio</h2>
      <label>Names or event title<input maxLength={70} value={heading} onChange={e => setTitle(e.target.value)} /></label>
      <label>Occasion<input maxLength={48} value={occasion} onChange={e => setLabel(e.target.value)} /></label>
      <label>Scan message<input maxLength={60} value={caption} onChange={e => setCaption(e.target.value)} /></label>
      <details><summary>Personalize text, image &amp; background</summary>
        <div className="ss-row">
          <button type="button" onClick={() => setShowLabel(!showLabel)}>{showLabel ? '− Hide occasion' : '+ Show occasion'}</button>
          <button type="button" onClick={() => setShowArt(!showArt)}>{showArt ? '− Hide occasion image' : '+ Show occasion image'}</button>
          <button type="button" onClick={() => setScript(!script)}>{script ? 'Classic lettering' : 'Handwriting'}</button>
        </div>
        <label>Venue, date or note<input maxLength={58} value={note} onChange={e => setNote(e.target.value)} /></label>
        <label>Custom background<input type="color" style={{ height: 48 }} value={custom || themes[theme][1]} onChange={e => setCustom(e.target.value)} /></label>
      </details>
      <details><summary>Upload custom background, border PNG &amp; logo</summary>
        <div className="ss-row" style={{ marginTop: 10 }}>
          <label className="ss-upload-btn"><ImagePlus /> Upload background<input type="file" accept="image/*" onChange={e => { loadImageFile(e.target.files?.[0], setBgImg); e.target.value = '' }} /></label>
          {bgImg && <button type="button" aria-label="Clear background" onClick={() => setBgImg(null)}><X /></button>}
          <label className="ss-upload-btn"><ImagePlus /> Upload border PNG<input type="file" accept="image/png,image/webp" onChange={e => { loadImageFile(e.target.files?.[0], setBorderImg); e.target.value = '' }} /></label>
          {borderImg && <button type="button" aria-label="Clear border" onClick={() => setBorderImg(null)}><X /></button>}
        </div>
        <div className="ss-row" style={{ marginTop: 10 }}>
          <label className="ss-upload-btn"><ImagePlus /> Upload logo / sticker<input type="file" accept="image/*" onChange={e => { loadImageFile(e.target.files?.[0], setLogoImg); e.target.value = '' }} /></label>
          {logoImg && <>
            <button type="button" aria-label="Shrink logo" onClick={() => setLogoSize(s => clamp(s - 30, 100, 560))}><Minus /></button>
            <button type="button" aria-label="Enlarge logo" onClick={() => setLogoSize(s => clamp(s + 30, 100, 560))}><Plus /></button>
            <button type="button" aria-label="Clear logo" onClick={() => setLogoImg(null)}><X /></button>
          </>}
        </div>
        <div className="ss-row" style={{ marginTop: 10 }}>
          <label className="ss-upload-btn"><ImagePlus /> Upload occasion art<input type="file" accept="image/*" onChange={e => { loadImageFile(e.target.files?.[0], setOccasionImg); e.target.value = '' }} /></label>
          {occasionImg && <button type="button" aria-label="Clear occasion image" onClick={() => setOccasionImg(null)}><X /></button>}
        </div>
      </details>
      <fieldset>
        <legend className="mb-2">Color &amp; floral theme</legend>
        <div className="ss-row">{themes.map(([text, bg, color], i) =>
          <button type="button" key={text} style={{ background: bg, color }} aria-pressed={theme === i} onClick={() => { setTheme(i); setCustom('') }}>{text}</button>
        )}</div>
      </fieldset>
      <fieldset>
        <legend className="mb-2">Floral border</legend>
        <div className="ss-row">{borders.map(([id, bLabel], i) =>
          <button type="button" key={id} aria-pressed={borderStyle === i} onClick={() => setBorderStyle(i)}>{bLabel}</button>
        )}</div>
      </fieldset>
      {link ? <>
        <p>Drag any element (names, QR, art, or scan text) directly on the preview to rearrange.</p>
        <div className="ss-row">
          <button type="button" aria-label="Decrease QR size" disabled={size === 480} onClick={() => resize(-80)}><Minus /></button>
          <output>QR {Math.round(size / 7.6)}%</output>
          <button type="button" aria-label="Increase QR size" disabled={size === 1120} onClick={() => resize(80)}><Plus /></button>
          <button type="button" onClick={() => setPos(defaultLayout.qrPos)}><Scan /> Center</button>
          <button type="button" onClick={resetLayout}><RotateCcw /> Reset</button>
        </div>
      </> : <p role="alert">A public HTTPS event link ending in /e/your-event is required to generate the QR code.</p>}
      <div className="ss-row">
        <button type="button" disabled={!link} onClick={print}><Printer /> Print</button>
        <button type="button" disabled={!link} className="ss-save" onClick={download}><Download /> Download PNG</button>
      </div>
    </div>
    {typeof document !== 'undefined' && createPortal(<canvas className="ss-print-sheet" ref={printCanvas} width={1600} height={2400} />, document.body)}
  </section>
}
