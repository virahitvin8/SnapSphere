import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeCanvas } from 'qrcode.react'
import { Download, Minus, Plus, Printer, Scan } from 'lucide-react'

type Props = { name: string; kind: string; url: string }
const themes = [
  ['Plum', '#241238', '#F8F5EF', '#C8A45D'],
  ['Ivory', '#F8F5EF', '#241238', '#C8A45D'],
  ['Lilac', '#E9E0F1', '#241238', '#8060A8'],
  ['Regal', '#513078', '#F8F5EF', '#C8A45D'],
]
const center = { x: 800, y: 1200 }
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
function constrain(x: number, y: number, size: number) {
  const pad = size / 2 + 100
  return { x: clamp(x, pad, 1600 - pad), y: clamp(y, pad + 480, 1920 - pad) }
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

export default function RoomPoster({ name, kind, url }: Props) {
  return <Studio key={url} name={name} kind={kind} url={url} />
}

function Studio({ name, kind, url }: Props) {
  const link = eventLink(url)
  const storeKey = 'ss.poster.'+url
  const [initial] = useState(()=>{
    try {return JSON.parse(localStorage.getItem(storeKey)||'{}')}catch{return {}}
  })
  const [title, setTitle] = useState<string>(initial.title ?? name)
  const [script, setScript] = useState<boolean>(initial.script ?? true)
  const [showLabel, setShowLabel] = useState<boolean>(initial.showLabel ?? true)
  const [note,setNote]=useState<string>(initial.note ?? '')
  const [custom,setCustom]=useState<string>(initial.custom ?? '')
  const [caption, setCaption] = useState<string>(initial.caption ?? 'Scan for your photos')
  const [label, setLabel] = useState<string>(initial.label ?? kind)
  const [theme, setTheme] = useState<number>(initial.theme ?? 0)
  const [size, setSize] = useState<number>(initial.size ?? 800)
  const [pos, setPos] = useState<typeof center>(initial.pos ?? center)
  const canvas = useRef<HTMLCanvasElement>(null)
  const qr = useRef<HTMLCanvasElement>(null)
  const printCanvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null)
  const heading = title ?? name
  const occasion = label ?? kind

  useEffect(() => {
    const c = canvas.current!.getContext('2d')!
    try {localStorage.setItem(storeKey,JSON.stringify({title,label,theme,caption,size,pos,script,showLabel,note,custom}))}catch{/* private browsing */}
    const [, background, text, accent] = themes[theme]
    const paper=custom||background
    const weights=[0.2126,0.7152,0.0722]
    const light=weights.reduce((sum,w,i)=>{const channel=parseInt(paper.slice(1+i*2,3+i*2),16)/255;return sum+w*(channel<.04045?channel/12.92:((channel+.055)/1.055)**2.4)},0)
    const ink=custom?(light>.18?'#10091a':'#ffffff'):text
    c.fillStyle = paper
    c.fillRect(0, 0, 1600, 2400)
    c.strokeStyle = accent
    c.lineWidth = 4
    c.strokeRect(46, 46, 1508, 2308)
    c.lineWidth = 2
    c.strokeRect(63, 63, 1474, 2274)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    function line(text: string, y: number, px: number, font: string) {
      c.fillStyle = ink
      c.font = px + 'px ' + font
      c.fillText(text.trim(), 800, y, 1340)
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
    if(showLabel)line(occasion.toUpperCase(), 160, 43, 'Arial, sans-serif')
    line(heading, showLabel?338:280, script?184:144, script?'Allura, cursive':'Georgia, serif')
    ornament(501)
    if (link && qr.current) {
      const x = Math.round(pos.x - size / 2)
      const y = Math.round(pos.y - size / 2)
      c.strokeStyle = accent
      c.lineWidth = 5
      c.strokeRect(x - 14, y - 14, size + 28, size + 28)
      c.imageSmoothingEnabled = false
      c.drawImage(qr.current, x, y, size, size)
    } else {
      line('Waiting for a public event link', 1200, 54, 'Georgia, serif')
    }
    ornament(1899)
    line(caption, 2050, 93, 'Georgia, serif')
    line(note || 'S N A P S P H E R E', 2240, note?50:36, 'Arial, sans-serif')
  }, [heading, occasion, caption, theme, pos, size, link, note, script, showLabel, custom])

  function resize(delta: number) {
    const next = clamp(size + delta, 480, 1120)
    setSize(next)
    setPos(constrain(pos.x, pos.y, next))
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
      .ss-controls{flex:1 1 300px;min-width:0;display:grid;gap:16px}
      .ss-controls label,.ss-controls legend{font-weight:600;font-size:14px}
      .ss-controls input{display:block;width:100%;margin-top:5px;background:white;border:1px solid #c9bbd8;border-radius:10px;padding:10px;font-size:16px;font-weight:400;color:#241238}
      .ss-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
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
        {link && <button type="button" aria-label="Move QR with arrow keys or press Enter to center"
          style={{ left: (pos.x-size/2)/16+'%', top: (pos.y-size/2)/24+'%', width:size/16+'%', height:size/24+'%' }}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            drag.current = { id:e.pointerId, dx:pos.x-(e.clientX-r.left)*1600/r.width, dy:pos.y-(e.clientY-r.top)*2400/r.height }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => {
            const d = drag.current
            if (!d || d.id !== e.pointerId) return
            const r = e.currentTarget.parentElement!.getBoundingClientRect()
            setPos(constrain((e.clientX-r.left)*1600/r.width+d.dx, (e.clientY-r.top)*2400/r.height+d.dy, size))
          }}
          onLostPointerCapture={() => { drag.current = null }}
          onKeyDown={e => {
            const moves: Record<string, number[]> = { ArrowLeft:[-20,0], ArrowRight:[20,0], ArrowUp:[0,-20], ArrowDown:[0,20] }
            const step = moves[e.key]
            if (!step) return
            e.preventDefault()
            setPos(constrain(pos.x+step[0], pos.y+step[1], size))
          }}
          onClick={e => { if (e.detail === 0) setPos(center) }} />}
      </div>
    </div>
    <div className="ss-controls">
      <h2 className="font-serif text-3xl">Banner studio</h2>
      <label>Names or event title<input maxLength={70} value={heading} onChange={e => setTitle(e.target.value)} /></label>
      <label>Occasion<input maxLength={48} value={occasion} onChange={e => setLabel(e.target.value)} /></label>
      <label>Scan message<input maxLength={60} value={caption} onChange={e => setCaption(e.target.value)} /></label>
      <details><summary>Personalize text & color</summary>
        <div className="ss-row">
          <button onClick={()=>setShowLabel(!showLabel)}>{showLabel?'− Hide occasion':'+ Add occasion'}</button>
          <button onClick={()=>setScript(!script)}>{script?'Classic lettering':'Handwriting'}</button>
        </div>
        <label>Venue, date or note<input maxLength={58} value={note} onChange={e=>setNote(e.target.value)}/></label>
        <label>Custom background<input type="color" style={{height:48}} value={custom||themes[theme][1]} onChange={e=>setCustom(e.target.value)}/></label>
      </details>
      <fieldset>
        <legend className="mb-2">Color theme</legend>
        <div className="ss-row">{themes.map(([text,bg,color], i) =>
          <button type="button" key={text} style={{background:bg,color}} aria-pressed={theme===i} onClick={() => {setTheme(i);setCustom('')}}>{text}</button>
        )}</div>
      </fieldset>
      {link ? <>
        <p>Drag the QR code or use the arrow keys to move it.</p>
        <div className="ss-row">
          <button type="button" aria-label="Decrease QR size" disabled={size===480} onClick={() => resize(-80)}><Minus /></button>
          <output>QR {size/8}%</output>
          <button type="button" aria-label="Increase QR size" disabled={size===1120} onClick={() => resize(80)}><Plus /></button>
          <button type="button" onClick={() => setPos(center)}><Scan /> Center</button>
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
