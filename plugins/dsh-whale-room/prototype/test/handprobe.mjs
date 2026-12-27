import {chromium} from '../../../vyra-free-theme/node_modules/playwright-core/index.mjs'
import {resolve} from 'node:path'
import {writeFileSync,mkdirSync} from 'node:fs'
const out=process.env.WHALE_SHOTS || '.tmp-v2/hand-review'
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--enable-unsafe-swiftshader','--ignore-gpu-blocklist']})
try{
const page=await browser.newPage({viewport:{width:800,height:600}})
page.on('pageerror',e=>console.log(e.message))
await page.goto('http://127.0.0.1:5190/')
await page.waitForFunction(()=>document.body.dataset.character==='ready')
const data=await page.evaluate(()=>{
 const {character:c,THREE:T}=window.__whale
 const scene = new T.Scene()
 scene.add(c.root)
 c.root.position.set(0,0,0)
 c.root.rotation.set(0,0,0)
 c.root.updateMatrixWorld(true)
 const camera=new T.PerspectiveCamera(32,1,.01,10)
 const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
 renderer.setSize(520,520)
 scene.background=new T.Color(0x7892a6)
 scene.add(new T.HemisphereLight(0xffffff,0xc4d4ee,1.9))
 const sun=new T.DirectionalLight(0xffedcf,2.1);sun.position.set(2,4,3);scene.add(sun)
 const shots={}
 for(const clip of ['Type','Eat']){
   c.rig.play(clip,{fade:0,force:true})
   for(let i=1;i<=28;i++){
     c.rig.update(1/30)
     if(![6,9,18,25,27].includes(i))continue
     camera.position.set(i===9 ? .89 : i===18 ? -.86 : .04,i===9 ? 1.02 : .72,1.32);camera.lookAt(0,.725,.14)
     renderer.render(scene,camera)
     shots[clip+i]=renderer.domElement.toDataURL()
   }
 }
 c.reset()
 c.rig.play('V2_Observe',{fade:0,force:true})
 camera.position.set(.06,1.05,1.68)
 camera.lookAt(0,1.01,.13)
 for(const mood of ['grumble','happy','sad']) {
   window.__whale.say(mood,'现在，轮到我啦。')
   for(let i=1;i<=26;i++){
     c.rig.update(1/30)
     if(i!==12 && i!==19)continue
     renderer.render(scene,camera)
     shots[mood+i]=renderer.domElement.toDataURL()
   }
 }
 renderer.dispose()
 return shots
})
for(const [key,url] of Object.entries(data))writeFileSync(resolve(out,key+'.png'),Buffer.from(url.split(',')[1],'base64'))
}finally{await browser.close()}


