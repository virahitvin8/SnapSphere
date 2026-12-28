const { app, BrowserWindow, session } = require('electron')
const path = require('node:path')

function openWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 850, backgroundColor: '#241238',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false }
  })
  let origin
  function guard(event, address) {
    const url = new URL(address)
    if (url.protocol !== 'https:' || url.username || url.password || (origin && origin !== url.origin))
      return event.preventDefault()
    origin = url.origin
  }
  win.webContents.on('will-navigate', guard)
  win.webContents.on('will-redirect', (event, url, inPlace, main) => {
    if (main) guard(event, url)
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.loadFile(path.join(__dirname, 'connect.html'))
}
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, respond, details) => {
    respond(permission === 'media' && details.isMainFrame && details.requestingUrl.startsWith('https://') &&
      details.mediaTypes?.every(type => type === 'video') === true)
  })
  openWindow()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) openWindow()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
