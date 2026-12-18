// 本文件是纯函数，禁止 IO、不 import 其它 lib（plan.js 会 import 它）。
// 责任：按商品形态（虚拟资料 / 工具软件 / 代办服务 / 其他）给出方案的必答项、合规规则、素材槽位与模板文案。
//
// 为什么要分形态：「拍下发网盘」「虚拟内容不退不换」只对资料、软件成立；
// 代办服务买家关心的是流程、周期、要提供什么、没办成怎么办，而且绝不能写「包过」。

export const FORMS = Object.freeze(['resource', 'tool', 'service', 'other'])

/** 资料 / 软件共用的四个必答项（正则沿用 plan.js 交接校验的口径） */
const GOODS_MUST = [
  { key: 'how', label: '怎么买', re: /直接拍|可以直接拍|立即购买|拍下|下单/ },
  { key: 'when', label: '多久到', re: /当天|小时|分钟|看到就发|尽快|秒发|自动发/ },
  { key: 'what', label: '给什么', re: /发你|发交付|网盘|文件|说明|教程|安装包|资料/ },
  { key: 'refund', label: '能否退', re: /不退|退换|退款/ },
]

/** 服务类专属风险：承诺结果 */
const PASS_RISK = { label: '承诺结果（「包过」「100% 过审」，服务类不能保证结果）', re: /包过|100\s*%\s*过|百分百过|保证通过|必过|稳过/ }

export const FORM_SPECS = Object.freeze({
  resource: {
    label: '虚拟资料',
    must: GOODS_MUST,
    risky: [],
    license: true,
    afterSale: '虚拟内容，发出后不退不换（不可改写成可退）',
    titleSuffixes: [' 拍下发网盘 说明写得很细 照着做就行', ' 拍下发网盘 附说明', ' 拍下发网盘'],
    slots: [
      { title: '封面图', note: '把资料名写大，配一张真实内页截图' },
      { title: '资料目录截图', note: '目录或文件列表，让买家知道拿到什么' },
      { title: '交付示意', note: '拍下后怎么收到（网盘 / 自动发货）一张图说清' },
    ],
  },
  tool: {
    label: '工具软件',
    must: [...GOODS_MUST, { key: 'env', label: '运行环境', re: /Windows|Win|Mac|安卓|Android|苹果|iOS|电脑|手机|浏览器|系统/ }],
    risky: [],
    license: true,
    afterSale: '虚拟内容，发出后不退不换（不可改写成可退）',
    titleSuffixes: [' 电脑端可用 双击运行 附使用说明', ' 电脑端可用 附说明', ' 电脑端可用'],
    slots: [
      { title: '封面图', note: '软件主界面截图，标出核心功能' },
      { title: '运行截图', note: '3–5 步操作截图，箭头标顺序' },
      { title: '功能清单', note: '逐条列出能做什么、支持什么系统' },
    ],
  },
  service: {
    label: '代办服务',
    must: [
      { key: 'flow', label: '服务流程', re: /流程|步骤|第一步|①|1[.、]/ },
      { key: 'cycle', label: '交付周期', re: /工作日|天内|小时内|周期|当天|几天/ },
      { key: 'need', label: '买家需提供什么', re: /提供|准备|需要你|资料|材料|账号|证件/ },
      { key: 'fail', label: '不成功怎么办', re: /不成功|未通过|没通过|被拒|驳回|退款|免费改|重新提交/ },
    ],
    risky: [PASS_RISK],
    license: false,
    afterSale: '服务类：按约定流程交付；没办成按事先写明的规则处理（免费改 / 退部分费用），不承诺结果',
    titleSuffixes: [' 流程透明 进度随时同步 被拒免费改', ' 流程透明 被拒免费改', ' 流程透明'],
    slots: [
      { title: '服务流程图', note: '从下单到交付的 4–6 步，每步写清谁做什么' },
      { title: '案例截图', note: '成功案例（打码），证明做过' },
      { title: '价格表', note: '不同档位分别包含什么、多久交付' },
    ],
  },
  other: {
    label: '其他',
    must: [
      { key: 'how', label: '怎么买', re: /直接拍|可以直接拍|立即购买|拍下|下单/ },
      { key: 'what', label: '给什么', re: /发你|发交付|提供|包含|给你|交付/ },
      { key: 'after', label: '售后', re: /售后|不退|退款|退换|有问题/ },
    ],
    risky: [],
    license: false,
    afterSale: '按商品实际情况写清售后（能不能退、出问题找谁）',
    titleSuffixes: [' 说明写得很细 拍前可问', ' 附说明', ' 可直接拍'],
    slots: [
      { title: '封面图', note: '真实图，别用拼图' },
      { title: '细节图', note: '交付物或服务过程的细节' },
    ],
  },
})

