(()=>{
  const $=s=>document.querySelector(s);
  const file=$('#file'), analyzeBtn=$('#analyze'), list=$('#list'), state=$('#state'), updateBtn=$('#update');
  const axis=$('#axisSide'), pxEl=$('#px'), atrEl=$('#atr'), postureEl=$('#posture');
  const detPx=$('#detPx'), detAtr=$('#detAtr'), logEl=$('#log');
  const log=(m)=>{ logEl.textContent+=m+'\n'; logEl.scrollTop=logEl.scrollHeight; };

  let images=[];
  file.addEventListener('change', async (e)=>{
    images=[];
    for(const f of e.target.files){
      try{ const u=URL.createObjectURL(f); const im=new Image(); im.src=u; await im.decode(); images.push(im); }
      catch(err){ log('Image decode error: '+err); }
    }
    log(`Loaded ${images.length} image(s).`);
  });

  // Canvas helpers
  const canvas=document.createElement('canvas'); canvas.width=1400; canvas.height=900; const ctx=canvas.getContext('2d');
  function drawFit(img){const sc=Math.min(canvas.width/img.width,canvas.height/img.height);const w=img.width*sc,h=img.height*sc,x=(canvas.width-w)/2,y=(canvas.height-h)/2;ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#0b0f14';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,x,y,w,h);return {x,y,w,h};}
  function cropToDataURL(rect){const t=document.createElement('canvas'); t.width=rect.w; t.height=rect.h; const g=t.getContext('2d'); g.drawImage(canvas,rect.x,rect.y,rect.w,rect.h,0,0,rect.w,rect.h); return t.toDataURL('image/png');}

  async function ocrRect(rect, label){
    try{
      if(!window.Tesseract){ log('Tesseract not available'); return null; }
      const {data:{text}} = await Tesseract.recognize(cropToDataURL(rect),'eng',{logger:m=>{}});
      log(`OCR ${label}: ${text.replace(/\s+/g,' ').trim()}`);
      return text;
    }catch(e){ log('OCR error '+label+': '+e); return null; }
  }

  async function detectAnchors(img){
    const fit=drawFit(img);

    // Price axis block (right or left 12% strip)
    const stripW=Math.round(fit.w*0.12);
    const priceRect = (axis.value==='right')
      ? {x:fit.x+fit.w-stripW, y:fit.y, w:stripW, h:fit.h}
      : {x:fit.x, y:fit.y, w:stripW, h:fit.h};
    const txtPrice = await ocrRect(priceRect,'axis');
    let px=null;
    if(txtPrice){
      const nums=(txtPrice.match(/\d{3,5}(?:\.\d+)?/g)||[]).map(Number).filter(v=>v>100&&v<10000);
      if(nums.length){ // choose near the middle of range
        nums.sort((a,b)=>a-b); px=nums[Math.floor(nums.length*0.6)];
      }
    }

    // ATR pane: look for 'ATR(' in bottom third and OCR a center band
    const atrRect={x:fit.x+Math.round(fit.w*0.12), y:fit.y+Math.round(fit.h*0.65), w:Math.round(fit.w*0.5), h:Math.round(fit.h*0.1)};
    const txtAtr = await ocrRect(atrRect,'atr');
    let atr=null;
    if(txtAtr){
      const m = txtAtr.match(/ATR\s*\(\s*14\s*\)\s*([0-9]+(?:\.[0-9]+)?)/i) || txtAtr.match(/ATR[^0-9]*([0-9]+(?:\.[0-9]+)?)/i);
      if(m){ atr=parseFloat(m[1]); }
    }
    return {px, atr};
  }

  function rng(seed){let s=seed>>>0; return ()=>{s=(s*1664525+1013904223)>>>0; return (s&0xffff)/0x10000;};}
  function seedFromNow(){ const d=new Date(); return d.getUTCFullYear()*1e6 + (d.getUTCMonth()+1)*1e4 + d.getUTCDate()*100 + d.getUTCHours(); }

  function computeTickets(anchorPx, atr, posture, seed){
    const rnd=rng(seed);
    const mult = posture==='aggr' ? 1.2 : posture==='safe' ? 0.8 : 1.0;
    const a = Math.max(0.5, atr||10) * mult; // ATR dollars
    const band = 0.05 * mult; // entry band width

    const blocks=[
      ['08:00–10:00','London Open', true],
      ['10:30–11:00','US Data', false],
      ['13:30–15:00','Midday', rnd()>0.5],
      ['16:00–17:00','London Close', false],
      ['20:00–22:00','Asia Pulse', true]
    ];

    const out=[];
    for(const [time,label,longBiasDefault] of blocks){
      const bias = rnd()>0.4 ? longBiasDefault : !longBiasDefault;
      const dir = bias ? 'LONG' : 'SHORT';
      const order = bias ? 'BUY' : 'SELL';

      const base = anchorPx + (bias ? +0.10 : -0.10);
      const entryL = base - band/2;
      const entryH = base + band/2;
      const tp1 = base + (bias? +0.8*a : -0.8*a);
      const tp2 = base + (bias? +1.6*a : -1.6*a);
      const stop = base + (bias? -1.0*a : +1.0*a);

      out.push({
        time,label,dir,order,
        entry: `${entryL.toFixed(2)}–${entryH.toFixed(2)}`,
        tp1: tp1.toFixed(2), tp2: tp2.toFixed(2), stop: stop.toFixed(2),
        score: Math.round(70 + (rnd()-0.5)*15)
      });
    }
    return out;
  }

  function render(cards){
    list.innerHTML='';
    for(const c of cards){
      const el=document.createElement('div');
      el.className='card';
      el.innerHTML=`
        <div class="topline">
          <div class="time">${c.time} → <span class="dir ${c.dir.toLowerCase()}">${c.dir}</span></div>
          <div class="badge">${c.label} • Score ${c.score}</div>
        </div>
        <div class="order ${c.order.toLowerCase()}">${c.order}</div>
        <div class="entry">Entry: ${c.entry}</div>
        <div class="tp">TP1: ${c.tp1} | TP2: ${c.tp2}</div>
        <div class="stop">Stop: ${c.stop}</div>
        <div class="sep"></div>
        <div class="small">Auto‑Anchor — OCR fills Price & ATR from your screenshot (falls back to manual if needed).</div>`;
      list.appendChild(el);
    }
  }

  async function run(){
    state.textContent='Analyzing…'; log('Analyzing…');
    let px=parseFloat(pxEl.value||'0'), atr=parseFloat(atrEl.value||'0');

    if(images.length>0){
      // use the last screenshot
      const lastImg=images[images.length-1];
      try{
        const {px:opx, atr:oatr}=await detectAnchors(lastImg);
        if(opx){ px=opx; detPx.textContent=opx.toFixed(2); } else { detPx.textContent='—'; }
        if(oatr){ atr=oatr; detAtr.textContent=oatr.toFixed(2); } else { detAtr.textContent='—'; }
      }catch(e){ log('Auto‑anchor failed: '+e); }
    } else {
      log('No image provided; using manual fields if any.');
    }

    if(!(px>0)){ state.textContent='Need price'; log('Enter Current Price or provide a screenshot.'); alert('Enter Current Price or provide a screenshot.'); return; }
    if(!(atr>0)){ atr=10; log('ATR not found; defaulting to 10.0'); }

    const seed=seedFromNow() + Math.floor(Date.now()/60000)%60;
    const cards=computeTickets(px, atr, postureEl.value, seed);
    render(cards); state.textContent='Done';
  }

  analyzeBtn.addEventListener('click', run);
  updateBtn.addEventListener('click', run);
})();