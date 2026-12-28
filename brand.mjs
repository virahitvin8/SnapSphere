import fs from 'node:fs'
import sharp from './packaging/node_modules/sharp/lib/index.js'

const out = 'frontend/public/'

// 6-blade gold segmented aperture surrounding a bold central gold S + tilted orbital ring + 4-point sparkle
const blades = Array.from({ length: 6 }, (_, i) => {
  const angle = i * 60 - 15
  return `<path transform="rotate(${angle} 256 256)" fill="#D4A84E" d="M214 96 A164 164 0 0 1 356 128 C326 154 294 176 266 190 C286 156 270 118 214 96 Z"/>`
}).join('\n')

const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" role="img" aria-label="SnapSphere">
<defs>
  <radialGradient id="plum" cx="50%" cy="42%" r="70%">
    <stop offset="0%" stop-color="#31104F"/>
    <stop offset="100%" stop-color="#1E0833"/>
  </radialGradient>
  <linearGradient id="gold" x1="0%" y1="0%" x2="100%" y2="100%">
    <stop offset="0%" stop-color="#E6BF6B"/>
    <stop offset="55%" stop-color="#D4A84E"/>
    <stop offset="100%" stop-color="#B98A35"/>
  </linearGradient>
</defs>
<rect width="512" height="512" rx="112" fill="url(#plum)"/>
<!-- Back arc of tilted orbital ring (tucked behind blades) -->
<path d="M98 338 C66 296 108 232 186 190" fill="none" stroke="url(#gold)" stroke-width="10" stroke-linecap="round" opacity="0.92"/>
<!-- Segmented 6-blade aperture ring -->
<g fill="url(#gold)">
${blades}
</g>
<!-- Dark plum moat separating blades from central S -->
<circle cx="256" cy="256" r="88" fill="url(#plum)"/>
<!-- Bold central S mark -->
<path d="M294 206 C276 184 220 184 218 222 C216 258 296 246 296 286 C296 322 238 328 214 302" fill="none" stroke="url(#gold)" stroke-width="28" stroke-linecap="round"/>
<!-- Front sweeping arc of tilted orbital ring -->
<path d="M98 338 C140 384 282 346 376 268 C438 216 452 162 418 134" fill="none" stroke="#1E0833" stroke-width="20" stroke-linecap="round"/>
<path d="M98 338 C140 384 282 346 376 268 C438 216 452 162 418 134" fill="none" stroke="url(#gold)" stroke-width="10" stroke-linecap="round"/>
<!-- 4-point sparkle star on upper-right orbit -->
<path fill="#E6BF6B" d="M408 86 Q412 122 448 126 Q412 130 408 166 Q404 130 368 126 Q404 122 408 86 Z"/>
</svg>`

fs.writeFileSync(out + 'icon.svg', icon)
fs.writeFileSync(out + 'brand/snapsphere-icon.svg', icon)
fs.writeFileSync('packaging/assets/snapsphere-logo.svg', icon)

for (const size of [192, 512, 1024]) {
  await sharp(Buffer.from(icon), { density: 288 })
    .resize(size, size)
    .png()
    .toFile(`${out}icon-${size}.png`)
}
await sharp(Buffer.from(icon), { density: 288 })
  .resize(180, 180)
  .png()
  .toFile(`${out}apple-touch-icon.png`)
await sharp(Buffer.from(icon), { density: 288 })
  .resize(1024, 1024)
  .png()
  .toFile('packaging/assets/snapsphere-logo.png')

// Minimal single-image PNG-in-ICO container (valid 32x32 favicon.ico & packaging .ico)
function writeIco(pngBuf, dest) {
  const header = Buffer.alloc(22)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // ICO type
  header.writeUInt16LE(1, 4) // 1 image
  header.writeUInt8(32, 6) // width
  header.writeUInt8(32, 7) // height
  header.writeUInt8(0, 8)
  header.writeUInt8(0, 9)
  header.writeUInt16LE(1, 10)
  header.writeUInt16LE(32, 12)
  header.writeUInt32LE(pngBuf.length, 14)
  header.writeUInt32LE(22, 18)
  fs.writeFileSync(dest, Buffer.concat([header, pngBuf]))
}
const icoPng = await sharp(Buffer.from(icon), { density: 288 }).resize(32, 32).png().toBuffer()
writeIco(icoPng, out + 'favicon.ico')
const pkgIcoPng = await sharp(Buffer.from(icon), { density: 288 }).resize(256, 256).png().toBuffer()
const pkgHeader = Buffer.alloc(22)
pkgHeader.writeUInt16LE(0, 0)
pkgHeader.writeUInt16LE(1, 2)
pkgHeader.writeUInt16LE(1, 4)
pkgHeader.writeUInt8(0, 6) // 256
pkgHeader.writeUInt8(0, 7) // 256
pkgHeader.writeUInt16LE(1, 10)
pkgHeader.writeUInt16LE(32, 12)
pkgHeader.writeUInt32LE(pkgIcoPng.length, 14)
pkgHeader.writeUInt32LE(22, 18)
fs.writeFileSync('packaging/assets/snapsphere-logo.ico', Buffer.concat([pkgHeader, pkgIcoPng]))

const logo = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="360" viewBox="0 0 1200 360" role="img" aria-label="SnapSphere — Scan, view, download">
<rect width="1200" height="360" rx="32" fill="#240B3B"/>
<g transform="translate(56 44) scale(.53125)">${icon.slice(icon.indexOf('<defs>'), -6).replace(/<rect[^>]*\/>/, '').replace(/url\(#plum\)/g, '#240B3B')}</g>
<text x="366" y="205" fill="#F8F5EF" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="136" letter-spacing="-3">SnapSphere</text>
<text x="372" y="264" fill="#D4A84E" font-family="Arial, sans-serif" font-size="26" letter-spacing="10">SCAN · VIEW · DOWNLOAD</text>
</svg>`
fs.writeFileSync(out + 'brand/snapsphere-logo.svg', logo)
await sharp(Buffer.from(logo), { density: 144 }).png().toFile(out + 'brand/snapsphere-logo.png')

const file = 'packaging/connect.html'
fs.writeFileSync(
  file,
  fs.readFileSync(file, 'utf8').replace(/<svg[\s\S]*?<\/svg>/, icon.replace('width="512" height="512"', 'width="86" height="86"')),
)
console.log('Generated all SnapSphere logo assets.')
