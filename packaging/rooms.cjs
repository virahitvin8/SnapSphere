const {app, BrowserWindow, session, Menu}=require('electron')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const offline=pathToFileURL(path.join(__dirname,'connect.html')).href
const home='https://virahitvin8.github.io/SnapSphere/'
function allowed(url) {
 try {
  const target=new URL(url)
  return !target.username&&!target.password && target.origin===new URL(home).origin && target.pathname==='/SnapSphere/'
 } catch {return false}
}
function open(){
 const w=new BrowserWindow({width:1250,height:885,backgroundColor:'#241238',webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webviewTag:false}})
 const wc=w.webContents
 wc.setWindowOpenHandler(()=>({action:'deny'}))
 wc.on('will-navigate',(event,url)=>{if(!allowed(url))event.preventDefault()})
 wc.on('will-redirect',(event,url,_inPlace,main)=>{if(main&&!allowed(url))event.preventDefault()})
 wc.on('did-fail-load',(_event,code,_message,url,main)=>{
   if(main && code!==-3 && allowed(url))void w.loadURL(offline+'#offline')
 })
 void w.loadURL(offline)
}
app.whenReady().then(()=>{
 Menu.setApplicationMenu(null)
 session.defaultSession.setPermissionRequestHandler((_,permission,cb,d)=>{
  cb(permission==='media' && d.isMainFrame && allowed(d.requestingUrl) && d.mediaTypes?.length===1 && d.mediaTypes[0]==='video')
 })
 open()
 app.on('activate',()=>{if(!BrowserWindow.getAllWindows().length)open()})
})
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()})
