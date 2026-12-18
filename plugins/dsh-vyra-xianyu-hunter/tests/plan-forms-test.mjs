// 第 3 期：按形态出方案——必答项、服务类「包过」风险、模板三套、plan.js 形态分支、提示词随形态变。
import assert from 'node:assert/strict'
import { FORMS, checkPlanText, formOf, formPrompt, specOf, templatePlans } from '../lib/plan-forms.js'
import { buildPlan, validateDraft } from '../lib/plan.js'
import { buildPlanMessages } from '../lib/plan-ai.js'

/* 1. 形态兜底 */
assert.deepEqual(FORMS, ['resource', 'tool', 'service', 'other'])
assert.equal(formOf('service'), 'service')
assert.equal(formOf('奇怪'), 'other')
assert.equal(formOf(undefined), 'other')

/* 2. 必答项：资料 4 项、软件多「运行环境」、服务换成流程类 4 项 */
assert.deepEqual(specOf('resource').must.map((m) => m.label), ['怎么买', '多久到', '给什么', '能否退'])
assert.deepEqual(specOf('tool').must.map((m) => m.label), ['怎么买', '多久到', '给什么', '能否退', '运行环境'])
assert.deepEqual(specOf('service').must.map((m) => m.label), ['服务流程', '交付周期', '买家需提供什么', '不成功怎么办'])
assert.deepEqual(specOf('other').must.map((m) => m.label), ['怎么买', '给什么', '售后'])
assert.deepEqual(specOf('service').slots.map((s) => s.title), ['服务流程图', '案例截图', '价格表'])

const resourceText = '标价 9.9 可以直接拍。拍下后发网盘链接，看到就发，当天内给你。虚拟内容不退不换。'
const r = checkPlanText(resourceText, 'resource')
assert.deepEqual(r.missing, [])
assert.deepEqual(r.risks, [])
assert.deepEqual(checkPlanText(resourceText, 'tool').missing, ['运行环境'])

/* 3. 服务类：缺项逐条指出；「包过」「100% 过审」被标风险，资料类不标 */
const serviceBad = '小程序代上架，包过！100%过审，拍下就行。'
const s = checkPlanText(serviceBad, 'service')
assert.deepEqual(s.missing, ['服务流程', '交付周期', '买家需提供什么', '不成功怎么办'])
assert.equal(s.risks.length, 1)
assert.match(s.risks[0], /包过/)
assert.deepEqual(checkPlanText(serviceBad, 'resource').risks, [])
const serviceOk = '服务流程：① 发需求 ② 准备资料。交付周期 3 个工作日。你需要提供营业执照。被拒免费改到通过。'
assert.deepEqual(checkPlanText(serviceOk, 'service').missing, [])

/* 4. 模板三套：角度固定、每套都答全本形态必答项、服务类不出现网盘 */
for (const form of FORMS) {
  const plans = templatePlans({ name: '微信小程序代上架', form, price: { entry: 89, main: 99 } })
  assert.deepEqual(plans.map((p) => [p.key, p.theme]), [['A', '功能流'], ['B', '痛点流'], ['C', '价格流']])
  for (const p of plans) {
    const c = checkPlanText(`${p.title}\n${p.desc}`, form)
    assert.deepEqual(c.missing, [], `${form} ${p.key} 缺 ${c.missing.join('、')}`)
    assert.deepEqual(c.risks, [], `${form} ${p.key} 有风险`)
    assert.ok([...p.title].length <= 30, p.title)
  }
  if (form === 'service') assert.ok(plans.every((p) => !/网盘/.test(p.title + p.desc)), '服务类不写网盘')
}
assert.match(templatePlans({ name: 'x', form: 'resource', price: { entry: 4.5 } })[2].title, /^4\.5元/)
assert.ok(!templatePlans({ name: 'x', form: 'resource', price: null })[2].title.includes('null'))

/* 5. plan.js：默认（旧逐词方案）仍是资料口径；服务形态不写网盘、不查许可，交接校验按服务必答项 */
const report = { latest: { priceP25: 80, priceMedian: 99, priceP75: 150, sampled: 20 } }
const legacy = buildPlan({ subject: { id: 'k1', type: 'keyword', name: '小红书下载' }, report, inventory: [] })
assert.equal(legacy.form, 'resource')
assert.ok(legacy.titles.some((t) => t.includes('拍下发网盘')))
assert.match(legacy.compliance.licenseWarning, /许可/)
const svc = buildPlan({ subject: { id: 'k2', type: 'keyword', name: '小程序代上架' }, report, inventory: [], form: 'service' })
assert.equal(svc.form, 'service')
assert.ok(!svc.titles.some((t) => t.includes('网盘')), svc.titles.join(' | '))
assert.ok(!svc.desc.includes('网盘'))
assert.equal(svc.compliance.licenseWarning, null)
const svcCheck = validateDraft({ ...svc, draft: { ...svc.draft, images: ['C:/a.png'] } }, () => true)
assert.equal(svcCheck.ok, true, svcCheck.issues.join('；'))
const svcBad = validateDraft({ ...svc, draft: { ...svc.draft, desc: '包过，拍下就行', images: ['C:/a.png'] } }, () => true)
assert.equal(svcBad.ok, false)
assert.ok(svcBad.issues.some((i) => i.includes('服务流程')))
assert.ok(svcBad.issues.some((i) => i.includes('包过')))

/* 6. 提示词随形态变 */
const fp = formPrompt('service')
assert.equal(fp.must, '必须回答：服务流程、交付周期、买家需提供什么、不成功怎么办。')
const msgs = buildPlanMessages({ keyword: '小程序代上架', samples: [{ title: 't', want: 1, price: 99 }], price: { entry: 89, main: 99 }, form: 'service' })
assert.ok(msgs.system.includes('必须回答：服务流程'))
assert.ok(msgs.system.includes('「包过」'))
assert.ok(!msgs.user.includes('不退不换'))
assert.ok(msgs.user.includes('商品形态：代办服务'))
const def = buildPlanMessages({ keyword: '闲鱼客服', samples: [{ title: 't', want: 1, price: 5 }], price: {} })
assert.ok(def.system.includes('必须回答：怎么买、多久到、给什么、能否退'))
assert.ok(def.user.includes('不退不换'))

console.log('plan-forms-test ok')
