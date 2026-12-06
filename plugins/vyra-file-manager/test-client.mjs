/**
 * Load the browser bundle outside DSH with the real React/ReactDOM and a
 * minimal window/document/context stub, then check the registration contract.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import React from 'react'
import ReactDOM from 'react-dom'
import { renderToString } from 'react-dom/server'
import { FileTree, buildTree, findTreeNode } from './src/client/tree.js'
import { CodeView, CsvView, HtmlView, MarkdownView } from './src/client/preview.js'

const noop = () => {}
const styleElements = []
globalThis.document = {
  baseURI: 'http://127.0.0.1:3000/',
  createElement: tag => {
    const element = { tag, dataset: {}, textContent: '', remove: noop }
    styleElements.push(element)
    return element
  },
  head: { appendChild: noop },
}

let loaded
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      loaded = spec.factory(name => {
        if (name === 'react') return React
        if (name === 'react-dom') return ReactDOM
        if (name === 'react-dom/client') return ReactDOM
        throw new Error(`unexpected require ${name}`)
      })
    },
  },
}

await import('./client.js')

test('client bundle loads and registers the library plus media tabs', () => {
  assert.equal(loaded.name, 'dsh-vyra-file-manager')
  assert.deepEqual(loaded.inject, ['slots', 'sidebarRightTabs', 'sidebarRight'])

  const types = []
  const bodies = []
  const opened = []
  const ctx = {
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') dispose()
    },
    sidebarRightTabs: {
      register(definition) { types.push(definition); return noop },
    },
    slots: {
      inject(_name, callback) { return callback() },
      register(spec, component) { bodies.push({ spec, component }); return noop },
    },
    sidebarRight: {
      openTab(kind, options) { opened.push({ kind, options }) },
    },
  }

  loaded.apply(ctx)

  assert.equal(styleElements.length, 1)
  assert.match(styleElements[0].textContent, /\.vms-root/u)
  assert.match(styleElements[0].textContent, /\.yarl__container/u)
  assert.equal(types.length, 3)
  const library = types.find(definition => definition.kind === 'media')
  const video = types.find(definition => definition.kind === 'video')
  const audio = types.find(definition => definition.kind === 'audio')
  assert.ok(library)
  assert.ok(video)
  assert.ok(audio)
  assert.equal(library.title(), '文件管理')
  assert.equal(library.guide.length, 1)
  assert.equal(library.guide[0].title(), '文件管理')
  assert.ok(video.patterns.includes('*.mp4'))
  assert.ok(video.patterns.includes('*.webm'))
  assert.ok(audio.patterns.includes('*.mp3'))
  assert.ok(audio.patterns.includes('*.wav'))
  assert.equal(video.keepMounted, true)

  const sessionAddress = 'dsh-resource://file/session/s-1/%E4%BD%9C%E5%93%81/a.mp4'
  assert.equal(video.canOpen(sessionAddress), true)
  // An `absolute` address names a Host path (a chat card hands one over), so a
  // media tab can open it too; the Host proves it is inside the workspace.
  assert.equal(video.canOpen('dsh-resource://file/absolute/C:/a.mp4'), true)
  assert.equal(video.canOpen('dsh-resource://file/session/s-1/a.txt'), true)
  assert.equal(video.title('dsh-resource://file/absolute/C:/x/clip.mp4'), 'clip.mp4')
  assert.equal(video.title(sessionAddress), 'a.mp4')

  assert.deepEqual(bodies.map(body => body.spec.key ?? body.spec.id).sort(), [
    'dsh-vyra-file-manager.composer-bridge',
    'dsh-vyra-file-manager/audio',
    'dsh-vyra-file-manager/library',
    'dsh-vyra-file-manager/video',
  ])
  assert.ok(bodies.every(body => typeof body.component === 'function'))
  assert.equal(opened.length, 0)
})

test('library and media tab render without undeclared references', () => {
  const bodies = []
  const ctx = {
    effect(callback) { const dispose = callback(); if (typeof dispose === 'function') dispose() },
    sidebarRightTabs: { register() { return noop } },
    slots: { inject(_name, callback) { return callback() }, register(spec, component) { bodies.push({ spec, component }); return noop } },
    sidebarRight: { openTab() {} },
  }
  loaded.apply(ctx)
  const library = bodies.find(body => body.spec.key === 'dsh-vyra-file-manager/library').component
  const media = bodies.find(body => body.spec.key === 'dsh-vyra-file-manager/video').component
  const useTabInfo = () => ({
    tab: {
      kind: 'media',
      visible: true,
      contentId: 'dsh-resource://file/session/s-1/clip.mp4',
      navigation: { params: {}, revision: 1 },
      actions: { openResource() {} },
    },
  })
  const html = renderToString(React.createElement(library, { sessionId: 's-1', useTabInfo, openBrowser() {} }))
  assert.match(html, /文件管理/u)
  const mediaHtml = renderToString(React.createElement(media, { sessionId: 's-1', useTabInfo, openLibrary() {} }))
  assert.match(mediaHtml, /clip.mp4/u)
})

test('tree and highlighted code render', () => {
  const items = [
    { id: 'docs/a.md', kind: 'document', title: 'a.md', name: 'a.md', fileName: 'a.md', folder: 'docs', relativePath: 'docs/a.md', source: 'local', ext: 'md', size: 10, mtimeMs: 1 },
    { id: 'root.txt', kind: 'document', title: 'root.txt', name: 'root.txt', fileName: 'root.txt', folder: '', relativePath: 'root.txt', source: 'local', ext: 'txt', size: 5, mtimeMs: 1 },
  ]
  const tree = renderToString(React.createElement(FileTree, {
    items,
    folders: ['docs', 'empty'],
    scope: '',
    expanded: new Set(['docs']),
    forceExpanded: new Set(),
    detail: 'detailed',
    meta: { 'docs/a.md': { size: 10, mtimeMs: 1 } },
    sessionId: 's-1',
    selected: new Set(['docs/a.md']),
    showEmptyFolders: true,
    onToggleFolder: noop,
    onOpen: noop,
    onToggleSelect: noop,
    onMenu: noop,
  }))
  assert.match(tree, /docs/u)
  assert.match(tree, /a.md/u)
  assert.match(tree, /empty/u)
  assert.match(tree, /data-selected/u)
  const code = renderToString(React.createElement(CodeView, { text: 'const a = 1', ext: 'js' }))
  assert.match(code, /hljs-keyword/u)
  assert.match(code, /const/u)
})

test('markdown, csv and sandboxed html previews render', () => {
  const markdown = renderToString(React.createElement(MarkdownView, {
    text: '# Hi\n\n**bold**\n\n\`\`\`js\nconst a = 1\n\`\`\`',
    sessionId: 's-1',
    folder: 'docs',
    ext: 'md',
  }))
  assert.match(markdown, /<h1>Hi<\/h1>/u)
  assert.match(markdown, /<strong>bold<\/strong>/u)
  assert.match(markdown, /hljs-keyword/u)
  const csv = renderToString(React.createElement(CsvView, { text: 'name,size\na,1', ext: 'csv' }))
  assert.match(csv, /<table/u)
  assert.match(csv, /name<\/th>/u)
  const html = renderToString(React.createElement(HtmlView, {
    text: '<h1>Hello</h1><script>alert(1)</script>',
    sessionId: 's-1',
    folder: 'docs',
  }))
  assert.match(html, /sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"/u)
  assert.doesNotMatch(html, /allow-same-origin/u)
  assert.match(html, /Content-Security-Policy/u)
  assert.match(html, /沙箱/u)
})

test('tree model keeps empty folders and counts matching files', () => {
  const items = [
    { id: 'docs/a.md', title: 'a.md', folder: 'docs', relativePath: 'docs/a.md' },
    { id: 'docs/sub/b.txt', title: 'b.txt', folder: 'docs/sub', relativePath: 'docs/sub/b.txt' },
  ]
  const root = buildTree(items, ['docs', 'docs/sub', 'empty'], true)
  assert.equal(root.count, 2)
  assert.ok(root.folders.has('empty'))
  assert.equal(findTreeNode(root, 'docs/sub').count, 1)
  const pruned = buildTree(items, ['docs', 'docs/sub', 'empty'], false)
  assert.equal(pruned.folders.has('empty'), false)
})

test('type chips replace link with html and html has an icon', async () => {
  const { TYPE_CHIPS, TYPE_LABEL, HTML_EXT } = await import('./src/client/helpers.js')
  const { kindIcon } = await import('./src/client/icons.js')
  assert.ok(TYPE_CHIPS.includes('html'))
  assert.ok(!TYPE_CHIPS.includes('link'))
  assert.equal(TYPE_LABEL.html, 'HTML')
  assert.equal(TYPE_LABEL.link, undefined)
  assert.ok(HTML_EXT.has('html') && HTML_EXT.has('htm'))
  // kindIcon falls back to the raw kind, which must resolve to a real icon.
  assert.equal(kindIcon('html', 'html'), 'html')
})

test('copying files uses the clipboard route, not the link menu', async () => {
  const source = await readFile(new URL('./src/client/library.js', import.meta.url), 'utf8')
  assert.match(source, /'copyFiles'/u)
  assert.match(source, /api\/vyra-media\/clipboard/u)
  assert.doesNotMatch(source, /copyLink/u)
})

/**
 * A Sidebar whose behaviour matches the real service: `openTab` reveals the
 * column (an open behind a collapsed panel is not an open), `tabsIn` is empty
 * before adoption, and a close leaves the lone guide tab behind.
 */
