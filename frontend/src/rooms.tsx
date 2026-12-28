import {createRoot} from 'react-dom/client'
import {useEffect,useState,useRef} from 'react'
import { zipSync } from 'fflate'
import { faces } from './roomFaces'
import {QRCodeSVG} from 'qrcode.react'
import {ArrowUpRight,ArrowLeft,Camera,Check,Copy,Download,ImagePlus,Plus,Share2,ScanFace,RefreshCw,Trash2,Sparkles} from 'lucide-react'
import {AnimatePresence,motion} from 'motion/react'
import {faCameraRetro} from '@fortawesome/free-solid-svg-icons'
import icons from '@iconify-json/lucide/icons.json'
import {root,rpc,token,download,upload,purgeRoom,type Room,type Owned} from './roomApi'
import RoomPoster from './RoomPoster'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/newsreader'
import '@fontsource/allura'
import './rooms.css'

const params=new URLSearchParams(location.search)
const guest=params.get('e'), uploader=params.get('upload')
const mode=guest?'guest':uploader?'photo':'host'
const id=guest||uploader||''
const vault='snapsphere.host.v4'
const recovery=new URLSearchParams(location.hash.slice(1))
const own=recovery.get('host')
const queryKey=new URLSearchParams(location.hash.slice(1)).get('key')
if(uploader && queryKey){sessionStorage.setItem('upload:'+id,queryKey);history.replaceState(null,'',location.pathname+location.search)}
const uploadKey=sessionStorage.getItem('upload:'+id)||''
function saved():Owned[]{try{return JSON.parse(localStorage.getItem(vault)||'[]')}catch{return []}}
const error=(e:unknown)=>e instanceof Error?e.message:'Please try again.'
const update=()=>{if(document.visibilityState==='visible') navigator.serviceWorker?.getRegistration().then(reg=>reg?.update()).catch(()=>{})}
if(import.meta.env.PROD && 'serviceWorker' in navigator){
 const controlled=Boolean(navigator.serviceWorker.controller)
 if(controlled)navigator.serviceWorker.addEventListener('controllerchange',()=>{
  const notice=document.createElement('button')
  notice.className='ota';notice.textContent='Update ready · Open after saving'
  notice.onclick=()=>location.reload()
  document.body.appendChild(notice)
 },{once:true})
 navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>{})
 document.addEventListener('visibilitychange',update);window.addEventListener('online',update);setInterval(update,900000)
}
const events=['Conference','Wedding','Reception','Birthday','College Fest','Farewell','Corporate Gala','Engagement','Anniversary','Baby shower','Family gathering','Festival','Graduation','Memorial','Other']
const reelSlides=[
 {tag:'Conference',title:'Tech Summit 2026',stat:'142 photos · 9s match',img:'./assets/reel/conference.jpg'},
 {tag:'Wedding',title:'Stage & Candid',stat:'420 photos · 12s match',img:'./assets/reel/wedding.jpg'},
 {tag:'Reception',title:'Evening Gala',stat:'195 photos · 10s match',img:'./assets/reel/reception.jpg'},
 {tag:'Birthday',title:'Milestone Bash',stat:'86 photos · 8s match',img:'./assets/reel/birthday.jpg'},
 {tag:'College Fest',title:'Cultural Night',stat:'310 photos · 11s match',img:'./assets/reel/college-fest.jpg'},
 {tag:'Farewell',title:'Class of 2026',stat:'164 photos · 9s match',img:'./assets/reel/farewell.jpg'},
 {tag:'Corporate Gala',title:'Annual Awards',stat:'240 photos · 10s match',img:'./assets/reel/corporate-gala.jpg'},
 {tag:'Engagement',title:'Ring Ceremony',stat:'180 photos · 9s match',img:'./assets/reel/engagement.jpg'},
 {tag:'Anniversary',title:'Silver Jubilee',stat:'135 photos · 8s match',img:'./assets/reel/anniversary.jpg'},
 {tag:'Baby shower',title:'Welcome Little One',stat:'94 photos · 8s match',img:'./assets/reel/baby-shower.jpg'},
 {tag:'Family gathering',title:'Weekend Reunion',stat:'158 photos · 9s match',img:'./assets/reel/family-gathering.jpg'},
 {tag:'Festival',title:'Lights & Celebration',stat:'275 photos · 11s match',img:'./assets/reel/festival.jpg'},
 {tag:'Graduation',title:'Convocation Day',stat:'210 photos · 10s match',img:'./assets/reel/graduation.jpg'},
 {tag:'Memorial',title:'Tribute & Memories',stat:'72 photos · 7s match',img:'./assets/reel/memorial.jpg'},
 {tag:'Other',title:'Custom Event Room',stat:'120 photos · 8s match',img:'./assets/reel/other.jpg'}
]
function EventReel({customTitle}:{customTitle:string}){
 const [idx,setIdx]=useState(0)
 useEffect(()=>{const t=window.setInterval(()=>setIdx(i=>(i+1)%reelSlides.length),3400);return ()=>window.clearInterval(t)},[])
 const s=reelSlides[idx]
 return <aside aria-hidden="true">
  <div className="orbit"/>
  <AnimatePresence mode="wait">
   <motion.div key={s.tag} className="reel-card" initial={{opacity:0,y:16,rotate:-5}} animate={{opacity:1,y:0,rotate:-3}} exit={{opacity:0,y:-14,rotate:2}} transition={{duration:.42}}>
    <span className="reel-pill"><Sparkles size={13}/>{s.tag}</span>
    <img src={s.img} alt=""/>
    <div className="reel-meta"><strong>{customTitle||s.title}</strong><span>{s.stat}</span></div>
   </motion.div>
  </AnimatePresence>
  <svg className="spark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" dangerouslySetInnerHTML={{__html:icons.icons.sparkles.body}}/>
 </aside>
}
function Brand(){return <header><a className="brand" href="./"><img src="./icon.svg" alt="" width="42"/>SnapSphere</a><span>{mode==='host'?'Host studio':mode==='photo'?'Photographer':'Guest gallery'}</span></header>}
function CopyLink({href,name}:{href:string;name:string}){
 const [state,set]=useState('')
 return <div className="line"><button className="solid" onClick={async()=>{try{await navigator.clipboard.writeText(href);set('Copied');setTimeout(()=>set(''),2400)}catch{set('manual')}}}>{state==='Copied'?<Check/>:<Copy/>}{state==='Copied'?state:name}</button>
 {typeof navigator.share==='function'&&<button aria-label={'Share '+name} onClick={()=>navigator.share({title:'SnapSphere',url:href}).catch(()=>{})}><Share2/></button>}
 {state==='manual'&&<input readOnly value={href} onFocus={e=>e.target.select()}/>}</div>
}
function Host(){
 const [rooms,setRooms]=useState(saved)
 const [room,show]=useState<Owned>()
 const [name,setName]=useState(''),[kind,choose]=useState(events[0]),[custom,setCustom]=useState('')
 const [busy,setBusy]=useState(false),[notice,tell]=useState('')
 const [poster,edit]=useState(false)
 const [confirmDel,setConfirmDel]=useState(false)
 const save=(r:Owned)=>{
 const list=[r,...saved().filter(x=>x.id!==r.id)]
 show(r);setRooms(list);localStorage.setItem(vault,JSON.stringify(list))
 }
 async function run(job:()=>Promise<void>){setBusy(true);tell('');try{await job()}catch(e){tell(error(e))}finally{setBusy(false)}}
 const action=(op:string,r:Owned)=>run(async()=>{
 const invite=op==='renew'?token():r.invite
 const data=await rpc(op,{id:r.id,key:r.key,invite})
 setConfirmDel(false)
 save({...r,...data,invite})
 })
 async function removeRoom(r:Owned){
  if(r.active){tell('Pause the room first, then you can delete it.');return}
  if(!confirmDel){setConfirmDel(true);return}
  await run(async()=>{
   await purgeRoom(r.id,r.key)
   await rpc('delete',{id:r.id,key:r.key})
   const next=saved().filter(x=>x.id!==r.id)
   localStorage.setItem(vault,JSON.stringify(next))
   setRooms(next);setConfirmDel(false);show(undefined);tell('Room deleted.')
  })
 }
 useEffect(()=>{
 if(own && queryKey && recovery.get('invite')){
  history.replaceState(null,'',location.pathname)
  void run(async()=>{const active=await rpc('host',{id:own,key:queryKey})
   save({...active,key:queryKey,invite:recovery.get('invite')!})})
 }
 },[])
 const guestURL=root+'?e='+room?.id
 const uploadURL=root+'?upload='+room?.id+'#key='+room?.invite
 return <main>{notice&&<p className="warn" role="alert">{notice}</p>}
 {!room?<><section className="welcome">
 <form onSubmit={e=>{e.preventDefault();void run(async()=>{
 const key=token(),invite=token()
 const draft={name:name.trim(),kind:kind==='Other'?custom.trim():kind,key,invite}
 const result=await rpc('create',draft)
 save({...result,key,invite});setName('')
 })}}>
 <h1>One room.<br/><em>Every moment.</em></h1>
 <p>Create a private upload link for your photographer and a printable QR for guests.</p>
 <label>Event title or names<input required maxLength={70} placeholder="e.g. Event Title or Name &amp; Name" value={name} onChange={e=>setName(e.target.value)}/></label>
 <label>Occasion<select value={kind} onChange={e=>choose(e.target.value)}>{events.map(x=><option key={x}>{x}</option>)}</select></label>
 {kind==='Other'&&<label>Occasion name<input required maxLength={48} value={custom} onChange={e=>setCustom(e.target.value)}/></label>}
 <button className="solid primary" disabled={!name.trim()||busy||(kind==='Other'&&!custom.trim())}>{busy?'Creating…':'Create room'}<ArrowUpRight/></button>
 </form>
 <EventReel customTitle={name.trim()}/>
 </section>
 {rooms.length>0&&<section className="past"><h2>Your rooms</h2><p>Saved on this device. Keep this browser’s site data to retain host access.</p>{rooms.map(r=><button key={r.id} onClick={()=>action('host',r)}>{r.name} · {r.kind}<ArrowUpRight/></button>)}</section>}</>:
 <section className="studio">
 <button className="back" onClick={()=>{if(poster)edit(false);else show(undefined);tell('')}}><ArrowLeft/> {poster?'Room':'Your rooms'}</button>
 <h1>{room.name}</h1><p>{room.kind} · {room.active?'Open':'Paused'} · {room.count} files <button className="back" aria-label="Refresh count" onClick={()=>action('host',room)}><RefreshCw/></button></p>
 {poster?<RoomPoster name={room.name} kind={room.kind} url={guestURL}/>:<>
 {room.active&&<div className="pair">
 <article><svg width="42" viewBox={'0 0 '+faCameraRetro.icon[0]+' '+faCameraRetro.icon[1]} fill="#8053a4"><path d={String(faCameraRetro.icon[4])}/></svg>
 <h2>Photographer</h2><p>Send this private link only to your photographer. They can add files without an account.</p>
 <CopyLink href={uploadURL} name="Copy upload link"/>
 <details><summary>Replace link</summary><p>The old upload link will stop working.</p><button onClick={()=>action('renew',room)}>Generate new link</button></details></article>
 <article><div className="qr"><QRCodeSVG value={guestURL} marginSize={4} size={148} fgColor="#241238"/></div>
 <h2>Guests</h2><p>Scan to find personal photos with a selfie.</p>
 <button className="solid" onClick={()=>edit(true)}>Design & print banner <ArrowUpRight/></button>
 <CopyLink href={guestURL} name="Copy guest link"/></article>
 </div>}
 <div className="line">
  <button onClick={()=>action('toggle',room)} disabled={busy}>{room.active?'Pause room':'Reopen room'}</button>
  <button onClick={()=>{setConfirmDel(false);show(undefined)}}><Plus/>New room</button>
  {!confirmDel?
   <button className="danger" onClick={()=>void removeRoom(room)} disabled={busy}><Trash2/>Delete room</button>:
   <><button className="danger solid-danger" onClick={()=>void removeRoom(room)} disabled={busy}><Trash2/>Confirm delete</button><button onClick={()=>setConfirmDel(false)} disabled={busy}>Cancel</button></>}
 </div>
 <details><summary>Open on another device</summary>
 <p>Save this private recovery link somewhere safe. Anyone with it can manage this room. Never send it to guests or your photographer.</p>
 <CopyLink name="Copy host recovery link" href={root+'#host='+room.id+'&key='+room.key+'&invite='+room.invite}/></details>
 </>}
 </section>}</main>
}

