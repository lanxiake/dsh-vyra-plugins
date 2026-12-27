import { DOCK_ICONS } from '../src/icons.js'

// Only routing lives in the atlas. Panel state and all actions belong to DSH.
const places = [
  ['潮汐灯塔', 15, 24, 'tower', '找回上次的对话，查看今天的安排。', ['bookshelf','memo']],
  ['穹顶工作室', 51, 19, 'star', '和大肥鱼继续工作，或召集团队。', ['desk','bottle','fishtank']],
  ['风车工坊', 87, 27, 'mill', '管理工具，给工作台添些新能力。', ['pegboard','cart']],
  ['海风小屋', 11, 58, 'house', '调整工作环境，或让大肥鱼稍作休息。', ['toolbox','lamp','hammock']],
  ['白帆港', 88, 48, 'boat', '登上玻璃海的小船，或回到岛上散步。', ['portal-sea','island']],
]
// 建筑在原画中的百分比范围，与地标共用选择逻辑。
const sites = [[9,18,11,22],[41,21,23,24],[83,11,11,23],[3,61,13,15],[80,51,19,17]]
const paths = {
 tower:'M7 21h10L15 9H9L7 21Zm1-12h8V5l-4-3-4 3v4ZM3 6h2m14 0h2M10 14h4',
 star:'M12 1Q13 11 22 12Q13 13 12 23Q11 13 2 12Q11 11 12 1ZM4 2v4M2 4h4',
 mill:'M12 11 6 2 3 5l9 6 8-6-3-3-5 9-8 6 3 3 5-9 8 6-3 3-5-9ZM11 16l-1 6h4l-1-6',
 house:'M2 11 12 3l10 8M5 9v12h14V9M10 21v-7h4v7',
 boat:'M12 2 4 14h8ZM15 6v8h6ZM3 17h18l-3 4H6Z',
 arrow:'M4 12h16m-6-6 6 6-6 6', close:'m6 6 12 12M18 6 6 18',
 list:'M8 5h13M3 5h.1M8 12h13M3 12h.1M8 19h13M3 19h.1',
 eye:'M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 compass:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM16 6l-2 8-6 4 2-8Z',
}
const glyph = name => '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>'

