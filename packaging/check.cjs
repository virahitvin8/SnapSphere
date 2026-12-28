const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const sharp = require('sharp')

test('connection screen accepts only credential-free HTTPS origins and remembers the selection', () => {
  const script = fs.readFileSync('connect.html','utf8').split('<script>')[1].split('</script>')[0]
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
  for (const [path,size] of [['icon.png',512],['android/mipmap-xxxhdpi/icon.png',192],
    ['Assets.xcassets/AppIcon.appiconset/icon.png',1024]]) {
    const icon = await sharp('resources/'+path).metadata()
    assert.deepEqual([icon.width,icon.height,icon.hasAlpha],[size,size,false])
  }
})
