const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { pathToFileURL } = require('node:url')
const sharp = require('sharp')
const main = require('./main.cjs')

test('cloud connection screen accepts only credential-free HTTPS origins and remembers the selection', () => {
  const script = fs.readFileSync('cloud-connect.html','utf8').split('<script>')[1].split('</script>')[0]
  const elements = { form:{}, input:{}, output:{} }
  const localStorage = {}
  let destination
  const load = () => vm.runInNewContext(script, {
    document: {querySelector: selector => elements[selector]}, URL, localStorage,
    location: {replace: href => { destination = href }}
  })
  load()
  function submit(value) {
    elements.input.value = value
    elements.form.onsubmit({preventDefault(){}})
  }
  for (const value of ['','http://example.org','javascript:alert(1)','file:///tmp/test',
    'https://admin@example.org','https://example.org/path','https://example.org/?key=test','https://example.org/#x']) {
    submit(value)
    assert.equal(destination, undefined)
  }
  submit('https://EVENTS.example.org:8443/')
  assert.equal(destination,'https://events.example.org:8443/')
  load()
  assert.equal(elements.input.value, 'https://events.example.org:8443')
})

test('platform icons are square and opaque', async () => {
  for (const [iconPath,size] of [['icon.png',512],['android/mipmap-xxxhdpi/icon.png',192],
    ['Assets.xcassets/AppIcon.appiconset/icon.png',1024]]) {
    const icon = await sharp('resources/'+iconPath).metadata()
    assert.deepEqual([icon.width,icon.height,icon.hasAlpha],[size,size,false])
  }
})

