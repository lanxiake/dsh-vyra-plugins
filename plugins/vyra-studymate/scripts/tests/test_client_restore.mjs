// 「切菜单再回来还在原处」（ADR-0015）的纯逻辑自检。
//
// 单元口径：`restoreView` 是收下记忆时的**验证器**——存下来的科目 / 节点可能已被删掉或改名，
// 它必须逐级退回（课 → 科目 → 主页），绝不能把一个失效的 id 交给渲染层。读写那两个函数要碰
// localStorage，这里塞一个假的 window，顺便钉住「坏值 / 无痕里抛」不把阅读端带崩。
//
// 端到端那条（真卸载重挂、真滚动位置）在浏览器里，Node 里没有宿主壳也量不到。
import assert from 'node:assert/strict';

// ── 假的浏览器环境：只够让 client.js 的工厂跑起来 ───────────────────────────
const store = new Map();
const fakeWindow = {
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
  },
};
Object.assign(globalThis, {
  window: fakeWindow,
  // 工厂里 injectStyles 会摸 document；这里给一个不做事的桩（要认 dataset / textContent）
  document: {
    createElement: () => ({
      dataset: {}, textContent: '',
      setAttribute() {}, appendChild() {}, addEventListener() {}, remove() {},
    }),
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
  },
  // 套件钩子：client.js 执行到 TEST_HOOK 那一处时把内部件交过来
  __studymate_client_internals: (internals) => { captured = internals; },
});
let captured = null;

const React = {
  Fragment: Symbol('react.fragment'),
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useCallback: (fn) => fn,
};

// 加载器挂在 window 上（不是 globalThis）：宿主就是这么调注册的
fakeWindow.__ModuleLoader__ = {
  load({ factory }) {
    const mod = factory((name) => (name === 'react' ? React : {}));
    if (mod && mod.apply) mod.apply({ slots: { inject() {}, register() {} }, get: () => null, effect: () => {} });
  },
};

await import('../../lib/client.js');
delete globalThis.__studymate_client_internals;
assert.ok(captured, 'client.js 没有把内部件交出来：TEST_HOOK 断了吗？');

const {
  restoreView, readViewState, writeViewState,
  readStoredScroll, writeStoredScroll, VIEW_KEY, SCROLL_KEY,
} = captured;

const SUBJECTS = [
  { slug: 'math', name: '数学', nodes: [{ id: 'n1', title: '第一课' }, { id: 'n2', title: '第二课' }] },
  { slug: 'cs', name: '计算机', nodes: [{ id: 'loops', title: '循环' }] },
];
const HOME = { view: 'home', slug: '', nodeId: '', left: null, right: null, asked: null, tab: null };
const EMPTY = { view: null, slug: '', nodeId: '', left: null, right: null, asked: null, tab: null };

