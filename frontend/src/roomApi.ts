import { faces } from './roomFaces'

const base = import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/,'')
const apikey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
const headers = {apikey,Authorization:'Bearer '+apikey}
export const root = 'https://virahitvin8.github.io/SnapSphere/'
export type Room = {id:string;name:string;kind:string;count:number;active:boolean}
export type Owned = Room & {key:string;invite:string}
export const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
export const token=()=>hex(crypto.getRandomValues(new Uint8Array(32)))
export async function rpc<T=Room>(op:string,data:Record<string,unknown>):Promise<T>{
 if(!base||!apikey)throw Error('Room service unavailable. Please try again later.')
 const r=await fetch(base+'/rest/v1/rpc/ss_room',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({op,data})})
 const result=await r.json()
 if(!r.ok)throw Error(result.code==='P0001'?result.message:'Room service unavailable. Please retry.')
 return result
}
const folder=base+'/storage/v1/object/'
const bucket='snap-rooms-v4/'
async function r2Url(op:'upload'|'download',path:string,ticket?:string):Promise<string|null>{
 if(!base||!apikey)return null
 try{
  const r=await fetch(base+'/functions/v1/r2-sign',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({op,path,ticket})})
  if(!r.ok)return null
  const data=await r.json()
  return typeof data?.url==='string'?data.url:null
 }catch{return null}
}
export async function purgeRoom(id:string,key:string){
 if(!base||!apikey)return
 try{
  await fetch(base+'/functions/v1/r2-sign',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({op:'purge',id,key})})
 }catch{}
}
export async function download(path:string,ticket:string){
 const signed=await r2Url('download',path,ticket)
 if(signed){
  try{
   const r2=await fetch(signed,{cache:'no-store'})
   if(r2.ok)return r2.blob()
  }catch{}
 }
 const r=await fetch(folder+'authenticated/'+bucket+path+'?v='+crypto.randomUUID(),{headers:{...headers,'x-snap-ticket':ticket},cache:'no-store'})
 if(!r.ok)throw Error('Access expired. Please take a new selfie.')
 return r.blob()
}
async function optimizePhoto(file:File):Promise<{blob:Blob;type:'image/jpeg'|'image/png';ext:'jpg'|'png'}>{
 if(file.size<=18*1024*1024){
  return {blob:file,type:file.type as 'image/jpeg'|'image/png',ext:file.type==='image/png'?'png':'jpg'}
 }
 const bmp=await createImageBitmap(file)
 try{
  const scale=Math.min(1,3840/Math.max(bmp.width,bmp.height))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(bmp.width*scale))
  canvas.height=Math.max(1,Math.round(bmp.height*scale))
  canvas.getContext('2d')!.drawImage(bmp,0,0,canvas.width,canvas.height)
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Photo optimization failed.')),'image/jpeg',.92))
  return {blob,type:'image/jpeg',ext:'jpg'}
 }finally{bmp.close()}
}
async function videoFaces(file:File){
 const video=document.createElement('video')
 video.muted=true
 video.playsInline=true
 video.preload='auto'
 const canvas=document.createElement('canvas')
 const ctx=canvas.getContext('2d')!
 function wait(type:string){return new Promise<void>((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('Video took too long to load.')),15000)
   video.addEventListener(type,()=>{clearTimeout(timeout);resolve()},{once:true})
   video.onerror=()=>{clearTimeout(timeout);reject(Error('Unsupported video format.'))}
 })}
 const url=URL.createObjectURL(file)
 try{
 const loaded=wait('loadeddata');video.src=url;await loaded
 const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight))
 canvas.width=video.videoWidth*scale;canvas.height=video.videoHeight*scale
 const vectors:number[][]=[]
 const frames=Math.min(20,Math.max(1,Math.ceil(video.duration/2)))
 for(let i=0;i<frames&&vectors.length<128;i++){
  const ready=wait('seeked');video.currentTime=video.duration*(i+0.5)/frames;await ready
  ctx.drawImage(video,0,0,canvas.width,canvas.height)
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Video frame unreadable.')),'image/jpeg',.95))
  vectors.push(...await faces(blob))
 }
 return vectors.slice(0,128)
 }finally{video.removeAttribute('src');URL.revokeObjectURL(url)}
}
export async function upload(file:File,id:string,key:string){
 const isVideo=file.type==='video/mp4'
 const isPhoto=file.type==='image/jpeg'||file.type==='image/png'
 if(!isVideo&&!isPhoto)throw Error('Choose a JPG, PNG or MP4 file.')
 const prepared=isVideo?{blob:file,type:'video/mp4' as const,ext:'mp4' as const}:await optimizePhoto(file)
 const hash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',await prepared.blob.arrayBuffer())))
 const asset=await rpc<{duplicate?:boolean;uploaded:boolean;path:string}>('begin',{id,key,hash,ext:prepared.ext})
 if(asset.duplicate)return 'Already uploaded'
 const vectors=isVideo?await videoFaces(file):await faces(prepared.blob)
 let stored=false
 if(!asset.uploaded){
  const signed=await r2Url('upload',asset.path)
  if(signed){
   try{
    const r2=await fetch(signed,{method:'PUT',headers:{'Content-Type':prepared.type},body:prepared.blob})
    if(r2.ok)stored=true
   }catch{}
  }
  if(!stored){
   if(prepared.blob.size>52428800)throw Error('File exceeds the 50 MB fallback limit. Configure R2 secrets/CORS for up to 5 GB uploads.')
   const res=await fetch(folder+bucket+asset.path,{method:'POST',headers:{...headers,'Content-Type':prepared.type,'cache-control':'no-store'},body:prepared.blob})
   if(!res.ok)throw Error('Could not upload. Check room access and storage capacity.')
  }
 }
 await rpc('finish',{id,key,path:asset.path,vectors,storage:stored?'r2':'supabase'})
 return vectors.length?'Ready':'Ready (no face indexed)'
}
