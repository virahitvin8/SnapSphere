const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
test('host launcher goes directly to SnapSphere and can retry offline',()=>{
 const html=fs.readFileSync('connect.html','utf8')
 assert.doesNotMatch(html,/<input|<form|server address/i)
 const nodes={button:{},main:{},p:{},aside:{}}
 let dest
 const page={document:{querySelector:k=>nodes[k]},navigator:{userAgent:'desktop',onLine:false},location:{hash:'',replace:url=>{dest=url}},window:{},setTimeout:fn=>fn()}
 vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],page)
 assert.equal(dest,undefined)
 assert.equal(nodes.button.hidden,false)
 nodes.button.onclick()
 assert.equal(dest,'https://virahitvin8.github.io/SnapSphere/')
})
test('icon family and launcher share the same master',async()=>{
 const sharp=require('sharp')
 for(const [p,n] of [['icon.png',512],['android/mipmap-xxxhdpi/icon.png',192],['Assets.xcassets/AppIcon.appiconset/icon.png',1024]]){
  const image=await sharp('resources/'+p).metadata()
  assert.equal(image.width,n)
  assert.equal(image.height,n)
 }
 const icon=fs.readFileSync('../frontend/public/icon.svg','utf8').replaceAll('\r','').trim().replace('width="512" height="512"','width="86" height="86"')
 assert.ok(fs.readFileSync('connect.html','utf8').replaceAll('\r','').includes(icon))
})
