const $ = s => document.querySelector(s)
const sea = $('#sea'), stage = $('#stage'), input = $('input')
const paths = {
 home:'M3 10 12 3l9 7v10H3Z M9 20v-7h6v7',
 studio:'M3 4h18v13H3Z M8 21h8m-4-4v4 M7 8h6m-6 4h10',
 files:'M2 6h8l2 2h10l-2 12H3Z M3 6V4h7l2 2h8v2',
 team:'M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M3 21v-2a6 6 0 0 1 6-5h4a6 6 0 0 1 6 5v2 M18 5q5 3 0 6m1 3q4 1 3 6',
 task:'M5 4h14v17H5Z M9 3h6v4H9Z M8 14l3 3 5-6',
 apps:'M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h7v7h-7Z',
 view:'M2 7h5l2-3h6l2 3h5v13H2Z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
 env:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
 system:'M3 7h9m4 0h5M3 17h4m4 0h10M16 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
 spark:'M10 3q0 9 8 10-8 1-8 9 0-8-8-9 8-1 8-10Z M19 2v6m-3-3h6',
 send:'M12 20V4M5 11l7-7 7 7',close:'M5 5l14 14M19 5 5 19',arrow:'M4 12h16m-7-7 7 7-7 7',
 image:'M3 4h18v16H3Z M3 17l6-7 4 5 3-3 5 6M17 8h.1'
}
const icon=(key,size=20)=>'<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[key]+'"/></svg>'
const names={home:'海岛',studio:'工作室',files:'文件',team:'伙伴',task:'任务',apps:'应用'}
const periods={auto:'自动',dawn:'清晨',day:'白天',golden:'黄昏',night:'夜晚'}
const scenes=Object.keys(periods).slice(1)
const cameras={fixed:'全景',follow:'跟随',near:'近景'}
const btn=(id,text,cls='')=>'<button data-go="'+id+'" class="'+cls+'">'+text+'</button>'
const line=(id,title,desc,symbol,selected=false)=>btn(id,icon(symbol)+'<div>'+title+'<span class="sub">'+desc+'</span></div>'+icon('arrow',16),'line '+(selected?'sel':''))
const head=(name,cap='WHALE WORLD　 /　 演示')=>'<div class="head"><div><small>'+cap+'</small><h2>'+name+'</h2></div><button data-go="home" aria-label="返回海岛">'+icon('close')+'</button></div>'
const people=[['鲸','大肥鱼','主伙伴','协调与汇报'],['岚','岚','工程师','场景开发'],['夏','小夏','设计师','光影审阅'],['屿','南屿','研究员','资料核对'],['禾','阿禾','管家','整理文件']]
const offline=location.protocol==='file:'
let page='home',live=false,period='auto',cam='fixed',asset='day',quiet=false,solo=false,wide=false,hideCard=false
let job='draft',picked=new Set(scenes),done=[],timer,toastTimer
const status={draft:'待委托',review:'等待确认',running:'整理中',paused:'已暂停',manual:'用户接管',complete:'已归档',cancel:'已取消',undo:'已撤销'}
const labels={studio:'海岛光影 · 素材评审',files:'下载目录',task:'整理海岛素材',team:'伙伴小队',view:'镜头',env:'天空与时间',system:'控制中心',apps:'应用中心'}
function send(type,payload={}){if(live)sea.contentWindow.postMessage({source:'whale-host',type,...payload},location.origin)}
function toast(msg){$('#notice').textContent=msg;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#notice').textContent='',3200)}
function clock(){
 const d=new Date(), h=d.getHours()+d.getMinutes()/60
 const phase=period==='auto'?(h<5||h>=19.33?'night':h<8?'dawn':h<16.5?'day':'golden'):period
 document.body.style.backgroundImage='url(skypreview-'+phase+'.jpg)'
 $('[data-go=env]').innerHTML=icon('env',17)+periods[phase]+'　'+d.toTimeString().slice(0,5)
 $('[data-go=view]').innerHTML=icon('view',17)+cameras[cam]
 $('[data-go=system]').innerHTML=icon('system')
}
function view(mode){
 cam=mode
 send('camera',{mode:cam==='follow'?'follow':'fixed'})
 if(cam!=='follow')send('camera-view',{scene:'island',animate:!matchMedia('(prefers-reduced-motion: reduce)').matches,view:{yaw:0,pitch:0,zoom:mode==='near'?.57:1}})
 clock()
}
function work(){
 return head(labels.studio,'STUDIO　 /　 鲸屋项目')+'<div class="grid"><aside>'+scenes.map(k=>line('asset-'+k,periods[k],k+'.jpg','image',asset===k)).join('')+'</aside><article><img alt="'+periods[asset]+'海岛预览" src="skypreview-'+asset+'.jpg"><div class="head"><div>'+periods[asset]+'　<span class="sub">晴海小岛　 /　 1440 × 810</span></div>'+btn('wide',wide?'还原布局':'专注预览','ghost')+btn('preview','进入场景','primary')+'</div></article><aside><span class="tag">项目记录 · 演示</span><h3>大肥鱼</h3><p>四个时段的截图都在这里。你可以逐张对照，再把选中的版本收进项目。</p><div class="history">01　场景快照已生成</div><div class="history">02　归档任务 · '+status[job]+'</div><div class="foot">'+btn('files','选择素材 '+icon('arrow',16),'primary')+'</div></aside></div>'
}
function files(){
 const locked=['running','paused','review'].includes(job)||done.length>0
 return head(labels.files,'FILES　 /　 模拟文件')+'<p>下载 / 鲸屋　·　'+(4-done.length)+' 个文件</p>'+scenes.map(k=>'<label class="line"><input type="checkbox" value="'+k+'" '+(picked.has(k)?'checked ':'')+(locked?'disabled':'')+'>'+icon('image')+'<div>'+periods[k]+' · '+k+'.jpg<span class="sub">'+(done.includes(k)?'已移至项目 / 海岛光影':'下载 / 鲸屋')+'</span></div></label>').join('')+'<div class="foot">'+(locked?btn('task','查看任务','primary'):btn('review','预览归档 '+icon('arrow',16),'primary'))+'</div>'
}
function task(){
 let html=head(labels.task,'TASK　 /　 本地模拟 · 01')+'<div class="row"><span class="badge">'+(solo?'大肥鱼':'阿禾 · 管家')+'</span><span class="pill">'+status[job]+'</span></div>'
 if(job==='draft'||job==='undo')return html+'<p>可将下载目录里的四张截图归档至项目，保留原文件名。</p>'+btn('files','选择文件','primary')
 html+='<p>下载 / 鲸屋　 →　项目 / 海岛光影<br>仅移动所选文件，不覆盖同名文件。</p>'
 if(job!=='review')html+='<progress value="'+done.length+'" max="'+picked.size+'"></progress><p>'+done.length+' / '+picked.size+' 项已归档</p>'
 html+=[...picked].map(k=>'<div class="history">'+k+'.jpg　<span class="mint">'+(done.includes(k)?'已校验':'未移动')+'</span></div>').join('')
 const actions={
 review:btn('reject','拒绝')+btn('edit','改选','ghost')+btn('run','仅本次允许 · '+picked.size+' 项','primary'),
 running:btn('pause','暂停','primary')+btn('cancel','取消任务','ghost'),
 paused:btn('run','继续','primary')+btn('manual','我来接管','ghost')+btn('cancel','取消任务'),
 manual:btn('step','手动移动下一项','primary')+btn('cancel','结束接管'),
 complete:btn('studio','查看成果','primary'),cancel:btn('edit','重新选择','ghost')}
 html+='<div class="row foot">'+actions[job]+(done.length&&['complete','manual','cancel'].includes(job)?btn('undo','撤销已移动项','ghost'):'')+'</div>'
 return html+'<span class="sub foot">仅在当前页面模拟，关闭面板后任务继续。刷新重置。</span>'
}
function panel(){
 switch(page){
 case 'files':return files()
 case 'task':return task()
 case 'team':return head(labels.team,'CREW　 /　 角色演示')+(solo?people.slice(0,1):people).map(([id,name,role,focus],i)=>'<div class="line"><span class="avatar">'+id+'</span><div>'+name+' · '+role+'<span class="sub">'+focus+'</span></div><span class="badge">'+((solo||i===4)?status[job]:i?'待命':'在线')+'</span></div>').join('')+'<div class="row foot">'+btn('solo',solo?'显示全队':'单伙伴模式','ghost')+btn('greet','打招呼','primary')+'</div>'
 case 'apps':return head(labels.apps,'APPS　 /　 样机内应用')+line('studio','光影工作室','预览项目与素材','studio')+line('files','文件中心','选择与归档截图','files')+line('task','任务中心',status[job],'task')+line('system','控制中心','通知与恢复','system')+'<p>外部应用和 Windows 窗口尚未接入。</p>'
 case 'env':return head(labels.env,'SKY　 /　 环境预览')+Object.entries(periods).map(([k,v])=>line('time-'+k,v,{auto:'跟随本地时钟',dawn:'06:00　晨光',day:'12:00　晴海',golden:'18:18　落日',night:'23:00　月牙'}[k],'env',k===period)).join('')
 case 'view':return head(labels.view,'CAMERA　 /　 '+(live?'实时 3D':'静态预览'))+(live?Object.entries(cameras).map(([k,v])=>line('cam-'+k,v,{fixed:'返回全岛构图',follow:'跟随伙伴 · WASD 移动',near:'拉近岛心'}[k],'view',k===cam)).join(''):'<p>实时镜头需通过本地 HTTP 服务访问。离线可切换时段和体验工作流程。</p>')+line('clean','观景模式','隐藏伙伴消息，按 Esc 恢复','home')
 case 'system':return head(labels.system,'SYSTEM　 /　 体验设置')+line('quiet',quiet?'恢复通知':'专注免打扰',quiet?'完成提示已静音':'仅控制样机内任务提示','task')+line('env','环境时间',periods[period],'env')+line('view','镜头与观景',cameras[cam],'view')+line('stop','停止委托','停止后续模拟移动，保留已完成项','close')+'<p>没有连接 Windows 服务、模型或麦克风。关闭页面即可退出。</p>'
 }
}
function greeting(){
 const active=!['draft','undo'].includes(job)
 const title=active?'归档任务 · '+status[job]:'欢迎回来，搭档。'
 const summary=active?'已归档 '+done.length+' / '+picked.size+' 项。可随时查看清单和处理记录。':'上次的海岛光影项目还开着。<br>四张场景快照已就绪，要一起看看吗？'
 return '<h1>'+title+'</h1><p>'+summary+'</p><div class="row">'+btn(active?'task':'studio',(active?'查看任务':'继续工作')+' '+icon('arrow',17),'primary')
}
function render(){
 $('#dock').innerHTML=Object.entries(names).map(([k,v])=>btn(k,icon(k,21)+v,page===k?'active':'')).join('')
 stage.innerHTML=page==='home'?(hideCard?'':'<section class="welcome glass"><span class="tag"><i class="dot"></i>大肥鱼　 /　晴海小岛</span>'+greeting()+btn('team','看看伙伴','ghost')+btn('clean','收起')+'</div><span class="sub foot">'+(live?'实时 3D':'静态预览')+'　·　任务与文件为演示数据</span></section>'):page==='studio'?'<section class="studio glass '+(wide?'wide':'')+'">'+work()+'</section>':'<section class="sheet glass">'+panel()+'</section>'
}
function step(){
 const next=[...picked].find(k=>!done.includes(k))
 if(next)done.push(next)
 if(done.length===picked.size){clearInterval(timer);job='complete';send('action',{action:'wave'});if(!quiet)toast('归档完成 · 可在任务中心撤销')}
 if(['home','task','files','team','studio'].includes(page))render()
}
function go(id){
 clearTimeout(toastTimer)
 document.getElementById("notice").textContent=''
 if(live && ['pause','manual','cancel','stop','undo'].includes(id)){
  sea.contentWindow.__whale.character.stop()
  sea.contentWindow.__whale.hideBubble()
 }
 send('keys-clear')
 if(id.startsWith('asset-'))asset=id.slice(6)
 else if(id==='wide')wide=!wide
 else if(id==='quiet')quiet=!quiet
 else if(id==='solo')solo=!solo
 else if(id==='clean'){hideCard=true;page='home'}
 else if(id==='greet'){send('action',{action:'wave'});toast('大肥鱼　·　嗨，今天一起做点什么？');page='home'}
 else if(id.startsWith('cam-')){view(id.slice(4));page='home';hideCard=true}
 else if(id.startsWith('time-')||id==='preview'){
  period=id==='preview'?asset:id.slice(5);clock();if(live)sea.contentWindow.__whale.setTimeOfDay(period==='auto'?null:period)
  page='home';hideCard=true
 }else if(['review','run','pause','cancel','reject','manual','edit','undo','step','stop'].includes(id)){
  if(id==='review'&&!picked.size)return toast('请先选择至少一个文件')
  clearInterval(timer);page='task'
  if(id==='run'){job='running';timer=setInterval(step,1900);send('action',{action:'type'})}
  else if(id==='step')step()
  else if(id==='edit'||id==='reject'){job='draft';page='files';if(id==='reject')toast('已拒绝，没有移动文件')}
  else if(id==='undo'){done=[];job='undo';toast('已恢复至下载目录')}
  else if(id==='stop'){if(['running','paused','manual','review'].includes(job))job='cancel';send('keys-clear')}
  else job={pause:'paused',cancel:'cancel',review:'review',manual:'manual'}[id]
 }else{
  page=id;hideCard=false;wide=false
  if(page==='studio')send('action',{action:'think'})
  if(page==='home')view('fixed')
 }
 render()
}
document.addEventListener('change',e=>{if(e.target.type==='checkbox'){const k=e.target.value;if(e.target.checked)picked.add(k);else picked.delete(k)}})
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-go]')
 if(el)return go(el.dataset.go)
 if(e.target===document.body||e.target===document.documentElement){
  if(page!=='home')go('home')
  else send('click',{x:e.clientX,y:e.clientY})
 }
})
$('#cmd').onsubmit=e=>{
 e.preventDefault();const s=input.value.trim();if(!s)return input.focus()
 input.value='';input.blur()
 if(/整理|归档|下载|文件/.test(s))go('files')
 else if(/继续|项目|工作|素材/.test(s))go('studio')
 else if(/任务|进度/.test(s))go('task')
 else if(/伙伴|团队/.test(s))go('team')
 else if(/你好|招呼/.test(s))go('greet')
 else if(/时间|天空|白天|夜晚/.test(s))go('env')
 else toast('演示指令可试「继续项目」「整理下载目录」「查看任务」')
}
window.addEventListener('keydown',e=>{
 if(e.key==='Escape'){input.blur();go('home');return}
 if(e.target===input)return
 if(e.key==='/'){e.preventDefault();input.focus()}
 if(!e.repeat&&page==='home'&&/^Key[WASD]$/.test(e.code))send('key',{code:e.code,down:true})
})
window.addEventListener('keyup',e=>{if(/^Key[WASD]$/.test(e.code))send('key',{code:e.code,down:false})})
window.addEventListener('blur',()=>send('keys-clear'))
window.addEventListener('message',e=>{
 if(e.origin!==location.origin||e.source!==sea.contentWindow||e.data?.source!=='whale-frame')return
 if(e.data.type==='ready'){live=true;sea.style.opacity=1;sea.contentWindow.__whale.hideBubble();sea.contentWindow.__whale.setTimeOfDay(period==='auto'?null:period);render()}
 if(e.data.type==='camera'){cam=e.data.mode;clock()}
})
$('#spark').innerHTML=icon('spark',24);$('#cmd button').innerHTML=icon('send')
clock();setInterval(clock,15000);render()
if(!offline)sea.src='../index.html?embed=1&mode=immersive'
