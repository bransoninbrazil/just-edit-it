import {app,bridge,$,esc,go,toast,options} from './ui.js'
import {login} from './pages/login.js'
import {home} from './pages/home.js'
import {edit} from './pages/edit.js'
import {settings} from './pages/settings.js'
import {adAccount} from './ads.js'
const root=$('#app')
const demo=bridge.demo
let serial=0,page={},returnTo='home',current=''
document.title=app.name
document.querySelector('link[rel=icon]').href='assets/icon/'+app.icon+'.svg'
if(demo){
  $('#playground').innerHTML=`<label>模拟<select aria-label="切换模拟状态">${options(Object.entries(demo.scenes).map(([id,name])=>({id,name})),demo.mode)}</select></label>`
  $('#playground select').onchange=e=>demo.switchTo(e.target.value)
}
function warning(message){
  root.innerHTML=`<section class="center"><h2>暂时无法打开</h2><p role="alert">${esc(message)}</p><button class="primary">返回首页</button></section>`
  $('button',root).onclick=()=>current==='home'?route():go('home')
}
async function open(file){
  if(page.locked?.()){toast('请先完成或取消当前操作。');return}
  try{
    const p=await bridge.openFile(file)
    go((p.kind==='pdf'?'scan/':'edit/')+encodeURIComponent(p.id))
  }catch(e){if(e.code!=='cancelled')(page.error||toast)(e.message)}
}
async function route(){
  const key=++serial
  page.destroy?.();page={};document.querySelector('dialog[open]')?.close()
  let dest=location.hash.slice(2)||demo?.entry||'home'
  try{
    const [account,prefs]=await Promise.all([bridge.account(),bridge.settings()])
    if(key!==serial)return
    adAccount(account)
    if(!account.loggedIn)dest='login'
    if(dest==='settings'&&current!=='settings'&&current!=='login')returnTo=current||'home'
    current=dest
    if(location.hash!=='#/'+dest)history.replaceState(null,'','#/'+dest)
    document.documentElement.dataset.theme=prefs.theme
    const [name,id]=dest.split('/')
    root.className='screen '+name
    root.replaceChildren()
    const ctx={root,account,prefs,id:decodeURIComponent(id||''),returnTo,open,route,active:()=>serial===key}
    const next=await ({login,home,settings,edit,scan:edit}[name]||home)(ctx)||{}
    if(key!==serial){next.destroy?.();return}
    page=next
    const balance=$('#balance')
    if(balance)balance.onclick=()=>page.locked?.()?toast('请先完成或取消当前操作。'):go('settings')
  }catch(e){if(key===serial)warning(e.message)}
}
window.addEventListener('hashchange',route)
document.addEventListener('dragover',e=>e.preventDefault())
document.addEventListener('drop',e=>e.preventDefault())
document.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]'))return
  const mod=e.metaKey||e.ctrlKey,k=e.key.toLowerCase()
  const field=e.target.matches('textarea,input,select,[contenteditable]')
  if(mod&&k==='o'&&current!=='login'){e.preventDefault();open();return}
  if(field&&k!=='escape')return
  page.key?.(e,k,mod)
})
// CREADUCK-API 换账号或退出时，界面跟着更新。
bridge.onAccountChange?.(a=>{
  adAccount(a)
  if(current==='login'){if(a.loggedIn)go('home')}
  else if(page.accountChanged&&a.loggedIn)page.accountChanged()
  else route()
})
window.addEventListener('keyup',e=>page.keyUp?.(e))
window.addEventListener('blur',()=>page.keyUp?.({key:' '}))
window.addEventListener('unhandledrejection',e=>{if(e.reason?.code){e.preventDefault();if(e.reason.code!=='cancelled')toast(e.reason.message)}})
route()
