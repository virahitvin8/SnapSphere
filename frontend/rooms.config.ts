import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import {copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
export default defineConfig({
 base:'/SnapSphere/',build:{outDir:'dist-rooms',rollupOptions:{input:'rooms.html',output:{inlineDynamicImports:true}}},
 plugins:[react(),{name:'room-assets',writeBundle(){
 const out='dist-rooms/'
 const html=readFileSync(out+'rooms.html','utf8')
 const version=createHash('sha256').update(html).digest('hex').slice(0,14)
 writeFileSync(out+'index.html',html)
 for(const p of ['privacy.html','terms.html','googlef3babdbe76351315.html']) copyFileSync('public/'+p,out+p)
 cpSync('../backend/models_cv',out+'models',{recursive:true})
 mkdirSync(out+'ort',{recursive:true})
 for(const ext of ['mjs','wasm']){
 const file='ort-wasm-simd-threaded.'+ext
 copyFileSync('node_modules/onnxruntime-web/dist/'+file,out+'ort/'+file)
 }
 const manifest=JSON.parse(readFileSync('public/manifest.webmanifest','utf8'))
 manifest.id=manifest.scope=manifest.start_url='/SnapSphere/'
 for(const icon of manifest.icons) icon.src='.'+icon.src
 writeFileSync(out+'manifest.webmanifest',JSON.stringify(manifest))
 writeFileSync(out+'sw.js',`// SnapSphere ${version}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url)
 if(url.origin!==self.location.origin || event.request.method!=='GET')return
 if(event.request.mode==='navigate')event.respondWith(fetch(event.request,{cache:'no-store'}))
 else if(/\\/(models|ort)\\//.test(url.pathname))event.respondWith((async()=>{
 const cache=await caches.open('ss-models-2023-ort122')
 const found=await cache.match(event.request)
 if(found)return found
 const response=await fetch(event.request)
 if(response.ok)await cache.put(event.request,response.clone()).catch(()=>{})
 return response
 })())
})`)
 }}]
})
