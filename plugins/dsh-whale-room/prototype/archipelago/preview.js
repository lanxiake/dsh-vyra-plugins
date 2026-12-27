import { createAtlas } from './map.js'
import { DOCK_NATIVE_ITEMS, DOCK_OWN_ITEMS } from '../src/dock-items.js'

const loading = document.querySelector('#load')
let frame, scene, pending
const atlas = createAtlas({
  preview: true,
  items: [...DOCK_NATIVE_ITEMS, ...DOCK_OWN_ITEMS],
  onClose() {
    scene?.setAtlasOpen(false)
    if (!scene) pending = loadIsland()
  },
  async onSelect(item) {
    await pending
    if (!scene) return
    if (item.id === 'island') {
      if (scene.state.sceneId !== 'island') await scene.switchScene('island')
      frame.focus()
    } else scene.handleDockClick(item.id)
  },
})

async function loadIsland() {
  loading.hidden = false
  loading.textContent = '正在抵达晴海小岛…'
  frame = document.createElement('iframe')
  frame.title = '鲸屋 · 晴海小岛'
  frame.src = '../index.html'
  frame.style.visibility = 'hidden'
  document.body.append(frame)
  const until = performance.now() + 45000
  while (frame.contentDocument?.body?.dataset.ready !== 'true') {
    if (performance.now() > until) {
      frame.remove()
      loading.innerHTML = '场景未能加载。<a href="./index.html">返回地图</a>'
      return
    }
    await new Promise(resolve => setTimeout(resolve, 80))
  }
  scene = frame.contentWindow.__whale
  const back = frame.contentDocument.createElement('button')
  back.className = 'btn'
  back.id = 'return-atlas'
  back.textContent = '云潮群岛'
  back.onclick = () => {
    if (scene.layoutEdit.on) scene.setLayoutEdit(false)
    scene.setAtlasOpen(true)
    atlas.open()
  }
  frame.contentDocument.querySelector('.actions').prepend(back)
  frame.style.visibility = 'visible'
  loading.hidden = true
  frame.focus()
}

loading.hidden = true
atlas.open()
