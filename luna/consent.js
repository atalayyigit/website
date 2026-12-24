'use strict';
// Consent panel UI. The decision logic lives in the <head> (window.LunaConsent): it decides what
// may load. This file only shows the panel, reads the switches and calls LunaConsent.set().
(function () {
  const C = window.LunaConsent;
  const panel = document.getElementById('cmp');
  if (!C || !panel) return;
  const prefs = document.getElementById('cmp-prefs');
  const chooseBtn = panel.querySelector('[data-cmp-act="choose"]');
  const saveBtn = panel.querySelector('[data-cmp-act="save"]');
  const boxes = Array.from(panel.querySelectorAll('input[data-cmp]'));
  const root = document.documentElement;
  let opener = null, inFlow = false;

  // Reserve room under the page for the panel, so the footer and the last buttons can still be
  // scrolled into view above it (the header's "Get the app" stays visible at the top anyway).
  // When the panel floats (fixed), keyboard focus and scrolling must not leave a button under it:
  // scroll-padding keeps a focused element above the panel. On short phones it is in the page
  // flow (see home.css) and needs neither.
  function reserve() {
    const floating = root.classList.contains('cmp-open') && getComputedStyle(panel).position === 'fixed';
    const h = floating ? panel.offsetHeight + 'px' : '';
    document.body.style.paddingBottom = h;
    root.style.scrollPaddingBottom = h;
  }
  function showPrefs(on) {
    prefs.hidden = !on;
    panel.classList.toggle('is-prefs', on);
    saveBtn.hidden = !on;
    chooseBtn.hidden = on;
    chooseBtn.setAttribute('aria-expanded', String(on));
    reserve();
  }
  // While measurement is on by default (see CMP_OFF_UNTIL in the <head>), the panel says so
  // instead of "they stay off unless you allow them".
  function syncText() {
    const on = !!(C.defaultOn && C.defaultOn());
    panel.querySelectorAll('[data-cmp-text]').forEach(el => { el.hidden = (el.dataset.cmpText === 'on') !== on; });
  }
  function syncBoxes() {
    const g = C.granted;
    boxes.forEach(b => { b.checked = !!g[b.dataset.cmp]; });
  }
  function open(fromEl) {
    opener = fromEl || null;
    syncText();
    syncBoxes();
    root.classList.add('cmp-open');
    showPrefs(!!fromEl); // reopened from the footer: show the current choices straight away
    const first = fromEl ? boxes[0] : panel.querySelector('[data-cmp-act="reject"]');
    if (fromEl && first) first.focus();
    // On phones the panel sits in the page flow at the very top, far from the footer link that
    // opened it: bring it into view, otherwise the tap seems to do nothing.
    inFlow = !!fromEl && getComputedStyle(panel).position !== 'fixed';
    if (inFlow) panel.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function close() {
    root.classList.remove('cmp-open');
    reserve();
    if (opener) {
      opener.focus();
      if (inFlow) opener.scrollIntoView({ block: 'center', behavior: 'instant' });
      opener = null;
    }
    else if (panel.contains(document.activeElement)) {
      const brand = document.querySelector('.gnav .brand');
      if (brand) brand.focus();
    }
  }
  function choose(choice) { C.set(choice); close(); }

  panel.addEventListener('click', e => {
    const act = e.target.closest('[data-cmp-act]');
    if (!act) return;
    const a = act.dataset.cmpAct;
    if (a === 'accept') choose({ a: true, r: true, m: true });
    else if (a === 'reject') choose({ a: false, r: false, m: false });
    else if (a === 'choose') { syncBoxes(); showPrefs(true); boxes[0] && boxes[0].focus(); }
    else if (a === 'save') {
      const c = {};
      boxes.forEach(b => { c[b.dataset.cmp] = b.checked; });
      choose(c);
    }
  });
  // Escape closes the panel only when it was reopened to review a choice already made;
  // on a first visit there is no choice yet, so it stays (rejecting is one tap away).
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape' && C.choice) { e.preventDefault(); close(); }
  });
  document.querySelectorAll('[data-cmp-open]').forEach(btn => btn.addEventListener('click', () => open(btn)));
  document.addEventListener('luna:consent', () => { syncBoxes(); if (!C.choice) root.classList.add('cmp-open'); reserve(); });
  window.addEventListener('resize', reserve);
  syncText();
  showPrefs(false);
  reserve();
})();
