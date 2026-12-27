import {app,$,$$,esc,ic,header,btn,mark,fmt,sum,bridge,options,segmented,modal,go,toast} from '../ui.js'
import {adSlot} from '../ads.js'
export async function settings({root,account:a,prefs:p,returnTo,active}){
  const models=await bridge.models()
  if(!active())return
  const section=(title,content)=>`<section><h2>${title}</h2><div class="box">${content}</div></section>`
  const field=(label,control)=>`<div class="field"><strong>${label}</strong>${control}</div>`
  root.innerHTML=header(`${btn('back','back','返回')}<strong>设置</strong>`)+`<div class="scroll"><div class="prefs">
  ${section('账户与积分',`<div class="field">
  <div class="row"><span class="avatar">${ic('user',24)}</span><div><strong>${esc(a.email)}</strong><small>${a.managedByHub?'账号由 CREADUCK-API 管理':'CreaDuck 账号'}</small></div></div>
  <button class="ghost" id="logout">退出登录</button></div>
  <div class="field"><div class="row"><span class="coin">${ic('coin',24)}</span><strong id="sum"></strong><small id="rmb"></small></div><button class="primary" id="topup">充值</button></div>`)}
  ${section('改图偏好',field('默认模型',`<div class="opt"><select aria-label="默认模型" id="model">${options(models,p.model)}</select><small id="desc"></small></div>`)+
  field('每次生成',segmented('每次生成',[1,2,3,4].map(n=>[n,n+' 张']),p.count))+
  field('作品保存位置',`<div class="row"><span class="path">${esc(p.folder)}</span><button id="folder" class="secondary">更改位置</button></div>`))}
  ${section('外观',`<div class="themes">${[['system','跟随系统'],['light','浅色'],['dark','深色']].map(([id,name])=>`<button data-theme-id="${id}" aria-pressed="${p.theme===id}"><span class="sample ${id}"></span>${name}</button>`).join('')}</div>`)}
  ${section('关于',`<div class="field"><div class="row">${mark()}<strong>${app.name}</strong><small>版本 ${app.version}</small></div><div class="row"><button class="ghost" id="about">署名与法律文件</button><button class="ghost" id="licenses">开源许可</button><button id="update" class="secondary">检查更新</button></div></div>`)}
  <div id="adSettings" hidden></div>
  </div></div>`
  const removeAd=adSlot($('#adSettings'),{id:'settings.banner',kind:'banner',size:'small'})
  function balance(){
    $('#sum').textContent=sum(a)+(a.lowBalance?' · 余额不足':'')
    $('#sum').classList.toggle('low',a.lowBalance)
    $('#rmb').textContent=a.credits==null?'':'约 ¥'+(a.credits/a.creditsPerCny).toFixed(2)
  }
  balance()
  $('#back').onclick=()=>go(returnTo)
  $('#logout').onclick=async()=>{await bridge.logout();go('login')}
  const refresh=async()=>{a=await bridge.account();if(active())balance()}
  // 充值在浏览器里完成，回到软件时再查一次余额。
  const focused=()=>refresh().catch(()=>{})
  window.addEventListener('focus',focused)
  $('#topup').onclick=async()=>{await bridge.openTopup();await refresh()}
  async function patch(k,v){
    await bridge.saveSettings({[k]:v});p[k]=v
  }
  function note(){
    const m=models.find(m=>m.id===p.model)||models[0]
    if(!m){$('#desc').textContent='现在没有可用的 AI 模型';return}
    $('#desc').textContent=(m.creditsPerImage==null?'暂时查不到价格':fmt(m.creditsPerImage)+' 积分起 / 张')+' · '+m.note
  }
  note()
  $('#model').onchange=async e=>{await patch('model',e.target.value);note()}
  for(const button of $$('[data-v],[data-theme-id]'))button.onclick=async()=>{
    if(button.dataset.v)await patch('count',Number(button.dataset.v))
    else {await patch('theme',button.dataset.themeId);document.documentElement.dataset.theme=p.theme}
    for(const b of $$('button',button.parentElement))b.setAttribute('aria-pressed',button===b)
  }
  $('#folder').onclick=async()=>{const folder=await bridge.chooseFolder();if(folder){await patch('folder',folder);$('.path').textContent=folder}}
  $('#about').onclick=()=>bridge.about()
  $('#licenses').onclick=async()=>{
    const data=await bridge.licenses()
    const el=modal(`<h2>开源许可</h2><p>以下是随软件分发的全部开源组件。</p><button type="button" class="secondary" id="browserLicenses">查看 Chromium 和 FFmpeg 的许可</button>`+data.map(x=>`<strong>${esc(x.name)}</strong><p>${esc(x.copyright)}</p><p>${esc(x.license)}</p>${x.text?`<details><summary>许可原文</summary><pre>${esc(x.text)}</pre></details>`:''}`).join(''),null,'完成')
    $('#browserLicenses',el).onclick=()=>bridge.openBrowserLicenses()
  }
  $('#update').onclick=async()=>{const u=await bridge.checkUpdate();toast(u.available?`有新版本 ${u.latest}，请在 CREADUCK-API 商城里更新`:'已经是最新版本')}
  return {key(e,k){if(k==='escape')go(returnTo)},destroy(){removeAd();window.removeEventListener('focus',focused)}}
}