'use strict';
(function(){
 const select=document.getElementById('site-language');
 function withCampaign(href){const u=new URL(href,location.href);const q=new URLSearchParams(location.search);for(const [k,v] of q){if(k.startsWith('utm_')||['fbclid','brid','noredirect'].includes(k))u.searchParams.set(k,v);}return u.href;}
 function remember(language) {
  try { localStorage.setItem('luna_site_language', language); } catch (_) {}
 }
 if (select) select.addEventListener('change', () => {
  const option = select.options[select.selectedIndex];
  if (!option.dataset.url) return;
  remember(option.value);
  location.assign(withCampaign(option.dataset.url));
 });
 document.querySelectorAll('[data-locale-link]').forEach(link => {
  link.href = withCampaign(link.getAttribute('href'));
  link.addEventListener('click', () => remember(link.hreflang));
 });
 const menu=document.querySelector('.menu-toggle'),nav=document.getElementById('navigation');
 if(menu&&nav){
  const labels=menu.dataset.labelClose?{open:menu.dataset.labelOpen,close:menu.dataset.labelClose}:null;
  const sync=open=>{menu.setAttribute('aria-expanded',String(open));if(labels)menu.setAttribute('aria-label',open?labels.close:labels.open);};
  const close=(focus)=>{nav.classList.remove('open');sync(false);if(focus)menu.focus();};
  menu.addEventListener('click',()=>{sync(nav.classList.toggle('open'));});
  if(labels){const leave=e=>{const t=e.relatedTarget;if(nav.classList.contains('open')&&t&&!nav.contains(t)&&t!==menu)close(false);};nav.addEventListener('focusout',leave);menu.addEventListener('focusout',leave);}
  nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>close(false)));
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&nav.classList.contains('open')){e.preventDefault();close(true);}});
 }
 const year=document.getElementById('year');if(year)year.textContent=new Date().getFullYear();
})();
