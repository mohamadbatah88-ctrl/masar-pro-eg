/* ====== الخلفية: شبكة عصبية متحركة ====== */
(function(){
  const c=$('#net'), x=c.getContext('2d'), still=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let nodes=[], w, h, last=0, mouse={x:-999,y:-999};
  function size(){
    const r=Math.min(devicePixelRatio||1,1.5); w=innerWidth; h=innerHeight; c.width=w*r; c.height=h*r; x.setTransform(r,0,0,r,0,0);
    nodes=[...Array(Math.min(75,Math.round(w*h/17000)))].map(()=>({x:Math.random()*w,y:Math.random()*h,vx:(Math.random()-.5)*.5,vy:(Math.random()-.5)*.5}));
    draw(0);
  }
  function draw(t){
    x.clearRect(0,0,w,h);
    const dark=document.documentElement.dataset.theme==='dark';
    nodes.forEach((a,i)=>{
      a.x+=a.vx; a.y+=a.vy; if(a.x<0||a.x>w) a.vx*=-1; if(a.y<0||a.y>h) a.vy*=-1;
      for(let j=i+1;j<nodes.length;j++){
        const b=nodes[j], d=Math.hypot(a.x-b.x,a.y-b.y);
        if(d<140){ x.strokeStyle=`rgba(197,160,89,${(1-d/140)*(dark?.28:.36)})`; x.beginPath(); x.moveTo(a.x,a.y); x.lineTo(b.x,b.y); x.stroke() }
      }
      const near=Math.hypot(a.x-mouse.x,a.y-mouse.y)<150;
      if(near){ x.strokeStyle='rgba(197,160,89,.45)'; x.beginPath(); x.moveTo(a.x,a.y); x.lineTo(mouse.x,mouse.y); x.stroke() }
      x.fillStyle=dark?'rgba(212,180,112,.6)':'rgba(168,132,64,.45)';
      x.beginPath(); x.arc(a.x,a.y,near?3:1.8,0,7); x.fill();
    });
  }
  function loop(t){ if(t-last>33){ last=t; draw(t) } requestAnimationFrame(loop) }
  addEventListener('resize',()=>{ if(innerWidth!==w) size(); else { h=innerHeight; size() } });
  addEventListener('pointermove',e=>mouse={x:e.clientX,y:e.clientY});
  size(); if(!still) requestAnimationFrame(loop);
})();

