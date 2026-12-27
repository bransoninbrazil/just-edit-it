import {$,$$,esc,ic} from '../ui.js'
export function strip(host,page,choose,review){
  host.innerHTML=`<div class="versionTitle">${ic('layers')}<span>版本记录</span></div><div class="versions">${page.versions.map((v,i)=>`<button data-idx="${i}" aria-pressed="${v.id===page.currentVersionId}"><img alt="" src="${esc(v.imageUrl)}"><span>${i?i+' · ':''}${esc(v.label)}</span></button>`).join('')}</div>${page.candidates?.length?`<button class="secondary" id="review">待挑选 · ${page.candidates.length} 张</button>`:''}`
  if($('#review',host))$('#review',host).onclick=review
  $$('.versions button',host).forEach((b,i)=>b.onclick=()=>choose(page.versions[i].id))
  $('[aria-pressed=true]',host)?.scrollIntoView({block:'nearest',inline:'nearest'})
}
export function pick(candidates,commit,cancel){
  const d=document.createElement('dialog')
  d.className='picking'
  d.setAttribute('aria-labelledby','pickTitle')
  d.innerHTML=`<h2 id="pickTitle">选择一个版本</h2><p>选中的图片会加入版本记录，其余的留在「待挑选」里，不会丢。</p>
    <div class="picks">${candidates.map((v,i)=>`<button><img src="${esc(v.imageUrl)}" alt="预览 ${i+1}"><span>方案 ${i+1}</span></button>`).join('')}</div>
    <p class="error" role="alert"></p><button class="secondary">保留当前版本</button>`
  d.oncancel=e=>{e.preventDefault();cancel();d.close()}
  // close 事件会晚一拍，直接移除，免得点到旧窗口。
  const close=d.close.bind(d)
  d.close=()=>{close();d.remove()}
  $('.secondary',d).onclick=()=>{cancel();d.close()}
  $$('.picks button',d).forEach((b,i)=>b.onclick=async()=>{
    for(const bt of $$('button',d))bt.disabled=true
    d.oncancel=e=>e.preventDefault()
    try{await commit(candidates[i]);d.close()}catch(err){
      $('.error',d).textContent=err.message+' 请重新选择。'
      for(const bt of $$('button',d))bt.disabled=false
      d.oncancel=e=>{e.preventDefault();cancel();d.close()}
    }
  })
  document.body.append(d);d.showModal()
}