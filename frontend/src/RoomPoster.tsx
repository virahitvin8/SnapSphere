import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeCanvas } from 'qrcode.react'
import { Download, Minus, Plus, Printer, RotateCcw, Scan } from 'lucide-react'

type Props = { name: string; kind: string; url: string }
const themes = [
  ['Plum', '#241238', '#F8F5EF', '#C8A45D'],
  ['Ivory', '#F8F5EF', '#241238', '#C8A45D'],
  ['Lilac', '#E9E0F1', '#241238', '#8060A8'],
  ['Regal', '#513078', '#F8F5EF', '#C8A45D'],
  ['Wisteria', '#EFEAF6', '#241238', '#8A6BAE'],
  ['Rose', '#FAF0F2', '#4C3440', '#B58D99'],
  ['Haldi', '#FBF4DE', '#4B320E', '#D49B2A'],
] as const

const borders = [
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
  // Foliage sprigs
  const leaves: Array<[number, number, number, number, number]> = [
    [130, 48, 42, 14, -0.35],
    [195, 76, 36, 12, -0.2],
    [48, 136, 42, 14, 1.2],
    [78, 200, 36, 12, 1.35],
    [115, 115, 38, 13, 0.78],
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
  // Clustered blooms
  function bloom(bx: number, by: number, r: number, col: string) {
    c.save()
    c.translate(bx, by)
    c.fillStyle = col
    for (let i = 0; i < 6; i++) {
      c.rotate(Math.PI / 3)
      c.beginPath()
      c.ellipse(r * 0.55, 0, r * 0.52, r * 0.36, 0, 0, Math.PI * 2)
      c.fill()
    }
    c.fillStyle = '#E6BF6B'
    c.beginPath()
    c.arc(0, 0, r * 0.24, 0, Math.PI * 2)
    c.fill()
    c.restore()
  }
  bloom(76, 76, 44, petal1)
  bloom(148, 62, 28, petal2)
  bloom(62, 148, 28, petal2)
  c.restore()
}

function drawOccasionArt(c: CanvasRenderingContext2D, occasion: string, y: number, accent: string, ink: string) {
  const key = occasion.toLowerCase()
  c.save()
  c.translate(800, y)
  c.strokeStyle = accent
  c.fillStyle = accent
  c.lineWidth = 6
  if (/wedding|marriage|engagement|sangeet|reception/.test(key)) {
    // Interlocking rings + heart sparkle
    c.beginPath(); c.arc(-28, 0, 38, 0, Math.PI * 2); c.stroke()
    c.beginPath(); c.arc(28, 0, 38, 0, Math.PI * 2); c.stroke()
    c.fillStyle = ink
    c.beginPath(); c.arc(0, -48, 7, 0, Math.PI * 2); c.fill()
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

  const canvas = useRef<HTMLCanvasElement>(null)
  const qr = useRef<HTMLCanvasElement>(null)
  const printCanvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ target: 'qr' | 'header' | 'art' | 'footer'; id: number; dx: number; dy: number } | null>(null)
  const heading = title ?? name
  const occasion = label ?? kind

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
    c.strokeStyle = accent
    c.lineWidth = 4
    c.strokeRect(46, 46, 1508, 2308)
    c.lineWidth = 2
    c.strokeRect(63, 63, 1474, 2274)

    const [bKey, , p1, p2, leaf] = borders[clamp(borderStyle, 0, borders.length - 1)]
    if (bKey !== 'none') {
      drawFloralCorner(c, 58, 58, 1, 1, p1, p2, leaf)
      drawFloralCorner(c, 1542, 58, -1, 1, p1, p2, leaf)
      drawFloralCorner(c, 58, 2342, 1, -1, p1, p2, leaf)
      drawFloralCorner(c, 1542, 2342, -1, -1, p1, p2, leaf)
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

    if (showArt) drawOccasionArt(c, occasion, artY, accent, ink)
    ornament(footerY - 120)
    line(caption, footerY, 88, 'Georgia, serif')
    line(note || 'S N A P S P H E R E', footerY + 145, note ? 48 : 34, 'Arial, sans-serif')
  }, [heading, occasion, caption, theme, borderStyle, pos, headerY, artY, footerY, size, link, note, script, showLabel, showArt, custom])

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

        {/* Draggable Occasion Emblem */}
        {showArt && <button type="button" aria-label="Drag occasion emblem vertically"
          style={{ left: '35%', top: ((artY - 70) / 24) + '%', width: '30%', height: '6%' }}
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
      <details><summary>Personalize text, emblem &amp; background</summary>
        <div className="ss-row">
          <button type="button" onClick={() => setShowLabel(!showLabel)}>{showLabel ? '− Hide occasion' : '+ Show occasion'}</button>
          <button type="button" onClick={() => setShowArt(!showArt)}>{showArt ? '− Hide occasion art' : '+ Show occasion art'}</button>
          <button type="button" onClick={() => setScript(!script)}>{script ? 'Classic lettering' : 'Handwriting'}</button>
        </div>
        <label>Venue, date or note<input maxLength={58} value={note} onChange={e => setNote(e.target.value)} /></label>
        <label>Custom background<input type="color" style={{ height: 48 }} value={custom || themes[theme][1]} onChange={e => setCustom(e.target.value)} /></label>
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
