/* LUMI New Year 2027 — decorative-only enhancement. Does not touch booking or form logic. */
(function(){
  'use strict';
  /* Keep exactly one greeting if this script is re-run during in-page navigation. */
  var existing=document.querySelectorAll('.lumi-newyear-cutout');
  if(existing.length){
    for(var k=1;k<existing.length;k++) existing[k].remove();
    document.querySelectorAll('.lumi-newyear-ribbon,.lumi-newyear-flag-flight,.lumi-newyear-band').forEach(function(node){node.remove();});
    return;
  }
  document.querySelectorAll('.lumi-newyear-ribbon,.lumi-newyear-flag-flight,.lumi-newyear-band,.lumi-newyear-layer').forEach(function(node){node.remove();});
  var reduceMotion=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var cutout=document.createElement('div');
  cutout.className='lumi-newyear-cutout';
  cutout.setAttribute('role','img');
  cutout.setAttribute('aria-label','Happy New Year 2027 colourful cutout');
  cutout.innerHTML='<span class="lumi-cutout-firework lumi-cutout-left">✦</span><span class="lumi-cutout-words"><span class="lumi-cutout-happy">Happy</span><span class="lumi-cutout-newyear">New Year</span><b class="lumi-cutout-year">2027</b></span><span class="lumi-cutout-firework lumi-cutout-right">✦</span>';
  document.body.appendChild(cutout);

  var layer=document.createElement('div');
  layer.className='lumi-newyear-layer';
  layer.setAttribute('aria-hidden','true');
  document.body.appendChild(layer);

  function burst(x,y){
    if(reduceMotion) return;
    var group=document.createElement('div');
    group.className='lumi-firework';
    group.style.left=x+'px'; group.style.top=y+'px';
    var label=document.createElement('strong');
    label.className='lumi-firework-year'; label.textContent='2027';
    group.appendChild(label);
    var colors=['#d7ad55','#b86b42','#f4dca5','#8b4513','#fff'];
    for(var i=0;i<30;i++){
      var dot=document.createElement('i');
      var angle=(Math.PI*2*i)/30, distance=45+(i%5)*13;
      dot.style.setProperty('--dx',(Math.cos(angle)*distance)+'px');
      dot.style.setProperty('--dy',(Math.sin(angle)*distance)+'px');
      dot.style.setProperty('--spark-color',colors[i%colors.length]);
      group.appendChild(dot);
    }
    layer.appendChild(group);
    setTimeout(function(){group.remove()},1500);
  }
  document.addEventListener('click',function(e){
    if(e.target.closest('a,button,input,select,textarea,iframe,[role="button"]')) return;
    burst(e.clientX,e.clientY);
  },{passive:true});
  document.addEventListener('keydown',function(e){
    if(e.key==='Enter' && (e.target===document.body || e.target===document.documentElement))
      burst(window.innerWidth/2,window.innerHeight/2);
  });
})();