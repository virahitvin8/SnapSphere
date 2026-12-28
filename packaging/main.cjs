const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const WEB_DIR = path.join(__dirname, 'web')
const CONNECT_FILE = path.join(__dirname, 'cloud-connect.html')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
}

function hasBundledWeb(webRoot = WEB_DIR) {
  try {
    return fs.statSync(path.join(webRoot, 'index.html')).isFile()
  } catch {
    return false
  }
}

function resolveStaticPath(webRoot, rawUrl) {
  const rawInput = typeof rawUrl === 'string' && rawUrl.length ? rawUrl : '/'
  const rawPathname = rawInput.split(/[?#]/, 1)[0]
  if (!rawPathname.startsWith('/')) {
    return { status: 400 }
  }

  let decoded
  try {
    decoded = decodeURIComponent(rawPathname)
  } catch {
    return { status: 400 }
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    return { status: 400 }
  }

  if (decoded.split('/').some(segment => segment === '..')) {
    return { status: 403 }
  }

  const root = path.resolve(webRoot)
  const relativePath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
  const resolved = path.resolve(root, relativePath)

  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return { status: 403 }
  }

  return { status: 200, root, resolved, pathname: decoded }
}

function isInsideRoot(rootReal, fileReal) {
  return fileReal === rootReal || fileReal.startsWith(rootReal + path.sep)
}

function isNoFallbackPath(pathname) {
  return pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/brand/')
}

function sendText(res, statusCode, message, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  })
  res.end(message)
}

function createStaticServer(webRoot = WEB_DIR) {
  const root = path.resolve(webRoot)
  const indexPath = path.join(root, 'index.html')

  return http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' })
    }

    const lookup = resolveStaticPath(root, req.url)
    if (lookup.status !== 200) {
      return sendText(res, lookup.status, lookup.status === 403 ? 'Forbidden' : 'Bad Request')
    }

    let rootReal
    try {
      rootReal = await fs.promises.realpath(root)
    } catch {
      return sendText(res, 404, 'Not Found')
    }

    let target = lookup.resolved
    let stat = null
    try {
      const candidateStat = await fs.promises.stat(target)
      if (candidateStat.isDirectory()) {
        target = path.join(target, 'index.html')
        stat = await fs.promises.stat(target)
      } else if (candidateStat.isFile()) {
        stat = candidateStat
      }
    } catch (err) {
      if (err && err.code !== 'ENOENT' && err.code !== 'ENOTDIR') {
        return sendText(res, 500, 'Internal Server Error')
      }
    }

    let servingFallback = false
    if (!stat) {
      if (isNoFallbackPath(lookup.pathname)) {
        return sendText(res, 404, 'Not Found')
      }
      try {
        target = indexPath
        stat = await fs.promises.stat(target)
        if (!stat.isFile()) return sendText(res, 404, 'Not Found')
        servingFallback = true
      } catch {
        return sendText(res, 404, 'Not Found')
      }
    }

    let fileReal
    try {
      fileReal = await fs.promises.realpath(target)
    } catch {
      return sendText(res, 404, 'Not Found')
    }

    if (!isInsideRoot(rootReal, fileReal)) {
      return sendText(res, 403, 'Forbidden')
    }

    const ext = path.extname(fileReal).toLowerCase()
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    const noCache = servingFallback || ext === '.html' || ext === '.webmanifest' ||
      lookup.pathname === '/sw.js' || lookup.pathname === '/registerSW.js'

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': noCache ? 'no-cache' : 'public, max-age=3600'
    })

    if (req.method === 'HEAD') {
      return res.end()
    }

    const stream = fs.createReadStream(fileReal)
    stream.on('error', () => {
      if (!res.headersSent) {
        sendText(res, 500, 'Internal Server Error')
      } else {
        res.destroy()
      }
    })
    stream.pipe(res)
  })
}

function startStaticServer(webRoot = WEB_DIR) {
  return new Promise((resolve, reject) => {
    const server = createStaticServer(webRoot)
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      const address = server.address()
      resolve({
        server,
        port: address.port,
        origin: `http://127.0.0.1:${address.port}`
      })
    })
  })
}