const makeSidebar = ({ adopted = true, sessionId = 's-1', rival = false } = {}) => {
  const opened = []
  let tabs = adopted ? [{ id: 'guide', kind: 'guide' }] : []
  const sidebar = {
    mounted: { getSnapshot: () => sessionId, subscribe: () => () => {} },
    openTabs: { subscribe: () => () => {} },
    isExpanded: () => false,
    tabsIn: () => tabs,
    openTab: (kind, options) => {
      opened.push({ kind, options })
      const replaced = options?.replaceTab === undefined ? undefined : options.replaceTab
      const kept = tabs.filter(tab => tab.id !== replaced)
      tabs = [...kept, { id: `tab-${opened.length}`, kind }]
    },
    closeAll: () => { tabs = [{ id: 'guide', kind: 'guide' }] },
  }
  const kinds = new Map([[ 'media', {}], ...(rival ? [['files', {}]] : [])])
  return { sidebar, opened, kinds }
}

test('replaceSoleGuide swaps a lone guide tab even while the column is collapsed', async () => {
  const { replaceSoleGuide } = await import('./src/client/default-tab.js')
  const { sidebar, opened, kinds } = makeSidebar()
  assert.equal(replaceSoleGuide({ sidebar, kinds, libraryKind: 'media' }), true)
  assert.deepEqual(opened, [{ kind: 'media', options: { replaceTab: 'guide' } }])
})

