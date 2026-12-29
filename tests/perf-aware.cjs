// Performance Overview is a page of its own: like a person would, open it (from the bottom row)
// before tapping something on it, and leave it before tapping something on the main screen.
module.exports = function perfAware(p){
  // The bottom row steps aside while someone types on a phone, so put the keyboard away first.
  const tap = p.click.bind(p), real = async (sel, opts) => { if(/^#(summary|calc)Toggle$|^#mindBtn$/.test(sel)) await p.evaluate(()=>{ const e = document.activeElement; if(e && /INPUT|TEXTAREA/.test(e.tagName)) e.blur(); }); return tap(sel, opts); };
  const reach = async sel => {
    if(typeof sel === 'string'){
      const at = await p.locator(sel).first().evaluate(el => {
        const card = document.getElementById('perfCard'), open = card.classList.contains('tips-full');
        return { open, on: card.contains(el) && !el.closest('.top-right'), over: !!el.closest('.top-right, #sideDrawer, #sheet, #mind, #calcCard, #settingsCard'), out: !document.getElementById('appWrap').offsetParent && getComputedStyle(document.getElementById('appWrap')).display === 'none' };
      }, null, { timeout: 3000 }).catch(()=> null);
      if(at && !at.out && at.on && !at.open){ await real('#summaryToggle'); await p.waitForTimeout(300); }
      if(at && at.open && !at.on && !at.over){ await real('#perfBackBtn'); await p.waitForTimeout(300); }
    }
  };
  p.click = async (sel, opts) => { await reach(sel); return real(sel, opts); };
  const type = p.fill.bind(p); p.fill = async (sel, text, opts) => { await reach(sel); return type(sel, text, opts); };
  // What is on the main screen is put away while the page is open. Whether a card there is open is still asked of the card.
  const sees = p.isVisible.bind(p);
  p.isVisible = async (sel, opts) => (await sees(sel, opts)) || (typeof sel === 'string' && await p.locator(sel).first().evaluate(el =>
    document.documentElement.dataset.at === 'performance' && !document.documentElement.dataset.sheet && !!el.closest('#entryCard, #txLogCard, #countCard, #pendingCard') && !!el.offsetParent, null, { timeout: 1000 }).catch(()=> false));
  return p;
};
