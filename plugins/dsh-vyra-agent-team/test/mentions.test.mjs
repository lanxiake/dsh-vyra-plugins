import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  MAX_NAME_LENGTH,
  RESERVED_NAMES,
  __mentionSpans,
  mentionsEveryone,
  nameKey,
  nameProblem,
  parseMentions,
  registerAgentIds,
  resolveAudience,
} from '../lib/mentions.js'

/**
 * The roster the great majority of cases run against. It deliberately holds the pairs
 * that make the rules matter: `Al` is a prefix of `Alice`, `小 王` holds a space.
 */
const NAMES = ['Lead', 'Alice', 'Al', '小 王', '后端']

/** Case label -> what the caller must get back. */
const CASES = [
  // ---- 1) 基本 ----
  ['基本：名字被 @ 到就返回它', '@Alice 你看下', ['Alice']],
  ['基本：回复文本里多个提及按出现顺序', '@Alice 看下 @Lead', ['Alice', 'Lead']],
  ['基本：同一个名字出现两次只返回一次', '@Alice 和 @Alice 都看下', ['Alice']],
  ['基本：大小写不敏感，返回花名册里的写法', '@alice 你看下', ['Alice']],
  ['基本：@ 前面是中文标点或空格都算边界', '好，@Alice 你上', ['Alice']],
  ['基本：没有 @ 就没有提及', 'Alice 你看下', []],
  ['基本：@ 后面什么都不接不算提及', '@', []],
  ['基本：空文本', '', []],

  // ---- 2) 长名优先（注意：中文名没有后边界保护，这条在中文下才是唯一保证） ----
  ['长名优先：@Alice 不能被较短的 @Al 吞掉', '@Alice 和 @Al', ['Alice', 'Al']],
  ['长名优先：只有 @Al 时命中 Al 而不是空', '@Al 你来', ['Al']],
  ['长名优先（中文）：@后端服务 吃掉 @后端', '@后端服务 你查下', ['后端服务'], ['后端', '后端服务']],
  ['长名优先（中文）：反向花名册也一样', '@后端服务 你查下', ['后端服务'], ['后端服务', '后端']],

  // ---- 3) 名字后不能紧跟字母数字 ----
  ['后边界：@Alice2 不是 @Alice', '@Alice2 你看下', []],
  ['后边界：ASCII 名字后跟下划线算更长的词', '@Alice_2 你看下', []],

  // ---- 4) @ 前不能是字母数字 ----
  ['前边界：邮箱 foo@Alice 不是提及', 'foo@Alice', []],
  ['前边界：带分隔符的地址 foo.x@Alice 不是提及', 'foo.x@Alice', []],
  ['前边界：数字紧贴 @ 也不是提及', '2024@Alice', []],

  // ---- 5) 代码块与行内代码 ----
  ['代码：行内代码里的 @Alice 不解析', '用 `@Alice` 举例', []],
  ['代码：围栏代码块里的 @Alice 不解析', '```\n@Alice\n```', []],
  ['代码：``` 里没有收尾也整段当代码', '```\n@Alice 你看下', []],
  ['代码：代码外的 @Lead 照常解析', '```\n@Alice\n``` 但 @Lead 要看', ['Lead']],

  // ---- 6) Markdown 链接 ----
  ['链接：链接文本里的 @Alice 不解析', '[写 @Alice](http://x)', []],
  ['链接：链接文本不解析，后面的正文照常解析', '[写 @Alice](http://x) 但 @Lead 要', ['Lead']],
  ['链接：链接目标里的 @Alice 本来就不是提及', '[文档](http://x/@Alice)', []],
  ['链接：方括号不是链接（没有紧跟的括号）时照常解析', '[@Alice] 看下', ['Alice']],

  // ---- 7) Review Focus #1：中文名、带空格的名字 ----
  ['中文空格：@小 王 整段匹配，不吃后面的正文', '@小 王 去改接口', ['小 王']],
  ['中文空格：后跟标点也停得住', '@小 王，你去改接口', ['小 王']],
  ['中文空格：只有中文名字时也匹配', '@后端 你改接口', ['后端']],
  ['中文空格：@小 单独出现不是提及（花名册里没有）', '@小 去改接口', []],
  // ⚠️ 已知取舍，不是正确性保护：中文名没有后边界，`@后端服务` 会命中 `后端`。
  // 评审裁定维持现状（后果只是多派一次活，且 Agent 通常先澄清）。将来若要修，
  // 需要改的是 NAME_GOES_ON 对 CJK 的态度——删掉本用例前先读 lib/mentions.js 的说明。
  ['中文空格（已知取舍）：中文名后紧跟汉字会命中前缀名，不改', '@后端服务 挂了', ['后端']],

  // ---- 8) 名字不在花名册里 ----
  ['未知名字：@Bob 不返回', '@Bob 你看下', []],
  ['未知名字：花名册为空时什么都不返回', '@Alice 你看下', [], []],
]