test('replaceSoleGuide still works when the session store is not adopted yet', async () => {
  const { replaceSoleGuide } = await import('./src/client/default-tab.js')
  const { sidebar, opened, kinds } = makeSidebar({ adopted: false })
  assert.equal(replaceSoleGuide({ sidebar, kinds, libraryKind: 'media' }), true)
  assert.deepEqual(opened, [{ kind: 'media', options: {} }])
})

test('replaceSoleGuide yields to the workspace-files tab from another plugin', async () => {
  const { replaceSoleGuide } = await import('./src/client/default-tab.js')
  const { sidebar, opened, kinds } = makeSidebar({ rival: true })
  assert.equal(replaceSoleGuide({ sidebar, kinds, libraryKind: 'media' }), false)
  assert.equal(opened.length, 0)
})

test('replaceSoleGuide does nothing when the session already has other tabs', async () => {
  const { replaceSoleGuide } = await import('./src/client/default-tab.js')
  const { sidebar, kinds } = makeSidebar()
  sidebar.openTab('video', {})
  const before = { ...sidebar, tabsIn: () => [{ id: 'guide', kind: 'guide' }, { id: 'v', kind: 'video' }] }
  assert.equal(replaceSoleGuide({ sidebar: before, kinds, libraryKind: 'media' }), false)
})