try {
  // ── 1. 没存过 → 主页，左右栏与 tab 都留给默认值 ──────────────────────────
  assert.deepEqual(restoreView({}, SUBJECTS), HOME);
  // 读出来是「全空」：view 也是 null，交给 restoreView 决定落到哪一屏
  assert.deepEqual(readViewState(), EMPTY, '空存储读出来应当是「什么都没有」');
  assert.equal(restoreView({}, SUBJECTS).left, null, '没存过左栏时必须是 null，才能让「默认打开」生效');

  // ── 2. 存的是某一课 → 原样落回那一课（含左右栏、asked、tab）─────────────
  const lesson = restoreView({ view: 'lesson', slug: 'cs', nodeId: 'loops', left: false, right: true, asked: 'right', tab: '问答' }, SUBJECTS);
  assert.deepEqual(lesson, { view: 'lesson', slug: 'cs', nodeId: 'loops', left: false, right: true, asked: 'right', tab: '问答' });
  // 收起的记忆必须压过默认值——学生最后一次是收起的，回来就该还是收起
  assert.equal(lesson.left, false);

  // ── 3. 科目主页 ──────────────────────────────────────────────────────────
  assert.deepEqual(
    restoreView({ view: 'subject', slug: 'math', left: true }, SUBJECTS),
    { view: 'subject', slug: 'math', nodeId: '', left: true, right: null, asked: null, tab: null },
  );

  // ── 4. 失效的 id 逐级退回 ────────────────────────────────────────────────
  // 科目还在、节点没了 → 科目主页（不是主页，也不是一屏空壳）
  assert.equal(restoreView({ view: 'lesson', slug: 'math', nodeId: 'deleted' }, SUBJECTS).view, 'subject');
  assert.equal(restoreView({ view: 'lesson', slug: 'math', nodeId: 'deleted' }, SUBJECTS).slug, 'math');
  // 科目没了 → 主页
  assert.equal(restoreView({ view: 'lesson', slug: 'gone', nodeId: 'n1' }, SUBJECTS).view, 'home');
  assert.equal(restoreView({ view: 'subject', slug: 'gone' }, SUBJECTS).view, 'home');
  // 一门科目都没有（工作区被清空）→ 主页，而不是留着失效的 slug
  assert.equal(restoreView({ view: 'lesson', slug: 'math', nodeId: 'n1' }, []).view, 'home');

  // ── 5. 坏值不许穿过去 ────────────────────────────────────────────────────
  const junk = restoreView({ view: 'nonsense', slug: 'math', tab: '不存在的tab', asked: 'middle', left: 'yes' }, SUBJECTS);
  assert.equal(junk.view, 'home', '不认识的层级退回主页');
  assert.equal(junk.tab, null, '不认识的 tab 当作没存过');
  assert.equal(junk.left, null, 'left 只认布尔，字符串不算');

  // 层级名认不出时，**栏的偏好照旧带走**（左栏开不开和在哪一屏无关）；
  // 位置没法还原（slug / nodeId 清空），所以落回主页
  const oddLevel = restoreView({ view: 'archived', left: false, right: true, tab: '问答' }, SUBJECTS);
  assert.equal(oddLevel.view, 'home');
  assert.equal(oddLevel.slug, '');
  assert.equal(oddLevel.left, false, '不认识的层级不该顺手把左栏的偏好丢掉');
  assert.equal(oddLevel.right, true);

  // ── 6. 读写往返 + 坏值 / 无痕 ────────────────────────────────────────────
  writeViewState({ view: 'lesson', slug: 'math', nodeId: 'n2', left: true, right: false, asked: 'left', tab: '题目' });
  assert.deepEqual(readViewState(), { view: 'lesson', slug: 'math', nodeId: 'n2', left: true, right: false, asked: 'left', tab: '题目' });

  store.set(VIEW_KEY, '{ 这不是 JSON');
  assert.deepEqual(readViewState(), EMPTY, '坏 JSON 读成空，不许抛');

  const realGet = fakeWindow.localStorage.getItem;
  fakeWindow.localStorage.getItem = () => { throw new Error('无痕模式'); };
  assert.deepEqual(readViewState(), EMPTY, '无痕里读抛了也要退回默认');
  fakeWindow.localStorage.getItem = realGet;

  // ── 7. 滚动位置：按键各记一条 ────────────────────────────────────────────
  writeStoredScroll('home', 420);
  writeStoredScroll('math', 180);
  writeStoredScroll('left:math', 96);
  assert.equal(readStoredScroll('home'), 420);
  assert.equal(readStoredScroll('math'), 180);
  assert.equal(readStoredScroll('left:math'), 96);
  assert.equal(readStoredScroll('never'), 0, '没存过就是 0（顶部）');

  writeStoredScroll('math', 0);
  assert.equal(readStoredScroll('math'), 0, '滚回顶部也要记下来');
  store.set(SCROLL_KEY, JSON.stringify({ home: 'abc', math: -5 }));
  assert.equal(readStoredScroll('home'), 0, '非数字不算');
  assert.equal(readStoredScroll('math'), 0, '负数不算');

  console.log('ok · restore view');
} finally {
  delete globalThis.window;
  delete globalThis.document;
}
