import { chromium } from '../../../vyra-free-theme/node_modules/playwright-core/index.mjs'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const out = process.env.WHALE_SHOTS || '.tmp-v2/atlas'
mkdirSync(out,{recursive:true})
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--enable-unsafe-swiftshader','--ignore-gpu-blocklist']})
try {
  const page = await browser.newPage({ viewport:{ width:1440, height:810 } })
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  const shot = name=>page.screenshot({path:resolve(out,name+'.jpg'),quality:94})
  const click = selector=>page.locator(selector).click({timeout:12000})
  await page.goto('http://127.0.0.1:5190/archipelago/index.html')
  await page.locator('.land img').evaluate(img=>img.decode())
  await shot('atlas')
  await click('.site[data-site="1"]')
  assert.equal(await page.locator('section h2').innerText(),'穹顶工作室')
  await click('.dismiss')
  const links=new Set()
  for(let i=0;i<5;i++){
    await click('.pin[data-place="'+i+'"]')
    await page.locator('.links').waitFor({timeout:2000})
    for(const key of await page.locator('.links button').evaluateAll(bs=>bs.map(b=>b.dataset.action)))links.add(key)
    if(i===1)await shot('workshop')
    await page.keyboard.press('Escape')
    assert.ok(await page.locator('#whale-atlas[open] section').evaluate(s=>s.hidden))
  }
  assert.equal(links.size,12)
  await click('[data-control=eye]')
  assert.equal(await page.locator('.pin:visible').count(),0)
  await page.keyboard.press('Escape')
  await click('[data-control=list]')
  await click('.routes [data-place="1"]')
  await click('.links [data-action=desk]')
  const f=page.frameLocator('iframe')
  await f.locator('#panel:not([hidden])').waitFor({timeout:50000})
  await shot('conversation')
  await f.locator('body').press('Escape')
  await f.locator('#return-atlas').click()
  await click('.sail')
  await f.locator('#return-atlas').click()
  await page.setViewportSize({width:390,height:844})
  await click('[data-control=list]')
  await shot('routes')
  await click('.routes [data-place="2"]')
  await page.waitForTimeout(800)
  await shot('mobile')
  assert.deepEqual(errors,[])
  console.log('PASS five locations, 12 destinations, DSH preview, return, mobile, view mode')
} finally { await browser.close() }
