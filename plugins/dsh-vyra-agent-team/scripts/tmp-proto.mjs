import { readFileSync } from 'node:fs'

const path = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/docs/superpowers/prototypes/2026-12-02-agent-team-bot-first-prototype.html'
const lines = readFileSync(path, 'utf8').split('\n')

console.log('lines:', lines.length)

// 找出函数定义与主要的渲染块
const marks = /function\s+(\w+)|^\s*\/\/ ={2,}|概览|任务区|头卡/
lines.forEach((l, i) => {
  if (marks.test(l)) console.log(String(i + 1).padStart(4) + ': ' + l.trim().slice(0, 120))
})