test('copy-web replaces stale output and fails loudly when index.html is missing', async () => {
  const { copyWeb } = await import('./copy-web.mjs')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'snapsphere-copy-web-'))
  try {
    const emptySrc = path.join(tmp, 'empty-dist')
    const validSrc = path.join(tmp, 'valid-dist')
    const target = path.join(tmp, 'web')
    fs.mkdirSync(emptySrc, { recursive: true })
    fs.mkdirSync(path.join(target), { recursive: true })
    fs.writeFileSync(path.join(target, 'stale.txt'), 'old')

    assert.throws(() => copyWeb(emptySrc, target), /index\.html/)
    assert.equal(fs.existsSync(path.join(target, 'stale.txt')), true)

    fs.mkdirSync(path.join(validSrc, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(validSrc, 'index.html'), '<!doctype html><title>ok</title>')
    fs.writeFileSync(path.join(validSrc, 'assets', 'app.js'), 'console.log(1)')

    copyWeb(validSrc, target)
    assert.equal(fs.existsSync(path.join(target, 'stale.txt')), false)
    assert.equal(fs.readFileSync(path.join(target, 'index.html'), 'utf8'), '<!doctype html><title>ok</title>')
    assert.equal(fs.readFileSync(path.join(target, 'assets', 'app.js'), 'utf8'), 'console.log(1)')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('main.cjs preserves hardened BrowserWindow flags and local loopback binding', () => {
  const source = fs.readFileSync('main.cjs', 'utf8')
  for (const snippet of [
    'sandbox: true',
    'contextIsolation: true',
    'nodeIntegration: false',
    'webviewTag: false',
    "setWindowOpenHandler(() => ({ action: 'deny' }))",
    "listen(0, '127.0.0.1'",
    'Connect Cloud Server...'
  ]) {
    assert.match(source, new RegExp(snippet.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
})

test('static server serves MIME types, falls back for SPA routes, and blocks path traversal', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'snapsphere-server-'))
  const webRoot = path.join(tmp, 'web')
  fs.mkdirSync(path.join(webRoot, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(tmp, 'secret.txt'), 'nope')
  fs.writeFileSync(path.join(webRoot, 'index.html'), '<!doctype html><div id="root"></div>')
  fs.writeFileSync(path.join(webRoot, 'assets', 'app.js'), 'export default 1')
  fs.writeFileSync(path.join(webRoot, 'assets', 'site.css'), 'body{}')
  fs.writeFileSync(path.join(webRoot, 'icon.svg'), '<svg></svg>')
  fs.writeFileSync(path.join(webRoot, 'model.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]))

  const { server, origin, port } = await main.startStaticServer(webRoot)
  try {
    assert.equal(server.address().address, '127.0.0.1')
    assert.ok(port > 0)

    const rootRes = await fetch(`${origin}/`)
    assert.equal(rootRes.status, 200)
    assert.match(rootRes.headers.get('content-type'), /^text\/html/)
    assert.equal(rootRes.headers.get('x-content-type-options'), 'nosniff')

    const jsRes = await fetch(`${origin}/assets/app.js`)
    assert.equal(jsRes.status, 200)
    assert.match(jsRes.headers.get('content-type'), /javascript/)

    const cssRes = await fetch(`${origin}/assets/site.css`)
    assert.equal(cssRes.status, 200)
    assert.match(cssRes.headers.get('content-type'), /^text\/css/)

    const svgRes = await fetch(`${origin}/icon.svg`)
    assert.equal(svgRes.status, 200)
    assert.match(svgRes.headers.get('content-type'), /^image\/svg\+xml/)

    const wasmRes = await fetch(`${origin}/model.wasm`)
    assert.equal(wasmRes.status, 200)
    assert.match(wasmRes.headers.get('content-type'), /^application\/wasm/)

    const spaRes = await fetch(`${origin}/e/royal-wedding`)
    assert.equal(spaRes.status, 200)
    assert.match(await spaRes.text(), /id="root"/)

    const missingAssetRes = await fetch(`${origin}/assets/missing.js`)
    assert.equal(missingAssetRes.status, 404)

    const methodRes = await fetch(`${origin}/`, { method: 'POST' })
    assert.equal(methodRes.status, 405)

    for (const badPath of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/%2e%2e/%2e%2e/secret.txt', '/%5c..%5csecret.txt']) {
      const { status, body } = await new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port, path: badPath, method: 'GET' }, res => {
          let data = ''
          res.setEncoding('utf8')
          res.on('data', chunk => { data += chunk })
          res.on('end', () => resolve({ status: res.statusCode, body: data }))
        })
        req.on('error', reject)
        req.end()
      })
      assert.ok(status === 400 || status === 403, `expected 400/403 for ${badPath}, got ${status}`)
      assert.doesNotMatch(body, /nope/)
    }

    assert.equal(main.resolveStaticPath(webRoot, '/../secret.txt').status, 403)
    assert.equal(main.resolveStaticPath(webRoot, '/assets/../../secret.txt').status, 403)
  } finally {
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('navigation guard allows local loopback or chosen HTTPS origin and blocks redirects', () => {
  const localOrigin = 'http://127.0.0.1:43210'
  const connectUrl = pathToFileURL(path.resolve('cloud-connect.html')).href
  const guard = main.createNavigationGuard({
    getLocalOrigin: () => localOrigin,
    connectFilePath: path.resolve('cloud-connect.html')
  })

  assert.equal(guard.check(`${localOrigin}/e/demo`, `${localOrigin}/`).allowed, true)
  assert.equal(guard.check('http://127.0.0.1:9999/', `${localOrigin}/`).allowed, false)
  assert.equal(guard.check('https://evil.example/', `${localOrigin}/`).allowed, false)
  assert.equal(guard.check('http://photos.example.org/', connectUrl).allowed, false)
  assert.equal(guard.check('https://user:pass@photos.example.org/', connectUrl).allowed, false)
  assert.equal(guard.check('javascript:alert(1)', connectUrl).allowed, false)
  assert.equal(guard.check('file:///etc/passwd', connectUrl).allowed, false)

  assert.equal(guard.check('https://photos.example.org/', connectUrl).allowed, true)
  assert.equal(guard.check('https://photos.example.org/host', 'https://photos.example.org/').allowed, true)
  assert.equal(guard.check('https://other.example.org/', 'https://photos.example.org/').allowed, false)
  assert.equal(guard.isTrustedPermissionOrigin(`${localOrigin}/e/demo`), true)
  assert.equal(guard.isTrustedPermissionOrigin('https://photos.example.org/e/demo'), true)
  assert.equal(guard.isTrustedPermissionOrigin('https://other.example.org/e/demo'), false)

  guard.resetRemoteOrigin()
  assert.equal(guard.getRemoteOrigin(), null)
  assert.equal(guard.isTrustedPermissionOrigin('https://photos.example.org/e/demo'), false)
})
