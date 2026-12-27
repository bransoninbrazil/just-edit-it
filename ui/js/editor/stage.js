import {$,esc,btn,ic} from '../ui.js'
const cap=(v,a,b)=>Math.min(b,Math.max(a,v))
const rect=(x,y,width,height)=>({type:'rect',x,y,width,height})
// All drawing geometry, including stroke widths and selections, lives in source pixels.
export function stage(host,state,onChange){
  host.innerHTML=`<div class="viewport" tabindex="0" aria-label="画布。方向键移动选区，按住 Shift 调整选区大小。空格加拖动平移。">
    <div class="sheet"><canvas aria-label="作品预览"></canvas><canvas id="preview" aria-hidden="true" hidden></canvas><svg id="overlay" aria-hidden="true"></svg></div>
    <span class="size"></span><span class="comparing" hidden>原图</span>
    </div><div class="zoombar">${btn('minus','minus','缩小 ⌘−')}<output id="zoom"></output>${btn('plus','plus','放大 ⌘+')}<i class="divider"></i>${btn('fit','fit','适合窗口 ⌘0')}</div>`
  const view=$('.viewport',host),sheet=$('.sheet',host),canvas=$('canvas',sheet),live=$('#preview',sheet),overlay=$('#overlay',host)
  const g=canvas.getContext('2d',{willReadFrequently:true})
  let sampled=''
  let sampleKey=''
  let ratio=1,base=1,x=0,y=0,w=0,h=0,held=false,wide=false,drag,strokes=[],task=0
  function place(){
    if(!w)return
    const W=view.clientWidth,H=view.clientHeight
    const gap=Math.min(32,H*.065)
    base=Math.max(.001,Math.min((W-2*gap)/w,(H-2*gap)/h))
    const z=base*ratio
    x=cap(x,-(w*z+W)/2+60,(w*z+W)/2-60)
    y=cap(y,-(h*z+H)/2+60,(h*z+H)/2-60)
    Object.assign(sheet.style,{width:w*z+'px',height:h*z+'px',left:(W-w*z)/2+x+'px',top:(H-h*z)/2+y+'px'})
    $('#zoom',host).textContent=Math.max(1,Math.round(z*100))+'%'
    render()
  }
  function widen(){ratio=1;place();ratio=cap((view.clientWidth-32)/(w*base),1,3);y=(h*base*ratio-view.clientHeight)/2+16;place()}
  // 还没缩放或移动过的扫描页，窗口变大变小时继续按宽度显示。
  const observer=new ResizeObserver(()=>wide?widen():place())
  observer.observe(view)
  async function show(version,compare=false){
    const ticket=++task
    const img=new Image();img.src=version.imageUrl
    try{await img.decode()}catch{throw {code:'failed',message:'图片加载失败，请重新打开作品。'}}
    if(ticket!==task)return
    const fresh=w!==version.width||h!==version.height
    if(fresh){w=version.width;h=version.height;ratio=1;x=y=0;wide=state.wide&&h>w}
    canvas.width=w;canvas.height=h
    g.drawImage(img,0,0,w,h)
    overlay.setAttribute('viewBox',`0 0 ${w} ${h}`)
    overlay.style.visibility=compare?'hidden':'visible'
    $('.comparing',host).hidden=!compare
    $('.size',host).textContent=w+' × '+h+' px'
    place()
    // 整页放进窗口时字太小，扫描件一打开就按宽度显示，从页首看起。
    if(fresh&&wide)widen()
  }
  function clear(){
    strokes=[];state.region=null;render()
  }
  // 光效和调整的实时预览，盖在原图上。
  function preview(source){
    live.hidden=!source
    if(!source)return
    live.width=source.width;live.height=source.height
    live.getContext('2d').drawImage(source,0,0)
  }
  const turn=([X,Y],[cx,cy],angle)=>{
    const a=angle*Math.PI/180,c=Math.cos(a),d=Math.sin(a)
    return [cx+(X-cx)*c-(Y-cy)*d,cy+(X-cx)*d+(Y-cy)*c]
  }
  const middle=r=>[r.x+r.width/2,r.y+r.height/2]
  const corners=r=>[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.height],[r.x,r.y+r.height]]
  const frame=()=>state.cropMode==='corners'?state.corners.map(p=>[p.x,p.y]):corners(state.region).map(p=>turn(p,middle(state.region),-state.straighten))
  const handles=(points,unit)=>points.map(([X,Y],i)=>`<circle data-handle="${i}" cx="${X}" cy="${Y}" r="${6*unit}" fill="var(--brand-white)" stroke="var(--focus)" stroke-width="${2*unit}"/>`).join('')
  const panning=()=>held||state.tool==='move'||state.tool==='adjust'||state.tool==='light'&&state.lightMode==='ai'
  function render(){
    const r=state.region
    if(w&&state.tool==='crop'&&(state.cropMode==='corners'?state.corners:r)){
      const unit=1/(base*ratio),points=frame(),path='M'+points.map(p=>p.join(' ')).join('L')+'Z'
      view.style.cursor=held?'grab':'default'
      overlay.innerHTML=`<path d="M0 0H${w}V${h}H0Z${path}" fill="var(--brand-ink)" fill-opacity=".55" fill-rule="evenodd"/><path d="${path}" fill="none" stroke="var(--brand-white)" stroke-width="${3*unit}"/><path d="${path}" fill="none" stroke="var(--focus)" stroke-width="${1.5*unit}"/>${handles(points,unit)}`
      return
    }
    if(w&&state.tool==='light'&&state.lightMode==='manual'){
      const unit=1/(base*ratio),{x:X,y:Y,radius}=state.light
      view.style.cursor=held?'grab':'crosshair'
      overlay.innerHTML=`<circle cx="${X}" cy="${Y}" r="${radius}" fill="none" stroke="var(--brand-white)" stroke-width="${2*unit}" stroke-dasharray="${8*unit} ${6*unit}"/>${handles([[X,Y]],unit*1.5)}`
      return
    }
    view.style.cursor=panning()?(drag?'grabbing':'grab'):'crosshair'
    if(!r||!w){overlay.replaceChildren();return}
    const unit=1/(base*ratio)
    if(r.type==='mask'){
      overlay.innerHTML=strokes.map(s=>`<path d="${s.d}" stroke-width="${s.width}" fill="none" stroke="var(--focus)" stroke-linecap="round" stroke-linejoin="round" opacity=".46"/>`).join('');return
    }
    const a=r.x,b=r.y,c=r.width,d=r.height,cx=a+c/2,cy=b+d/2
    const txt=state.tool==='text'&&state.textMode==='manual'&&state.words
    const t=state.type
    // 盖住原字的色块不跟着新文字旋转，和提交结果一致。
    const details=txt?`${t.cover?`<rect x="${a}" y="${b}" width="${c}" height="${d}" fill="${t.fill==='auto'?sample(r):t.fill}"/>`:''}<g transform="translate(${cx} ${cy}) rotate(${t.rotation}) skewX(${t.skew})">
    <text text-anchor="${({left:'start',center:'middle',right:'end'})[t.align]}" dominant-baseline="central" font-weight="${t.weight}" font-family="${esc(t.font)}" font-size="${t.size}" letter-spacing="${t.letterSpacing}" fill="${t.color}" x="${t.align==='left'?-c/2:t.align==='right'?c/2:0}">${esc(state.words)}</text></g>`:''
    overlay.innerHTML=details+`<rect x="${a}" y="${b}" width="${c}" height="${d}" fill="var(--brand-five-blue)" fill-opacity="${txt?0:.14}" stroke="var(--brand-white)" stroke-width="${3*unit}"/>
    <rect x="${a}" y="${b}" width="${c}" height="${d}" fill="none" stroke="var(--focus)" stroke-width="${2*unit}" stroke-dasharray="${6*unit} ${3*unit}"/>
    ${[[a,b],[a+c,b],[a+c,b+d],[a,b+d]].map(([X,Y],i)=>`<circle data-handle="${i}" cx="${X}" cy="${Y}" r="${5*unit}" fill="var(--brand-white)" stroke="var(--focus)" stroke-width="${2*unit}"/>`).join('')}`
    const text=$('text',overlay)
    if(text&&text.getComputedTextLength()>c){text.setAttribute('textLength',c);text.setAttribute('lengthAdjust','spacingAndGlyphs')}
  }
  // 取选区外圈一圈点的中位数，避免角上恰好是树叶或笔画。提交时会按四周颜色平滑过渡。
  function sample({x,y,width,height}){
    const id=[task,x,y,width,height].join()
    if(id===sampleKey)return sampled
    const dots=[]
    for(let i=0;i<=12;i++){
      const u=x+width*i/12,v=y+height*i/12
      dots.push([u,y-5],[u,y+height+5],[x-5,v],[x+width+5,v])
    }
    const colors=dots.map(([u,v])=>g.getImageData(cap(Math.round(u),0,w-1),cap(Math.round(v),0,h-1),1,1).data)
    sampleKey=id
    return sampled='rgb('+[0,1,2].map(k=>colors.map(c=>c[k]).sort((p,q)=>p-q)[colors.length>>1]).join(',')+')'
  }
  function point(e){
    const bounds=sheet.getBoundingClientRect()
    return [Math.round(cap((e.clientX-bounds.left)*w/bounds.width,0,w)),Math.round(cap((e.clientY-bounds.top)*h/bounds.height,0,h))]
  }
  function finishMask(){
    const mask=document.createElement('canvas');mask.width=w;mask.height=h
    const ctx=mask.getContext('2d')
    ctx.lineCap=ctx.lineJoin='round';ctx.strokeStyle='white'
    for(const line of strokes){ctx.lineWidth=line.width;ctx.stroke(new Path2D(line.d))}
    state.region={type:'mask',dataUrl:mask.toDataURL()}
  }
  function zoom(f,px=0,py=0){
    const before=ratio
    wide=false
    ratio=cap(f*ratio,.25,12)
    x=px+(x-px)*ratio/before;y=py+(y-py)*ratio/before;place()
  }
  function fit(){wide=false;ratio=1;x=y=0;place()}
  $('#fit',host).onclick=fit;$('#minus',host).onclick=()=>zoom(.8);$('#plus',host).onclick=()=>zoom(1.25)
  view.onwheel=e=>{
    e.preventDefault()
    // 触控板双指滑动是平移；捏合（系统会带 ctrlKey）或按住 ⌘ 滚动是缩放。
    if(!e.ctrlKey&&!e.metaKey){wide=false;x-=e.deltaX;y-=e.deltaY;place();return}
    const box=view.getBoundingClientRect()
    zoom(Math.exp(-e.deltaY*(e.ctrlKey?.01:.002)),e.clientX-box.left-box.width/2,e.clientY-box.top-box.height/2)
  }
  view.onpointerdown=e=>{
    if(e.button!==0||state.locked||state.compare||!w)return
    const [a,b]=point(e),r=state.region,near=([X,Y])=>Math.hypot(X-a,Y-b)*base*ratio<14
    view.focus();view.setPointerCapture(e.pointerId)
    drag={a,b,X:e.clientX-x,Y:e.clientY-y,r}
    if(panning())drag.pan=true
    else if(state.tool==='light'){drag.light=true;Object.assign(state.light,{x:a,y:b});onChange()}
    else if(state.tool==='crop'){
      const at=frame().findIndex(near)
      if(state.cropMode==='corners'){if(at>=0)drag.corner=at;else drag.pan=true}
      else if(at>=0){drag.resize=true;[drag.a,drag.b]=corners(r)[(at+2)%4]}
      else {
        const [u,v]=turn([a,b],middle(r),state.straighten)
        if(u>=r.x&&v>=r.y&&u<=r.x+r.width&&v<=r.y+r.height)drag.shift=true;else drag.pan=true
      }
    }
    else if(state.shape==='brush'){
      if(r?.type!=='mask')strokes=[]
      strokes.push({width:state.brush,d:`M${a} ${b}l.01 .01`})
      state.region={type:'mask'};drag.brush=true
    }else if(r?.type==='rect'){
      const corners=[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.height],[r.x,r.y+r.height]]
      const at=corners.findIndex(([X,Y])=>Math.hypot(X-a,Y-b)*base*ratio<11)
      if(at>=0)[drag.a,drag.b]=corners[(at+2)%4]
      else if(a>=r.x&&b>=r.y&&a<=r.x+r.width&&b<=r.y+r.height)drag.shift=true
    }
    render()
  }
  view.onpointermove=e=>{
    if(!drag)return
    const [u,v]=point(e),{a,b,r}=drag
    if(drag.pan){wide=false;x=e.clientX-drag.X;y=e.clientY-drag.Y;place();return}
    if(drag.light){Object.assign(state.light,{x:u,y:v});render();onChange();return}
    if(drag.corner!==undefined){state.corners[drag.corner]={x:u,y:v};render();return}
    if(drag.resize){
      // 框可能是斜的：在框自己的方向上算大小，再转回图片坐标。
      const pivot=middle(r),k=state.lockRatio
      let [U,V]=turn([u,v],pivot,state.straighten)
      const minimum=Math.min(16,w,h)
      let W=Math.max(minimum,Math.abs(U-a)),H=Math.max(minimum,Math.abs(V-b))
      if(k){W=Math.max(W,H*k);H=W/k}
      if(k&&!state.straighten){
        const room=Math.min(U<a?a:w-a,(V<b?b:h-b)*k)
        W=Math.min(W,room);H=W/k
      }
      U=a+(U<a?-W:W);V=b+(V<b?-H:H)
      const [cx,cy]=turn([(a+U)/2,(b+V)/2],pivot,-state.straighten)
      state.region=rect(Math.round(cx-W/2),Math.round(cy-H/2),Math.round(W),Math.round(H));render();return
    }
    if(drag.brush)strokes.at(-1).d+=`L${u} ${v}`
    else if(drag.shift)state.region=rect(cap(r.x+u-a,0,w-r.width),cap(r.y+v-b,0,h-r.height),r.width,r.height)
    else state.region=rect(Math.min(a,u),Math.min(b,v),Math.abs(u-a),Math.abs(v-b))
    render()
  }
  view.onpointerup=view.onpointercancel=()=>{
    if(!drag)return
    if(drag.brush)finishMask()
    if(state.tool!=='crop'&&state.region?.type==='rect'&&(!state.region.width||!state.region.height))clear()
    const notify=!drag.pan;drag=null;render();if(notify)onChange()
  }
  function center(){
    if(state.shape==='brush')state.shape='rect'
    state.region=rect(Math.round(w*.2),Math.round(h*.15),Math.max(1,Math.round(w*.6)),Math.max(1,Math.round(h*.14)))
    view.focus();render();onChange()
  }
  function key(e,k){
    if(k===' '&&e.target===view){e.preventDefault();held=true;render()}
    if(e.target!==view||state.locked||!k.startsWith('arrow'))return
    e.preventDefault()
    const dx=({arrowleft:-1,arrowright:1}[k]||0)*(e.altKey?1:10)
    const dy=({arrowup:-1,arrowdown:1}[k]||0)*(e.altKey?1:10)
    const r=state.region
    if(panning()){wide=false;x+=dx;y+=dy;place();return}
    if(state.tool==='light'){state.light.x=cap(state.light.x+dx,0,w);state.light.y=cap(state.light.y+dy,0,h);render();onChange();return}
    if(r?.type!=='rect')return
    if(e.shiftKey){r.width=cap(r.width+dx,1,w-r.x);r.height=cap(r.height+dy,1,h-r.y)}
    else {r.x=cap(r.x+dx,0,w-r.width);r.y=cap(r.y+dy,0,h-r.height)}
    render();onChange()
  }
  return {preview,zoom,fit,render,show,clear,center,key,hold(v){held=v;render()},destroy(){task++;observer.disconnect()}}
}