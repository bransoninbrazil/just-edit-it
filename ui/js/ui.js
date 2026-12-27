import * as bridge from './bridge.js'
import {app} from './config.js'
import {ic} from './icons.js'
export {app,ic,bridge}
export const $=(s,el=document)=>el.querySelector(s)
export const $$=(s,el=document)=>[...el.querySelectorAll(s)]
export const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const fmt=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2})
// 断网时查不到余额，不能显示成 0。
export const sum=a=>a.credits==null?'离线':fmt(a.credits)+' 积分'
export const mark=(style='mark')=>`<img class="${style}" alt="" src="assets/icon/${app.icon}.svg">`
export const btn=(id,icon,label,cls='')=>`<button type="button" class="icon ${cls}" id="${id}" title="${label}" aria-label="${label}">${ic(icon)}</button>`
export function credits(a){return `<button class="credit ${a.lowBalance?'low':''}" id="balance" title="账户与积分">${ic('coin')}<span>${sum(a)}</span></button>`}
export function header(inner,cls=''){return `<header class="bar ${cls}">${inner}</header>`}
let notice
export function toast(s){
  clearTimeout(notice);$('#notice').textContent=s
  notice=setTimeout(()=>$('#notice').textContent='',3200)
}
export function go(where){location.hash='#/'+where}
export function options(items,key){
  return items.map(({id,name})=>`<option value="${esc(id)}" ${id==key?'selected':''}>${esc(name)}</option>`).join('')
}
export function segmented(key,items,value){
  return `<div class="seg" aria-label="${key}" role="group">${items.map(([id,label])=>`<button data-v="${id}" aria-pressed="${id==value}">${label}</button>`).join('')}</div>`
}
export function modal(content,save,caption='确认',danger=false,dismiss='取消'){
  const el=document.createElement('dialog')
  const returnTo=document.activeElement
  el.setAttribute('aria-labelledby','modal-title')
  el.innerHTML=`<form>${content}<p class="error" role="alert"></p><div class="row end">
  ${save?`<button type="button" class="ghost" id="dismiss">${dismiss}</button>`:''}
  <button type="submit" class="${danger?'danger':'primary'}">${caption}</button></div></form>`
  $('h2',el).id='modal-title'
  document.body.append(el)
  el.onclose=()=>{el.remove();returnTo?.focus()}
  $('#dismiss',el)?.addEventListener('click',()=>el.close())
  el.onsubmit=async e=>{
    e.preventDefault()
    const submit=$('[type=submit]',el)
    submit.disabled=true
    try{await save?.(el);el.close()}catch(err){$('.error',el).textContent=err.message;$('input',el)?.focus()}finally{submit.disabled=false}
  }
  el.showModal();$('input',el)?.select()
  return el
}
export function rename(item,done){
  modal(`<h2>重命名作品</h2><label>作品名称<input id="titleInput" maxlength="100" required value="${esc(item.name)}"></label>`,async d=>{
    const name=$('#titleInput',d).value.trim()
    if(!name)throw Error('请输入作品名称。')
    await bridge.renameProject(item.id,name);done(name)
  },'保存')
}
export function when(time){
  const minutes=Math.max(0,Math.floor((Date.now()-new Date(time))/60000))
  return minutes<1?'刚刚':minutes<60?minutes+' 分钟前':minutes<1440?Math.floor(minutes/60)+' 小时前':Math.floor(minutes/1440)+' 天前'
}
// Keep the theme file byte-identical. Scale its own desktop type tokens from
// the browser font preference instead of enlarging only fixed-height controls.
const html=document.documentElement
const tokenNames=['display','title','section','body','reading','control','caption']
const typeTokens=tokenNames.map(key=>'--type-'+key).map(key=>[key,getComputedStyle(html).getPropertyValue(key)])
function scaleType(){
  const n=parseFloat(getComputedStyle(html).fontSize)
  html.toggleAttribute('data-large',n>19)
  for(const [k,token] of typeTokens){
    if(n<=16)html.style.removeProperty(k)
    else html.style.setProperty(k,token.replace(/(\d+)px/g,(_,s)=>Number(s)/16+'rem'))
  }
}
scaleType()
window.addEventListener('resize',scaleType)
