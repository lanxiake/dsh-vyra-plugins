import { chromium } from '../../../vyra-free-theme/node_modules/playwright-core/index.mjs'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const out = process.env.WHALE_SHOTS || '.tmp-v2/headlands'
mkdirSync(out, {recursive:true})
const browser = await chromium.launch({
  executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args:['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'],
})
try {
  const page = await browser.newPage({viewport:{width:1280,height:720}})
  const errors = []
  page.on('pageerror', e=>errors.push(e.message))
  await page.goto('http://127.0.0.1:5190/?embed=1&mode=immersive&scene=island')
  await page.waitForFunction(()=>document.body.dataset.character==='ready')
  for (const phase of ['day','golden','night']) {
    await page.evaluate(phase=>{
      const w = window.__whale
      w.setWeather('fair',{snap:true})
      w.setTimeOfDay(phase)
    },phase)
    await page.waitForFunction(night=>{
      const shore = window.__whale.scene.getObjectByName('island-headlands')
      return shore && shore.children[1].visible === night
    },phase==='night')
    await page.screenshot({path:resolve(out,phase+'.png')})
  }
  assert.deepEqual(errors,[])
  console.log('PASS fixed camera, day, golden, night beacon')
} finally {
  await browser.close()
}