/** 未知形态一律按 other */
export function formOf(form) {
  return FORMS.includes(form) ? form : 'other'
}

/** 形态规格 */
export function specOf(form) {
  return FORM_SPECS[formOf(form)]
}

/**
 * 检查一套方案文案：必答项逐条判断 + 形态专属风险。
 * @param {string} text 标题 + 介绍
 * @param {string} form
 * @returns {{answers: Array<{key:string,label:string,ok:boolean}>, missing: string[], risks: string[]}}
 */
export function checkPlanText(text, form) {
  const s = String(text || '')
  const spec = specOf(form)
  const answers = spec.must.map((m) => ({ key: m.key, label: m.label, ok: m.re.test(s) }))
  return {
    answers,
    missing: answers.filter((a) => !a.ok).map((a) => a.label),
    risks: spec.risky.filter((r) => r.re.test(s)).map((r) => r.label),
  }
}

/**
 * 提示词里随形态变化的几行：必答项、售后口径、服务类禁止承诺结果。
 * @param {string} form
 * @returns {{must: string, afterSale: string, extra: string[]}}
 */
export function formPrompt(form) {
  const spec = specOf(form)
  const extra = []
  if (formOf(form) === 'service') {
    extra.push('这是代办服务，不是发文件：不要写「拍下发网盘」「发安装包」，要写流程、周期、买家要准备什么。')
    extra.push('绝对不能写「包过」「100% 过审」「保证通过」这类结果承诺，只能写没通过时怎么处理。')
  }
  if (formOf(form) === 'tool') extra.push('要写清运行环境（电脑 / 手机、什么系统）。')
  return {
    must: `必须回答：${spec.must.map((m) => m.label).join('、')}。`,
    afterSale: spec.afterSale,
    extra,
  }
}

/** 价格展示：两位小数去尾零；缺值返回 null */
function priceText(price) {
  const v = price && (price.entry ?? price.main)
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return String(Math.round(v * 100) / 100)
}

/** 各形态的模板正文行（模型不可用时用；只写确定的事，不编功能） */
function templateLines(form, name, p) {
  const buy = p ? `标价 ${p}，可以直接拍，不用先问在不在。` : '可以直接拍，拍下我会尽快回复。'
  if (form === 'service') {
    return [
      `${name}，${buy}`,
      '服务流程：① 拍下后发我需求 ② 我列出需要你准备的资料 ③ 资料齐了开始办理 ④ 每个节点同步进度 ⑤ 办完把结果截图发你。',
      '交付周期：资料齐全后一般 3–7 个工作日，具体看平台审核速度，拍前可以问。',
      '你需要提供：账号或主体资料、要上架的内容；缺什么我会一次列清楚。',
      '没通过怎么办：按驳回意见免费改到通过为止；确实办不了的，按拍前约定退部分费用。',
      '不承诺结果（审核在平台手里），只承诺流程和响应。',
    ]
  }
  if (form === 'other') {
    return [
      `${name}，${buy}`,
      '拍下后按说明交付，交付内容拍前可以先问清楚。',
      '售后：有问题直接找我，能补的补；介意的拍前先问。',
    ]
  }
  return [
    `${name}，${buy}`,
    form === 'tool' ? '拍下后发安装包 + 图文说明，电脑端可用，运行环境拍前可问。' : '拍下后发网盘链接 + 图文说明，链接失效随时找我补。',
    '看到就发，一般当天内给你。',
    '虚拟内容，发出后不退不换。拿不准的拍前先问清楚，介意勿拍。',
  ]
}

/**
 * 模板三套方案（功能流 / 痛点流 / 价格流）：模型不可用时兜底，界面上标「模板生成」。
 * @param {{name:string, form:string, price?:{entry?:number|null, main?:number|null}}} input
 */
export function templatePlans({ name, form, price }) {
  const f = formOf(form)
  const spec = FORM_SPECS[f]
  const subject = String(name || '这个商品').trim().slice(0, 18)
  const p = priceText(price)
  const lines = templateLines(f, subject, p)
  const pain = f === 'service' ? `自己弄${subject}老被驳回？交给我按流程办。` : `还在到处找${subject}？这里整理好了。`
  return [
    { key: 'A', theme: '功能流', title: `${subject}${spec.titleSuffixes[1]}`.slice(0, 30), desc: lines.join('\n\n') },
    { key: 'B', theme: '痛点流', title: `${subject} ${f === 'service' ? '不会弄就交给我' : '不用自己找'}`.slice(0, 30), desc: [pain, ...lines].join('\n\n') },
    { key: 'C', theme: '价格流', title: `${p ? `${p}元 ` : ''}${subject}${spec.titleSuffixes[2]}`.slice(0, 30), desc: [p ? `到手 ${p}，${lines[0]}` : lines[0], ...lines.slice(1)].join('\n\n') },
  ]
}