export function createAtlas({ items, onSelect, onClose, preview = false }) {
  const actions = new Map(items.map(item => [item.id, item]))
  actions.set('island', {id:'island', label:'进入晴海小岛'})
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label','云潮群岛 · 世界地图')
  dialog.id = 'whale-atlas'
  dialog.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;border:0;padding:0;margin:0;background:#145168;overflow:hidden'
  const host = document.createElement('div')
  const root = host.attachShadow({mode:'open'})
  dialog.append(host)
  document.body.insertBefore(dialog, document.getElementById('whale-room-ui'))
  root.innerHTML = `
    <link rel="stylesheet" href="${new URL('./map.css',import.meta.url)}">
    <div class="atlas" tabindex="-1">
      <div class="scroll"><div class="land">
        <img src="${new URL('./isles.png',import.meta.url)}" alt="云潮群岛，木桥连起灯塔、穹顶温室、风车与港湾" draggable="false">
        ${sites.map(([x,y,w,h],i)=>`<span class="site" data-site="${i}" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%" aria-hidden="true"></span>`).join('')}
        ${places.map(([label,x,y,icon],i)=>`<button class="pin" style="left:${x}%;top:${y}%" data-place="${i}" aria-expanded="false">${glyph(icon)}${label}</button>`).join('')}
      </div></div>
      <div class="mast"><span>${glyph('compass')}</span><div><b>云潮群岛</b><small>WH​ALE　/　01</small></div></div>
      <div class="tools">
        <button data-control="list">${glyph('list')}<span>地点</span></button>
        <button data-control="eye" aria-label="欣赏风景" title="欣赏风景">${glyph('eye')}</button>
        <button data-control="exit" aria-label="关闭地图" title="关闭地图">${glyph('close')}</button>
      </div>
      <div class="bottom"><div class="caption">${preview?'独立预览 · 沿用鲸屋演示面板':'DSH · 工作空间'}<span>选择地标，打开对应功能</span></div>
        <button class="sail" data-action="island">进入晴海小岛 ${glyph('arrow')}</button>
      </div>
      <section hidden></section>
    </div>`
  const find = s => root.querySelector(s)
  const atlas = find('.atlas'), panel = find('section'), scroll = find('.scroll')
  const pins = [...root.querySelectorAll('.pin')]
  const link = find('link')
  let selected = null, previous = null, drag = null
  function reset(focus = false) {
    panel.hidden = true
    pins.forEach(pin=>pin.setAttribute('aria-expanded','false'))
    if (focus && previous?.isConnected) previous.focus({preventScroll:true})
    selected = null
  }
  function choose(index) {
    if (selected === index) return reset(true)
    reset()
    selected = index
    const list = index === -1
    previous = list ? find('[data-control=list]') : pins[index]
    if (!list) {
      previous.setAttribute('aria-expanded','true')
      const left = previous.offsetLeft - scroll.clientWidth/2
      scroll.scrollTo({left,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
    }
    const [title,,,,description,ids] = list ? ['群岛航线',0,0,'','选择一座建筑，查看可用功能。',[]] : places[index]
    const buttons = list ? places.map(([label,,,symbol,,keys],i)=>`<button data-place="${i}">${glyph(symbol)}<b>${label}</b><small>${keys.map(k=>actions.get(k)?.label).join(' · ')}</small></button>`).join('') :
      ids.map(id=>actions.get(id)).filter(Boolean).map(a=>`<button data-action="${a.id}">${DOCK_ICONS[a.icon] || glyph('compass')}${a.label}</button>`).join('')
    panel.innerHTML = `<button class="dismiss" data-control="back" aria-label="收起">${glyph('close')}</button><h2>${title}</h2><p>${description}</p><div class="${list?'routes':'links'}">${buttons}</div>`
    panel.hidden=false
    panel.querySelector('div button')?.focus({preventScroll:true})
  }
  function toggleArt(){
    reset()
    const art=atlas.classList.toggle('art')
    find('[data-control=eye]').setAttribute('aria-label',art?'显示地标':'欣赏风景')
  }
  function close(){
    if(!dialog.open)return
    dialog.close()
    onClose?.()
  }
  root.addEventListener('click',e=>{
    if(scroll.contains(e.target) && moved && e.detail)return
    if(e.target.dataset.site!==undefined)return choose(Number(e.target.dataset.site))
    const b=e.target.closest('button')
    if(!b){if(!panel.contains(e.target))reset();return}
    if(b.dataset.place!==undefined)return choose(Number(b.dataset.place))
    const item=actions.get(b.dataset.action)
    if(item){close();onSelect(item);return}
    switch(b.dataset.control){
      case 'back':reset(true);break
      case 'list':choose(-1);break
      case 'eye':toggleArt();break
      case 'exit':close();break
    }
  })
  dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape')back(e)
  })
  dialog.addEventListener('cancel',back)
  function back(e){
    e.stopPropagation()
    e.preventDefault()
    if(!panel.hidden)reset(true)
    else if(atlas.classList.contains('art'))toggleArt()
    else close()
  }
  let moved=false
  scroll.addEventListener('pointerdown',e=>{
    moved=false
    if(e.pointerType!=='mouse'||e.target.closest('button'))return
    drag={x:e.clientX,y:e.clientY,left:scroll.scrollLeft,top:scroll.scrollTop}
    e.target.setPointerCapture(e.pointerId)
  })
  scroll.addEventListener('pointermove',e=>{
    if(drag && Math.hypot(drag.x-e.clientX,drag.y-e.clientY)>5)moved=true
    if(drag && moved)scroll.scrollTo(drag.left+drag.x-e.clientX,drag.top+drag.y-e.clientY)
  })
  scroll.addEventListener('lostpointercapture',()=>{drag=null})
  function center(){
    scroll.scrollLeft=(scroll.scrollWidth-scroll.clientWidth)/2
    scroll.scrollTop=Math.min(scroll.scrollHeight*.08,(scroll.scrollHeight-scroll.clientHeight)/2)
  }
  const resize=new ResizeObserver(()=>{
    if(!dialog.open)return
    center()
    if(selected>=0 && selected!==null)scroll.scrollLeft=pins[selected].offsetLeft-scroll.clientWidth/2
  })
  resize.observe(scroll)
  link.onload=center
  find('img').onerror=()=>choose(-1)
  return {
    open(){
      reset()
      if(atlas.classList.contains('art'))toggleArt()
      dialog.showModal()
      center()
      atlas.focus({preventScroll:true})
    },
    get active(){return dialog.open},
    destroy(){resize.disconnect();close();dialog.remove()},
  }
}