test('parseMentions 表驱动：六条边界 + 中文空格名', async t => {
  for (const [label, text, expected, names = NAMES] of CASES) {
    await t.test(label, () => {
      assert.deepEqual(parseMentions(text, names), expected, `输入：${JSON.stringify(text)}`)
    })
  }
})

test('长名优先：@Al 吃掉了 @Alice 的开头时就不算提及，宁可漏叫也不叫错人', async t => {
  // 花名册顺序故意反着来：强制排序若失效，`Al` 会先试。
  await t.test('反向花名册里，@Alice 仍然是 Alice', () => {
    assert.deepEqual(parseMentions('@Alice 你看下', ['Al', 'Alice']), ['Alice'])
  })
  await t.test('@Alice 被 @Al 挡住时整段不算提及（不退回去当 @Al）', () => {
    assert.deepEqual(parseMentions('@Alice 你看下', ['Al']), [])
  })
  await t.test('同一行里的两个提及各归各位', () => {
    assert.deepEqual(parseMentions('@Alice 和 @Al', ['Al', 'Alice']), ['Alice', 'Al'])
  })
})

test('parseMentions 返回的顺序是首次出现顺序，不是花名册顺序', () => {
  assert.deepEqual(parseMentions('@Lead 先，@Alice 后', NAMES), ['Lead', 'Alice'])
  assert.deepEqual(parseMentions('@Alice 先，@Lead 后', NAMES), ['Alice', 'Lead'])
})

test('parseMentions 容忍花名册里的空项与重复项', () => {
  assert.deepEqual(parseMentions('@Alice 你看下', ['Alice', '', '  ', null, 'Alice']), ['Alice'])
})

test('保留词：all / everyone / 所有人 / 全体 由名字解析层单独处理，不在返回值里', async t => {
  for (const word of ['all', 'everyone', '所有人', '全体']) {
    await t.test(`@${word}`, () => {
      assert.deepEqual(parseMentions(`@${word} 都听好`, NAMES), [])
    })
  }
})

// ---------------------------------------------------------------------------
// 接缝：__mentionSpans 暴露每次命中的位置。测试据此断言“在哪里停住”，
// 而不是把匹配规则在测试里重抄一遍。
// ---------------------------------------------------------------------------
test('__mentionSpans：@小 王 在名字末尾停住，不吃后面的正文', () => {
  assert.deepEqual(
    __mentionSpans('@小 王 去改接口', NAMES),
    [{ start: 0, end: 4, name: '小 王' }],
  )
})

test('__mentionSpans：@Alice2 一个位置都不命中', () => {
  assert.deepEqual(__mentionSpans('@Alice2', NAMES), [])
})

test('__mentionSpans：长名优先命中整个 @Alice，结束位置在名字末尾', () => {
  const spans = __mentionSpans('@Alice 和 @Al', NAMES)
  assert.deepEqual(spans.map(s => [s.start, s.end, s.name]), [[0, 6, 'Alice'], [9, 12, 'Al']])
})

test('mentionsEveryone：保留词广播，代码里的不算', async t => {
  const cases = [
    ['@all 都听好', true],
    ['@everyone 都听好', true],
    ['@所有人 都听好', true],
    ['@全体 都听好', true],
    ['@Alice 你看下', false],
    ['@Alice2 你看下', false],
    ['用 `@all` 举例', false],
    ['foo@all', false],
    ['@ALL 都听好', true],
    ['@全体，集合', true],
    ['@全体', true],
  ]
  for (const [text, expected] of cases) {
    await t.test(text, () => {
      assert.equal(mentionsEveryone(text), expected)
    })
  }
})

test('mentionsEveryone：广播词的后边界是严格的（漏掉广播比误触发更糟）', async t => {
  // 广播漏掉的后果是整条消息无人应答；所以广播词后面接任何文字字符（含 CJK）都不算。
  const cases = [
    ['@全体成员 集合', false],
    ['@所有人 都听好', true],
    ['@everyone集合 开会', false],
    ['@ally 不是广播', false],
    ['@全体人员 注意', false],
    ['@ 全体 集合', false],
    ['说话时提到「全体」不是广播', false],
  ]
  for (const [text, expected] of cases) {
    await t.test(text, () => {
      assert.equal(mentionsEveryone(text), expected)
    })
  }
})

