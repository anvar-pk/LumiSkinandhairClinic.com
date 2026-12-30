/* LUMI New Year 2027 — decorative-only enhancement. Does not touch booking or form logic. */
(function(){
  'use strict';
  if(document.querySelector('.lumi-newyear-flag-flight')) return;
  var reduceMotion=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var flag=document.createElement('div');
  flag.className='lumi-newyear-flag-flight';
  flag.setAttribute('role','img');
  flag.setAttribute('aria-label','A colourful flying flag wishing Happy New Year 2027');
  flag.innerHTML='<span class="lumi-flag-pole"></span><span class="lumi-flag-cloth"><span>HAPPY NEW YEAR <b>2027</b></span></span>';
  document.body.appendChild(flag);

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