function Photographer(){
 const [items,setItems]=useState<string[]>([]),[status,setStatus]=useState('')
 const lock=useRef(false)
 const [watching,watch]=useState(false)
 const timer=useRef<number>(0)
 const stop=()=>{window.clearInterval(timer.current);timer.current=0;watch(false)}
 useEffect(()=>()=>window.clearInterval(timer.current),[])
 async function folder(){
  try{
   const directory=await (window as unknown as Window & {showDirectoryPicker:()=>Promise<{values:()=>AsyncIterable<{kind:string;getFile():Promise<File>}>}>}).showDirectoryPicker()
   const seen=new Set<string>()
   const attempts=new Map<string,number>()
   let running=false
   async function sync(){
    if(lock.current||running)return
    running=true
    try{
     for await(const entry of directory.values()){
      if(!timer.current)break
      if(entry.kind!=='file')continue
      const file=await entry.getFile()
      const identity=file.name+'-'+file.size+'-'+file.lastModified
      if(!/^(image\/(jpeg|png)|video\/mp4)$/.test(file.type)||seen.has(identity)||Date.now()-file.lastModified<3000)continue
      if(lock.current)break
      const count=(attempts.get(identity)||0)+1
      if(await add([file])||count>=3){
       seen.add(identity)
       attempts.delete(identity)
      }else attempts.set(identity,count)
     }
    }catch{stop();setStatus('Folder disconnected. Choose it again to resume.')}
    finally{running=false}
   }
   timer.current=window.setInterval(()=>void sync(),6000)
   watch(true);void sync()
  }catch(e){if((e as Error).name!=='AbortError')setStatus('Folder unavailable. Select files directly.')}
 }
 async function add(files:File[]){
 if(lock.current)return
 lock.current=true
 let success=true
 try{for(const [i,file] of files.entries()){
 setStatus('Processing '+(i+1)+' of '+files.length+' · '+file.name)
 let result
 try{result=await upload(file,id,uploadKey)}catch(e){success=false;result=error(e)}
 setItems(prev=>[file.name+' · '+result,...prev])
 }}finally{lock.current=false;setStatus('')}
 return success
 }
 return <><p>Choose the camera files to upload. Keep this page open until processing finishes.</p>
 <label className="solid primary"><ImagePlus/> Select photos & videos<input className="hidden" type="file" multiple accept="image/jpeg,image/png,video/mp4" disabled={!!status} onChange={e=>{void add(Array.from(e.target.files||[]));e.target.value=''}}/></label>
 {'showDirectoryPicker' in window&&<details><summary>Automatic camera folder upload</summary>
 <p>Choose only the folder for this event. Existing and new supported files in that folder will upload while this page stays open. Subfolders are skipped.</p>
 <button onClick={watching?stop:folder}>{watching?'Stop watching':'Choose folder & start'}</button></details>}
 <small>Select any number of JPG, PNG, or MP4 files — large photos are auto-optimized; videos up to 50 MB each. Faces are indexed for this room only.</small>
 <p role="status">{status}</p>{items.map((x,i)=><p key={i}>{x}</p>)}</>
}

