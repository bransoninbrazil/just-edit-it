import {app,$,$$,esc,ic,btn,header,credits,sum,bridge,go,rename,fmt,toast,modal,segmented} from '../ui.js'
import {stage} from '../editor/stage.js'
import {tools,samples,panels,composer,operations,relight,ratios} from '../editor/tools.js'
import {strip,pick} from '../editor/versions.js'
export async function edit(ctx){
  const {root,id,account,prefs,active,open}=ctx
  const demo=bridge.demo?.mode
  let doc,models,fonts
  const back=btn('back','back','返回首页')
  function empty(title,detail,notice='',img=''){
    root.innerHTML=header(back+'<strong>工作台</strong>')+`<div class="center">${img?'<img class="paper" src="'+esc(img)+'" alt="文档封面">':ic('image',40)}
    <h2>${esc(title)}</h2><p>${esc(detail)}</p>${notice?'<small>'+notice+'</small>':''}
    <button id="another" class="primary">打开其他文件</button></div>`
    $('#back').onclick=()=>go('home');$('#another').onclick=()=>open()
  }
  root.innerHTML=header(back)+`<div class="center" role="status"><span class="spinner"></span>正在载入画布…</div>`
  $('#back').onclick=()=>go('home')
  const notice='请只修改你有权修改的资料'
  try{
    ;[doc,models,fonts]=await Promise.all([bridge.project(id),bridge.models(),bridge.fonts()])
  }catch(e){
    if(active())empty(e.code==='encrypted_pdf'?'无法读取加密文档':'无法打开作品',e.message,e.code==='encrypted_pdf'?notice:'')
    return
  }
  if(!active())return
  const pdf=doc.kind==='pdf'
  let page=doc.pages[0]
  if(!page?.versions.length){empty('画布是空的','打开一张图片，开始编辑。');return}
  const s={models,fonts,model:(models.find(m=>m.id===prefs.model)||models[0])?.id,count:prefs.count||1,tool:pdf?'text':'move',shape:'rect',width:page.width,
    prompt:'',words:'',textMode:pdf?'manual':'ai',ocr:'',refs:[],messages:[],region:null,brush:Math.round(Math.min(160,Math.max(12,page.width/24))),
    blurMode:'gaussian',strength:55,edge:'erase',locked:false,compare:false,canRefine:false,
    wide:pdf,lightMode:'manual',lightPrompt:'',reach:50,light:{preset:'warm',x:0,y:0,radius:1,intensity:55},
    cropMode:'rect',ratio:'free',straighten:0,corners:null,lockRatio:0,
    adjust:{brightness:0,contrast:0,highlights:0,shadows:0,temperature:0,saturation:0,sharpness:0},
    type:{font:fonts[0],weight:pdf?400:600,color:pdf?'#222222':'#fff4db',size:Math.round(page.width*.05)||1,letterSpacing:0,rotation:0,skew:0,align:'center',cover:true,fill:'auto'}}
  let previewing=false,previewAgain=false,ocrTimer,ocrTask=0,readRegion='',original,quotedRegion=false,controller,quote=0,job=0,redoStack=[]
  const fixedCutouts=new Set()
  const current=()=>page.versions.find(v=>v.id===page.currentVersionId)
  const chat=()=>s.tool==='move'||s.tool==='region'
  const paid=()=>chat()||s.tool==='cutout'||s.tool==='repair'||s.textMode==='ai'&&s.tool==='text'||s.lightMode==='ai'&&s.tool==='light'
  const action=()=>s.tool==='text'?'replace_text':({cutout:'cutout',repair:'inpaint',light:'relight'})[s.tool]||'edit'
  root.innerHTML=header(`<div class="row filename">${back}<i class="divider"></i><button id="rename" title="重命名作品"><span>${esc(doc.name)}</span>${ic('edit',16)}</button></div>
    <div class="row changes">${btn('undo','undo','撤销 ⌘Z')}${btn('redo','redo','重做 ⇧⌘Z')}<i class="divider"></i>
    <button id="compare" aria-pressed="false">${ic('compare')}对比原图</button></div>
    <div class="row end actions">${credits(account)}<button class="secondary" id="export" title="导出 ⌘E">${ic('export')}导出</button></div>`,'editbar')+`
    <div class="studio${pdf?' paged':''}">
    <nav aria-label="编辑工具">${Object.entries(tools).map(([key,name])=>`<button data-tool="${key}">${ic(key,24)}${name}</button>`).join('')}</nav>
    ${pdf?'<div class="pages" aria-label="页面"></div>':''}<section id="workspace"></section><aside><div class="tabs"><button id="chat">${ic('sparkle',16)}对话</button><strong id="toolTitle" hidden></strong>
      <button id="adjustTab">调整</button></div>${pdf?`<p class="fine muted rights">${notice}</p>`:''}
      <div class="sideBody"><div class="panel"></div><div class="compose"></div></div></aside>
    <footer class="timeline"></footer></div>`
  const panel=$('.panel'),form=$('.compose'),nav=$('nav')
  const view=stage($('#workspace'),s,changed)
  const undo=$('#undo'),redo=$('#redo'),compare=$('#compare')
  const refreshCredits=async()=>{
    Object.assign(account,await bridge.account())
    if(!active())return
    $('#balance span').textContent=sum(account)
    $('#balance').classList.toggle('low',account.lowBalance)
  }
  function setLock(value){
    s.locked=value
    for(const el of [nav,panel,...$$('.pages'),$('.tabs'),$('.timeline'),$('.editbar')])el.inert=value
    for(const el of $$('button,input,textarea,select',form))if(!el.closest('#feedback'))el.disabled=value
  }
  function controls(){
    const parent=current().parentId
    undo.disabled=!parent;redo.disabled=!redoStack.length&&!page.versions.some(v=>v.parentId===current().id)
    compare.disabled=!parent
    compare.setAttribute('aria-pressed',s.compare)
    drawPages()
    strip($('.timeline'),page,key=>select(key),review)
  }
  function changed(){
    const r=s.region,info=$('#bounds'),op=$('#regionAction')
    if(info){
      info.textContent=r?(r.type==='rect'?r.width+' × '+r.height+' px':'已涂抹区域'):(s.shape==='brush'?'在图片上涂抹':'在图片上拖动框选')
      op.hidden=!r&&s.shape==='brush';op.textContent=r?'清除选区':'预选区域'
      op.title='方向键移动，Shift + 方向键调整大小'
    }
    if(chat()&&!!$('.writer .tag:not(button)')!==!!r)drawComposer()
    else if(!!r!==quotedRegion)estimate()
    if($('#edgeApply'))$('#edgeApply').disabled=!r
    livePreview();queueRecognition()
  }
  function drawPages(){
    if(!pdf)return
    const host=$('.pages'),top=host.scrollTop
    host.innerHTML=doc.pages.map((p,i)=>{
      const now=p.versions.find(v=>v.id===p.currentVersionId)
      return `<button data-page="${i}" aria-pressed="${p===page}" aria-label="第 ${i+1} 页"><img loading="lazy" alt="" src="${esc(now.source==='original'&&p.thumbUrl||now.imageUrl)}"><span>${i+1}${now.source==='original'?'':' · 已改'}</span></button>`
    }).join('')
    for(const b of $$('button',host))b.onclick=()=>turnTo(doc.pages[b.dataset.page])
    host.scrollTop=top
  }
  async function turnTo(next){
    if(s.locked||next===page)return
    page=next;redoStack=[];s.ocr='';s.words=''
    s.brush=Math.round(Math.min(160,Math.max(12,page.width/24)))
    try{await sync()}catch(e){toast(e.message)}
  }
  // 光效和调整边拖边看；算得慢时只算最后一次。
  async function livePreview(){
    const on=()=>!s.compare&&bridge.preview&&(s.tool==='adjust'&&Object.values(s.adjust).some(Boolean)||s.tool==='light'&&s.lightMode==='manual')
    if(!on()){view.preview(null);return}
    if(previewing){previewAgain=true;return}
    previewing=true
    try{
      do{
        previewAgain=false
        const base=current(),image=await bridge.preview(base,operations(s))
        if(!active())return
        view.preview(on()&&base===current()?image:null)
      }while(previewAgain)
    }catch{view.preview(null)}finally{previewing=false}
  }
  // 扫描件框住一行字后自动识别；图片上点「识别原字」。
  function queueRecognition(){
    clearTimeout(ocrTimer)
    if(pdf&&s.tool==='text'&&s.textMode==='manual'&&s.region?.type==='rect'&&JSON.stringify(s.region)!==readRegion)ocrTimer=setTimeout(recognize,350)
  }
  async function recognize(){
    const region=s.region,ticket=++ocrTask
    if(!region||s.locked||!active())return
    const say=text=>{s.ocr=text;if($('#ocr'))$('#ocr').textContent=text}
    readRegion=JSON.stringify(region);say('正在识别文字…')
    try{
      const lines=await bridge.recognizeText({projectId:id,pageId:page.id,region})
      if(ticket!==ocrTask||s.region!==region||s.tool!=='text'||!active())return
      if(!lines.length){say('没有识别到文字，可以直接输入');return}
      const [line]=lines
      s.words=line.text
      original=line.ink&&{text:line.text,ink:line.ink,size:line.size,letterSpacing:line.letterSpacing}
      Object.assign(s.type,{size:line.size,color:line.color,letterSpacing:line.letterSpacing,rotation:line.rotation,align:'left'})
      // 选区收到这一行字上；右边保留框选时的空位，字数变多也放得下。
      const right=Math.max(line.x+line.width,lines.length>1?0:region.x+region.width)
      s.region={type:'rect',x:line.x,y:line.y,width:right-line.x,height:line.height}
      readRegion=JSON.stringify(s.region)
      s.ocr=lines.length>1?'框到了 '+lines.length+' 行，已选第一行。请核对文字':'已识别，请核对，编号和数字容易认错'
      toolsPanel();$('#words').focus();$('#words').select()
    }catch(e){if(ticket===ocrTask)say(e.message)}
  }
  // 每种字体的字面大小不同：换字体后重新配字号和字间距。自己调过就不动。
  function matchOriginal(){
    if(!original||!bridge.matchText||JSON.stringify(s.region)!==readRegion||s.type.size!==original.size||s.type.letterSpacing!==original.letterSpacing)return
    const next=bridge.matchText(original.text,original.ink,s.type)
    Object.assign(original,next);Object.assign(s.type,next)
    $('#size').value=next.size;$('#letterSpacing').value=next.letterSpacing
    $('output',$('#letterSpacing').parentElement).textContent=next.letterSpacing+' px'
  }
  function startCrop(){
    const {width:W,height:H}=current(),k=ratios[s.ratio][1]||W/H,a=Math.abs(s.straighten)*Math.PI/180
    // 拉直后缩小裁剪框，四角不露出空白。
    const width=Math.min(W/(Math.cos(a)+Math.sin(a)/k),H/(Math.sin(a)+Math.cos(a)/k)),height=width/k
    s.lockRatio=ratios[s.ratio][1]||0
    s.region={type:'rect',x:Math.round((W-width)/2),y:Math.round((H-height)/2),width:Math.round(width),height:Math.round(height)}
    s.corners=[[.1,.1],[.9,.1],[.9,.9],[.1,.9]].map(([u,v])=>({x:Math.round(W*u),y:Math.round(H*v)}))
  }
  function placeLight(){
    const {width:W,height:H}=current(),long=Math.max(W,H)
    if(!s.light.x||s.light.x>W||s.light.y>H)Object.assign(s.light,{x:Math.round(W/2),y:Math.round(H*.3)})
    s.width=W;s.light.radius=Math.round(long*s.reach/100)
  }
  function rotate(right){
    const {width:W,height:H}=current()
    apply(false,[{type:'crop',x:(W-H)/2,y:(H-W)/2,width:H,height:W,rotation:right?-90:90}])
  }
  function setChoice(container,handler){
    for(const b of $$('[data-v]',container))b.onclick=()=>{
      handler(b.dataset.v)
      const d=$('#'+container.id+' [aria-pressed=true]');d?.focus({preventScroll:true})
    }
  }
  function toolsPanel(){
    nav.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tool===s.tool))
    $('#chat').setAttribute('aria-pressed',chat())
    const tuningTab=s.tool==='adjust'
    $('#adjustTab').setAttribute('aria-pressed',tuningTab)
    $('#toolTitle').hidden=chat()||tuningTab
    $('#toolTitle').textContent=tools[s.tool]
    $('#toolTitle').setAttribute('aria-pressed',!chat())
    const prev=$('.sideBody').scrollTop
    panel.innerHTML=panels(s)
    for(const key of ['shape','textMode','blurMode','edge','align','lightMode','preset','cropMode','ratio']){
      const el=$('#'+key)
      if(!el)continue
      setChoice(el,v=>{
        if(key==='align')s.type.align=v
        else if(key==='preset')s.light.preset=v
        else{
          if(['shape','edge'].includes(key)&&s[key]!==v)view.clear()
          s[key]=v
          if(key==='ratio'||key==='cropMode'){s.straighten=0;startCrop()}
        }
        toolsPanel()
      })
    }
    for(const input of $$('input,select',panel)){
      const key=input.id
      input.oninput=()=>{
        const value=input.type==='checkbox'?input.checked:
          input.type==='range'||input.type==='number'||key==='weight'?Number(input.value):input.value
        if(['brush','strength','words','lightPrompt'].includes(key))s[key]=value
        else if(key in s.adjust){s.adjust[key]=value;livePreview()}
        else if(key==='intensity'){s.light.intensity=value;livePreview()}
        else if(key==='reach'){s.reach=value;placeLight();livePreview()}
        else if(key==='straighten'){s.straighten=value;startCrop()}
        else s.type[key]=value
        if(key==='font'||key==='weight')matchOriginal()
        if(input.type==='range')$('output',input.parentElement).textContent=value+input.dataset.unit
        view.render()
      }
    }
    if($('#regionAction'))$('#regionAction').onclick=()=>{if(s.region){view.clear();changed()}else view.center()}
    if($('#recognize'))$('#recognize').onclick=recognize
    if($('#turnLeft')){$('#turnLeft').onclick=()=>rotate(false);$('#turnRight').onclick=()=>rotate(true)}
    if($('#cropReset'))$('#cropReset').onclick=()=>{s.straighten=0;s.ratio='free';startCrop();toolsPanel()}
    for(const b of $$('[data-reset]'))b.onclick=()=>{s.adjust[b.dataset.reset]=0;toolsPanel()}
    if($('#edgeApply'))$('#edgeApply').onclick=()=>apply(true)
    for(const b of $$('[data-example]'))b.onclick=()=>{
      s.prompt=samples[b.dataset.example][2];$('#prompt').value=s.prompt;$('#prompt').focus()
    }
    drawComposer();changed();view.render()
    $('.sideBody').scrollTop=prev
    if($('.history'))$('.history').scrollTop=$('.history').scrollHeight
  }
  function changeTool(tool){
    if(s.locked)return
    if(s.compare)toggleComparison()
    const retain=chat()&&['move','region','blur','text','repair'].includes(tool)&&s.region&&(tool!=='text'||s.region.type==='rect')
    if(!retain)view.clear()
    s.tool=tool;s.shape=tool==='cutout'||tool==='repair'&&!s.region||s.region?.type==='mask'?'brush':'rect'
    pickModel()
    if(tool==='crop'){s.straighten=0;startCrop()}
    if(tool==='light')placeLight()
    toolsPanel();$('.sideBody').scrollTop=0
  }
  // 抠图只能用支持透明底的模型；从抠图换回来时，原来的模型可能已经没了。
  function pickModel(){
    const fits=m=>s.tool!=='cutout'||m.supportsTransparent
    if(!s.models.some(m=>m.id===s.model&&fits(m)))s.model=s.models.find(fits)?.id
  }
  // 中转站没开通这个模型：从列表里去掉，换下一个，由用户决定要不要重试。
  async function switchModel(retry){
    const old=s.models.find(m=>m.id===s.model)?.name||s.model
    s.models=(await bridge.models()).filter(m=>m.id!==s.model)
    if(!active())return
    pickModel();drawComposer();await estimate()
    const next=s.models.find(m=>m.id===s.model)
    if(next)problem(old+' 暂时不能用，已换成 '+next.name+'。'+$('#cost').textContent+'。',retry)
  }
  function problem(message,retry,code){
    const target=$('#feedback')
    target.innerHTML=`<div role="alert" class="error">${esc(message)} ${retry?'<button class="link" id="retry">重试</button>':''}
    ${code==='insufficient_balance'?'<button class="link" id="pay">充值</button>':''}${code==='unauthorized'?'<button class="link" id="relogin">重新登录</button>':''}</div>`
    if(retry)$('#retry').onclick=retry
    if($('#pay'))$('#pay').onclick=async()=>{await bridge.openTopup();await refreshCredits();estimate()}
    if($('#relogin'))$('#relogin').onclick=()=>go('login')
    target.scrollIntoView({block:'nearest'})
  }
  async function estimate(){
    const ticket=++quote
    quotedRegion=!!s.region
    if(!paid())return
    const target=$('#cost'),submit=$('#apply')
    submit.disabled=true
    if(!s.model){
      target.textContent=''
      problem(s.tool==='cutout'?'智能抠图需要的模型暂时不能用，其他工具不受影响。':'现在没有可用的 AI 模型，手动工具仍可使用。');return
    }
    try{
      const {credits}=await bridge.estimate({action:action(),model:s.model,count:s.count,width:current().width,height:current().height,
        region:s.region||undefined,referenceCount:chat()?s.refs.length:0})
      if(ticket!==quote||!active())return
      target.textContent=credits==null?'暂时查不到价格':'预计 '+fmt(credits)+' 积分'
      submit.disabled=s.locked
      if(credits!=null&&account.credits!=null&&credits>account.credits)problem('余额不足，请减少张数或充值。',null,'insufficient_balance')
      else if(demo==='offline'||!navigator.onLine)problem('已离线。恢复网络后再生成，手动工具仍可使用。')
      else if(!s.locked)$('#feedback').replaceChildren()
    }catch(e){if(ticket===quote)problem(e.message,estimate)}
  }
  function drawComposer(){
    form.innerHTML=composer(s)
    if(chat()){
      $('#prompt').oninput=e=>s.prompt=e.target.value
      $('#prompt').onkeydown=e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!e.isComposing){e.preventDefault();$('#apply').click()}}
      $('#attach').onclick=()=>{
        const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';input.multiple=true
        input.onchange=()=>{s.refs.push(...input.files);drawComposer()}
        input.click()
      }
      for(const b of $$('[data-ref]'))b.onclick=()=>{s.refs.splice(Number(b.dataset.ref),1);drawComposer()}
    }
    if(paid()){
      $('#model').onchange=e=>{s.model=e.target.value;estimate()}
      $('#count').onchange=e=>{s.count=Number(e.target.value);estimate()}
    }
    $('#apply').onclick=()=>apply()
    estimate()
  }
  async function sync(){
    view.clear();s.compare=false
    s.ocr='';readRegion=''
    for(const key in s.adjust)s.adjust[key]=0
    if(s.tool==='crop'){s.straighten=0;startCrop()}
    if(s.tool==='light')placeLight()
    s.canRefine=fixedCutouts.has(current().id)||['智能抠图','补回边缘','擦除边缘'].includes(current().label)
    await view.show(current())
    controls();toolsPanel()
  }
  async function select(key,kind){
    if(s.locked||!key||key===page.currentVersionId)return
    setLock(true)
    try{
      await bridge.setCurrentVersion(page.id,key)
      if(!active())return
      if(kind==='undo')redoStack.push(current().id)
      else if(kind==='redo')redoStack.pop()
      else redoStack=[]
      page.currentVersionId=key;await sync()
    }catch(e){toast(e.message)}finally{setLock(false);changed()}
  }
  async function toggleComparison(){
    s.compare=!s.compare;compare.setAttribute('aria-pressed',s.compare)
    livePreview()
    await view.show(s.compare?page.versions[0]:current(),s.compare)
  }
  async function apply(edge=false,custom=null){
    if(s.locked)return
    if(s.compare)await toggleComparison()
    if(chat()&&!s.prompt.trim()){problem('请先描述你想修改的内容。');$('#prompt').focus();return}
    if((['text','blur','repair'].includes(s.tool)||edge)&&!s.region){problem('请先在图片上选择要处理的区域。');return}
    if(s.tool==='text'&&!s.words.trim()){problem('请输入替换文字。');$('#words').focus();return}
    if(s.tool==='adjust'&&!Object.values(s.adjust).some(Boolean)){problem('请先拖动滑杆调整。');return}
    if($('#size')&&!$('#size').reportValidity())return
    const args={projectId:id,pageId:page.id,versionId:current().id}
    const ai=paid()&&!edge&&!custom
    setLock(true);const ticket=++job
    const done=()=>{if(ticket===job){controller=null;setLock(false);changed()}}
    const finish=async(v)=>{
      if(ai)await commit(v)
      if(!active())return
      if(chat()){
        s.messages.push({mine:true,text:s.prompt},{text:'已生成新版本，可以对比原图或继续修改。'})
        s.prompt='';s.refs=[]
      }
      if(s.tool==='cutout')fixedCutouts.add(v.id)
      if(!ai)page.versions.push(v)
      page.currentVersionId=v.id;redoStack=[]
      await sync();done()
    }
    const release=()=>{done();controls();drawComposer();toast('已保留当前版本，新图在「待挑选」里')}
    try{
      if(!ai){
        await finish(await bridge.applyEdits({...args,operations:custom||operations(s)}));return
      }
      controller=new AbortController()
      $('#feedback').innerHTML=`<div class="progress"><div class="row"><span class="grow">正在改图 <output>0%</output></span><button id="cancel" class="link">取消</button></div><progress max="100" value="0"></progress></div>`
      $('#cancel').onclick=()=>controller?.abort()
      $('#feedback').scrollIntoView({block:'nearest'})
      const result=await bridge.aiEdit({...args,action:action(),prompt:s.tool==='text'?s.words:s.tool==='light'?relight(s):chat()?s.prompt:'',
        region:s.region||undefined,referenceFiles:chat()?s.refs:[],model:s.model,count:s.count,signal:controller.signal,
        onProgress:value=>{if(active()&&ticket===job&&$('#feedback output')){$('#feedback output').textContent=value+'%';$('progress').value=value}}})
      if(!active())return
      // 图已经付过费：先记下来，后面任何一步出错都能从「待挑选」找回，不会重新生成。
      page.candidates=[...result.candidates,...(page.candidates||[])]
      await refreshCredits().catch(()=>{})
      if(!active())return
      $('#feedback').replaceChildren()
      if(result.candidates.length===1){
        try{await finish(result.candidates[0])}catch(e){
          done();controls();problem('新图已经生成，但没有放进版本记录（'+e.message+'）。不会重复扣积分。',review)
        }
      }else pick(result.candidates,finish,release)
    }catch(e){
      if(!active())return
      done()
      if(e.code==='cancelled'){$('#feedback').replaceChildren();toast('已取消，原图和输入都在。如果 AI 已经开始出图，仍可能扣积分。');refreshCredits().catch(()=>{})}
      else if(e.code==='model_unavailable')await switchModel(()=>apply(edge,custom)).catch(x=>problem(x.message))
      else problem(e.message,()=>apply(edge,custom),e.code)
    }
  }
  async function commit(v){
    await bridge.commitCandidate(page.id,v.id)
    page.candidates=page.candidates?.filter(c=>c.id!==v.id)
    if(!page.versions.some(x=>x.id===v.id))page.versions.push(v)
  }
  function review(){
    if(s.locked||!page.candidates?.length)return
    setLock(true)
    const release=()=>{setLock(false);changed()}
    pick(page.candidates,async v=>{
      await commit(v);page.currentVersionId=v.id;redoStack=[]
      if(active())await sync()
      release()
    },release)
  }
  function pageList(text){
    const all=doc.pages.length,out=new Set()
    for(const part of text.split(/[,，、\s]+/).filter(Boolean)){
      const [,a,b]=part.match(/^(\d+)(?:[-–~](\d+))?$/)||[]
      if(!a||+a<1||+(b||a)>all||+(b||a)<+a)throw Error('页码请写成 1,3-5，这份文件共 '+all+' 页。')
      for(let i=+a;i<=+(b||a);i++)out.add(i-1)
    }
    if(!out.size)throw Error('请填写要导出的页码。')
    return [...out].sort((x,y)=>x-y).map(i=>doc.pages[i].id)
  }
  function exportImage(){
    if(s.locked)return
    if(bridge.demo){toast('演示版不能导出');return}
    const o={format:pdf?'pdf':'png',scale:1,quality:90,keepTransparent:true}
    const stop=new AbortController()
    const group=(key,label,items)=>`<div class="exportRow" id="${key}"><span>${label}</span>${segmented(label,items,o[key])}</div>`
    const d=modal('<h2>导出</h2>'+group('format','格式',[...(pdf?[['pdf','PDF']]:[]),['png','PNG'],['jpg','JPG'],...(pdf?[]:[['webp','WebP']])])+
      (pdf?'<label id="which">页码<input id="pageInput" value="1-'+doc.pages.length+'"></label><p class="fine muted" id="hint"></p>':'')+
      group('scale','大小',[[1,'原始大小'],[.75,'75%'],[.5,'50%']])+
      '<label id="qualityRow"><span class="row">图片质量<output>90</output></span><input type="range" id="quality" min="40" max="100" value="90"></label>'+
      '<label class="row" id="keepRow"><input type="checkbox" id="keep" checked>保留透明背景</label><progress max="1" value="0" hidden></progress>',async()=>{
      const pageIds=o.format==='pdf'?pageList($('#pageInput',d).value):[page.id]
      const bar=$('progress',d);bar.hidden=false
      try{
        const {path}=await bridge.exportProject({projectId:id,...o,pageIds,signal:stop.signal,onProgress:({done,total})=>{bar.max=total;bar.value=done}})
        if(active())setTimeout(()=>modal('<h2>导出完成</h2><p>'+esc(path)+'</p>',()=>bridge.revealInFinder(path),'在访达中显示',false,'完成'))
      }catch(e){bar.hidden=true;if(e.code!=='cancelled')throw e}
    },'选择位置')
    d.addEventListener('close',()=>stop.abort())
    const draw=()=>{
      for(const key of ['format','scale'])for(const b of $$('#'+key+' button',d))b.setAttribute('aria-pressed',b.dataset.v===String(o[key]))
      $('#qualityRow',d).hidden=o.format==='png'
      $('#keepRow',d).hidden=!['png','webp'].includes(o.format)
      if(pdf){
        $('#which',d).hidden=o.format!=='pdf'
        $('#hint',d).textContent=o.format==='pdf'?'没改过的页保持原文件的清晰度，质量和大小只影响改过的页。':'只导出当前这一页。'
      }
    }
    for(const b of $$('#format button,#scale button',d)){
      b.type='button'
      b.onclick=()=>{const key=b.closest('.exportRow').id;o[key]=key==='scale'?Number(b.dataset.v):b.dataset.v;draw()}
    }
    $('#quality',d).oninput=e=>{o.quality=Number(e.target.value);$('#qualityRow output',d).textContent=o.quality}
    $('#keep',d).onchange=e=>{o.keepTransparent=e.target.checked}
    draw()
  }
  const online=()=>{if(!s.locked)estimate()}
  // 充值在浏览器里完成，回到软件时再查一次余额。
  const focused=()=>refreshCredits().then(()=>{if(active()&&$('#pay'))estimate()},()=>{})
  window.addEventListener('online',online);window.addEventListener('offline',online);window.addEventListener('focus',focused)
  $('#export').onclick=exportImage
  $('#rename').onclick=()=>rename(doc,name=>{doc.name=name;$('#rename span').textContent=name})
  $('#back').onclick=()=>go('home')
  undo.onclick=()=>select(current().parentId,'undo')
  redo.onclick=()=>select(redoStack.at(-1)||page.versions.findLast(v=>v.parentId===current().id)?.id,'redo')
  compare.onclick=toggleComparison
  $('#adjustTab').onclick=()=>changeTool('adjust')
  $('#chat').onclick=()=>changeTool('move')
  for(const b of $$('[data-tool]'))b.onclick=()=>changeTool(b.dataset.tool)
  if(['busy','ai-error','candidates','offline','low-balance'].includes(demo))s.prompt=samples[0][2]
  if(demo==='candidates')s.count=4
  await sync()
  if(!active())return
  if(['busy','ai-error','candidates'].includes(demo))apply()
  return {
    locked:()=>s.locked,
    accountChanged:focused,
    destroy(){
      controller?.abort();view.destroy();clearTimeout(ocrTimer)
      window.removeEventListener('online',online);window.removeEventListener('offline',online);window.removeEventListener('focus',focused)
    },
    key(e,k,mod){
      if(k==='escape'){
        if(s.locked)controller?.abort()
        else if(s.compare)toggleComparison()
        else {view.clear();changeTool('move')}
        return
      }
      if(mod&&['z','+','=','-','0','e'].includes(k)){
        e.preventDefault()
        if(k==='e')return exportImage()
        if(k==='z')return (e.shiftKey?redo:undo).click()
        if(k==='0')view.fit();else view.zoom(k==='-'?.8:1.25)
      }else if(k===' '&&!e.target.closest('button')){e.preventDefault();view.hold(true)}
      else view.key(e,k)
    },
    keyUp:e=>{if(e.key===' ')view.hold(false)}
  }
}