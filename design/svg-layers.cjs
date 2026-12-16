// Serialize the rendered, fictional UI into ordinary SVG text, shapes and paths.
module.exports=function layers(mode){
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const n=x=>Math.round(x*10)/10, px=parseFloat
 const fill=color=>color==='rgba(0, 0, 0, 0)'?'none':color.replace(/rgba?\((\d+), (\d+), (\d+)(?:, ([.\d]+))?\)/,(_,r,g,b,a)=>'#'+[r,g,b].map(c=>(+c).toString(16).padStart(2,'0')).join('')+(a?'" fill-opacity="'+a:''))
 const shape=(x,y,w,h,r,c,stroke='none',size=0)=>`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(Math.min(w/2,h/2,r))}" fill="${c}" stroke="${stroke}" stroke-width="${size}"/>`
 const path=(d,c,w=2)=>`<path d="${d}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
 const text=(str,x,y,s,color=s.color)=>{
  if(s.textTransform==='uppercase')str=str.toUpperCase()
  if(s.textTransform==='capitalize')str=str.replace(/\b\w/g,c=>c.toUpperCase())
  const font=s.fontFamily.includes('Iowan')?'Iowan Old Style, Georgia, serif':'Avenir Next, Arial, sans-serif'
  return `<text x="${n(x)}" y="${n(y+px(s.fontSize)*.345)}" font-family="${font}" font-size="${s.fontSize}" font-style="${s.fontStyle}" font-weight="${s.fontWeight}" letter-spacing="${s.letterSpacing==='normal'?0:s.letterSpacing}" fill="${fill(color)}">${esc(str)}</text>`
 }
 const lineText=(node,s)=>{
  const range=document.createRange(), lines=[]
  for(let i=0;i<node.length;i++){
   range.setStart(node,i);range.setEnd(node,i+1)
   const b=range.getBoundingClientRect()
   if(!b.height||!b.width)continue
   let line=lines.at(-1)
   if(!line||Math.abs(line.top-b.top)>1)lines.push(line={top:b.top,x:b.x,y:b.y+b.height/2,str:''})
   line.str+=node.data[i]
  }
  return lines.map(l=>text(l.str,l.x,l.y,s)).join('')
 }
 const hero=document.querySelector('.hero-sample')
 if(hero)hero.style.transform='none'
 const modal=document.querySelector('dialog[open]')
 if(modal){modal.style.maxHeight='none';modal.style.position='absolute';modal.style.top='50px';modal.style.bottom='auto'}
 const header=document.querySelector('header')
 const width=innerWidth,height=mode==='menu'?300:mode==='header'?Math.ceil(header.getBoundingClientRect().height):Math.max(document.documentElement.scrollHeight,modal?modal.offsetHeight+100:0)
 let count=0
 function walk(el,top=false){
  if(el===modal&&!top)return ''
  const s=getComputedStyle(el), b=el.getBoundingClientRect(), {x,y,width:w,height:h}=b,cx=x+w/2,cy=y+h/2
  if(!w||!h||s.visibility==='hidden'||s.display==='none'||el.matches('.skip-link,.visually-hidden,script,style,option')||s.clip!=='auto')return ''
  const fg=fill(s.color), cls=el.classList, radius=px(s.borderTopLeftRadius)||0
  let out='',bg=fill(s.backgroundColor)
  if(el===hero)out+=`<g transform="rotate(5 ${cx} ${cy})">${shape(x+8,y+10,w,h,21,'#b3d8c6')}</g>`
  if(cls.contains('hero'))bg='url(#wash)'
  if(cls.contains('sample-card'))bg='url(#sample)'
  if(cls.contains('student-id')||cls.contains('chain-head'))bg='url(#sea)'
  if(s.boxShadow!=='none'&&radius>8)out+=shape(x+1,y+6,w,h,radius,'#123b30" fill-opacity=".045')
  if(bg!=='none')out+=shape(x,y,w,h,radius,bg)
  const bw=px(s.borderTopWidth)
  if(bw&&bw===px(s.borderRightWidth)&&bw===px(s.borderBottomWidth)&&bw===px(s.borderLeftWidth)){
   out+=shape(x,y,w,h,radius,'none',fill(s.borderTopColor).split('"')[0],bw)
  }else for(const [edge,d] of [['Bottom',`M${x} ${y+h}h${w}`],['Top',`M${x} ${y}h${w}`],['Left',`M${x} ${y}v${h}`],['Right',`M${x+w} ${y}v${h}`]]){
   const size=px(s['border'+edge+'Width'])
   if(size)out+=path(d,fill(s['border'+edge+'Color']).split('"')[0],size)
  }
  if(cls.contains('sample-card')){
   out+=`<clipPath id="card">${shape(x,y,w,h,radius,'white')}</clipPath><g clip-path="url(#card)" opacity=".16">`
   for(let i=1;i<=35;i++)out+=`<ellipse cx="${x+w*1.025}" cy="${y+.19*h}" rx="${i*8}" ry="${i*6.5}" fill="none" stroke="#bef6d4"/>`
   out+='</g>'
  }
  if(el.matches('svg'))out+=`<g transform="translate(${x} ${y}) scale(${w/24})" stroke="${fg}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="none">${el.innerHTML}</g>`
  else if(el.matches('img')&&el.src.startsWith('data:image/png')){
   const cv=document.createElement('canvas');cv.width=el.naturalWidth;cv.height=el.naturalHeight
   const ctx=cv.getContext('2d');ctx.drawImage(el,0,0)
   const data=ctx.getImageData(0,0,cv.width,cv.height).data
   let d=''
   for(let j=0;j<cv.height;j++)for(let i=0;i<cv.width;i++)if(data[4*(j*cv.width+i)]<128){
    const start=i;while(i<cv.width&&data[4*(j*cv.width+i)]<128)i++
    d+=`M${start} ${j}h${i-start}v1H${start}Z`
   }
   out+=`<path transform="translate(${x} ${y}) scale(${w/cv.width})" d="${d}"/>`
  }else if(el.matches('select,input,textarea')){
   if(['checkbox','radio'].includes(el.type))out+=shape(x,y,15,15,3,'white','#899d96',1)
   else{
    let value=el.selectedOptions?.[0]?.textContent||el.value||el.placeholder||''
    if(el.type==='file')value=el.files[0]?.name||'Choose file'
    out+=text(value,x+px(s.paddingLeft)+2,cy,s,el.value?s.color:'#71817c')
    if(el.matches('select'))out+=path(`M${x+w-22} ${cy-2}l5 5 5-5`,fg,1.6)
   }
  }else if(el.matches('meter,progress')){
   out+=shape(x,cy-4,w,8,4,'#e2ebe6')+shape(x,cy-4,w*el.value/el.max,8,4,'#07584f')
  }else{
   if(cls.contains('icon-check'))out+=path(`M${cx-8} ${cy}l5 5 11-11`,fg,2.5)
   if(cls.contains('icon-reset'))out+=text('↻',cx-7,cy,s)
   if(cls.contains('icon-id'))out+=shape(cx-9,cy-6,18,12,2,'none',fg,1.7)
   if(cls.contains('icon-key')||cls.contains('icon-verify')||cls.contains('roster-search')){
    const a=cls.contains('roster-search')?x+20:cx
    out+=shape(a-8,cy-7,11,11,6,'none',fg,2)+path(`M${a+2} ${cy+3}l5 5`,fg)
   }
   if(cls.contains('ops-state'))out+=shape(x+9,cy-3,6,6,3,fg)
   if(el.matches('.student-row summary,.header-account summary'))out+=path(`M${x+w-26} ${cy-2}l5 5 5-5`,fg,1.6)
   else if(el.matches('summary')&&s.listStyleType!=='none')out+=text(el.parentElement.open?'▾':'▸',x,cy,s)
   for(const node of el.childNodes){
    if(node.nodeType===3&&node.data.trim())out+=lineText(node,s)
    if(node.nodeType===1&&(!el.matches('details:not([open])')||node.matches('summary')))out+=walk(node)
   }
  }
  if(!out)return ''
  const label=el.getAttribute('aria-label')||el.classList[0]||el.tagName.toLowerCase()
  return `<g id="${esc(label.replace(/[^a-zA-Z0-9-]/g,'-'))}-${++count}" opacity="${s.opacity}"${el===hero?' transform="rotate(-3 '+cx+' '+cy+')"':''}>${out}</g>\n`
 }
 let body=walk(mode?header:document.body)
 if(modal)body+=shape(0,0,width,height,0,'#102f31" fill-opacity=".45')+walk(modal,true)
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
 <defs><radialGradient id="wash" cx="75%" cy="50%" r="58%"><stop stop-color="#d9ede1"/><stop offset="1" stop-color="#f3f6ee"/></radialGradient>
 <radialGradient id="sample" cx="100%" cy="0%" r="85%"><stop stop-color="#1d7465"/><stop offset="1" stop-color="#083c39"/></radialGradient>
 <linearGradient id="sea" x2="1" y2="1"><stop stop-color="#103848"/><stop offset="1" stop-color="#14665e"/></linearGradient></defs>
 ${shape(0,0,width,height,0,'#f5f7f3')}${body}</svg>`
}
