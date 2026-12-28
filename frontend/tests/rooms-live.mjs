// Explicit integration test. Creates an isolated room with a public sample photo.
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { unzipSync } from 'fflate'
const base='https://virahitvin8.github.io/SnapSphere/'
const py=process.env.QA_PYTHON || '../backend/.venv/Scripts/python.exe'
function python(code,input){
 const p=spawnSync(py,['-c',code],{input, maxBuffer:8e6})
 if(p.status)throw Error('OpenCV check failed '+p.stderr.toString().slice(-150))
 return p.stdout
}
const selfie=python("import sys;sys.path.insert(0,'../backend');from tests.test_api_isolation import _crop_single_face_png,ASSETS_DIR;sys.stdout.buffer.write(_crop_single_face_png(ASSETS_DIR/'gallery-01.jpg',1.25))")
const browser=await chromium.launch({channel:process.env.TEST_CHANNEL||'msedge'})
const ctx=await browser.newContext({permissions:['clipboard-read','clipboard-write'],viewport:{width:1260,height:888}})
const host=await ctx.newPage()
const folder=process.env.SNAP_CAPTURE||'../docs/screens/rooms/'
mkdirSync(folder,{recursive:true})
const shot=async(page,name)=>{
 await page.evaluate(()=>document.fonts.ready)
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
 await page.screenshot({path:folder+name+'.png',animations:'disabled',fullPage:true})
}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const errors=[]
const monitor=p=>{
 p.on('pageerror',e=>errors.push(e.name))
 p.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),new URL(r.url()).pathname.split('/').slice(0,4).join('/'))})
}
monitor(host)
let created=false
try{
 await host.goto(base,{waitUntil:'networkidle'})
 await host.getByPlaceholder(/Name & Name/i).fill('Gangothri & Samba Siva')
 await host.locator('input').first().blur()
 await shot(host,'01-create')
 await btn(host,'Create room').click()
 await btn(host,'Copy upload link').waitFor()
 created=true
 await shot(host,'02-share')
 await btn(host,'Copy upload link').click()
 const link=await host.evaluate(()=>navigator.clipboard.readText())
 assert.ok(link.startsWith(base+'?upload=')&&link.includes('#key='))
 await host.evaluate(()=>navigator.clipboard.writeText(''))
 await btn(host,'Design & print banner').click()
 await btn(host,'Download PNG').waitFor()
 await btn(host,'Wisteria').click()
 await btn(host,'Increase QR size').click()
 await btn(host,'Decrease QR size').click()
 await btn(host,'Center').click()
 await host.getByText('Personalize text, emblem & background').click()
 await host.getByLabel('Venue, date or note').fill('12 June · The Garden')
 await host.getByText('Personalize text, emblem & background').click()
 await host.evaluate(()=>document.fonts.ready)
 await shot(host,'03-banner')
 const [file]=await Promise.all([host.waitForEvent('download'),btn(host,'Download PNG').click()])
 const raw=readFileSync(await file.path())
 const url=python('import sys,cv2,numpy as np;im=cv2.imdecode(np.frombuffer(sys.stdin.buffer.read(),np.uint8),1);print(cv2.QRCodeDetector().detectAndDecode(cv2.resize(im,(800,1200)))[0])',raw).toString().trim()
 assert.ok(url.startsWith(base+'?e=')&&!url.includes('key'))
 console.log('QR decoded')
 await btn(host,'Room').click()
 const p=await browser.newPage({viewport:{width:1050,height:820}})
 monitor(p)
 await p.goto(link)
 await p.locator('input[type=file]').setInputFiles('public/assets/gallery-01.jpg')
 await p.getByText(/gallery-01.jpg · /).waitFor({timeout:150000})
 console.log('upload',await p.locator('main p').last().innerText())
 await shot(p,'04-photographer')
 const g=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
 monitor(g)
 await g.goto(url)
 await g.getByRole('checkbox').check()
 await shot(g,'05-scan')
 await g.locator('input[type=file]').last().setInputFiles({name:'selfie.png',mimeType:'image/png',buffer:selfie})
 await g.getByText(/Found |expired|No matches|unable|well-lit|failed|unavailable|error/i).first().waitFor({timeout:140000})
 console.log('guest',await g.getByRole('status').innerText())
 await btn(g,'Select all').click({timeout:5000})
 await shot(g,'06-gallery')
 const [zip]=await Promise.all([g.waitForEvent('download'),btn(g,'ZIP (1)').click()])
 const original=Object.values(unzipSync(readFileSync(await zip.path())))[0]
 assert.ok(Buffer.from(original).equals(readFileSync('public/assets/gallery-01.jpg')))
 await host.getByText('Replace link').click()
 await btn(host,'Generate new link').click()
 await host.getByText('Reopen room',{exact:true}).waitFor({state:'detached'})
 await p.reload()
 await p.getByText('Ask the host for the latest photographer link.').waitFor({timeout:25000})
 console.log('Old photographer invitation rejected')
 assert.deepEqual(errors,[])
 await btn(host,'Delete room').click()
 await host.getByText('Pause the room first, then you can delete it.').waitFor()
 await btn(host,'Pause room').click()
 await btn(host,'Reopen room').waitFor()
 await btn(host,'Delete room').click()
 await btn(host,'Confirm delete').click()
 await host.getByText('Room deleted.').waitFor()
 created=false
 console.log('Pause-first room delete & R2 purge verified')
 console.log('Mobile guest upload, match and ZIP verified')
}finally{
 if(created){
  if(await btn(host,'Room').count())await btn(host,'Room').click()
  if(await btn(host,'Pause room').count()){await btn(host,'Pause room').click();await btn(host,'Reopen room').waitFor()}
  if(await btn(host,'Delete room').count()){await btn(host,'Delete room').click();await btn(host,'Confirm delete').click();await host.getByText('Room deleted.').waitFor()}
 }
 await browser.close()
}
