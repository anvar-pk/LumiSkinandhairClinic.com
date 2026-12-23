/* Lumi elegant public-page motion controller. Progressive enhancement only. */
(function(){
  'use strict';
  var reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduce||!('IntersectionObserver' in window))return;
  var selectors=[
    '.hero','main > h1','main > section','main > .section','main > .form-card',
    '.services-grid > *','.gallery-grid > *','.doctor-photo-gallery > *',
    '.grid > .card','.service-card','.form-card','.form-logo',
    'main > form','main form','footer'
  ];
  var nodes=[];
  selectors.forEach(function(selector){
    document.querySelectorAll(selector).forEach(function(node){
      if(nodes.indexOf(node)===-1)nodes.push(node);
    });
  });
  if(!nodes.length)return;
  document.documentElement.classList.add('lumi-motion');
  var index=0;
  nodes.forEach(function(node){
    node.classList.add('lumi-reveal');
    if(node.matches('.service-card,.gallery-grid > *, .services-grid > *, .grid > .card'))node.classList.add('lumi-card-hover');
    node.style.setProperty('--lumi-delay',Math.min((index%5)*65,260)+'ms');
    index++;
  });
  var observer=new IntersectionObserver(function(entries){
    entries.forEach(function(entry){
      if(entry.isIntersecting){
        entry.target.classList.add('lumi-visible');
        observer.unobserve(entry.target);
      }
    });
  },{threshold:0.08,rootMargin:'0px 0px -35px 0px'});
  nodes.forEach(function(node){observer.observe(node)});
  window.addEventListener('pageshow',function(){nodes.forEach(function(node){if(node.getBoundingClientRect().top<window.innerHeight)node.classList.add('lumi-visible')})},{once:true});
})();