function createNavigationGuard({ getLocalOrigin, connectFilePath = CONNECT_FILE }) {
  const connectFileUrl = pathToFileURL(path.resolve(connectFilePath)).href.toLowerCase()
  let remoteOrigin = null

  function isConnectPage(currentUrl) {
    if (!currentUrl) return false
    try {
      const parsed = new URL(currentUrl)
      parsed.search = ''
      parsed.hash = ''
      return parsed.href.toLowerCase() === connectFileUrl
    } catch {
      return false
    }
  }

  function isLocalOrigin(url) {
    const localOrigin = getLocalOrigin()
    return Boolean(
      localOrigin &&
      url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' &&
      !url.username &&
      !url.password &&
      url.origin === localOrigin
    )
  }

  return {
    check(targetAddress, currentUrl) {
      let url
      try {
        url = new URL(targetAddress)
      } catch {
        return { allowed: false }
      }

      if (url.username || url.password) {
        return { allowed: false }
      }

      if (isLocalOrigin(url)) {
        return { allowed: true, origin: url.origin }
      }

      if (url.protocol === 'https:') {
        if (remoteOrigin && url.origin === remoteOrigin) {
          return { allowed: true, origin: remoteOrigin }
        }
        if (!remoteOrigin && isConnectPage(currentUrl)) {
          remoteOrigin = url.origin
          return { allowed: true, origin: remoteOrigin }
        }
      }

      return { allowed: false }
    },
    resetRemoteOrigin() {
      remoteOrigin = null
    },
    getRemoteOrigin() {
      return remoteOrigin
    },
    isTrustedPermissionOrigin(requestingUrl) {
      if (!requestingUrl) return false
      try {
        const url = new URL(requestingUrl)
        if (url.username || url.password) return false
        if (isLocalOrigin(url)) return true
        return Boolean(remoteOrigin && url.protocol === 'https:' && url.origin === remoteOrigin)
      } catch {
        return false
      }
    }
  }
}

function startElectronApp() {
  const { app, BrowserWindow, Menu, session } = require('electron')
  const guards = new WeakMap()
  const windowActions = new WeakMap()
  let localServer = null
  let localOrigin = null

  function openWindow() {
    const win = new BrowserWindow({
      width: 1280,
      height: 850,
      title: 'SnapSphere',
      backgroundColor: '#240B3B',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false
      }
    })

    const guard = createNavigationGuard({ getLocalOrigin: () => localOrigin })
    guards.set(win.webContents, guard)

    function enforce(event, address) {
      if (!guard.check(address, win.webContents.getURL()).allowed) {
        event.preventDefault()
      }
    }

    win.webContents.on('will-navigate', enforce)
    win.webContents.on('will-redirect', (event, url, inPlace, main) => {
      if (main) enforce(event, url)
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    const actions = {
      openConnectPage() {
        guard.resetRemoteOrigin()
        win.loadFile(CONNECT_FILE)
      },
      openLocalApp() {
        if (!localOrigin) return
        guard.resetRemoteOrigin()
        win.loadURL(`${localOrigin}/`)
      }
    }
    windowActions.set(win, actions)

    if (localOrigin) {
      actions.openLocalApp()
    } else {
      actions.openConnectPage()
    }

    return win
  }

  function buildMenu() {
    const getTargetWindow = () =>
      BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || openWindow()

    const fileItems = [
      {
        label: 'Connect Cloud Server...',
        click: () => windowActions.get(getTargetWindow())?.openConnectPage()
      }
    ]
    if (localOrigin) {
      fileItems.unshift({
        label: 'Open Local SnapSphere',
        click: () => windowActions.get(getTargetWindow())?.openLocalApp()
      })
    }
    if (process.platform !== 'darwin') {
      fileItems.push({ type: 'separator' }, { role: 'quit' })
    }

    const template = [
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { label: 'File', submenu: fileItems },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' }
        ]
      }
    ]

    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  }

  app.whenReady().then(async () => {
    if (hasBundledWeb(WEB_DIR)) {
      try {
        const started = await startStaticServer(WEB_DIR)
        localServer = started.server
        localOrigin = started.origin
      } catch (err) {
        console.error('Failed to start bundled SnapSphere server; falling back to cloud-connect.html:', err)
      }
    }

    session.defaultSession.setPermissionRequestHandler((wc, permission, respond, details) => {
      const guard = guards.get(wc)
      respond(
        permission === 'media' &&
        details.isMainFrame &&
        Boolean(guard && guard.isTrustedPermissionOrigin(details.requestingUrl)) &&
        details.mediaTypes?.every(type => type === 'video') === true
      )
    })

    buildMenu()
    openWindow()

    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) openWindow()
    })
  })

  app.on('will-quit', () => {
    if (localServer) {
      localServer.close()
      localServer = null
      localOrigin = null
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

if (process.versions.electron) {
  startElectronApp()
}

module.exports = {
  WEB_DIR,
  CONNECT_FILE,
  MIME_TYPES,
  hasBundledWeb,
  resolveStaticPath,
  createStaticServer,
  startStaticServer,
  createNavigationGuard
}
