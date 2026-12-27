import {$,$$,esc,mark,app,ic,btn,when,bridge,go,credits,header,toast,modal,rename} from '../ui.js'
import {adSlot} from '../ads.js'
let layout='grid',offset=0
export function home({root,account,open,active}){
  root.innerHTML=header(`<div class="brand">${mark()}${app.name}</div><span class="grow"></span>${credits(account)}<i class="divider"></i>${btn('prefs','gear','设置')}`)+`
  <div class="scroll"><div class="library">
    <section id="drop">
      <img src="assets/stack.svg" alt="" class="stack">
      <h1>拖入图片或 PDF</h1>
      <p>支持 PNG、JPG、WebP、HEIC 和 PDF</p>
      <button id="open" class="primary">${ic('folder')}打开文件<kbd>⌘O</kbd></button>
      <div id="fileError" role="alert" class="error"></div>
    </section>
    <div class="row recent-title"><h2>最近作品</h2><span class="grow"></span>
    <div class="seg">${btn('grid','grid','网格视图')}${btn('list','list','列表视图')}</div></div>
    <div id="library"></div>
    <div id="adMain" hidden></div>
  </div></div>`
  const drop=$('#drop'),shelf=$('#library'),scroll=$('.scroll')
  const error=m=>{$('#fileError').textContent=m;scroll.scrollTop=0}
  if(bridge.demo?.mode==='unsupported')error('暂不支持此文件，请选择 PNG、JPG、WebP 或 PDF。')
  $('#prefs').onclick=()=>go('settings')
  $('#open').onclick=()=>open()
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('dragging')}
  drop.ondragleave=e=>{if(!drop.contains(e.relatedTarget))drop.classList.remove('dragging')}
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('dragging');if(e.dataTransfer.files[0])open(e.dataTransfer.files[0])}
  const view=type=>{
    layout=type;shelf.className=type
    for(const id of ['grid','list'])$('#'+id).setAttribute('aria-pressed',type===id)
  }
  $('#grid').onclick=()=>view('grid');$('#list').onclick=()=>view('list');view(layout)
  function removeMenu(){shelf.querySelector('.menu')?.remove()}
  function outside(e){if(!e.target.closest('.menu,.more'))removeMenu()}
  document.addEventListener('pointerdown',outside)
  async function load(){
    const items=await bridge.projects()
    if(!active())return
    if(!items.length){shelf.innerHTML=`<div class="empty">${ic('image',24)}<strong>还没有作品</strong><p>打开第一张图片后，就能在这里继续编辑。</p></div>`;return}
    shelf.innerHTML=items.map((item,i)=>`<article>
      <button class="project" data-i="${i}">
      <span class="thumb"><img src="${esc(item.thumbUrl)}" alt="">${item.kind==='pdf'?'<span class="pdf-tag">PDF · '+item.pageCount+' 页</span>':''}</span>
      <span class="meta"><strong>${esc(item.name)}</strong><small>${when(item.updatedAt)}</small></span></button>
      ${btn('more'+i,'more','管理 '+esc(item.name),'more')}</article>`).join('')
    $$('article',shelf).forEach((el,i)=>{
      const item=items[i]
      $('.project',el).onclick=()=>go((item.kind==='pdf'?'scan/':'edit/')+encodeURIComponent(item.id))
      const toggle=$('.more',el)
      toggle.onclick=()=>{
        const shown=!!$('.menu',el);removeMenu();if(shown)return
        const menu=document.createElement('div')
        menu.className='menu'
        menu.innerHTML=`<button>${ic('edit')}重命名</button><button>${ic('copy')}复制作品</button><button class="low">${ic('trash')}删除作品</button>`
        el.append(menu)
        const [a,b,c]=$$('button',menu)
        a.onclick=()=>{removeMenu();toggle.focus();rename(item,load)}
        b.onclick=async()=>{removeMenu();await bridge.duplicateProject(item.id);await load();toast('已创建副本')}
        c.onclick=()=>{removeMenu();toggle.focus();modal(`<h2>删除作品？</h2><p>将删除「${esc(item.name)}」和它的全部版本，原始文件不受影响。</p>`,async()=>{await bridge.deleteProject(item.id);await load()},'删除作品',true)}
        if(menu.getBoundingClientRect().bottom>innerHeight)menu.classList.add('above')
        a.focus()
        menu.onfocusout=e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget)&&e.relatedTarget!==toggle)removeMenu()}
      }
    })
    scroll.scrollTop=offset
  }
  shelf.innerHTML='<div class="empty" role="status">正在加载最近作品…</div>'
  const removeAd=adSlot($('#adMain'),{id:'main.native',kind:'native',size:'std'})
  load().catch(e=>shelf.textContent=e.message)
  return {error,key(e,k){if(k==='escape'){const t=$('.menu')?.parentElement.querySelector('.more');removeMenu();t?.focus()}},destroy(){removeAd();document.removeEventListener('pointerdown',outside);offset=scroll.scrollTop}}
}