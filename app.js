(() => {
  'use strict';

  const W = 576;
  const H = 720;
  const canvas = document.querySelector('#paint-canvas');
  const overlay = document.querySelector('#overlay-canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const octx = overlay.getContext('2d');
  const viewport = document.querySelector('#canvas-viewport');
  const stage = document.querySelector('#canvas-stage');
  const fileInput = document.querySelector('#file-input');
  const titleEl = document.querySelector('#document-title');
  const textDialog = document.querySelector('#text-dialog');
  const textValue = document.querySelector('#text-value');
  const aboutDialog = document.querySelector('#about-dialog');
  const statusTool = document.querySelector('#status-tool');
  const statusCoords = document.querySelector('#status-coords');
  const statusZoom = document.querySelector('#status-zoom');

  const TOOL_LABELS = {
    lasso: 'Lasso', select: 'Marquee', hand: 'Hand', text: 'Text', fill: 'Paint Bucket',
    spray: 'Spray Can', brush: 'Brush', pencil: 'Pencil', line: 'Line', eraser: 'Eraser',
    rect: 'Rectangle', 'rect-fill': 'Filled Rectangle', roundrect: 'Rounded Rectangle',
    'roundrect-fill': 'Filled Rounded Rectangle', ellipse: 'Ellipse', 'ellipse-fill': 'Filled Ellipse'
  };

  const state = {
    pixels: new Uint8Array(W * H),
    tool: 'pencil',
    pattern: 0,
    width: 1,
    zoom: 1,
    drawing: false,
    start: null,
    last: null,
    snapshot: null,
    undo: [],
    redo: [],
    maxUndo: 30,
    title: 'untitled',
    selection: null,
    clipboard: null,
    pendingTextPoint: null,
    font: 'sans-serif',
    fontSize: 18,
    styles: { bold: false, italic: false, outline: false },
    panStart: null,
    dirty: false,
    sprayTimer: null
  };

  const patterns = [
    (x,y) => 1,
    (x,y) => 0,
    (x,y) => (x + y) % 2 === 0,
    (x,y) => ((x >> 1) + (y >> 1)) % 2 === 0,
    (x,y) => (x % 4 === 0 && y % 4 === 0),
    (x,y) => (x + 2*y) % 4 === 0,
    (x,y) => (x + y) % 4 < 2,
    (x,y) => y % 4 === 0,
    (x,y) => x % 4 === 0,
    (x,y) => (x - y + 64) % 6 === 0,
    (x,y) => (x + y) % 6 === 0,
    (x,y) => x % 4 === 0 || y % 4 === 0,
    (x,y) => x % 6 === 0 || y % 6 === 0,
    (x,y) => (x % 4 === 0 && y % 2 === 0) || (x % 4 === 2 && y % 4 === 1),
    (x,y) => (y % 4 === 0) || (y % 4 === 2 && x % 4 < 2),
    (x,y) => ((x + (y % 2) * 2) % 4 === 0),
    (x,y) => ((x ^ y) & 3) === 0,
    (x,y) => (x % 8 < 2) || (y % 8 < 2),
    (x,y) => ((x+y)%8<2) || ((x-y+64)%8<2),
    (x,y) => (x%8===0) || (y%8===0) || ((x+4)%8===0 && (y+4)%8===0),
    (x,y) => (y%6<2 && x%3===0) || (y%6>=2 && x%6<2),
    (x,y) => ((x%8<4) && (y%8<2)) || ((x%8>=4) && (y%8>=4 && y%8<6)),
    (x,y) => ((x*3+y*5)%11)<3,
    (x,y) => ((x+y)%3)===0
  ];

  function index(x, y) { return y * W + x; }
  function inBounds(x, y) { return x >= 0 && y >= 0 && x < W && y < H; }
  function patternAt(x, y, p = state.pattern) { return patterns[p](x, y) ? 1 : 0; }
  function setPixel(x, y, value = 1) {
    x |= 0; y |= 0;
    if (inBounds(x, y)) state.pixels[index(x, y)] = value ? 1 : 0;
  }
  function paintPixel(x, y, p = state.pattern) { setPixel(x, y, patternAt(x, y, p)); }
  function getPixel(x, y) { return inBounds(x,y) ? state.pixels[index(x,y)] : 0; }

  function render() {
    const image = ctx.createImageData(W, H);
    const data = image.data;
    for (let i = 0, j = 0; i < state.pixels.length; i++, j += 4) {
      const v = state.pixels[i] ? 0 : 255;
      data[j] = v; data[j+1] = v; data[j+2] = v; data[j+3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    drawOverlay();
  }

  function drawOverlay(preview = null) {
    octx.clearRect(0, 0, W, H);
    octx.save();
    octx.imageSmoothingEnabled = false;

    if (preview) {
      octx.globalAlpha = .55;
      octx.strokeStyle = '#000';
      octx.fillStyle = makeCanvasPattern(state.pattern);
      octx.lineWidth = Math.max(1, state.width);
      octx.setLineDash([3, 3]);
      const { type, x1, y1, x2, y2 } = preview;
      const x = Math.min(x1, x2), y = Math.min(y1, y2);
      const w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
      if (type === 'line') { octx.beginPath(); octx.moveTo(x1+.5, y1+.5); octx.lineTo(x2+.5, y2+.5); octx.stroke(); }
      if (type === 'rect' || type === 'rect-fill') {
        type.endsWith('fill') ? octx.fillRect(x,y,w,h) : octx.strokeRect(x+.5,y+.5,w,h);
      }
      if (type === 'roundrect' || type === 'roundrect-fill') {
        roundRectPath(octx, x+.5, y+.5, w, h, Math.max(2, Math.min(12,w/4,h/4)));
        type.endsWith('fill') ? octx.fill() : octx.stroke();
      }
      if (type === 'ellipse' || type === 'ellipse-fill') {
        octx.beginPath(); octx.ellipse(x+w/2, y+h/2, Math.max(.5,w/2), Math.max(.5,h/2), 0, 0, Math.PI*2);
        type.endsWith('fill') ? octx.fill() : octx.stroke();
      }
    }

    const sel = state.selection;
    if (sel) {
      if (sel.data && sel.floating) drawSelectionBitmap(sel);
      octx.globalAlpha = 1;
      octx.strokeStyle = '#000';
      octx.lineWidth = 1;
      octx.setLineDash([4, 4]);
      octx.lineDashOffset = -(Date.now() / 160) % 8;
      if (sel.type === 'lasso' && sel.points && !sel.floating) {
        octx.beginPath();
        sel.points.forEach((p,i) => i ? octx.lineTo(p.x+.5,p.y+.5) : octx.moveTo(p.x+.5,p.y+.5));
        if (sel.complete) octx.closePath();
        octx.stroke();
      } else {
        octx.strokeRect(sel.x+.5, sel.y+.5, Math.max(1,sel.w), Math.max(1,sel.h));
      }
    }
    octx.restore();
  }

  function drawSelectionBitmap(sel) {
    const img = octx.createImageData(sel.w, sel.h);
    for (let i=0,j=0;i<sel.data.length;i++,j+=4) {
      const visible = !sel.mask || sel.mask[i];
      const v = sel.data[i] ? 0 : 255;
      img.data[j] = v; img.data[j+1] = v; img.data[j+2] = v;
      img.data[j+3] = visible ? 255 : 0;
    }
    const temp = document.createElement('canvas');
    temp.width = sel.w; temp.height = sel.h;
    temp.getContext('2d').putImageData(img,0,0);
    octx.drawImage(temp, sel.x, sel.y);
  }

  function makeCanvasPattern(patternIndex) {
    const c = document.createElement('canvas');
    c.width = 8; c.height = 8;
    const cctx = c.getContext('2d');
    const img = cctx.createImageData(8,8);
    for (let y=0;y<8;y++) for (let x=0;x<8;x++) {
      const i=(y*8+x)*4, v=patterns[patternIndex](x,y)?0:255;
      img.data[i]=v; img.data[i+1]=v; img.data[i+2]=v; img.data[i+3]=255;
    }
    cctx.putImageData(img,0,0);
    return octx.createPattern(c,'repeat');
  }

  function snapshot() { return state.pixels.slice(); }
  function pushUndo(before) {
    if (!before || arraysEqual(before, state.pixels)) return;
    state.undo.push(before);
    if (state.undo.length > state.maxUndo) state.undo.shift();
    state.redo.length = 0;
    state.dirty = true;
  }
  function arraysEqual(a,b) {
    if (!a || a.length !== b.length) return false;
    for (let i=0;i<a.length;i++) if (a[i]!==b[i]) return false;
    return true;
  }
  function undo() {
    if (!state.undo.length) return beep();
    commitFloatingSelection();
    state.redo.push(snapshot());
    state.pixels = state.undo.pop();
    render();
  }
  function redo() {
    if (!state.redo.length) return beep();
    commitFloatingSelection();
    state.undo.push(snapshot());
    state.pixels = state.redo.pop();
    render();
  }
  function beep() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ac.createOscillator(); const gain = ac.createGain();
      osc.frequency.value = 280; gain.gain.value = .035;
      osc.connect(gain).connect(ac.destination); osc.start(); osc.stop(ac.currentTime + .06);
    } catch (_) {}
  }

  function stamp(x, y, size = state.width, mode = 'paint') {
    const r = Math.max(0, Math.floor(size/2));
    for (let yy=y-r; yy<=y+r; yy++) for (let xx=x-r; xx<=x+r; xx++) {
      if (size > 3) {
        const dx=xx-x, dy=yy-y;
        if (dx*dx+dy*dy > (r+.45)*(r+.45)) continue;
      }
      if (mode === 'erase') setPixel(xx,yy,0); else paintPixel(xx,yy);
    }
  }

  function line(x0,y0,x1,y1,mode='paint',size=state.width) {
    x0|=0;y0|=0;x1|=0;y1|=0;
    let dx=Math.abs(x1-x0), sx=x0<x1?1:-1;
    let dy=-Math.abs(y1-y0), sy=y0<y1?1:-1;
    let err=dx+dy;
    while(true){
      stamp(x0,y0,size,mode);
      if(x0===x1 && y0===y1) break;
      const e2=2*err;
      if(e2>=dy){err+=dy;x0+=sx;}
      if(e2<=dx){err+=dx;y0+=sy;}
    }
  }

  function rect(x1,y1,x2,y2,filled=false,rounded=false) {
    let x=Math.min(x1,x2)|0, y=Math.min(y1,y2)|0;
    let w=Math.abs(x2-x1)|0, h=Math.abs(y2-y1)|0;
    if (filled) {
      if (rounded) {
        const r=Math.min(12,Math.max(2,Math.floor(Math.min(w,h)/4)));
        for(let yy=y;yy<=y+h;yy++) for(let xx=x;xx<=x+w;xx++) {
          const cx = xx < x+r ? x+r : xx > x+w-r ? x+w-r : xx;
          const cy = yy < y+r ? y+r : yy > y+h-r ? y+h-r : yy;
          if ((xx-cx)**2+(yy-cy)**2 <= r*r) paintPixel(xx,yy);
        }
      } else {
        for(let yy=y;yy<=y+h;yy++) for(let xx=x;xx<=x+w;xx++) paintPixel(xx,yy);
      }
    } else if (rounded) {
      const r=Math.min(12,Math.max(2,Math.floor(Math.min(w,h)/4)));
      line(x+r,y,x+w-r,y); line(x+r,y+h,x+w-r,y+h); line(x,y+r,x,y+h-r); line(x+w,y+r,x+w,y+h-r);
      ellipseArc(x+r,y+r,r,r,Math.PI,Math.PI*1.5);
      ellipseArc(x+w-r,y+r,r,r,Math.PI*1.5,Math.PI*2);
      ellipseArc(x+w-r,y+h-r,r,r,0,Math.PI*.5);
      ellipseArc(x+r,y+h-r,r,r,Math.PI*.5,Math.PI);
    } else {
      line(x,y,x+w,y); line(x+w,y,x+w,y+h); line(x+w,y+h,x,y+h); line(x,y+h,x,y);
    }
  }

  function ellipseArc(cx,cy,rx,ry,a1,a2) {
    const steps=Math.max(12,Math.ceil((rx+ry)*Math.abs(a2-a1)));
    let px=Math.round(cx+Math.cos(a1)*rx), py=Math.round(cy+Math.sin(a1)*ry);
    for(let i=1;i<=steps;i++){
      const a=a1+(a2-a1)*(i/steps), x=Math.round(cx+Math.cos(a)*rx), y=Math.round(cy+Math.sin(a)*ry);
      line(px,py,x,y); px=x;py=y;
    }
  }

  function ellipse(x1,y1,x2,y2,filled=false) {
    const left=Math.min(x1,x2), right=Math.max(x1,x2), top=Math.min(y1,y2), bottom=Math.max(y1,y2);
    const rx=Math.max(.5,(right-left)/2), ry=Math.max(.5,(bottom-top)/2), cx=left+rx, cy=top+ry;
    if (filled) {
      for(let y=Math.floor(top);y<=Math.ceil(bottom);y++){
        const dy=(y-cy)/ry;
        if (Math.abs(dy)>1) continue;
        const span=rx*Math.sqrt(1-dy*dy);
        for(let x=Math.ceil(cx-span);x<=Math.floor(cx+span);x++) paintPixel(x,y);
      }
    } else ellipseArc(cx,cy,rx,ry,0,Math.PI*2);
  }

  function floodFill(sx,sy) {
    const target=getPixel(sx,sy);
    const visited=new Uint8Array(W*H);
    const stack=[sx,sy];
    while(stack.length){
      const y=stack.pop(), x=stack.pop();
      if(!inBounds(x,y)) continue;
      const i=index(x,y);
      if(visited[i] || state.pixels[i]!==target) continue;
      visited[i]=1;
      state.pixels[i]=patternAt(x,y);
      stack.push(x+1,y,x-1,y,x,y+1,x,y-1);
    }
  }

  function spray(x,y) {
    const radius=Math.max(6,state.width*3);
    const count=10+state.width*3;
    for(let i=0;i<count;i++){
      const a=Math.random()*Math.PI*2;
      const r=Math.sqrt(Math.random())*radius;
      paintPixel(Math.round(x+Math.cos(a)*r),Math.round(y+Math.sin(a)*r));
    }
  }

  function roundRectPath(c,x,y,w,h,r) {
    c.beginPath();
    c.moveTo(x+r,y); c.lineTo(x+w-r,y); c.quadraticCurveTo(x+w,y,x+w,y+r);
    c.lineTo(x+w,y+h-r); c.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
    c.lineTo(x+r,y+h); c.quadraticCurveTo(x,y+h,x,y+h-r);
    c.lineTo(x,y+r); c.quadraticCurveTo(x,y,x+r,y); c.closePath();
  }

  function eventPoint(e) {
    const r=overlay.getBoundingClientRect();
    return {
      x: Math.max(0,Math.min(W-1,Math.floor((e.clientX-r.left)*(W/r.width)))),
      y: Math.max(0,Math.min(H-1,Math.floor((e.clientY-r.top)*(H/r.height))))
    };
  }

  function pointerDown(e) {
    if (e.button !== 0) return;
    const p=eventPoint(e);
    statusCoords.textContent=`${p.x}, ${p.y}`;
    overlay.setPointerCapture(e.pointerId);

    if (state.tool === 'hand') {
      state.panStart={clientX:e.clientX,clientY:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
      overlay.style.cursor='grabbing';
      return;
    }
    if (state.tool === 'text') {
      state.pendingTextPoint=p;
      textValue.value='';
      textDialog.showModal();
      setTimeout(()=>textValue.focus(),0);
      return;
    }
    if (state.tool === 'fill') {
      const before=snapshot(); floodFill(p.x,p.y); pushUndo(before); render(); return;
    }
    if (state.tool === 'select' || state.tool === 'lasso') {
      beginSelection(p, state.tool);
      return;
    }

    commitFloatingSelection();
    state.drawing=true;
    state.start=p;
    state.last=p;
    state.snapshot=snapshot();

    if (state.tool==='pencil') { stamp(p.x,p.y,1); render(); }
    if (state.tool==='brush') { stamp(p.x,p.y,Math.max(3,state.width+2)); render(); }
    if (state.tool==='eraser') { stamp(p.x,p.y,Math.max(7,state.width*2+5),'erase'); render(); }
    if (state.tool==='spray') {
      spray(p.x,p.y); render();
      state.sprayTimer=setInterval(()=>{ if(state.drawing){ spray(state.last.x,state.last.y); render(); } },55);
    }
  }

  function pointerMove(e) {
    const p=eventPoint(e);
    statusCoords.textContent=`${p.x}, ${p.y}`;
    if (state.panStart) {
      viewport.scrollLeft=state.panStart.left-(e.clientX-state.panStart.clientX);
      viewport.scrollTop=state.panStart.top-(e.clientY-state.panStart.clientY);
      return;
    }
    if ((state.tool==='select'||state.tool==='lasso') && state.drawing) { updateSelection(p); return; }
    if (!state.drawing) return;

    if (state.tool==='pencil') line(state.last.x,state.last.y,p.x,p.y,'paint',1);
    if (state.tool==='brush') line(state.last.x,state.last.y,p.x,p.y,'paint',Math.max(3,state.width+2));
    if (state.tool==='eraser') line(state.last.x,state.last.y,p.x,p.y,'erase',Math.max(7,state.width*2+5));
    if (state.tool==='spray') spray(p.x,p.y);
    if (['pencil','brush','eraser','spray'].includes(state.tool)) render();
    if (['line','rect','rect-fill','roundrect','roundrect-fill','ellipse','ellipse-fill'].includes(state.tool)) {
      drawOverlay({type:state.tool,x1:state.start.x,y1:state.start.y,x2:p.x,y2:p.y});
    }
    state.last=p;
  }

  function pointerUp(e) {
    if (state.panStart) { state.panStart=null; updateCursor(); return; }
    if ((state.tool==='select'||state.tool==='lasso') && state.drawing) { finishSelection(eventPoint(e)); return; }
    if (!state.drawing) return;
    state.drawing=false;
    clearInterval(state.sprayTimer); state.sprayTimer=null;
    const p=eventPoint(e), s=state.start;
    if (state.tool==='line') line(s.x,s.y,p.x,p.y);
    if (state.tool==='rect') rect(s.x,s.y,p.x,p.y,false,false);
    if (state.tool==='rect-fill') rect(s.x,s.y,p.x,p.y,true,false);
    if (state.tool==='roundrect') rect(s.x,s.y,p.x,p.y,false,true);
    if (state.tool==='roundrect-fill') rect(s.x,s.y,p.x,p.y,true,true);
    if (state.tool==='ellipse') ellipse(s.x,s.y,p.x,p.y,false);
    if (state.tool==='ellipse-fill') ellipse(s.x,s.y,p.x,p.y,true);
    pushUndo(state.snapshot);
    state.snapshot=null;
    render();
  }

  function beginSelection(p,type) {
    if (state.selection && state.selection.complete && pointInSelection(p,state.selection)) {
      const before=snapshot();
      if (!state.selection.data) extractSelection(state.selection);
      clearSelectionPixels(state.selection);
      state.selection.floating=true;
      state.selection.dragOffset={x:p.x-state.selection.x,y:p.y-state.selection.y};
      state.selection.beforeMove=before;
      state.drawing=true;
      render();
      return;
    }
    commitFloatingSelection();
    state.selection = type==='lasso'
      ? {type:'lasso',points:[p],x:p.x,y:p.y,w:1,h:1,complete:false}
      : {type:'select',x:p.x,y:p.y,w:0,h:0,start:p,complete:false};
    state.drawing=true;
    state.start=p;
    drawOverlay();
  }

  function updateSelection(p) {
    const sel=state.selection;
    if (sel.floating && sel.dragOffset) {
      sel.x=Math.max(0,Math.min(W-sel.w,p.x-sel.dragOffset.x));
      sel.y=Math.max(0,Math.min(H-sel.h,p.y-sel.dragOffset.y));
    } else if (sel.type==='lasso') {
      const last=sel.points[sel.points.length-1];
      if(Math.abs(p.x-last.x)+Math.abs(p.y-last.y)>2) sel.points.push(p);
      updateLassoBounds(sel);
    } else {
      sel.x=Math.min(sel.start.x,p.x); sel.y=Math.min(sel.start.y,p.y);
      sel.w=Math.max(1,Math.abs(p.x-sel.start.x)); sel.h=Math.max(1,Math.abs(p.y-sel.start.y));
    }
    drawOverlay();
  }

  function finishSelection(p) {
    const sel=state.selection;
    state.drawing=false;
    if (sel.floating) {
      pasteSelectionPixels(sel);
      sel.floating=false; sel.dragOffset=null;
      pushUndo(sel.beforeMove); sel.beforeMove=null;
    } else if (sel.type==='lasso') {
      sel.points.push(p); sel.complete=true; updateLassoBounds(sel); buildLassoMask(sel); extractSelection(sel);
    } else {
      sel.complete=true; extractSelection(sel);
    }
    drawOverlay();
  }

  function updateLassoBounds(sel) {
    const xs=sel.points.map(p=>p.x), ys=sel.points.map(p=>p.y);
    const minX=Math.min(...xs), maxX=Math.max(...xs), minY=Math.min(...ys), maxY=Math.max(...ys);
    sel.x=minX;sel.y=minY;sel.w=Math.max(1,maxX-minX+1);sel.h=Math.max(1,maxY-minY+1);
  }

  function buildLassoMask(sel) {
    sel.mask=new Uint8Array(sel.w*sel.h);
    for(let y=0;y<sel.h;y++) for(let x=0;x<sel.w;x++) {
      if(pointInPolygon(sel.x+x+.5,sel.y+y+.5,sel.points)) sel.mask[y*sel.w+x]=1;
    }
  }
  function pointInPolygon(x,y,pts) {
    let inside=false;
    for(let i=0,j=pts.length-1;i<pts.length;j=i++){
      const xi=pts[i].x,yi=pts[i].y,xj=pts[j].x,yj=pts[j].y;
      const intersect=((yi>y)!==(yj>y)) && (x < (xj-xi)*(y-yi)/(yj-yi||1e-9)+xi);
      if(intersect) inside=!inside;
    }
    return inside;
  }
  function pointInSelection(p,sel) {
    if(p.x<sel.x||p.y<sel.y||p.x>=sel.x+sel.w||p.y>=sel.y+sel.h) return false;
    if(sel.mask) return !!sel.mask[(p.y-sel.y)*sel.w+(p.x-sel.x)];
    return true;
  }
  function extractSelection(sel) {
    sel.data=new Uint8Array(sel.w*sel.h);
    for(let y=0;y<sel.h;y++) for(let x=0;x<sel.w;x++) sel.data[y*sel.w+x]=getPixel(sel.x+x,sel.y+y);
  }
  function clearSelectionPixels(sel) {
    for(let y=0;y<sel.h;y++) for(let x=0;x<sel.w;x++) if(!sel.mask||sel.mask[y*sel.w+x]) setPixel(sel.x+x,sel.y+y,0);
  }
  function pasteSelectionPixels(sel) {
    if(!sel.data) return;
    for(let y=0;y<sel.h;y++) for(let x=0;x<sel.w;x++) if(!sel.mask||sel.mask[y*sel.w+x]) setPixel(sel.x+x,sel.y+y,sel.data[y*sel.w+x]);
  }
  function commitFloatingSelection() {
    const sel=state.selection;
    if(sel?.floating){ pasteSelectionPixels(sel); sel.floating=false; }
  }
  function copySelection() {
    const sel=state.selection;
    if(!sel?.complete) return beep();
    if(!sel.data) extractSelection(sel);
    state.clipboard={w:sel.w,h:sel.h,data:sel.data.slice(),mask:sel.mask?sel.mask.slice():null,type:sel.type};
  }
  function cutSelection() {
    const sel=state.selection;
    if(!sel?.complete) return beep();
    const before=snapshot(); copySelection(); clearSelectionPixels(sel); state.selection=null; pushUndo(before); render();
  }
  function pasteClipboard() {
    if(!state.clipboard) return beep();
    commitFloatingSelection();
    const c=state.clipboard;
    state.selection={type:c.type,x:Math.max(0,Math.floor((W-c.w)/2)),y:Math.max(0,Math.floor((H-c.h)/2)),w:c.w,h:c.h,data:c.data.slice(),mask:c.mask?c.mask.slice():null,complete:true,floating:true};
    drawOverlay();
  }
  function clearSelectedArea() {
    if(!state.selection?.complete) return beep();
    const before=snapshot(); clearSelectionPixels(state.selection); state.selection=null; pushUndo(before); render();
  }
  function selectAll() {
    commitFloatingSelection();
    state.selection={type:'select',x:0,y:0,w:W,h:H,complete:true}; extractSelection(state.selection); drawOverlay();
  }

  function placeText(text, p) {
    if(!text.trim()) return;
    const before=snapshot();
    const scale=2;
    const c=document.createElement('canvas');
    const cctx=c.getContext('2d');
    const weight=state.styles.bold?'bold ':'';
    const style=state.styles.italic?'italic ':'';
    cctx.font=`${style}${weight}${state.fontSize*scale}px ${state.font}`;
    const lines=text.split(/\r?\n/);
    const lineHeight=Math.ceil(state.fontSize*1.25*scale);
    c.width=Math.max(1,Math.ceil(Math.max(...lines.map(t=>cctx.measureText(t).width))+8*scale));
    c.height=Math.max(1,lineHeight*lines.length+8*scale);
    const tc=c.getContext('2d');
    tc.fillStyle='white';tc.fillRect(0,0,c.width,c.height);
    tc.font=`${style}${weight}${state.fontSize*scale}px ${state.font}`;
    tc.textBaseline='top';
    tc.fillStyle='black';tc.strokeStyle='black';tc.lineWidth=2*scale;
    lines.forEach((t,i)=> state.styles.outline ? tc.strokeText(t,2*scale,2*scale+i*lineHeight) : tc.fillText(t,2*scale,2*scale+i*lineHeight));
    const img=tc.getImageData(0,0,c.width,c.height);
    for(let y=0;y<c.height;y+=scale) for(let x=0;x<c.width;x+=scale){
      let dark=0;
      for(let yy=0;yy<scale;yy++) for(let xx=0;xx<scale;xx++) dark += 255-img.data[((y+yy)*c.width+(x+xx))*4];
      if(dark>255*scale*scale*.25) paintPixel(p.x+Math.floor(x/scale),p.y+Math.floor(y/scale));
    }
    pushUndo(before); render();
  }

  function setTool(tool) {
    commitFloatingSelection();
    if(!['select','lasso'].includes(tool)) state.selection=null;
    state.tool=tool;
    document.querySelectorAll('.tool-button').forEach(b=>{ const on=b.dataset.tool===tool; b.classList.toggle('active',on); b.setAttribute('aria-pressed',String(on)); });
    statusTool.textContent=TOOL_LABELS[tool];
    updateCursor(); drawOverlay();
  }
  function updateCursor() {
    const map={hand:'grab',text:'text',fill:'cell',eraser:'crosshair',select:'crosshair',lasso:'crosshair'};
    overlay.style.cursor=map[state.tool]||'crosshair';
  }
  function setZoom(z) {
    state.zoom=z;
    stage.style.width=`${W*z}px`; stage.style.height=`${H*z}px`;
    canvas.style.width=`${W*z}px`;canvas.style.height=`${H*z}px`;
    overlay.style.width=`${W*z}px`;overlay.style.height=`${H*z}px`;
    stage.classList.toggle('fatbits',z>=4);
    statusZoom.textContent=`${Math.round(z*100)}%`;
  }
  function toggleFatbits(){ setZoom(state.zoom===1?4:1); }

  function transformPixels(kind) {
    commitFloatingSelection();
    const before=snapshot(), out=new Uint8Array(W*H);
    for(let y=0;y<H;y++) for(let x=0;x<W;x++) {
      if(kind==='invert') out[index(x,y)]=state.pixels[index(x,y)]?0:1;
      if(kind==='flip-h') out[index(W-1-x,y)]=state.pixels[index(x,y)];
      if(kind==='flip-v') out[index(x,H-1-y)]=state.pixels[index(x,y)];
    }
    state.pixels=out; pushUndo(before); render();
  }
  function clearCanvas() {
    if(!confirm('Erase the entire painting?')) return;
    const before=snapshot(); state.pixels.fill(0); state.selection=null; pushUndo(before); render();
  }
  function newDocument() {
    if(state.dirty && !confirm('Discard the current painting?')) return;
    state.pixels.fill(0); state.undo.length=0; state.redo.length=0; state.selection=null; state.title='untitled'; state.dirty=false; titleEl.textContent=state.title; render();
  }

  function exportPNG() {
    commitFloatingSelection(); render();
    const link=document.createElement('a');
    const safe=(state.title==='untitled'?'macpaint-drawing':state.title).replace(/[^a-z0-9_-]+/gi,'-');
    link.download=`${safe}.png`; link.href=canvas.toDataURL('image/png'); link.click();
    state.dirty=false;
  }
  function saveProject() {
    commitFloatingSelection();
    const bytes=[];
    for(let i=0;i<state.pixels.length;i+=8){ let b=0; for(let bit=0;bit<8;bit++) if(state.pixels[i+bit]) b|=(1<<bit); bytes.push(b); }
    const payload={format:'MacPaintWeb',version:1,width:W,height:H,title:state.title,pixels:btoa(String.fromCharCode(...bytes))};
    const blob=new Blob([JSON.stringify(payload)],{type:'application/json'});
    const a=document.createElement('a');a.download=`${state.title}.mpw.json`;a.href=URL.createObjectURL(blob);a.click();URL.revokeObjectURL(a.href);
  }
  async function openFile(file) {
    if(!file) return;
    try {
      if(file.name.endsWith('.json')) {
        const obj=JSON.parse(await file.text());
        if(obj.format!=='MacPaintWeb'||obj.width!==W||obj.height!==H) throw new Error('Not a MacPaint Web project');
        const raw=atob(obj.pixels); const next=new Uint8Array(W*H);
        for(let i=0;i<raw.length;i++){ const b=raw.charCodeAt(i); for(let bit=0;bit<8;bit++) next[i*8+bit]=(b>>bit)&1; }
        state.pixels=next; state.title=obj.title||file.name.replace(/\.mpw\.json$/,'');
      } else {
        const bmp=await createImageBitmap(file);
        const temp=document.createElement('canvas');temp.width=W;temp.height=H;
        const t=temp.getContext('2d',{alpha:false});t.fillStyle='white';t.fillRect(0,0,W,H);
        const scale=Math.min(W/bmp.width,H/bmp.height);const dw=Math.round(bmp.width*scale),dh=Math.round(bmp.height*scale);
        t.drawImage(bmp,Math.floor((W-dw)/2),Math.floor((H-dh)/2),dw,dh);
        const img=t.getImageData(0,0,W,H).data; const next=new Uint8Array(W*H);
        for(let i=0,j=0;i<next.length;i++,j+=4){ const lum=.2126*img[j]+.7152*img[j+1]+.0722*img[j+2]; next[i]=lum<150?1:0; }
        state.pixels=next; state.title=file.name.replace(/\.[^.]+$/,'');
      }
      state.undo.length=0;state.redo.length=0;state.selection=null;state.dirty=false;titleEl.textContent=state.title;render();
    } catch(err){ alert(`Could not open file: ${err.message}`); }
  }

  function renderPatternSwatches() {
    const holder=document.querySelector('#patterns'); holder.innerHTML='';
    patterns.forEach((fn,i)=>{
      const b=document.createElement('button');b.className='pattern-button'+(i===state.pattern?' active':'');b.title=`Pattern ${i+1}`;b.setAttribute('aria-label',`Pattern ${i+1}`);
      const c=document.createElement('canvas');c.width=28;c.height=40;drawPatternCanvas(c,i);b.appendChild(c);
      b.addEventListener('click',()=>{state.pattern=i;document.querySelectorAll('.pattern-button').forEach((el,n)=>el.classList.toggle('active',n===i));drawPatternCanvas(document.querySelector('#current-pattern'),i);});
      holder.appendChild(b);
    });
    drawPatternCanvas(document.querySelector('#current-pattern'),state.pattern);
  }
  function drawPatternCanvas(c,i) {
    const cctx=c.getContext('2d');const img=cctx.createImageData(c.width,c.height);
    for(let y=0;y<c.height;y++) for(let x=0;x<c.width;x++){const j=(y*c.width+x)*4,v=patterns[i](x,y)?0:255;img.data[j]=v;img.data[j+1]=v;img.data[j+2]=v;img.data[j+3]=255;}
    cctx.putImageData(img,0,0);
  }

  function handleAction(action) {
    closeMenus();
    ({
      about:()=>aboutDialog.showModal(), new:newDocument, open:()=>fileInput.click(), save:exportPNG,
      'save-project':saveProject, undo, redo, cut:cutSelection, copy:copySelection, paste:pasteClipboard,
      'select-all':selectAll, 'clear-selection':clearSelectedArea, fatbits:toggleFatbits,
      invert:()=>transformPixels('invert'), 'flip-h':()=>transformPixels('flip-h'), 'flip-v':()=>transformPixels('flip-v'),
      'clear-canvas':clearCanvas
    }[action]||(()=>{}))();
  }

  function closeMenus() {
    document.querySelectorAll('.menu-wrap.open').forEach(m=>{m.classList.remove('open');m.querySelector('.menu-trigger').setAttribute('aria-expanded','false');});
  }

  document.querySelectorAll('.menu-trigger').forEach(btn=>btn.addEventListener('click',e=>{
    e.stopPropagation();const wrap=btn.closest('.menu-wrap'),was=wrap.classList.contains('open');closeMenus();if(!was){wrap.classList.add('open');btn.setAttribute('aria-expanded','true');}
  }));
  document.addEventListener('click',e=>{if(!e.target.closest('.menu-wrap'))closeMenus();});
  document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>handleAction(b.dataset.action)));
  document.querySelectorAll('[data-font]').forEach(b=>b.addEventListener('click',()=>{state.font=b.dataset.font;document.querySelectorAll('[data-font]').forEach(x=>x.classList.toggle('checked',x===b));closeMenus();}));
  document.querySelectorAll('[data-size]').forEach(b=>b.addEventListener('click',()=>{state.fontSize=Number(b.dataset.size);document.querySelectorAll('[data-size]').forEach(x=>x.classList.toggle('checked',x===b));closeMenus();}));
  document.querySelectorAll('[data-style]').forEach(b=>b.addEventListener('click',()=>{const k=b.dataset.style;state.styles[k]=!state.styles[k];b.classList.toggle('checked',state.styles[k]);closeMenus();}));
  document.querySelectorAll('.tool-button').forEach(b=>b.addEventListener('click',()=>setTool(b.dataset.tool)));
  document.querySelectorAll('.stroke-choice').forEach(b=>b.addEventListener('click',()=>{state.width=Number(b.dataset.width);document.querySelectorAll('.stroke-choice').forEach(x=>x.classList.toggle('active',x===b));}));
  document.querySelector('#zoom-box').addEventListener('click',toggleFatbits);
  fileInput.addEventListener('change',()=>{openFile(fileInput.files[0]);fileInput.value='';});

  overlay.addEventListener('pointerdown',pointerDown);
  overlay.addEventListener('pointermove',pointerMove);
  overlay.addEventListener('pointerup',pointerUp);
  overlay.addEventListener('pointercancel',pointerUp);
  overlay.addEventListener('contextmenu',e=>e.preventDefault());

  document.querySelector('#text-form').addEventListener('submit',e=>{
    if(e.submitter?.value==='cancel') return;
    e.preventDefault();
    const p=state.pendingTextPoint; const value=textValue.value;
    textDialog.close(); if(p) placeText(value,p); state.pendingTextPoint=null;
  });

  document.addEventListener('keydown',e=>{
    const meta=e.ctrlKey||e.metaKey;
    if(meta){
      const k=e.key.toLowerCase();
      if(k==='z'){e.preventDefault();e.shiftKey?redo():undo();}
      if(k==='y'){e.preventDefault();redo();}
      if(k==='n'){e.preventDefault();newDocument();}
      if(k==='o'){e.preventDefault();fileInput.click();}
      if(k==='s'){e.preventDefault();exportPNG();}
      if(k==='c'){e.preventDefault();copySelection();}
      if(k==='x'){e.preventDefault();cutSelection();}
      if(k==='v'){e.preventDefault();pasteClipboard();}
      if(k==='a'){e.preventDefault();selectAll();}
      if(k==='f'){e.preventDefault();toggleFatbits();}
      return;
    }
    if(e.target.matches('textarea,input')) return;
    const key=e.key.toLowerCase();
    const map={p:'pencil',b:'brush',e:'eraser',i:'line',r:e.shiftKey?'rect-fill':'rect',u:e.shiftKey?'roundrect-fill':'roundrect',o:e.shiftKey?'ellipse-fill':'ellipse',t:'text',g:'fill',s:'spray',m:'select',l:'lasso',h:'hand'};
    if(map[key]){e.preventDefault();setTool(map[key]);}
    if((e.key==='Backspace'||e.key==='Delete')&&state.selection){e.preventDefault();clearSelectedArea();}
    if(e.key==='Escape'){state.selection=null;drawOverlay();closeMenus();}
  });

  window.addEventListener('beforeunload',e=>{ if(state.dirty){e.preventDefault();e.returnValue='';} });

  // Animate marching-ants selection without redrawing the bitmap.
  setInterval(()=>{if(state.selection)drawOverlay();},160);

  renderPatternSwatches();
  document.querySelector('[data-font="sans-serif"]').classList.add('checked');
  document.querySelector('[data-size="18"]').classList.add('checked');
  setZoom(1);
  setTool('pencil');
  render();
})();
