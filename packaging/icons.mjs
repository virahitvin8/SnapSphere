import sharp from 'sharp'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

async function render(file, size) {
  mkdirSync(dirname(file), { recursive: true })
  await sharp('../frontend/public/icon-1024.png').resize(size,size)
    .flatten({background:'#241238'}).png().toFile(file)
}
await render('resources/icon.png',512)
for (const [density,size] of Object.entries({mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192}))
  await render('resources/android/mipmap-'+density+'/icon.png', size)
const set = 'resources/Assets.xcassets/AppIcon.appiconset/'
await render(set+'icon.png',1024)
const info = {author:'xcode',version:1}
writeFileSync(set+'Contents.json',JSON.stringify({info,images:[
  {filename:'icon.png',idiom:'universal',platform:'ios',size:'1024x1024'}
]}))
writeFileSync('resources/Assets.xcassets/Contents.json', JSON.stringify({info}))
