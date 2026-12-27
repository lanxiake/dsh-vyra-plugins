import { chromium } from '../../../vyra-free-theme/node_modules/playwright-core/index.mjs'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--enable-unsafe-swiftshader','--ignore-gpu-blocklist']})
const out=process.env.WHALE_SHOTS || '.tmp-v2/world-review'
mkdirSync(out,{recursive:true})
try{
const p=await browser.newPage({viewport:{width:1440,height:900}})
const errors=[]
p.on('pageerror',e=>errors.push(e.message))
const click=id=>p.locator('[data-go="'+id+'"]').first().click({timeout:20000})
const shot=name=>p.screenshot({path:resolve(out,name+'.jpg'),quality:92})
await p.goto('http://127.0.0.1:5190/world/index.html')
await p.waitForFunction(()=>document.querySelector('#sea').style.opacity==='1')
await p.waitForTimeout(1500);await shot('00-initial');await click('env');await click('time-day');await click('home')
await p.waitForTimeout(1500);await shot('01-home')
await click('studio');await click('asset-night');await shot('02-studio');await click('wide');await click('wide')
await p.fill('#cmd input','整理下载目录');await p.keyboard.press('Enter')
await p.locator('input[value=dawn]').uncheck()
await click('review');await shot('03-approval');await click('reject')
assert.equal(await p.locator('input[type=checkbox]:checked').count(),3)
await click('review');await click('run');await click('pause');await click('manual')
await click('step');await shot('04-task');await click('step');await click('step')
assert.match(await p.locator('#stage').innerText(),/已归档/)
await click('undo');await click('files');assert.match(await p.locator('#stage').innerText(),/4 个文件/)
await click('team');await shot('05-team');await click('solo');assert.equal(await p.locator('.avatar').count(),1)
await click('system');await click('quiet');await click('home')
await p.goto(pathToFileURL(resolve('prototype/world/index.html')).href)
await p.setViewportSize({width:390,height:844})
await shot('06-mobile');await click('studio');await shot('07-mobile-work')
assert.equal(await p.evaluate(()=>document.body.scrollWidth),390)
assert.deepEqual(errors,[]);console.log('PASS 3D, workspace, selection, rejection, takeover, undo, crew, offline mobile')
}finally{await browser.close()}