test('a closed file-manager tab is not reopened for the same session', async () => {
  const { installDefaultTab } = await import('./src/client/default-tab.js')
  const { sidebar, opened, kinds } = makeSidebar()
  const listeners = []
  const watched = {
    ...sidebar,
    openTabs: { subscribe: fn => { listeners.push(fn); return () => {} } },
  }
  installDefaultTab({ sidebar: watched, kinds, libraryKind: 'media', enabled: () => true })
  await Promise.resolve()
  assert.equal(opened.length, 1, 'first expand opens the file manager')

  // The person closes it: only the guide tab remains, exactly as before.
  sidebar.closeAll()
  listeners[0]()
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(opened.length, 1, 'closing must stick')
})

test('the preference being off keeps the guide page', async () => {
  const { replaceSoleGuide } = await import('./src/client/default-tab.js')
  const { installDefaultTab } = await import('./src/client/default-tab.js')
  const { sidebar, opened, kinds } = makeSidebar()
  const listeners = []
  const watched = { ...sidebar, openTabs: { subscribe: fn => { listeners.push(fn); return () => {} } } }
  installDefaultTab({ sidebar: watched, kinds, libraryKind: 'media', enabled: () => false })
  await Promise.resolve()
  assert.equal(opened.length, 0)
  listeners[0]()
  await Promise.resolve()
  assert.equal(opened.length, 0)
  assert.equal(typeof replaceSoleGuide, 'function')
})

test('only turns that touched files reach the timeline', async () => {
  const { filterNodesWithFiles } = await import('./src/client/timeline.js')
  const nodes = [
    { seq: 1, time: 1_700_000_000_000, prompt: 'a', files: [{ path: 'x.txt', display: 'x.txt' }] },
    { seq: 2, time: 1_700_000_100_000, prompt: 'b', files: [] },
    { seq: 3, time: 1_700_000_200_000, prompt: 'c' },
    { seq: 4, time: 1_700_000_300_000, prompt: 'd', files: undefined },
  ]
  assert.deepEqual(filterNodesWithFiles(nodes).map(node => node.seq), [1])
  assert.deepEqual(filterNodesWithFiles(undefined), [])
})

test('no source file still mentions the removed link type', async () => {
  const { readdir } = await import('node:fs/promises')
  const directory = new URL('./src/client/', import.meta.url)
  for (const name of await readdir(directory)) {
    if (!name.endsWith('.js') && !name.endsWith('.css')) continue
    const source = await readFile(new URL(name, directory), 'utf8')
    assert.doesNotMatch(source, /vms-link|LinkPoster|LinkSlide|domainOf/u, `${name} still mentions link UI`)
    // `kind` is compared against the removed type value only when quoted as a value.
    assert.doesNotMatch(source, /kind\s*[!=]==\s*'link'/u, `${name} still tests the link kind`)
    assert.doesNotMatch(source, /data-kind="link"/u, `${name} still styles the link kind`)
  }
})