type Media={url:string;name:string;file:Blob}
function Gallery(){
 const [status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 const [photos,setPhotos]=useState<Media[]>([]),[chosen,select]=useState<string[]>([])
 const [ok,agree]=useState(false)
 const urls=useRef<string[]>([])
 function clear(){urls.current.forEach(u=>URL.revokeObjectURL(u));urls.current=[];setPhotos([]);select([])}
 useEffect(()=>{return ()=>urls.current.forEach(u=>URL.revokeObjectURL(u))},[])
 async function search(file:File){
 clear();setBusy(true);setStatus('Finding your face… The first search loads the face models.')
 try{
 const vectors=await faces(file)
 if(vectors.length!==1)throw Error('Choose a well-lit selfie with just one face.')
 const grant=await rpc<{paths:string[];ticket:string}>('match',{id,vector:vectors[0]})
 if(!grant.paths.length){setStatus('No matches yet. Try again after the photographer uploads more photos.');return}
 let done=0
 setStatus('Loading '+grant.paths.length+' matching '+(grant.paths.length===1?'photo…':'photos…'))
 const results:(Media|undefined)[]=new Array(grant.paths.length)
 let cursor=0
 async function worker(){
  while(cursor<grant.paths.length){
   const i=cursor++
   const path=grant.paths[i]
   const blob=await download(path,grant.ticket)
   const url=URL.createObjectURL(blob);urls.current.push(url)
   const name='SnapSphere-'+(i+1)+'.'+path.split('.').at(-1)
   results[i]={url,name,file:blob}
   done+=1
   setStatus('Loaded '+done+' of '+grant.paths.length)
   setPhotos(results.filter((x):x is Media=>Boolean(x)))
  }
 }
 await Promise.all(Array.from({length:Math.min(6,grant.paths.length)},worker))
 setStatus(grant.paths.length===1?'Found 1 likely match.':'Found '+grant.paths.length+' likely matches.')
 }catch(e){setStatus(error(e))}finally{setBusy(false)}
 }
 function togglePick(name:string){
  select(prev=>prev.includes(name)?prev.filter(x=>x!==name):[...prev,name])
 }
 async function downloadJpgs(){
  const selected=photos.filter(x=>chosen.includes(x.name))
  for(const [i,item] of selected.entries()){
   const a=document.createElement('a')
   a.href=item.url;a.download=item.name;a.click()
   if(i<selected.length-1)await new Promise(r=>setTimeout(r,180))
  }
 }
 async function bundle(){
 setBusy(true)
 try{
 const files:Record<string,Uint8Array>={}
 for(const item of photos.filter(x=>chosen.includes(x.name)))files[item.name]=new Uint8Array(await item.file.arrayBuffer())
 const zip=new Blob([new Uint8Array(zipSync(files,{level:0}))],{type:'application/zip'})
 const a=document.createElement('a');a.href=URL.createObjectURL(zip);a.download='SnapSphere.zip';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }catch{setStatus('Download fewer items at once.')}finally{setBusy(false)}
 }
 return <>{!photos.length?<><ScanFace size={60} color="#714690"/><h2>Find my photos</h2><p>Your selfie stays on this device. We send a numerical face measurement to Supabase to compare with this room’s photos and sampled video frames. Use your own photo. Matches can be wrong.</p>
 <label className="agree"><input type="checkbox" checked={ok} onChange={e=>agree(e.target.checked)}/>I agree to this face search.</label>
 <label className={'solid primary '+(!ok||busy?'off':'')}><Camera/> Take selfie<input className="hidden" aria-label="Take selfie" type="file" accept="image/*" capture="user" disabled={!ok||busy} onChange={e=>{const f=e.target.files?.[0];if(f)void search(f);e.target.value=''}}/></label>
 <label className="back">Choose a selfie<input className="hidden" type="file" accept="image/png,image/jpeg" disabled={!ok||busy} onChange={e=>{const f=e.target.files?.[0];if(f)void search(f);e.target.value=''}}/></label></>:null}
 <p role="status">{status}</p>
 {photos.length>0&&<><div className="line"><button onClick={()=>select(chosen.length===photos.length?[]:photos.map(p=>p.name))}>{chosen.length===photos.length?'Clear selection':'Select all'}</button><button className="solid" disabled={busy||!chosen.length} onClick={bundle}><Download/>ZIP ({chosen.length})</button><button disabled={busy||!chosen.length} onClick={()=>void downloadJpgs()}><Download/>JPG ({chosen.length})</button></div>
 <div className="gallery">{photos.map(p=>{
  const picked=chosen.includes(p.name)
  return <div key={p.name} className={'tile'+(picked?' picked':'')}>
   <div className="tile-media" onClick={()=>{if(!p.name.endsWith('.mp4'))togglePick(p.name)}}>
    {p.name.endsWith('.mp4')?<video controls src={p.url}/>:<img src={p.url} alt="Matching event photo"/>}
    <button type="button" className={'pick-dot'+(picked?' on':'')} aria-label={(picked?'Unselect ':'Select ')+p.name} aria-pressed={picked} onClick={e=>{e.stopPropagation();togglePick(p.name)}}>{picked&&<Check size={14}/>}</button>
   </div>
   <div className="tile-bar">
    <label><input type="checkbox" checked={picked} onChange={()=>togglePick(p.name)}/> {picked?'Selected':'Select'}</label>
    <a download={p.name} href={p.url}>Download</a>
   </div>
  </div>
 })}</div>
 <button disabled={busy} onClick={()=>{clear();agree(false);setStatus('')}}>Finish & clear gallery</button></>}
 </>
}

function Visitor(){
 const [room,show]=useState<Room>(),[err,tell]=useState('')
 useEffect(()=>{rpc(uploader?'upload':'guest',{id,key:uploadKey}).then(show).catch(e=>tell(error(e)))},[])
 return <main className="visitor">{room?<><span>{room.kind}</span><h1>{room.name}</h1>{uploader?<Photographer/>:<Gallery/>}</>:<p role="status">{err||'Opening room…'}</p>}</main>
}

createRoot(document.getElementById('root')!).render(<><Brand/>{mode==='host'?<Host/>:<Visitor/>}</>)
