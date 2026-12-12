'use strict';
(function(){
 const select=document.getElementById('site-language');
 // Language links keep the campaign of this tab (window.lunaCampaign: only the five utm_* keys,
 // and only with ad-measurement consent) plus noredirect; raw click ids and other query values
 // are not passed on. Links are rewritten again when the consent choice changes.
 function withCampaign(href){const u=new URL(href,location.href);if(new URLSearchParams(location.search).has('noredirect'))u.searchParams.set('noredirect','1');const c=window.lunaCampaign||{};for(const k of ['utm_source','utm_medium','utm_campaign','utm_content','utm_id']){if(c[k])u.searchParams.set(k,c[k]);}return u.href;}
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
  if (!link.dataset.href) link.dataset.href = link.getAttribute('href');
  link.href = withCampaign(link.dataset.href);
  link.addEventListener('click', () => remember(link.hreflang));
 });
 document.addEventListener('luna:consent',()=>{if(window.lunaCampaign&&window.lunaCampaign.sync)window.lunaCampaign.sync();document.querySelectorAll('[data-locale-link]').forEach(l=>{l.href=withCampaign(l.dataset.href||l.getAttribute('href'));});});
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