test('timeline grid tiles show real thumbnails for media files', async () => {
  const { SessionTimeline } = await import('./src/client/timeline.js')
  const items = [
    { id: 'i1', relativePath: 'shots/a.png', kind: 'image', ext: 'png', source: 'local', size: 100, mtimeMs: 1 },
    { id: 'i2', relativePath: 'clips/b.mp4', kind: 'video', ext: 'mp4', source: 'local', size: 200, mtimeMs: 2 },
    { id: 'i3', relativePath: 'voice/c.mp3', kind: 'audio', ext: 'mp3', source: 'local', size: 50, mtimeMs: 3 },
    { id: 'i4', relativePath: 'docs/d.md', kind: 'document', ext: 'md', source: 'local', size: 20, mtimeMs: 4 },
  ]
  const nodes = [{
    seq: 1, time: 1_700_000_000_000, prompt: 'p', files: items.map(item => ({ path: item.relativePath, display: item.relativePath })),
  }]
  const html = renderToString(React.createElement(SessionTimeline, {
    nodes, items, layout: 'grid', sessionId: 's-1', onOpen() {}, onMenu() {},
  }))
  // An image tile is a real <img> pointing at the authenticated file route.
  assert.match(html, /<img[^>]+src="[^"]*vyra-media\/file[^"]*path=shots%2Fa\.png/u)
  assert.match(html, /loading="lazy"/u)
  // A video tile uses the first frame the browser renders itself.
  assert.match(html, /<video[^>]*src="[^"]*vyra-media\/file[^"]*path=clips%2Fb\.mp4/u)
  // Documents keep their type icon; they have no picture to show.
  assert.doesNotMatch(html, /<img[^>]+path=docs%2Fd\.md/u)
})

test('timeline grid falls back to the type icon when the file is gone', async () => {
  const { SessionTimeline } = await import('./src/client/timeline.js')
  const nodes = [{
    seq: 1,
    time: 1_700_000_000_000,
    prompt: 'p',
    files: [{ path: 'gone.png', display: 'gone.png' }],
  }]
  // `items` is empty, so the timeline cannot resolve the file: no image request.
  const html = renderToString(React.createElement(SessionTimeline, {
    nodes, items: [], layout: 'grid', sessionId: 's-1', onOpen() {}, onMenu() {},
  }))
  assert.doesNotMatch(html, /<img/u)
  assert.match(html, /is-missing/u)

  // An item that resolved but carries no path has nothing to fetch, so the tile
  // keeps its icon rather than requesting the route with an empty path.
  const pathless = [{ id: 'i1', kind: 'image', ext: 'png', source: 'local', size: 1, mtimeMs: 1 }]
  const pathlessHtml = renderToString(React.createElement(SessionTimeline, {
    nodes, items: pathless, layout: 'grid', sessionId: 's-1', onOpen() {}, onMenu() {},
  }))
  assert.doesNotMatch(pathlessHtml, /<img/u)
})

test('the list layout keeps icons instead of thumbnails', async () => {
  const { SessionTimeline } = await import('./src/client/timeline.js')
  const items = [
    { id: 'i1', relativePath: 'shots/a.png', kind: 'image', ext: 'png', source: 'local', size: 100, mtimeMs: 1 },
  ]
  const nodes = [{ seq: 1, time: 1_700_000_000_000, prompt: 'p', files: [{ path: 'shots/a.png', display: 'shots/a.png' }] }]
  const html = renderToString(React.createElement(SessionTimeline, {
    nodes, items, layout: 'list', sessionId: 's-1', onOpen() {}, onMenu() {},
  }))
  assert.doesNotMatch(html, /<img/u)
})

test('filterTurnsByTypes keeps only the chosen file kinds and drops empty turns', async () => {
  const { filterTurnsByTypes } = await import('./src/client/timeline.js')
  const nodes = [
    { seq: 1, time: 1_700_000_000_000, prompt: 'p1', files: [
      { path: 'a.png', display: 'a.png' }, { path: 'b.md', display: 'b.md' },
    ] },
    { seq: 2, time: 1_700_000_100_000, prompt: 'p2', files: [{ path: 'c.md', display: 'c.md' }] },
    { seq: 3, time: 1_700_000_200_000, prompt: 'p3', files: [{ path: 'd.jpeg', display: 'd.jpeg' }] },
  ]
  const images = filterTurnsByTypes(nodes, ['image'])
  assert.deepEqual(images.map(node => node.seq), [1, 3])
  assert.deepEqual(images[0].files.map(file => file.path), ['a.png'])
  assert.deepEqual(images[1].files.map(file => file.path), ['d.jpeg'], 'jpeg must count as an image')

  // No kinds chosen means no filtering: the timeline shows every turn.
  assert.equal(filterTurnsByTypes(nodes, []).length, 3)
  // A kind nobody produced leaves nothing to draw.
  assert.deepEqual(filterTurnsByTypes(nodes, ['video']), [])
  // The original nodes are never mutated.
  assert.equal(nodes[0].files.length, 2)
})

test('the timeline follows the type filter and says so when nothing matches', async () => {
  const { SessionTimeline } = await import('./src/client/timeline.js')
  const items = [
    { id: 'i1', relativePath: 'shots/a.png', kind: 'image', ext: 'png', source: 'local', size: 1, mtimeMs: 1 },
    { id: 'i2', relativePath: 'notes.md', kind: 'document', ext: 'md', source: 'local', size: 1, mtimeMs: 2 },
  ]
  const nodes = [{
    seq: 1, time: 1_700_000_000_000, prompt: 'p',
    files: [{ path: 'shots/a.png', display: 'shots/a.png' }, { path: 'notes.md', display: 'notes.md' }],
  }]

  // Only images: the markdown file is gone from the timeline.
  const imagesOnly = renderToString(React.createElement(SessionTimeline, {
    nodes, items, layout: 'grid', sessionId: 's-1', types: ['image'], onOpen() {}, onMenu() {},
  }))
  assert.match(imagesOnly, /a\.png/u)
  assert.doesNotMatch(imagesOnly, /notes\.md/u)

  // A kind nobody produced: an empty timeline that names the reason.
  const none = renderToString(React.createElement(SessionTimeline, {
    nodes, items, layout: 'grid', sessionId: 's-1', types: ['video'], onOpen() {}, onMenu() {},
  }))
  assert.match(none, /没有该类型的文件/u)
  assert.doesNotMatch(none, /还没有产出文件/u)
})

test('the inline player offers a draggable seek bar for video and audio', async () => {
  const { InlineMedia } = await import('./src/client/components.js')
  const video = { id: 'v1', relativePath: 'a.mp4', kind: 'video', ext: 'mp4', source: 'local', title: 'a.mp4' }
  const audio = { id: 'a1', relativePath: 'b.mp3', kind: 'audio', ext: 'mp3', source: 'local', title: 'b.mp3' }

  for (const item of [video, audio]) {
    const html = renderToString(React.createElement(InlineMedia, { item, sessionId: 's-1', onExpand() {} }))
    assert.match(html, /vms-seekbar/u, `${item.kind} has a seek bar`)
    assert.match(html, /type="range"/u, `${item.kind} seek bar is a range input`)
    // Dragging updates the UI; the element only seeks on release.
    assert.match(html, /vms-seek-time/u, `${item.kind} shows the time while dragging`)
  }
})

test('the preview overlay offers the same seek bar', async () => {
  const { NativeMedia } = await import('./src/client/components.js')
  const video = { id: 'v1', relativePath: 'a.mp4', kind: 'video', ext: 'mp4', source: 'local', title: 'a.mp4' }
  const audio = { id: 'a1', relativePath: 'b.mp3', kind: 'audio', ext: 'mp3', source: 'local', title: 'b.mp3' }
  for (const item of [video, audio]) {
    const html = renderToString(React.createElement(NativeMedia, { item, sessionId: 's-1' }))
    assert.match(html, /vms-seekbar/u, `${item.kind} overlay has a seek bar`)
    assert.match(html, /type="range"/u, `${item.kind} overlay seek bar is a range input`)
  }
  // The native controls stay: volume and fullscreen remain the browser's.
  assert.match(renderToString(React.createElement(NativeMedia, { item: video, sessionId: 's-1' })), /controls=""/u)
})

test('a seek is deferred while dragging and applied on release', async () => {
  const { seekIntent } = await import('./src/client/components.js')
  // Moving the handle: the label follows, the media must not be touched.
  assert.equal(seekIntent({ dragging: true, value: 42 }), 'label-only')
  assert.equal(seekIntent({ dragging: true, value: 77 }), 'label-only')
  // Release: this is the one write.
  assert.equal(seekIntent({ dragging: false, value: 77, released: true }), 'seek')
  // A click or keyboard step on a bar that was never dragged seeks at once.
  assert.equal(seekIntent({ dragging: false, value: 90 }), 'seek')
  // A malformed value never seeks.
  assert.equal(seekIntent({ dragging: false, value: Number.NaN }), 'ignore')
})

test('a chat file card sends media clicks to the panel preview', async () => {
  const { changedFilePathOf, installChangedFilePreview } = await import('./src/client/chat-preview.js')
  const { parseFileAddress, findItemByPath, toWorkspaceRelative } = await import('./src/client/helpers.js')

  // `absolute` file addresses (a chat card hands Host paths over) parse too.
  assert.deepEqual(parseFileAddress('dsh-resource://file/absolute/C:/work/a%20b.png'), {
    scope: 'absolute', sessionId: undefined, path: 'C:/work/a b.png',
  })
  assert.deepEqual(parseFileAddress('dsh-resource://file/session/s-1/docs/a.png'), {
    scope: 'session', sessionId: 's-1', path: 'docs/a.png',
  })
  assert.equal(parseFileAddress('dsh-resource://file/absolute/'), undefined)

  const items = [{ id: 'docs/a.png', relativePath: 'docs/a.png' }]
  assert.equal(findItemByPath(items, 'C:\\work', 'C:\\work\\docs\\a.png'), items[0])
  assert.equal(findItemByPath(items, 'C:\\work', 'docs/a.png'), items[0])
  assert.equal(findItemByPath(items, 'C:\\work', 'C:\\other\\a.png'), undefined)
  assert.equal(toWorkspaceRelative('/home/me/work', '/home/me/work/shot.mp4'), 'shot.mp4')

  // The card publishes its path through `aria-describedby` → hidden span.
  const label = { textContent: ' C:/work/shots/a.png ' }
  const button = {
    getAttribute: name => name === 'aria-describedby' ? 'row-1' : null,
  }
  const target = {
    closest: selector => selector === '[data-changed-files]' ? {} : selector === 'button' ? button : null,
    ownerDocument: { getElementById: id => id === 'row-1' ? label : null },
  }
  assert.equal(changedFilePathOf(target), 'C:/work/shots/a.png')

  const calls = []
  const doc = {
    addEventListener(type, handler, capture) { calls.push({ type, capture, handler }) },
    removeEventListener() {},
  }
  const opened = []
  const sidebar = {
    mounted: { getSnapshot: () => 'session-1' },
    openTab(kind, options) { opened.push({ kind, options }) },
  }
  const dispose = installChangedFilePreview({ sidebar, libraryKind: 'media', document: doc })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].type, 'click')
  assert.equal(calls[0].capture, true)

  const event = {
    button: 0, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true },
    stopPropagation() { this.stopped = true },
    target,
  }
  calls[0].handler(event)
  assert.equal(event.defaultPrevented, true)
  assert.equal(event.stopped, true)
  assert.deepEqual(opened, [{ kind: 'media', options: { params: { file: 'C:/work/shots/a.png' } } }])

  // A non-media row keeps the card's own review: nothing is intercepted.
  label.textContent = 'C:/work/notes.md'
  const markdownEvent = { ...event, defaultPrevented: false, stopped: false, target }
  calls[0].handler(markdownEvent)
  assert.equal(markdownEvent.defaultPrevented, false)
  assert.equal(markdownEvent.stopped, false)
  assert.equal(opened.length, 1)

  // Without a mounted Sidebar the click is left alone rather than swallowed.
  const unmounted = { ...sidebar, mounted: { getSnapshot: () => undefined } }
  const dispose2 = installChangedFilePreview({ sidebar: unmounted, libraryKind: 'media', document: doc })
  label.textContent = 'C:/work/shots/a.png'
  const orphan = { ...markdownEvent, defaultPrevented: false, stopped: false, target }
  calls[1].handler(orphan)
  assert.equal(orphan.defaultPrevented, false)
  dispose()
  dispose2()
})