test('resolveAudience：一次拿全"叫了谁"和"是不是全员"', async t => {
  const pairs = [
    ['@all 集合', [], true],
    ['@everyone 集合', [], true],
    ['@所有人 集合', [], true],
    ['@Alice 你看下', ['Alice'], false],
    ['@Alice 和 @Lead', ['Alice', 'Lead'], false],
    ['@Alice2 你看下', [], false],
    ['用 `@all` 举例', [], false],
    ['@全体成员 集合', [], false],
    ['', [], false],
  ]
  for (const [text, agents, everyone] of pairs) {
    await t.test(text, () => {
      assert.deepEqual(resolveAudience(text, NAMES), { agents, everyone })
    })
  }
})

test('resolveAudience 与 parseMentions / mentionsEveryone 恒一致', () => {
  const texts = [
    '@all 集合', '@Alice 你看下', '@Alice 和 @all', '用 `@all` 举例',
    '@小 王 去改接口', '@全体成员 集合', '[写 @Alice](http://x)', '@Lead @Lead',
  ]
  for (const text of texts) {
    const audience = resolveAudience(text, NAMES)
    assert.deepEqual(audience.agents, parseMentions(text, NAMES), text)
    assert.equal(audience.everyone, mentionsEveryone(text), text)
  }
})

test('nameProblem：保留词不能当名字', async t => {
  for (const word of ['all', 'everyone', '所有人', '全体', 'user', 'you']) {
    await t.test(word, () => {
      assert.match(nameProblem(word), /保留/)
    })
  }
  assert.match(nameProblem('ALL'), /保留/, '保留词判定大小写不敏感')
})

test('nameProblem：空名与只含空白的名字', () => {
  assert.equal(nameProblem(''), '名字不能为空')
  assert.equal(nameProblem('   '), '名字不能为空')
  assert.equal(nameProblem('\n\t'), '名字不能为空')
  assert.equal(nameProblem(undefined), '名字不能为空')
  assert.equal(nameProblem(null), '名字不能为空')
})

test('nameProblem：@、反引号、换行会破坏解析，必须拒绝', async t => {
  for (const bad of ['a@b', 'a`b', 'a\nb', 'a\rb']) {
    await t.test(JSON.stringify(bad), () => {
      assert.notEqual(nameProblem(bad), null)
    })
  }
})

test('nameProblem：与其他名字只有大小写不同 = 重名', async t => {
  await t.test('alice 与 Alice', () => {
    assert.match(nameProblem('alice', NAMES), /重名/)
  })
  await t.test('Alice 自己也算重名：这个 key 已经被占了（宁可让人重试，也不种出两个 Alice）', () => {
    assert.match(nameProblem('Alice', NAMES), /重名/)
  })
  await t.test('花名册里没有同名时可用', () => {
    assert.equal(nameProblem('Bob', NAMES), null)
  })
  await t.test('只和空白不同也算重名', () => {
    assert.match(nameProblem('bob ', ['Bob']), /重名/)
  })
})

test('nameProblem：中文名与带空格的名字是合法的', () => {
  assert.equal(nameProblem('小 王'), null)
  assert.equal(nameProblem('后端'), null)
  assert.equal(nameProblem('小 王', []), null)
  // 主名册里有 `小 王`，同一个 key 再报一次就是重名。
  assert.match(nameProblem('小 王', NAMES), /重名/)
})

test('nameProblem：长度上限防止一个名字吃掉半条消息', () => {
  assert.notEqual(nameProblem('x'.repeat(200), []), null)
  assert.equal(nameProblem('x'.repeat(MAX_NAME_LENGTH), []), null)
})

test('nameProblem：空格写法不同但解析成同一个 Agent 的名字，必须报重名', async t => {
  // 解析时 `小王` / `小 王` / `小　王` 落到同一个 Agent（见 nameKey）：@ 谁都会被
  // 折成同一个 key，谁被叫到取决于花名册顺序——所以三者两两不可共存。
  const pairs = [
    ['小王 vs 小 王', '小王', ['小 王']],
    ['小 王 vs 小王', '小 王', ['小王']],
    ['小　王 vs 小 王（全角空格）', '小\u3000王', ['小 王']],
    ['小 王 vs 小　王（全角空格）', '小 王', ['小\u3000王']],
    ['小　王 vs 小王', '小\u3000王', ['小王']],
    ['Back End vs backend（大小写 + 空格）', 'Back End', ['backend']],
  ]
  for (const [label, name, roster] of pairs) {
    await t.test(label, () => {
      assert.match(nameProblem(name, roster), /重名/)
    })
  }
})

