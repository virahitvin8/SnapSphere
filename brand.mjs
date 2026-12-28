import fs from 'node:fs'
import sharp from './packaging/node_modules/sharp/lib/index.js'
const out='frontend/public/'
const blades=['#FCE9BD','#E5B968','#CA8B43','#B98BCB','#E4C6F3','#FFF3D6'].map((fill,i)=>`<path transform="rotate(${i*60} 256 256)" fill="${fill}" stroke="#2B143F" stroke-width="5" d="M196.06 107.65 A160 160 0 0 1 354.51 129.92 L339.14 238.33 L282.27 175.16 Z"/>`).join('')
const icon=`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" role="img" aria-label="SnapSphere">
<defs><linearGradient id="field" x2=".9" y2="1"><stop stop-color="#513078"/><stop offset="1" stop-color="#190B2A"/></linearGradient></defs>
<rect width="512" height="512" rx="112" fill="url(#field)"/>
<g fill="none" stroke="#F0CF8B" stroke-width="10" stroke-linecap="round">
<path d="M63 144V94Q63 63 94 63H144 M368 449H418Q449 449 449 418V368"/>
<ellipse transform="rotate(-32 256 256)" cx="256" cy="256" rx="235" ry="83"/>
</g>
<circle cx="256" cy="256" r="172" fill="#2B143F"/>
${blades}
<circle cx="256" cy="256" r="85" fill="#2B143F"/>
<path d="M293 217C276 192 220 193 220 226C220 262 294 244 294 284C294 318 237 322 216 294" stroke="#FFF8E9" stroke-width="21" fill="none" stroke-linecap="round"/>
<path fill="#FFF1C5" stroke="#331A49" stroke-width="7" d="M417 46Q423 91 464 96Q423 102 417 147Q411 102 370 96Q411 91 417 46Z"/>
<circle cx="82" cy="400" r="17" fill="#F5CE88" stroke="#321944" stroke-width="6"/>
</svg>`
fs.writeFileSync(out+'icon.svg',icon)
fs.writeFileSync(out+'brand/snapsphere-icon.svg',icon)
for(const size of [192,512,1024]) await sharp(Buffer.from(icon),{density:288}).resize(size).png().toFile(out+'icon-'+size+'.png')
const logo=`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="320" viewBox="0 0 1200 320" role="img" aria-label="SnapSphere — Scan, view, download"><rect width="1200" height="320" rx="32" fill="#F8F5EF"/><g transform="translate(40 40) scale(.46875)">${icon.slice(icon.indexOf('<defs>'),-6)}</g>
<text x="326" y="183" fill="#241238" font-family="Georgia,serif" font-size="152" letter-spacing="-6">Snap<tspan fill="#67418E">Sphere</tspan></text>
<text x="336" y="245" fill="#513078" font-family="Arial,sans-serif" font-size="30" letter-spacing="9">SCAN · VIEW · DOWNLOAD</text></svg>`
fs.writeFileSync(out+'brand/snapsphere-logo.svg',logo)
await sharp(Buffer.from(logo),{density:144}).png().toFile(out+'brand/snapsphere-logo.png')
const file='packaging/connect.html'
fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace(/<svg[\s\S]*?<\/svg>/,icon.replace('width="512" height="512"','width="86" height="86"')))
