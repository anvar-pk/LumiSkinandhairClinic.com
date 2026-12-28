/* LUMI New Year 2027 — decorative-only progressive enhancement.
   No form listeners, network calls, storage, or booking logic. */
(function(){
  'use strict';
  var reduceMotion=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(document.querySelector('.lumi-newyear-layer'))return;
  var layer=document.createElement('div');
  layer.className='lumi-newyear-layer';
  layer.setAttribute('aria-hidden','true');
  var marks=['✦','✧','·','✧'];
  for(var i=0;i<18;i++){
    var spark=document.createElement('span');
    spark.className='lumi-newyear-spark';
    spark.textContent=marks[i%marks.length];
    spark.style.setProperty('--x',((i*29+7)%100)+'%');
    spark.style.setProperty('--y',(7+(i*17)%86)+'%');
    spark.style.setProperty('--size',(9+(i%4)*4)+'px');
    spark.style.setProperty('--duration',(12+(i%6)*2)+'s');
    spark.style.setProperty('--delay',(-1*(i%17))+'s');
    spark.style.setProperty('--drift',((i%2?1:-1)*(12+(i%7)*5))+'px');
    spark.style.setProperty('--tone',i%3===0?'#E4C77E':'#C5A15B');
    layer.appendChild(spark);
  }
  for(var j=0;j<8;j++){
    var glow=document.createElement('i');
    glow.className='lumi-newyear-glow';
    glow.style.setProperty('--x',((j*41+11)%100)+'%');
    glow.style.setProperty('--y',(10+(j*19)%76)+'%');
    glow.style.setProperty('--duration',(3.8+(j%3)*1.2)+'s');
    glow.style.setProperty('--delay',(-j*.65)+'s');
    layer.appendChild(glow);
  }
  document.body.appendChild(layer);
  document.querySelectorAll('.form-card,.service-card,.google-review-item')
    .forEach(function(el){el.classList.add('lumi-newyear-accent')});
})();