import {app,$,go,mark,ic,esc,bridge,header} from '../ui.js'
export function login({root,account,active}){
  root.innerHTML=header('','bare')+`<section class="welcome">
  <div class="print-wall" aria-hidden="true">
    <div class="print"><img alt="" src="assets/shop.jpg"><div class="edit-outline"><i></i><i></i><i></i><i></i></div></div>
    <img src="assets/gesture.svg" alt="" class="gesture">
    <img class="satellite" src="assets/spark.svg" alt="">
  </div>
  <div class="auth">${mark('auth-logo')}<h1>${app.name}</h1><p>圈出想改的地方，说说你的想法。</p><div id="auth" aria-live="polite"></div></div></section>`
  const box=$('#auth')
  let attempt=0
  function start(error){
    box.innerHTML=`${error?'<p class="error" role="alert">'+esc(error)+'</p>':''}<button class="primary wide" id="login">${error?'重新登录':account.hubInstalled?'使用 CREADUCK-API 的账号':'登录 CreaDuck'}${ic('arrow')}</button>
    <small>${account.hubInstalled?'使用本机客户端授权':'登录后使用账户积分改图'}</small>`
    $('#login').onclick=authorize
  }
  async function authorize(){
    const id=++attempt
    $('#login').disabled=true
    try{
      await bridge.login({onPending:({userCode})=>{
        if(id!==attempt||!active())return
        box.innerHTML=`<strong>等待授权</strong>${userCode?`<p>请在授权窗口确认以下授权码</p><output>${esc(userCode)}</output>`:'<p>请在 CREADUCK-API 里登录，完成后会自动继续</p>'}
        ${bridge.reopenLogin?`<button class="primary wide" id="reopen">${userCode?'重新打开授权页':'打开 CREADUCK-API'}</button>`:''}<button class="secondary wide" id="stop">取消登录</button>`
        if($('#reopen'))$('#reopen').onclick=()=>bridge.reopenLogin()
        $('#stop').onclick=()=>{attempt++;bridge.cancelLogin();start();$('#login').focus()}
        $('#stop').focus()
      }})
      if(id===attempt&&active())go('home')
    }catch(e){if(active()&&id===attempt)start(e.code==='cancelled'?null:e.message)}
  }
  start()
  if(['login-pending','login-denied','expired','login-offline'].includes(bridge.demo?.mode))authorize()
  return {key:(_,k)=>{if(k==='escape')$('#stop')?.click()},destroy(){attempt++;bridge.cancelLogin()}}
}