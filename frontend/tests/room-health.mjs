import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'

const site = new URL('https://virahitvin8.github.io/SnapSphere/')
const api = new URL(process.env.VITE_SUPABASE_URL)
const apikey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
assert.ok(apikey?.startsWith('sb_publishable_') && api.protocol === 'https:' && api.hostname.endsWith('.supabase.co'))

async function check(path, options = {}, status = 200) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(new URL(path,site),{...options,redirect:'error',signal:AbortSignal.timeout(15000)})
      assert.equal(r.status,status,String(path))
      console.log('OK',new URL(path,site).pathname,status)
      return r
    } catch (err) {
      if (attempt === 2) throw err
      await delay(4000)
    }
  }
}
const page = await (await check('./')).text()
assert.ok(page.includes('SnapSphere · Event rooms'))
const script = page.match(/src="(\/SnapSphere\/assets\/rooms-[\w-]+\.js)"/)?.[1]
assert.ok(script)
const manifest = await (await check('manifest.webmanifest')).json()
assert.equal(manifest.start_url,site.pathname)
for(const path of [script,'sw.js','icon-192.png','icon-512.png','models/face_detection_yunet_2023mar.onnx',
  'models/face_recognition_sface_2021dec.onnx','ort/ort-wasm-simd-threaded.wasm']){
  await check(path,{method:'HEAD'})
}
// An unknown room must be rejected. No real ids, uploads, stored selfies or host credentials.
const rejected = await check(new URL('/rest/v1/rpc/ss_room',api),{
  method:'POST',headers:{apikey,'Content-Type':'application/json'},
  body:JSON.stringify({op:'guest',data:{id:'00000000-0000-0000-0000-000000000000'}})
},400)
assert.equal((await rejected.json()).message,'Room not found.')
console.log('Guest isolation check passed')