test('nameProblem：不能过度折叠——只差空格的更长名字是另一个人', async t => {
  assert.equal(nameProblem('小 王', ['小王丰']), null)
  assert.equal(nameProblem('小王丰', ['小 王']), null)
  assert.equal(nameProblem('小王', ['王']), null)
  assert.equal(nameProblem('Bob', ['Bobby']), null)
})

test('nameProblem：已被占用的 key，连原拼写也不算“可用”（反例是重名，代价只是一次重试）', async t => {
  // 花名册里 `小 王` 与 `小　王` 归一化后是同一个字符串，无法区分是谁占着这个 key，
  // 所以一律按"已占用"回答。宁可让人换个名字，也不种出两个共用同一个 @ 的 Agent。
  for (const [label, name, roster] of [
    ['Alice 在 [Alice]', 'Alice', ['Alice']],
    ['小 王 在 [小 王]', '小 王', ['小 王']],
    ['小　王 在 [小 王]', '小\u3000王', ['小 王']],
  ]) {
    await t.test(label, () => {
      assert.match(nameProblem(name, roster), /重名/)
    })
  }
})

test('nameProblem：花名册同拼写 + 折叠重名并存时，仍报重名（不能提前放行）', () => {
  assert.match(nameProblem('小 王', ['小 王', '小王']), /重名/)
  assert.match(nameProblem('小王', ['小王', '小 王']), /重名/)
})

test('nameKey：解析与校验共用的唯一标识，空格大小写与全角都折叠', () => {
  assert.equal(nameKey('小王'), nameKey('小 王'))
  assert.equal(nameKey('小 王'), nameKey('小\u3000王'))
  assert.equal(nameKey('Alice'), nameKey('alice'))
  assert.equal(nameKey(' Alice '), nameKey('alice'))
  assert.notEqual(nameKey('小王'), nameKey('小王丰'))
  assert.equal(nameKey(''), null)
  assert.equal(nameKey('x'.repeat(MAX_NAME_LENGTH + 1)), null)
})

test('花名册里长度超过上限的名字不被解析（绕过 nameProblem 也挡得住）', () => {
  const long = 'x'.repeat(MAX_NAME_LENGTH + 1)
  assert.deepEqual(parseMentions(`@${long} 你看`, [long]), [])
  assert.deepEqual(parseMentions(`@${long.slice(0, MAX_NAME_LENGTH)} 你看`, [long]), [])
})

test('花名册里的全角空格名按半角匹配，返回花名册的写法', () => {
  // 匹配时折叠空格，返回的是花名册里那个名字——调用方据此找 Agent，不能拿到正文的拼写。
  assert.deepEqual(parseMentions('@小 王 去改接口', ['小\u3000王']), ['小 王'])
  assert.deepEqual(parseMentions('@小\u3000王 去改接口', ['小 王']), ['小 王'])
})

test('花名册里折叠后同 key 的两个名字只留第一个（nameProblem 本该拦住它们）', () => {
  // 这是"绕过校验直接塞花名册"时的降级行为：不抛错，第一个持有该 key 的留下。
  assert.deepEqual(parseMentions('@小 王 去改接口', ['小 王', '小王']), ['小 王'])
  assert.deepEqual(parseMentions('@小王 去改接口', ['小王', '小 王']), ['小王'])
})

test('一致性：nameProblem 说"能用"的两个名字，解析时不会落到同一个 Agent', () => {
  const spellings = ['小王', '小 王', '小\u3000王', '小王丰', '王', 'Alice', 'alice', '小　王 ']
  for (const a of spellings) {
    for (const b of spellings) {
      if (a === b) continue
      const allowed = nameProblem(a, [b]) === null
      if (!allowed) continue
      // a 与 b 不能是同一个 key，否则"都能通过校验却叫到同一个人"的缺陷又回来了。
      assert.notEqual(nameKey(a), nameKey(b), `${JSON.stringify(a)} 与 ${JSON.stringify(b)} 校验通过却是同一个 Agent`)
    }
  }
})

test('RESERVED_NAMES 是可测试的集合', () => {
  assert.ok(RESERVED_NAMES instanceof Set)
  assert.deepEqual(
    [...RESERVED_NAMES].sort(),
    ['all', 'everyone', 'you', '全体', '所有人', 'user'].sort(),
  )
})