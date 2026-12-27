import {ic,esc,btn,fmt,options,segmented} from '../ui.js'
export const tools={move:'移动',region:'区域',text:'改字',cutout:'抠图',light:'光效',repair:'修补',blur:'模糊',crop:'裁剪'}
export const tuning={brightness:'亮度',contrast:'对比度',highlights:'高光',shadows:'阴影',temperature:'色温',saturation:'饱和度',sharpness:'锐化'}
const lights={warm:'暖光',cool:'冷光',neon:'霓虹',night:'夜景'}
export const ratios={free:['自由'],one:['1:1',1],four:['4:3',4/3],three:['3:4',3/4],wide:['16:9',16/9]}
export const relight=s=>'改成'+lights[s.light.preset]+'氛围，光从画面'+(s.light.x<s.width/3?'左':s.light.x>s.width*2/3?'右':'中')+'上方照下来。'+s.lightPrompt
export const samples=[['text','改招牌文字','把招牌文字改成「晴屿花房」，保留原来的质感。'],['erase','去掉杂物','去掉选中区域的杂物，自然补全背景。'],['image','换背景','换成浅暖色背景，保留主体。'],['moon','夜景灯光','改成夜景灯光，保留建筑细节。']]
const field=(name,control)=>`<label>${name}${control}</label>`
const range=(name,key,value,min,max,unit='')=>`<label><span class="row">${name}<output>${value}${unit}</output></span><input data-unit="${unit}" type="range" id="${key}" min="${min}" max="${max}" value="${value}"></label>`
const choices=(key,label,items,val)=>`<div id="${key}" class="choice">${segmented(label,items,val)}</div>`
export function areaPanel(s){
  const brush=s.shape==='brush'
  return `<div class="controls">
    ${s.tool==='text'?'':choices('shape','选区方式',[['rect','矩形框选'],['brush','画笔涂抹']],s.shape)}
    ${brush?range('笔刷大小','brush',s.brush,4,Math.max(240,Math.round(s.width*.25)),' px'):''}
    <div class="row wrap fine"><span class="grow muted" id="bounds"></span>
    <button class="link" id="regionAction"></button></div>
  </div>`
}
export function panels(s){
  const t=s.type
  if(s.tool==='text')return `<div class="controls">
    ${areaPanel(s)}
    <div class="row fine"><span class="grow muted" id="ocr" role="status">${esc(s.ocr)}</span>${s.region?.type==='rect'?'<button class="link" id="recognize">识别原字</button>':''}</div>
    ${field('替换文字',`<input id="words" value="${esc(s.words)}" placeholder="输入要放上去的文字" maxlength="120">`)}
    ${choices('textMode','文字处理方式',[['ai','AI 改字'],['manual','直接排字']],s.textMode)}
    ${s.textMode==='ai'?'<p class="fine muted">让文字贴合原图的材质和光影。</p>':`
    <div class="pair">${field('字体',`<select id="font">${options(s.fonts.map(id=>({id,name:id})),t.font)}</select>`)}
    ${field('字号 (px)',`<input type="number" id="size" required min="1" max="2048" value="${t.size}">`)}</div>
    <div class="pair">${field('字重',`<select id="weight">${options([{id:400,name:'常规'},{id:600,name:'中粗'},{id:700,name:'粗体'}],t.weight)}</select>`)}
    ${field('颜色',`<input type="color" id="color" value="${t.color}">`)}</div>
    ${choices('align','文字对齐',[['left','左对齐'],['center','居中'],['right','右对齐']],t.align)}
    ${range('字间距','letterSpacing',t.letterSpacing,-10,100,' px')}
    ${range('角度','rotation',t.rotation,-180,180,'°')}
    ${range('透视倾斜','skew',t.skew,-45,45,'°')}
    <label class="row"><input type="checkbox" id="cover" ${t.cover?'checked':''}>自动取色覆盖原字</label>`}
  </div>`
  if(s.tool==='cutout')return `<div class="controls">
    <p class="muted">一键去除背景，保留主体和透明边缘。</p>
    ${s.canRefine?`<strong>边缘修整</strong>${choices('edge','边缘修整',[['erase','擦掉'],['restore','补回']],s.edge)}
    ${range('笔刷大小','brush',s.brush,4,240,' px')}<div class="row fine"><span id="bounds" class="grow"></span><button class="link" id="regionAction"></button></div>
    <button class="secondary" id="edgeApply">应用修整</button>`:'<small>抠图完成后，可以用画笔擦掉或补回边缘。</small>'}
  </div>`
  if(s.tool==='repair')return `<div class="controls"><p class="muted">涂掉或框住不要的东西，AI 按周围的样子补上。</p>${areaPanel(s)}</div>`
  if(s.tool==='light')return `<div class="controls">
    ${choices('lightMode','打光方式',[['manual','手动打光'],['ai','AI 重打光']],s.lightMode)}
    ${choices('preset','光的颜色',Object.entries(lights),s.light.preset)}
    ${s.lightMode==='ai'?field('补充要求',`<input id="lightPrompt" value="${esc(s.lightPrompt)}" maxlength="120" placeholder="例如，招牌字发光">`):`<p class="fine muted">在图片上点一下或拖动，移动光源。</p>
    ${range('强度','intensity',s.light.intensity,0,100)}${range('范围','reach',s.reach,5,150,'%')}`}</div>`
  if(s.tool==='crop')return `<div class="controls">
    ${choices('cropMode','裁剪方式',[['rect','裁剪'],['corners','透视校正']],s.cropMode)}
    ${s.cropMode==='corners'?'<p class="fine muted">把四个点拖到招牌或纸张的四角，应用后会拉正。</p>':`
    ${choices('ratio','比例',Object.entries(ratios).map(([k,[name]])=>[k,name]),s.ratio)}
    ${range('拉直','straighten',s.straighten,-45,45,'°')}
    <div class="row"><button class="secondary grow" id="turnLeft">${ic('undo',16)}左转 90°</button><button class="secondary grow" id="turnRight">${ic('redo',16)}右转 90°</button></div>`}
    <button class="link" id="cropReset">重新选择整张图</button></div>`
  if(s.tool==='adjust')return `<div class="controls">${Object.entries(tuning).map(([key,name])=>`<div class="tune"><div class="row"><label for="${key}">${name}</label><output>${s.adjust[key]}</output><button class="link" data-reset="${key}" aria-label="复位${name}">复位</button></div>
    <input type="range" id="${key}" data-unit="" min="-100" max="100" value="${s.adjust[key]}"></div>`).join('')}</div>`
  if(s.tool==='blur')return `<div class="controls">${areaPanel(s)}
    ${choices('blurMode','模糊方式',[['gaussian','高斯模糊'],['mosaic','马赛克']],s.blurMode)}
    ${range('强度','strength',s.strength,1,100)}</div>`
  const bubbles=s.messages.map(m=>`<div class="bubble ${m.mine?'mine':''}">${esc(m.text)}</div>`).join('')
  return `${s.tool==='region'?areaPanel(s):''}
    <div class="history" aria-live="polite">${bubbles||`<div class="intro"><img src="assets/gesture.svg" alt=""><strong>想怎么改这张图？</strong>
      <small>直接描述你的想法，或先选中一块区域。</small></div>`}</div>
    <div class="prompts">${samples.map(([icon,label],i)=>`<button data-example="${i}">${ic(icon,16)}${label}</button>`).join('')}</div>`
}
export function composer(s){
  const chat=s.tool==='move'||s.tool==='region'
  const paid=chat||s.tool==='cutout'||s.tool==='repair'||(s.tool==='text'&&s.textMode==='ai')||(s.tool==='light'&&s.lightMode==='ai')
  const models=s.models.filter(m=>s.tool!=='cutout'||m.supportsTransparent)
  const action=chat?'开始改图':({text:paid?'生成新文字':'应用文字',cutout:'去除背景',repair:'开始修补',light:paid?'重新打光':'应用光效',crop:'应用裁剪',adjust:'应用调整',blur:'应用模糊'})[s.tool]
  return `<div id="feedback" aria-live="polite"></div>
  ${chat?`<div class="writer"><label for="prompt" class="fine">改图要求</label>
    <textarea id="prompt" rows="2" placeholder="例如，把招牌改成「晴屿花房」">${esc(s.prompt)}</textarea>
    <div class="row wrap"><button class="link" id="attach">${ic('plus',16)}参考图</button>
    ${s.refs.map((f,i)=>`<button data-ref="${i}" class="tag" title="移除 ${esc(f.name)}" aria-label="移除 ${esc(f.name)}"><span>${esc(f.name)}</span>${ic('close',16)}</button>`).join('')}
    ${s.region?'<span class="tag">已选区域</span>':''}</div></div>`:''}
  ${paid?`<div class="pair pricing">
    ${field('模型',`<select id="model">${options(models,s.model)}</select>`)}
    ${field('张数',`<select id="count">${options([1,2,3,4].map(id=>({id,name:id+' 张'})),s.count)}</select>`)}
    </div>`:''}
  <div class="row wrap"><span class="cost grow" id="cost">${paid?'正在估算…':'不消耗积分'}</span>
    <button class="primary" id="apply">${chat?ic('sparkle',16):''}${action}</button></div>`
}
export function operations(s){
  const r=s.region,t=s.type
  if(s.tool==='blur')return [{type:'blur',mode:s.blurMode,strength:s.strength,region:r}]
  if(s.tool==='cutout')return [{type:s.edge,region:r}]
  if(s.tool==='light')return [{type:'light',...s.light}]
  if(s.tool==='adjust')return [{type:'adjust',...s.adjust}]
  if(s.tool==='crop')return [s.cropMode==='corners'?{type:'crop',corners:s.corners}:{type:'crop',x:r.x,y:r.y,width:r.width,height:r.height,rotation:-s.straighten}]
  const {x,y,width,height}=r,{font,size,weight,rotation,color,letterSpacing,align}=t
  return [...(t.cover?[{type:'cover',region:r,fill:t.fill}]:[]),
    {type:'text',text:s.words,x,y,width,height,rotation,skew:t.skew,fit:true,font,size,weight,color,letterSpacing,lineHeight:1.2,align}]
}