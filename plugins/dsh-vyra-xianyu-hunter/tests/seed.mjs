// 首个安装的示例数据：三个对象 + 两条监控规则。
// 幂等：已存在 subjects.json 就不覆盖。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'

import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

/** 测试用的数据目录：默认 ~/.dsh/xianyu-hunter/data，可用 XIANYU_DATA_DIR 覆盖 */
const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const DATA =
  process.env.XIANYU_DATA_DIR ||
  resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'xianyu-hunter', 'data')
mkdirSync(DATA, { recursive: true })

const subjectsFile = `${DATA}/subjects.json`
if (existsSync(subjectsFile)) {
  console.log('subjects.json 已存在，跳过')
} else {
  const subjects = {
    items: [
      {
        id: 'kw-xhs',
        type: 'keyword',
        name: '小红书下载',
        cadence: 'daily',
        note: '主攻赛道',
        tags: ['虚拟商品'],
        pinned: true,
        params: { keyword: '小红书下载' },
        createdAt: new Date().toISOString(),
      },
      {
        id: 'kw-dy',
        type: 'keyword',
        name: '抖音下载',
        cadence: 'daily',
        note: '红海，仅做备选',
        tags: ['虚拟商品'],
        pinned: false,
        params: { keyword: '抖音下载' },
        createdAt: new Date().toISOString(),
      },
      {
        id: 'kw-ai',
        type: 'keyword',
        name: 'AI短视频',
        cadence: 'daily',
        note: '需求最旺，但多是代做服务',
        tags: ['虚拟商品'],
        pinned: false,
        params: { keyword: 'AI短视频' },
        createdAt: new Date().toISOString(),
      },
      {
        id: 'seller-zhiqu',
        type: 'seller',
        name: '卖家「智趣资源库」',
        cadence: 'daily',
        note: '跨两个关键词都在前四',
        tags: ['同行'],
        pinned: false,
        params: { sellerId: '智趣资源库' },
        createdAt: new Date().toISOString(),
      },
    ],
    updatedAt: new Date().toISOString(),
  }
  writeFileSync(subjectsFile, `${JSON.stringify(subjects, null, 2)}\n`, 'utf8')
  console.log('已写入 subjects.json：', subjects.items.length, '个对象')
}

const watchesFile = `${DATA}/watches.json`
if (existsSync(watchesFile)) {
  console.log('watches.json 已存在，跳过')
} else {
  const watches = {
    items: [
      {
        id: 'w-xhs-density',
        subjectId: 'kw-xhs',
        metric: 'wantDensity',
        op: '>=',
        threshold: 90,
        channels: ['panel', 'im'],
        note: '需求密度破 90 就提醒',
        enabled: true,
        lastFiredAt: '',
      },
      {
        id: 'w-seller-want',
        subjectId: 'seller-zhiqu',
        metric: 'wantTotal',
        op: '>=',
        threshold: 200,
        channels: ['panel'],
        note: '这个卖家单品想要破 200',
        enabled: true,
        lastFiredAt: '',
      },
    ],
  }
  writeFileSync(watchesFile, `${JSON.stringify(watches, null, 2)}\n`, 'utf8')
  console.log('已写入 watches.json：', watches.items.length, '条规则')
}
