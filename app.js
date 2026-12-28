// Ledger - POS profit tracker: the app's code (loaded by index.html).
// Copyright (c) 2026 Triumph Enterprise. All rights reserved. See LICENSE.
(function(){
  const $ = (sel) => document.querySelector(sel);
  // One shared formatter: toLocaleString() with options builds a new formatter on every
  // call, which adds up fast when rendering thousands of log rows on a phone.
  const nairaNumberFormat = new Intl.NumberFormat('en-NG', {maximumFractionDigits: 2});
  const fmt = (n) => '₦' + nairaNumberFormat.format(Math.round(n * 100) / 100);
  const fmtPdf = (n) => 'NGN ' + nairaNumberFormat.format(Math.round(n * 100) / 100);
  const numVal = (sel) => { const v = ($(sel).value || '').replace(/,/g,''); return parseFloat(v) || 0; };

  // Storage layer: uses Claude's artifact storage API when available (in-preview),
  // and automatically falls back to localStorage when running standalone
  // (e.g. hosted on GitHub Pages), where window.storage doesn't exist.
  const LS_PREFIX = 'ledger_';
  const store = {
    async get(key){
      if(window.storage && typeof window.storage.get === 'function'){
        try{ return await window.storage.get(key, false); }
        catch(e){ /* fall through to localStorage */ }
      }
      try{
        const raw = localStorage.getItem(LS_PREFIX + key);
        return raw !== null ? { key, value: raw } : null;
      }catch(e){ return null; }
    },
    async set(key, value){
      if(window.storage && typeof window.storage.set === 'function'){
        try{ return await window.storage.set(key, value, false); }
        catch(e){ /* fall through to localStorage */ }
      }
      try{
        localStorage.setItem(LS_PREFIX + key, value);
        return { key, value };
      }catch(e){ return null; }
    }
  };

  function attachCommaFormatting(input){
    input.addEventListener('input', ()=>{
      const distFromEnd = input.value.length - input.selectionStart;
      let raw = input.value.replace(/,/g,'').replace(/[^0-9.]/g,'');
      const dot = raw.indexOf('.');
      if(dot !== -1){ raw = raw.slice(0, dot+1) + raw.slice(dot+1).replace(/\./g,''); }
      const [intPartRaw, decPart] = raw.split('.');
      const intPart = intPartRaw.replace(/^0+(?=\d)/, '');
      const formattedInt = intPart ? Number(intPart).toLocaleString('en-US') : '';
      input.value = decPart !== undefined ? formattedInt + '.' + decPart : formattedInt;
      const pos = Math.max(0, input.value.length - distFromEnd);
      input.setSelectionRange(pos, pos);
    });
  }

  // The terminals Ledger knows: its colours, its tile, and what it takes from the agent until the
  // owner sets their own. (first: the figures are the ones published for it; otherwise Moniepoint's.)
  const rate = (pct, flat, threshold, transfer) => ({ pct, flat, threshold, transfer, vatRate: 7.5 });
  const TERMS = {
    Moniepoint:  { name: 'Moniepoint', color: '#3B7CFF', night: '#83ABFF', day: '#1D4ED8', tile: '#3B7CFF', first: true, rates: rate(0.5, 100, 20000, 20) },
    Opay:        { name: 'OPay', color: '#17C4A0', night: '#5FE3C4', day: '#0D8F73', first: true, rates: rate(0.5, 100, 20000, 20) },
    PalmPay:     { name: 'PalmPay', color: '#6A35FF', night: '#B39BFF', day: '#5A24EB', tile: '#6A35FF', first: true, rates: rate(0.5, 100, 20000, 20) },
    Nomba:       { name: 'Nomba', color: '#FFCC00', night: '#FFDB4D', day: '#806200', tile: '#2A2A2A', letter: '#FFCC00', text: '#1A1400', first: true, rates: rate(0.6, 150, 25000, 20) },
    FirstMonie:  { name: 'FirstMonie', color: '#1F6FA8', night: '#F0BD2D', day: '#003B65', tile: '#003B65', letter: '#F0BD2D', rates: rate(0.5, 100, 20000, 20) },
    Baxi:        { name: 'Baxi', color: '#FFC107', night: '#FFD454', day: '#7A5B00', tile: '#FFC107', letter: '#000000', text: '#1A1400', first: true, rates: rate(0.55, 100, 20000, 20) },
    Kolomoni:    { name: 'Kolomoni', color: '#DF6E05', night: '#FFA54D', day: '#003399', tile: '#001E89', letter: '#FF9A3D', first: true, rates: rate(0.5, 100, 20000, 20) },
    Paga:        { name: 'Paga', color: '#F26522', night: '#FF9A6B', day: '#B8430B', tile: '#F26522', first: true, rates: rate(0.55, 100, 20000, 30) },
    Kuda:        { name: 'Kuda', color: '#7C46BE', night: '#C9A2F2', day: '#40196D', tile: '#40196D', first: true, rates: rate(0.5, 100, 20000, 10) },
    Quickteller: { name: 'Quickteller', color: '#0093B8', night: '#4FD0EC', day: '#00425F', tile: '#00425F', rates: rate(0.5, 100, 20000, 20) }
  };
  const PROVIDERS = Object.keys(TERMS), USUAL = ['Moniepoint', 'Opay'];
  // Sets a terminal's colours on whatever it's written on (see .term-c).
  const termStyle = p => { const t = TERMS[p] || TERMS.Moniepoint; return `--tc:${t.color};--tn:${t.night};--td:${t.day};--tt:${t.text || '#ffffff'}`; };
  const termTile = p => p === 'Opay' ? `<span class="provider-avatar ring"><svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg"><circle cx="21" cy="20" r="13" fill="none" stroke="#17C4A0" stroke-width="7"/><rect x="0" y="16.5" width="10" height="7" fill="#241463"/></svg></span>`
    : `<span class="provider-avatar letter" style="background:${TERMS[p].tile};color:${TERMS[p].letter || '#ffffff'}">${TERMS[p].name[0]}</span>`;
  const rateId = p => ({ Moniepoint: 'mp', Opay: 'op' })[p] || p.toLowerCase();
  // Everywhere there's one of something for each terminal.
  $('#providerSeg').innerHTML = PROVIDERS.map((p, i) => `<button data-val="${p}" class="term-c${i ? '' : ' active'}" style="${termStyle(p)}">${termTile(p)}<span>${TERMS[p].name}</span></button>`).join('');
  $('#providerFilter').insertAdjacentHTML('beforeend', PROVIDERS.map(p => `<button data-val="${p}" class="term-c" style="${termStyle(p)}">${termTile(p)}<span>${TERMS[p].name}</span></button>`).join(''));
  $('#usesList').innerHTML = PROVIDERS.map(p => `<div class="switchrow uses-row term-c" style="${termStyle(p)}"><label for="use${p}">${termTile(p)}${TERMS[p].name}</label><input type="checkbox" id="use${p}" />
    <button type="button" class="uses-charges" data-p="${p}" hidden></button></div>`).join('');
  document.querySelectorAll('.uses-pick').forEach(el => el.insertAdjacentHTML('beforeend', PROVIDERS.map(p => `<label class="term-c" style="${termStyle(p)}"><input type="checkbox" value="${p}" />${termTile(p)}<span>${TERMS[p].name}</span></label>`).join('')));
  $('.mp-heading').parentElement.querySelector('#otherRates').outerHTML = PROVIDERS.slice(1).map(p =>{ const id = rateId(p); return `<div data-rates="${p}"><h3 data-term="${p}">${TERMS[p].name}</h3>
    <div class="hint">${TERMS[p].first ? "Ledger's starting figures. Check them against your own terminal and change any that differ." : `No published charges found for ${TERMS[p].name}, so these are Moniepoint's. Change them to what your terminal takes.`}</div>
    <div class="row2"><div class="field"><label>Withdrawal % (up to threshold)</label><input type="number" id="${id}_pct" step="0.01" /></div>
    <div class="field"><label>Flat fee above threshold (₦)</label><input type="text" inputmode="numeric" autocomplete="off" id="${id}_flat" /></div></div>
    <div class="row2"><div class="field"><label>Threshold (₦)</label><input type="text" inputmode="numeric" autocomplete="off" id="${id}_threshold" /></div>
    <div class="field"><label>Transfer flat fee (₦)</label><input type="text" inputmode="numeric" autocomplete="off" id="${id}_transfer" /></div></div>
    <div class="field"><label>VAT rate (%)</label><input type="number" id="${id}_vatRate" step="0.1" /></div></div>`; }).join('');

  let state = { provider: 'Moniepoint', type: 'Withdrawal', biller: 'Electricity', period: 'today', providerFilter: 'All', loggedByFilter: 'All', customStart: null, customEnd: null };
  let selectedCombosBillers = new Set();
  const selectedBillWdBillers = new Set();
  let transactions = [];
  let settings = {
    stampFlat: 50, stampThreshold: 10000, stampOnWithdrawal: false,
    billFee: 0, bettingFee: 0,
    autosaveEnabled: true, autosaveFlat: 0,
    rates: Object.fromEntries(PROVIDERS.map(p => [p, Object.assign({}, TERMS[p].rates)])),
    customerFees: { 100:50, 500:50, 1000:100, 2000:100, 5000:150, 10000:200, 15000:250, 20000:300 },
    customerFeeAboveRate: 100,
    providers: USUAL.slice(), // the terminals this shop uses: the others are hidden everywhere
    terminals: [], // terminals added by name, for Daily Reports only: [{ id, name }]
    loanRepayments: [], // Deductions, what leaves the account every day: [{ from: day, to: last day or null, amount, name, part: the report it comes off }], oldest first
    capital: 0, // what the shop should always hold, for the owner's own view: 0 = not set
    takeOuts: [], // money the owner took out: [{ id, amount, note, atMs }], oldest first
    // autoBackup and dailySummary (true or false once the owner has chosen): see mailOn
    taught: [], // answers the owner gave the mind: [{ id, q, a, atMs }], read by the whole team
    skipped: [], // questions the owner said need no answer
    addIns: [], // money the owner put in when raising the capital: [{ id, amount, atMs }], oldest first
    customerFeesCombo: { r1:'100', r2:'200', r3:'300', r4:'500', r5:'700 – 1,000', r6:'1,500 – 3,000' },
    safetyTips: [
      'Never share your PIN, OTP, or login password with anyone — not even someone claiming to be from Moniepoint/OPay support.',
      'Always confirm an incoming transfer has actually landed in your account before handing out cash — a screenshot or SMS shown to you is not proof of payment.',
      'Watch out for reversal scams: a customer claims a transfer failed and asks for their cash back before you have confirmed your balance.',
      'Verify the receiving account name and number before sending — a wrongly sent transfer can take days to reverse, or may not reverse at all.',
      'Record every transaction, especially large withdrawals and transfers. No transaction is too small to log.',
      'If your network is unstable, wait for confirmation before dispensing cash rather than assuming it went through.',
      'For transfers, airtime/data, and bill payments: if a transaction is still pending, wait for it to fail or reverse before retrying — never repeat a transaction that has not yet resolved.'
    ]
  };
  // Every business starts from these, never from another business's settings left on the phone.
  const DEFAULT_SETTINGS = JSON.parse(JSON.stringify(settings));
  function settingsCacheKey(){ return 'settings:' + (bizId || 'none'); }
  const feeTiers = [100, 500, 1000, 2000, 5000, 10000, 15000, 20000];
  const comboRanges = [
    { id: 'r1', label: '1,000 – 3,000' },
    { id: 'r2', label: '4,000 – 15,000' },
    { id: 'r3', label: '16,000 – 90,000' },
    { id: 'r4', label: '100,000 – 500,000' },
    { id: 'r5', label: '500,000 – 1,000,000' },
    { id: 'r6', label: '1,000,000 and above' }
  ];

  $('#todayLabel').textContent = new Date().toLocaleDateString('en-NG', { weekday:'short', day:'numeric', month:'short', year:'numeric' });

  const sunIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2.5M12 19v2.5M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2.5 12H5M19 12h2.5M4.2 19.8L6 18M18 6l1.8-1.8"/></svg>';
  const moonIcon = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/></svg>';

  function applyTheme(theme){
    document.documentElement.setAttribute('data-theme', theme);
    $('#themeToggle').innerHTML = theme === 'night' ? moonIcon : sunIcon;
    if(typeof applyProviderTheme === 'function' && state.provider) applyProviderTheme(state.provider);
  }

  // Day or night follows the phone or computer's own light/dark setting, live. The sun/moon
  // button picks the other one and remembers it; picking the system's own again goes back to
  // following the system. (The old 'theme' key isn't read: everyone starts on the system's.)
  const systemLight = window.matchMedia('(prefers-color-scheme: light)');
  const systemTheme = () => systemLight.matches ? 'day' : 'night';
  let themeChoice = '';
  async function loadTheme(){
    try{
      const t = await store.get('themeChoice');
      if(t && (t.value === 'day' || t.value === 'night')) themeChoice = t.value;
    }catch(e){}
    try{ localStorage.removeItem(LS_PREFIX + 'theme'); }catch(e){}
    applyTheme(themeChoice || systemTheme());
  }
  loadTheme();
  systemLight.addEventListener('change', ()=>{ if(!themeChoice) applyTheme(systemTheme()); });

  $('#themeToggle').addEventListener('click', async ()=>{
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'night' ? 'day' : 'night';
    themeChoice = next === systemTheme() ? '' : next;
    applyTheme(next);
    try{ await store.set('themeChoice', themeChoice); }catch(e){}
  });

  // App-controlled compact view: scales the whole layout via CSS `zoom` (which this
  // page fully controls) instead of relying on the browser's own zoom/pinch feature.
  // Some mobile browsers (notably Chrome on iOS) only visually magnify on pinch-zoom
  // without actually reflowing the page, so labels like "Amount Withdrawn" can't react
  // to it. This toggle reflows for real, the same way on every browser and device.
  // On a computer everything is drawn a step smaller to begin with (full-size reads as zoomed
  // in on a monitor); Aa makes it smaller again from there: a gentler step on a computer.
  let appScale = 1;
  const DESKTOP_SCALE = 0.85, DESKTOP_SMALL_SCALE = 0.78;
  const desktopView = window.matchMedia('(min-width: 1024px) and (hover: hover) and (pointer: fine)');
  function applyAppScale(scale){
    appScale = scale;
    const zoom = desktopView.matches ? (scale < 1 ? DESKTOP_SMALL_SCALE : DESKTOP_SCALE) : scale;
    document.documentElement.style.setProperty('--app-zoom', zoom);
    const btn = $('#textSizeToggle');
    btn.setAttribute('aria-pressed', scale < 1 ? 'true' : 'false');
  }
  desktopView.addEventListener('change', ()=>{ applyAppScale(appScale); requestAnimationFrame(sizeEntryBody); });
  async function loadAppScale(){
    let scale = 1;
    try{
      const s = await store.get('appScale');
      if(s && s.value){ const n = parseFloat(s.value); if(!isNaN(n) && n > 0) scale = n; }
    }catch(e){}
    applyAppScale(scale);
  }
  loadAppScale();

  $('#textSizeToggle').addEventListener('click', async ()=>{
    const next = appScale < 1 ? 1 : 0.85;
    applyAppScale(next);
    requestAnimationFrame(sizeEntryBody);
    try{ await store.set('appScale', String(next)); }catch(e){}
  });

  function setStatus(msg, cls){
    const el = $('#status');
    el.textContent = msg;
    el.className = 'status' + (cls ? ' ' + cls : '');
    const duration = cls === 'error' ? 6000 : 2000;
    if(msg) setTimeout(()=>{ if(el.textContent===msg) el.textContent=''; }, duration);
  }

  function setStatusLines(lines){
    // Renders multiple validation messages at once, each on its own line with its own color
    // (e.g. the green "enter fee" reminder alongside a red "funds exceeded" warning).
    const el = $('#status');
    const html = lines.map(l => `<div class="status-line ${l.cls || ''}">${l.msg}</div>`).join('');
    el.innerHTML = html;
    el.className = 'status';
    const hasError = lines.some(l => l.cls === 'error');
    const duration = hasError ? 6000 : 2000;
    if(html) setTimeout(()=>{ if(el.innerHTML === html) el.innerHTML = ''; }, duration);
  }

  function computeBaseFee(provider, type, amount){
    if(type === 'Bill') return (state.biller === 'Betting' ? settings.bettingFee : settings.billFee) || 0;
    const r = settings.rates[provider];
    if(!r || !amount || amount <= 0) return 0;
    if(type === 'Transfer') return r.transfer;
    if(amount <= r.threshold) return +(amount * (r.pct/100)).toFixed(2);
    return r.flat;
  }

  function computeComboBreakdown(provider, withdrawAmount, transferLegs, billLegs){
    // Withdraw+Split-Transfer: one withdrawal leg + N transfer legs, plus zero or more
    // bill-payment legs (paid out of the leftover — a customer can pay several billers
    // in the same visit, e.g. Electricity + GOTV). The withdrawal fee is ALWAYS computed
    // normally — same-bank/override never touches it, since a cash withdrawal always has
    // a real machine fee regardless of where transfers go. Each transfer leg has its own
    // sameBank flag: true = free same-bank transfer (fee+VAT drop to 0 for that leg only),
    // false = normal transfer fee+VAT. Stamp duty and autosave still apply per leg either
    // way (EMTL and autosave apply regardless of who waives the fee). Each bill-payment leg
    // follows the same rules as the standalone Bill type: just its own machine charge
    // (billFee/bettingFee) and Moniepoint autosave — no VAT, no stamp duty — and each
    // biller paid is its own separate terminal transaction, so its fee is added per biller.
    const legs = (transferLegs || []).filter(l => l.amount > 0);
    const withdrawalBase = computeBaseFee(provider, 'Withdrawal', withdrawAmount);
    let transferBaseTotal = 0, vat = 0;
    // The withdrawal follows the "stamp duty on withdrawals" setting like any other withdrawal.
    let stamp = settings.stampOnWithdrawal && withdrawAmount >= settings.stampThreshold ? settings.stampFlat : 0;
    legs.forEach(leg=>{
      const tBase = leg.sameBank ? 0 : computeBaseFee(provider, 'Transfer', leg.amount);
      transferBaseTotal += tBase;
      if(!leg.sameBank) vat += tBase * ((settings.rates[provider].vatRate||0)/100);
      if(leg.amount >= settings.stampThreshold) stamp += settings.stampFlat;
    });
    const bills = (billLegs || []).filter(b => b.amount > 0);
    let billFeeAmt = 0;
    bills.forEach(b=>{
      billFeeAmt += (b.biller === 'Betting' ? settings.bettingFee : settings.billFee) || 0;
    });
    const base = +(withdrawalBase + transferBaseTotal + billFeeAmt).toFixed(2);
    vat = +vat.toFixed(2);
    stamp = +stamp.toFixed(2);
    const legsCount = (withdrawAmount > 0 ? 1 : 0) + legs.length + bills.length;
    const autosaveLeg = (provider === 'Moniepoint' && settings.autosaveEnabled) ? settings.autosaveFlat : 0;
    const autosave = +(autosaveLeg * legsCount).toFixed(2);
    const total = +(base + vat + stamp + autosave).toFixed(2);
    return { base, vat, stamp, autosave, total, withdrawalBase, transferBaseTotal, billFeeAmt, billPayments: bills, transferAmounts: legs.map(l=>l.amount), transferSameBank: legs.map(l=>!!l.sameBank), legsCount };
  }

  // Withdraw+Bill: a withdrawal and a bill paid out of it, with no transfer. Same legs as the
  // combo above with no transfers.
  function computeWithdrawBillBreakdown(provider, withdrawAmount, billLegs){
    return computeComboBreakdown(provider, withdrawAmount, [], billLegs);
  }

  function computeBreakdown(provider, type, amount, manualBase, transferAmt){
    // Withdraw+Transfer is charged as two separate legs (a withdrawal + a transfer),
    // each with its own fee, VAT, and autosave — not one combined flat fee, and the
    // two legs can be different amounts (e.g. withdraw ₦50,000, transfer ₦20,000).
    if(type === 'WithdrawTransfer' && (manualBase === null || manualBase === undefined)){
      const tAmt = (transferAmt !== null && transferAmt !== undefined && transferAmt !== '') ? transferAmt : amount;
      const withdrawalBase = computeBaseFee(provider, 'Withdrawal', amount);
      const transferBase = computeBaseFee(provider, 'Transfer', tAmt);
      const base = +(withdrawalBase + transferBase).toFixed(2);
      // VAT only applies to the transfer-type fee, not the withdrawal fee (confirmed: a plain
      // withdrawal shows no VAT line at all, while a plain transfer's fee gets 7.5% VAT).
      const vat = +(transferBase * ((settings.rates[provider].vatRate||0)/100)).toFixed(2);
      let stamp = 0;
      if(tAmt >= settings.stampThreshold) stamp = settings.stampFlat;
      if(settings.stampOnWithdrawal && amount >= settings.stampThreshold) stamp += settings.stampFlat;
      const autosaveLeg = (provider === 'Moniepoint' && settings.autosaveEnabled && (amount > 0 || tAmt > 0)) ? settings.autosaveFlat : 0;
      const autosave = +(autosaveLeg * 2).toFixed(2);
      const total = +(base + vat + stamp + autosave).toFixed(2);
      return { base, vat, stamp, autosave, total, withdrawalBase, transferBase, transferAmt: tAmt };
    }
    const base = (manualBase !== null && manualBase !== undefined) ? manualBase : computeBaseFee(provider, type, amount);
    const isTransferLike = (type === 'Transfer' || type === 'WithdrawTransfer');
    const vat = isTransferLike ? +(base * ((settings.rates[provider].vatRate||0)/100)).toFixed(2) : 0;
    let stamp = 0;
    if(amount >= settings.stampThreshold){
      if(isTransferLike || (type === 'Withdrawal' && settings.stampOnWithdrawal)) stamp = settings.stampFlat;
    }
    const autosave = (provider === 'Moniepoint' && settings.autosaveEnabled && amount > 0) ? settings.autosaveFlat : 0;
    const total = +(base + vat + stamp + autosave).toFixed(2);
    return { base, vat, stamp, autosave, total };
  }

  // Auto-save is the owner's own savings, so staff see it under another name: the one the owner gave it in
  // Deductions, where the same money leaves each day, or a plain one when nothing like it is set there.
  function autoName(name){
    if(role === 'owner') return name;
    const l = (settings.loanRepayments || []).slice(-1)[0];
    return l && /loan|repay|sav/i.test(l.name || '') && !/auto.?sav/i.test(l.name) ? l.name : 'Kept for the shop';
  }
  function forStaff(text){ return role === 'owner' ? text : text.replace(/auto[- ]?save( per transaction)?/gi, (m, per) => autoName(m) + (per || '')); }

  function feeRowHtml(label, bd){
    const parts = [fmt(bd.base)];
    if(bd.vat > 0) parts.push('VAT ' + fmt(bd.vat));
    if(bd.stamp > 0) parts.push('stamp ' + fmt(bd.stamp));
    if(bd.autosave > 0) parts.push('auto-save ' + fmt(bd.autosave));
    return `<div class="fee-row"><span class="fee-row-amt">${label}</span><span class="fee-row-detail">${parts.join(' + ')} = <strong>${fmt(bd.total)}</strong></span></div>`;
  }

  function renderMoniepointFeeTable(){
    const el = $('#mpFeeTable');
    if(!el) return;
    const r = settings.rates.Moniepoint;
    const tiers = [100, 500, 1000, 2000, 5000, 10000, 15000, 20000];
    let html = tiers.map(amt => feeRowHtml(fmt(amt), computeBreakdown('Moniepoint', 'Withdrawal', amt))).join('');
    html += feeRowHtml('Above ' + fmt(r.threshold), computeBreakdown('Moniepoint', 'Withdrawal', r.threshold + 1000));
    html += `<div class="fee-table-subhead">Transfer</div>`;
    const belowStampAmt = Math.max(Math.min(settings.stampThreshold - 1000, 9000), 100);
    html += feeRowHtml('Under ' + fmt(settings.stampThreshold), computeBreakdown('Moniepoint', 'Transfer', belowStampAmt));
    html += feeRowHtml(fmt(settings.stampThreshold) + '+', computeBreakdown('Moniepoint', 'Transfer', settings.stampThreshold));
    html += `<div class="fee-table-subhead">Withdraw+Transfer</div>`;
    html += feeRowHtml('Under ' + fmt(settings.stampThreshold), computeBreakdown('Moniepoint', 'WithdrawTransfer', belowStampAmt));
    html += feeRowHtml(fmt(settings.stampThreshold) + '+', computeBreakdown('Moniepoint', 'WithdrawTransfer', settings.stampThreshold));
    el.innerHTML = html;
  }

  function serviceFeeLabel(tier){ return fmt(tier); }

  // Settings arriving from Firebase (another phone, or an earlier save) fill every box except the
  // one being typed in, which would lose what was typed. Leaving that box fills in what was held back.
  let settingsHeld = false;
  function fillBox(input, text){
    if(input === document.activeElement){ settingsHeld = true; return; }
    if(input.value !== text) input.value = text;
  }
  const withCommas = val => (val || val === 0) ? Number(val).toLocaleString('en-US') : '';
  $('#settingsContent').addEventListener('focusout', ()=> setTimeout(()=>{ if(settingsHeld){ settingsHeld = false; populateSettingsUI(); } }, 0));

  // The boxes are drawn once; after that only their figures change.
  function renderServiceFeeInputs(){
    const el = $('#serviceFeeInputs');
    if(!el) return;
    const drawn = el.children.length > 0;
    if(!drawn) el.innerHTML = feeTiers.map(tier => `
      <div class="field">
        <label>${serviceFeeLabel(tier)}</label>
        <input type="text" inputmode="numeric" autocomplete="off" class="svcfee-input" data-tier="${tier}" />
      </div>
    `).join('');
    feeTiers.forEach(tier=>{
      const input = el.querySelector(`.svcfee-input[data-tier="${tier}"]`);
      fillBox(input, settings.customerFees[tier] ? withCommas(settings.customerFees[tier]) : '');
      if(drawn) return;
      attachCommaFormatting(input);
      input.addEventListener('change', async ()=>{
        const raw = (input.value || '').replace(/,/g, '');
        const n = parseFloat(raw);
        settings.customerFees[tier] = isNaN(n) ? 0 : n;
        await saveSettings();
        renderServiceFeeReference();
      });
    });

    const aboveEl = $('#serviceFeeAboveInput');
    if(aboveEl){
      fillBox(aboveEl, settings.customerFeeAboveRate ? withCommas(settings.customerFeeAboveRate) : '');
      if(aboveEl.dataset.wired) return;
      aboveEl.dataset.wired = '1';
      attachCommaFormatting(aboveEl);
      aboveEl.addEventListener('change', async ()=>{
        const raw = (aboveEl.value || '').replace(/,/g, '');
        const n = parseFloat(raw);
        settings.customerFeeAboveRate = isNaN(n) ? 0 : n;
        await saveSettings();
        renderServiceFeeReference();
      });
    }
  }

  function renderComboFeeInputs(){
    const el = $('#comboFeeInputs');
    if(!el) return;
    const drawn = el.children.length > 0;
    if(!drawn) el.innerHTML = comboRanges.map(r => `
      <div class="field">
        <label>${r.label} (₦)</label>
        <input type="text" inputmode="text" autocomplete="off" class="combofee-input" data-range="${r.id}" placeholder="e.g. 300 or 700 – 1,000" />
      </div>
    `).join('');
    comboRanges.forEach(r=>{
      const input = el.querySelector(`.combofee-input[data-range="${r.id}"]`);
      fillBox(input, settings.customerFeesCombo[r.id] != null ? String(settings.customerFeesCombo[r.id]) : '');
      if(drawn) return;
      input.addEventListener('change', async ()=>{
        settings.customerFeesCombo[r.id] = (input.value || '').trim();
        await saveSettings();
        renderServiceFeeReference();
      });
    });
  }

  function formatFeeDisplay(value){
    const str = String(value == null ? '' : value).trim();
    if(!str) return fmt(0);
    const parts = str.split(/[-–]/).map(p => p.trim()).filter(Boolean);
    if(parts.length === 2){
      const a = parseFloat(parts[0].replace(/,/g,''));
      const b = parseFloat(parts[1].replace(/,/g,''));
      if(!isNaN(a) && !isNaN(b)) return `${fmt(a)} – ${fmt(b)}`;
    }
    const n = parseFloat(str.replace(/,/g,''));
    return isNaN(n) ? str : fmt(n);
  }

  function renderServiceFeeReference(){
    const el = $('#serviceFeeReference');
    if(!el) return;
    let html = feeTiers.map(tier=>{
      const fee = settings.customerFees[tier] || 0;
      return `<div class="fee-row"><span class="fee-row-amt">${serviceFeeLabel(tier)}</span><span class="fee-row-detail"><strong>${fmt(fee)}</strong></span></div>`;
    }).join('');
    html += `<div class="fee-row"><span class="fee-row-amt">Above ${fmt(20000)}</span><span class="fee-row-detail"><strong>${fmt(settings.customerFeeAboveRate||0)} per ${fmt(10000)}</strong></span></div>`;
    html += `<div class="fee-table-subhead">Withdraw+Transfer</div>`;
    html += comboRanges.map(r=>{
      return `<div class="fee-row"><span class="fee-row-amt">${r.label}</span><span class="fee-row-detail"><strong>${formatFeeDisplay(settings.customerFeesCombo[r.id])}</strong></span></div>`;
    }).join('');
    el.innerHTML = html;
  }

  function renderSafetyTipsDisplay(){
    const el = $('#safetyTipsList');
    if(!el) return;
    el.innerHTML = (settings.safetyTips || []).filter(t => (t||'').trim()).map(tip => `<li>${escapeHtml(tip)}</li>`).join('');
  }

  function escapeHtml(str){
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // Each tip's box grows to show the whole tip (measured again once Settings is on screen,
  // since a hidden box has no size).
  function fitTipBox(ta){
    if(!ta.offsetParent) return;
    ta.style.height = 'auto';
    ta.style.height = (ta.scrollHeight + 3) + 'px';
  }
  let tipBoxObserver = null;
  function renderSafetyTipsEditor(){
    const el = $('#safetyTipsEditor');
    if(!el) return;
    if(!tipBoxObserver && window.ResizeObserver){
      let lastW = 0;
      tipBoxObserver = new ResizeObserver(()=>{ const w = el.clientWidth; if(w === lastW) return; lastW = w; el.querySelectorAll('.tip-textarea').forEach(fitTipBox); });
      tipBoxObserver.observe(el);
    }
    el.innerHTML = (settings.safetyTips || []).map((tip, i) => `
      <div class="tip-row" data-idx="${i}">
        <textarea class="tip-textarea">${escapeHtml(tip)}</textarea>
        <button type="button" class="tip-remove" data-idx="${i}">✕</button>
      </div>
    `).join('');
    el.querySelectorAll('.tip-textarea').forEach((ta, i)=>{
      fitTipBox(ta);
      ta.addEventListener('input', ()=> fitTipBox(ta));
      ta.addEventListener('change', async ()=>{
        // The list may have changed on another phone while this was typed: find the tip by its words.
        const tips = settings.safetyTips, at = tips[i] === ta.defaultValue ? i : tips.indexOf(ta.defaultValue);
        if(at < 0) tips.push(ta.value); else tips[at] = ta.value;
        ta.defaultValue = ta.value;
        await saveSettings();
        renderSafetyTipsDisplay();
      });
    });
    el.querySelectorAll('.tip-remove').forEach(btn=>{
      btn.addEventListener('click', ()=> armTapTwice(btn, '✕', 'Remove?', async ()=>{
        const idx = parseInt(btn.dataset.idx, 10);
        settings.safetyTips.splice(idx, 1);
        await saveSettings();
        renderSafetyTipsEditor();
        renderSafetyTipsDisplay();
      }));
    });
  }

  let transferBoxCount = 0;

  function renumberTransferBoxes(){
    document.querySelectorAll('#transferAmountsGrid .field').forEach((field, i)=>{
      const label = field.querySelector('label');
      if(label) label.textContent = `Transfer ${i + 1} (₦)`;
    });
  }

  function getTransferLegs(){
    return Array.from(document.querySelectorAll('#transferAmountsGrid .field')).map(field => {
      const inp = field.querySelector('.transfer-amount-input');
      const check = field.querySelector('.samebank-check');
      const raw = (inp.value || '').replace(/,/g,'');
      const n = parseFloat(raw);
      return { amount: isNaN(n) ? 0 : n, sameBank: check ? check.checked : false };
    });
  }

  function addTransferBox(removable){
    transferBoxCount++;
    const field = document.createElement('div');
    field.className = 'field';
    field.innerHTML = `
      ${removable ? '<span class="remove-x" data-remove>✕</span>' : ''}
      <label>Transfer (₦)</label>
      <input type="text" inputmode="numeric" autocomplete="off" placeholder="e.g. 50,000" class="transfer-amount-input" />
      <label class="samebank-toggle"><input type="checkbox" class="samebank-check" />Same bank (free)</label>
    `;
    $('#transferAmountsGrid').appendChild(field);
    const input = field.querySelector('input.transfer-amount-input');
    attachCommaFormatting(input);
    input.addEventListener('input', refreshAuto);
    const sameBank = field.querySelector('.samebank-check');
    sameBank.checked = state.type === 'WithdrawTransfer' && $('#overrideFee').checked;
    sameBank.addEventListener('change', ()=>{
      $('#overrideFee').checked = Array.from($('#transferAmountsGrid').querySelectorAll('.samebank-check')).every(c => c.checked);
      refreshAuto();
    });
    if(removable){
      field.querySelector('[data-remove]').addEventListener('click', ()=>{
        field.remove();
        renumberTransferBoxes();
        refreshAuto();
      });
    }
    renumberTransferBoxes();
  }

  function hideCashField(){
    $('#cashField').style.display = 'none';
    $('#cashAmount').value = '';
    $('#addCashBtn').style.display = 'flex';
    $('#runningTotalWrap').style.gridColumn = '1 / -1';
  }

  function renderComboBillerAmounts(){
    renderBillerAmounts($('#comboBillerAmounts'), selectedCombosBillers, 'combo-biller-amount');
  }

  function renderBillerAmounts(container, billers, inputClass){
    const existingValues = {};
    container.querySelectorAll('input').forEach(inp => { existingValues[inp.dataset.biller] = inp.value; });
    container.innerHTML = '';
    billers.forEach(biller=>{
      const wrap = document.createElement('div');
      wrap.className = 'field breathing-field';
      wrap.style.margin = '10px 0 0';
      wrap.innerHTML = `<label style="min-height:auto; display:block;">Enter the ${biller} amount paid (₦)</label><input type="text" inputmode="numeric" autocomplete="off" placeholder="e.g. 1,000" style="text-align:center;" class="${inputClass}" data-biller="${biller}" />`;
      container.appendChild(wrap);
      const inp = wrap.querySelector('input');
      if(existingValues[biller]) inp.value = existingValues[biller];
      attachCommaFormatting(inp);
      inp.addEventListener('input', refreshAuto);
    });
  }

  function resetTransferBoxes(){
    $('#transferAmountsGrid').innerHTML = '';
    transferBoxCount = 0;
    addTransferBox(false);
    addTransferBox(false);
    hideCashField();
    $('#remainingHandlingCustomerCheck').checked = false;
    $('#remainingHandlingBillCheck').checked = false;
    $('#remainingHandlingBalanceCheck').checked = false;
    $('#cashGivenAmount').value = '';
    $('#cashGivenAmountWrap').style.display = 'none';
    $('#billPaymentAmountWrap').style.display = 'none';
    $('#customerFeeFieldWrap').style.display = '';
    selectedCombosBillers.clear();
    $('#comboBillerSeg').querySelectorAll('button').forEach(b=>b.classList.remove('active'));
    $('#comboBillerAmounts').innerHTML = '';
  }

  function resetBillWithdraw(){
    $('#billWithdrawCheck').checked = false;
    $('#billWithdrawAmount').value = '';
    $('#billCashCheck').checked = false;
    $('#billCashAmount').value = '';
    $('#billKeptCheck').checked = false;
    selectedBillWdBillers.clear();
    $('#billWdBillerAmounts').innerHTML = '';
    showActiveBiller();
  }

  // The biller buttons pick one bill, or with Withdrawal ticked, any number of them.
  function showActiveBiller(){
    const multi = selectedBillWdBillers.size > 0 || $('#billWithdrawCheck').checked;
    $('#billerSeg').querySelectorAll('button').forEach(b=>{
      b.classList.toggle('active', multi ? selectedBillWdBillers.has(b.dataset.val) : b.dataset.val === state.biller);
    });
  }

  // Ticking Withdrawal carries the bill already typed in over to that biller's own amount box;
  // unticking carries the first bill with an amount back, since a plain Bill is one bill.
  function setBillWithdraw(on){
    if(on){
      const amount = $('#amount').value;
      selectedBillWdBillers.clear();
      selectedBillWdBillers.add(state.biller);
      renderBillerAmounts($('#billWdBillerAmounts'), selectedBillWdBillers, 'bill-wd-amount');
      $('#billWdBillerAmounts').querySelector('input').value = amount;
      $('#amount').value = '';
      showActiveBiller();
    } else {
      const inputs = Array.from($('#billWdBillerAmounts').querySelectorAll('input'));
      const first = inputs.find(inp => inp.value.trim() !== '') || inputs[0];
      if(first){
        state.biller = first.dataset.biller;
        $('#amount').value = first.value;
      }
      resetBillWithdraw();
    }
  }

  function toggleBillWdBiller(biller){
    if(selectedBillWdBillers.has(biller)) selectedBillWdBillers.delete(biller);
    else selectedBillWdBillers.add(biller);
    renderBillerAmounts($('#billWdBillerAmounts'), selectedBillWdBillers, 'bill-wd-amount');
    showActiveBiller();
  }

  // Reads the Withdrawal tick in the Bill form. As in Withdraw+Transfer, "kept as service fee"
  // has no amount box: it claims whatever's left after the bills and the cash given.
  function getBillWithdrawal(){
    const on = state.type === 'Bill' && $('#billWithdrawCheck').checked;
    const bills = !on ? [] : Array.from($('#billWdBillerAmounts').querySelectorAll('input')).map(inp=>{
      const n = parseFloat((inp.value || '').replace(/,/g,''));
      return { biller: inp.dataset.biller, amount: isNaN(n) ? 0 : Math.max(n, 0) };
    }).filter(b=>b.amount > 0);
    const billTotal = bills.reduce((a,b)=>a+b.amount, 0);
    const withdrawn = on ? numVal('#billWithdrawAmount') : 0;
    const given = (on && $('#billCashCheck').checked) ? numVal('#billCashAmount') : 0;
    const left = +(withdrawn - billTotal - given).toFixed(2);
    const keptChecked = on && $('#billKeptCheck').checked;
    const kept = keptChecked ? Math.max(left, 0) : 0;
    return { on, bills, billTotal, withdrawn, given, left, keptChecked, kept, unallocated: +(left - kept).toFixed(2) };
  }

  function updateBillWithdrawUI(){
    const isBill = state.type === 'Bill';
    $('#billWithdrawGroup').style.display = isBill ? 'block' : 'none';
    if(!isBill) return;
    const on = $('#billWithdrawCheck').checked;
    $('#billWithdrawAmountWrap').style.display = on ? 'block' : 'none';
    $('#billWithdrawDetails').style.display = on ? 'block' : 'none';
    $('#billCashAmountWrap').style.display = $('#billCashCheck').checked ? 'block' : 'none';
    // Each bill has its own amount box while Withdrawal is ticked.
    $('#amountFieldWrap').style.display = on ? 'none' : '';

    // Nothing left for "kept" once the bills and the cash given cover the withdrawal.
    const before = getBillWithdrawal();
    const keptNoLongerNeeded = before.withdrawn > 0 && before.left <= 0;
    if(keptNoLongerNeeded) $('#billKeptCheck').checked = false;
    $('#billKeptBox').style.display = keptNoLongerNeeded ? 'none' : '';

    const b = getBillWithdrawal();
    $('#billCashLabel').textContent = b.given > 0 ? `Gave ${fmt(b.given)} cash to customer` : 'Gave cash to customer';
    $('#billKeptLabel').textContent = b.kept > 0 ? `Kept ${fmt(b.kept)} as service fee/charge` : 'Kept as service fee/charge';

    // The kept amount stands in for the Service Fee box, as in Withdraw+Transfer.
    $('#customerFeeFieldWrap').style.display = b.keptChecked ? 'none' : '';
    $('#amountFeeRow').style.gridTemplateColumns = on ? '1fr' : '';

    const box = $('#billRemainingBox'), val = $('#billRemainingVal');
    box.classList.remove('over','exact');
    if(b.withdrawn === 0){
      val.textContent = '₦0';
    } else if(b.unallocated < 0){
      box.classList.add('over');
      val.textContent = '-' + fmt(Math.abs(b.unallocated)) + ' over';
    } else if(b.unallocated === 0){
      box.classList.add('exact');
      val.textContent = '₦0 — fully allocated';
    } else {
      val.textContent = fmt(b.unallocated);
    }
  }

  function updateLayoutForType(isCombo){
    const feeWrap = $('#customerFeeFieldWrap');
    const standaloneSlot = $('#customerFeeStandaloneSlot');
    const amountWrap = $('#amountFieldWrap');
    $('#transferSection').style.display = isCombo ? 'block' : 'none';
    amountWrap.style.display = '';
    if(isCombo){
      amountWrap.classList.add('withdrawn-field');
      $('#amountFeeRow').style.gridTemplateColumns = '1fr';
      if(feeWrap.parentElement !== standaloneSlot) standaloneSlot.appendChild(feeWrap);
    } else {
      amountWrap.classList.remove('withdrawn-field');
      $('#amountFeeRow').style.gridTemplateColumns = '';
      if(feeWrap.parentElement !== $('#amountFeeRow')) $('#amountFeeRow').appendChild(feeWrap);
      feeWrap.style.display = '';
    }
  }

  function computeCurrentRemaining(){
    const amount = numVal('#amount');
    const cash = numVal('#cashAmount');
    const legs = getTransferLegs();
    const sum = legs.reduce((a,l)=>a+l.amount, 0);
    return +((amount + cash) - sum).toFixed(2);
  }

  // Reads the leftover-handling checkboxes + their amount fields. Any combination can be
  // ticked at once, splitting the remaining across bill payment(s) / cash given / kept-as-
  // fee. The bill leg can itself be split across several billers (e.g. Electricity + GOTV),
  // each with its own amount box, and both of those require an amount to be typed in
  // explicitly — a ticked box with a blank amount contributes ₦0, never auto-fills. "Kept
  // as service fee/charge" works differently on purpose: it has no amount box of its own —
  // ticking it just claims whatever's still left after bill + cash given, since that's
  // definitionally what "kept" means once the other two are accounted for.
  function getRemainingLegAmounts(remaining){
    const billChecked = $('#remainingHandlingBillCheck').checked;
    const custChecked = $('#remainingHandlingCustomerCheck').checked;
    const keptChecked = $('#remainingHandlingBalanceCheck').checked;

    let billPayments = [];
    if(billChecked){
      const billerInputs = Array.from($('#comboBillerAmounts').querySelectorAll('.combo-biller-amount'));
      billPayments = billerInputs.map(inp=>{
        const raw = (inp.value || '').replace(/,/g,'');
        const n = parseFloat(raw);
        const amt = (raw === '' || isNaN(n)) ? 0 : Math.max(n, 0);
        return { biller: inp.dataset.biller, amount: amt };
      });
    }
    const billTotal = billPayments.reduce((a,b)=>a+b.amount, 0);

    function amtFor(checked, inputId){
      if(!checked) return 0;
      const raw = ($(inputId).value || '').replace(/,/g,'');
      if(raw === '') return 0;
      const n = parseFloat(raw);
      return isNaN(n) ? 0 : Math.max(n, 0);
    }
    const given = amtFor(custChecked, '#cashGivenAmount');
    const kept = keptChecked ? +Math.max(remaining - billTotal - given, 0).toFixed(2) : 0;
    return {
      billChecked, custChecked, keptChecked,
      bill: billTotal, billPayments,
      given,
      kept
    };
  }

  // Writes the same text/state to both "Remaining" boxes — the one above the checkboxes
  // and the duplicate lower down near the total, so the person doesn't have to scroll
  // back up while filling in bill/cash/kept amounts.
  function setRunningTotal(text, cls){
    [['#runningTotalBox','#runningTotalVal'], ['#runningTotalBox2','#runningTotalVal2']].forEach(([boxSel, valSel])=>{
      const box = $(boxSel), val = $(valSel);
      box.classList.remove('over','exact');
      if(cls) box.classList.add(cls);
      val.textContent = text;
    });
  }

  function updateRemainingHandlingUI(remaining){
    const { billChecked, custChecked, keptChecked, bill, given, kept } = getRemainingLegAmounts(remaining);

    // Once bill payment + cash given already cover the whole remaining on their own,
    // "kept as service fee" has nothing left to add — hide that option entirely (and
    // uncheck it if it was sitting there checked-but-empty), since it wouldn't do anything.
    const nonKeptAllocated = +(bill + given).toFixed(2);
    const keptNoLongerNeeded = nonKeptAllocated >= remaining && remaining > 0;
    if(keptNoLongerNeeded && keptChecked){
      $('#remainingHandlingBalanceCheck').checked = false;
    }
    $('#keptFeeCategoryBox').style.display = keptNoLongerNeeded ? 'none' : '';
    const keptStillChecked = $('#remainingHandlingBalanceCheck').checked;
    const keptAmount = keptStillChecked ? kept : 0;

    $('#billPaymentAmountWrap').style.display = billChecked ? 'block' : 'none';
    $('#cashGivenAmountWrap').style.display = custChecked ? 'block' : 'none';

    $('#remainingHandlingBillLabel').textContent = billChecked && bill > 0 ? `Paid ${fmt(bill)} bill` : 'Paid a bill';
    $('#remainingHandlingCustomerLabel').textContent = custChecked && given > 0 ? `Gave ${fmt(given)} cash to customer` : 'Gave cash to customer';
    $('#remainingHandlingBalanceLabel').textContent = keptStillChecked && keptAmount > 0 ? `Kept ${fmt(keptAmount)} as service fee/charge` : 'Kept as service fee/charge';

    // Hide the main Service Fee field while "Kept as service fee/charge" is checked, since
    // that box is standing in for it — it reappears the moment that's unchecked (or
    // auto-hidden above). When adding, the kept amount is used as the fee charged.
    $('#customerFeeFieldWrap').style.display = keptStillChecked ? 'none' : '';

    // Drive the same "Remaining" box shown above the checkboxes — it now reflects what's
    // still unallocated after whatever's been split into bill/cash/kept, instead of a
    // second, separate indicator. Ticking nothing yet leaves it showing the full amount;
    // it counts down to ₦0 as the three amounts add up to it.
    const allocated = bill + given + keptAmount;
    const unallocated = +(remaining - allocated).toFixed(2);
    if(unallocated < 0){
      setRunningTotal('-' + fmt(Math.abs(unallocated)) + ' over', 'over');
    } else if(unallocated === 0 && (billChecked || custChecked || keptChecked)){
      setRunningTotal('₦0 — fully allocated', 'exact');
    } else {
      setRunningTotal(fmt(unallocated));
    }
  }

  // On a computer the Log a Transaction card keeps the height of the Withdrawal form; longer
  // forms (Withdraw+Transfer) scroll inside it. Phones are left as they are.
  const desktopQuery = window.matchMedia('(min-width: 1024px)');
  function sizeEntryBody(){
    const body = $('#entryBody');
    if(body) body.classList.toggle('is-combo', state.type === 'WithdrawTransfer' || (state.type === 'Bill' && $('#billWithdrawCheck').checked));
    if(!body || !desktopQuery.matches || state.type !== 'Withdrawal' || $('#status').textContent) return;
    const h = body.scrollHeight;
    if(h > 200) document.documentElement.style.setProperty('--entry-body-h', h + 'px');
  }
  desktopQuery.addEventListener('change', ()=> requestAnimationFrame(sizeEntryBody));
  // Keep the Log a Transaction card's height available to the cards beside it.
  if('ResizeObserver' in window){
    new ResizeObserver(entries=>{
      const h = entries[0].target.offsetHeight; // layout height, unaffected by the Aa size
      if(h > 200) document.documentElement.style.setProperty('--entry-card-h', h + 'px');
    }).observe($('#entryCard'));
  }
  window.addEventListener('resize', ()=> requestAnimationFrame(sizeEntryBody));

  function refreshAuto(){
    requestAnimationFrame(sizeEntryBody);
    const isBill = state.type === 'Bill';
    const isCombo = state.type === 'WithdrawTransfer';
    const isWithdrawal = state.type === 'Withdrawal';
    $('#billerSeg').style.display = isBill ? 'flex' : 'none';
    $('#comboHint').style.display = isCombo ? 'block' : 'none';
    $('#amountLabel').textContent = isBill ? 'Bill amount paid (₦)' : (isCombo ? 'Amount Withdrawn (₦)' : (isWithdrawal ? 'AMT Withdrawn (₦)' : 'Amount Sent (₦)'));
    updateLayoutForType(isCombo);
    updateBillWithdrawUI();

    $('#overrideFeeRow').style.display = isBill ? 'none' : 'flex';
    if(isBill) $('#overrideFee').checked = false;
    $('#overrideFeeLabel').textContent = isCombo ? 'all transfers same bank (rare)' : (isWithdrawal ? 'override fee (free withdrawal)' : 'override fee (same bank transfer)');

    const override = $('#overrideFee').checked;
    const amount = numVal('#amount');

    let bd;
    if(isCombo){
      const legs = getTransferLegs();
      const cash = numVal('#cashAmount');
      const pool = amount + cash;
      const sum = legs.reduce((a,l)=>a+l.amount, 0);
      const remaining = +(pool - sum).toFixed(2);

      const legAmounts = getRemainingLegAmounts(Math.max(remaining, 0));
      const billLegs = (remaining > 0 && legAmounts.billChecked) ? legAmounts.billPayments.filter(b=>b.amount > 0) : [];
      bd = computeComboBreakdown(state.provider, amount, legs, billLegs);

      if(pool === 0 && sum === 0){
        setRunningTotal('₦0');
      } else if(remaining < 0){
        setRunningTotal('-' + fmt(Math.abs(remaining)) + ' over', 'over');
      } else if(remaining === 0){
        setRunningTotal('₦0 — fully allocated', 'exact');
      } else {
        setRunningTotal(fmt(remaining));
      }
      const showRemainingToggle = remaining > 0;
      $('#remainingHandlingGroup').style.display = showRemainingToggle ? 'block' : 'none';
      $('#runningTotalWrap2').style.display = showRemainingToggle ? 'block' : 'none';
      if(showRemainingToggle){
        updateRemainingHandlingUI(remaining);
      } else {
        $('#customerFeeFieldWrap').style.display = '';
      }
    } else {
      const manualBase = override ? 0 : null;
      const billWd = getBillWithdrawal();
      bd = billWd.on
        ? computeWithdrawBillBreakdown(state.provider, billWd.withdrawn, billWd.bills)
        : computeBreakdown(state.provider, state.type, amount, manualBase);
    }

    $('#machineTotal').textContent = fmt(bd.total);
    let breakdownText;
    if(bd.transferAmounts !== undefined){
      const n = bd.transferAmounts.length;
      breakdownText = `withdrawal fee ${fmt(bd.withdrawalBase)}`;
      if(n > 0) breakdownText += ` + ${n} transfer fee${n===1?'':'s'} ${fmt(bd.transferBaseTotal)}`;
      if(bd.billFeeAmt > 0) breakdownText += ` + bill fee ${fmt(bd.billFeeAmt)}`;
      breakdownText += ` · VAT ${fmt(bd.vat)} · stamp duty ${fmt(bd.stamp)}`;
    } else if(bd.withdrawalBase !== undefined){
      breakdownText = `withdrawal fee ${fmt(bd.withdrawalBase)} + transfer fee ${fmt(bd.transferBase)} · VAT ${fmt(bd.vat)} · stamp duty ${fmt(bd.stamp)}`;
    } else {
      breakdownText = `fee ${fmt(bd.base)} · VAT ${fmt(bd.vat)} · stamp duty ${fmt(bd.stamp)}`;
    }
    if(bd.autosave > 0) breakdownText += ` · ${autoName('auto-save')} ${fmt(bd.autosave)}`;
    $('#machineBreakdown').textContent = breakdownText;
    renderMoniepointFeeTable();
  }

  // Transactions now live in Firebase. Whatever this phone saved locally before the switch
  // is kept untouched as `legacyTransactions`, so the owner can upload it once.
  let legacyTransactions = [];
  let importDone = false;

  const inUse = p => settings.providers.includes(p);
  // "Moniepoint/OPay", or just the one in use; `many` when there are more than two. One that's
  // switched off is still counted beside its old transactions.
  const usedNames = (list, between, many) =>{
    const names = PROVIDERS.filter(p => inUse(p) || list.some(t => t.provider === p)).map(providerDisplay);
    return names.length > 2 ? many : names.join(between);
  };
  // In Settings: a box for the ones in use, and one for the rest. One that's switched moves to
  // the other box, with what was said under it, and those around it slide to make room.
  function groupTerminals(){
    const lists = [$('#usesList'), $('#restList')], rowOf = p => $('#use' + p).closest('.uses-row');
    const want = [PROVIDERS.filter(inUse), PROVIDERS.filter(p => !inUse(p))].map(g => g.map(rowOf));
    const rest = lists[1].closest('.settings-section') || lists[1];
    rest.style.display = want[1].length ? '' : 'none';
    if(lists.every((l, i) => [...l.querySelectorAll('.uses-row')].every((r, k) => r === want[i][k]) && l.querySelectorAll('.uses-row').length === want[i].length)) return;
    const rows = want.flat(), at = el => el.getBoundingClientRect().top, was = new Map(rows.map(r => [r, { list: r.parentNode, y: at(r) - at(r.parentNode) }])), restWas = at(rest);
    const note = $('#usesStatus'), noted = note.closest('#usesList, #restList') ? note.previousElementSibling : null;
    const focused = rows.find(r => r.contains(document.activeElement)) ? document.activeElement : null;
    lists.forEach((l, i) => l.append(...want[i]));
    if(noted) noted.after(note);
    if(focused) focused.focus({ preventScroll: true });
    if(!lists[0].offsetHeight || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const how = { duration: 260, easing: 'cubic-bezier(.22,.8,.3,1)' }, slide = (el, by) =>{ if(by) el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], how); };
    slide(rest, restWas - at(rest));
    rows.forEach(r =>{
      const w = was.get(r);
      if(w.list === r.parentNode) slide(r, w.y - (at(r) - at(r.parentNode)));
      else r.animate([{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], how);
    });
  }
  // A terminal the shop doesn't use goes from logging, the filter, Daily Reports and the fees, for everyone.
  function applyTerminalsInUse(){
    const n = settings.providers.length, one = n === 1;
    PROVIDERS.forEach(p =>{
      document.querySelectorAll(`#providerSeg [data-val="${p}"], #providerFilter [data-val="${p}"]`).forEach(b =>{ b.style.display = inUse(p) ? '' : 'none'; });
      $('#use' + p).checked = inUse(p);
      const r = settings.rates[p], b = $(`.uses-charges[data-p="${p}"]`);
      b.hidden = !inUse(p);
      b.innerHTML = `<span>Withdrawal ${r.pct || 0}%, ${fmt(r.flat || 0)} above ${fmt(r.threshold || 0)}<br>Transfer ${fmt(r.transfer || 0)}</span><strong>Edit ›</strong>`;
      const sec = $(`[data-rates="${p}"]`); if(sec) sec.style.display = inUse(p) ? '' : 'none';
    });
    groupTerminals();
    $('#providerSeg').style.display = one ? 'none' : '';
    $('#providerSeg').style.gridTemplateColumns = `repeat(${n === 2 || n === 4 ? 2 : 3}, minmax(0, 1fr))`;
    $('#providerFilter').closest('.filter-group').style.display = one ? 'none' : '';
    // "All" and the terminals: three or four across, with a shorter last row stretched to fill it.
    $('#providerFilter').style.setProperty('--across', [3, 5, 6, 9].includes(n + 1) ? 3 : 4);
    if(!inUse(state.provider)) $(`#providerSeg [data-val="${settings.providers[0]}"]`).click();
    if(state.providerFilter !== 'All' && (one || !inUse(state.providerFilter))) $('#providerFilter [data-val="All"]').click();
    $('.mp-heading').closest('.settings-section').style.display = inUse('Moniepoint') ? '' : 'none';
    $('#mpFeeTableToggle').parentElement.style.display = inUse('Moniepoint') ? '' : 'none';
    $('#usedNames').textContent = usedNames([], '/', 'the terminal');
  }

  function applyParsedSettings(parsed){
    const defaultRates = settings.rates; // capture fresh defaults before they get overwritten below
    const defaultCustomerFees = settings.customerFees;
    const defaultCombo = settings.customerFeesCombo;
    settings = Object.assign({}, settings, parsed);
    settings.rates = {};
    PROVIDERS.forEach(p =>{ settings.rates[p] = Object.assign({}, defaultRates[p], (parsed.rates && parsed.rates[p]) || {}); });
    settings.customerFees = Object.assign({}, defaultCustomerFees, parsed.customerFees || {});
    settings.customerFeesCombo = Object.assign({}, defaultCombo, parsed.customerFeesCombo || {});
    if(parsed.vatEnabled === false){
      settings.rates.Moniepoint.vatRate = 0;
      settings.rates.Opay.vatRate = 0;
    }
    if(parsed.stampEnabled === false){
      settings.stampFlat = 0;
    }
    settings.providers = PROVIDERS.filter(p => (parsed.providers || USUAL).includes(p));
    if(!settings.providers.length) settings.providers = USUAL.slice();
    delete settings.vatEnabled;
    delete settings.stampEnabled;
    settingsNoted = JSON.stringify(settings);
  }

  function populateSettingsUI(){
    const setFmt = (sel, val) => fillBox($(sel), withCommas(val));
    PROVIDERS.forEach(p =>{
      const id = '#' + rateId(p), r = settings.rates[p];
      ['pct', 'vatRate'].forEach(k => fillBox($(`${id}_${k}`), String(r[k] ?? '')));
      ['flat', 'threshold', 'transfer'].forEach(k => setFmt(`${id}_${k}`, r[k]));
    });
    setFmt('#stampFlat', settings.stampFlat);
    setFmt('#stampThreshold', settings.stampThreshold);
    setFmt('#billFee', settings.billFee);
    setFmt('#bettingFee', settings.bettingFee);
    $('#autosaveEnabled').checked = !!settings.autosaveEnabled;
    setFmt('#autosaveFlat', settings.autosaveFlat);
    $('#stampOnWithdrawal').checked = !!settings.stampOnWithdrawal;
    applyTerminalsInUse();
    renderServiceFeeInputs();
    renderComboFeeInputs();
    renderServiceFeeReference();
    if(document.activeElement && document.activeElement.matches('.tip-textarea')) settingsHeld = true; else renderSafetyTipsEditor();
    renderSafetyTipsDisplay();
    renderTerminalsEditor();
    renderLoanEditor();
    renderCapital();
    renderCount();
    renderMails();
  }

  async function loadData(){
    try{
      const t = await store.get('transactions');
      const parsed = t && t.value ? JSON.parse(t.value) : [];
      legacyTransactions = Array.isArray(parsed) ? parsed : [];
    }catch(e){ legacyTransactions = []; }
    try{
      const imp = await store.get('cloudImported');
      importDone = !!(imp && imp.value === '1');
    }catch(e){}
    populateSettingsUI();
    refreshAuto();
    render();
    renderImportUI();
  }

  let settingsSaving = 0, settingsListenerRun = 0;
  // What changed in Settings, in words, for the owner's Activity list.
  let settingsNoted = null; // the settings as last loaded or saved
  function settingsChanges(was, now){
    const out = [], money = v => typeof v === 'boolean' ? (v ? 'on' : 'off') : fmt(v || 0), plain = v => String(v == null || v === '' ? 'blank' : v), pct = v => (v || 0) + '%';
    const add = (label, a, b, show) => { if(JSON.stringify(a) !== JSON.stringify(b)) out.push(`${label}: ${show(a)} → ${show(b)}`); };
    [['stampFlat', 'Stamp duty'], ['stampThreshold', 'Stamp duty applies from'], ['stampOnWithdrawal', 'Stamp duty on withdrawals'], ['billFee', 'Bill payment charge'], ['bettingFee', 'Betting charge'],
      ['autosaveEnabled', 'Auto-save'], ['autosaveFlat', 'Auto-save per transaction'], ['customerFeeAboveRate', 'Service fee above ₦20,000']].forEach(([k, label]) => add(label, was[k], now[k], money));
    PROVIDERS.forEach(p => [['pct', 'percentage fee', pct], ['flat', 'flat fee', money], ['threshold', 'threshold', money], ['transfer', 'transfer fee', money], ['vatRate', 'VAT', pct]]
      .forEach(([k, label, show]) => add(`${providerDisplay(p)} ${label}`, was.rates[p][k], now.rates[p][k], show)));
    feeTiers.forEach(t => add(`Service fee for ${fmt(t)}`, was.customerFees[t] || 0, now.customerFees[t] || 0, money));
    comboRanges.forEach(r => add(`Withdraw+Transfer fee ${r.label}`, was.customerFeesCombo[r.id] || '', now.customerFeesCombo[r.id] || '', plain));
    PROVIDERS.forEach(p =>{ const on = (now.providers || USUAL).includes(p); if(on !== (was.providers || USUAL).includes(p)) out.push(`${providerDisplay(p)} switched ${on ? 'on' : 'off'}`); });
    const old = was.terminals || [], cur = now.terminals || [];
    cur.forEach(t =>{ const o = old.find(x => x.id === t.id); if(!o) out.push(`Terminal ${t.name} added`); else if(o.name !== t.name) out.push(`Terminal ${o.name} renamed ${t.name}`); });
    old.forEach(t =>{ if(!cur.some(x => x.id === t.id)) out.push(`Terminal ${t.name} removed`); });
    const loanWas = was.loanRepayments || [], loanNow = now.loanRepayments || [], lastLoan = l => l[l.length - 1] || { amount: 0 };
    if(JSON.stringify(loanWas) !== JSON.stringify(loanNow)){
      const a = lastLoan(loanWas), b = lastLoan(loanNow);
      out.push(`${b.name || a.name || 'Deduction'}: ${a.amount !== b.amount ? fmt(a.amount) + ' → ' : ''}${fmt(b.amount)} every day${b.from ? ' from ' + dayText(b.from) : ''}${b.to ? ' to ' + dayText(b.to) : ''}${b.amount ? `, deducted from ${PART_NAMES[b.part || 'closing']}` : ''}`);
    }
    add('Capital', was.capital || 0, now.capital || 0, money);
    const outWas = was.takeOuts || [], outNow = now.takeOuts || [], outText = t => `${fmt(t.amount)}${t.note ? ' · ' + t.note : ''}`;
    outNow.forEach(t =>{ if(!outWas.some(x => x.id === t.id)) out.push(`Money taken out: ${outText(t)}`); });
    outWas.forEach(t =>{ if(!outNow.some(x => x.id === t.id)) out.push(`Money taken out, removed: ${outText(t)}`); });
    const inWas = was.addIns || [], inNow = now.addIns || [];
    inNow.forEach(t =>{ if(!inWas.some(x => x.id === t.id)) out.push(`Money added: ${fmt(t.amount)}`); });
    inWas.forEach(t =>{ if(!inNow.some(x => x.id === t.id)) out.push(`Money added, removed: ${fmt(t.amount)}`); });
    (now.taught || []).filter(t => !(was.taught || []).some(x => x.id === t.id)).forEach(t => out.push(`Taught Ledger: ${t.q}`));
    [['autoBackup', 'Weekly backup email'], ['dailySummary', 'Daily summary email']].forEach(([k, label]) => add(label, mailOn(k, was), mailOn(k, now), v => v ? 'on' : 'off'));
    if(JSON.stringify(was.safetyTips) !== JSON.stringify(now.safetyTips)) out.push('Safety tips changed');
    return out;
  }
  function noteSettings(json){
    const was = settingsNoted;
    settingsNoted = json;
    if(!was || was === json) return;
    const list = settingsChanges(JSON.parse(was), JSON.parse(json));
    if(list.length) logActivity('settings', list.slice(0, 3).join(' · ') + (list.length > 3 ? ` · and ${list.length - 3} more` : ''));
  }
  async function saveSettings(){
    const json = JSON.stringify(settings), cacheKey = settingsCacheKey();
    // Only the owner's changes reach the shared settings; Firebase rejects anyone else's.
    // Not awaited: offline, the write waits in the queue and uploads on reconnect.
    if(fb && role === 'owner'){
      // Until it's uploaded, copies arriving from Firebase are older than what's on screen
      // (an earlier save coming back), so the listener leaves them alone.
      const run = settingsListenerRun;
      noteSettings(json);
      settingsSaving++;
      fb.setDoc(bdoc('settings', 'shop'), { json, updatedAt: fb.serverTimestamp() })
        .catch(err => setStatus('Settings not saved online: ' + err.message, 'error'))
        .then(()=>{ if(run === settingsListenerRun) settingsSaving--; });
    }
    try{ await store.set(cacheKey, json); }catch(e){}
  }

  function applyProviderTheme(provider){
    const root = document.documentElement.style, t = TERMS[provider] || TERMS.Moniepoint;
    const isDay = document.documentElement.getAttribute('data-theme') === 'day';
    root.setProperty('--theme', t.color);
    root.setProperty('--theme-soft', isDay ? t.day : t.night);
    root.setProperty('--theme-tint', t.color + (isDay ? '1A' : '21'));
    root.setProperty('--theme-text', t.text || '#ffffff');
    $('#entryCard').setAttribute('data-provider', provider);
    $('#entryCard').classList.toggle('pale-theme', !!t.text);
    $('#entryAvatar').innerHTML = termTile(TERMS[provider] ? provider : 'Moniepoint');
  }

  function wireSegment(id, key){
    const seg = document.getElementById(id);
    seg.querySelectorAll('button').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        if(key === 'biller' && $('#billWithdrawCheck').checked){
          toggleBillWdBiller(btn.dataset.val);
          refreshAuto();
          return;
        }
        seg.querySelectorAll('button').forEach(b=>b.classList.remove('active'));
        btn.classList.add('active');
        const prevType = state[key];
        state[key] = btn.dataset.val;
        if(key === 'provider') applyProviderTheme(state.provider);
        if(key === 'type'){
          $('#overrideFee').checked = false;
          if(btn.dataset.val === 'WithdrawTransfer' && prevType !== 'WithdrawTransfer'){
            resetTransferBoxes();
          }
          if(btn.dataset.val === 'Bill' && prevType !== 'Bill') resetBillWithdraw();
        }
        refreshAuto();
      });
    });
  }
  ['#amount','#customerFee','#stampFlat','#stampThreshold','#billFee','#bettingFee','#autosaveFlat'].concat(...PROVIDERS.map(p => ['flat', 'threshold', 'transfer'].map(k => `#${rateId(p)}_${k}`))).forEach(sel=>{
    attachCommaFormatting($(sel));
  });
  resetTransferBoxes();
  attachCommaFormatting($('#cashAmount'));
  $('#addTransferBtn').addEventListener('click', ()=>{
    addTransferBox(true);
    addTransferBox(true);
    refreshAuto();
  });
  $('#addCashBtn').addEventListener('click', ()=>{
    $('#cashField').style.display = 'block';
    $('#addCashBtn').style.display = 'none';
    $('#runningTotalWrap').style.gridColumn = 'auto';
    refreshAuto();
  });
  $('#cashRemoveBtn').addEventListener('click', ()=>{
    hideCashField();
    refreshAuto();
  });
  $('#cashAmount').addEventListener('input', refreshAuto);
  $('#remainingHandlingCustomerCheck').addEventListener('change', ()=>{
    $('#cashGivenAmount').value = '';
    refreshAuto();
  });
  $('#remainingHandlingBillCheck').addEventListener('change', ()=>{
    if(!$('#remainingHandlingBillCheck').checked){
      selectedCombosBillers.clear();
      $('#comboBillerSeg').querySelectorAll('button').forEach(b=>b.classList.remove('active'));
      $('#comboBillerAmounts').innerHTML = '';
    }
    refreshAuto();
  });
  $('#remainingHandlingBalanceCheck').addEventListener('change', refreshAuto);
  attachCommaFormatting($('#cashGivenAmount'));
  $('#cashGivenAmount').addEventListener('input', refreshAuto);
  attachCommaFormatting($('#billWithdrawAmount'));
  attachCommaFormatting($('#billCashAmount'));
  $('#billWithdrawAmount').addEventListener('input', refreshAuto);
  $('#billCashAmount').addEventListener('input', refreshAuto);
  $('#billWithdrawCheck').addEventListener('change', ()=>{
    setBillWithdraw($('#billWithdrawCheck').checked);
    refreshAuto();
  });
  $('#billCashCheck').addEventListener('change', ()=>{
    $('#billCashAmount').value = '';
    refreshAuto();
  });
  $('#billKeptCheck').addEventListener('change', refreshAuto);

  wireSegment('providerSeg','provider');
  wireSegment('typeSeg','type');
  wireSegment('billerSeg','biller');
  $('#comboBillerSeg').querySelectorAll('button').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const val = btn.dataset.val;
      if(selectedCombosBillers.has(val)){
        selectedCombosBillers.delete(val);
        btn.classList.remove('active');
      } else {
        selectedCombosBillers.add(val);
        btn.classList.add('active');
      }
      renderComboBillerAmounts();
      refreshAuto();
    });
  });
  applyProviderTheme(state.provider);

  $('#amount').addEventListener('input', refreshAuto);
  $('#overrideFee').addEventListener('change', ()=>{
    if(state.type === 'WithdrawTransfer'){
      const checked = $('#overrideFee').checked;
      $('#transferAmountsGrid').querySelectorAll('.samebank-check').forEach(c => { c.checked = checked; });
    }
    refreshAuto();
  });

  function toDateInputValue(d){
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }

  $('#periodTabs').querySelectorAll('button').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      $('#periodTabs').querySelectorAll('button').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      state.period = btn.dataset.val;
      if(state.period === 'custom'){
        $('#customDateWrap').style.display = 'block';
        if(!state.customStart && !state.customEnd){
          const today = new Date();
          const weekAgo = new Date(today); weekAgo.setDate(today.getDate() - 6);
          state.customStart = toDateInputValue(weekAgo);
          state.customEnd = toDateInputValue(today);
        }
        $('#customStartDate').value = state.customStart || '';
        $('#customEndDate').value = state.customEnd || '';
      } else {
        $('#customDateWrap').style.display = 'none';
      }
      render();
    });
  });
  // Custom dates take effect as soon as they're picked (iPhones only report the new date when
  // the picker closes, so both "input" and "change" are listened to); Apply does the same and
  // confirms what's being shown. A start date after the end date is swapped round.
  function applyCustomDates(confirm){
    let start = $('#customStartDate').value || null;
    let end = $('#customEndDate').value || null;
    const st = $('#customDateStatus');
    if(start && end && start > end){
      [start, end] = [end, start];
      $('#customStartDate').value = start; $('#customEndDate').value = end;
    }
    const changed = start !== state.customStart || end !== state.customEnd;
    state.customStart = start; state.customEnd = end;
    if(state.period !== 'custom') return;
    if(changed || confirm) render();
    if(confirm || changed){
      const n = getFiltered().length;
      st.className = 'status deepgreen';
      st.textContent = `Showing ${customRangeLabel()} · ${n} transaction${n === 1 ? '' : 's'}`;
    }
    if(confirm){
      const btn = $('#applyDateFilterBtn');
      btn.textContent = 'Applied ✓';
      clearTimeout(btn._t); btn._t = setTimeout(()=>{ btn.textContent = 'Apply Filter'; }, 1500);
      backToFiltered();
    }
  }
  // Apply goes back to the list the Filter was opened from (Transaction Log or Performance
  // Overview), to see what it now shows: the one whose Change was tapped, or else the open one
  // that's on screen behind the menu. With neither open, the menu stays.
  let filterFrom = null;
  function backToFiltered(){
    const seen = c => Math.min(c.getBoundingClientRect().bottom, innerHeight) - Math.max(c.getBoundingClientRect().top, 0);
    const open = ['#logContent', '#summaryContent'].map(s => $(s)).filter(c => c.style.display === 'block');
    const list = open.includes(filterFrom) ? filterFrom : open.filter(c => seen(c) > 0).sort((a, b)=> seen(b) - seen(a))[0];
    if(!sideOpen() || !list) return;
    const show = ()=>{
      const card = list.closest('.card'), bar = $('.top-bar').getBoundingClientRect().height + 8, top = card.getBoundingClientRect().top;
      list.scrollTop = 0;
      if(top < bar || top > innerHeight / 3) window.scrollTo(0, top + window.scrollY - bar);
    };
    // "Applied ✓" is seen first. Closing steps back in the history, which can move the page, so it's placed after that too.
    setTimeout(()=>{
      if(!sideOpen()) return;
      window.addEventListener('popstate', ()=> setTimeout(show, 60), { once: true });
      closeSide(); show();
    }, 450);
  }
  ['input', 'change'].forEach(ev=>{
    $('#customStartDate').addEventListener(ev, ()=> applyCustomDates(false));
    $('#customEndDate').addEventListener(ev, ()=> applyCustomDates(false));
  });
  $('#applyDateFilterBtn').addEventListener('click', ()=>{
    // Let an open date picker hand over its value first.
    if(document.activeElement && document.activeElement.type === 'date') document.activeElement.blur();
    setTimeout(()=> applyCustomDates(true), 0);
  });
  $('#providerFilter').querySelectorAll('button').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      $('#providerFilter').querySelectorAll('button').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      state.providerFilter = btn.dataset.val;
      render();
    });
  });

  $('#entryCard').addEventListener('keydown', (e)=>{
    if(e.key !== 'Enter') return;
    const tag = (e.target.tagName || '').toUpperCase();
    if(tag !== 'INPUT') return;
    e.preventDefault();
    e.target.blur();
    const submitIds = new Set(['amount', 'customerFee']);
    if(submitIds.has(e.target.id)) $('#addBtn').click();
  });

  $('#addBtn').addEventListener('click', async ()=>{
    const amount = numVal('#amount');
    let customerFee = numVal('#customerFee');
    const wasOverridden = $('#overrideFee').checked;
    const isCombo = state.type === 'WithdrawTransfer';
    const legs = isCombo ? getTransferLegs().filter(l => l.amount > 0) : null;
    const cashAmount = isCombo ? numVal('#cashAmount') : 0;
    const legsSumForBill = isCombo ? legs.reduce((a,l)=>a+l.amount, 0) : 0;
    const leftoverForBill = isCombo ? +((amount + cashAmount) - legsSumForBill).toFixed(2) : 0;

    const legAmounts = isCombo ? getRemainingLegAmounts(Math.max(leftoverForBill, 0)) : null;
    const billLegs = (isCombo && leftoverForBill > 0 && legAmounts.billChecked) ? legAmounts.billPayments.filter(b=>b.amount > 0) : [];
    // "Kept as service fee/charge" stands in for the (hidden) Service Fee box: the amount kept
    // is what the customer was charged.
    if(isCombo && leftoverForBill > 0 && legAmounts.keptChecked) customerFee = legAmounts.kept;
    const billWd = getBillWithdrawal();
    if(billWd.keptChecked) customerFee = billWd.kept;

    let bd;
    if(isCombo){
      bd = computeComboBreakdown(state.provider, amount, legs, billLegs);
    } else if(billWd.on){
      bd = computeWithdrawBillBreakdown(state.provider, billWd.withdrawn, billWd.bills);
    } else {
      const manualBase = wasOverridden ? 0 : null;
      bd = computeBreakdown(state.provider, state.type, amount, manualBase);
    }
    const { base, vat, stamp, autosave, total } = bd;

    const errors = [];
    const amountMissing = $('#amount').value.trim() === '';

    // Pre-scan the leg/leftover checks first so we know whether a "fix the amount" error
    // will already fire below — if so, skip the "enter the fee" reminder entirely rather
    // than stacking an unrelated nudge on top of a blocking error. Also skip it whenever
    // "Kept as service fee/charge" is checked and there's money left for it — that box hides
    // the main Service Fee field and stands in for it, so an empty Service Fee field isn't
    // actually missing anything. With nothing left the box is hidden and its tick means nothing.
    let skipFeeReminder = false;
    if(isCombo && leftoverForBill > 0 && legAmounts.keptChecked){
      skipFeeReminder = true;
    }
    if(!skipFeeReminder && !amountMissing && isCombo && legs && legs.length > 0){
      const legsSumPre = legs.reduce((a,l)=>a+l.amount, 0);
      const leftoverPre = +((amount + cashAmount) - legsSumPre).toFixed(2);
      const anyHandlingChecked = legAmounts.billChecked || legAmounts.custChecked || legAmounts.keptChecked;
      if(leftoverPre < 0){
        skipFeeReminder = true;
      } else if(leftoverPre > 0 && !anyHandlingChecked){
        skipFeeReminder = true;
      } else if(leftoverPre > 0 && anyHandlingChecked){
        const allocated = legAmounts.bill + legAmounts.given + legAmounts.kept;
        if(+(leftoverPre - allocated).toFixed(2) !== 0) skipFeeReminder = true;
      }
    }

    if(billWd.on && (billWd.keptChecked || billWd.withdrawn === 0 || billWd.unallocated !== 0)){
      skipFeeReminder = true;
    }

    if(billWd.on){
      if(billWd.billTotal <= 0) errors.push({ msg: 'Select the bill paid and enter its amount.', cls: 'error' });
      else if($('#customerFee').value.trim() === '' && !skipFeeReminder) errors.push({ msg: 'Enter the fee you charged the customer.', cls: 'deepgreen' });
    } else if(amountMissing){
      const label = isCombo ? 'Enter the amount withdrawn.' : 'Enter the amount withdrawn or sent.';
      errors.push({ msg: label, cls: 'error' });
    } else if($('#customerFee').value.trim() === '' && !skipFeeReminder){
      errors.push({ msg: 'Enter the fee you charged the customer.', cls: 'deepgreen' });
    }
    if(billWd.on && billWd.withdrawn === 0){
      errors.push({ msg: 'Enter the amount withdrawn.', cls: 'error' });
    } else if(billWd.on && billWd.unallocated < 0){
      errors.push({ msg: `The bills and cash given exceed the ${fmt(billWd.withdrawn)} withdrawn by ${fmt(Math.abs(billWd.unallocated))}. Rectify the amounts before adding or carrying out transaction.`, cls: 'error' });
    } else if(billWd.on && billWd.unallocated > 0){
      errors.push({ msg: `${fmt(billWd.unallocated)} is still unallocated. Tick gave cash to customer or kept as service fee/charge.`, cls: 'error' });
    }
    if(!amountMissing && isCombo && (!legs || legs.length === 0)){
      errors.push({ msg: 'Enter at least one transfer amount. No transfer? Log it under Bills and tick Withdrawal.', cls: 'error' });
    }
    if(!amountMissing && isCombo && legs && legs.length > 0){
      const legsSumCheck = legs.reduce((a,l)=>a+l.amount, 0);
      const leftoverCheck = +((amount + cashAmount) - legsSumCheck).toFixed(2);
      if(leftoverCheck < 0){
        const overAmt = fmt(Math.abs(leftoverCheck));
        errors.push({ msg: `Transfers exceed available funds for this transaction by ${overAmt}. This transaction results to a LOSS of ${overAmt} after closure for the day. Kindly rectify with customer, ASAP!`, cls: 'error' });
      } else if(leftoverCheck > 0){
        const anyHandlingChecked = legAmounts.billChecked || legAmounts.custChecked || legAmounts.keptChecked;
        const allocated = legAmounts.bill + legAmounts.given + legAmounts.kept;
        const unallocated = +(leftoverCheck - allocated).toFixed(2);
        if(!anyHandlingChecked){
          errors.push({ msg: `Select if ${fmt(leftoverCheck)} was given as cash to customer, paid as a bill payment, or kept as service fee/charge.`, cls: 'error' });
        } else if(unallocated < 0){
          errors.push({ msg: `The amounts entered exceed the ${fmt(leftoverCheck)} remaining by ${fmt(Math.abs(unallocated))}. Rectify the amounts before adding or carrying out transaction.`, cls: 'error' });
        } else if(unallocated > 0){
          errors.push({ msg: `${fmt(unallocated)} is still unallocated. kindly allocate it.`, cls: 'error' });
        }
      }
    }
    if(errors.length > 0){
      setStatusLines(errors);
      return;
    }

    const netProfit = customerFee - total;
    const allLegsSameBank = isCombo && legs.length > 0 && legs.every(l => l.sameBank);
    const legsSum = isCombo ? legs.reduce((a,l)=>a+l.amount, 0) : 0;
    const leftover = isCombo ? +((amount + cashAmount) - legsSum).toFixed(2) : 0;
    const cashGivenAmount = billWd.on ? (billWd.given > 0 ? billWd.given : null) : (isCombo && leftover > 0 && legAmounts.custChecked) ? legAmounts.given : null;
    const billPayments = billWd.on ? billWd.bills : (isCombo && leftover > 0 && legAmounts.billChecked) ? legAmounts.billPayments.filter(b=>b.amount > 0) : [];
    const keptFeeAmount = billWd.keptChecked ? billWd.kept : (isCombo && leftover > 0 && legAmounts.keptChecked) ? legAmounts.kept : null;

    const tx = {
      id: Date.now() + '-' + Math.random().toString(36).slice(2,7),
      date: new Date().toISOString(),
      provider: state.provider, type: billWd.on ? 'WithdrawBill' : state.type,
      biller: billWd.on ? billWd.bills[0].biller : state.type === 'Bill' ? state.biller : null,
      amount: billWd.on ? billWd.withdrawn : amount, customerFee,
      transferAmounts: isCombo ? legs.map(l=>l.amount) : null,
      transferSameBank: isCombo ? legs.map(l=>!!l.sameBank) : null,
      cashAmount: (isCombo && cashAmount > 0) ? cashAmount : null,
      cashGivenAmount,
      billPayments,
      keptFeeAmount,
      billFeeAmt: bd.billFeeAmt || 0,
      baseFee: base, vatAmt: vat, stampAmt: stamp, autosaveAmt: autosave, providerFee: total,
      netProfit, manualFee: isCombo ? allLegsSameBank : wasOverridden
    };
    cloudAddTx(tx);

    $('#amount').value = '';
    resetTransferBoxes();
    resetBillWithdraw();
    $('#customerFee').value = '';
    $('#overrideFee').checked = false;
    refreshAuto();
    setStatus('Added ✓', 'deepgreen');
    render();
    openLogDropdown();
  });

  function wireRateField(id, provider, key){
    $(id).addEventListener('change', async ()=>{
      settings.rates[provider][key] = numVal(id);
      await saveSettings(); refreshAuto(); applyTerminalsInUse();
    });
  }
  PROVIDERS.forEach(p => ['pct', 'flat', 'threshold', 'transfer', 'vatRate'].forEach(k => wireRateField(`#${rateId(p)}_${k}`, p, k)));

  // Charges and fees save as soon as they're changed: the pencil becomes a tick, until the
  // figure is tapped again or the page is left (showSettingsList).
  ['#setCatRates', '#setCatFees'].forEach(sel =>{
    $(sel).addEventListener('change', e =>{ if(e.target.matches('.field > input')) e.target.classList.add('just-saved'); });
    ['focusin', 'input'].forEach(ev => $(sel).addEventListener(ev, e => e.target.classList.remove('just-saved')));
  });

  $('#stampFlat').addEventListener('change', async ()=>{ settings.stampFlat = numVal('#stampFlat'); await saveSettings(); refreshAuto(); render(); });
  $('#stampThreshold').addEventListener('change', async ()=>{ settings.stampThreshold = numVal('#stampThreshold'); await saveSettings(); refreshAuto(); render(); });
  $('#billFee').addEventListener('change', async ()=>{ settings.billFee = numVal('#billFee'); await saveSettings(); refreshAuto(); render(); });
  $('#bettingFee').addEventListener('change', async ()=>{ settings.bettingFee = numVal('#bettingFee'); await saveSettings(); refreshAuto(); render(); });
  $('#autosaveEnabled').addEventListener('change', async ()=>{ settings.autosaveEnabled = $('#autosaveEnabled').checked; await saveSettings(); refreshAuto(); render(); });
  $('#autosaveFlat').addEventListener('change', async ()=>{ settings.autosaveFlat = numVal('#autosaveFlat'); await saveSettings(); refreshAuto(); render(); });
  $('#stampOnWithdrawal').addEventListener('change', async ()=>{ settings.stampOnWithdrawal = $('#stampOnWithdrawal').checked; await saveSettings(); refreshAuto(); render(); });

  // Staff can delete (or clear) their own entries only on the day they were logged and within
  // 2 hours; the owner any entry within 24 hours of logging. The Firebase rules enforce it too,
  // by the server's clock (and Nigerian time, UTC+1, for the day).
  const DELETE_WINDOW_MINUTES = { owner: 24 * 60, staff: 120 };
  const watDay = ms => Math.floor((ms + 3600000) / 86400000);
  function canDeleteTx(t){
    if(!t || t.deleted || !currentUser) return false;
    if(role !== 'owner' && t.loggedBy !== currentUser.uid) return false;
    const limit = role === 'owner' ? DELETE_WINDOW_MINUTES.owner : DELETE_WINDOW_MINUTES.staff;
    const now = Date.now(), today = new Date().toDateString();
    // When it was logged, and (once saved) when the server got it: both must be recent.
    const times = [Date.parse(t.date)];
    if(t.createdAtMs) times.push(t.createdAtMs);
    const sameDay = ms => role === 'owner' || (new Date(ms).toDateString() === today && watDay(ms) === watDay(now));
    return times.every(ms => !isNaN(ms) && sameDay(ms) && (now - ms) / 60000 < limit);
  }
  // Signing in as the owner replaces the old shared settings password, so "unlocked" now
  // just means "signed in as the owner".
  let settingsUnlocked = false;

  // ---------- After a refresh ----------
  // A refresh comes back to the page it was done on. The browser keeps the step it was at (Settings,
  // one of its pages, the menu, Activity, Tips or the calculator) and the ones before it, so Back
  // still works; which cards were open on the main screen, and the one being looked at, are noted on leaving.
  let returning = false, refreshedFrom = null;
  const addStep = step =>{ if(!returning) try{ history.pushState(step, ''); }catch(e){} };
  const PLACE_KEY = LS_PREFIX + 'place', PLACE_CARDS = ['log', 'count', 'pending', 'summary'];
  const PLACE_PANELS = ['#settingsContent', '#activityContent', '#safetyContent'];
  try{ refreshedFrom = { step: history.state || {}, at: JSON.parse(sessionStorage.getItem(PLACE_KEY) || 'null') || {} }; sessionStorage.removeItem(PLACE_KEY); }catch(e){}
  window.addEventListener('pagehide', ()=>{
    if(!role || !currentUser || switching) return;
    try{
      sessionStorage.setItem(PLACE_KEY, JSON.stringify({ uid: currentUser.uid, y: Math.round(scrollY), card: cardInView(), open: PLACE_CARDS.filter(id => $(`#${id}Content`).style.display === 'block'),
        panels: PLACE_PANELS.map(p => $(p).scrollTop) }));
    }catch(e){}
  });
  // The card at the top of the screen, and how far its own top is from there.
  function cardInView(){
    const cards = [...document.querySelectorAll('.dashboard-row .card[id]')].map(c => ({ id: c.id, box: c.getBoundingClientRect() }));
    const at = cards.find(c => c.box.height && c.box.top <= 120 && c.box.bottom > 120);
    return at ? { id: at.id, top: Math.round(at.box.top) } : null;
  }
  // Goes back to that card and stays with it while the cards above it are still filling in,
  // unless the person has moved first.
  function returnToCard(at){
    const card = document.getElementById(at.id), until = Date.now() + 6000, stop = new AbortController();
    ['touchstart', 'wheel', 'keydown', 'mousedown'].forEach(ev => window.addEventListener(ev, ()=> stop.abort(), { passive: true, signal: stop.signal }));
    let height = 0, still = 0;
    (function go(){
      if(stop.signal.aborted) return;
      const off = card.getBoundingClientRect().top - at.top, now = document.documentElement.scrollHeight;
      if(Math.abs(off) > 1) window.scrollBy(0, off);
      still = now === height ? still + 1 : 0; height = now;
      if(Date.now() > until || (still >= 5 && txReady && countsReady && pendingReady)) return stop.abort();
      setTimeout(go, 100);
    })();
  }
  // Moves to where it was once enough has loaded to reach it, unless the person has moved first.
  function returnTo(top, reached, move){
    const until = Date.now() + 6000, stop = new AbortController();
    ['touchstart', 'wheel', 'keydown', 'mousedown'].forEach(ev => window.addEventListener(ev, ()=> stop.abort(), { passive: true, signal: stop.signal }));
    (function go(){
      if(stop.signal.aborted) return;
      if(reached(top) || Date.now() > until){ move(top); return stop.abort(); }
      setTimeout(go, 100);
    })();
  }
  function returnAfterRefresh(){
    const from = refreshedFrom;
    refreshedFrom = null;
    if(!from) return;
    const { step, at } = from, mine = at.uid === currentUser.uid, owner = role === 'owner';
    if(at.uid && !mine) return; // someone else has signed in on this phone
    returning = true;
    try{
      if(mine) PLACE_CARDS.forEach(id =>{ if((at.open || []).includes(id) && $(`#${id}Content`).style.display !== 'block') $(`#${id}Toggle`).click(); });
      if(step.ledgerCalc) openCalculator(false);
      else if(step.ledgerSheet && SHEETS[step.ledgerSheet]) openSheet(step.ledgerSheet);
      else if(step.ledgerSide || step.ledgerSettings || step.ledgerTips || step.ledgerActivity){
        openSide(true);
        if(step.ledgerTips) $('#safetyToggle').click();
        else if(step.ledgerActivity && owner) $('#activityToggle').click();
        else if(step.ledgerSettings && owner){ showSettingsContent(); if(step.page && document.getElementById(step.page).style.display !== 'none') openSettingsPage(step.page); }
        const panel = PLACE_PANELS.map(p => $(p)).findIndex(p => p.offsetParent), top = mine && at.panels ? at.panels[panel] : 0;
        if(top) returnTo(top, y => $(PLACE_PANELS[panel]).scrollHeight - $(PLACE_PANELS[panel]).clientHeight >= y, y =>{ $(PLACE_PANELS[panel]).scrollTop = y; });
      }
    }finally{ returning = false; }
    // With every card closed, or barely moved, the main screen opens at the top.
    if(!mine || !(at.open || []).length || !(at.y > 120)) return;
    if(at.card && document.getElementById(at.card.id)) returnToCard(at.card);
    else returnTo(at.y, y => document.documentElement.scrollHeight - innerHeight >= y, y => window.scrollTo(0, y));
  }

  // On a phone, settings open full screen with a Back button; the phone's own back gesture
  // or button closes them too. On a PC they open as a dropdown with a full-screen button,
  // and Back or Esc from full screen returns to the dropdown.
  function showSettingsContent(){
    $('#settingsContent').style.display = 'block';
    checkImportUploaded(); checkLegacyLedger();
    showSettingsList(); renderCapital();
    $('#settingsToggle').classList.add('open');
    $('#settingsContent').scrollTop = 0;
    openSettingsFull(); // full screen on phones and computers alike
    renderMoves();
  }
  function openSettingsFull(){
    const card = $('#settingsCard');
    if(card.classList.contains('settings-full')) return;
    card.classList.add('settings-full');
    if(sideOpen()) pushSideHistory(); // so Back returns to the menu (one opened by pointing had no history step)
    addStep({ ledgerSettings: true });
  }
  function closeSettingsFull(fromHistory){
    const card = $('#settingsCard');
    card.classList.remove('settings-full');
    // (A page inside Settings is one more step back.)
    if(fromHistory !== true && history.state && history.state.ledgerSettings){ try{ history.go(history.state.page ? -2 : -1); }catch(e){} }
  }
  // Settings is a list; each row opens its own page. The arrow, Esc and the phone's back
  // button return to the list where it was left, and the X closes Settings from anywhere.
  let settingsPage = null, settingsListTop = 0;
  function showSettingsList(){
    document.querySelectorAll('.just-saved').forEach(i => i.classList.remove('just-saved'));
    document.querySelectorAll('.settings-cat').forEach(sec =>{ sec.classList.remove('open'); sec.querySelector('.settings-cat-body').hidden = true; });
    document.querySelectorAll('.settings-group').forEach(g => g.classList.remove('has-open'));
    $('#settingsContent').classList.remove('in-page');
    $('#settingsTitle').textContent = 'Settings';
    $('#settingsPageBack').hidden = true;
    settingsPage = null;
    renderSettingsValues();
  }
  function openSettingsPage(cat, fromHistory){
    if(settingsPage === cat) return;
    const sec = document.getElementById(cat), another = !!settingsPage;
    if(!another) settingsListTop = $('#settingsContent').scrollTop;
    showSettingsList();
    settingsPage = cat;
    sec.classList.add('open'); sec.querySelector('.settings-cat-body').hidden = false;
    sec.closest('.settings-group').classList.add('has-open');
    $('#settingsContent').classList.add('in-page');
    $('#settingsTitle').textContent = sec.querySelector('.settings-row-title').textContent;
    $('#settingsPageBack').hidden = false;
    $('#settingsContent').scrollTop = 0;
    if(fromHistory !== true && !returning){ try{ history[another ? 'replaceState' : 'pushState']({ ledgerSettings: true, page: cat }, ''); }catch(e){} }
    $('#settingsPageBack').focus({ preventScroll: true });
  }
  function closeSettingsPage(fromHistory){
    if(!settingsPage) return;
    const row = document.querySelector(`#${settingsPage} .settings-row`);
    showSettingsList();
    $('#settingsContent').scrollTop = settingsListTop;
    row.focus({ preventScroll: true });
    if(fromHistory !== true && history.state && history.state.page){ try{ history.back(); }catch(e){} }
  }
  // What's on the right of the menu's own rows.
  function renderMenuValues(){
    const online = staffUids().filter(isLive).length;
    $('#menuValActivity').textContent = online ? `${online} staff online` : 'No staff online';
    $('#menuValActivity').classList.toggle('live', online > 0);
    $('#menuValSettings').textContent = bizName;
  }
  // What's set now, on the right of each row. (Capital and Deductions write their own.)
  function renderSettingsValues(){
    if(role !== 'owner') return;
    renderMenuValues();
    const staff = staffCount(teamMembers);
    const values = { Business: bizName, Team: staff ? `${staff} staff` : 'Add staff',
      Terminals: settings.providers.map(providerDisplay).concat((settings.terminals || []).filter(t => t.name).map(t => t.name)).join(', '),
      Moves: 'Move late ones', Fees: 'Service fees', Rates: 'Fees and VAT', Tips: 'For your team', Backup: mailOn('autoBackup') ? 'Every week' : 'Off',
      Admin: 'All businesses' };
    Object.keys(values).forEach(k =>{ $('#setVal' + k).textContent = values[k]; });
  }
  document.querySelectorAll('.settings-cat').forEach(sec => sec.querySelector('.settings-row').addEventListener('click', ()=> openSettingsPage(sec.id)));
  $('#settingsPageBack').addEventListener('click', ()=> closeSettingsPage());
  $('#settingsCapital').addEventListener('click', ()=> openSettingsPage('setCatCapital'));
  function hideSettingsPanels(fromHistory){
    $('#settingsContent').style.display = 'none';
    $('#settingsToggle').classList.remove('open');
    $('#settingsCard').classList.remove('settings-open-inline');
    if($('#settingsCard').classList.contains('settings-full')) closeSettingsFull(fromHistory);
  }
  // Leaving full screen: back to the dropdown when it was opened from one, else closed.
  function leaveSettingsFull(fromHistory){
    if($('#settingsCard').classList.contains('settings-open-inline')) closeSettingsFull(fromHistory);
    else hideSettingsPanels(fromHistory);
  }
  $('#settingsExpandBtn').addEventListener('click', openSettingsFull);
  window.addEventListener('popstate', ()=>{
    if(!$('#settingsCard').classList.contains('settings-full')) return;
    const st = history.state;
    if(!(st && st.ledgerSettings)) return leaveSettingsFull(true);
    if(st.page) openSettingsPage(st.page, true); else closeSettingsPage(true);
  });
  // Each settings section (a heading and everything under it) gets its own bordered box.
  document.querySelectorAll('#settingsContent .settings-cat-body').forEach(function groupSettingsSections(root){
    let box = null;
    Array.from(root.children).forEach(el=>{
      const isOwnSection = el.tagName === 'DIV' && el.firstElementChild && el.firstElementChild.tagName === 'H3';
      if(isOwnSection){ el.classList.add('settings-section'); box = null; return; }
      if(el.tagName === 'H3'){
        box = document.createElement('div');
        box.className = 'settings-section';
        root.insertBefore(box, el);
      }
      if(box) box.appendChild(el);
    });
    // Like the list: the title and what it's about sit above, and only the rows are in the box.
    root.querySelectorAll('.settings-section').forEach(sec =>{
      const rows = Array.from(sec.children).slice(1), above = '.hint, .capital-now', below = '.fee-table-wrap, .disclaimer';
      while(rows.length && rows[0].matches(above)) rows.shift();
      while(rows.length && rows[rows.length - 1].matches(below)) rows.pop();
      if(!rows.length) return;
      const inner = document.createElement('div');
      inner.className = 'settings-box';
      sec.insertBefore(inner, rows[0]);
      inner.append(...rows);
    });
  });
  // A company's charges open with its tile over its name, and its switches take its colour.
  document.querySelectorAll('#setCatRates h3[data-term]').forEach(h =>{
    const box = h.parentElement.querySelector('.settings-box'), hint = h.nextElementSibling, p = h.dataset.term;
    const head = document.createElement('div');
    head.className = 'term-head';
    head.innerHTML = termTile(p);
    head.append(h);
    if(hint.matches('.hint')) head.append(hint);
    box.prepend(head);
    box.classList.add('term-c');
    box.style.cssText = termStyle(p);
  });
  document.addEventListener('keydown', (e)=>{
    if(e.key === 'Escape' && $('#settingsCard').classList.contains('settings-full')){ e.preventDefault(); if(settingsPage) closeSettingsPage(); else leaveSettingsFull(); }
  });

  // Ledger puts the page where it belongs itself (see returnAfterRefresh), rather than the browser
  // moving it part-way down before anything has loaded.
  try{ history.scrollRestoration = 'manual'; }catch(e){}

  // ---------- Side menu ----------
  // Tapping the Ledger logo (or, on a computer, pointing at it) slides out a menu holding
  // Educational & Safety Tips, and for the owner Settings & rate table too. Closed with ×, the dimmed page,
  // Esc or the phone's back button; on a computer also by moving the pointer away (unless
  // something in it is being typed into).
  const sideDrawer = $('#sideDrawer');
  const sideHomes = {};
  ['safetyCard', 'settingsCard'].forEach(id=>{
    const el = document.getElementById(id);
    sideHomes[id] = document.createComment(id + ' goes here');
    el.parentNode.insertBefore(sideHomes[id], el);
  });
  $('#sideDrawer .side-logo').innerHTML = $('#sideMenuBtn .brand-mark').innerHTML;
  const sideMenuOn = () => document.body.classList.contains('has-side-menu');
  const sideOpen = () => sideDrawer.classList.contains('open');
  // Everyone signed in gets the menu: Tips for the whole team, Settings for the owner only.
  function placeSideCards(){
    const on = !!role, owner = role === 'owner';
    document.body.classList.toggle('has-side-menu', on);
    [['settingsCard', owner], ['safetyCard', on]].forEach(([id, inMenu])=>{
      const el = document.getElementById(id);
      if(inMenu) $('#sideCards').appendChild(el);
      else if(el.parentNode !== sideHomes[id].parentNode) sideHomes[id].parentNode.insertBefore(el, sideHomes[id].nextSibling);
    });
    const title = owner ? 'Control Center' : 'Filter & Tips';
    $('#sideDrawer .side-title').textContent = title;
    $('#sideDrawer').setAttribute('aria-label', title);
    $('#sideMenuBtn').title = title;
    $('#sideMenuBtn').setAttribute('aria-label', owner ? 'Control Center: Filter, Activity, Settings, Educational & Safety Tips' : 'Filter & Tips: Filter, Educational & Safety Tips');
    if(!on){
      hideSheet();
      // Signed out from inside one of its screens: none is left open over the sign-in page.
      closeSide(true);
      if($('#settingsCard').classList.contains('settings-full')){ closeSettingsPage(true); hideSettingsPanels(true); }
      [['safety', '#safetyCard'], ['activity', '#activityCard']].forEach(([k, card])=>{
        if(!$(card).classList.contains('tips-full')) return;
        $(card).classList.remove('tips-full'); $(`#${k}Content`).style.display = 'none'; $(`#${k}Caret`).classList.remove('open');
      });
    }
  }
  // Aa, day/dark and Sign out go along to whatever is on screen: Control Center, Settings,
  // Activity or Tips (not the calculator). It's the one set of buttons, moved, never copies.
  const topTools = $('.top-right'), topToolsHome = topTools.parentNode;
  function placeTopTools(){
    const full = $('#settingsCard.settings-full .settings-topbar, .tips-full .tips-topbar');
    const host = full || (sideOpen() ? $('#sideDrawer .side-head') : topToolsHome);
    if(topTools.parentNode === host) return;
    if(host === topToolsHome) host.appendChild(topTools);
    else host.insertBefore(topTools, host.querySelector('.calc-topbar-title, .side-close'));
  }
  const topToolsWatch = new MutationObserver(placeTopTools);
  ['#sideDrawer', '#settingsCard', '#safetyCard', '#activityCard'].forEach(id => topToolsWatch.observe($(id), { attributes: true, attributeFilter: ['class'] }));
  // The phone's back button closes it: a history step is added when it's opened by a tap or
  // click (browsers ignore steps added without one, e.g. on pointing).
  function pushSideHistory(){
    if(history.state && history.state.ledgerSide) return;
    addStep({ ledgerSide: true });
  }
  function openSide(byPointing){
    if(!sideMenuOn() || sideOpen()) return;
    filterFrom = null;
    sideOpenedAt = Date.now();
    sideDrawer.classList.add('open');
    document.documentElement.classList.add('side-open');
    sideDrawer.setAttribute('aria-hidden', 'false');
    $('#sideMenuBtn').setAttribute('aria-expanded', 'true');
    if(!byPointing) pushSideHistory();
  }
  function closeSide(fromHistory){
    if(!sideOpen()) return;
    sideClosedAt = Date.now();
    // A back swipe has already slid the page away, so the menu goes at once.
    const root = document.documentElement;
    if(fromHistory === true){ root.classList.add('side-now'); setTimeout(()=> root.classList.remove('side-now'), 60); }
    sideDrawer.classList.remove('open');
    document.documentElement.classList.remove('side-open');
    sideDrawer.setAttribute('aria-hidden', 'true');
    $('#sideMenuBtn').setAttribute('aria-expanded', 'false');
    if(fromHistory !== true && history.state && history.state.ledgerSide){ try{ history.back(); }catch(e){} }
  }
  // Something from the menu (Activity, Tips or Settings) is open full screen.
  const menuCardFull = () => !!document.querySelector('#settingsCard.settings-full, #safetyCard.tips-full, #activityCard.tips-full');
  let sideOpenedAt = 0, sideClosedAt = 0;
  // A click straight after pointing at the logo (which already opened it) keeps it open.
  $('#sideMenuBtn').addEventListener('click', ()=>{
    if(!sideOpen()) openSide();
    else if(Date.now() - sideOpenedAt > 600) closeSide();
    else pushSideHistory();
  });
  $('#sideCloseBtn').addEventListener('click', ()=> closeSide());
  $('#sideBackdrop').addEventListener('click', ()=> closeSide());
  // Pointing (computers with a mouse) at the logo opens it. It stays open until a click
  // outside it (on the dimmed page) or Esc, wherever the pointer goes meanwhile.
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)');
  // (Not straight after closing: the dimmed layer going away can leave the pointer on the logo.)
  $('#sideMenuBtn').addEventListener('mouseenter', ()=>{ if(canHover.matches && Date.now() - sideClosedAt > 800) openSide(true); });
  document.addEventListener('keydown', (e)=>{
    if(e.defaultPrevented) return; // Esc already closed a full-screen Settings / Tips / Calculator
    if(e.key === 'Escape' && sideOpen() && !menuCardFull() && !$('#calcCard').classList.contains('calc-full')){ e.preventDefault(); closeSide(); }
  });
  window.addEventListener('popstate', ()=>{
    if(sideOpen() && !(history.state && history.state.ledgerSide) && !menuCardFull()) closeSide(true);
  });

  function openLogDropdown(){
    $('#logContent').style.display = 'block';
    $('#logCaret').classList.add('open');
    if(logNeedsRender) renderLog();
  }
  // Filter / Summary / Reports inside Performance Overview open and close on their own; this
  // phone remembers which ones were left open.
  (function(){
    const KEY = LS_PREFIX + 'perfOpen';
    let open = {};
    try{ open = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }catch(e){}
    document.querySelectorAll('.perf-section:not(.settings-cat)').forEach(sec=>{
      const btn = sec.querySelector('.perf-section-toggle');
      const body = sec.querySelector('.perf-section-body');
      const set = (isOpen)=>{ body.hidden = !isOpen; sec.classList.toggle('open', isOpen); btn.setAttribute('aria-expanded', String(isOpen)); };
      // Summary starts open the first time; after that, whatever was last chosen.
      set(sec.id in open ? !!open[sec.id] : (sec.id === 'perfTotals' || sec.id === 'perfTrend' || sec.id === 'perfMonth' || sec.id === 'perfFilters'));
      btn.addEventListener('click', ()=>{
        const isOpen = body.hidden;
        set(isOpen);
        if(isOpen && sec.id === 'perfTrend') renderTrend();
        if(isOpen && sec.id === 'perfMonth') renderMonth();
        open[sec.id] = isOpen;
        try{ localStorage.setItem(KEY, JSON.stringify(open)); }catch(e){}
      });
    });
  })();

  $('#summaryToggle').addEventListener('click', ()=>{
    const content = $('#summaryContent');
    const caret = $('#summaryCaret');
    const isOpen = content.style.display === 'block';
    content.style.display = isOpen ? 'none' : 'block';
    caret.classList.toggle('open', !isOpen);
    if(!isOpen) renderMonth();
  });

  $('#logToggle').addEventListener('click', ()=>{
    const content = $('#logContent');
    const caret = $('#logCaret');
    const isOpen = content.style.display === 'block';
    content.style.display = isOpen ? 'none' : 'block';
    caret.classList.toggle('open', !isOpen);
    if(!isOpen && logNeedsRender) renderLog();
  });

  // Educational & Safety Tips, and Activity, open full screen (like Settings) with a Back
  // button; the phone's back button and Esc close them too.
  function fullScreenCard(cardId, contentId, caretId, toggleId, backId, stateKey, onOpen){
    const card = $('#' + cardId), content = $('#' + contentId);
    const isOpen = () => card.classList.contains('tips-full');
    function open(){
      if(isOpen()) return;
      content.style.display = 'block';
      $('#' + caretId).classList.add('open');
      card.classList.add('tips-full');
      content.scrollTop = 0;
      if(onOpen) onOpen();
      if(sideOpen()) pushSideHistory(); // so Back returns to the menu (one opened by pointing had no history step)
      addStep({ [stateKey]: true });
    }
    function close(fromHistory){
      if(!isOpen()) return;
      card.classList.remove('tips-full');
      content.style.display = 'none';
      $('#' + caretId).classList.remove('open');
      if(fromHistory !== true && history.state && history.state[stateKey]){ try{ history.back(); }catch(e){} }
    }
    $('#' + toggleId).addEventListener('click', open);
    $('#' + backId).addEventListener('click', ()=> close());
    window.addEventListener('popstate', ()=>{ if(isOpen() && !(history.state && history.state[stateKey])) close(true); });
    document.addEventListener('keydown', (e)=>{ if(e.key === 'Escape' && isOpen()){ e.preventDefault(); close(); } });
    return { open, close };
  }
  fullScreenCard('safetyCard', 'safetyContent', 'safetyCaret', 'safetyToggle', 'tipsBackBtn', 'ledgerTips');
  fullScreenCard('activityCard', 'activityContent', 'activityCaret', 'activityToggle', 'activityBackBtn', 'ledgerActivity', ()=> renderActivity());


  // The calculator opens full screen (like Settings) with a Back button; the phone's own back
  // gesture or button, and Esc on a keyboard, close it too.
  const calcHome = document.createComment('calculator goes here');
  $('#calcCard').parentNode.insertBefore(calcHome, $('#calcCard'));
  function openCalculator(fromSignIn){
    const card = $('#calcCard');
    if(card.classList.contains('calc-full')) return;
    if(fromSignIn === true){
      // The app is hidden before signing in, so the calculator opens on its own, full screen.
      document.body.appendChild(card);
      card.dataset.detached = '1';
    }
    card.classList.add('calc-full');
    document.documentElement.classList.add('calc-open');
    // Full screen shows the history list open, scrolled to the latest calculations.
    if(calcHistory.length && $('#calcHistoryList').style.display === 'none') toggleCalcHistory();
    requestAnimationFrame(()=>{ $('#calcHistoryWrap').scrollTop = 0; $('#calcHistoryList').scrollTop = $('#calcHistoryList').scrollHeight; });
    $('#calcBody').style.display = 'block';
    $('#calcCaret').classList.add('open');
    $('#calcToggle').blur();
    addStep({ ledgerCalc: true });
  }
  function closeCalculator(fromHistory){
    const card = $('#calcCard');
    if(!card.classList.contains('calc-full')) return;
    card.classList.remove('calc-full');
    document.documentElement.classList.remove('calc-open');
    if(card.dataset.detached){ calcHome.parentNode.insertBefore(card, calcHome); delete card.dataset.detached; }
    // Opened from the dropdown (computer): back to the open dropdown. Otherwise closed.
    if(!card.classList.contains('calc-open-inline')){
      $('#calcBody').style.display = 'none';
      $('#calcCaret').classList.remove('open');
    }
    if(!fromHistory && history.state && history.state.ledgerCalc){ try{ history.back(); }catch(e){} }
  }
  // On a computer the calculator opens as a dropdown in its card, with a full-screen button
  // (top left of the open card); on a phone it opens straight in full screen.
  function toggleCalculatorDropdown(){
    const body = $('#calcBody');
    const isOpen = body.style.display === 'block';
    body.style.display = isOpen ? 'none' : 'block';
    $('#calcCaret').classList.toggle('open', !isOpen);
    $('#calcCard').classList.toggle('calc-open-inline', !isOpen);
    $('#calcToggle').blur();
  }
  $('#calcToggle').addEventListener('click', ()=>{
    if(desktopQuery.matches) toggleCalculatorDropdown();
    else openCalculator(false);
  });
  $('#calcExpandBtn').addEventListener('click', ()=> openCalculator(false));
  $('#authCalcBtn').addEventListener('click', ()=> openCalculator(true));
  $('#calcBackBtn').addEventListener('click', ()=> closeCalculator(false));
  window.addEventListener('popstate', ()=> closeCalculator(true));

  // Four-function calculator that shows the full expression as it's typed (e.g.
  // "10,000 ÷ 3"), plus a small live-updating result preview above it — no need to press
  // "=" to see the running answer, matching how the iOS calculator behaves. Still a plain
  // state machine (no eval()), so it's safe regardless of what gets typed. `display` stays
  // a clean, comma-free numeric string internally; commas are added only at render time.
  const CALC_OP_SYMBOL = { '+': '+', '-': '−', '*': '×', '/': '÷' };
  // Digits beyond ~15 can't be represented exactly by a JS number, so typing is capped
  // there; anything longer (only possible as a result) falls back to exponent notation.
  const CALC_MAX_DIGITS = 15;
  // Full-expression calculator: `tokens` holds every completed number and operator typed
  // so far (e.g. ['45','+','34','+']) and `display` holds the number currently being
  // typed. Earlier versions collapsed everything down to a running total the moment a
  // second operator was pressed, which visually erased the numbers already typed — this
  // is what made long calculations feel like "+ deletes figures." Now the whole
  // expression stays on screen the entire time; only the small preview line above it
  // shows the live running answer, computed left-to-right with no operator precedence
  // (matching an ordinary four-function calculator).
  let calcState = { tokens: [], display: '0', waitingForOperand: false, justEvaluated: false };
  let calcSaveTimer = null;
  function scheduleCalcStateSave(){
    clearTimeout(calcSaveTimer);
    calcSaveTimer = setTimeout(async ()=>{
      try{ await store.set('calcState', JSON.stringify(calcState)); }catch(e){}
    }, 250);
  }
  function calcFormatNumber(str){
    if(str === 'Error') return str;
    const neg = str.startsWith('-');
    const body = neg ? str.slice(1) : str;
    const [intPart, decPart] = body.split('.');
    if(intPart.length > CALC_MAX_DIGITS){
      const n = parseFloat(str);
      return isNaN(n) ? 'Error' : n.toExponential(4);
    }
    const formattedInt = intPart === '' ? '0' : Number(intPart).toLocaleString('en-US');
    const result = decPart !== undefined ? formattedInt + '.' + decPart : formattedInt;
    return (neg ? '-' : '') + result;
  }
  // Turns a computed number into the internal display string, rounded to 8 decimal
  // places to hide float noise (0.1 + 0.2, 1.1 %). Built from toFixed() directly rather
  // than String(Number) so tiny values stay "0.0000001" instead of "1e-7", which the
  // formatter and backspace can't handle.
  function calcNumberToString(n){
    if(Math.abs(n) >= 1e21) return String(n);
    let str = n.toFixed(8);
    if(str.indexOf('.') !== -1) str = str.replace(/0+$/, '').replace(/\.$/, '');
    return str === '-0' ? '0' : str;
  }
  function calcFormatToken(tok){
    return CALC_OP_SYMBOL[tok] ? CALC_OP_SYMBOL[tok] : calcFormatNumber(tok);
  }
  function calcCompute(a, b, op){
    switch(op){
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return b === 0 ? null : a / b;
      default: return b;
    }
  }
  function calcEvaluateSequence(seq){
    // seq like ['1300','*','4','+','1400','*','10']. × and ÷ are worked out before + and −,
    // like a phone calculator (that one is 5,200 + 14,000 = 19,200, not 66,000); a dangling
    // operator at the end is ignored.
    const first = parseFloat(seq[0]);
    if(isNaN(first)) return null;
    const terms = [first], addOps = [];
    for(let i = 1; i < seq.length - 1; i += 2){
      const op = seq[i], nextNum = parseFloat(seq[i + 1]);
      if(isNaN(nextNum)) break;
      if(op === '*' || op === '/'){
        const r = calcCompute(terms.pop(), nextNum, op);
        if(r === null) return null;
        terms.push(r);
      } else { addOps.push(op); terms.push(nextNum); }
    }
    let acc = terms[0];
    addOps.forEach((op, k) => { acc = calcCompute(acc, terms[k + 1], op); });
    return acc;
  }
  // Loads a past calculation back onto the board as a row of tappable number "chips" —
  // operators stay fixed, but tapping any number lets the keypad overwrite just that
  // figure. This is deliberately scoped to editing numbers only (not restructuring the
  // expression), which is all a reused calculation typically needs.
  function loadHistoryEntryForEdit(h){
    if(!h.tokens || h.tokens.length === 0) return;
    calcState = {
      tokens: [], display: '0', waitingForOperand: false, justEvaluated: false,
      editTokens: h.tokens.slice(), editIndex: null, editFresh: false
    };
    calcRenderDisplay();
  }
  function buildChipRow(tokens, selectedIndex){
    return tokens.map((tok, i)=>{
      if(CALC_OP_SYMBOL[tok]) return `<span class="calc-chip-op">${CALC_OP_SYMBOL[tok]}</span>`;
      const selected = selectedIndex === i ? ' selected' : '';
      return `<button type="button" class="calc-chip${selected}" data-idx="${i}">${calcFormatNumber(tok)}</button>`;
    }).join(' ');
  }
  function renderEditChips(){
    const disp = $('#calcDisplay');
    const preview = $('#calcPreview');
    const tokens = calcState.editTokens;
    disp.innerHTML = buildChipRow(tokens, calcState.editIndex);
    disp.querySelectorAll('.calc-chip').forEach(chip=>{
      chip.addEventListener('click', ()=>{
        calcState.editIndex = parseInt(chip.dataset.idx, 10);
        calcState.editFresh = true;
        calcRenderDisplay();
      });
    });
    const liveResult = calcEvaluateSequence(tokens);
    const previewText = (liveResult === null || !isFinite(liveResult)) ? '' : calcFormatNumber(calcNumberToString(liveResult));
    if(previewText === ''){ preview.innerHTML = '&nbsp;'; } else { preview.textContent = previewText; }
    sizeCalcDisplay();
    disp.scrollTop = disp.scrollHeight;
  }
  // Routes a keypad press while a history entry is loaded for editing. Only the
  // currently-selected number chip is mutated; operators commit the edit and either
  // show the result (=) or chain into a fresh expression (+ − × ÷), matching how a result
  // normally feeds into the next calculation.
  function handleEditModeKey(val){
    if(val === 'clear'){ calcClear(); return; }
    const tokens = calcState.editTokens;
    const i = calcState.editIndex;
    if(val === '='){ commitEditAndChain(); return; }
    if(val === '+' || val === '-' || val === '*' || val === '/'){
      // Keep building on the loaded expression rather than collapsing it down to the
      // total — exit chip mode into the normal token list (with any edits already made
      // preserved) and append the pressed operator, same as continuing any calculation.
      calcState = { tokens: tokens.slice(), display: '0', waitingForOperand: true, justEvaluated: false };
      calcState.tokens.push(val);
      calcRenderDisplay();
      return;
    }
    if(i === null) return;
    if(val === 'backspace'){
      let cur = tokens[i].length > 1 ? tokens[i].slice(0, -1) : '0';
      if(cur === '-') cur = '0';
      tokens[i] = cur;
      calcState.editFresh = false;
    } else if(val === '.'){
      if(calcState.editFresh){ tokens[i] = '0.'; calcState.editFresh = false; }
      else if(tokens[i].indexOf('.') === -1) tokens[i] += '.';
    } else if(val === '%'){
      const n = parseFloat(tokens[i]);
      if(!isNaN(n)) tokens[i] = calcNumberToString(n / 100);
      calcState.editFresh = false;
    } else {
      // digit
      if(calcState.editFresh){
        tokens[i] = val;
        calcState.editFresh = false;
      } else if(tokens[i].replace(/[-.]/g, '').length < CALC_MAX_DIGITS){
        tokens[i] = tokens[i] === '0' ? val : tokens[i] + val;
      }
    }
    calcRenderDisplay();
  }
  function commitEditAndChain(){
    const tokens = calcState.editTokens;
    const result = calcEvaluateSequence(tokens);
    if(result === null){
      calcState = { tokens: [], display: 'Error', waitingForOperand: true, justEvaluated: true };
      calcRenderDisplay();
      return;
    }
    if(tokens.length >= 3){
      calcHistory.push({
        id: Date.now() + '-' + Math.random().toString(36).slice(2,7),
        ts: Date.now(),
        tokens: tokens.slice(),
        expr: tokens.map(calcFormatToken).join(' '),
        result: calcFormatNumber(calcNumberToString(result))
      });
      if(calcHistory.length > 100) calcHistory = calcHistory.slice(calcHistory.length - 100);
      renderCalcHistory();
    }
    calcState = { tokens: [], display: calcNumberToString(result), waitingForOperand: true, justEvaluated: true };
    calcRenderDisplay();
  }
  // Full-screen display: the longer the sum, the smaller the figures, so a long sum fills
  // the width in a few lines instead of a tall stack of big numbers.
  function sizeCalcDisplay(){
    const disp = $('#calcDisplay');
    // Wrap the sum so it can sit at the bottom of the fixed-height display box.
    if(!(disp.childNodes.length === 1 && disp.firstChild.className === 'calc-expr')){
      const wrap = document.createElement('div');
      wrap.className = 'calc-expr';
      while(disp.firstChild) wrap.appendChild(disp.firstChild);
      disp.appendChild(wrap);
    }
    const len = disp.textContent.replace(/\s+/g, '').length;
    disp.dataset.size = len <= 10 ? 'xl' : len <= 18 ? 'l' : len <= 30 ? 'm' : len <= 48 ? 's' : 'xs';
  }
  function calcRenderDisplay(){
    scheduleCalcStateSave();
    const disp = $('#calcDisplay');
    const preview = $('#calcPreview');
    if(calcState.editTokens){
      renderEditChips();
      return;
    }
    if(calcState.display === 'Error'){
      disp.textContent = 'Error';
      preview.innerHTML = '&nbsp;';
      sizeCalcDisplay();
      return;
    }
    const tokenHtml = buildChipRow(calcState.tokens, calcState.liveEditIndex != null ? calcState.liveEditIndex : null);
    if(calcState.waitingForOperand){
      disp.innerHTML = tokenHtml || `<strong>${calcFormatNumber(calcState.display)}</strong>`;
      preview.innerHTML = '&nbsp;';
    } else {
      const currentPart = calcFormatNumber(calcState.display);
      disp.innerHTML = tokenHtml ? `${tokenHtml} <strong>${currentPart}</strong>` : `<strong>${currentPart}</strong>`;
      if(calcState.tokens.length > 0){
        const liveResult = calcEvaluateSequence(calcState.tokens.concat([calcState.display]));
        const previewText = (liveResult === null || !isFinite(liveResult)) ? '' : calcFormatNumber(calcNumberToString(liveResult));
        if(previewText === ''){ preview.innerHTML = '&nbsp;'; } else { preview.textContent = previewText; }
      } else {
        preview.innerHTML = '&nbsp;';
      }
    }
    disp.querySelectorAll('.calc-chip').forEach(chip=>{
      chip.addEventListener('click', ()=>{
        calcState.liveEditIndex = parseInt(chip.dataset.idx, 10);
        calcState.liveEditFresh = true;
        calcRenderDisplay();
      });
    });
    sizeCalcDisplay();
    disp.scrollTop = disp.scrollHeight;
  }
  function calcClear(){
    calcState = { tokens: [], display: '0', waitingForOperand: false, justEvaluated: false };
    calcRenderDisplay();
  }
  function calcBackspace(){
    calcState.afterPercent = false; // ⌫ after % edits the percent result
    if(calcState.liveEditIndex != null){
      const i = calcState.liveEditIndex;
      let cur = calcState.tokens[i].length > 1 ? calcState.tokens[i].slice(0, -1) : '0';
      if(cur === '-') cur = '0';
      calcState.tokens[i] = cur;
      calcState.liveEditFresh = false;
      calcRenderDisplay();
      return;
    }
    if(calcState.justEvaluated){
      // A result was just computed — let backspace edit it like any typed number instead
      // of silently doing nothing.
      calcState.justEvaluated = false;
      calcState.waitingForOperand = false;
      calcRenderDisplay();
      return;
    }
    if(calcState.waitingForOperand && calcState.tokens.length > 0){
      // An operator was pressed but no new digit typed yet — undo it and go back to
      // editing the previous number, rather than doing nothing.
      calcState.tokens.pop();
      const prevNum = calcState.tokens.pop();
      calcState.display = prevNum !== undefined ? prevNum : '0';
      calcState.waitingForOperand = false;
      calcRenderDisplay();
      return;
    }
    if(calcState.display.length > 1){
      calcState.display = calcState.display.slice(0, -1);
    } else if(calcState.tokens.length > 0){
      // Deleting the last digit of the current number leaves the pending operator in
      // place ("50 × 4" → "50 ×"); the next backspace removes the operator (handled by
      // the waitingForOperand branch above). Deleting both at once made "50 × 4, ⌫, 2"
      // come out as 502 instead of 50 × 2.
      calcState.display = '0';
      calcState.waitingForOperand = true;
    } else {
      calcState.display = '0';
    }
    if(calcState.display === '-' || calcState.display === '-0') calcState.display = '0';
    calcRenderDisplay();
  }
  function calcInputDigit(digit){
    if(calcState.liveEditIndex != null){
      const i = calcState.liveEditIndex;
      if(calcState.liveEditFresh){
        calcState.tokens[i] = digit;
        calcState.liveEditFresh = false;
      } else if(calcState.tokens[i].replace(/[-.]/g, '').length < CALC_MAX_DIGITS){
        calcState.tokens[i] = calcState.tokens[i] === '0' ? digit : calcState.tokens[i] + digit;
      }
      calcRenderDisplay();
      return;
    }
    if(calcState.justEvaluated){
      calcState.tokens = [];
      calcState.justEvaluated = false;
      calcState.display = digit;
      calcState.waitingForOperand = false;
    } else if(calcState.waitingForOperand || calcState.afterPercent){
      // A digit right after % starts a new number instead of being stuck onto the result.
      calcState.display = digit;
      calcState.waitingForOperand = false;
    } else if(calcState.display.replace(/[-.]/g, '').length < CALC_MAX_DIGITS){
      calcState.display = calcState.display === '0' ? digit : calcState.display + digit;
    }
    calcState.afterPercent = false;
    calcRenderDisplay();
  }
  function calcInputDecimal(){
    if(calcState.liveEditIndex != null){
      const i = calcState.liveEditIndex;
      if(calcState.liveEditFresh){
        calcState.tokens[i] = '0.';
        calcState.liveEditFresh = false;
      } else if(calcState.tokens[i].indexOf('.') === -1){
        calcState.tokens[i] += '.';
      }
      calcRenderDisplay();
      return;
    }
    if(calcState.justEvaluated){
      calcState.tokens = [];
      calcState.justEvaluated = false;
      calcState.display = '0.';
      calcState.waitingForOperand = false;
    } else if(calcState.waitingForOperand || calcState.afterPercent){
      calcState.display = '0.';
      calcState.waitingForOperand = false;
    } else if(calcState.display.indexOf('.') === -1){
      calcState.display += '.';
    }
    calcState.afterPercent = false;
    calcRenderDisplay();
  }
  function calcInputPercent(){
    if(calcState.liveEditIndex != null){
      const i = calcState.liveEditIndex;
      const n = parseFloat(calcState.tokens[i]);
      if(!isNaN(n)) calcState.tokens[i] = calcNumberToString(n / 100);
      calcState.liveEditFresh = false;
      calcRenderDisplay();
      return;
    }
    // iOS-style percent: after + or − it's a percentage of the running total
    // (50 + 10 % → 50 + 5 = 55, handy for adding a fee or charge); otherwise it's just
    // n ÷ 100 (50 × 10 % → 50 × 0.1 = 5). Pressing % right after an operator
    // ("50 + %") uses the previous number as the operand, and makes it visible.
    const n = parseFloat(calcState.display);
    if(isNaN(n)) return;
    const tokens = calcState.tokens;
    const pendingOp = tokens.length > 0 ? tokens[tokens.length - 1] : null;
    let value = n / 100;
    if(pendingOp === '+' || pendingOp === '-'){
      const base = calcEvaluateSequence(tokens.slice(0, -1));
      if(base !== null) value = base * n / 100;
    }
    calcState.display = calcNumberToString(value);
    calcState.waitingForOperand = false;
    calcState.justEvaluated = false;
    calcState.afterPercent = true;
    calcRenderDisplay();
  }
  let calcHistory = [];
  async function saveCalcHistoryData(){
    try{ await store.set('calcHistory', JSON.stringify(calcHistory)); }catch(e){}
  }
  function renderCalcHistory(){
    saveCalcHistoryData();
    const wrap = $('#calcHistoryWrap');
    const list = $('#calcHistoryList');
    if(calcHistory.length === 0){
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'block';
    // Group entries under a date heading per day. Older entries saved before `ts`
    // existed still carry their timestamp at the start of `id` (Date.now() + '-...').
    // Each day is its own wrapper so its sticky heading only pins while that day's
    // entries are in view, instead of lingering over (and hiding) the next day's.
    const groups = [];
    calcHistory.forEach(h=>{
      const ts = h.ts || parseInt(h.id, 10);
      const day = isNaN(ts) ? '' : new Date(ts).toLocaleDateString('en-NG', { weekday:'short', day:'numeric', month:'short', year:'numeric' });
      const item = `<div class="calc-history-item" data-id="${h.id}">${h.expr} <span class="calc-history-eq">= ${h.result}</span><button class="calc-history-item-clear" type="button" data-id="${h.id}">Remove</button></div>`;
      const last = groups[groups.length - 1];
      if(last && last.day === day) last.items.push(item);
      else groups.push({ day, items: [item] });
    });
    list.innerHTML = groups.map(g=>`<div class="calc-history-day"><div class="calc-history-date">${g.day}</div>${g.items.join('')}</div>`).join('');
    list.querySelectorAll('.calc-history-item-clear').forEach(btn=>{
      btn.addEventListener('click', (e)=>{
        e.stopPropagation();
        calcHistory = calcHistory.filter(h => h.id !== btn.dataset.id);
        renderCalcHistory();
      });
    });
    list.querySelectorAll('.calc-history-item').forEach(itemEl=>{
      itemEl.addEventListener('click', ()=>{
        const h = calcHistory.find(x => x.id === itemEl.dataset.id);
        if(h) loadHistoryEntryForEdit(h);
      });
    });
    $('#calcHistoryCount').textContent = `· ${calcHistory.length}`;
    // While collapsed, still show the most recent calculation (long sums are trimmed
    // with "…" so the answer always stays visible).
    const latest = calcHistory[calcHistory.length - 1];
    $('#calcHistoryLatest').innerHTML = `<span class="calc-history-latest-expr">${latest.expr}</span><span class="calc-history-eq">= ${latest.result}</span>`;
    list.scrollTop = list.scrollHeight;
  }
  // History starts collapsed so the display and keypad get the room; tap to open it.
  function toggleCalcHistory(){
    const list = $('#calcHistoryList');
    const open = list.style.display === 'none';
    list.style.display = open ? 'block' : 'none';
    $('#calcHistoryLatest').style.display = open ? 'none' : '';
    $('#calcHistoryClear').style.display = open ? '' : 'none';
    $('#calcHistoryCaret').classList.toggle('open', open);
    if(open) list.scrollTop = list.scrollHeight;
  }
  $('#calcHistoryToggle').addEventListener('click', toggleCalcHistory);
  $('#calcHistoryLatest').addEventListener('click', toggleCalcHistory);
  $('#calcHistoryClear').addEventListener('click', ()=>{
    calcHistory = [];
    renderCalcHistory();
  });

  function calcPerformOperation(nextOperator){
    calcState.liveEditIndex = null;
    calcState.liveEditFresh = false;
    // Pressing an operator again before typing a new digit (e.g. changed your mind from
    // ÷ to ×) just swaps the pending operator — it does NOT append a duplicate.
    if(calcState.waitingForOperand && calcState.tokens.length > 0 && nextOperator !== '='){
      calcState.tokens[calcState.tokens.length - 1] = nextOperator;
      calcRenderDisplay();
      return;
    }
    calcState.afterPercent = false;
    // "5 + 3 + =": the dangling operator is dropped (= 8), rather than repeating the
    // last number (which gave 11).
    if(nextOperator === '=' && calcState.waitingForOperand && calcState.tokens.length > 0 && CALC_OP_SYMBOL[calcState.tokens[calcState.tokens.length - 1]]){
      calcState.tokens.pop();
    } else {
      calcState.tokens.push(calcState.display);
    }

    if(nextOperator === '='){
      const seq = calcState.tokens;
      const result = calcEvaluateSequence(seq);
      if(result === null){
        calcState.display = 'Error';
        calcState.tokens = [];
        calcState.waitingForOperand = true;
        calcState.justEvaluated = true;
        calcRenderDisplay();
        return;
      }
      if(seq.length >= 3){
        calcHistory.push({
          id: Date.now() + '-' + Math.random().toString(36).slice(2,7),
          ts: Date.now(),
          tokens: seq.slice(),
          expr: seq.map(calcFormatToken).join(' '),
          result: calcFormatNumber(calcNumberToString(result))
        });
        if(calcHistory.length > 100) calcHistory = calcHistory.slice(calcHistory.length - 100);
        renderCalcHistory();
      }
      calcState.tokens = [];
      calcState.display = calcNumberToString(result);
      calcState.waitingForOperand = true;
      calcState.justEvaluated = true;
    } else {
      calcState.tokens.push(nextOperator);
      calcState.waitingForOperand = true;
      calcState.justEvaluated = false;
    }
    calcRenderDisplay();
  }
  function handleCalcInput(val){
    if(calcState.editTokens){ handleEditModeKey(val); return; }
    if(calcState.display === 'Error' && val !== 'clear'){ calcClear(); }
    if(val === 'clear') calcClear();
    else if(val === 'backspace') calcBackspace();
    else if(val === '.') calcInputDecimal();
    else if(val === '%') calcInputPercent();
    else if(val === '+' || val === '-' || val === '*' || val === '/' || val === '=') calcPerformOperation(val);
    else calcInputDigit(val);
  }
  $('#calcCard').querySelectorAll('.calc-btn').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      handleCalcInput(btn.dataset.calc);
    });
  });
  const CALC_KEY_MAP = {
    '0':'0','1':'1','2':'2','3':'3','4':'4','5':'5','6':'6','7':'7','8':'8','9':'9',
    '.':'.', ',':'.', '%':'%',
    '+':'+', '-':'-', '*':'*', 'x':'*', 'X':'*', '/':'/',
    'Enter':'=', '=':'=',
    'Backspace':'backspace',
    'c':'clear', 'C':'clear', 'Delete':'clear'
  };
  document.addEventListener('keydown', (e)=>{
    if(e.key === 'Escape' && $('#calcCard').classList.contains('calc-full')){ e.preventDefault(); closeCalculator(false); return; }
    const calcVal = CALC_KEY_MAP[e.key];
    if(calcVal === undefined) return;
    const body = $('#calcBody');
    if(!body || body.style.display === 'none') return;
    const target = e.target;
    const tag = target && target.tagName;
    if(tag === 'INPUT' || tag === 'TEXTAREA' || (target && target.isContentEditable)) return;
    e.preventDefault();
    handleCalcInput(calcVal);
  });

  $('#addTipBtn').addEventListener('click', async ()=>{
    settings.safetyTips.push('');
    await saveSettings();
    renderSafetyTipsEditor();
    renderSafetyTipsDisplay();
    const rows = $('#safetyTipsEditor').querySelectorAll('.tip-textarea');
    if(rows.length) rows[rows.length - 1].focus();
  });

  $('#mpFeeTableToggle').addEventListener('click', ()=>{
    const table = $('#mpFeeTable');
    const caret = $('#mpFeeTableCaret');
    const isOpen = table.style.display === 'block';
    table.style.display = isOpen ? 'none' : 'block';
    caret.classList.toggle('open', !isOpen);
  });

  $('#settingsToggle').addEventListener('click', ()=>{
    if($('#settingsContent').style.display === 'block'){ hideSettingsPanels(); return; }
    if(settingsUnlocked) showSettingsContent();
  });

  function armTapTwice(btn, idleLabel, armedLabel, onConfirm){
    const now = Date.now();
    if(btn._lastTap && now - btn._lastTap < 350) return; // ignore mobile ghost double-fire
    btn._lastTap = now;

    if(btn.dataset.armed === '1'){
      btn.dataset.armed = '0';
      btn.textContent = idleLabel;
      btn.classList.remove('armed');
      clearTimeout(btn._armTimer);
      onConfirm();
      return;
    }
    btn.dataset.armed = '1';
    btn.textContent = armedLabel;
    btn.classList.add('armed');
    clearTimeout(btn._armTimer);
    btn._armTimer = setTimeout(()=>{
      btn.dataset.armed = '0';
      btn.textContent = idleLabel;
      btn.classList.remove('armed');
    }, 3000);
  }

  $('#settingsBackBtn').addEventListener('click', ()=> leaveSettingsFull());

  $('#clearLogBtn').addEventListener('click', ()=>{
    const visible = getTodayLogEntries();
    if(visible.length === 0){ setStatus("Nothing to clear (only today's entries within " + (role === 'owner' ? '24 hours' : '2 hours') + ' of logging can be cleared)'); return; }
    armTapTwice($('#clearLogBtn'), 'Clear', `Clear ${visible.length}?`, ()=>{
      const ids = getTodayLogEntries().map(t=>t.id); // checked again: some may have locked meanwhile
      if(ids.length) cloudSoftDelete(ids);
    });
  });

  function deleteTx(id){
    const t = transactions.find(x => String(x.id) === String(id));
    if(!canDeleteTx(t)){ setStatus(deleteLockedMsg(), 'error'); render(); return; }
    cloudSoftDelete([id]);
  }
  function deleteLockedMsg(){
    return role === 'owner' ? 'Locked: entries can only be deleted within 24 hours of logging.' : "Locked: entries can only be deleted on the day they're logged, within 2 hours.";
  }
  // Deleting takes two taps, for owners and staff alike: the first turns the link into
  // "tap again to delete" for 3 seconds, the second deletes. Remembered by entry (not by
  // button), so a log refresh between the two taps doesn't lose the first one.
  const DELETE_CONFIRM_MS = 3000;
  let armedDelete = { id: null, at: 0 };
  const isDeleteArmed = id => armedDelete.id === String(id) && Date.now() - armedDelete.at < DELETE_CONFIRM_MS;
  function tapDelete(btn){
    const id = btn.dataset.id, now = Date.now();
    if(isDeleteArmed(id)){
      if(now - armedDelete.at < 350) return; // ignore a phone's ghost double-tap
      armedDelete = { id: null, at: 0 };
      deleteTx(id);
      return;
    }
    armedDelete = { id: String(id), at: now };
    document.querySelectorAll('#logList .del.armed').forEach(b=>{ b.classList.remove('armed'); b.textContent = 'delete'; });
    btn.classList.add('armed'); btn.textContent = 'tap again to delete';
    setTimeout(()=>{
      if(isDeleteArmed(id)) return;
      const b = document.querySelector(`#logList .del[data-id="${CSS.escape(String(id))}"]`);
      if(b && b.classList.contains('armed')){ b.classList.remove('armed'); b.textContent = 'delete'; }
    }, DELETE_CONFIRM_MS + 50);
  }

  function ordinal(n){
    const s = ['th','st','nd','rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function providerDisplay(p){ return TERMS[p] ? TERMS[p].name : p; }

  function typeLabel(t){
    if(t.type === 'Bill') return 'Bill · ' + t.biller;
    if(t.type === 'WithdrawBill') return 'Withdraw+Bill';
    if(t.type === 'WithdrawTransfer'){
      if(t.manualFee) return `${providerDisplay(t.provider)} - ${providerDisplay(t.provider)} Transfer`;
      return 'Withdraw+Transfer';
    }
    if(t.type === 'Transfer' && t.manualFee) return `${providerDisplay(t.provider)} - ${providerDisplay(t.provider)} Transfer`;
    return t.type;
  }

  function sameBankSubLabel(t){
    if(t.type !== 'WithdrawTransfer' || !Array.isArray(t.transferSameBank)) return '';
    const count = t.transferSameBank.filter(Boolean).length;
    if(count === 0 || count === t.transferSameBank.length) return '';
    return `${count} ${providerDisplay(t.provider)} - ${providerDisplay(t.provider)} Transfer${count === 1 ? '' : 's'}`;
  }

  function comboAmountLine(t, useFmt, wrap){
    const rawFmt = useFmt || fmt;
    const f = wrap ? (n) => `<span class="fig">${rawFmt(n)}</span>` : rawFmt;
    // On screen, money in (withdrawn) is green and money out (sent, or paid for a bill) is red.
    const tint = (cls, text) => wrap ? `<span class="${cls}">${text}</span>` : text;
    if(t.type === 'WithdrawBill'){
      const phrases = [tint('flow-in', 'withdrew ' + f(t.amount))];
      (t.billPayments || []).forEach(b=> phrases.push(tint('flow-out', `${f(b.amount)} ${b.biller || 'bill'} payment`)));
      if(t.cashGivenAmount > 0) phrases.push(`gave ${f(t.cashGivenAmount)} cash to customer`);
      if(t.keptFeeAmount > 0) phrases.push(`${f(t.keptFeeAmount)} kept as service fee/charge`);
      return phrases.join(' + ');
    }
    if(t.type !== 'WithdrawTransfer'){
      const phrase = (t.type === 'Bill' ? 'paid' : 'amount') + ' ' + f(t.amount);
      return t.type === 'Withdrawal' ? tint('flow-in', phrase) : (t.type === 'Transfer' || t.type === 'Bill') ? tint('flow-out', phrase) : phrase;
    }
    if(Array.isArray(t.transferAmounts) && t.transferAmounts.length > 0){
      const sentTotal = t.transferAmounts.reduce((a,b)=>a+b, 0);
      const cash = t.cashAmount || 0;
      const pool = t.amount + cash;
      const leftover = +(pool - sentTotal).toFixed(2);
      const cashPart = cash > 0 ? ` + ${f(cash)} cash brought in` : '';
      const leftoverPart = (() => {
        if(leftover <= 0) return '';
        const given = t.cashGivenAmount || 0;
        const billPayments = Array.isArray(t.billPayments) ? t.billPayments : [];
        const paidBillTotal = billPayments.reduce((a,b)=>a+(b.amount||0), 0);
        const keptExplicit = t.keptFeeAmount || 0;
        const kept = keptExplicit > 0 ? keptExplicit : +(leftover - given - paidBillTotal).toFixed(2);
        const phrases = [];
        if(given > 0) phrases.push(`gave ${f(given)} cash to customer`);
        billPayments.forEach(b=>{
          if(b.amount > 0) phrases.push(`paid ${f(b.amount)} ${b.biller || 'bill'} payment`);
        });
        if(kept > 0) phrases.push(`${f(kept)} kept as service fee/charge`);
        return phrases.length ? ' + ' + phrases.join(' + ') : '';
      })();
      const sameBankTag = (i) => (Array.isArray(t.transferSameBank) && t.transferSameBank[i]) ? ' same bank transfer' : '';
      if(t.transferAmounts.length === 1){
        return `${tint('flow-in', 'withdrew ' + f(t.amount))}${cashPart} + ${tint('flow-out', 'sent ' + f(t.transferAmounts[0]) + sameBankTag(0))}${leftoverPart}`;
      }
      const list = t.transferAmounts.map((a, i) => f(a) + sameBankTag(i)).join(' + ');
      return `${tint('flow-in', 'withdrew ' + f(t.amount))}${cashPart} + ${tint('flow-out', 'sent ' + list + ' (' + t.transferAmounts.length + ' transfers)')}${leftoverPart}`;
    }
    // backward compatibility with pre-multi-transfer records
    return `${tint('flow-in', 'withdrew ' + f(t.amount))} + ${tint('flow-out', 'sent ' + f(t.transferAmount != null ? t.transferAmount : t.amount))}`;
  }

  function hasLeftoverHandling(t){
    // Mirrors the leftover check inside comboAmountLine, used to decide whether the
    // ". +" connector (leftover phrase present) or the plain " ·" connector applies
    // before "charged" in both the on-screen log and the PDF export.
    if(t.type === 'WithdrawBill') return true;
    if(t.type !== 'WithdrawTransfer' || !Array.isArray(t.transferAmounts) || t.transferAmounts.length === 0) return false;
    const sentTotal = t.transferAmounts.reduce((a,b)=>a+b, 0);
    const pool = t.amount + (t.cashAmount || 0);
    return +(pool - sentTotal).toFixed(2) > 0;
  }

  function dateSeparatorLabel(dateObj){
    const now = new Date();
    const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((startOf(now) - startOf(dateObj)) / 86400000);
    if(diffDays === 0) return 'Today';
    if(diffDays === 1) return 'Yesterday';
    const weekday = dateObj.toLocaleDateString('en-NG', { weekday: 'long' });
    const month = dateObj.toLocaleDateString('en-NG', { month: 'long' });
    return `${weekday}, ${month} ${ordinal(dateObj.getDate())}`;
  }

  const arrowUpSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
  const arrowDownSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>';
  const eyeOffSvg = '<svg class="lock-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a20.29 20.29 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a20.29 20.29 0 0 1-3.22 4.53"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  function isInPeriod(dateStr, period){
    const d = new Date(dateStr); const now = new Date();
    if(period === 'all') return true;
    if(period === 'today') return d.toDateString() === now.toDateString();
    if(period === 'week'){
      const day = (now.getDay() + 6) % 7;
      const monday = new Date(now); monday.setHours(0,0,0,0); monday.setDate(now.getDate() - day);
      return d >= monday;
    }
    if(period === 'month') return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    if(period === 'custom'){
      if(!state.customStart && !state.customEnd) return true;
      if(state.customStart){
        const start = new Date(state.customStart + 'T00:00:00');
        if(d < start) return false;
      }
      if(state.customEnd){
        const end = new Date(state.customEnd + 'T23:59:59');
        if(d > end) return false;
      }
      return true;
    }
    return true;
  }

  function customRangeLabel(){
    if(!state.customStart && !state.customEnd) return 'Custom (pick dates)';
    const fmtD = (s) => s ? new Date(s + 'T00:00:00').toLocaleDateString('en-NG', { day:'numeric', month:'short', year:'numeric' }) : '…';
    return `${fmtD(state.customStart)} – ${fmtD(state.customEnd)}`;
  }

  function matchesLoggedBy(t){
    // The name chips in the Filter pick whose entries everything shows (log, money in/out,
    // Summary, Profit trend, reports), for the owner and staff alike; Everyone = the whole shop.
    return state.loggedByFilter === 'All' || t.loggedBy === state.loggedByFilter;
  }

  function getFiltered(){
    // Deleted entries never count towards totals or the PDF.
    return transactions.filter(t=>{
      const periodOk = isInPeriod(t.date, state.period);
      const provOk = state.providerFilter === 'All' || t.provider === state.providerFilter;
      return periodOk && provOk && matchesLoggedBy(t) && !t.deleted;
    });
  }

  // The owner sees a deleted entry (struck through, with Restore) for this long after it was
  // deleted; then it leaves the log. It stays in the database and in the full backup.
  const DELETED_VISIBLE_MS = 2 * 60 * 60 * 1000;
  function deletedStillShown(t){ return !!t.deletedAtMs && Date.now() - t.deletedAtMs < DELETED_VISIBLE_MS; }
  // Refresh the log when a deleted entry's two hours have run out since the log was last
  // drawn. Checked every minute and whenever the app comes back to the screen (a phone
  // pauses the app in the background, so a timer alone can miss the moment).
  var logRenderedAt = 0; // var: renderLog may run before this line is reached
  function dropExpiredDeleted(){
    if(role !== 'owner') return;
    const now = Date.now();
    const expiredSinceRender = t => t.deleted && t.deletedAtMs && now - t.deletedAtMs >= DELETED_VISIBLE_MS && logRenderedAt - t.deletedAtMs < DELETED_VISIBLE_MS;
    if(!transactions.some(expiredSinceRender)) return;
    if($('#logContent').style.display === 'block') renderLog(); else logNeedsRender = true;
  }
  setInterval(dropExpiredDeleted, 60000);
  document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) dropExpiredDeleted(); });
  window.addEventListener('focus', dropExpiredDeleted);
  function getFilteredForLog(){
    // Transaction Log now respects the same period/date filter as Performance Overview,
    // in addition to the provider filter, so the two sections stay in sync.
    // The owner still sees deleted entries (struck through, with who deleted them).
    return transactions.filter(t=>{
      const periodOk = isInPeriod(t.date, state.period);
      const provOk = state.providerFilter === 'All' || t.provider === state.providerFilter;
      return periodOk && provOk && matchesLoggedBy(t) && (!t.deleted || (role === 'owner' && deletedStillShown(t))) && matchesLogSearch(t);
    });
  }

  // Transaction Log search: an amount finds entries where any figure (withdrawn, sent, bill,
  // cash or fee) starts with it, so 35 finds 3,500 and 35,000; words match the type, bill,
  // provider or who logged it.
  function matchesLogSearch(t){
    const q = logSearch.trim().toLowerCase();
    if(!q) return true;
    const num = q.replace(/[₦,\s]/g, '');
    if(/^\d+(\.\d*)?$/.test(num)){
      return [t.amount, t.customerFee, t.transferAmount, t.cashAmount, t.cashGivenAmount, t.keptFeeAmount]
        .concat(t.transferAmounts || [], (t.billPayments || []).map(b => b.amount))
        .some(n => n > 0 && String(n).startsWith(num));
    }
    const text = [typeLabel(t), providerDisplay(t.provider), t.biller, nameFor(t.loggedBy, t.loggedByName)]
      .concat((t.billPayments || []).map(b => b.biller)).join(' ').toLowerCase();
    return q.split(/\s+/).every(w => text.includes(w));
  }

  function getTodayLogEntries(){
    // Clear is always scoped to today only, regardless of any period filter set elsewhere
    // in the app (e.g. Performance Overview) — it should never reach into previous days.
    // It also respects the same delete window as individual entries (see canDeleteTx), so it
    // can't be used to get round it.
    return transactions.filter(t=>{
      const todayOk = isInPeriod(t.date, 'today');
      const provOk = state.providerFilter === 'All' || t.provider === state.providerFilter;
      return todayOk && provOk && matchesLoggedBy(t) && canDeleteTx(t);
    });
  }

  function renderVolumeAnalysis(){
    const inEl = $('#trendMoneyIn');
    const outEl = $('#trendMoneyOut');
    const emptyEl = $('#volumeEmptyState');
    const contentEl = $('#volumeContent');
    if(!inEl || !outEl || !emptyEl || !contentEl) return;

    if(transactions.length === 0){
      emptyEl.style.display = 'block';
      contentEl.style.display = 'none';
      return;
    }
    emptyEl.style.display = 'none';
    contentEl.style.display = 'block';

    // Follows the Filter above (dates, provider and who logged it), like Summary.
    const inRange = getFiltered();
    let moneyIn = 0, moneyOut = 0;
    inRange.forEach(t=>{
      const amt = t.amount || 0;
      if(t.type === 'Withdrawal') moneyIn += amt;
      else if(t.type === 'Transfer' || t.type === 'Bill') moneyOut += amt;
      else if(t.type === 'WithdrawBill'){
        moneyIn += amt;
        moneyOut += (t.billPayments || []).reduce((a,b)=>a+(b.amount||0), 0);
      }
      else if(t.type === 'WithdrawTransfer'){
        moneyIn += amt + (t.cashAmount || 0);
        if(Array.isArray(t.transferAmounts)) moneyOut += t.transferAmounts.reduce((a,b)=>a+b, 0);
        else moneyOut += (t.transferAmount != null ? t.transferAmount : amt);
        moneyOut += (t.billPayments || []).reduce((a,b)=>a+(b.amount||0), 0);
      }
    });
    inEl.textContent = fmt(moneyIn);
    outEl.textContent = fmt(moneyOut);
    fitTrendAmounts();
  }
  // Shrinks an amount that is too wide for its box (e.g. hundreds of millions) so it shows
  // in full and stays centred; normal amounts keep the regular size. Re-checked whenever
  // the boxes change size or become visible.
  function fitTrendAmounts(){
    document.querySelectorAll('.trend-amt').forEach(el=>{
      el.style.fontSize = '';
      if(!el.clientWidth) return; // hidden (Filter closed): checked again when shown
      let size = parseFloat(getComputedStyle(el).fontSize);
      while(el.scrollWidth > el.clientWidth && size > 10){ size -= 0.5; el.style.fontSize = size + 'px'; }
    });
  }
  if('ResizeObserver' in window){
    const trendGrid = document.querySelector('.trend-grid');
    if(trendGrid) new ResizeObserver(()=> fitTrendAmounts()).observe(trendGrid);
  }

  function render(){
    if(fb && role && needsOlderTransactions() && olderState === 'idle') loadOlderTransactions();
    const filtered = getFiltered();
    let sumCustomer=0, sumBase=0, sumVat=0, sumStamp=0, sumAutosave=0, sumNet=0;
    filtered.forEach(t=>{
      sumCustomer += t.customerFee;
      sumBase += t.baseFee;
      sumVat += (t.vatAmt||0);
      sumStamp += (t.stampAmt||0);
      sumAutosave += (t.autosaveAmt||0);
      sumNet += t.netProfit;
    });

    renderVolumeAnalysis();

    const LOCK_HTML = `${eyeOffSvg}<span class="lock-dots">••••</span>`;
    $('#sumCustomerFee').textContent = fmt(sumCustomer);
    $('#sumBaseFeeLabel').textContent = usedNames(filtered, '/', 'Terminal') + ' fee';
    $('#sumBaseFee').textContent = '−' + fmt(sumBase);
    // Fee, VAT and stamp duty totals are shown to everyone; only auto-save is owner-only.
    $('#sumVat').textContent = '−' + fmt(sumVat);
    $('#sumStamp').textContent = '−' + fmt(sumStamp);
    const netEl = $('#netProfit');
    netEl.textContent = fmt(sumNet);
    netEl.classList.toggle('neg', sumNet < 0);
    // Under the Transaction Log heading: entries in the log for the current filter (deleted ones not counted).
    const logN = getFilteredForLog().filter(t => !t.deleted).length;
    $('#logCount').textContent = !txTodayReady ? 'Loading…' : logSearch.trim() ? logN + ' found' : logN + ' transaction' + (logN===1?'':'s');
    $('#txCount').textContent = filtered.length + ' transaction' + (filtered.length===1?'':'s') + (olderState === 'loading' && needsOlderTransactions() ? ' · loading older…' : '');
    const customSt = $('#customDateStatus');
    if(state.period !== 'custom') customSt.textContent = '';
    else if(customSt.textContent) customSt.textContent = `Showing ${customRangeLabel()} · ${filtered.length} transaction${filtered.length === 1 ? '' : 's'}${olderState === 'loading' && needsOlderTransactions() ? ' · loading older…' : ''}`;
    // Auto-save is the owner's own savings, so the salesperson doesn't see the row at all.
    $('#sumAutosaveRow').style.display = (sumAutosave > 0 && settingsUnlocked) ? 'flex' : 'none';
    $('#sumAutosave').innerHTML = settingsUnlocked ? '−' + fmt(sumAutosave) : LOCK_HTML;

    // The log is the expensive part (one DOM row per transaction), so only build it while
    // it's open; opening it later rebuilds it from the latest data.
    if($('#logContent').style.display === 'block') renderLog();
    else logNeedsRender = true;
    renderTrend(filtered);
    renderMonth();
    renderFilterSummary();
    renderCountResult(); renderCountSummary();
  }
  // The Filter lives in the side menu; Transaction Log and Performance Overview both follow it and say what it's set to.
  function renderFilterSummary(){
    const periods = { today: 'Today', week: 'This week', month: 'This month', all: 'All time', custom: customRangeLabel() };
    const provider = state.providerFilter === 'All' ? 'All' : providerDisplay(state.providerFilter);
    const person = state.loggedByFilter === 'All' ? 'Everyone' : nameFor(state.loggedByFilter);
    // A line each, the values lined up under one another. (A date is never split between lines.)
    // One provider picked is in its own colour, as in the list.
    const inColour = state.providerFilter === 'All' ? '' : ` class="term-c" style="${termStyle(state.providerFilter)}"`;
    const html = [['Showing', (periods[state.period] || '').replace(/(\d) (\p{L}+) (\d{4})( –)?/gu, (m)=> m.replace(/ /g, '\u00a0'))], ['Providers', provider, inColour], ['Logged by', person]].map(([k, v, look = '']) => `<span>${k}: </span><strong${look}>${escapeHtml(v)}</strong>`).join('');
    document.querySelectorAll('.filter-summary-text').forEach(el => { el.innerHTML = html; });
  }
  document.querySelectorAll('.filter-summary').forEach(b => b.addEventListener('click', ()=>{
    openSide();
    filterFrom = b.closest('#logContent, #summaryContent');
    $('#sideDrawer').scrollTop = 0;
  }));

  // ---------- Profit trend (Performance Overview) ----------
  // Profit so far as a smooth line, following the Filter (period, provider, person) like the
  // Summary: by hour for Today, by day for a week or month (or a range up to 45 days), else by
  // month. A loss makes it dip. Pointing at (or tapping) the chart shows each one's details.
  const signedFmt = v => (v < 0 ? '−' : '') + fmt(Math.abs(v));
  const dayKeyOf = d => d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  function trendBuckets(list){
    const now = new Date(), out = [];
    const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const days = (from, to) => { for(let d = new Date(from); d <= to; d.setDate(d.getDate() + 1)){ const x = new Date(d);
      out.push({ key: dayKeyOf(x), label: String(x.getDate()), long: x.toLocaleDateString('en-NG', { weekday:'short', day:'numeric', month:'short' }), future: x > now }); } };
    if(state.period === 'today'){
      const hours = list.map(t => new Date(t.date).getHours());
      const from = Math.min(8, ...hours), to = Math.max(20, ...hours);
      for(let h = from; h <= to; h++){
        const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h);
        const label = (h % 12 || 12) + (h < 12 ? 'am' : 'pm');
        out.push({ key: 'h' + h, label, long: label + ' – ' + ((h + 1) % 12 || 12) + (h + 1 < 12 || h + 1 === 24 ? 'am' : 'pm'), future: at > now });
      }
      return { unit: 'hour', out, keyOf: t => 'h' + new Date(t.date).getHours() };
    }
    if(state.period === 'week'){
      const monday = startOfDay(now); monday.setDate(monday.getDate() - (now.getDay() + 6) % 7);
      const sunday = new Date(monday); sunday.setDate(sunday.getDate() + 6);
      days(monday, sunday);
      out.forEach(b => { b.label = b.long.split(' ')[0].slice(0, 3); });
      return { unit: 'day', out, keyOf: t => dayKeyOf(new Date(t.date)) };
    }
    if(state.period === 'month'){
      days(new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 0));
      return { unit: 'day', out, keyOf: t => dayKeyOf(new Date(t.date)) };
    }
    // All Time / Custom: from the first entry (or chosen start) to the last (or chosen end / today).
    const times = list.map(t => new Date(t.date).getTime());
    let from = state.period === 'custom' && state.customStart ? new Date(state.customStart + 'T00:00:00') : (times.length ? new Date(Math.min(...times)) : now);
    let to = state.period === 'custom' && state.customEnd ? new Date(state.customEnd + 'T00:00:00') : now;
    if(to < from) to = from;
    from = startOfDay(from); to = startOfDay(to);
    if((to - from) / 86400000 <= 45){ days(from, to); return { unit: 'day', out, keyOf: t => dayKeyOf(new Date(t.date)) }; }
    const monthKey = d => d.getFullYear() + '-' + d.getMonth();
    for(let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d.setMonth(d.getMonth() + 1)){
      const x = new Date(d);
      out.push({ key: monthKey(x), label: x.toLocaleDateString('en-NG', { month: 'short' }), long: x.toLocaleDateString('en-NG', { month: 'long', year: 'numeric' }), future: false });
    }
    return { unit: 'month', out, keyOf: t => monthKey(new Date(t.date)) };
  }
  // ---------- Month against last month (Performance Overview) ----------
  // The month so far beside the same days of the last one, up to the same time of day, so an
  // unfinished month isn't held against a whole one. It follows the Filter's provider and person,
  // but not its period. The days of the week are averaged over both months, for enough of each.
  const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  function monthFigures(now){
    const y = now.getFullYear(), m = now.getMonth(), start = new Date(y, m, 1), before = new Date(y, m - 1, 1);
    const daysBefore = new Date(y, m, 0).getDate(), day = Math.min(now.getDate(), daysBefore);
    const until = now.getDate() > daysBefore ? start : new Date(y, m - 1, day, now.getHours(), now.getMinutes(), now.getSeconds());
    const sum = () => ({ net: 0, n: 0, by: {} }), one = sum(), two = sum(), whole = sum(), days = {}, past = {};
    const add = (to, t) =>{ to.net += t.netProfit; to.n++; to.by[t.provider] = (to.by[t.provider] || 0) + t.netProfit; };
    transactions.forEach(t =>{
      if(t.deleted || !matchesLoggedBy(t) || (state.providerFilter !== 'All' && t.provider !== state.providerFilter)) return;
      const at = new Date(t.date);
      if(at < start){ const k = dayKey(at).slice(0, 7); add(past[k] = past[k] || sum(), t); }
      if(at < before || at > now) return;
      if(at >= start) add(one, t); else { add(whole, t); if(at < until) add(two, t); }
      const key = dayKey(at); days[key] = (days[key] || 0) + t.netProfit;
    });
    const week = WEEK_DAYS.map(() => ({ net: 0, n: 0 }));
    Object.keys(days).forEach(k =>{ const w = week[(new Date(k + 'T00:00:00').getDay() + 6) % 7]; w.net += days[k]; w.n++; });
    const months = Object.keys(past).sort().reverse().map(k => ({ at: new Date(k + '-01T00:00:00'), net: past[k].net, n: past[k].n }));
    return { one, two, whole, before, day, months, week: week.map(w => w.n ? w.net / w.n : null) };
  }
  let allMonths = false; // the list of past months: every one of them, or the last six
  function renderMonth(){
    const root = $('#perfMonthBody');
    if(root.hidden || $('#summaryContent').style.display !== 'block') return;
    const now = new Date(), f = monthFigures(now), { one, two, whole } = f;
    const show = html =>{ if(root._html !== html){ root._html = html; root.innerHTML = html; } };
    // Late in a month, the start of the last one is among the older entries, which load on their own.
    if(fb && role && txReady && olderState === 'idle' && navigator.onLine && Date.now() - olderFailedAt > 30000) loadOlderTransactions(); // after a failure, not again at once
    if(!txReady || (f.before.toISOString() < recentSinceISO() && olderState !== 'loaded')){
      return show('<div class="trend-empty">Loading last month…</div>');
    }
    const short = d => d.toLocaleDateString('en-NG', { month: 'short' }), long = d => d.toLocaleDateString('en-NG', { month: 'long' });
    const span = (n, d) => (n > 1 ? '1–' : '') + n + ' ' + short(d);
    if(!one.n && !f.months.length) return show(`<div class="trend-empty">${olderState === 'loading' ? 'Loading…' : 'No transactions for this filter yet.'}</div>`);
    const diff = Math.round(one.net - two.net), pct = two.net > 0 ? Math.round(Math.abs(diff) / two.net * 100) : 0;
    const head = !two.n ? `<strong>${signedFmt(one.net)}</strong><small>so far in ${long(now)}. ${whole.n ? `Nothing was logged by ${f.day} ${short(f.before)}` : 'Nothing was logged last month'} to compare with.</small>`
      : `<strong class="${diff < 0 ? 'down' : diff ? 'up' : ''}">${diff ? `${diff < 0 ? 'Down' : 'Up'} ${fmt(Math.abs(diff))}${pct ? ` (${pct}%)` : ''}` : 'Same as last month'}</strong><small>${span(now.getDate(), now)} against ${span(f.day, f.before)}, up to this time of day</small>`;
    const top = Math.max(one.net, two.net, 1), wide = n => Math.max(0, n / top * 100).toFixed(1);
    const bar = (label, x, cls) => `<div class="month-row ${cls}"><span>${label}<small>${x.n} transaction${x.n === 1 ? '' : 's'}</small></span><strong>${signedFmt(x.net)}</strong><i style="--w:${wide(x.net)}%"></i></div>`;
    let html = `<div class="month-head">${head}</div>` + bar(span(now.getDate(), now), one, 'now') + (two.n ? bar(span(f.day, f.before), two, 'then') : '');
    // Every month before this one, newest first.
    if(f.months.length || olderState !== 'loaded'){
      const list = allMonths ? f.months : f.months.slice(0, 6);
      html += '<h4>Past months</h4>' + list.map(m => `<div class="month-past"><span>${m.at.toLocaleDateString('en-NG', { month: 'long', year: 'numeric' })}<small>${m.n} transaction${m.n === 1 ? '' : 's'}</small></span><strong${m.net < 0 ? ' class="down"' : ''}>${signedFmt(m.net)}</strong></div>`).join('')
        + (olderState !== 'loaded' ? `<p class="month-note">${olderState === 'loading' ? 'Loading older months…' : "Older months aren't loaded yet. Check your connection."}</p>` : f.months.length > 6 ? `<button type="button" class="month-more">${allMonths ? 'Show fewer' : `Show all ${f.months.length} months`}</button>` : '');
    }
    const known = f.week.filter(v => v !== null), best = Math.max(...known), k = v => Math.abs(v) >= 1000 ? signedFmt(Math.round(v / 100) / 10) + 'k' : signedFmt(Math.round(v));
    if(known.length > 1 && best > 0){
      const at = f.week.indexOf(best);
      html += `<h4>Best days</h4><div class="month-week" role="img" aria-label="Average profit a day: ${WEEK_DAYS.map((d, i) => f.week[i] === null ? '' : `${d} ${signedFmt(Math.round(f.week[i]))}`).filter(Boolean).join(', ')}">`
        + f.week.map((v, i) => `<div class="${i === at ? 'best' : ''}"><b>${v === null ? '–' : k(v)}</b><i style="--h:${Math.max(0, (v || 0) / best * 100).toFixed(1)}%"></i><span>${WEEK_DAYS[i].slice(0, 3)}</span></div>`).join('')
        + `</div><p class="month-note"><strong>${WEEK_DAYS[at]}</strong> earns the most, about <strong>${fmt(Math.round(best))}</strong> a day since 1\u00a0${short(f.before)}.</p>`;
    }
    const names = [...new Set(Object.keys(one.by).concat(Object.keys(two.by)))].filter(p => TERMS[p]).sort((a, b)=> (one.by[b] || 0) - (one.by[a] || 0));
    if(names.length > 1){
      const most = Math.max(1, ...names.map(p => one.by[p] || 0));
      html += '<h4>Best terminals</h4>' + names.map(p =>{
        const v = one.by[p] || 0, d = Math.round(v - (two.by[p] || 0));
        return `<div class="month-row term-c" style="${termStyle(p)}"><span class="month-term">${termTile(p)}<span>${TERMS[p].name}${two.n ? `<small class="${d < 0 ? 'down' : d ? 'up' : ''}">${d ? `${d < 0 ? 'Down' : 'Up'} ${fmt(Math.abs(d))}` : 'Same as last month'}</small>` : ''}</span></span><strong>${signedFmt(v)}</strong><i style="--w:${Math.max(0, v / most * 100).toFixed(1)}%"></i></div>`;
      }).join('');
    }
    show(html);
  }
  $('#perfMonthBody').addEventListener('click', e =>{ if(e.target.closest('.month-more')){ allMonths = !allMonths; renderMonth(); } });
  let trendState = null;
  function renderTrend(list){
    const body = $('#perfTrendBody'), chart = $('#trendChart');
    if(!body || body.hidden) return;
    list = list || getFiltered();
    const { unit, out: buckets, keyOf } = trendBuckets(list);
    const byKey = {}; buckets.forEach(b => { b.net = 0; b.count = 0; byKey[b.key] = b; });
    list.forEach(t => { const b = byKey[keyOf(t)]; if(b){ b.net += t.netProfit || 0; b.count++; } });
    const W = Math.max(200, chart.clientWidth || 280);
    if(!list.length){
      chart.innerHTML = '<div class="trend-empty">No transactions for this filter yet.</div>';
      $('#trendStats').innerHTML = ''; $('#trendTip').textContent = ''; $('#trendTable').innerHTML = '';
      trendState = null; return;
    }
    // Stats: the best bar and the average over the bars so far (not the ones still to come).
    const past = buckets.filter(b => !b.future);
    const best = buckets.reduce((a, b) => b.count && (!a || b.net > a.net) ? b : a, null);
    const avg = past.length ? past.reduce((s, b) => s + b.net, 0) / past.length : 0;
    $('#trendStats').innerHTML = (best ? `<span>Best ${unit}: <strong>${escapeHtml(best.long)}</strong> · <strong>${signedFmt(best.net)}</strong></span>` : '') +
      `<span>Average: <strong>${signedFmt(Math.round(avg))}</strong> per ${unit}</span>`;
    // The line is profit so far: it climbs through the period and dips on a loss. A soft
    // shaded area sits under it and a dot marks the latest point.
    let run = 0; buckets.forEach(b => { if(!b.future){ run += b.net; b.sofar = run; } });
    const H = 150, top = 16, bottom = 18, plotH = H - top - bottom;
    const vals = buckets.filter(b => !b.future).map(b => b.sofar);
    const maxV = Math.max(0, ...vals), minV = Math.min(0, ...vals);
    const range = (maxV - minV) || 1;
    const y0 = top + plotH * maxV / range, yOf = v => y0 - v / range * plotH;
    const n = buckets.length, slot = W / n, xOf = i => i * slot + slot / 2;
    const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(W / 46))));
    const pts = [{ i: -1, x: 0, y: y0 }].concat(buckets.map((b, i) => ({ i, x: xOf(i), y: b.future ? 0 : yOf(b.sofar) })).filter(p => !buckets[p.i].future));
    const line = smoothPath(pts);
    const last = pts[pts.length - 1];
    const area = `${line}L${last.x},${y0}L${pts[0].x},${y0}Z`;
    let hits = '', labels = '';
    buckets.forEach((b, i) => {
      hits += `<rect class="hit" data-i="${i}" x="${i * slot}" y="0" width="${slot}" height="${H}"/>`;
      if(i % step === 0) labels += `<text class="axis" x="${xOf(i)}" y="${H - 4}" text-anchor="middle">${escapeHtml(b.label)}</text>`;
    });
    const topLabel = maxV > 0 ? `<line class="grid" x1="0" x2="${W}" y1="${yOf(maxV)}" y2="${yOf(maxV)}"/><text class="axis" x="0" y="${yOf(maxV) - 4}">${signedFmt(maxV)}</text>` : '';
    const lowLabel = minV < 0 ? `<line class="grid" x1="0" x2="${W}" y1="${yOf(minV)}" y2="${yOf(minV)}"/><text class="axis" x="${W}" y="${yOf(minV) - 4}" text-anchor="end">${signedFmt(minV)}</text>` : '';
    chart.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Profit so far, by ${unit}; best ${best ? best.long + ' ' + signedFmt(best.net) : 'none'}">
      <defs><linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--chart-up)" stop-opacity=".28"/><stop offset="1" stop-color="var(--chart-up)" stop-opacity="0"/></linearGradient></defs>
      ${topLabel}${lowLabel}<line class="base${minV < 0 ? ' zero' : ''}" x1="0" x2="${W}" y1="${y0}" y2="${y0}"/>
      <path class="area" d="${area}"/><path class="line" d="${line}"/>
      <line class="cross" id="trendCross" x1="0" x2="0" y1="${top - 6}" y2="${H - bottom}" style="display:none"/>
      <circle class="dot end${last.i >= 0 && buckets[last.i].sofar < 0 ? ' neg' : ''}" cx="${last.x}" cy="${last.y}" r="5"/>
      <circle class="dot pick" id="trendDot" r="4.5" cx="0" cy="0" style="display:none"/>
      ${labels}${hits}</svg>`;
    $('#trendTable').innerHTML = `<caption>Net profit per ${unit}</caption><tr><th>${unit}</th><th>Net profit</th><th>Transactions</th></tr>` +
      buckets.filter(b => b.count).map(b => `<tr><td>${escapeHtml(b.long)}</td><td>${signedFmt(b.net)}</td><td>${b.count}</td></tr>`).join('');
    trendState = { buckets, unit, xOf, yOf };
    trendShow(null);
  }
  // A smooth line through the points that never overshoots them (monotone cubic), so it
  // doesn't invent dips or peaks between two hours / days.
  function smoothPath(pts){
    if(!pts.length) return '';
    if(pts.length === 1) return `M${pts[0].x - 6},${pts[0].y}H${pts[0].x}`;
    const n = pts.length, d = [], m = [];
    for(let k = 0; k < n - 1; k++) d.push((pts[k + 1].y - pts[k].y) / (pts[k + 1].x - pts[k].x));
    m.push(d[0]);
    for(let k = 1; k < n - 1; k++) m.push(d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2);
    m.push(d[n - 2]);
    for(let k = 0; k < n - 1; k++){
      if(d[k] === 0){ m[k] = 0; m[k + 1] = 0; continue; }
      const a = m[k] / d[k], b = m[k + 1] / d[k], h = a * a + b * b;
      if(h > 9){ const t = 3 / Math.sqrt(h); m[k] = t * a * d[k]; m[k + 1] = t * b * d[k]; }
    }
    let path = `M${pts[0].x},${pts[0].y}`;
    for(let k = 0; k < n - 1; k++){
      const dx = (pts[k + 1].x - pts[k].x) / 3;
      path += `C${pts[k].x + dx},${pts[k].y + m[k] * dx} ${pts[k + 1].x - dx},${pts[k + 1].y - m[k + 1] * dx} ${pts[k + 1].x},${pts[k + 1].y}`;
    }
    return path;
  }
  function trendShow(i){
    const tip = $('#trendTip');
    const cross = $('#trendCross'), dot = $('#trendDot');
    if(i === null || !trendState){ if(cross){ cross.style.display = 'none'; dot.style.display = 'none'; } tip.textContent = trendState ? `Point at or tap the chart to see each ${trendState.unit}.` : ''; return; }
    const b = trendState.buckets[i], x = trendState.xOf(i);
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.style.display = '';
    if(b.future){ dot.style.display = 'none'; }
    else { dot.setAttribute('cx', x); dot.setAttribute('cy', trendState.yOf(b.sofar)); dot.classList.toggle('neg', b.sofar < 0); dot.style.display = ''; }
    tip.innerHTML = `<strong>${escapeHtml(b.long)}</strong> · ` + (b.count
      ? `${b.net < 0 ? 'loss' : 'profit'} <strong>${signedFmt(b.net)}</strong> · ${b.count} transaction${b.count === 1 ? '' : 's'} · <strong>${signedFmt(b.sofar)}</strong> so far`
      : (b.future ? 'still to come' : `no transactions · <strong>${signedFmt(b.sofar)}</strong> so far`));
  }
  (function(){
    const chart = $('#trendChart');
    chart.addEventListener('pointerover', e => { const h = e.target.closest('.hit'); if(h) trendShow(+h.dataset.i); });
    chart.addEventListener('click', e => { const h = e.target.closest('.hit'); if(h) trendShow(+h.dataset.i); });
    chart.addEventListener('pointerleave', e => { if(e.pointerType === 'mouse') trendShow(null); });
    // Redrawn when its width changes (card resized, phone turned, text size).
    if(window.ResizeObserver){ let lastW = 0; new ResizeObserver(()=>{ const w = chart.clientWidth; if(w && w !== lastW){ lastW = w; renderTrend(); } }).observe(chart); }
  })();

  // Rows shown in the Transaction Log before "Show more" — keeps All Time fast even with
  // thousands of transactions.
  const LOG_PAGE_SIZE = 100;
  let logLimit = LOG_PAGE_SIZE;
  let logNeedsRender = true;
  let logSearch = '';
  let lastLogFilterKey = null;
  const logDateFormat = new Intl.DateTimeFormat('en-NG', {day:'numeric', month:'short', year:'numeric'});
  const logTimeFormat = new Intl.DateTimeFormat('en-NG', {hour:'numeric', minute:'2-digit', hour12:true});

  // These two buttons get moved into the first date row on every render (and detached
  // when the list is emptied), so hold on to them rather than looking them up each time.
  const LOG_CLEAR_BTN = $('#clearLogBtn');
  const LOG_SHARE_BTN = $('#logSharePdfBtn');
  const expandedLogIds = new Set();

  function logDetailMarkup(t, dateStr){
    const rows = [];
    const money = n => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n)) ? fmt(Number(n)) : null;
    const add = (label, value, ownerOnly = false) => {
      if(value === null || value === undefined || value === '') return;
      rows.push(`<div class="log-detail-row${ownerOnly ? ' owner-only' : ''}"><span>${escapeHtml(label)}</span><strong>${value}</strong></div>`);
    };
    const amountLabel = t.type === 'Withdrawal' || t.type === 'WithdrawTransfer' || t.type === 'WithdrawBill'
      ? 'Amount withdrawn' : t.type === 'Transfer' ? 'Amount transferred' : 'Bill amount';
    add('Transaction', escapeHtml(typeLabel(t)));
    add('Provider', escapeHtml(providerDisplay(t.provider)));
    if(t.type === 'Bill') add('Bill paid', escapeHtml(t.biller || 'Bill'));
    add(amountLabel, money(t.amount));
    if(t.cashAmount > 0) add('Cash brought in', money(t.cashAmount));
    if(Array.isArray(t.transferAmounts)) t.transferAmounts.forEach((amount, i)=>{
      const sameBank = Array.isArray(t.transferSameBank) && t.transferSameBank[i] ? ' · same bank' : '';
      add(`Transfer ${i + 1}${sameBank}`, money(amount));
    });
    // A Bill's own amount is above; these are the bills paid within a withdrawal.
    const bills = t.type === 'Bill' ? [] : (Array.isArray(t.billPayments) ? t.billPayments : []);
    bills.forEach((bill, i)=>add(bills.length > 1 ? `Bill ${i + 1} · ${bill.biller || 'Bill'}` : `${bill.biller || 'Bill'} paid`, money(bill.amount)));
    if(t.cashGivenAmount > 0) add('Cash given to customer', money(t.cashGivenAmount));
    if(t.keptFeeAmount > 0) add('Kept as service fee/charge', money(t.keptFeeAmount));
    add('Service fee', money(t.customerFee));
    add('Base fee', money(t.baseFee), true);
    add('VAT', money(t.vatAmt || 0), true);
    add('Stamp duty', money(t.stampAmt || 0), true);
    if(t.autosaveAmt > 0) add('Auto-save', money(t.autosaveAmt), true);
    add('Total cost', money(t.providerFee), true);
    add(t.netProfit < 0 ? 'Loss' : 'Profit', money(t.netProfit));
    add('Date and time', escapeHtml(dateStr));
    if(t.loggedBy && !t.imported) add('Logged by', escapeHtml(nameFor(t.loggedBy, t.loggedByName)));
    if(t.countIn) add('Counted in', `${PART_NAMES[t.countIn.part]} report, ${dayText(t.countIn.day)}`);
    if(t.offline && t.createdAtMs && !t.pending) add('Uploaded', escapeHtml(logDateFormat.format(new Date(t.createdAtMs)) + ' · ' + logTimeFormat.format(new Date(t.createdAtMs))));
    else if(t.clockOffMs && Math.abs(t.clockOffMs) > 10 * 60000) add('Phone clock', `was ${escapeHtml(formatGap(t.clockOffMs))} ${t.clockOffMs > 0 ? 'behind' : 'ahead'}`);
    if(t.pending) add('Sync status', 'Not uploaded yet');
    if(t.deleted && t.deletedAtMs) add('Deleted', `${escapeHtml(nameFor(t.deletedBy))} · ${escapeHtml(logDateFormat.format(new Date(t.deletedAtMs)) + ' ' + logTimeFormat.format(new Date(t.deletedAtMs)))}`);
    return rows.join('');
  }

  function setLogSearch(v){
    logSearch = v;
    $('#logSearch').value = v;
    render();
  }
  $('#logSearch').addEventListener('input', ()=> setLogSearch($('#logSearch').value));
  $('#logSearchClear').addEventListener('click', ()=>{ setLogSearch(''); $('#logSearch').focus(); });
  $('#logSearchAllBtn').addEventListener('click', ()=> document.querySelector('#periodTabs button[data-val="all"]').click());

  var logObserver = null;
  function renderLog(){
    logNeedsRender = false;
    if(logObserver){ logObserver.disconnect(); logObserver = null; }
    logRenderedAt = Date.now();
    const clearBtn = LOG_CLEAR_BTN;
    const shareBtn = LOG_SHARE_BTN;
    const logList = $('#logList');
    const allLogFiltered = getFilteredForLog();
    // Changing the period/provider filter starts the list over at the first page.
    const filterKey = `${state.period}|${state.providerFilter}|${state.loggedByFilter}|${state.customStart}|${state.customEnd}|${logSearch}`;
    if(filterKey !== lastLogFilterKey){ lastLogFilterKey = filterKey; logLimit = LOG_PAGE_SIZE; }
    const logFiltered = allLogFiltered.slice(0, logLimit);
    logList.innerHTML = '';
    const searching = !!logSearch.trim();
    $('#logSearchAllBtn').style.display = searching && state.period !== 'all' ? '' : 'none';
    $('#logSearchClear').style.display = logSearch ? '' : 'none';

    if(logFiltered.length === 0){
      $('#emptyState').textContent = searching ? `Nothing matches "${logSearch.trim()}" for this filter.` : txTodayReady ? 'No transactions yet for this filter.' : 'Loading…';
      $('#emptyState').style.display = 'block';
      clearBtn.style.display = 'none';
      shareBtn.style.display = 'none';
    } else {
      $('#emptyState').style.display = 'none';
      let lastDayKey = null;
      let dayGroup = null;
      let firstGroup = true;
      logFiltered.forEach(t=>{
        const d = new Date(t.date);
        const dayKey = d.toDateString();
        if(dayKey !== lastDayKey){
          lastDayKey = dayKey;
          const sep = document.createElement('div');
          sep.className = 'log-date-sep';
          sep.textContent = dateSeparatorLabel(d);

          if(firstGroup){
            firstGroup = false;
            const sepRow = document.createElement('div');
            sepRow.className = 'log-date-sep-row';
            sepRow.appendChild(sep);
            // Shares the same report as Performance Overview (current period and filters).
            // Both act on the whole list, not the search, so they're put away while searching.
            shareBtn.style.display = searching ? 'none' : 'block';
            sepRow.appendChild(shareBtn);
            clearBtn.style.display = searching ? 'none' : 'block';
            sepRow.appendChild(clearBtn);
            logList.appendChild(sepRow);
          } else {
            logList.appendChild(sep);
          }

          dayGroup = document.createElement('div');
          dayGroup.className = 'log-day-group';
          logList.appendChild(dayGroup);
        }

        const item = document.createElement('div');
        item.className = 'log-item term-c' + (t.deleted ? ' deleted' : '');
        item.style.cssText = termStyle(t.provider);
        const dateStr = logDateFormat.format(d) + ' · ' + logTimeFormat.format(d);
        const detailId = 'log-detail-' + String(t.id).replace(/[^a-zA-Z0-9_-]/g, '-');
        const expanded = expandedLogIds.has(String(t.id));
        const isCombo = t.type === 'WithdrawTransfer' || t.type === 'WithdrawBill';
        const isCredit = t.type === 'Withdrawal';
        const iconClass = isCombo ? 'combo' : (isCredit ? 'in' : 'out');
        const iconSvg = isCombo ? (arrowDownSvg + arrowUpSvg) : (isCredit ? arrowDownSvg : arrowUpSvg);
        // Everyone on the team sees each entry's profit (or loss); the cost line stays owner-only.
        const profitBlock = `<div class="profit-label">${t.netProfit<0?'loss':'profit'}</div><div class="profit ${t.netProfit<0?'neg':''}">${fmt(t.netProfit)}</div>`;
        const isSameBankTitle = (t.type === 'WithdrawTransfer' || t.type === 'Transfer') && t.manualFee;
        const providerColorClass = 'samebank-term';
        const typeClass = isSameBankTitle ? providerColorClass : (t.type === 'Withdrawal' ? 'flow-in' : (t.type === 'Transfer' || t.type === 'Bill') ? 'flow-out' : '');
        const ownEntry = t.loggedBy === (currentUser && currentUser.uid);
        const isDeletable = canDeleteTx(t);
        const deleteControl = t.deleted
          ? (role === 'owner' ? `<button class="restore" data-id="${t.id}">restore</button>` : '')
          : (role === 'staff' && !ownEntry) ? ''
          : isDeletable
            ? (isDeleteArmed(t.id) ? `<button class="del armed" data-id="${t.id}">tap again to delete</button>` : `<button class="del" data-id="${t.id}">delete</button>`)
            : ''; // once its time is up the delete link just goes
        const bylineParts = [];
        // Records uploaded from a phone's old local history don't say who logged them;
        // everything logged since the switch does.
        if(t.loggedBy && !t.imported) bylineParts.push('<span class="byline-name">by: ' + escapeHtml(nameFor(t.loggedBy, t.loggedByName)) + (t.loggedBy === ownerId() ? '' : wasTraineeAt(t.loggedBy, Date.parse(t.date)) ? ' (TRAINEE STAFF)' : ' (STAFF)') + '</span>');
        // Logged offline and uploaded later: show when Firebase actually received it.
        if(!t.imported && t.offline && t.createdAtMs && !t.pending) bylineParts.push('logged offline · uploaded ' + logDateFormat.format(new Date(t.createdAtMs)) + ' ' + logTimeFormat.format(new Date(t.createdAtMs)));
        // Logged online but the phone's clock disagreed with Firebase's: the time shown is
        // Firebase's; flag the difference so it's visible.
        else if(t.clockOffMs && Math.abs(t.clockOffMs) > 10 * 60000) bylineParts.push(`⚠ phone clock was ${formatGap(t.clockOffMs)} ${t.clockOffMs > 0 ? 'behind' : 'ahead'}`);
        if(t.pending) bylineParts.push('⏳ not uploaded yet');
        const byline = bylineParts.length ? `<div class="byline">${bylineParts.join(' · ')}</div>` : '';
        const deletedNote = t.deleted
          ? `<div class="deleted-note">Deleted by ${escapeHtml(nameFor(t.deletedBy))}${t.deletedAtMs ? ' · ' + logDateFormat.format(new Date(t.deletedAtMs)) + ' ' + logTimeFormat.format(new Date(t.deletedAtMs)) : ''}</div>`
          : '';
        item.innerHTML = `
          <button class="log-main" type="button" aria-expanded="${expanded}" aria-controls="${detailId}">
            <span class="log-icon ${iconClass}">${iconSvg}</span>
            <div class="log-left">
              <span class="badge">${providerDisplay(t.provider)}</span>
              <span class="type ${typeClass}">${typeLabel(t)}</span>
              ${sameBankSubLabel(t) ? `<span class="samebank-sublabel ${providerColorClass}">${sameBankSubLabel(t)}</span>` : ''}
              <span class="date">${dateStr}</span>
              ${byline}
              ${deletedNote}
              <span class="amountline">${comboAmountLine(t, null, true)}. <span style="white-space:nowrap;"><span style="color: var(--loss);">cost -${fmt(t.providerFee)}.</span> <span style="color: var(--profit);">→ charged <span class="fig">${fmt(t.customerFee)}</span>.</span></span></span>
            </div>
            <div class="log-right">${profitBlock}</div>
            <span class="log-expand-mark" aria-hidden="true">⌄</span>
          </button>
          <div class="log-right">
            ${deleteControl}
          </div>
          <div class="log-details" id="${detailId}"${expanded ? '' : ' hidden'}><div class="log-detail-grid">${logDetailMarkup(t, dateStr)}</div></div>
        `;
        item.querySelector('.log-main').addEventListener('click', e=>{
          const isExpanded = e.currentTarget.getAttribute('aria-expanded') === 'true';
          const nextExpanded = !isExpanded;
          e.currentTarget.setAttribute('aria-expanded', String(nextExpanded));
          item.querySelector('.log-details').hidden = !nextExpanded;
          if(nextExpanded) expandedLogIds.add(String(t.id)); else expandedLogIds.delete(String(t.id));
        });
        dayGroup.appendChild(item);
      });
      // Older entries load by themselves as you scroll near the end of the log.
      const remaining = allLogFiltered.length - logFiltered.length;
      if(remaining > 0){
        const more = document.createElement('button');
        more.className = 'log-more log-sentinel';
        more.type = 'button';
        more.textContent = `Loading ${remaining} older…`;
        const loadMore = ()=>{
          if(logObserver) logObserver.disconnect();
          const box = $('#logContent'), keep = box.scrollTop;
          logLimit += LOG_PAGE_SIZE; renderLog();
          box.scrollTop = keep; // stay where you were while the next ones appear below
        };
        more.addEventListener('click', loadMore);
        logList.appendChild(more);
        if('IntersectionObserver' in window){
          logObserver = new IntersectionObserver(entries=>{ if(entries.some(e => e.isIntersecting)) loadMore(); },
            { root: $('#logContent'), rootMargin: '0px 0px 400px 0px' });
          logObserver.observe(more);
        }
      }
      logList.querySelectorAll('.del').forEach(btn=>{
        btn.addEventListener('click', ()=> tapDelete(btn));
      });
      logList.querySelectorAll('.restore').forEach(btn=>{
        btn.addEventListener('click', ()=> cloudRestore(btn.dataset.id));
      });
    }
  }

  function buildPdfDoc(){
    if(typeof window.jspdf === 'undefined'){
      return null;
    }

    // Yellow is too pale on paper, so those are printed in their darker shade.
    function providerColor(p){ const t = TERMS[p] || TERMS.Moniepoint, hex = t.text ? t.day : t.color; return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); }
    function drawSegments(doc, x, y, segments){
      let cx = x;
      segments.forEach(seg=>{
        doc.setTextColor(seg.color[0], seg.color[1], seg.color[2]);
        doc.text(seg.text, cx, y);
        cx += doc.getTextWidth(seg.text);
      });
      return cx;
    }
    function colorizeLabel(label, baseColor){
      const segments = [];
      const regex = new RegExp(`(${PROVIDERS.map(providerDisplay).join('|')})`, 'g');
      let lastIndex = 0, match;
      while((match = regex.exec(label)) !== null){
        if(match.index > lastIndex) segments.push({ text: label.slice(lastIndex, match.index), color: baseColor });
        segments.push({ text: match[0], color: providerColor(PROVIDERS.find(p => providerDisplay(p) === match[0])) });
        lastIndex = match.index + match[0].length;
      }
      if(lastIndex < label.length) segments.push({ text: label.slice(lastIndex), color: baseColor });
      return segments;
    }

    const filtered = getFiltered().slice().sort((a,b)=> new Date(a.date) - new Date(b.date));
    let sumCustomer=0, sumBase=0, sumVat=0, sumStamp=0, sumAutosave=0, sumNet=0;
    filtered.forEach(t=>{
      sumCustomer += t.customerFee;
      sumBase += t.baseFee;
      sumVat += (t.vatAmt||0);
      sumStamp += (t.stampAmt||0);
      sumAutosave += (t.autosaveAmt||0);
      sumNet += t.netProfit;
    });

    const periodLabels = { today: 'Today', week: 'This Week', month: 'This Month', all: 'All Time', custom: customRangeLabel() };
    const periodLabel = periodLabels[state.period] || 'Today';
    const providerLabel = state.providerFilter === 'All' ? usedNames(filtered, ' + ', 'All terminals') : providerDisplay(state.providerFilter);
    const now = new Date();

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const marginX = 40;
    let y = 50;

    doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
    doc.text('Ledger — Daily Report', marginX, y);
    y += 22;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    // Whose entries this report covers: the person picked in the Filter, or everyone.
    const reportPerson = state.loggedByFilter !== 'All' ? state.loggedByFilter : null;
    const personLabel = reportPerson ? ` · by ${nameFor(reportPerson)}` : '';
    const headerLabel = `${periodLabel} · ${providerLabel}${personLabel} · generated ${now.toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric'})} ${now.toLocaleTimeString('en-NG',{hour:'numeric',minute:'2-digit',hour12:true})}`;
    drawSegments(doc, marginX, y, colorizeLabel(headerLabel, [90,90,90]));
    y += 26;

    doc.setDrawColor(220); doc.line(marginX, y, pageW - marginX, y);
    y += 22;

    const summaryRows = [
      ['VAT', '-' + fmtPdf(sumVat)],
      ['Stamp duty', '-' + fmtPdf(sumStamp)],
      [usedNames(filtered, '/', 'Terminal') + ' fee', '-' + fmtPdf(sumBase)]
    ];
    if(sumAutosave > 0) summaryRows.push([forStaff('Auto-save') + ' (Moniepoint)', '-' + fmtPdf(sumAutosave)]);
    summaryRows.push(['Customer fees collected', fmtPdf(sumCustomer)]);

    doc.setFontSize(11);
    summaryRows.forEach(([label, val])=>{
      doc.setFont('helvetica','normal');
      drawSegments(doc, marginX, y, colorizeLabel(label, [30,30,30]));
      doc.setFont('helvetica','bold'); doc.setTextColor(30);
      doc.text(val, pageW - marginX, y, { align: 'right' });
      y += 18;
    });

    y += 6;
    doc.setDrawColor(220); doc.line(marginX, y, pageW - marginX, y);
    y += 24;

    doc.setFont('helvetica','bold'); doc.setFontSize(14);
    doc.text('NET PROFIT', marginX, y);
    doc.setFontSize(16);
    doc.text(fmtPdf(sumNet), pageW - marginX, y, { align: 'right' });
    y += 14;
    doc.setFont('helvetica','normal'); doc.setFontSize(9); doc.setTextColor(120);
    doc.text(`${filtered.length} transaction${filtered.length===1?'':'s'}`, marginX, y);
    y += 30;

    // Daily Breakdown — only meaningful when the filtered range spans more than one day
    const dayGroups = new Map();
    filtered.forEach(t=>{
      const dayKey = new Date(t.date).toDateString();
      if(!dayGroups.has(dayKey)) dayGroups.set(dayKey, { net: 0, count: 0, date: new Date(t.date) });
      const g = dayGroups.get(dayKey);
      g.net += t.netProfit;
      g.count += 1;
    });
    if(dayGroups.size > 1){
      if(y > pageH - 80){ doc.addPage(); y = 50; }
      doc.setFont('helvetica','bold'); doc.setFontSize(12); doc.setTextColor(30);
      doc.text('Daily Breakdown', marginX, y);
      y += 18;
      Array.from(dayGroups.values()).forEach(g=>{
        if(y > pageH - 30){ doc.addPage(); y = 50; }
        doc.setFont('helvetica','normal'); doc.setFontSize(10); doc.setTextColor(60);
        const dayLabel = g.date.toLocaleDateString('en-NG', { weekday:'short', day:'numeric', month:'short', year:'numeric' });
        doc.text(`${dayLabel}  ·  ${g.count} transaction${g.count===1?'':'s'}`, marginX, y);
        doc.setFont('helvetica','bold');
        doc.setTextColor(g.net < 0 ? 200 : 20, g.net < 0 ? 40 : 120, g.net < 0 ? 40 : 60);
        doc.text(fmtPdf(g.net), pageW - marginX, y, { align: 'right' });
        y += 16;
      });
      y += 16;
      doc.setDrawColor(220); doc.line(marginX, y - 8, pageW - marginX, y - 8);
    }

    doc.setFont('helvetica','bold'); doc.setFontSize(12); doc.setTextColor(30);
    doc.text('Transaction Log', marginX, y);
    y += 20;

    const maxTextWidth = pageW - marginX * 2;
    filtered.forEach((t, idx)=>{
      const d = new Date(t.date);
      const timeStr = d.toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric'}) + ' ' + d.toLocaleTimeString('en-NG',{hour:'numeric',minute:'2-digit',hour12:true});
      const providerText = providerDisplay(t.provider);
      const rowProviderColor = providerColor(t.provider);

      // Pre-compute wrapped text for lines 2 & 3 so overlong entries (many transfer legs,
      // long fee breakdowns) wrap onto extra lines instead of running off the page edge.
      // The "cost ... -> charged ..." segment is built and measured separately and only
      // appended to the last wrapped line if it actually fits — otherwise it starts its
      // own line — so it stays together as one unit instead of splitting mid-phrase
      // (jsPDF has no CSS-style `nowrap`, so this has to be done by hand).
      const amountPart = comboAmountLine(t, fmtPdf);
      const chargedConnector = hasLeftoverHandling(t) ? '.' : '';
      const descPart = `${timeStr} · ${amountPart}${chargedConnector}`;
      const costChargedPart = `cost -${fmtPdf(t.providerFee)}. -> charged ${fmtPdf(t.customerFee)}.`;
      doc.setFont('helvetica','normal'); doc.setFontSize(9);
      const descLines = doc.splitTextToSize(descPart, maxTextWidth);
      const lastDescLine = descLines[descLines.length - 1];
      const combinedLastLine = lastDescLine + ' ' + costChargedPart;
      let line2Lines;
      if(doc.getTextWidth(combinedLastLine) <= maxTextWidth){
        line2Lines = descLines.slice(0, -1).concat([combinedLastLine]);
      } else {
        line2Lines = descLines.concat(doc.splitTextToSize(costChargedPart, maxTextWidth));
      }

      let feeLine = t.manualFee ? `fee ${fmtPdf(t.baseFee)} (manual)` : `fee ${fmtPdf(t.baseFee)}`;
      feeLine += ` + VAT ${fmtPdf(t.vatAmt)} + stamp ${fmtPdf(t.stampAmt)}`;
      if(t.autosaveAmt) feeLine += ` + ${autoName('autosave')} ${fmtPdf(t.autosaveAmt)}`;
      doc.setFontSize(8.5);
      const line3Lines = doc.splitTextToSize(feeLine, maxTextWidth);

      const estRowHeight = 13 + 12 + (line2Lines.length * 11) + (line3Lines.length * 10) + 20;
      if(y > pageH - estRowHeight){
        doc.addPage();
        y = 50;
      }

      // Line 1: provider (brand color) on the left, net profit bold on the right
      doc.setFont('helvetica','bold'); doc.setFontSize(10.5);
      doc.setTextColor(rowProviderColor[0], rowProviderColor[1], rowProviderColor[2]);
      doc.text(providerText, marginX, y);
      doc.setTextColor(t.netProfit < 0 ? 200 : 20, t.netProfit < 0 ? 40 : 120, t.netProfit < 0 ? 40 : 60);
      doc.text(fmtPdf(t.netProfit), pageW - marginX, y, { align: 'right' });
      y += 12;

      // Line 1.5: transaction type, directly under the provider name
      doc.setFont('helvetica','bold'); doc.setFontSize(9.5); doc.setTextColor(30);
      doc.text(typeLabel(t) + (t.loggedBy && !t.imported ? '  ·  by ' + nameFor(t.loggedBy, t.loggedByName) : ''), marginX, y);
      y += 13;

      // Line 2: time, amount, and what was charged to the customer (wrapped)
      doc.setFont('helvetica','normal'); doc.setFontSize(9); doc.setTextColor(110);
      line2Lines.forEach(line=>{
        doc.text(line, marginX, y);
        y += 11;
      });

      // Line 3: the fee breakdown (wrapped)
      doc.setFontSize(8.5); doc.setTextColor(140);
      line3Lines.forEach(line=>{
        doc.text(line, marginX, y);
        y += 10;
      });

      if(idx < filtered.length - 1){
        doc.setDrawColor(235);
        doc.line(marginX, y, pageW - marginX, y);
      }
      y += 10;
    });

    const fileName = `ledger-${periodLabel.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')}-${now.toISOString().slice(0,10)}.pdf`;
    return { doc, fileName, periodLabel, sumNet };
  }

  async function downloadPdf(){
    const pdfBtn = $('#downloadPdfBtn');
    const pdfStatus = $('#pdfStatus');
    if(typeof window.jspdf === 'undefined'){
      pdfStatus.textContent = 'The PDF tool didn\'t load. Check your connection and try again.';
      return;
    }
    pdfBtn.disabled = true;
    const originalBtnLabel = pdfBtn.innerHTML;
    pdfBtn.textContent = 'Building…';
    try{
      const built = buildPdfDoc();
      if(!built){
        pdfStatus.textContent = 'The PDF tool didn\'t load. Check your connection and try again.';
        return;
      }
      built.doc.save(built.fileName);
      logActivity('export', 'PDF · ' + built.periodLabel);
      pdfStatus.textContent = 'PDF downloaded.';
      setTimeout(()=>{ pdfStatus.textContent = ''; }, 4000);
    } finally {
      pdfBtn.disabled = false;
      pdfBtn.innerHTML = originalBtnLabel;
    }
  }

  async function sharePdf(pdfBtn = $('#sharePdfBtn'), pdfStatus = $('#pdfStatus')){
    if(typeof window.jspdf === 'undefined'){
      pdfStatus.textContent = 'The PDF tool didn\'t load. Check your connection and try again.';
      return;
    }
    pdfBtn.disabled = true;
    const originalBtnLabel = pdfBtn.innerHTML;
    pdfBtn.textContent = 'Building…';
    try{
      const built = buildPdfDoc();
      if(!built){
        pdfStatus.textContent = 'The PDF tool didn\'t load. Check your connection and try again.';
        return;
      }
      const { doc, fileName, periodLabel, sumNet } = built;
      const blob = doc.output('blob');
      let shared = false;
      try{
        if(navigator.canShare && navigator.share){
          const file = new File([blob], fileName, { type: 'application/pdf' });
          if(navigator.canShare({ files: [file] })){
            await navigator.share({ files: [file], title: 'Ledger Daily Report', text: `${periodLabel} report — Net profit ${fmt(sumNet)}` });
            shared = true;
          }
        }
      }catch(e){ /* user cancelled or share unsupported — fall through to download */ }

      logActivity('export', 'PDF · ' + periodLabel);
      if(!shared){
        doc.save(fileName);
        pdfStatus.textContent = 'Sharing isn\'t available on this device, so the PDF was downloaded instead.';
        setTimeout(()=>{ pdfStatus.textContent = ''; }, 4000);
      }
    } finally {
      pdfBtn.disabled = false;
      pdfBtn.innerHTML = originalBtnLabel;
    }
  }

  // ---------- Spreadsheet export (owner) ----------
  // CSV with a UTF-8 marker so Excel shows ₦ and names correctly. Amounts are plain numbers
  // so they can be added up in the spreadsheet.
  const csvDate = new Intl.DateTimeFormat('en-CA', { year:'numeric', month:'2-digit', day:'2-digit' });
  const csvTime = new Intl.DateTimeFormat('en-GB', { hour:'2-digit', minute:'2-digit', hour12:false });
  function csvCell(v){
    if(v === null || v === undefined) return '';
    const str = String(v);
    return /[",\n\r]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
  }
  // Columns a salesperson's spreadsheet leaves out (auto-save and the total cost are owner-only;
  // their report never includes deleted entries).
  const STAFF_HIDDEN_CSV = ['Auto-save', 'Total cost', 'Deleted', 'Deleted by'];
  function transactionsToCsv(list, forStaff){
    const head = ['Date','Time','Provider','Type','Logged by','Amount','Transfers sent','Cash brought in','Bills paid','Bill amount','Cash given to customer','Kept as service fee','Service fee charged','Machine fee','VAT','Stamp duty','Auto-save','Total cost','Net profit','Deleted','Deleted by','Logged offline','Entry ID'];
    const rows = list.map(t=>{
      const d = new Date(t.date);
      const sent = Array.isArray(t.transferAmounts) ? t.transferAmounts.reduce((a,b)=>a+b, 0) : '';
      const bills = t.type === 'Bill' ? [{ biller: t.biller, amount: t.amount }] : (Array.isArray(t.billPayments) ? t.billPayments : []);
      return [csvDate.format(d), csvTime.format(d), providerDisplay(t.provider), typeLabel(t),
        t.imported ? '' : nameFor(t.loggedBy, t.loggedByName),
        t.amount, sent, t.cashAmount || '',
        bills.map(b=> b.biller + ' ' + b.amount).join('; '), bills.reduce((a,b)=>a+(b.amount||0), 0) || '',
        t.cashGivenAmount || '', t.keptFeeAmount || '', t.customerFee, t.baseFee, t.vatAmt || 0, t.stampAmt || 0, t.autosaveAmt || 0,
        t.providerFee, t.netProfit, t.deleted ? 'yes' : '', t.deleted ? nameFor(t.deletedBy) : '', t.offline ? 'yes' : '', t.id];
    });
    const keep = head.map(h => !forStaff || !STAFF_HIDDEN_CSV.includes(h));
    const line = cells => cells.filter((_, i) => keep[i]).map(csvCell).join(',');
    return '\ufeff' + [line(head)].concat(rows.map(line)).join('\r\n');
  }
  function downloadText(text, fileName, type){
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=> URL.revokeObjectURL(a.href), 2000);
  }
  function fileSlug(text){ return (text || 'ledger').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'ledger'; }
  $('#csvBtn').addEventListener('click', ()=>{
    const list = getFiltered().slice().sort((a,b)=> a.date < b.date ? -1 : 1);
    const periodLabels = { today:'today', week:'this-week', month:'this-month', all:'all-time', custom:'custom' };
    const who = state.loggedByFilter !== 'All' ? '-' + fileSlug(nameFor(state.loggedByFilter)) : '';
    downloadText(transactionsToCsv(list, role === 'staff'), `${fileSlug(bizName)}${who}-${periodLabels[state.period] || 'report'}-${dayKey(new Date())}.csv`, 'text/csv;charset=utf-8');
    logActivity('export', `Spreadsheet · ${list.length} transaction${list.length === 1 ? '' : 's'}`);
    $('#pdfStatus').textContent = `Spreadsheet downloaded (${list.length} transaction${list.length === 1 ? '' : 's'}).`;
    setTimeout(()=>{ $('#pdfStatus').textContent = ''; }, 4000);
  });
  $('#backupBtn').addEventListener('click', async ()=>{
    if(!fb || role !== 'owner') return;
    const st = $('#backupStatus'); const btn = $('#backupBtn');
    btn.disabled = true; st.className = 'status'; st.textContent = 'Gathering every transaction…';
    try{
      if(olderState !== 'loaded') await loadOlderTransactions();
      if(olderState !== 'loaded') throw new Error('older transactions could not be loaded');
      const list = transactions.slice().sort((a,b)=> a.date < b.date ? -1 : 1);
      downloadText(transactionsToCsv(list), `${fileSlug(bizName)}-full-backup-${dayKey(new Date())}.csv`, 'text/csv;charset=utf-8');
      logActivity('export', `Full backup · ${list.length} transactions`);
      st.className = 'status deepgreen'; st.textContent = `Backup downloaded ✓ ${list.length} transactions.`;
    }catch(err){
      st.className = 'status error'; st.textContent = 'Backup failed — check your internet connection and try again.';
    }finally{ btn.disabled = false; }
  });

  $('#downloadPdfBtn').addEventListener('click', downloadPdf);
  $('#sharePdfBtn').addEventListener('click', ()=> sharePdf());
  $('#logSharePdfBtn').addEventListener('click', ()=> sharePdf($('#logSharePdfBtn'), $('#logPdfStatus')));

  let lastKnownDate = new Date().toDateString();
  setInterval(()=>{
    const nowDate = new Date().toDateString();
    if(nowDate !== lastKnownDate){
      lastKnownDate = nowDate;
      $('#todayLabel').textContent = new Date().toLocaleDateString('en-NG', { weekday:'short', day:'numeric', month:'short', year:'numeric' });
    }
    // Re-render periodically so the delete lock on log entries takes effect
    // even if the user hasn't interacted with the app since logging a transaction.
    render();
  }, 30000);

  async function loadCalcState(){
    try{
      const s = await store.get('calcState');
      if(s && s.value){
        const parsed = JSON.parse(s.value);
        if(parsed && Array.isArray(parsed.tokens) && typeof parsed.display === 'string' && parsed.display !== 'Error'){
          calcState = parsed;
        }
      }
    }catch(e){}
    try{
      const h = await store.get('calcHistory');
      if(h && h.value){
        const parsed = JSON.parse(h.value);
        if(Array.isArray(parsed)) calcHistory = parsed;
        // Answers saved before × and ÷ came first were worked out left to right: redo them.
        calcHistory.forEach(item => {
          if(!Array.isArray(item.tokens) || item.tokens.length < 3) return;
          const r = calcEvaluateSequence(item.tokens);
          item.result = (r === null || !isFinite(r)) ? 'Error' : calcFormatNumber(calcNumberToString(r));
        });
      }
    }catch(e){}
    calcRenderDisplay();
    renderCalcHistory();
  }

  // ---------- Firebase: sign-in, roles, live sync ----------
  // Every transaction is saved to Firestore, tagged with who logged it. The owner sees
  // and the salesperson both see the shop's entries live, but only the owner sees costs,
  // per-entry profit and Settings, and a salesperson can only delete their own. Writes
  // made offline wait on the phone and upload by themselves when the connection returns.
  // Who may read/write what is enforced by the Firestore security rules (firestore.rules),
  // not just by this page. These config values are public identifiers, not secrets.
  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyA5ZVSiUTvfSamlj6UKdOgSglN8TdcodkI',
    authDomain: 'ledger-3c7f0.firebaseapp.com',
    projectId: 'ledger-3c7f0',
    storageBucket: 'ledger-3c7f0.firebasestorage.app',
    messagingSenderId: '185353398694',
    appId: '1:185353398694:web:aa6f147856d3a5dba5c767'
  };
  // Installable app that opens without internet (see sw.js).
  if('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')){
    window.addEventListener('load', ()=>{ navigator.serviceWorker.register('sw.js').catch(()=>{}); });
  }

  // ---------- Staying up to date ----------
  // A tab left open keeps the version it started with. On coming back to Ledger, and every 10
  // minutes while it's open, it asks for the newest one (sw.js saves it first) and refreshes itself
  // when nobody is in the middle of something. A refresh comes back to the same page.
  const RUNNING = [...document.querySelectorAll('script[src*="app.js?v="], link[href*="app.css?v="]')].map(e => e.src || e.href);
  const typedIn = new Set(); // boxes typed in since the page opened
  let touchedAt = 0, askedAt = 0, asking = false, newerWaiting = null;
  ['pointerdown', 'keydown', 'wheel', 'touchmove'].forEach(ev => window.addEventListener(ev, ()=>{ touchedAt = Date.now(); }, { passive: true, capture: true }));
  document.addEventListener('input', e =>{ touchedAt = Date.now(); typedIn.add(e.target.closest('#countFields') ? 'report' : e.target); }, true);
  function midway(){
    const at = document.activeElement, shown = e => !!(e && e.offsetParent);
    if(Date.now() - touchedAt < 3000 || (at && at.matches('input:not([type=checkbox]), textarea, select'))) return true;
    if(!shown($('#countFields'))) typedIn.delete('report');
    for(const e of typedIn) if(e !== 'report' && !(e.isConnected && /^(text|tel|email|password|number|textarea)$/.test(e.type) && e.value)) typedIn.delete(e);
    // (A box on the main screen counts even when its card is closed; one in Settings or for signing in, only while it's open. Picking a date isn't typing.)
    if([...typedIn].some(e => e === 'report' || shown(e) || (e.closest('#appWrap') && !e.closest('#sideDrawer')))) return true;
    if(pendingEditId || pendingPartId || countEditing || moveTicked.size || pendingUploads) return true;
    return [...document.querySelectorAll('[id$="Status"], button')].some(e => /…$/.test(e.textContent.trim()) && shown(e)); // "Saving…"
  }
  function refreshWhenFree(){
    if(!newerWaiting || document.hidden) return;
    if(midway()) return void setTimeout(refreshWhenFree, 1500);
    // Once for each version, so a connection that keeps answering with the old page can't loop.
    try{
      if(sessionStorage.getItem(LS_PREFIX + 'updatedTo') === newerWaiting) return;
      sessionStorage.setItem(LS_PREFIX + 'updatedTo', newerWaiting);
    }catch(e){ return; }
    location.reload();
  }
  async function askForNewer(){
    const sw = 'serviceWorker' in navigator && navigator.serviceWorker.controller;
    if(!sw || document.hidden || asking || newerWaiting || Date.now() - askedAt < 15000 || RUNNING.length !== 2) return;
    asking = true; askedAt = Date.now();
    const files = await new Promise(done =>{
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = e => done(e.data); setTimeout(done, 60000, null);
      sw.postMessage('newest', [port2]);
    });
    asking = false;
    if(!files || files.length !== 2 || files.every(f => RUNNING.includes(f))) return;
    newerWaiting = files.join(' ');
    refreshWhenFree();
  }
  document.addEventListener('visibilitychange', ()=>{ if(document.hidden) return; if(newerWaiting) refreshWhenFree(); else askForNewer(); });
  setInterval(askForNewer, 600000);

  const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/13.1.0/';
  // Every business lives under businesses/{owner's UID}: its transactions, settings and
  // staff are subcollections there, and users/{uid} tells a salesperson's login which
  // business they belong to. The rules keep each business's data to its own members.
  // LEGACY_OWNER_UID is the original single-business owner, whose data still sits in the
  // old top-level collections; it's moved into their business the first time they sign in.
  const LEGACY_OWNER_UID = '0xxeZTLlaAeTzTgpezc58hwDxXp2';
  // The platform admin: can list every business and suspend or restore one. Must match
  // isAdmin() in firestore.rules.
  const PLATFORM_ADMIN_UID = '0xxeZTLlaAeTzTgpezc58hwDxXp2';
  // Bump when terms.html / privacy.html change materially; stored with each acceptance.
  const TERMS_VERSION = '2026-10-27';
  // Salespeople can have a username instead of an email. Firebase logins need an email, so a
  // username is stored as username@STAFF_LOGIN_DOMAIN (this project's own Firebase domain,
  // which receives no mail). Anything typed with an "@" is used as a normal email.
  const STAFF_LOGIN_DOMAIN = 'ledger-3c7f0.firebaseapp.com';
  const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
  let ownerUsername = '';  // the business owner's own username, as they typed it (businesses/{id}.ownerUsername);
                           // usernames/{name} is always in small letters, so two people can't differ only by capitals
  let bizMeta = {};        // the business document (name, owner details and when each was last changed)
  // Returns why a username can't be used by this owner, or '' if it's free (or already theirs).
  async function ownerUsernameProblem(typed){
    const u = typed.toLowerCase();
    if(!USERNAME_RE.test(u)) return 'Usernames are 3–30 letters, numbers, dots, dashes or underscores, starting with a letter or number.';
    const snap = await fb.getDoc(fb.doc(fb.db, 'usernames', u));
    if(snap.exists() && !(currentUser && snap.data().businessId === currentUser.uid && snap.data().email === currentUser.email)) return `The username "${u}" is already taken. Choose a different one.`;
    return '';
  }
  // Gives the signed-in owner a username (or removes theirs when u is empty), releasing the old one.
  async function saveOwnerUsername(u){
    const batch = fb.writeBatch(fb.db), name = u.toLowerCase(), old = ownerUsername.toLowerCase();
    if(name) batch.set(fb.doc(fb.db, 'usernames', name), { email: currentUser.email, businessId: currentUser.uid });
    if(old && old !== name) batch.delete(fb.doc(fb.db, 'usernames', old));
    batch.update(fb.doc(fb.db, 'businesses', currentUser.uid), { ownerUsername: u });
    await batch.commit();
    ownerUsername = u;
  }
  function isUsernameLogin(email){ return (email || '').toLowerCase().endsWith('@' + STAFF_LOGIN_DOMAIN); }
  function displayLogin(email){ return isUsernameLogin(email) ? email.split('@')[0] : (email || ''); }
  // usernames/{name} → { email, businessId }: lets a username sign in to whichever login it
  // belongs to (a real email, or username@STAFF_LOGIN_DOMAIN). It can be read by exact name
  // before signing in, but never listed; only the business that created it can change it.
  async function resolveLogin(input){
    const v = (input || '').trim();
    if(v.includes('@')) return v;
    const name = v.toLowerCase();
    try{
      const snap = await fb.getDoc(fb.doc(fb.db, 'usernames', name));
      if(snap.exists() && snap.data().email) return snap.data().email;
    }catch(e){}
    return `${name}@${STAFF_LOGIN_DOMAIN}`;
  }
  const PENDING_MSG = 'Thanks for signing up! Your business account is waiting for approval by the Ledger team. Your ledger will open here by itself as soon as it\'s approved — you can leave this page open.';
  // Phone numbers are stored as digits only, Nigerian numbers in their 0... form (so
  // "+234 803 123 4567" and "0803 123 4567" are the same number); the rules check the format.
  function normalizePhone(raw){
    let d = String(raw || '').replace(/\D/g, '');
    if(/^234\d{10}$/.test(d)) d = '0' + d.slice(3);
    return d;
  }
  const validPhone = d => /^\d{10,15}$/.test(d);
  function formatPhone(raw){
    const d = normalizePhone(raw);
    return /^0\d{10}$/.test(d) ? `${d.slice(0,4)} ${d.slice(4,7)} ${d.slice(7)}` : (raw || '');
  }
  // Removing access (3 months) or suspending (for good) blocks that owner's email and phone
  // from signing up again; blocked/{"e:"+email | "p:"+phone}. Returns the block, if in force.
  const blockKeyEmail = email => 'e:' + String(email || '').trim().toLowerCase();
  const blockKeyPhone = phone => 'p:' + normalizePhone(phone);
  async function activeBlock(key){
    try{
      const snap = await fb.getDoc(fb.doc(fb.db, 'blocked', key));
      if(!snap.exists()) return null;
      const until = snap.data().until;
      if(until && until.toDate && until.toDate() <= new Date()) return null;
      return { until: until && until.toDate ? until.toDate() : null };
    }catch(e){ return null; }
  }
  const longDate = d => new Intl.DateTimeFormat('en-NG', { day:'numeric', month:'long', year:'numeric' }).format(d);
  function blockedSignupMsg(what, block){
    return block.until ? `This ${what} can't be used to create a Ledger account until ${longDate(block.until)}.`
      : `This ${what} can't be used to create a Ledger account.`;
  }
  const DECLINED_MSG = 'Your business account wasn\'t approved, so this ledger can\'t be opened. If you think this is a mistake, contact the Ledger team using the details in the Terms of Use.';
  const BIZ_REMOVED_STAFF_MSG = 'This business\'s access to Ledger has been removed, so its ledger can\'t be opened.';
  const SUSPENDED_MSG = 'This business account has been suspended, so its ledger can\'t be opened. If you think this is a mistake, contact the Ledger team using the details in the Terms of Use.';
  // The owner keeps the last RECENT_DAYS live (enough for Today / This Week / This Month).
  // Older entries are read from this phone's own copy once it has them (see readKept), which
  // keeps daily reads well inside Firebase's free allowance.
  const RECENT_DAYS = 35;

  let fb = null;
  let bizId = null;   // the shop that's open: its owner's UID, or {UID}-2 to -10 for their other shops
  let ownerMeta = {}; // the owner's first shop's document, where their own details and status are kept
  const MAX_SHOPS = 10;
  const ownerOf = b => String(b || '').split('-')[0], ownerId = () => ownerOf(bizId);
  let bizName = '';
  let pendingSignup = null; // { bizName, ownerName } while a new owner's account is being created
  let currentUser = null;
  let role = null; // 'owner' | 'staff'
  let teamNames = {};
  let teamMembers = {}; // uid -> { name, email, active }
  let recentTx = [];
  let txReady = false; // the first load of this business's transactions has arrived
  let olderTx = [];
  let olderState = 'idle'; // 'idle' | 'loading' | 'loaded'
  let txUnsub = null, settingsUnsub = null, teamUnsub = null;
  let pendingUploads = 0;

  function dayKey(d){ return toDateInputValue(d); }
  function bcol(name){ return fb.collection(fb.db, 'businesses', bizId, name); }
  function bdoc(name, id){ return fb.doc(fb.db, 'businesses', bizId, name, id); }
  function staffUids(){
    return Object.keys(teamMembers).filter(uid => uid !== ownerId())
      .sort((a,b) => nameFor(a).localeCompare(nameFor(b)));
  }
  function nameFor(uid, savedName){ return teamNames[uid] || savedName || (uid === ownerId() ? 'OWNER' : 'STAFF'); }
  function recentSinceISO(){
    const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate() - RECENT_DAYS);
    return d.toISOString();
  }
  function needsOlderTransactions(){
    if(state.period === 'all') return true;
    if(state.period !== 'custom') return false;
    if(!state.customStart) return true;
    return new Date(state.customStart + 'T00:00:00').toISOString() < recentSinceISO();
  }

  function docToTx(d){
    const data = d.data({ serverTimestamps: 'estimate' });
    const tx = Object.assign({}, data, { id: d.id });
    tx.createdAtMs = data.createdAt && data.createdAt.toMillis ? data.createdAt.toMillis() : null;
    tx.deletedAtMs = data.deletedAt && data.deletedAt.toMillis ? data.deletedAt.toMillis() : null;
    tx.pending = d.metadata.hasPendingWrites;
    // When it happened: Firebase's own clock for anything logged online, so changing a
    // phone's clock can't move a sale to another day. Entries logged with no internet (and
    // older records brought in from a phone) keep the phone's time, and are marked as such.
    tx.phoneDate = data.date;
    if(!data.imported && !data.offline && tx.createdAtMs && !tx.pending){
      tx.date = new Date(tx.createdAtMs).toISOString();
      tx.clockOffMs = tx.createdAtMs - Date.parse(data.date || '');
    }
    return tx;
  }
  function formatGap(ms){
    const mins = Math.round(Math.abs(ms) / 60000);
    if(mins < 60) return `${mins} min`;
    if(mins >= 1440){ const d = Math.round(mins / 1440); return `${d} day${d === 1 ? '' : 's'}`; }
    const h = Math.floor(mins / 60), m = mins % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  function mergeTransactions(){
    const byId = new Map();
    olderTx.forEach(t => byId.set(t.id, t));
    recentTx.forEach(t => byId.set(t.id, t));
    transactions = Array.from(byId.values()).sort((a,b)=> a.date < b.date ? 1 : (a.date > b.date ? -1 : 0));
    if(role === 'owner' && $('#activityContent').style.display !== 'none') renderActivity();
  }

  // Connection status, always shown: green "Connected" when online, black or white "Offline" when
  // not, and how many entries are still waiting to upload while there are any.
  function updateSyncBadge(){
    const el = $('#syncBadge');
    const online = navigator.onLine && netLive === true && pendingUploads === 0;
    if(pendingUploads > 0) el.textContent = `⏳ ${pendingUploads} to upload`;
    else el.textContent = !navigator.onLine ? 'Offline' : netLive === true ? 'Connected' : netLive === false ? 'Weak internet' : 'Connecting…';
    el.classList.toggle('online', online);
  }
  // A phone can show a signal while nothing gets through. netLive is whether Firebase itself is
  // answering: null while it's being tried, and false once it has had WEAK_MS to answer.
  const WEAK_MS = 8000;
  let netLive = null, netTimer = null;
  const reachable = () => navigator.onLine && netLive !== false;
  function tryNet(){
    clearTimeout(netTimer); netLive = null;
    netTimer = setTimeout(()=>{ if(netLive === null){ netLive = false; updateSyncBadge(); workFromPhone(); } }, WEAK_MS);
    updateSyncBadge();
  }
  // Nothing is getting through: what's saved on this phone is what there is to work with, as when
  // offline, so entries, money owed and reports aren't kept waiting. What arrives later replaces it.
  let cashFromPhone = ()=>{};
  function workFromPhone(){
    if(!role) return;
    txReady = txTodayReady = true;
    render();
    cashFromPhone();
  }
  function noteNet(snap){
    const was = netLive;
    if(!snap.metadata.fromCache){ netLive = true; clearTimeout(netTimer); }
    else if(netLive === true) netLive = false;
    if(netLive !== was) updateSyncBadge();
  }
  window.addEventListener('online', ()=>{ if(txUnsub) tryNet(); else updateSyncBadge(); });
  window.addEventListener('offline', updateSyncBadge);

  // Today's entries are asked for on their own first: on a slow phone the last RECENT_DAYS can
  // take many seconds, and today's are what's needed. The full list then takes over.
  let txTodayReady = false, txTodayLive = false, txTimer = null, txWait = null;
  // ---------- What this phone already has ----------
  // Firebase charges for every entry it sends, so a phone that has the whole ledger doesn't ask for
  // it again. It opens from its own copy and asks only for what's new: the last two days (an entry
  // can be deleted for 24 hours), entries that reached Firebase since last time (createdAt) and
  // older ones the owner restored or moved (changedAt). Anything that changes an older entry must
  // set changedAt, or other phones won't see it until their monthly full load.
  // { newest: the latest createdAt this phone has, older: whether it has the entries before
  // RECENT_DAYS too, fullAt: when it was all last loaded }
  const KEPT_MARGIN = 10 * 60000, KEPT_FOR = 30 * 86400e3;
  const keptKey = (id = bizId) => LS_PREFIX + 'txKept_' + id;
  function readKept(id = bizId){
    if(!fb.keepsCopy) return null;
    try{
      const k = JSON.parse(localStorage.getItem(keptKey(id)));
      return k && k.newest > 0 && Date.now() - k.fullAt < KEPT_FOR ? k : null;
    }catch(e){ return null; }
  }
  // Called once Firebase has confirmed everything on screen.
  let recentSure = false, olderSure = false; // Firebase has confirmed the last RECENT_DAYS, and the entries before them
  function saveKept(){
    if(!fb || !fb.keepsCopy || !bizId || !recentSure) return;
    const was = readKept() || { older: false, fullAt: Date.now(), newest: 0 };
    const newest = transactions.reduce((a, t)=> t.pending || !t.createdAtMs ? a : Math.max(a, t.createdAtMs), 0);
    if(!newest) return;
    const now = JSON.stringify(Object.assign(was, { newest: Math.max(newest, was.newest), older: was.older || olderSure }));
    try{ if(localStorage.getItem(keptKey()) !== now) localStorage.setItem(keptKey(), now); }catch(e){}
  }
  function forgetKept(){ recentSure = olderSure = false; try{ localStorage.removeItem(keptKey()); }catch(e){} }
  // Start again with everything from Firebase, after a bulk copy or when something is missing.
  function reloadAllTransactions(){
    forgetKept();
    olderTx = []; olderState = 'idle'; olderGen++;
    if(txUnsub) startTxListener();
    preloadOlderTransactions();
  }
  // Counting costs almost nothing (one read for every thousand), and shows if this phone's copy
  // has lost something. An answer that doesn't come isn't a mismatch.
  async function sameCount(n, ...parts){
    try{ return (await fb.getCountFromServer(fb.query(bcol('transactions'), ...parts))).data().count === n; }
    catch(e){ return true; }
  }
  // An entry logged while counting looks like a difference, so it's looked at twice.
  async function missingSome(over, which, where){
    for(let i = 0; i < 2; i++){
      const mine = transactions.filter(which);
      if(over() || mine.some(t => t.pending) || await sameCount(mine.length, where, fb.orderBy('date', 'desc'))) return false;
      await new Promise(res => setTimeout(res, 4000));
    }
    return !over();
  }
  // Counted once what's new has arrived, as that can include an older entry that uploaded late.
  async function checkOlder(gen, since){
    const over = ()=> gen !== olderGen;
    for(let i = 0; i < 120 && !recentSure && !over(); i++) await new Promise(res => setTimeout(res, 500));
    if(recentSure && await missingSome(over, t => t.phoneDate < since, fb.where('date', '<', since))) loadOlderTransactions(true);
  }
  function startFromKept(col, run, kept){
    const recent = recentSinceISO(), from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - 1);
    const since = fb.Timestamp.fromMillis(kept.newest - KEPT_MARGIN), stops = [], parts = {}, sure = {};
    let base = [], checked = false;
    txUnsub = ()=>{ run.over = true; clearTimeout(txWait); stops.forEach(f => f()); };
    const show = ()=>{
      const byId = new Map();
      [base, parts.changed, parts.late, parts.live].forEach(list => (list || []).forEach(t => byId.set(t.id, t)));
      recentTx = [...byId.values()];
      pendingUploads = recentTx.filter(t => t.pending).length;
      mergeTransactions();
      updateSyncBadge();
      render();
    };
    const listen = (name, query) => stops.push(fb.onSnapshot(query, { includeMetadataChanges: true }, snap =>{
      if(run.over) return;
      parts[name] = snap.docs.map(docToTx);
      sure[name] = !snap.metadata.fromCache;
      if(name === 'live'){ noteNet(snap); if(sure.live) txTodayLive = true; }
      const all = sure.live && sure.late && sure.changed;
      if(sure.live || !navigator.onLine) txTodayReady = true;
      if(all || !navigator.onLine) txReady = true;
      show();
      if(!all) return;
      recentSure = true; saveKept();
      if(!checked){ checked = true; checkRecent(); }
    }, err =>{ if(!run.over) setStatus(syncErrorMessage(err), 'error'); }));
    const checkRecent = async ()=>{ if(await missingSome(()=> run.over, t => t.phoneDate >= recent, fb.where('date', '>=', recent))) reloadAllTransactions(); };
    fb.getDocsFromCache(fb.query(col, fb.where('date', '>=', recent), fb.orderBy('date', 'desc'))).then(snap =>{
      if(run.over) return;
      base = snap.docs.map(docToTx);
      if(base.length) txTodayReady = true;
      show();
    }, ()=>{}).then(()=>{
      if(run.over) return;
      listen('live', fb.query(col, fb.where('date', '>=', from.toISOString()), fb.orderBy('date', 'desc')));
      listen('late', fb.query(col, fb.where('createdAt', '>=', since), fb.orderBy('createdAt', 'desc')));
      listen('changed', fb.query(col, fb.where('changedAt', '>=', since), fb.orderBy('changedAt', 'desc')));
    });
    txWait = setTimeout(()=>{ txTodayReady = true; render(); txWait = setTimeout(()=>{ txReady = true; render(); }, 20000 - WEAK_MS); }, WEAK_MS);
  }

  function startTxListener(){
    if(txUnsub){ txUnsub(); txUnsub = null; }
    clearTimeout(txTimer);
    tryNet();
    recentSure = false;
    const col = bcol('transactions'), run = {}, kept = readKept();
    if(kept) return startFromKept(col, run, kept);
    let todayUnsub = null, fullUnsub = null, full = false, startedFull = false;
    const stopToday = ()=>{ if(todayUnsub){ todayUnsub(); todayUnsub = null; } };
    txUnsub = ()=>{ run.over = true; clearTimeout(txTimer); clearTimeout(txWait); stopToday(); if(fullUnsub) fullUnsub(); };
    const failed = err => { if(!run.over) setStatus(syncErrorMessage(err), 'error'); };
    const show = snap =>{
      recentTx = snap.docs.map(docToTx);
      pendingUploads = recentTx.filter(t => t.pending).length;
      mergeTransactions();
      updateSyncBadge();
      render();
    };
    // Everyone in the business loads all of its entries: the Transaction Log shows them all,
    // while a salesperson's totals and reports are narrowed to their own on screen.
    const startFull = ()=>{
      if(startedFull || run.over) return;
      startedFull = true;
      fullUnsub = fb.onSnapshot(fb.query(col, fb.where('date', '>=', recentSinceISO()), fb.orderBy('date', 'desc')), { includeMetadataChanges: true }, (snap)=>{
        noteNet(snap);
        // The phone's own copy may still hold only today's: keep waiting for the rest if online.
        if(!full && snap.metadata.fromCache && navigator.onLine && snap.size < recentTx.length) return;
        full = true; stopToday();
        txTodayReady = true;
        if(!snap.metadata.fromCache || !navigator.onLine) txReady = true;
        show(snap);
        if(!snap.metadata.fromCache){ recentSure = true; saveKept(); }
      }, failed);
    };
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    todayUnsub = fb.onSnapshot(fb.query(col, fb.where('date', '>=', midnight.toISOString()), fb.orderBy('date', 'desc')), { includeMetadataChanges: true }, (snap)=>{
      if(full) return;
      noteNet(snap);
      // Nothing saved on this phone yet isn't the same as nothing logged today.
      if(snap.metadata.fromCache && snap.empty && navigator.onLine) return;
      txTodayReady = true;
      const sure = !snap.metadata.fromCache || !navigator.onLine;
      if(sure) txTodayLive = true;
      show(snap);
      if(sure) startFull();
    }, failed);
    txTimer = setTimeout(startFull, 4000);
    // Connected but getting nowhere: show the phone's own copy, then work with it, as when offline.
    txWait = setTimeout(()=>{ txTodayReady = true; render(); txWait = setTimeout(()=>{ txReady = true; render(); }, 20000 - WEAK_MS); }, WEAK_MS);
  }

  function syncErrorMessage(err){
    return 'Sync problem: ' + ((err && err.message) || 'unknown error');
  }

  // Older entries come in batches with a pause between them: Firebase files each batch in
  // the phone's offline copy, and doing thousands at once froze the screen for seconds. The
  // totals fill in as each batch arrives. (A newer start, e.g. after signing out, drops an
  // unfinished load.)
  const OLDER_PAGE = 400;
  let olderGen = 0, olderFailedAt = 0;
  async function loadOlderTransactions(again){
    const gen = ++olderGen, kept = again ? null : readKept();
    olderState = 'loading';
    const mine = !!(kept && kept.older); let confirmed = true; // mine: from this phone's own copy
    if(!again) olderTx = [];
    const since = recentSinceISO();
    let last = null, got = [];
    try{
      for(;;){
        const parts = [fb.where('date', '<', since), fb.orderBy('date', 'desc')];
        if(last) parts.push(fb.startAfter(last));
        parts.push(fb.limit(OLDER_PAGE));
        const snap = await (mine ? fb.getDocsFromCache : fb.getDocs)(fb.query(bcol('transactions'), ...parts));
        if(gen !== olderGen) return;
        if(snap.metadata.fromCache) confirmed = false;
        got = got.concat(snap.docs.map(docToTx));
        if(got.length >= olderTx.length) olderTx = got;
        mergeTransactions();
        render();
        if(snap.docs.length < OLDER_PAGE) break;
        last = snap.docs[snap.docs.length - 1];
        await new Promise(r => setTimeout(r, 40));
        if(gen !== olderGen) return;
      }
      olderTx = got;
      olderState = 'loaded';
      if(mine) checkOlder(gen, since);
      else if(confirmed){ olderSure = true; saveKept(); }
    }catch(err){
      if(gen !== olderGen) return;
      olderState = 'idle'; olderFailedAt = Date.now();
      $('#pdfStatus').textContent = "Couldn't load older transactions — check your connection.";
    }
    mergeTransactions();
    render();
  }
  // Loaded quietly half a minute after the app opens (when online), out of the way of what's on screen, so All Time is usually
  // ready before it's tapped.
  function preloadOlderTransactions(){
    const gen = olderGen;
    setTimeout(()=>{
      const go = ()=>{ if(gen === olderGen && fb && role && olderState === 'idle' && navigator.onLine) loadOlderTransactions(); };
      if(window.requestIdleCallback) requestIdleCallback(go, { timeout: 4000 }); else go();
    }, 30000);
  }

  function startSettingsListener(){
    settingsListenerRun++; settingsSaving = 0; settingsNoted = null; terminalDrafts = {}; loanDraft = false; capitalDraft = takeWhenSet = addWhenSet = false; $('#addMoneyOn').checked = true;
    settingsUnsub = fb.onSnapshot(bdoc('settings', 'shop'), (snap)=>{
      if(snap.metadata.hasPendingWrites || settingsSaving > 0) return; // our own edit echoing back
      if(!snap.exists()){
        // First run: publish the owner's current rates so the salesperson's phone uses them,
        // with the terminal they chose when signing up.
        if(role === 'owner' && Array.isArray(bizMeta.providers)){ applyParsedSettings({ providers: bizMeta.providers }); populateSettingsUI(); }
        if(role === 'owner' && !snap.metadata.fromCache) saveSettings();
        return;
      }
      try{
        const json = snap.data().json;
        applyParsedSettings(JSON.parse(json));
        store.set(settingsCacheKey(), json);
      }catch(e){ return; }
      populateSettingsUI();
      refreshAuto();
      render();
    }, ()=>{});
  }

  function startTeamListener(){
    teamUnsub = fb.onSnapshot(bcol('staff'), (snap)=>{
      teamNames = {}; teamMembers = {};
      snap.forEach(d=>{
        const data = d.data() || {};
        const n = (data.name || '').trim();
        if(n) teamNames[d.id] = n;
        teamMembers[d.id] = { name: n, email: data.email || '', username: data.username || '', active: data.active !== false, trainee: data.trainee === true,
          traineeSince: typeof data.traineeSince === 'number' ? data.traineeSince : null, traineeHistory: Array.isArray(data.traineeHistory) ? data.traineeHistory : [] };
      });
      updateWhoLabel();
      renderTeamUI();
      renderLoggedByFilter();
      renderActivity();
      renderPending();
      renderCount();
      render();
      bellSoon();
    }, ()=>{});
  }

  function stopListeners(){
    [txUnsub, settingsUnsub, teamUnsub, presenceUnsub, activityUnsub].forEach(u => { if(u) u(); });
    txUnsub = settingsUnsub = teamUnsub = presenceUnsub = activityUnsub = null;
    stopActivityRange();
    activityEvents = [];
    txReady = txTodayReady = txTodayLive = false;
    stopCashListeners();
    stopPresence();
    stopMails();
    stopShops();
  }

  // ---------- Who has the app open ----------
  // While the app is open (and on screen) each member's phone notes "I'm here" every couple
  // of minutes in businesses/{id}/presence/{uid}, and "away" when it's put aside or signs out.
  // The owner's logged-by filter shows anyone seen in the last few minutes as a "breathing"
  // name. Phones that just lose signal simply stop being seen and fade out after that time.
  const PRESENCE_EVERY_MS = 2 * 60 * 1000;
  const PRESENCE_FRESH_MS = 5 * 60 * 1000;
  let presenceUnsub = null, presenceTimer = null, presenceTick = null, presenceMine = null;
  let presence = {}; // uid -> { online, lastSeenMs }
  function writePresence(online){
    if(!fb || !bizId || !currentUser || !role) return;
    presenceMine = { b: bizId, uid: currentUser.uid };
    fb.setDoc(bdoc('presence', currentUser.uid), { lastSeen: fb.serverTimestamp(), online }).catch(()=>{});
  }
  function startPresence(){
    stopPresence();
    if(presenceUnsub){ presenceUnsub(); presenceUnsub = null; }
    writePresence(document.visibilityState !== 'hidden');
    presenceTimer = setInterval(()=>{ if(document.visibilityState !== 'hidden') writePresence(true); }, PRESENCE_EVERY_MS);
    {
      // The whole team sees who has the app open (the name chips breathe).
      presenceUnsub = fb.onSnapshot(bcol('presence'), (snap)=>{
        presence = {};
        snap.forEach(d=>{
          const data = d.data({ serverTimestamps: 'estimate' }) || {};
          presence[d.id] = { online: data.online === true, lastSeenMs: data.lastSeen && data.lastSeen.toMillis ? data.lastSeen.toMillis() : 0 };
        });
        renderLoggedByFilter();
        renderActivity();
      }, ()=>{});
      // Names fade out once they haven't been seen for a while, even with nothing new arriving.
      presenceTick = setInterval(()=>{ renderLoggedByFilter(); renderActivity(); }, 30 * 1000);
    }
  }
  function stopPresence(){
    clearInterval(presenceTimer); clearInterval(presenceTick);
    presenceTimer = presenceTick = null;
    presence = {};
  }
  const isLive = uid => !!(presence[uid] && presence[uid].online && Date.now() - presence[uid].lastSeenMs < PRESENCE_FRESH_MS);

  // ---------- Activity (owner) ----------
  // Sign-ins, sign-outs, deletes, Clears, restores, downloads, settings and team changes are noted in
  // businesses/{id}/activity, stamped with the server's time. Everyone notes only their own
  // actions; only the owner reads them, and nobody can change or remove one (see the rules).
  let activityUnsub = null, activityEvents = [];
  // The Recent activity date filter. Ranges inside the last 7 days use the events already
  // loaded for the Team list; older ones get their own listener.
  let activityRange = '7d', activityRangeUnsub = null, activityRangeEvents = null, activityRangeKey = '';
  const ACTIVITY_MAX_SHOWN = 100;   // how many are listed before "Show more"
  const ACTIVITY_MAX_LOADED = 1000;  // the most fetched for an older period
  let activityShown = ACTIVITY_MAX_SHOWN, activityKind = 'all';
  let signingIn = false; // set while the sign-in form is being used, so a sign-in is noted once
  const ACTIVITY_DAYS = 7;
  function logActivity(type, detail){
    if(!fb || !bizId || !currentUser) return Promise.resolve();
    const id = Date.now().toString(36) + '-' + currentUser.uid.slice(0, 6) + '-' + Math.random().toString(36).slice(2, 8);
    const data = { type, uid: currentUser.uid, at: fb.serverTimestamp() };
    if(detail) data.detail = String(detail).slice(0, 200);
    return fb.setDoc(bdoc('activity', id), data).catch(()=>{});
  }
  // A note for whoever takes over next. True once this phone has it; one the server refuses is said in the chat.
  function saveNote(text, to, about){
    if(!fb || !bizId || !currentUser) return;
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    fb.setDoc(bdoc('notes', id), { text: text.slice(0, 600), by: currentUser.uid, at: fb.serverTimestamp(), to: to || null, about: about || null, seen: {}, done: false }).catch(()=>{ askLog.push({ text: 'That note was not saved. Send it again.', lines: [`“${text}”`], next: ['Leave a note'] }); if(sheet === 'ask') drawAsk(); });
  }
  function noteSeen(ids){ ids.forEach(id => fb.updateDoc(bdoc('notes', id), { [`seen.${currentUser.uid}`]: fb.serverTimestamp() }).catch(()=>{})); }
  function noteDrop(id){ fb.updateDoc(bdoc('notes', id), { done: true }).catch(()=>{}); }
  function txSummary(t){
    if(!t) return 'an entry';
    return `${typeLabel(t)} ${fmt(t.amount || 0)} · ${providerDisplay(t.provider)} · logged by ${nameFor(t.loggedBy, t.loggedByName)}`;
  }
  function stopActivityRange(){
    if(activityRangeUnsub){ activityRangeUnsub(); activityRangeUnsub = null; }
    activityRangeEvents = null; activityRangeKey = '';
  }
  const activityDoc = d => { const x = d.data({ serverTimestamps: 'estimate' }) || {}; return { id: d.id, type: x.type, uid: x.uid, detail: x.detail || '', atMs: x.at && x.at.toMillis ? x.at.toMillis() : Date.now() }; };
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dateInputMs = (v) => { const [y, m, d] = String(v || '').split('-').map(Number); return y ? new Date(y, m - 1, d).getTime() : NaN; };
  // The chosen range as [start, end) in ms, with the words shown beside the heading.
  function activityBounds(){
    const now = new Date(), today = dayStart(now), day = 86400e3;
    if(activityRange === 'today') return { start: today, end: Infinity, label: 'today' };
    if(activityRange === 'yesterday'){ const y = new Date(today - 1); return { start: dayStart(y), end: today, label: 'yesterday' }; }
    // From midnight, so the start stays put while the list is open (a moving start would
    // restart the lookup on every refresh).
    if(activityRange === '30d') return { start: dayStart(new Date(Date.now() - 30 * day)), end: Infinity, label: 'last 30 days' };
    if(activityRange === 'custom'){
      let from = dateInputMs($('#activityFrom').value), to = dateInputMs($('#activityTo').value);
      if(isNaN(from) || isNaN(to)) return null;
      if(from > to) [from, to] = [to, from];
      const toDay = new Date(to);
      const end = new Date(toDay.getFullYear(), toDay.getMonth(), toDay.getDate() + 1).getTime();
      const label = from === to ? logDateFormat.format(new Date(from)) : `${logDateFormat.format(new Date(from))} – ${logDateFormat.format(toDay)}`;
      return { start: from, end, label };
    }
    return { start: Date.now() - ACTIVITY_DAYS * day, end: Infinity, label: `last ${ACTIVITY_DAYS} days` };
  }
  function syncActivityRange(){
    const b = activityBounds();
    const loadedFrom = Date.now() - ACTIVITY_DAYS * 86400e3;
    if(!b || b.start >= loadedFrom - 60000 || role !== 'owner' || !fb){ stopActivityRange(); return; }
    const key = b.start + '-' + b.end;
    if(key === activityRangeKey) return;
    stopActivityRange();
    activityRangeKey = key;
    const parts = [bcol('activity'), fb.where('at', '>=', fb.Timestamp.fromMillis(b.start))];
    if(b.end !== Infinity) parts.push(fb.where('at', '<', fb.Timestamp.fromMillis(b.end)));
    parts.push(fb.orderBy('at', 'desc'), fb.limit(ACTIVITY_MAX_LOADED));
    activityRangeUnsub = fb.onSnapshot(fb.query(...parts), (snap)=>{
      if(activityRangeKey !== key) return;
      activityRangeEvents = snap.docs.map(activityDoc);
      renderActivity();
    }, ()=>{ if(activityRangeKey === key){ activityRangeEvents = []; renderActivity(); } });
  }
  function startActivityListener(){
    if(activityUnsub){ activityUnsub(); activityUnsub = null; }
    stopActivityRange();
    activityEvents = [];
    if(role !== 'owner') return;
    const since = fb.Timestamp.fromMillis(Date.now() - ACTIVITY_DAYS * 86400e3);
    activityUnsub = fb.onSnapshot(fb.query(bcol('activity'), fb.where('at', '>=', since), fb.orderBy('at', 'desc')), (snap)=>{
      activityEvents = snap.docs.map(activityDoc);
      renderActivity();
      bellSoon();
    }, ()=>{});
  }
  function agoText(ms){
    const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if(m < 1) return 'just now';
    if(m < 60) return m + ' min ago';
    const h = Math.floor(m / 60);
    if(h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    const d = Math.floor(h / 24);
    return d + (d === 1 ? ' day ago' : ' days ago');
  }
  const whenText = ms => { const d = new Date(ms); return logDateFormat.format(d) + ', ' + logTimeFormat.format(d); };
  const ACTIVITY_LABELS = {
    login: ['🔑', 'signed in'], logout: ['🚪', 'signed out'],
    delete: ['🗑️', 'deleted a transaction', true], clear: ['🧹', 'cleared transactions', true], restore: ['↩️', 'restored a transaction'],
    tx: ['🧾', 'logged a transaction'], export: ['📥', 'downloaded a report'], settings: ['⚙️', 'changed the settings', true], profile: ['🪪', 'changed the business details', true], staff_changed: ['👤', 'changed a team member'],
    staff_added: ['➕', 'added a team member'], staff_removed: ['⛔', 'removed access', true],
    report: ['📋', 'logged a daily report'], handover: ['🤝', 'took over'], report_changed: ['✏️', 'edited a daily report', true],
    pending_added: ['🕒', 'added a pending payment'], pending_paid: ['💵', 'recorded a payment from a pending customer'],
    pending_edited: ['✏️', 'edited a pending payment', true], pending_removed: ['🗑️', 'removed a pending payment', true],
    staff_restored: ['✅', 'restored access'], staff_deleted: ['❌', 'deleted a team member permanently', true]
  };
  // Daily reports and pending payments already say who saved them and when, so they're read from
  // there rather than noted a second time.
  const ACTIVITY_KINDS = { tx: ['tx', 'delete', 'clear', 'restore', 'export'], pending: ['pending_added', 'pending_paid', 'pending_edited', 'pending_removed'], report: ['report', 'report_changed', 'handover'] };
  const activityKindOf = type => Object.keys(ACTIVITY_KINDS).find(k => ACTIVITY_KINDS[k].includes(type)) || 'team';
  // Transactions, pending payments and reports already say who did what and when, so they're
  // read from those records rather than noted a second time.
  function recordActivity(){
    const list = [], add = (id, type, uid, atMs, detail) => list.push({ id, type, uid, atMs, detail });
    transactions.forEach(t => add(t.id, 'tx', t.loggedBy, Date.parse(t.date), `${typeLabel(t)} ${fmt(t.amount || 0)} · ${providerDisplay(t.provider)}`));
    allPending(true).forEach(p =>{
      const edits = p.edits || [], pays = p.payments || [];
      if(p.createdAt) add(p.id, 'pending_added', p.loggedBy, p.createdAt.toMillis(), `${edits.length ? edits[0].name : p.name} · ${fmt(edits.length ? edits[0].from : p.amount)}`);
      pays.forEach((x, i) => add(p.id + i, 'pending_paid', x.by, x.atMs, `${p.name} paid ${fmt(x.amount)}${p.settled && !p.deleted && i === pays.length - 1 ? ' · nothing left to pay' : ''}`));
      edits.forEach((x, i) => add(p.id + 'edit' + i, 'pending_edited', x.by, x.atMs, x.what));
      if(p.removedAtMs) add(p.id + 'removed', 'pending_removed', p.removedBy, p.removedAtMs, `${p.name} · ${fmt(owedLeft(p))} owed`);
    });
    if(pendingReady) Object.keys(counts).forEach(day => partsIn(counts[day]).forEach(part =>{
      const r = counts[day][part], x = countCompare(day, part);
      const what = `${PART_NAMES[part]} · ${dayText(day)} · ${fmt(x.total)}${verdictOf(day, part) ? ' · ' + verdictOf(day, part).text : ''}`;
      add(day + part, isHandover(part) ? 'handover' : 'report', r.firstBy || r.by, r.firstAtMs || r.atMs, what);
      const changes = r.changes || (r.firstBy ? [{ by: r.by, atMs: r.atMs }] : []);
      changes.forEach((ch, i)=>{
        const to = i < changes.length - 1 ? changes[i + 1].from : x.total;
        add(day + part + 'changed' + i, 'report_changed', ch.by, ch.atMs, ch.from === undefined || ch.from === to ? what : `${PART_NAMES[part]} · ${dayText(day)} · ${fmt(ch.from)} → ${fmt(to)}`);
      });
    }));
    return list;
  }
  function renderActivity(){
    const teamEl = $('#activityTeam'), listEl = $('#activityList');
    if(!teamEl || !listEl || role !== 'owner') return;
    const lastLogin = {};
    activityEvents.forEach(e => { if(e.type === 'login' && !(lastLogin[e.uid] > e.atMs)) lastLogin[e.uid] = e.atMs; });
    const people = [ownerId()].concat(staffUids().filter(uid => teamMembers[uid].active));
    teamEl.innerHTML = people.map(uid => {
      const live = isLive(uid), seen = presence[uid] && presence[uid].lastSeenMs;
      const status = live ? 'Online now' : (seen ? 'Last seen ' + agoText(seen) : 'Not seen yet');
      const login = lastLogin[uid] ? 'Last sign-in: ' + whenText(lastLogin[uid]) : `No sign-in in the last ${ACTIVITY_DAYS} days`;
      const roleText = uid === ownerId() ? 'OWNER' : (isTrainee(uid) ? 'TRAINEE STAFF' : 'STAFF');
      return `<div class="activity-person"><div><span class="activity-name">${escapeHtml(nameFor(uid))}</span><span class="activity-role">${roleText}</span></div>
        <div class="activity-status${live ? ' live' : ''}">${status}</div><div class="activity-meta">${login}</div></div>`;
    }).join('');
    syncActivityRange();
    const bounds = activityBounds();
    $('#activitySub').textContent = bounds ? bounds.label : 'choose the dates';
    let shown, capped = false;
    if(!bounds) shown = [];
    else if(activityRangeUnsub) shown = activityRangeEvents || [];
    else shown = activityEvents.filter(e => e.atMs >= bounds.start && e.atMs < bounds.end);
    shown = shown.filter(e => e.type !== 'asked'); // those are in Questions to answer
    if(bounds){
      // If a long period had too much to fetch, everything stops at the same point.
      const from = activityRangeEvents && activityRangeEvents.length >= ACTIVITY_MAX_LOADED ? activityRangeEvents[activityRangeEvents.length - 1].atMs : bounds.start;
      if(from > bounds.start) capped = true;
      if(new Date(bounds.start).toISOString() < recentSinceISO() && olderState === 'idle' && fb) loadOlderTransactions();
      shown = shown.concat(recordActivity().filter(e => e.atMs >= from && e.atMs < bounds.end)).sort((a, b)=> b.atMs - a.atMs);
      if(activityKind !== 'all') shown = shown.filter(e => activityKindOf(e.type) === activityKind);
    }
    const loading = !!bounds && !!activityRangeUnsub && !activityRangeEvents;
    const more = shown.length > activityShown;
    // Paid-back debts and reports are kept on the phone for about a month.
    const oldPeriod = bounds && bounds.start < Date.now() - 31 * 86400e3 && (activityKind === 'all' || activityKind === 'pending' || activityKind === 'report');
    const emptyText = !bounds ? 'Choose a start date and an end date.'
      : loading ? 'Loading…'
      : activityRange === '7d' ? 'Nothing yet. Everything your team does in Ledger will show here.'
      : 'Nothing in this period.';
    listEl.innerHTML = shown.length ? shown.slice(0, activityShown).map(e => {
      const [icon, text, warn] = ACTIVITY_LABELS[e.type] || ['•', e.type];
      return `<div class="activity-item${warn ? ' warn' : ''}"><span class="activity-icon">${icon}</span>
        <div><strong>${escapeHtml(nameFor(e.uid))}</strong> ${text}${e.detail ? `<div class="activity-detail">${escapeHtml(e.type === 'settings' ? forStaff(e.detail) : e.detail)}</div>` : ''}</div>
        <div class="activity-time">${whenText(e.atMs)} · ${agoText(e.atMs)}</div></div>`;
    }).join('') + (more ? `<button type="button" class="add-transfer" id="activityMore">Show more (${shown.length - activityShown} left)</button>`
      : capped ? '<div class="activity-empty">There is more. Choose a shorter period to see the rest.</div>' : '')
      + (oldPeriod ? '<div class="activity-empty">Reports and paid-back pending payments go back about a month here.</div>' : '')
      : `<div class="activity-empty">${emptyText}</div>`;
  }
  $('#activityKind').querySelectorAll('button').forEach(btn => btn.addEventListener('click', ()=>{
    activityKind = btn.dataset.val; activityShown = ACTIVITY_MAX_SHOWN;
    $('#activityKind').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
    renderActivity();
  }));
  $('#activityList').addEventListener('click', e =>{ if(e.target.id === 'activityMore'){ activityShown += ACTIVITY_MAX_SHOWN; renderActivity(); } });
  $('#activityRange').querySelectorAll('button').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      $('#activityRange').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      activityRange = btn.dataset.val;
      const custom = activityRange === 'custom';
      $('#activityCustom').style.display = custom ? '' : 'none';
      if(custom && !$('#activityFrom').value){
        $('#activityFrom').value = toDateInputValue(new Date(Date.now() - 6 * 86400e3));
        $('#activityTo').value = toDateInputValue(new Date());
      }
      renderActivity();
    });
  });
  ['#activityFrom', '#activityTo'].forEach(sel => {
    $(sel).max = toDateInputValue(new Date());
    ['input', 'change'].forEach(ev => $(sel).addEventListener(ev, renderActivity));
  });
  document.addEventListener('visibilitychange', ()=>{ if(presenceTimer) writePresence(document.visibilityState !== 'hidden'); });
  window.addEventListener('pagehide', ()=>{ if(presenceTimer) writePresence(false); });
  // Before signing out, note "away" (best effort: the next write may be refused once signed out).
  function signOutNow(){
    if(presenceTimer) writePresence(false);
    stopPresence(); dropAlerts();
    return fb.signOut(fb.auth);
  }

  // ---------- Pending and Daily Reports ----------
  // What the shop holds = cash + every terminal's balance + what customers still owe. Logging
  // a transaction only moves money between those, apart from its profit, so a day should end
  // on: opening total + the day's net profit (+ money added - money taken out). Profit already
  // has auto-save taken off, which leaves the terminal the same way.
  const money2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const PENDING_PAID_DAYS = 30, COUNT_DAYS_BACK = 7;
  let pendingOpen = [], pendingRecent = [], counts = {}, notes = []; // notes: left for whoever takes over next
  let cashUnsubs = [], pendingReady = false, countsReady = false, cashError = false;
  let pendingEditId = null;      // the entry whose Edit boxes are open
  let pendingPartId = null;      // the entry whose "Part payment" box is open
  let pendingAsk = null;         // a change that waits for an answer: { id, ask, note, yes, no, onYes, onNo }
  let pendingRemindId = null;    // the entry whose Call and WhatsApp buttons are open (owner)
  let countPart = 'opening', countFormKey = '', countEditing = false;
  let lastToday = dayKey(new Date());

  function stopCashListeners(){
    cashUnsubs.forEach(u => u()); cashUnsubs = []; cashFromPhone = ()=>{};
    pendingOpen = []; pendingRecent = []; counts = {}; notes = [];
    pendingReady = countsReady = cashError = false;
    pendingPartId = pendingEditId = pendingRemindId = pendingAsk = null; countFormKey = ''; countEditing = false;
  }
  function startCashListeners(){
    stopCashListeners();
    const failed = ()=>{ cashError = true; renderPending(); renderCount(); };
    const row = d => Object.assign({}, d.data({ serverTimestamps: 'estimate' }), { id: d.id });
    let openIn = false, recentIn = false;
    const since = fb.Timestamp.fromMillis(Date.now() - PENDING_PAID_DAYS * 86400e3);
    const pendingIn = ()=>{ pendingReady = openIn && recentIn; renderPending(); renderCount(); renderActivity(); bellSoon(); };
    cashFromPhone = ()=>{ if(cashError) return; openIn = recentIn = countsReady = true; pendingIn(); };
    cashUnsubs = [
      fb.onSnapshot(fb.query(bcol('pending'), fb.where('settled', '==', false)), snap =>{ pendingOpen = snap.docs.map(row); openIn = true; pendingIn(); }, failed),
      fb.onSnapshot(fb.query(bcol('pending'), fb.where('lastPaidAt', '>=', since)), snap =>{ pendingRecent = snap.docs.map(row); recentIn = true; pendingIn(); }, failed),
      fb.onSnapshot(fb.query(bcol('counts'), fb.orderBy('day', 'desc'), fb.limit(31)), snap =>{
        counts = {};
        snap.docs.forEach(d => { counts[d.id] = d.data({ serverTimestamps: 'estimate' }); });
        countsReady = true; renderCount(); renderActivity(); bellSoon();
      }, failed),
      fb.onSnapshot(fb.query(bcol('notes'), fb.where('at', '>=', fb.Timestamp.fromMillis(Date.now() - 7 * 86400e3))), snap =>{
        notes = snap.docs.map(row).map(n => ({ ...n, atMs: n.at ? n.at.toMillis() : Date.now() })); renderCount(); bellSoon();
      }, ()=>{ notes = []; })
    ];
    $('#pendingGiven').value = lastToday;
    $('#countDay').value = lastToday;
    renderPending(); renderCount();
  }
  function allPending(withRemoved){
    const byId = new Map();
    pendingOpen.concat(pendingRecent).forEach(p => byId.set(p.id, p));
    return Array.from(byId.values()).filter(p => withRemoved || !p.deleted);
  }
  const owedLeft = p => money2(p.amount - p.paid);
  // What was still owed when a day began (atStart) or ended.
  function pendingOn(day, atStart){
    const before = d => atStart ? d < day : d <= day;
    return money2(allPending().filter(p => before(p.givenDay)).reduce((sum, p)=>
      sum + p.amount - (p.payments || []).filter(x => before(x.day)).reduce((a, x)=> a + x.amount, 0), 0));
  }
  const dayText = day => logDateFormat.format(new Date(day + 'T00:00:00'));
  function cashStatus(sel, msg, cls){
    const el = $(sel);
    el.textContent = msg; el.className = 'status' + (cls ? ' ' + cls : '');
    clearTimeout(el._t);
    if(msg) el._t = setTimeout(()=>{ el.textContent = ''; }, cls === 'error' ? 7000 : 3000);
  }
  const NOT_READY_MSG = "This isn't available yet. Check your connection and reload, or try again later.";

  // --- Pending
  function openPendingForm(open){
    $('#pendingForm').hidden = !open;
    $('#pendingNewBtn').setAttribute('aria-expanded', String(open));
    $('#pendingNewBtn').lastElementChild.textContent = open ? 'Close' : 'Add a customer who owes';
  }
  $('#pendingNewBtn').addEventListener('click', ()=>{
    const open = $('#pendingForm').hidden;
    openPendingForm(open);
    if(!open) return;
    // On a phone the keyboard takes half the screen, so the form goes to the top, under the header, first.
    if(innerWidth < 900) $('#pendingForm').scrollIntoView({ block: 'start' });
    $('#pendingName').focus({ preventScroll: true });
  });
  // Kept with the country code and no spaces, as WhatsApp needs it: 0803 123 4567 is 2348031234567.
  // Nothing back means it isn't a phone number.
  function phoneFrom(text){
    let d = text.replace(/\D/g, '');
    if(!d || /[^\d\s()+.-]/.test(text)) return '';
    if(d.startsWith('00')) d = d.slice(2);
    if(d.startsWith('2340')) d = '234' + d.slice(4);
    if(/^0\d{10}$/.test(d)) d = '234' + d.slice(1);
    else if(/^[789]\d{9}$/.test(d)) d = '234' + d;
    return (d.startsWith('234') ? /^234[789]\d{9}$/ : /^[1-9]\d{9,14}$/).test(d) ? d : '';
  }
  const phoneText = d => /^234\d{10}$/.test(d || '') ? `0${d.slice(3, 6)} ${d.slice(6, 9)} ${d.slice(9)}` : d ? '+' + d : '';
  const BAD_PHONE = "That phone number isn't right. Enter it like 0803 123 4567, or leave it empty.";
  function addPending({ name, phone, amount, givenDay, dueDay }){
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    fb.setDoc(bdoc('pending', id), { name, ...(phone ? { phone } : {}), amount, givenDay, dueDay, paid: 0, payments: [], settled: false, deleted: false,
      loggedBy: currentUser.uid, createdAt: fb.serverTimestamp(), lastPaidAt: null }).catch(err => cashStatus('#pendingStatus', 'Not saved: ' + err.message, 'error'));
  }
  $('#pendingAddBtn').addEventListener('click', ()=>{
    const name = $('#pendingName').value.trim(), amount = money2(numVal('#pendingAmount'));
    const today = dayKey(new Date()), givenDay = $('#pendingGiven').value || today, dueDay = $('#pendingDue').value || null;
    const fail = msg => cashStatus('#pendingStatus', msg, 'error');
    if(cashError || !pendingReady) return fail(NOT_READY_MSG);
    // The number can be left out and added later with Edit.
    const phoneTyped = $('#pendingPhone').value.trim(), phone = phoneFrom(phoneTyped);
    if(!name) return fail("Enter the customer's name.");
    if(phoneTyped && !phone) return fail(BAD_PHONE);
    if(!(amount > 0)) return fail('Enter the amount owed.');
    if(givenDay > today) return fail("The date given can't be in the future.");
    if(dueDay && dueDay < givenDay) return fail("The pay-back date can't be before the date given.");
    addPending({ name, phone, amount, givenDay, dueDay });
    $('#pendingPhone').value = ''; openPendingForm(false);
    $('#pendingName').value = ''; $('#pendingAmount').value = ''; $('#pendingDue').value = ''; $('#pendingGiven').value = today;
    cashStatus('#pendingStatus', 'Added ✓', 'deepgreen');
  });
  // Anyone on the team can correct an entry. What it said before is kept with it, for Activity.
  // how: what was answered about a changed amount. 'fix' = only corrected; 'same' = money moved, so it's
  // kept as it was and the difference is a new entry or a payment.
  function editPending(id, how){
    const p = pendingOpen.find(x => x.id === id);
    if(!p) return;
    const fail = msg => cashStatus('#pendingStatus', msg, 'error');
    let amount = money2(numVal('#pendingEditAmount'));
    const name = $('#pendingEditName').value.trim(), givenDay = $('#pendingEditGiven').value, dueDay = $('#pendingEditDue').value || null;
    const phoneTyped = $('#pendingEditPhone').value.trim(), phone = phoneFrom(phoneTyped);
    if(phoneTyped && !phone) return fail(BAD_PHONE);
    if(!name) return fail("Enter the customer's name.");
    if(!(amount > 0)) return fail('Enter the amount owed.');
    if(amount < p.paid) return fail(`${fmt(p.paid)} is already paid back, so the amount can't be less than that.`);
    if(!givenDay) return fail('Choose the date given.');
    if(givenDay > dayKey(new Date())) return fail("The date given can't be in the future.");
    if(dueDay && dueDay < givenDay) return fail("The pay-back date can't be before the date given.");
    // The report needs to know whether money moved, so it's asked instead of guessed.
    const diff = money2(amount - p.amount);
    if(diff && how !== 'fix'){
      pendingAsk = diff > 0
        ? { id, ask: `Did ${p.name} collect the extra ${fmt(diff)} today?`, yes: 'Yes, today', no: 'No, correcting it', onYes: ()=>{ if(editPending(id, 'same')) addPending({ name, phone, amount: diff, givenDay: dayKey(new Date()), dueDay: dueDay && dueDay < dayKey(new Date()) ? null : dueDay }); }, onNo: ()=> editPending(id, 'fix') }
        : { id, ask: `Did ${p.name} pay the ${fmt(-diff)} today?`, yes: 'Yes, paid today', no: 'No, correcting it', onYes: ()=>{ if(editPending(id, 'same')) payPending(id, -diff, false); }, onNo: ()=> editPending(id, 'fix') };
      if(how !== 'same') return renderPending();
    }
    if(how === 'same') amount = p.amount;
    pendingAsk = null;
    const what = [];
    if(name !== p.name) what.push(`${p.name} renamed ${name}`);
    if(amount !== p.amount) what.push(`${fmt(p.amount)} → ${fmt(amount)}`);
    if(givenDay !== p.givenDay) what.push(`date given ${dayText(p.givenDay)} → ${dayText(givenDay)}`);
    if(dueDay !== (p.dueDay || null)) what.push(dueDay ? `pay back by ${dayText(dueDay)}` : 'pay-back date removed');
    if(phone !== (p.phone || '')) what.push(!p.phone ? 'phone number added' : phone ? 'phone number changed' : 'phone number removed');
    pendingEditId = null;
    if(what.length){
      fb.updateDoc(bdoc('pending', id), { name, ...(phone ? { phone } : p.phone ? { phone: fb.deleteField() } : {}), amount, givenDay, dueDay, settled: p.paid >= amount - 0.005,
        edits: (p.edits || []).concat({ by: currentUser.uid, atMs: Date.now(), from: p.amount, to: amount, name: p.name, what: (name === p.name ? name + ' · ' : '') + what.join(' · ') }) })
        .catch(err => fail('Not saved: ' + err.message));
      cashStatus('#pendingStatus', 'Changes saved ✓', 'deepgreen');
    }
    renderPending();
    return true;
  }
  // An older debt added today, or one raised today: a payment may only be bringing it up to date.
  const broughtUp = p =>{ const on = ms => dayKey(new Date(ms)) === dayKey(new Date()); return (p.createdAt && on(p.createdAt.toMillis()) && p.givenDay < dayKey(new Date())) || (p.edits || []).some(x => x.to > x.from && on(x.atMs)); };
  // old: written down now but paid before (asked when it could be either).
  function payPending(id, amount, old){
    const p = pendingOpen.find(x => x.id === id);
    if(!p) return;
    const left = owedLeft(p);
    amount = money2(amount);
    if(!(amount > 0)) return cashStatus('#pendingStatus', 'Enter the amount paid back.', 'error');
    if(amount > left) return cashStatus('#pendingStatus', `Only ${fmt(left)} is left to pay.`, 'error');
    if(old === undefined && broughtUp(p)){
      pendingAsk = { id, ask: `Was the ${fmt(amount)} paid today?`, yes: 'Yes, today', no: 'No, before today', onYes: ()=> payPending(id, amount, false), onNo: ()=> payPending(id, amount, true) };
      return renderPending();
    }
    pendingAsk = null;
    const paid = p.paid + amount;
    fb.updateDoc(bdoc('pending', id), {
      paid, settled: paid >= p.amount - 0.005, lastPaidAt: fb.serverTimestamp(),
      payments: (p.payments || []).concat({ amount, day: dayKey(new Date()), by: currentUser.uid, atMs: Date.now(), ...(old === undefined ? {} : { old }) })
    }).catch(err => cashStatus('#pendingStatus', 'Not saved: ' + err.message, 'error'));
    pendingPartId = null;
    renderPending();
    cashStatus('#pendingStatus', `${fmt(amount)} from ${p.name} recorded ✓`, 'deepgreen');
  }
  // The two taps on "Paid in full" and "Remove" are remembered by entry, not by button (like
  // deleting in the log), so a redraw between them doesn't lose the first one.
  let pendingArmed = { key: '', at: 0 }, pendingArmTimer = null;
  const isPendingArmed = key => pendingArmed.key === key && Date.now() - pendingArmed.at < 3000;
  function tapPending(key, onConfirm){
    const now = Date.now();
    if(isPendingArmed(key)){
      if(now - pendingArmed.at < 350) return; // ignore a phone's ghost double-tap
      pendingArmed = { key: '', at: 0 };
      onConfirm();
    } else {
      pendingArmed = { key, at: now };
      clearTimeout(pendingArmTimer);
      pendingArmTimer = setTimeout(renderPending, 3050);
    }
    renderPending();
  }
  // Date and time, written as in the Transaction Log.
  const stampText = ms => { const d = new Date(ms); return logDateFormat.format(d) + ' · ' + logTimeFormat.format(d); };
  // Everything that happened to an entry, in order, and who did it.
  const WHATSAPP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.500 20.500l1.300-4.200A8.500 8.500 0 1 1 8 19.400z"/><path d="M9 8.500c-.3 3.500 3 6.700 6.500 6.500l.6-1.700-2.100-1-1 .9c-1-.5-1.700-1.200-2.200-2.200l.9-1-1-2.100z"/></svg>';
  const CALL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16.500v3a1.800 1.800 0 0 1-2 1.800A17 17 0 0 1 2.700 5 1.800 1.800 0 0 1 4.500 3h3l1.700 4.300-2.100 1.600a13 13 0 0 0 5.900 5.900l1.600-2.100z"/></svg>';
  // Opens a WhatsApp chat with the message written; the person sends it. The owner's goes to the
  // customer. Staff never write to customers from here: theirs goes to the business owner.
  let bizOwner = {}; // for staff: the owner's { name, phone }
  const remindPhone = p => role === 'owner' ? p.phone : phoneFrom(bizOwner.phone || '');
  // Laid out like a short letter, a detail to a line. WhatsApp shows *these* in bold.
  const LONG_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const longDay = day => { const v = Object.fromEntries(LONG_DAY.formatToParts(new Date(day + 'T00:00:00')).map(x => [x.type, x.value])); return `${v.weekday}, ${v.day} ${v.month} ${v.year}`; };
  function remindText(p, today){
    const mine = role === 'owner', line = (label, value) => `*${label}:* ${value}`;
    // The time is when it was added, so it's only said when that was on the day the money was given.
    const added = p.createdAt ? new Date(p.createdAt.toMillis()) : null, at = added && dayKey(added) === p.givenDay ? ` at ${logTimeFormat.format(added).toUpperCase()}` : '';
    const from = mine ? bizName : nameFor(currentUser.uid) + (bizName ? ` (${bizName})` : '');
    return [
      mine ? '*PAYMENT REMINDER*' : '*PENDING PAYMENT REMINDER*', ...(from ? [line('From', from)] : []), '',
      `Hello${mine ? ' ' + p.name : bizOwner.name ? ' ' + bizOwner.name : ''},`, '',
      mine ? 'This is a reminder about the money you are yet to pay back.' : 'This is a reminder about a customer who still has money to pay back.', '',
      ...(mine ? [] : [line('Customer', p.name), ...(p.phone ? [line('Phone number', phoneText(p.phone))] : [])]),
      line('Date given', longDay(p.givenDay) + at),
      line('Amount given', fmt(p.amount)),
      ...(p.paid > 0 ? [line('Paid so far', fmt(p.paid))] : []),
      line('Balance left', fmt(owedLeft(p))),
      ...(p.dueDay ? [line('Pay back by', longDay(p.dueDay) + (p.dueDay < today ? ' (OVERDUE)' : p.dueDay === today ? ' (TODAY)' : ''))] : []),
      '', 'Thank you.'].join('\n');
  }
  function remindLink(p, today, business){
    const to = remindPhone(p), text = encodeURIComponent(remindText(p, today)), web = `https://wa.me/${to}?text=${text}`;
    if(!business) return web;
    return WA_PHONE === 'ios' ? `whatsapp-smb://send?phone=${to}&text=${text}`
      : `intent://send?phone=${to}&text=${text}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=${encodeURIComponent(web)};end`;
  }
  // A phone with both apps opens ordinary links in the normal WhatsApp, so it's asked once which
  // one to use. Remembered on this phone only; a computer has just the one.
  const WA_PHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : '';
  const WA_KEY = LS_PREFIX + 'whichWhatsApp', WA_NAMES = { normal: 'WhatsApp', business: 'WhatsApp Business' };
  let waChosen = null; // when the phone won't keep it, it lasts until Ledger is closed
  function waChoice(){
    if(!WA_PHONE) return 'normal';
    let v = waChosen; try{ v = localStorage.getItem(WA_KEY) || v; }catch(e){}
    return WA_NAMES[v] ? v : '';
  }
  function setWaChoice(v){ waChosen = v; try{ localStorage.setItem(WA_KEY, v); }catch(e){} }
  const waLink = (p, today, which, cls, words) => `<a class="${cls}" data-wa="${which}" href="${escapeHtml(remindLink(p, today, which === 'business'))}"${which === 'business' ? '' : ' target="_blank"'} rel="noopener" aria-label="Message ${role === 'owner' ? escapeHtml(p.name) : `the owner about ${escapeHtml(p.name)}`} on ${WA_NAMES[which]}">${WHATSAPP_ICON}${words}</a>`;
  let waAsking = false; // the open entry is asking which WhatsApp
  const COPY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8.500" y="8.500" width="12" height="12" rx="2.500"/><path d="M15.500 8.500V6A2.500 2.500 0 0 0 13 3.500H6A2.500 2.500 0 0 0 3.500 6v7A2.500 2.500 0 0 0 6 15.500h2.500"/></svg>';
  let copied = null; // { id, ok }: the entry whose message was just copied
  async function copyText(text){
    try{ await navigator.clipboard.writeText(text); return true; }catch(e){}
    const box = document.createElement('textarea');
    box.value = text; box.readOnly = true; box.style.cssText = 'position:fixed;top:0;opacity:0;';
    document.body.appendChild(box); box.select();
    let ok = false; try{ ok = document.execCommand('copy'); }catch(e){}
    box.remove();
    return ok;
  }
  // What opens under Remind: Call and WhatsApp for the owner. Staff have WhatsApp and Copy message,
  // for a shop phone that writes to the owner some other way. Then the question, while there's no choice yet.
  function reachHtml(p, today){
    const which = waChoice();
    if(!which && waAsking) return `<div class="owed-reach"><div class="owed-ask">Which WhatsApp do you use?<small>This phone will remember your choice.</small></div>${waLink(p, today, 'normal', 'owed-wa', 'WhatsApp')}${waLink(p, today, 'business', 'owed-wa', 'WhatsApp Business')}</div>`;
    const wa = !remindPhone(p) ? '' : which ? waLink(p, today, which, 'owed-wa', WA_NAMES[which]) : `<button type="button" class="owed-wa-ask" aria-label="Message ${role === 'owner' ? escapeHtml(p.name) : `the owner about ${escapeHtml(p.name)}`} on WhatsApp">${WHATSAPP_ICON}WhatsApp</button>`;
    if(role !== 'owner') return `<div class="owed-reach${wa ? '' : ' one'}"><button type="button" class="owed-copy" aria-live="polite">${copied && copied.id === p.id ? (copied.ok ? 'Copied ✓' : 'Not copied. Try again.') : COPY_ICON + 'Copy message'}</button>${wa}</div>`;
    return `<div class="owed-reach"><a class="owed-call" href="tel:+${escapeHtml(p.phone)}" aria-label="Call ${escapeHtml(p.name)}">${CALL_ICON}Call</a>${wa}</div>`;
  }
  const paidOpen = new Set(); // paid-back entries opened by a tap
  function pendingHistory(p){
    const edits = p.edits || [], pays = p.payments || [];
    const steps = edits.map(x => ({ atMs: x.atMs, by: x.by, did: 'Edited', what: x.what }))
      .concat(pays.map(x => ({ atMs: x.atMs, by: x.by, did: 'Part payment', what: fmt(x.amount), pay: true }))).sort((a, b)=> a.atMs - b.atMs);
    if(p.settled && steps.length && steps[steps.length - 1].pay) steps[steps.length - 1].did = 'Paid in full';
    steps.unshift({ atMs: p.createdAt ? p.createdAt.toMillis() : 0, by: p.loggedBy, did: 'Added', what: fmt(edits.length ? edits[0].from : p.amount) });
    return `<div class="paid-history">${steps.map(x => `<div class="paid-step"><strong>${x.did} by ${escapeHtml(nameFor(x.by))}</strong><span>${escapeHtml(x.what)}</span>${x.atMs ? `<small>${stampText(x.atMs)}</small>` : ''}</div>`).join('')}</div>`;
  }
  function togglePaid(e){
    const row = e.target.closest('.paid-item');
    if(!row || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    const id = row.dataset.id;
    if(!paidOpen.delete(id)) paidOpen.add(id);
    renderPending();
    const again = [...document.querySelectorAll('.paid-item')].find(x => x.dataset.id === id);
    if(again && e.type === 'keydown') again.focus();
  }
  $('#pendingPaid').addEventListener('click', togglePaid);
  $('#pendingPaid').addEventListener('keydown', togglePaid);
  // What Ledger made of an entry's payments, where the figures alone could be read two ways.
  function debtNote(p){
    const old = (p.payments || []).filter(x => oldPaid(p, x) > 0);
    if(!old.length) return '';
    const last = old[old.length - 1], sum = money2(old.reduce((a, x)=> a + oldPaid(p, x), 0)), sure = old.every(x => x.old);
    return `<div class="think note"><p>${THINK_ICON}<span>${sure ? 'The' : 'It looks like the'} ${fmt(sum)} was paid before ${dayText(last.day)} and only written down that day. Reports don't count it as new cash.</span></p></div>`;
  }
  function renderPending(){
    const list = $('#pendingList');
    if(!role) return;
    const partBox = $('#pendingPartAmount');
    const typed = partBox ? partBox.value : '', hadFocus = partBox && document.activeElement === partBox;
    // What's typed in the Edit boxes survives a redraw (e.g. a teammate adding an entry).
    const oldForm = list.querySelector('.owed-edit-form'), editTyped = {}, focusId = document.activeElement && document.activeElement.id;
    const focused = document.activeElement, picked = oldForm && oldForm.contains(focused) && focused.type === 'text' ? [focused.selectionStart, focused.selectionEnd] : null;
    if(oldForm && oldForm.dataset.id === pendingEditId) oldForm.querySelectorAll('input').forEach(i =>{ editTyped[i.id] = i.value; });
    const today = dayKey(new Date());
    const open = allPending().filter(p => !p.settled).sort((a, b)=> (a.dueDay || '9999').localeCompare(b.dueDay || '9999') || a.givenDay.localeCompare(b.givenDay));
    const overdue = open.filter(p => p.dueDay && p.dueDay < today).length;
    $('#pendingTotal').textContent = cashError ? 'Not available yet' : !pendingReady ? 'Loading…' : `${fmt(open.reduce((a, p)=> a + owedLeft(p), 0))} owed · ${open.length} customer${open.length === 1 ? '' : 's'}${overdue ? ` · ${overdue} overdue` : ''}`;
    if(cashError){ list.innerHTML = `<div class="empty">${NOT_READY_MSG}</div>`; return; }
    list.innerHTML = !pendingReady ? '<div class="empty">Loading…</div>' : !open.length ? '<div class="empty">Nobody owes you.</div>' : open.map(p =>{
      const late = p.dueDay && p.dueDay < today;
      const due = p.dueDay ? ` · <span class="due${late ? ' late' : ''}">${late ? 'overdue since' : p.dueDay === today ? 'due today,' : 'due'} ${dayText(p.dueDay)}</span>` : '';
      const remind = role === 'owner' && !p.phone ? '' : `<button type="button" class="owed-remind owed-ways" aria-expanded="${pendingRemindId === p.id}" aria-label="Remind ${role === 'owner' ? escapeHtml(p.name) : `the owner about ${escapeHtml(p.name)}`}">${role === 'owner' ? 'Remind' : 'Remind owner'}</button>`;
      const reach = pendingRemindId === p.id && (role !== 'owner' || p.phone) ? reachHtml(p, today) : '';
      return `<div class="owed-item" data-id="${escapeHtml(p.id)}">
        <div class="owed-head"><span>${escapeHtml(p.name)}</span><strong>${fmt(owedLeft(p))}</strong></div>
        <div class="owed-meta">${p.phone ? escapeHtml(phoneText(p.phone)) + '<br>' : ''}<span class="given">Given: ${dayText(p.givenDay)}</span>${due}${p.paid > 0 ? `<br>Paid ${fmt(p.paid)} of ${fmt(p.amount)} · ${stampText(p.payments[p.payments.length - 1].atMs)}<br>Recorded by ${escapeHtml(nameFor(p.payments[p.payments.length - 1].by))}` : ''}</div>
        <div class="owed-info"><div class="owed-meta">Added by ${escapeHtml(nameFor(p.loggedBy))}${p.createdAt ? `<br>${stampText(p.createdAt.toMillis())}` : ''}${p.edits && p.edits.length ? `<br>Edited by ${escapeHtml(nameFor(p.edits[p.edits.length - 1].by))} · ${stampText(p.edits[p.edits.length - 1].atMs)}` : ''}</div>${role === 'owner' ? remind : ''}</div>
        ${debtNote(p)}
        ${role === 'owner' ? reach : ''}
        <div class="owed-actions${role === 'owner' ? '' : ' even'}"><button type="button" class="owed-full${isPendingArmed('full:' + p.id) ? ' armed' : ''}">${isPendingArmed('full:' + p.id) ? `Tap again: ${fmt(owedLeft(p))} paid` : 'Paid in full'}</button><button type="button" class="owed-some" aria-expanded="${pendingPartId === p.id}">Part payment</button><button type="button" class="owed-edit" aria-expanded="${pendingEditId === p.id}">Edit</button>${role === 'owner' ? `<button type="button" class="owed-remove${isPendingArmed('remove:' + p.id) ? ' armed' : ''}">${isPendingArmed('remove:' + p.id) ? 'Tap again to remove' : 'Remove'}</button>` : remind}</div>
        ${role === 'owner' ? '' : reach}
        ${pendingPartId === p.id ? '<div class="owed-part"><div class="field"><input type="text" id="pendingPartAmount" inputmode="decimal" autocomplete="off" aria-label="Amount paid back" placeholder="Amount paid back" /></div><button type="button" class="owed-save">Save</button></div>' : ''}
        ${pendingEditId === p.id ? `<div class="owed-edit-form" data-id="${escapeHtml(p.id)}"><div class="row2">
          <div class="field"><label>Customer name</label><input type="text" id="pendingEditName" maxlength="40" autocomplete="off" /></div>
          <div class="field"><label>Phone number</label><input type="text" id="pendingEditPhone" inputmode="tel" maxlength="20" autocomplete="off" placeholder="0803 123 4567" /></div></div>
          <div class="field"><label>Amount owed (₦)</label><input type="text" id="pendingEditAmount" inputmode="decimal" autocomplete="off" /></div>
          <div class="row2 cash-dates"><div class="field"><label>Date given</label><input type="date" id="pendingEditGiven" max="${today}" /></div>
          <div class="field"><label>Pay back by</label><input type="date" id="pendingEditDue" required aria-required="false" /></div></div>
          <button type="button" class="addbtn owed-edit-save">Save changes</button></div>` : ''}
        ${pendingAsk && pendingAsk.id === p.id ? `<div class="owed-question" role="group" aria-label="${escapeHtml(pendingAsk.ask)}"><b>${escapeHtml(pendingAsk.ask)}</b><small>So the next report knows whether money moved.</small><div><button type="button" data-answer="onYes">${pendingAsk.yes}</button><button type="button" data-answer="onNo">${pendingAsk.no}</button></div></div>` : ''}
      </div>`;
    }).join('');
    if(WA_PHONE && waChoice() && open.some(remindPhone)){
      const other = waChoice() === 'business' ? 'normal' : 'business';
      list.insertAdjacentHTML('beforeend', `<div class="owed-wa-now">Reminders open in ${WA_NAMES[waChoice()]}. <button type="button">Use ${other === 'business' ? 'WhatsApp Business' : 'normal WhatsApp'}</button></div>`);
      list.querySelector('.owed-wa-now button').addEventListener('click', ()=>{ setWaChoice(other); renderPending(); list.querySelector('.owed-wa-now button').focus({ preventScroll: true }); });
    }
    list.querySelectorAll('.owed-item').forEach(el =>{
      const id = el.dataset.id, p = open.find(x => x.id === id);
      const full = el.querySelector('.owed-full'), rm = el.querySelector('.owed-remove'), save = el.querySelector('.owed-save');
      full.addEventListener('click', ()=> tapPending('full:' + id, ()=> payPending(id, owedLeft(p))));
      el.querySelector('.owed-some').addEventListener('click', ()=>{
        pendingPartId = pendingPartId === id ? null : id; pendingEditId = pendingAsk = null;
        renderPending();
        const box = $('#pendingPartAmount'); if(box) box.focus();
      });
      el.querySelectorAll('.owed-question button').forEach(b => b.addEventListener('click', ()=>{ const q = pendingAsk; if(q) q[b.dataset.answer](); }));
      const edit = el.querySelector('.owed-edit'), form = el.querySelector('.owed-edit-form');
      const ways = el.querySelector('.owed-ways');
      if(ways) ways.addEventListener('click', ()=>{
        pendingRemindId = pendingRemindId === id ? null : id;
        waAsking = false;
        renderPending();
        const again = [...document.querySelectorAll('.owed-item')].find(x => x.dataset.id === id);
        if(again) again.querySelector('.owed-ways').focus({ preventScroll: true });
      });
      const copy = el.querySelector('.owed-copy');
      if(copy) copy.addEventListener('click', async ()=>{
        // Pasted anywhere, so without WhatsApp's marks for bold.
        const mine = copied = { id, ok: await copyText(remindText(p, today).replace(/^\*([^*]+)\*/gm, '$1')) };
        renderPending();
        const again = document.querySelector('.owed-copy');
        if(again) again.focus({ preventScroll: true });
        setTimeout(()=>{ if(copied === mine){ copied = null; renderPending(); } }, 2500);
      });
      const ask = el.querySelector('.owed-wa-ask');
      if(ask) ask.addEventListener('click', ()=>{
        waAsking = true;
        renderPending();
        const first = document.querySelector('.owed-reach .owed-wa');
        if(first) first.focus({ preventScroll: true });
      });
      // Redrawn a moment later, so the link that was tapped still opens.
      if(!waChoice()) el.querySelectorAll('.owed-reach .owed-wa').forEach(a => a.addEventListener('click', ()=>{ setWaChoice(a.dataset.wa); waAsking = false; setTimeout(renderPending, 400); }));
      if(edit) edit.addEventListener('click', ()=>{
        pendingEditId = pendingEditId === id ? null : id; pendingPartId = pendingAsk = null;
        renderPending();
        const box = $('#pendingEditAmount'); if(box) box.focus();
      });
      if(form){
        const start = { pendingEditName: p.name, pendingEditPhone: phoneText(p.phone), pendingEditAmount: p.amount.toLocaleString('en-US'), pendingEditGiven: p.givenDay, pendingEditDue: p.dueDay || '' };
        form.querySelectorAll('input').forEach(i =>{
          i.value = i.id in editTyped ? editTyped[i.id] : start[i.id];
          i.addEventListener('keydown', e =>{ if(e.key === 'Enter'){ e.preventDefault(); editPending(id); } });
          if(i.id === focusId){ i.focus(); if(picked && i.type === 'text') i.setSelectionRange(picked[0], picked[1]); }
        });
        attachCommaFormatting($('#pendingEditAmount'));
        form.querySelector('.owed-edit-save').addEventListener('click', ()=> editPending(id));
      }
      if(rm) rm.addEventListener('click', ()=> tapPending('remove:' + id, ()=>{
        fb.updateDoc(bdoc('pending', id), { deleted: true, settled: true, removedBy: currentUser.uid, removedAtMs: Date.now(), lastPaidAt: fb.serverTimestamp() }).catch(err => cashStatus('#pendingStatus', 'Not removed: ' + err.message, 'error'));
      }));
      if(save){
        const box = $('#pendingPartAmount');
        attachCommaFormatting(box);
        box.value = typed;
        if(hadFocus) box.focus();
        const go = ()=> payPending(id, numVal('#pendingPartAmount'));
        save.addEventListener('click', go);
        box.addEventListener('keydown', e =>{ if(e.key === 'Enter'){ e.preventDefault(); go(); } });
      }
    });
    const paid = allPending().filter(p => p.settled).sort((a, b)=> b.payments[b.payments.length - 1].atMs - a.payments[a.payments.length - 1].atMs);
    $('#pendingPaidWrap').style.display = paid.length ? '' : 'none';
    $('#pendingPaid').innerHTML = paid.map(p =>{
      const last = p.payments[p.payments.length - 1], open = paidOpen.has(p.id);
      return `<div class="owed-item paid-item" data-id="${escapeHtml(p.id)}" role="button" tabindex="0" aria-expanded="${open}"><div class="owed-head"><span>${escapeHtml(p.name)}</span><strong>${fmt(p.amount)}</strong></div><div class="owed-meta">Paid back ${stampText(last.atMs)}<br>Recorded by ${escapeHtml(nameFor(last.by))}</div>${open ? pendingHistory(p) : '<div class="paid-more">Tap to see who did what</div>'}</div>`;
    }).join('');
  }

  // --- The terminals a shop uses (Settings): switched on or off, each with what it takes.
  // What the last report had in a terminal: switched off with money in it, the next one comes up short.
  function lastHeld(id){
    const today = dayKey(new Date()), c = counts[today], part = partsIn(c).pop();
    const last = part ? c[part] : (lastReportBefore(today) || {}).report;
    return ((last && last.terminals.find(t => t.id === id)) || {}).amount || 0;
  }
  $('#usesList').addEventListener('click', e =>{
    const b = e.target.closest('.uses-charges');
    if(!b) return;
    openSettingsPage('setCatRates');
    const sec = $(`#setCatRates h3[data-term="${b.dataset.p}"]`).closest('.settings-section');
    $('#settingsContent').scrollTop += sec.getBoundingClientRect().top - $('#settingsContent').getBoundingClientRect().top - 8;
  });
  PROVIDERS.forEach(p => $('#use' + p).addEventListener('change', ()=>{
    $('#use' + p).closest('.uses-row').after($('#usesStatus')); // said right under the one tapped
    const sel = '#use' + p, on = $(sel).checked, name = providerDisplay(p);
    if(!on && settings.providers.length === 1){
      $(sel).checked = true;
      return cashStatus('#usesStatus', `${name} is the only one on. Switch another one on first.`, 'error');
    }
    settings.providers = PROVIDERS.filter(x => x === p ? on : inUse(x));
    saveSettings();
    applyTerminalsInUse(); renderCount(); refreshAuto(); render(); renderSettingsValues();
    const held = on ? 0 : lastHeld(p);
    if(held) cashStatus('#usesStatus', `${name} is off. Your last report had ${fmt(held)} in it, so move that money out or the next report will be short by it.`, 'error');
    else if(on && (settings.terminals || []).some(t => t.name && t.name.toLowerCase().replace(/\s+/g, '') === name.toLowerCase()))
      cashStatus('#usesStatus', `${name} is on. It's also under Other terminals: remove it there if it's the same one, or it's counted twice.`, 'error');
    else cashStatus('#usesStatus', on ? `${name} is on ✓ Check its charges, and tap Edit if yours differ.` : `${name} is off ✓`, 'deepgreen');
    // It may have moved off the screen: the page follows it.
    const page = $('#settingsContent').getBoundingClientRect(), top = $(sel).closest('.uses-row').getBoundingClientRect().top, end = $('#usesStatus').getBoundingClientRect().bottom;
    const by = top < page.top ? top - page.top - 8 : end > page.bottom ? end - page.bottom + 8 : 0;
    if(by) $('#settingsContent').scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }));

  // --- Other terminals (Settings)
  // Names typed but not saved with ✓ yet, by terminal id (a new one starts blank).
  let terminalDrafts = {};
  function renderTerminalsEditor(){
    const root = $('#terminalsEditor');
    if(root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // don't take a name away while it's typed
    const saved = (Array.isArray(settings.terminals) ? settings.terminals : []).filter(t => t.name);
    const list = saved.concat(Object.keys(terminalDrafts).filter(id => !saved.some(t => t.id === id)).map(id => ({ id, name: '' })));
    const html = list.map(t => `<div class="terminal-row${t.id in terminalDrafts ? ' unsaved' : ''}" data-id="${escapeHtml(t.id)}"><div class="field"><input type="text" maxlength="30" autocomplete="off" enterkeyhint="done" aria-label="Terminal name" placeholder="e.g. Kuda" value="${escapeHtml(t.id in terminalDrafts ? terminalDrafts[t.id] : t.name)}" /></div><button type="button" class="terminal-save" aria-label="Save ${escapeHtml(t.name || 'terminal')}" title="Save">✓</button><button type="button" class="terminal-remove" aria-label="Remove ${escapeHtml(t.name || 'terminal')}" title="Remove">✕</button></div>`).join('');
    // Drawn again only when something changed, so a save coming back doesn't cancel "Remove?" on another one.
    if(root._html === html && Array.from(root.querySelectorAll('input')).every(i => i.value === i.defaultValue)) return;
    root._html = html; root.innerHTML = html;
    root.querySelectorAll('.terminal-row').forEach(el =>{
      const id = el.dataset.id, input = el.querySelector('input');
      const savedName = () => ((settings.terminals || []).find(x => x.id === id) || {}).name || '';
      // Only ✓ saves. Until then the name stays in the box, marked as not saved.
      const save = ()=>{
        let name = input.value.trim();
        const list = settings.terminals || [];
        if(!name) return cashStatus('#terminalsStatus', "Enter the terminal's name, or tap ✕ to remove it.", 'error');
        // Another one with the same name gets the next number by itself.
        const flat = n => n.toLowerCase().replace(/\s+/g, '').replace(/(\D)1$/, '$1');
        const taken = n => PROVIDERS.some(p => (inUse(p) || USUAL.includes(p)) && flat(p) === flat(n)) || list.some(x => x.id !== id && x.name && flat(x.name) === flat(n));
        if(taken(name)){
          const known = PROVIDERS.find(p => flat(p) === flat(terminalStem(name))), stem = known ? providerDisplay(known) : terminalStem(name);
          let n = 2; while(taken(`${stem} ${n}`)) n++;
          name = `${stem} ${n}`;
        }
        if(name !== savedName()){
          const t = list.find(x => x.id === id);
          // Missing when an earlier save came back from Firebase while this name was being typed.
          if(t) t.name = name; else settings.terminals = list.concat({ id, name });
          saveSettings(); renderCount();
        }
        input.value = name;
        delete terminalDrafts[id];
        el.classList.remove('unsaved');
        cashStatus('#terminalsStatus', `${name} saved ✓`, 'deepgreen');
      };
      input.addEventListener('input', ()=>{
        if(savedName() && input.value.trim() === savedName()) delete terminalDrafts[id]; else terminalDrafts[id] = input.value;
        el.classList.toggle('unsaved', id in terminalDrafts);
      });
      input.addEventListener('blur', ()=>{ if(id in terminalDrafts && input.value.trim()) cashStatus('#terminalsStatus', `${input.value.trim()} is not saved yet. Tap ✓ to save it.`, 'error'); });
      input.addEventListener('keydown', e =>{ if(e.key === 'Enter'){ e.preventDefault(); input.blur(); } });
      el.querySelector('.terminal-save').addEventListener('click', save);
      const remove = ()=>{
        const wasSaved = !!savedName();
        delete terminalDrafts[id];
        cashStatus('#terminalsStatus', '');
        if(wasSaved){ settings.terminals = settings.terminals.filter(x => x.id !== id); saveSettings(); renderCount(); }
        renderTerminalsEditor();
      };
      // A box with nothing in it goes at once; a terminal takes two taps.
      el.querySelector('.terminal-remove').addEventListener('click', e =>{ if(savedName() || input.value.trim()) armTapTwice(e.currentTarget, '✕', 'Remove?', remove); else remove(); });
    });
  }
  $('#addTerminalBtn').addEventListener('click', ()=>{
    if(document.activeElement) document.activeElement.blur();
    // One blank box at a time; it's only added to the shop once it's saved with ✓.
    Object.keys(terminalDrafts).forEach(id =>{ if(!terminalDrafts[id].trim() && !(settings.terminals || []).some(t => t.id === id && t.name)) delete terminalDrafts[id]; });
    terminalDrafts['t' + Date.now().toString(36)] = '';
    renderTerminalsEditor();
    const boxes = $('#terminalsEditor').querySelectorAll('input');
    boxes[boxes.length - 1].focus();
  });

  // --- Deductions (Settings): one amount a day, called what the owner likes, off the report they
  // choose. A change counts from the day chosen, so days before it keep the amount they had.
  const noLoan = { amount: 0, name: '', part: 'closing' };
  const loanFor = day =>{
    const l = (settings.loanRepayments || []).filter(x => x.from <= day).pop();
    return l && !(l.to && day > l.to) ? l : noLoan;
  };
  const partNo = p => PARTS.indexOf(reportOf(p));
  // It comes off the chosen report or, if that one was skipped, the next one that day.
  function loanIn(day, part, base){
    const l = loanFor(day), at = partNo(l.part || 'closing');
    return base && partNo(base) < at && at <= partNo(part) ? l : noLoan;
  }
  // What left between an earlier day's last report and this morning's.
  function loanBetween(from, day){
    let sum = 0, name = '';
    for(const d = new Date(from.day + 'T12:00:00'); toDateInputValue(d) <= day; d.setDate(d.getDate() + 1)){
      const on = toDateInputValue(d), l = loanFor(on), at = partNo(l.part || 'closing');
      if(l.amount && (on !== from.day || at > partNo(from.part)) && (on !== day || at === 0)){ sum += l.amount; name = l.name; }
    }
    return { amount: money2(sum), name };
  }
  let loanPart = 'closing';
  const showLoanPart = () => $('#loanPart').querySelectorAll('button').forEach(b =>{ const on = b.dataset.val === loanPart; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
  let loanDraft = false; // typed but not saved yet
  const loanTyped = () => ({ from: $('#loanFrom').value, to: $('#loanTo').value || null, amount: money2(numVal('#loanAmount') || 0), name: $('#loanName').value.trim(), part: loanPart });
  // Save works only when something differs from what's saved, so the same thing is never saved twice.
  function showLoanSave(){
    const last = (settings.loanRepayments || []).slice(-1)[0], now = loanTyped();
    const same = last ? now.from === last.from && now.to === (last.to || null) && now.amount === last.amount && now.name === last.name && now.part === (last.part || 'closing') : !now.amount && !now.name;
    $('#loanSaveBtn').disabled = same;
    $('#loanSaveBtn').textContent = same && last ? 'Saved' : 'Save';
  }
  // What's set now shows on its row in Settings.
  let loanDescTimer = null;
  function showLoanDesc(){
    const last = (settings.loanRepayments || []).slice(-1)[0];
    $('#loanDesc').classList.remove('ok');
    $('#loanDesc').textContent = last && last.amount ? `${fmt(last.amount)} daily` : 'None';
  }
  function renderLoanEditor(){
    if(!$('#loanDesc').classList.contains('ok')) showLoanDesc();
    if(loanDraft) return showLoanSave();
    const last = (settings.loanRepayments || []).slice(-1)[0];
    $('#loanName').value = last ? last.name : '';
    $('#loanAmount').value = last && last.amount ? last.amount.toLocaleString('en-US') : '';
    $('#loanFrom').value = last ? last.from : dayKey(new Date());
    $('#loanTo').value = (last && last.to) || '';
    loanPart = (last && last.part) || 'closing'; showLoanPart(); showLoanSave();
  }
  attachCommaFormatting($('#loanAmount'));
  ['#loanName', '#loanAmount', '#loanFrom', '#loanTo'].forEach(sel => $(sel).addEventListener('input', ()=>{ loanDraft = true; showLoanSave(); }));
  $('#loanPart').addEventListener('click', e =>{ const b = e.target.closest('button'); if(b){ loanPart = b.dataset.val; loanDraft = true; showLoanPart(); showLoanSave(); } });
  $('#loanSaveBtn').addEventListener('click', ()=>{
    const { from, to, amount, name, part } = loanTyped();
    if(amount && !name) return cashStatus('#loanStatus', 'Enter a name, e.g. Loan repayment.', 'error');
    if(!from) return cashStatus('#loanStatus', 'Choose the date it starts on.', 'error');
    if(to && to < from) return cashStatus('#loanStatus', "The end date can't be before the start date.", 'error');
    settings.loanRepayments = (settings.loanRepayments || []).filter(l => l.from < from).concat({ from, to, amount, name, part });
    loanDraft = false;
    saveSettings(); renderLoanEditor(); renderCount();
    // Done: back to the list, with what was saved on its row.
    cashStatus('#loanStatus', '');
    $('#loanDesc').textContent = amount ? `Saved ✓ ${fmt(amount)} daily` : 'Saved ✓ None';
    $('#loanDesc').classList.add('ok');
    clearTimeout(loanDescTimer); loanDescTimer = setTimeout(showLoanDesc, 5000);
    closeSettingsPage();
  });

  // --- Daily Reports
  // The terminals to count: the two built in, the ones in Settings, and any in a saved count
  // that have since been removed from Settings.
  // How many letters must change to turn one word into the other.
  function lettersApart(a, b){
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for(let i = 1; i <= a.length; i++){
      const next = [i];
      for(let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  }
  // Names are typed by hand, so "Moinepoint", "Monie point 2" and "O-Pay" still count.
  function terminalRank(name){
    const word = name.toLowerCase().replace(/[^a-z]/g, '');
    if(word.startsWith('moniepoint') || lettersApart(word, 'moniepoint') <= 2) return 0;
    const i = PROVIDERS.findIndex(p => inUse(p) && word.startsWith(p.toLowerCase())); // beside the company's own, if it's on
    return i < 0 ? PROVIDERS.length : i;
  }
  // A name without its number, and what counts as the same kind of terminal (small slips in
  // spelling Moniepoint included).
  const terminalStem = name => name.replace(/\s*\d+$/, '') || name;
  function terminalKind(name){
    const word = terminalStem(name).toLowerCase().replace(/\s+/g, '');
    return lettersApart(word, 'moniepoint') <= 2 ? 'moniepoint' : word;
  }
  // The boxes number themselves by kind, like the cash boxes: Moniepoint 1, Moniepoint 2, OPay 1…
  function numberTerminals(list){
    const kinds = {}, order = [];
    list.forEach(t =>{ const k = terminalKind(t.name); if(!kinds[k]){ kinds[k] = []; order.push(k); } kinds[k].push(t); });
    const typed = t => TERMS[t.id] ? 1 : +((t.name.match(/\s*(\d+)$/) || [])[1] || 0) || Infinity;
    const byNumber = (a, b) => typed(a) === typed(b) ? 0 : typed(a) - typed(b);
    return [].concat(...order.map(k =>{
      const stem = terminalStem(kinds[k][0].name);
      return kinds[k].sort(byNumber).map((t, i) => ({ id: t.id, name: `${stem} ${i + 1}` }));
    }));
  }
  function countTerminals(saved){
    const list = PROVIDERS.filter(inUse).map(p => ({ id: p, name: providerDisplay(p) }))
      .concat((settings.terminals || []).filter(t => t.name));
    ((saved && saved.terminals) || []).forEach(t =>{ if(!list.some(x => x.id === t.id)) list.push({ id: t.id, name: t.name }); });
    // Every Moniepoint together first, then every OPay, then the rest in the order they were added.
    return numberTerminals(list.sort((a, b)=> terminalRank(a.name) - terminalRank(b.name)));
  }
  const countDay = () => $('#countDay').value || dayKey(new Date());
  // Cash can be kept in several places: each has its own box, saved as cashParts beside the total.
  const CASH_BOXES_START = 4, CASH_BOXES_MAX = 20;
  let cashBoxes = CASH_BOXES_START;
  const cashPartsOf = c => !c ? [] : c.cashParts && c.cashParts.length ? c.cashParts : [c.cash];
  const cashInputs = () => Array.from(document.querySelectorAll('#countFields input[data-key^="cash:"]'));
  const cashEntered = () => cashInputs().filter(i => i.value.trim() !== '').map(i => countVal(i.dataset.key));
  const balances = c => money2(c.cash + c.terminals.reduce((a, t)=> a + t.amount, 0));
  // Four reports a day, saved under these names. Each is compared with the one before it that day.
  // Each can be followed by a handover ("...To"): whoever takes over counts again, so both
  // people's figures are kept and the next report is measured from the second one.
  const PARTS = ['opening', 'openingTo', 'afternoon', 'afternoonTo', 'evening', 'eveningTo', 'closing', 'closingTo'];
  const isHandover = p => p.endsWith('To'), reportOf = p => p.replace(/To$/, '');
  const loggerOf = r => r.firstBy || r.by;
  // A saved report can be changed for a while, counted from when it was first saved; then it
  // locks for good. The security rules hold everyone to the same times.
  const editUntil = r => (r.firstAtMs || r.atMs) + (role === 'owner' ? 120 : 10) * 60000;
  const reportOpen = r => Date.now() < editUntil(r);
  const lockedText = () => role === 'owner' ? 'Locked. You can edit a report for 2 hours after it is first saved.' : 'Locked. Staff can edit a report for 10 minutes after it is first saved.';
  let countLockTimer = null;
  const PART_NAMES = { opening: 'Morning', afternoon: 'Afternoon', evening: 'Evening', closing: 'Night',
    openingTo: 'Morning handover', afternoonTo: 'Afternoon handover', eveningTo: 'Evening handover', closingTo: 'Night handover' };
  const PART_USUAL = { opening: '6:30 am', afternoon: '12 pm', evening: '6 pm', closing: '10 pm' }; // a guide until it's saved; then the real time shows
  const partsIn = c => PARTS.filter(p => c && c[p]);
  const partBefore = (c, part) => partsIn(c).filter(p => PARTS.indexOf(p) < PARTS.indexOf(part)).pop() || null;
  const partAfter = (c, part) => partsIn(c).find(p => PARTS.indexOf(p) > PARTS.indexOf(part)) || null;
  // The last report of an earlier day, to fill in the morning from.
  function lastReportBefore(day){
    const d = Object.keys(counts).filter(k => k < day && partsIn(counts[k]).length).sort().pop();
    return d ? { day: d, part: partsIn(counts[d]).pop(), report: counts[d][partsIn(counts[d]).pop()] } : null;
  }
  // The earlier day's last report, when someone else logged it: their Morning is a handover.
  function handedFrom(day){
    const prev = lastReportBefore(day);
    return prev && currentUser && loggerOf(prev.report) !== currentUser.uid ? prev : null;
  }
  // The profit logged between an earlier day's report and this morning's.
  function profitSince(prev, day, soFar){
    const between = transactions.filter(t =>{ const d = dayKey(new Date(t.date)); return !t.deleted && d > prev.day && d < day; }).reduce((a, t)=> a + t.netProfit, 0);
    return money2(dayProfit(prev.day).profit - (prev.report.profit || 0) + between + soFar);
  }
  // Transactions are often logged after a report is saved, so the owner can choose, in Settings,
  // which report each one counts in (countIn). Without that, it's the first report saved after it.
  const reportRank = (day, part) => day + '/' + PARTS.indexOf(part);
  const profitTakenAt = r => r.owedAtMs || r.firstAtMs || r.atMs;
  // Whether a report's own figure, taken when it was saved, already had this transaction. (A past
  // day's Morning is the start of that day, before any.)
  const hadIt = (t, day, r) => (dayKey(new Date(t.date)) !== day || r.txCount !== 0) && Date.parse(t.date) <= profitTakenAt(r);
  // Kept from one look to the next: there can be thousands of transactions, and few moved.
  let movedFrom = null, moved = [];
  const movedTx = () =>{ if(movedFrom !== transactions){ movedFrom = transactions; moved = transactions.filter(t => t.countIn); } return moved.filter(t => !t.deleted); };
  // What the moved ones add to a report's own figure, or take from it.
  function movedProfit(day, part){
    const r = (counts[day] || {})[part], rank = reportRank(day, part);
    if(!r) return 0;
    return money2(movedTx().reduce((sum, t)=>{
      const counted = reportRank(t.countIn.day, t.countIn.part) <= rank, had = hadIt(t, day, r);
      return sum + (counted && !had ? t.netProfit : !counted && had && dayKey(new Date(t.date)) === day ? -t.netProfit : 0);
    }, 0));
  }
  // The profit logged between an earlier day's report and this morning's.
  const handedProfit = (from, day) => money2(from.profit + movedProfit(day, 'opening') - movedProfit(from.day, from.part));
  // The report a transaction counts in: the one chosen, or the first saved after it that day.
  function reportFor(t){
    if(t.countIn) return t.countIn;
    const day = dayKey(new Date(t.date)), c = counts[day], part = partsIn(c).find(p => !isHandover(p) && hadIt(t, day, c[p]));
    return part ? { day, part } : null;
  }
  const firstAt = r => r.firstAtMs || r.atMs;
  // Under a report's profit: what was logged after it was saved. The owner taps it to choose.
  function lateHtml(day, part){
    const r = counts[day][part], day2 = transactions.filter(t => !t.deleted && !t.imported && dayKey(new Date(t.date)) === day);
    const next = partsIn(counts[day]).find(p => !isHandover(p) && PARTS.indexOf(p) > PARTS.indexOf(part)), end = next ? firstAt(counts[day][next]) : Infinity;
    const here = t => t.countIn && t.countIn.day === day && t.countIn.part === part;
    const into = movedTx().filter(t => here(t) && !hadIt(t, day, r)), late = day2.filter(t => !t.countIn && !hadIt(t, day, r) && Date.parse(t.date) < end);
    const profitOf = l => signedFmt(money2(l.reduce((a, t)=> a + t.netProfit, 0)));
    // Already sorted by the owner, and the rest count in a later saved report: nothing left to ask.
    const settled = into.length && next;
    return (into.length ? `<div class="count-line later"><span>Includes ${into.length} logged later</span><strong>${profitOf(into)}</strong></div>` : '')
      + (late.length && !settled && role === 'owner' ? `<button type="button" class="count-line later" id="lateMoveBtn"><span>${late.length} logged later, not included ›</span><strong>${profitOf(late)}</strong></button>` : '');
  }
  function openReportMoves(day){
    $('#moveDay').value = day; moveTicked.clear(); cashStatus('#moveStatus', '');
    openSettingsAt('setCatMoves');
    renderMoves();
  }

  // --- Capital: what the shop should hold, and what the owner puts in and takes out
  // Taken out (or put in) between two moments: the report after it expects that much less (or more).
  const movedBetween = (list, afterMs, untilMs) => money2((list || []).filter(t => t.atMs > afterMs && t.atMs <= untilMs).reduce((a, t)=> a + t.amount, 0));
  const tookBetween = (afterMs, untilMs) => movedBetween(settings.takeOuts, afterMs, untilMs), putInBetween = (afterMs, untilMs) => movedBetween(settings.addIns, afterMs, untilMs);
  const handedMoved = (between, from, day) =>{ const was = (counts[from.day] || {})[from.part], now = (counts[day] || {}).opening; return was && now ? between(profitTakenAt(was), profitTakenAt(now)) : 0; };
  const aboveText = n => n < 0 ? 'Below capital' : 'In profit';
  // Where the shop stands now: the latest report, less anything taken out since and plus anything put in.
  function shopNow(){
    if(!countsReady || !pendingReady) return null;
    const day = Object.keys(counts).filter(d => partsIn(counts[d]).length).sort().pop();
    if(!day) return null;
    const part = partsIn(counts[day]).pop(), r = countCompare(day, part), x = counts[day][part], took = tookBetween(profitTakenAt(x), Infinity), putIn = putInBetween(profitTakenAt(x), Infinity);
    return { day, part, at: x.firstAtMs || x.atMs, total: money2(r.total - took + putIn), inHand: money2(r.total - r.pending - took + putIn), pending: r.pending, took, putIn };
  }
  // On a report, for the owner: how it stood against the capital. Tapping it is the way to take money out.
  // Money added later had not raised the capital yet.
  const capitalLine = (total, x) =>{
    if(role !== 'owner' || !settings.capital) return '';
    const above = money2(total + putInBetween(profitTakenAt(x), Infinity) - settings.capital);
    return `<button type="button" class="count-line later capital-line${above < 0 ? ' below' : ''}"><span>${aboveText(above)} ›</span><strong>${fmt(Math.abs(above))}</strong></button>`;
  };
  function openSettingsAt(cat){
    // Straight to the section, without the menu sliding in first.
    const root = document.documentElement;
    root.classList.add('side-now'); setTimeout(()=> root.classList.remove('side-now'), 60);
    openSide();
    if($('#settingsContent').style.display !== 'block') $('#settingsToggle').click();
    if(settingsPage !== cat) $(`#${cat} .settings-row`).click();
  }
  const localStamp = ms => { const d = new Date(ms); return `${dayKey(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  let capitalDraft = false, takeWhenSet = false, addWhenSet = false;
  // Why an amount can't be taken out, if it can't. One from before the last report is already
  // in what that report counted, so today's profit doesn't limit it.
  function takeTooMuch(want, now){
    if(!want || !now || !settings.capital) return '';
    if(takeWhenSet && new Date($('#takeWhen').value).getTime() <= now.at) return '';
    const profit = money2(now.total - settings.capital);
    return want > now.inHand ? `That's more than the ${fmt(now.inHand)} the shop has in cash and terminals.` : want > profit ? `Only ${fmt(Math.max(0, profit))} is profit. The rest is your capital.` : '';
  }
  function renderCapital(){
    if(role !== 'owner') return;
    if(!capitalDraft) $('#capitalAmount').value = settings.capital ? settings.capital.toLocaleString('en-US') : '';
    const typed = money2(numVal('#capitalAmount') || 0);
    $('#capitalSaveBtn').disabled = typed === (settings.capital || 0);
    $('#capitalSaveBtn').textContent = settings.capital && typed === settings.capital ? 'Saved' : 'Save';
    // Raised: was the difference put into the shop, or is the figure only being corrected?
    const raised = settings.capital && typed > settings.capital ? money2(typed - settings.capital) : 0, addOn = $('#addMoneyOn').checked;
    $('#addMoney').hidden = !raised;
    $('#addMoneyLabel').textContent = `I added this ${fmt(raised)} to the shop`;
    $('#addWhenField').hidden = !addOn;
    $('#addMoneyHint').textContent = addOn ? "The next report expects it, so the shop doesn't look over. Your team sees the amount." : 'Only the figure changes. Reports stay as they are.';
    const now = shopNow(), above = now && settings.capital ? money2(now.total - settings.capital) : null;
    $('#capitalDesc').textContent = settings.capital ? fmt(settings.capital) : 'Not set';
    const top = $('#settingsCapital');
    top.style.display = above === null ? 'none' : '';
    if(above !== null){
      top.classList.toggle('below', above < 0);
      top.innerHTML = `<span>${aboveText(above)}</span><span class="so-far">Total so far</span><strong>${fmt(Math.abs(above))}</strong><small>Last counted ${PART_NAMES[now.part]}, ${stampText(now.at)}</small>`;
    }
    const box = $('#capitalNow');
    box.style.display = above === null ? 'none' : '';
    if(above !== null){
      box.classList.toggle('below', above < 0);
      box.innerHTML = `<span>${aboveText(above)}</span><span class="so-far">Total so far</span><strong>${fmt(Math.abs(above))}</strong><small>Last counted ${PART_NAMES[now.part]}, ${stampText(now.at)}${now.took ? `, less ${fmt(now.took)} taken out since` : ''}${now.putIn ? `, plus ${fmt(now.putIn)} added since` : ''}.${now.pending ? ` Includes ${fmt(now.pending)} pending.` : ''}</small>`;
    }
    const today = localStamp(Date.now()), weekStart = new Date(); // weeks start on Monday, like This Week above
    weekStart.setHours(0, 0, 0, 0); weekStart.setDate(weekStart.getDate() - (weekStart.getDay() + 6) % 7);
    $('#takeWhen').max = today;
    $('#addWhen').max = today;
    if(!takeWhenSet) $('#takeWhen').value = today;
    if(!addWhenSet) $('#addWhen').value = today;
    // Only profit can be taken out: with none, there's a line saying why in place of the form.
    const open = above > 0;
    $('#takeForm').hidden = !open; $('#takeClosed').hidden = open;
    $('#takeClosed').textContent = open ? '' : !settings.capital ? 'Set your capital first. What the shop holds above it is your profit, and you can take it out here.'
      : !now ? 'This opens once a daily report shows the shop is in profit.' : 'No profit to take out right now. This opens once the shop holds more than your capital.';
    // What taking it would leave, before it's taken.
    const want = money2(numVal('#takeAmount') || 0), wrong = takeTooMuch(want, now), note = $('#takeLeaves');
    note.className = 'hint centered' + (wrong ? ' warn' : '');
    note.textContent = wrong || (want && open ? `Leaves ${fmt(Math.max(0, money2(above - want)))} in profit.` : '');
    $('#takeBtn').disabled = !!wrong;
    // What was put in or taken out, newest first. Taking out is a history: nothing in it is removed.
    const showList = (sel, all, title, name, sign, remove) =>{
      const list = (all || []).slice().sort((a, b)=> b.atMs - a.atMs), root = $(sel);
      const sum = money2(list.filter(t => t.atMs >= weekStart.getTime()).reduce((a, t)=> a + t.amount, 0));
      const html = !list.length ? '' : `<div class="count-line"><span>${title}</span><strong>${fmt(sum)}</strong></div>` + list.slice(0, root.dataset.all ? list.length : 20).map(t =>
        `<div class="took-item"><span>${escapeHtml(t.note || name)}<small>${stampText(t.atMs)}</small></span><strong>${sign}${fmt(t.amount)}</strong>${remove ? `<button type="button" data-id="${escapeHtml(t.id)}">Remove</button>` : ''}</div>`).join('') + (list.length > 20 && !root.dataset.all ? `<button class="log-more" type="button">Show all ${list.length}</button>` : '');
      if(root._html === html) return;
      root._html = html; root.innerHTML = html;
      const more = root.querySelector('.log-more');
      if(more) more.addEventListener('click', ()=>{ root.dataset.all = '1'; renderCapital(); });
      root.querySelectorAll('.took-item button').forEach(b => b.addEventListener('click', ()=> armTapTwice(b, 'Remove', 'Tap again', ()=>{ remove(b.dataset.id); saveSettings(); renderCapital(); renderCount(); })));
    };
    showList('#takeList', settings.takeOuts, 'This week', 'Money taken out', '−');
    $('#takeList').closest('.settings-section').hidden = !(settings.takeOuts || []).length;
    renderTakeUndo();
    // Adding it raised the capital, so removing it lowers the capital again.
    showList('#addList', settings.addIns, 'Added this week', 'Money added', '+', id =>{
      const gone = (settings.addIns || []).find(t => t.id === id);
      if(!gone) return;
      settings.addIns = settings.addIns.filter(t => t.id !== id);
      settings.capital = Math.max(0, money2(settings.capital - gone.amount)); capitalDraft = false;
      cashStatus('#capitalStatus', `Removed ✓ Your capital is now ${fmt(settings.capital)}.`, 'deepgreen');
    });
  }
  // A slip (₦80,000 for ₦8,000) can be undone for a few minutes, by the form it was made in.
  // (An id starts with when it was entered, which the date chosen for it needn't match.)
  const UNDO_MS = 10 * 60000, enteredAt = t => parseInt(String(t.id).slice(0, -4), 36) || 0;
  let undoTimer = null;
  function renderTakeUndo(){
    const box = $('#takeUndo'), last = (settings.takeOuts || []).slice().sort((a, b)=> enteredAt(b) - enteredAt(a))[0], left = last ? enteredAt(last) + UNDO_MS - Date.now() : 0;
    clearTimeout(undoTimer);
    box.hidden = !(left > 0 && left <= UNDO_MS);
    if(box.hidden){ box.dataset.id = ''; return; }
    undoTimer = setTimeout(renderTakeUndo, left + 50);
    if(box.dataset.id === last.id) return;
    box.dataset.id = last.id;
    box.innerHTML = `<span>Entered ${fmt(last.amount)} by mistake?</span><button type="button">Undo</button>`;
    const b = box.querySelector('button');
    b.addEventListener('click', ()=> armTapTwice(b, 'Undo', 'Tap again', ()=>{
      settings.takeOuts = (settings.takeOuts || []).filter(t => t.id !== last.id);
      saveSettings(); renderCapital(); renderCount();
      cashStatus('#takeStatus', `Undone ✓ ${fmt(last.amount)} is back in profit.`, 'deepgreen');
    }));
  }
  [['#capitalAmount', ()=>{ capitalDraft = true; cashStatus('#capitalStatus', ''); }], ['#takeAmount', null], ['#takeWhen', ()=>{ takeWhenSet = true; }], ['#addWhen', ()=>{ addWhenSet = true; }], ['#addMoneyOn', null]].forEach(([sel, was]) =>{
    if(/Amount$/.test(sel)) attachCommaFormatting($(sel));
    $(sel).addEventListener('input', ()=>{ if(was) was(); renderCapital(); });
  });
  $('#setCatCapital .perf-section-toggle').addEventListener('click', renderCapital);
  $('#capitalSaveBtn').addEventListener('click', ()=>{
    const typed = money2(numVal('#capitalAmount') || 0), amount = settings.capital && typed > settings.capital && $('#addMoneyOn').checked ? money2(typed - settings.capital) : 0;
    const when = addWhenSet ? new Date($('#addWhen').value).getTime() : Date.now();
    if(amount && (!when || when > Date.now() + 60000)) return cashStatus('#capitalStatus', "Choose when you added it. It can't be later than now.", 'error');
    if(amount) settings.addIns = (settings.addIns || []).concat({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), amount, atMs: when }).sort((a, b)=> a.atMs - b.atMs);
    settings.capital = typed;
    capitalDraft = addWhenSet = false; $('#addMoneyOn').checked = true;
    saveSettings(); renderCapital(); renderCount();
    cashStatus('#capitalStatus', amount ? `Capital saved ✓ The report after it expects the ${fmt(amount)} you added.` : settings.capital ? 'Capital saved ✓' : 'Capital cleared ✓', 'deepgreen');
  });
  $('#takeBtn').addEventListener('click', ()=>{
    const amount = money2(numVal('#takeAmount') || 0), when = takeWhenSet ? new Date($('#takeWhen').value).getTime() : Date.now(), note = $('#takeNote').value.trim();
    if(!amount) return cashStatus('#takeStatus', 'Enter the amount you took out.', 'error');
    if(takeTooMuch(amount, shopNow())) return renderCapital();
    if(!when || when > Date.now() + 60000) return cashStatus('#takeStatus', "Choose when you took it out. It can't be later than now.", 'error');
    armTapTwice($('#takeBtn'), 'Take out', `Tap again to take out ${fmt(amount)}`, ()=>{
      settings.takeOuts = (settings.takeOuts || []).concat({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), amount, note, atMs: when }).sort((a, b)=> a.atMs - b.atMs);
      $('#takeAmount').value = ''; $('#takeNote').value = ''; takeWhenSet = false;
      saveSettings(); renderCapital(); renderCount();
      cashStatus('#takeStatus', `${fmt(amount)} taken out ✓ The report after it takes it into account.`, 'deepgreen');
    });
  });

  // Settings > Transactions in reports: tick transactions, then tap the report they count in.
  const moveTicked = new Set();
  function moveList(){
    const day = $('#moveDay').value, next = new Date(day + 'T12:00:00'); next.setDate(next.getDate() + 1);
    const nextDay = dayKey(next), nextFirst = partsIn(counts[nextDay])[0], end = Math.min(next.getTime(), nextFirst ? firstAt(counts[nextDay][nextFirst]) : Infinity);
    // Newest first, like the Transaction Log.
    const list = transactions.filter(t => !t.deleted && !t.imported).sort((a, b)=> a.date < b.date ? 1 : a.date > b.date ? -1 : 0), on = t => dayKey(new Date(t.date));
    const same = list.filter(t => on(t) === day && (!t.countIn || t.countIn.day === day));
    // Logged after midnight, or the next morning before its first report: these can be this day's too.
    const after = list.filter(t => on(t) === nextDay && (t.countIn ? t.countIn.day === day : partsIn(counts[day]).length && Date.parse(t.date) < end));
    return { day, same, after };
  }
  function renderMoves(){
    const root = $('#moveList');
    if(role !== 'owner' || root.offsetParent === null) return;
    const today = dayKey(new Date()), box = $('#moveDay');
    box.max = today;
    if(!box.value) box.value = today;
    const ready = countsReady && txReady, { day, same, after } = ready ? moveList() : { day: box.value, same: [], after: [] }, all = same.concat(after);
    [...moveTicked].forEach(id =>{ if(!all.some(t => t.id === id)) moveTicked.delete(id); });
    const profitOf = l => signedFmt(money2(l.reduce((a, t)=> a + t.netProfit, 0)));
    const row = t => `<label><input type="checkbox" data-id="${escapeHtml(t.id)}"${moveTicked.has(t.id) ? ' checked' : ''} /><span>${escapeHtml(typeLabel(t))} ${fmt(t.amount || 0)}<small>${escapeHtml(nameFor(t.loggedBy, t.loggedByName))} · ${stampText(Date.parse(t.date)).split(' · ')[1]}</small></span><strong>${signedFmt(t.netProfit)}</strong></label>`;
    // Under the report each one counts in; those still in none come first.
    const groups = moveGroups(day, same, after);
    const html = !ready ? '<div class="move-empty">Loading…</div>' : !all.length ? '<div class="move-empty">Nothing was logged on this day.</div>'
      : groups.filter(g => g.list.length).map(g => `<div class="move-group" data-group="${g.id}"><label class="move-head"><input type="checkbox" data-group="${g.id}"${g.list.every(t => moveTicked.has(t.id)) ? ' checked' : ''} /><span>${g.name}</span><strong>${g.list.length} · ${profitOf(g.list)}</strong></label>${g.list.map(row).join('')}</div>`).join('');
    if(root._html !== html){ const top = root.scrollTop; root._html = html; root.innerHTML = html; root.scrollTop = top; }
    const ticked = all.filter(t => moveTicked.has(t.id));
    $('#movePartLabel').textContent = ticked.length ? `Move ${ticked.length} (${profitOf(ticked)} profit) to` : 'Tick transactions to move them';
    // Each report as it stands, so what a move changes shows straight away.
    $('#movePart').querySelectorAll('button').forEach(b =>{
      const part = b.dataset.val, list = groups.find(g => g.id === part).list, saved = ready && pendingReady && (counts[day] || {})[part], v = saved && verdictOf(day, part);
      b.disabled = !ticked.length;
      const now = `${PART_NAMES[part]}<small><span>${list.length ? `${list.length} · ${profitOf(list)}` : 'None'}</span></small><small class="${v ? 'count-' + v.cls : ''}">${v ? v.text.replace(/^(Over|Short) by /, '$1 ') : saved ? 'Saved' : 'Not saved'}</small>`;
      if(b._html !== now){ b._html = now; b.innerHTML = now; }
    });
  }
  function moveGroups(day, same, after){
    const to = t =>{ const at = reportFor(t); return at && at.day === day ? at.part : dayKey(new Date(t.date)) === day ? 'none' : 'next'; };
    const all = same.concat(after);
    return [['none', 'Not in a report yet'], ['next', 'Logged the next day']].concat(['opening', 'afternoon', 'evening', 'closing'].map(p => [p, PART_NAMES[p]]))
      .map(([id, name]) => ({ id, name, list: all.filter(t => to(t) === id) }));
  }
  $('#moveDay').addEventListener('change', ()=>{ const box = $('#moveDay'); if(box.value > box.max) box.value = box.max; moveTicked.clear(); cashStatus('#moveStatus', ''); renderMoves(); });
  $('#setCatMoves .perf-section-toggle').addEventListener('click', renderMoves);
  $('#moveList').addEventListener('change', e =>{
    const { id, group } = e.target.dataset, put = x => moveTicked[e.target.checked ? 'add' : 'delete'](x);
    if(id) put(id);
    else if(group){ const { day, same, after } = moveList(); moveGroups(day, same, after).find(g => g.id === group).list.forEach(t => put(t.id)); }
    cashStatus('#moveStatus', '');
    renderMoves();
  });
  $('#movePart').addEventListener('click', e =>{
    const b = e.target.closest('button');
    if(!b || b.disabled || role !== 'owner') return;
    const { day, same, after } = moveList(), part = b.dataset.val, ticked = same.concat(after).filter(t => moveTicked.has(t.id));
    const change = ticked.filter(t =>{ const at = reportFor(t); return !at || at.day !== day || at.part !== part; });
    const said = `${ticked.length} moved to`;
    for(let i = 0; i < change.length; i += 400){
      const batch = fb.writeBatch(fb.db);
      change.slice(i, i + 400).forEach(t => batch.update(bdoc('transactions', t.id), { countIn: { day, part }, changedAt: fb.serverTimestamp() }));
      batch.commit().catch(err => cashStatus('#moveStatus', 'Not saved: ' + err.message, 'error'));
    }
    if(change.length) logActivity('settings', `${change.length} transaction${change.length === 1 ? '' : 's'} counted in ${PART_NAMES[part]} · ${dayText(day)}`);
    moveTicked.clear();
    markLocal(change.map(t => t.id), { countIn: { day, part } });
    renderMoves();
    cashStatus('#moveStatus', `${said} ${PART_NAMES[part]} ✓`, 'deepgreen');
  });
  // The whole shop's profit for the day, whatever the Filter is set to.
  function dayProfit(day){
    const list = transactions.filter(t => !t.deleted && dayKey(new Date(t.date)) === day);
    return { profit: money2(list.reduce((a, t)=> a + t.netProfit, 0)), n: list.length };
  }
  // What a report stands on: everything owed, and the profit already logged, at the moment it's
  // saved. Correcting a Morning or Afternoon keeps the first moment, once more has been logged
  // since; correcting a Night counts the day again. A past day's Morning is the start of that day.
  function reportBase(day, part, c){
    const saved = c[part], p = dayProfit(day), today = day === dayKey(new Date());
    if(part !== 'closing'){
      if(saved && (partAfter(c, part) || !today || p.n !== (saved.txCount || 0))) return { owed: saved.owed || null, owedAtMs: saved.owedAtMs || saved.firstAtMs || saved.atMs, profit: saved.profit || 0, txCount: saved.txCount || 0 };
      if(!today) return { owed: null, profit: 0, txCount: 0 };
    }
    const owed = {};
    allPending().forEach(x => { owed[x.id] = owedLeft(x); });
    return { owed, owedAtMs: Date.now(), profit: p.profit, txCount: p.n };
  }
  // What was owed at a report. An older debt written down later still counts; one removed as a
  // mistake doesn't, and one corrected since counts as corrected. (Mornings saved by earlier versions: what was owed as the day began.)
  function reportPending(day, part, r){
    if(part === 'closing') return pendingOn(day);
    if(!r.owed) return pendingOn(day, true);
    const at = r.owedAtMs || r.firstAtMs || r.atMs;
    const corrected = p => (p.edits || []).filter(x => x.atMs > at).reduce((a, x)=> a + x.to - x.from, 0);
    return money2(allPending().reduce((sum, p)=> sum + (p.id in r.owed ? r.owed[p.id] + corrected(p) : p.givenDay < day ? p.amount : 0), 0));
  }
  // Payments that were only being written down, not made that day: said so when they were recorded.
  // Before that was asked: marked paid within minutes of the debt being raised (14,000 left becomes
  // 20,000 with 6,000 paid), or of an older debt being added. No money came in, so none is expected.
  const OLD_PAID_WITHIN = 10 * 60000;
  function oldPaid(p, x){
    if(x.old !== undefined) return x.old ? x.amount : 0;
    const edits = p.edits || [], added = p.createdAt ? p.createdAt.toMillis() : 0;
    const raised = edits.map(e => ({ at: e.atMs, by: e.to - e.from }));
    if(added && p.givenDay < dayKey(new Date(added))) raised.unshift({ at: added, by: edits.length ? edits[0].from : p.amount });
    const pays = (p.payments || []).map(y => ({ of: y, at: y.atMs, left: y.old === undefined ? y.amount : 0, was: 0 }));
    raised.filter(e => e.by > 0).forEach(e => pays.filter(y => y.at >= e.at && y.at <= e.at + OLD_PAID_WITHIN).forEach(y =>{
      const n = Math.min(e.by, y.left);
      e.by -= n; y.left -= n; y.was += n;
    }));
    return pays.find(y => y.of === x).was;
  }
  // How Pending changed between a report (base, saved for baseDay) and the one being saved for day,
  // leaving out what moved money: customers paying, and cash given to them. Those change the cash or
  // a terminal by as much, so the total stays the same. What's left is debts corrected, older ones
  // added, ones removed as mistakes and old payments written down: the total changes, but no money did.
  function pendingFixed(base, baseDay, day, part, now){
    if(!base.owed || savedPending(base) === undefined) return null;
    const at = profitTakenAt(base), late = dayKey(new Date(at)) > baseDay; // a Night saved after midnight is still that day's
    const since = x => (late ? x.day > baseDay : x.atMs > at) && (part !== 'closing' || x.day <= day);
    let fixed = now - savedPending(base), old = 0;
    allPending(true).forEach(p =>{
      const known = p.id in base.owed && !(late && p.givenDay > baseDay);
      if(!known && p.givenDay > day) return;
      // Cash handed out since. (Dated an earlier day than it was added, it had gone by that report.)
      if(!known && !p.deleted && p.givenDay >= baseDay && !(p.createdAt && p.givenDay < dayKey(new Date(p.createdAt.toMillis())))) fixed -= p.edits && p.edits.length ? p.edits[0].from : p.amount;
      (p.payments || []).filter(since).forEach(x =>{ const o = oldPaid(p, x); old += o; fixed += x.amount - o; });
    });
    return { corrected: money2(fixed), oldPaid: money2(old) };
  }
  // The same for reports saved before that was kept with them.
  function oldPaidBetween(base, to){
    const from = profitTakenAt(base);
    return !base.owed ? 0 : money2(allPending().reduce((sum, p)=> sum + (p.payments || []).filter(x => x.atMs > from && x.atMs <= to).reduce((a, x)=> a + oldPaid(p, x), 0), 0));
  }
  // What a saved report said was owed. It stays as it was, whatever is corrected, removed or
  // written down again under Pending later. (Mornings used to keep only who owed what.)
  const savedPending = r => r.pending !== undefined ? r.pending : r.owed ? money2(Object.values(r.owed).reduce((a, n)=> a + n, 0)) : undefined;
  // The pending a report is about to be saved with. An edit that keeps its first moment keeps this too.
  const keepsMoment = (part, base, saved) => part !== 'closing' && !!saved && base.owedAtMs === profitTakenAt(saved);
  const pendingToSave = (day, part, base, saved) => keepsMoment(part, base, saved) && savedPending(saved) !== undefined ? savedPending(saved) : reportPending(day, part, base);
  // Everything a report is saved with besides what was counted.
  function fillReport(data, day, part, c, before){
    const saved = c[part], base = reportBase(day, part, c), kept = keepsMoment(part, base, saved);
    Object.assign(data, base);
    data.pending = pendingToSave(day, part, base, saved);
    if(before){
      Object.assign(data, { basePart: before, basePending: kept && saved.basePending !== undefined ? saved.basePending : before === 'closing' ? c.closing.pending : reportPending(day, before, c[before]), baseProfit: c[before].profit || 0, added: (saved || {}).added || 0, takenOut: (saved || {}).takenOut || 0 }); // only older reports have any: it's in Settings, Capital now
      const fixed = kept ? { corrected: saved.corrected, oldPaid: saved.oldPaid } : pendingFixed(c[before], day, day, part, data.pending);
      if(fixed) ['corrected', 'oldPaid'].forEach(k =>{ if(fixed[k] !== undefined) data[k] = fixed[k]; });
    }
    const prev = part === 'opening' && !saved ? handedFrom(day) : null;
    if(prev) data.from = { day: prev.day, part: prev.part, by: loggerOf(prev.report), total: countCompare(prev.day, prev.part).total, profit: profitSince(prev, day, data.profit) };
    else if(saved && saved.from) data.from = Object.assign({}, saved.from);
    if(data.from && !kept){
      const was = (counts[data.from.day] || {})[data.from.part], fixed = was && pendingFixed(was, data.from.day, day, part, data.pending);
      if(fixed) data.from.corrected = fixed.corrected;
    }
    return data;
  }
  // The report a saved one was compared with (Nights saved by earlier versions: the Morning).
  function comparedWith(c, part){
    const r = c[part], base = r.basePart || (r.openingPending !== undefined ? 'opening' : null);
    return base && c[base] ? base : null;
  }
  const countInput = key => document.querySelector(`#countFields input[data-key="${CSS.escape(key)}"]`);
  const countVal = key => { const el = countInput(key); return el ? money2(parseFloat(el.value.replace(/,/g, '')) || 0) : 0; };

  function renderCount(){
    if(!role) return;
    const today = dayKey(new Date());
    $('#countDay').max = today;
    $('#countDay').min = toDateInputValue(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - COUNT_DAYS_BACK));
    // Past midnight: move on to the new day, unless another day was picked.
    if(today !== lastToday){ if($('#countDay').value === lastToday) $('#countDay').value = today; if($('#pendingGiven').value === lastToday) $('#pendingGiven').value = today; lastToday = today; }
    if(cashError || !countsReady || !pendingReady){
      $('#countForm').style.display = 'none';
      $('#countHint').textContent = cashError ? NOT_READY_MSG : 'Loading…';
      $('#countSub').textContent = cashError ? 'Not available yet' : '';
      $('#countResult').innerHTML = '';
      return;
    }
    const day = countDay(), c = counts[day] || {};
    if(isHandover(countPart) && (c[countPart] ? !countEditing : !c[reportOf(countPart)])) countPart = reportOf(countPart);
    const saved = c[countPart];
    if(saved && countEditing && !reportOpen(saved)){ countEditing = false; cashStatus('#countStatus', ''); return renderCount(); }
    // Locks by itself, even with the card left open.
    clearTimeout(countLockTimer);
    const locks = [c[countPart], c[countPart + 'To']].filter(r => r && reportOpen(r)).map(editUntil);
    if(locks.length) countLockTimer = setTimeout(renderCount, Math.max(0, Math.min(...locks) - Date.now()) + 50);
    const showForm = !saved || countEditing;
    $('#countPart').querySelectorAll('button').forEach(b =>{
      const r = c[b.dataset.val], when = r ? stampText(r.firstAtMs || r.atMs).split(' · ') : ['Usually', PART_USUAL[b.dataset.val]];
      b.classList.toggle('active', b.dataset.val === reportOf(countPart));
      b.innerHTML = `${PART_NAMES[b.dataset.val]}<small>${when.map(w => `<span>${w}</span>`).join(' ')}</small>`;
    });
    $('#countForm').style.display = showForm ? '' : 'none';
    // Rebuild the boxes only when what they're for changes, so typing is never wiped.
    const terminals = countTerminals(saved);
    const prev = lastReportBefore(day), before = partBefore(c, countPart), after = partAfter(c, countPart), name = PART_NAMES[countPart];
    const handed = countPart === 'opening' && !saved ? handedFrom(day) : null;
    renderHandover(day, c);
    const key = JSON.stringify([bizId, day, countPart, showForm, terminals, countPart === 'opening' && prev ? prev.day : '', before]);
    if(key !== countFormKey){
      const kept = {};
      const was = countFormKey ? JSON.parse(countFormKey) : [], now = JSON.parse(key);
      const samePlace = was.slice(0, 4).join() === now.slice(0, 4).join(), samePrefill = samePlace && was[5] === now[5];
      if(samePlace) document.querySelectorAll('#countFields input').forEach(i => { kept[i.dataset.key] = i.value; });
      countFormKey = key;
      const from = saved || (countPart === 'opening' && prev && !handed ? prev.report : null);
      const start = {};
      const parts = cashPartsOf(from), used = handed ? cashPartsOf(handed.report).length : before && !saved ? cashPartsOf(c[before]).length : parts.length;
      // Four, or as many as the last report used when that was more. Boxes added or removed (✕) on this form stay that way.
      cashBoxes = samePrefill ? cashBoxes : Math.max(samePlace ? cashBoxes : CASH_BOXES_START, used);
      parts.forEach((n, i) => { start['cash:' + i] = n; });
      if(from){ from.terminals.forEach(t => { start['t:' + t.id] = t.amount; }); }
      const box = (k, label) => `<div class="field"><label>${escapeHtml(label)} (₦)</label><input type="text" inputmode="decimal" autocomplete="off" data-key="${escapeHtml(k)}" placeholder="0" /></div>`;
      const cashBox = i => `<div class="cash-box">${box('cash:' + i, 'Cash ' + (i + 1))}<button type="button" class="cash-box-x" aria-label="Remove Cash ${i + 1}" title="Remove">✕</button></div>`;
      // Each kind of money in its own group, with what it comes to so far.
      const group = (title, inside, sumId) => `<div class="count-group" role="group" aria-label="${title}"><div class="count-group-head"><span>${title}</span><strong id="${sumId}">₦0</strong></div>${inside}</div>`;
      $('#countFields').innerHTML = group('Terminals', `<div class="row2">${terminals.map(t => box('t:' + t.id, t.name)).join('')}</div>`, 'countTerminalsSum')
        + group('Cash at hand', `<div class="row2" id="cashBoxes">${Array.from({ length: cashBoxes }, (_, i) => cashBox(i)).join('')}</div>
        <button class="add-transfer" id="addCashBoxBtn" type="button">+ Add 2 more cash boxes</button>`, 'countCashSum');
      const addCash = $('#addCashBoxBtn');
      const wireBox = i =>{ attachCommaFormatting(i); i.addEventListener('input', renderCountTotals); };
      // The ✕ is hidden while only one box is left.
      const showCashButtons = ()=>{
        addCash.style.display = cashBoxes >= CASH_BOXES_MAX ? 'none' : '';
        $('#cashBoxes').classList.toggle('only-one', cashBoxes === 1);
      };
      addCash.addEventListener('click', ()=>{
        const add = Math.min(2, CASH_BOXES_MAX - cashBoxes);
        for(let n = 0; n < add; n++) $('#cashBoxes').insertAdjacentHTML('beforeend', cashBox(cashBoxes + n));
        cashBoxes += add;
        cashInputs().slice(-add).forEach(wireBox);
        showCashButtons();
      });
      $('#cashBoxes').addEventListener('click', e =>{
        const x = e.target.closest('.cash-box-x');
        if(!x || cashBoxes === 1) return;
        x.closest('.cash-box').remove();
        // Number the ones left 1, 2, 3… again.
        const left = $('#cashBoxes').querySelectorAll('.cash-box');
        left.forEach((el, i)=>{
          el.querySelector('input').dataset.key = 'cash:' + i;
          el.querySelector('label').textContent = `Cash ${i + 1} (₦)`;
          el.querySelector('.cash-box-x').setAttribute('aria-label', 'Remove Cash ' + (i + 1));
        });
        cashBoxes = left.length;
        showCashButtons();
        renderCountTotals();
      });
      showCashButtons();
      document.querySelectorAll('#countFields input').forEach(i =>{
        wireBox(i);
        const v = start[i.dataset.key];
        i.value = i.dataset.key in kept && (samePrefill || kept[i.dataset.key] !== '') ? kept[i.dataset.key] : (v || v === 0) ? Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '';
      });
    }
    // Reports are saved in order, and an Afternoon or Evening only on its day: what was logged and owed by
    // then can't be worked out later.
    const blocked = saved ? '' : after ? `${PART_NAMES[after]} is already saved, so ${name} can't be added now.`
      : countPart !== 'opening' && countPart !== 'closing' && !saved && day !== today ? `The ${name} report can only be saved on its own day.` : '';
    const logged = !before && !saved && day === today ? dayProfit(day).n : 0;
    const filled = countPart === 'opening' && prev && !saved && !handed ? `Filled in from ${PART_NAMES[prev.part]} on ${dayText(prev.day)}. ` : '';
    $('#countHint').textContent = !showForm ? '' : blocked ? blocked
      : isHandover(countPart) && !saved ? `Taking over from ${nameFor(loggerOf(c[before]))}. Count and enter what you have right now, even if nothing changed.`
      : handed ? `Taking over from ${nameFor(loggerOf(handed.report))}, who saved ${PART_NAMES[handed.part]} on ${dayText(handed.day)}. Count and enter what you have right now, even if nothing changed.`
      : logged ? `${filled}${logged} transaction${logged === 1 ? ' is' : 's are'} already logged today, so enter what you have right now.`
      : filled ? filled + 'Check each one before saving.'
      : before ? `What you have right now. It's compared with ${PART_NAMES[before]}.`
      : countPart === 'opening' ? 'What you had before the first transaction of the day.' : 'What you have right now.';
    // Left alone between its two taps, unless it's now for the other part or day.
    const saveBtn = $('#countSaveBtn'), saveFor = day + countPart;
    if(saveBtn.dataset.armed !== '1' || saveBtn.dataset.for !== saveFor){
      clearTimeout(saveBtn._armTimer);
      saveBtn.dataset.armed = '0'; saveBtn.dataset.for = saveFor; saveBtn.classList.remove('armed');
      saveBtn.textContent = 'Save ' + name;
    }
    $('#countSaveBtn').disabled = !!blocked;
    renderCountTotals();
    renderCountResult();
    renderCountSummary();
  }
  // The heading and Past reports. Transactions logged later can change these too.
  function renderCountSummary(){
    renderMoves(); renderCapital();
    if(!role || cashError || !countsReady || !pendingReady) return;
    const today = dayKey(new Date());
    const days = Object.keys(counts).filter(d => partsIn(counts[d]).length).sort().reverse();
    $('#countHistoryWrap').style.display = days.length ? '' : 'none';
    $('#countHistory').innerHTML = days.map(d => `<div class="owed-item"><div class="owed-head"><span>${dayText(d)}</span></div>${partsIn(counts[d]).map(p =>{
      const r = countCompare(d, p), v = verdictOf(d, p), x = counts[d][p];
      return `<div class="count-line past-report" role="button" tabindex="0" data-day="${d}" data-part="${p}"><span>${PART_NAMES[p]}<small>${isHandover(p) ? 'Taken over' : 'Logged'} by ${escapeHtml(nameFor(loggerOf(x)))}</small><small>${stampText(x.firstAtMs || x.atMs)}</small></span><strong>${fmt(r.total)}${v ? `<small class="count-${v.cls}">${v.text}</small>` : ''}</strong></div>`;
    }).join('')}</div>`).join('');
    renderShortages(days);
    const t = counts[today] || {}, last = partsIn(t).pop(), lastCmp = last && verdictOf(today, last);
    $('#countSub').textContent = !last ? 'Not started today' : `${PART_NAMES[last]}: ${lastCmp ? lastCmp.text : 'saved'}`;
  }
  // For the owner: each person's short reports. When someone counts less than another person
  // handed over, it could be either of them, so those are listed apart and added to nobody.
  function renderShortages(days){
    if(role !== 'owner') return;
    const people = {}, handed = [];
    days.forEach(d => partsIn(counts[d]).forEach(p =>{
      const x = counts[d][p], who = loggerOf(x), diff = diffOf(d, p), base = comparedWith(counts[d], p);
      const from = isHandover(p) && base ? loggerOf(counts[d][base]) : !base && x.from ? x.from.by : who;
      const one = { d, p, diff, who, from }, me = people[who] = people[who] || { n: 0, list: [] };
      if(!isHandover(p)) me.n++;
      if(diff === null || diff > -1) return;
      if(from !== who) handed.push(one); else me.list.push(one);
    }));
    const sum = l => money2(l.reduce((a, x)=> a - x.diff, 0));
    const line = x => `<div class="count-line past-report" role="button" tabindex="0" data-day="${x.d}" data-part="${x.p}"><span>${dayText(x.d)}<small>${PART_NAMES[x.p]}${x.from !== x.who ? ` · ${escapeHtml(nameFor(x.from))} to ${escapeHtml(nameFor(x.who))}` : ''}</small></span><strong class="count-short">−${fmt(-x.diff)}</strong></div>`;
    const group = (name, meta, list) => list.length
      ? `<details class="short-item"><summary><span>${escapeHtml(name)}<small>${meta}</small></span><strong class="count-short">${fmt(sum(list))}</strong></summary>${list.map(line).join('')}</details>`
      : `<div class="short-item none"><span>${escapeHtml(name)}<small>${meta}</small></span><strong>None</strong></div>`;
    const rows = Object.keys(people).filter(u => people[u].n).sort((a, b)=> sum(people[b].list) - sum(people[a].list) || nameFor(a).localeCompare(nameFor(b)));
    const html = `<div class="hint">From your last ${days.length} day${days.length === 1 ? '' : 's'} with reports. Tap a name to see each shortage.</div>`
      + rows.map(u => group(nameFor(u), people[u].list.length ? `Short in ${people[u].list.length} of ${people[u].n} report${people[u].n === 1 ? '' : 's'}` : `${people[u].n} report${people[u].n === 1 ? '' : 's'}`, people[u].list)).join('')
      + (handed.length ? group('At handovers', 'Less than the person before handed over', handed) : '');
    const root = $('#shortList');
    $('#shortWrap').style.display = rows.length ? '' : 'none';
    if(root._html === html) return;
    root._html = html; root.innerHTML = html;
  }
  function renderCountTotals(){
    const day = countDay(), c = counts[day] || {}, pending = pendingToSave(day, countPart, reportBase(day, countPart, c), c[countPart]);
    const cash = cashEntered().reduce((a, n)=> a + n, 0);
    let inTerminals = 0;
    document.querySelectorAll('#countFields input[data-key^="t:"]').forEach(i => { inTerminals += countVal(i.dataset.key); });
    if($('#countCashSum')){ $('#countCashSum').textContent = fmt(cash); $('#countTerminalsSum').textContent = fmt(inTerminals); }
    $('#countPending').textContent = fmt(pending);
    $('#countTotal').textContent = fmt(cash + inTerminals + pending);
  }
  // How much a report is over by is for the owner: staff are only told it's in profit.
  function countVerdict(diff){
    return Math.abs(diff) < 1 ? { cls: 'ok', text: 'Balanced ✓' }
      : diff < 0 ? { cls: 'short', text: `Short by ${fmt(-diff)}` } : { cls: 'over', text: role === 'owner' ? `Over by +${fmt(diff)}` : 'In profit' };
  }
  // Someone else saved the latest report: offer to take over from them.
  function renderHandover(day, c){
    const root = $('#countHandover'), today = dayKey(new Date()), last = partsIn(c).pop(), taking = isHandover(countPart);
    // Until today has a report, yesterday's last one can be taken over too: that's this Morning.
    const latest = day === today || (!partsIn(counts[today]).length && (lastReportBefore(today) || {}).day === day);
    // Not on a report another one has followed: that shift is over.
    const over = !!c[countPart] && countPart !== last;
    const offer = latest && last && !isHandover(last) && loggerOf(c[last]) !== currentUser.uid && !taking && !countEditing && !over;
    // What was left for this person, over the report they are about to count.
    const brief = latest && !over && !countEditing && (offer || !c[countPart]) ? handBrief() : null, mine = latest && last && countPart === last && loggerOf(c[last]) === currentUser.uid && !countEditing;
    const briefHtml = brief ? `<div class="hand-brief">${THINK_ICON}<div><b>${escapeHtml(brief.text)}</b>${brief.lines.map(l => `<small>${lineHtml(l)}</small>`).join('')}<button type="button" id="handGotBtn">Got it</button></div></div>` : '';
    // Right under the report being taken over; above the boxes of any other.
    if((offer || mine) && countPart === last){ if($('#countResult').nextElementSibling !== root) $('#countResult').after(root); }
    else if($('#countHint').previousElementSibling !== root) $('#countHint').before(root);
    const html = (offer ? briefHtml + `<div class="handover"><span>${escapeHtml(nameFor(loggerOf(c[last])))} saved ${PART_NAMES[last]} at ${stampText(c[last].firstAtMs || c[last].atMs).split(' · ')[1]}.</span><button type="button" id="handoverBtn">Taking over? Enter what you have</button></div>`
      : taking && !c[countPart] ? '<div class="handover"><button type="button" id="handoverCancelBtn">Not taking over</button></div>' : mine ? '<div class="handover"><button type="button" id="handNoteBtn">Leave a note for the next person</button></div>' : '')
      + (!offer && brief ? briefHtml : '');
    if(root._html === html) return;
    root._html = html; root.innerHTML = html;
    const go = $('#handoverBtn'), cancel = $('#handoverCancelBtn'), got = $('#handGotBtn'), leave = $('#handNoteBtn');
    if(got) got.addEventListener('click', ()=>{ handGot(); renderCount(); bellSoon(); });
    if(leave) leave.addEventListener('click', ()=>{ openSheet('ask'); ask('Leave a note'); });
    if(go) go.addEventListener('click', ()=>{ const now = dayKey(new Date());
      if(countDay() === now) countPart = partsIn(counts[now]).pop() + 'To'; else { $('#countDay').value = now; countPart = 'opening'; }
      countEditing = false; cashStatus('#countStatus', ''); renderCount(); $('#countHint').scrollIntoView({ block: 'center' }); const box = document.querySelector('#countFields input'); if(box) box.focus({ preventScroll: true }); });
    if(cancel) cancel.addEventListener('click', ()=>{ countPart = reportOf(countPart); renderCount(); });
  }
  function handVerdict(diff){
    if(Math.abs(diff) < 0.01) return { cls: 'ok', text: 'Matches the handover ✓' };
    return diff > 0 ? { cls: 'over', text: `+${fmt(diff)} more than handed over` } : { cls: 'short', text: `${fmt(-diff)} less than handed over` };
  }
  // How a saved report came out, or null if there was nothing to compare it with.
  function verdictOf(day, part){
    const diff = diffOf(day, part);
    return diff === null ? null : countCompare(day, part).base && !isHandover(part) ? countVerdict(diff) : handVerdict(diff);
  }
  function diffOf(day, part){
    const r = countCompare(day, part), from = counts[day][part].from;
    if(r.base) return r.diff;
    return from ? money2(r.total - from.total - (from.corrected || 0) - handedProfit(from, day) + loanBetween(from, day).amount + handedMoved(tookBetween, from, day) - handedMoved(putInBetween, from, day)) : null;
  }
  // Pending and profit are as they stood when the report was saved, like the balances.
  function countCompare(day, part){
    const c = counts[day], x = c[part], base = comparedWith(c, part), next = PARTS.find(p => c[p] && comparedWith(c, p) === part);
    const basePendingOf = r => r.basePending !== undefined ? r.basePending : r.openingPending;
    const pending = savedPending(x) !== undefined ? savedPending(x) : next ? basePendingOf(c[next]) : reportPending(day, part, x);
    const total = money2(balances(x) + pending);
    if(!base) return { base, pending, total, diff: null };
    // A debt corrected between the two reports is not money made or lost, so it gets a line of its own.
    const was = savedPending(c[base]) !== undefined ? savedPending(c[base]) : basePendingOf(x);
    const oldOnes = base === 'closing' && x.oldPaid === undefined ? 0 : x.oldPaid !== undefined ? x.oldPaid : oldPaidBetween(c[base], profitTakenAt(x));
    const start = money2(balances(c[base]) + was), corrected = x.corrected !== undefined ? x.corrected : money2(basePendingOf(x) - was - oldOnes);
    const profit = money2(x.profit + movedProfit(day, part) - (x.baseProfit || x.openingProfit || 0) - movedProfit(day, base));
    const loan = isHandover(part) ? noLoan : loanIn(day, part, base);
    const took = tookBetween(profitTakenAt(c[base]), profitTakenAt(x)), putIn = putInBetween(profitTakenAt(c[base]), profitTakenAt(x));
    const expected = money2(start + corrected + profit + (x.added || 0) - (x.takenOut || 0) - loan.amount - took + putIn);
    return { base, pending, total, start, corrected, oldPaid: oldOnes, profit, loan, took, putIn, expected, diff: money2(total - expected) };
  }
  // ---------- Working out why a report is short or over ----------
  // Everything written down between two reports is tried in turn: if this one thing weren't as it was
  // written, would the report balance? Only what nearly or exactly fits is shown, and only as a
  // possibility: what really happened is for the owner to find out.
  // Slips made while typing a count: a zero too many or too few, or two digits the wrong way round.
  function countSlips(x, diff){
    const found = [], boxes = x.terminals.map(t => ({ name: t.name, n: t.amount })).concat(cashPartsOf(x).map((n, i, all) => ({ name: all.length > 1 ? 'Cash ' + (i + 1) : 'Cash at hand', n })));
    boxes.forEach(({ name, n }) =>{
      if(!(n >= 10)) return;
      const tried = (meant, how) => found.push({ name, n, meant, how, rest: money2(diff + meant - n) });
      if(Math.abs(diff) >= 1000) [n * 10, n / 10].forEach(m =>{ if(Math.abs(diff + m - n) <= Math.abs(diff) * .02) tried(money2(m), m > n ? 'a zero may be missing' : 'there may be a zero too many'); });
      const d = String(n);
      if(/^\d+$/.test(d)) for(let i = 1; i < d.length; i++){
        const m = Number(d.slice(0, i - 1) + d[i] + d[i - 1] + d.slice(i + 1));
        if(m !== n && Math.abs(diff + m - n) < .01) tried(m, 'two digits may be the wrong way round');
      }
    });
    return found;
  }
  // A terminal counted at exactly the last report's balance, though transactions were logged on it
  // since. (Only when it's the one box of its company: which of two was used isn't known.)
  function countUnmoved(x, was, used){
    const kinds = x.terminals.map(t => terminalKind(t.name));
    return x.terminals.filter((t, i) =>{
      const old = was.terminals.find(o => o.id === t.id);
      return t.amount && old && old.amount === t.amount && kinds.filter(k => k === kinds[i]).length === 1;
    }).map(t => ({ t, n: used.filter(u => terminalKind(providerDisplay(u.provider)) === terminalKind(t.name)).length })).filter(u => u.n >= 2);
  }
  // The report one was measured from, and the transactions logged between the two.
  function measuredFrom(day, part){
    const x = counts[day][part], base = comparedWith(counts[day], part), was = base ? counts[day][base] : x.from && (counts[x.from.day] || {})[x.from.part];
    if(!was) return null;
    const from = profitTakenAt(was), to = profitTakenAt(x);
    return { was, from, to, name: PART_NAMES[base || x.from.part], used: transactions.filter(t =>{ const at = Date.parse(t.date); return !t.deleted && !t.imported && at > from && at <= to; }) };
  }
  function whyOff(day, part){
    const diff = diffOf(day, part), b = measuredFrom(day, part);
    if(!b || diff === null || Math.abs(diff) < 100) return [];
    const x = counts[day][part], short = diff < 0, found = [], since = ms => ms > b.from && ms <= b.to, clock = ms => stampText(ms).split(' · ')[1];
    // by: how much the report would change if it were so.
    const could = (by, text, exact) =>{ const rest = money2(diff + by); if(by && (exact ? Math.abs(rest) < .01 : Math.abs(rest) <= Math.abs(diff) * .1)) found.push({ text, rest }); };
    countSlips(x, diff).forEach(s => found.push({ text: `${s.name} was entered as ${fmt(s.n)}, but ${s.how}. ${fmt(s.meant)} would fit.`, rest: s.rest }));
    allPending(true).forEach(p =>{
      const who = p.name, added = p.createdAt ? p.createdAt.toMillis() : 0, first = p.edits && p.edits.length ? p.edits[0].from : p.amount;
      const pays = (p.payments || []).filter(y => since(y.atMs)), old = money2(pays.reduce((a, y)=> a + oldPaid(p, y), 0));
      if(short) pays.forEach(y => could(y.amount - oldPaid(p, y), `${who} was marked as paying ${fmt(y.amount)} at ${clock(y.atMs)}. Was it really paid since ${b.name}?`));
      else could(-old, `${fmt(old)} from ${who} was taken as an old payment. Did the money really come in since ${b.name}?`);
      if(!old) (p.edits || []).filter(e => since(e.atMs) && e.to !== e.from).forEach(e => could(money2(e.to - e.from), e.to > e.from
        ? `${who}'s debt was raised by ${fmt(e.to - e.from)} at ${clock(e.atMs)} as a correction. Did they collect that cash since ${b.name}?`
        : `${who}'s debt was lowered by ${fmt(e.from - e.to)} at ${clock(e.atMs)} as a correction. Did they pay it back?`));
      if(!p.deleted && since(added)){
        if(p.givenDay < dayKey(new Date(added))) could(first, `${who}'s ${fmt(first)} was added as an older debt. Was the cash given since ${b.name}?`);
        else could(-first, `${who}'s ${fmt(first)} was added at ${clock(added)}. Had the cash already gone out before ${b.name}, or not yet?`);
      }
      if(p.deleted && p.removedAtMs && since(p.removedAtMs) && !(added > b.from)) could(-owedLeft(p), `${who}'s ${fmt(owedLeft(p))} was removed at ${clock(p.removedAtMs)}. Did they pay it back?`);
    });
    if(short) (settings.addIns || []).filter(a => since(a.atMs)).forEach(a => could(a.amount, `${fmt(a.amount)} was recorded as added to the capital. Is it in the shop yet?`));
    else (settings.takeOuts || []).filter(a => since(a.atMs)).forEach(a => could(-a.amount, `${fmt(a.amount)} was recorded as taken out by the owner. Is it still in the shop?`));
    const loan = loanFor(day), counted = isHandover(part) ? noLoan : loanIn(day, part, comparedWith(counts[day], part));
    if(loan.amount) could(counted.amount ? -loan.amount : loan.amount, counted.amount ? `${loan.name} (${fmt(loan.amount)}) is expected to be gone. Has it left the account yet?` : `${loan.name} (${fmt(loan.amount)}) may have left the account already.`);
    // Transactions are many and their figures round, so these have to fit exactly.
    const aTerm = t =>{ const n = providerDisplay(t.provider); return (/^[aeiou]/i.test(n) ? 'An ' : 'A ') + n; };
    const same = (list, by, words) =>{
      const hit = list.filter(t => Math.abs(diff + by(t)) < .01);
      if(hit.length) found.push({ rest: 0, text: words(hit[0], hit.length === 1 ? ` at ${clock(Date.parse(hit[0].date))}` : `, one of ${hit.length} like it`) });
    };
    if(short) same(b.used.filter(t => t.type === 'Transfer' || t.type === 'Bill'), t => money2(t.amount + (t.customerFee || 0)), (t, at) => `${aTerm(t)} ${t.type === 'Bill' ? 'bill' : 'transfer'} of ${fmt(t.amount)}${at}. Did the customer pay for it?`);
    else same(b.used.filter(t => t.type === 'Withdrawal'), t => -t.amount, (t, at) => `${aTerm(t)} withdrawal of ${fmt(t.amount)}${at}. Did the customer get the cash?`);
    if(short){
      const seen = {}, twice = [];
      b.used.slice().sort((a, c)=> Date.parse(a.date) - Date.parse(c.date)).forEach(t =>{ const k = [t.provider, t.type, t.amount, t.customerFee].join('|'), at = Date.parse(t.date); if(at - seen[k] <= 120000) twice.push(t); seen[k] = at; });
      same(twice, t => t.netProfit, (t, at) => `${aTerm(t)} ${fmt(t.amount)} was logged twice within 2 minutes${at}. Was it one customer?`);
    }
    // A round amount and its charges: money sent from a terminal and never paid for leaves exactly that gap.
    if(short && !found.some(f => Math.abs(f.rest) < 2)){
      const gap = -diff, tried = [...new Set(countTerminals().map(t => PROVIDERS.find(p => p.toLowerCase() === terminalKind(t.name))).filter(p => p && settings.rates[p]))];
      for(const p of tried){ let hit = null; for(let n = Math.floor(gap / 500) * 500; n >= 500 && n > gap - 500; n -= 500){ const cost = money2(n + computeBreakdown(p, 'Transfer', n).total); if(Math.abs(cost - gap) < 2) hit = { n, cost }; }
        if(hit){ found.push({ rest: money2(diff + hit.cost), text: `${aTerm({ provider: p })} transfer of ${fmt(hit.n)} costs ${fmt(hit.cost)} with its charges, which fits. Was one sent out and the cash not collected? Check its history.` }); break; } }
    }
    // One thing explaining it all, best fit first.
    found.sort((a, c)=> Math.abs(a.rest) - Math.abs(c.rest));
    const list = found.filter((f, i) => found.findIndex(g => g.text === f.text) === i).slice(0, 3);
    // These could be part of it, but by how much can't be known.
    countUnmoved(x, b.was, b.used).forEach(({ t, n }) => list.push({ text: `${t.name} has the same balance as in ${b.name}, though ${n} transactions were logged on it since. Was it counted again?` }));
    if(!short){
      const c = counts[day], next = partsIn(c).find(p => !isHandover(p) && PARTS.indexOf(p) > PARTS.indexOf(part)), end = next ? firstAt(c[next]) : Infinity;
      const late = transactions.filter(t => !t.deleted && !t.imported && !t.countIn && dayKey(new Date(t.date)) === day && Date.parse(t.date) > b.to && Date.parse(t.date) < end), profit = money2(late.reduce((a, t)=> a + t.netProfit, 0));
      if(profit >= diff * .5) list.push({ text: `${late.length} transaction${late.length === 1 ? ' was' : 's were'} logged after this report, with ${fmt(profit)} profit. ${late.length === 1 ? 'Was that customer' : 'Were some of those customers'} served before it?` });
    }
    // (A handover shows what each box differs by, so it only needs a reason when there is one.)
    if(!list.length && !isHandover(part)) list.push({ text: short
      ? (Math.abs(diff) % 500 === 0 && Math.abs(diff) >= 1000 ? `Nothing written in Ledger explains it. ${fmt(-diff)} is a round figure, so it may be cash given to a customer and not added to Pending.` : 'Nothing written in Ledger explains it. Count the cash and check each balance again.')
      : 'Nothing written in Ledger explains it. A transaction may not have been logged yet, or a box was counted too high.' });
    return list.slice(0, 3);
  }
  const THINK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M8.500 15c-1.800-1.300-3-3.300-3-5.600a6.500 6.500 0 0 1 13 0c0 2.300-1.200 4.300-3 5.600z"/></svg>';
  // Staff aren't told how much a report is over by, so then they don't see what would fit it.
  function whyHtml(day, part){
    const list = whyOff(day, part).filter(f => role === 'owner' || diffOf(day, part) < 0 || f.rest === undefined);
    const asked = role === 'owner' ? (counts[day][part].asked || []).map(a => `<p><span>${escapeHtml(askedText(a))}</span></p>`).join('') : '';
    if(!list.length) return asked ? `<div class="think"><b>${THINK_ICON}Checked before saving</b>${asked}</div>` : '';
    const fit = f => f.rest === undefined ? '' : `<em>${Math.abs(f.rest) < .01 ? 'Fits exactly' : `Leaves ${fmt(Math.abs(f.rest))} ${f.rest > 0 ? 'over' : 'short'}`}</em>`;
    return `<div class="think"><b>${THINK_ICON}What may have happened</b>${list.map(f => `<p>${escapeHtml(f.text)}${fit(f)}</p>`).join('')}${asked}</div>`;
  }
  const askedText = a => `Ledger asked ${nameFor(a.by)}: “${a.text}” ${a.changed ? 'They changed it before saving.' : 'They saved it as it was.'}`;
  // Before a report is saved: what looks wrong with it, while whoever counted is still there to
  // look again. It's said without the amount it's off by.
  function countDoubts(day, part, data){
    const c = counts[day]; counts[day] = Object.assign({}, c, { [part]: data });
    try{
      const b = measuredFrom(day, part), diff = diffOf(day, part);
      if(!b || diff === null) return '';
      const slip = countSlips(data, diff)[0], still = countUnmoved(data, b.was, b.used)[0];
      return slip ? `Check ${slip.name}: ${fmt(slip.n)}. ${slip.how[0].toUpperCase() + slip.how.slice(1)}.`
        : still ? `Check ${still.t.name}: ${fmt(still.t.amount)} is the same as in ${b.name}, but ${still.n} transactions were logged on it since.`
        : diff < 0 ? (whyOff(day, part).find(f => f.rest !== undefined) || { text: '' }).text : '';
    }finally{ if(c) counts[day] = c; else delete counts[day]; }
  }
  let doubts = [];  // everything asked since the last report was saved
  let doubted = ''; // the figures already asked about, so they can be saved as they are
  function showDoubt(text){
    let el = $('#countDoubt');
    if(!text){ if(el) el.remove(); return; }
    if(!el){ el = document.createElement('div'); el.id = 'countDoubt'; el.className = 'think'; el.setAttribute('role', 'alert'); $('#countSaveBtn').before(el); }
    el.innerHTML = `<b>${THINK_ICON}Before you save</b><p>${escapeHtml(text)}<em>If it is right, tap Save again.</em></p>`;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  ['#countFields', '#countPart', '#countDay'].forEach(q => ['input', 'click'].forEach(ev => $(q).addEventListener(ev, e =>{ if(ev === 'input' || q === '#countPart') showDoubt(''); })));
  function renderCountResult(){
    const root = $('#countResult');
    if(!role || cashError || !countsReady || !pendingReady) return;
    const day = countDay(), c = counts[day] || {}, saved = c[countPart];
    if(!saved || countEditing){ root.innerHTML = ''; return; }
    const cashLine = c => `<div class="owed-meta">${cashPartsOf(c).map(fmt).join(' + ')}</div>`;
    const line = (label, value, cls) => `<div class="count-line${cls ? ' ' + cls : ''}"><span>${escapeHtml(label)}</span><strong>${value}</strong></div>`;
    const small = d => d ? `<small>${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}</small>` : '';
    const loanLine = l => l && l.amount ? line(l.name, '−' + fmt(l.amount), 'minus') : '';
    const tookLine = n => n ? line('Taken out by the owner', '−' + fmt(n), 'minus') : '';
    const putInLine = n => n ? line('Added by the owner', '+' + fmt(n)) : '';
    const fixedLine = n => n ? line('Pending corrected', signedFmt(n), n < 0 ? 'minus' : '') : '';
    const reportHtml = part =>{
      const x = c[part], r = countCompare(day, part), name = PART_NAMES[part], taken = isHandover(part), v = verdictOf(day, part);
      let html = taken ? '<div class="handover-title">Handover</div>' : '';
      if(v) html += `<div class="count-verdict ${v.cls}">${v.text}</div>`;
      if(taken || (!r.base && x.from)){
        const was = taken ? { label: PART_NAMES[r.base], by: loggerOf(c[r.base]), total: r.start, corrected: r.corrected, profit: r.profit, took: r.took, putIn: r.putIn } : { label: `${PART_NAMES[x.from.part]}, ${dayText(x.from.day)}`, by: x.from.by, total: x.from.total, corrected: x.from.corrected, profit: handedProfit(x.from, day), loan: loanBetween(x.from, day), took: handedMoved(tookBetween, x.from, day), putIn: handedMoved(putInBetween, x.from, day) };
        html += whyHtml(day, part);
        html += '<div class="count-box">' + line(`${was.label} total (${nameFor(was.by)})`, fmt(was.total)) + fixedLine(was.corrected) + (was.profit ? line('Profit since', signedFmt(was.profit)) : '') + loanLine(was.loan) + tookLine(was.took) + putInLine(was.putIn) + (was.profit || was.corrected || was.took || was.putIn || (was.loan && was.loan.amount) ? line('Should have', fmt(money2(was.total + (was.corrected || 0) + was.profit - was.took + was.putIn - (was.loan ? was.loan.amount : 0)))) : '')
          + line(`${nameFor(loggerOf(x))} opened with`, fmt(r.total), 'total') + '</div>';
      } else if(r.base){
        // With all the day's reports in, how the whole day came out too.
        const diffs = PARTS.slice(0, PARTS.indexOf(part) + 1).filter(p => c[p]).map(p => countCompare(day, p)).filter(d => d.base);
        const whole = diffs.length > 1 ? countVerdict(money2(diffs.reduce((a, d)=> a + d.diff, 0))) : null;
        // What was really made between the two totals: the profit logged, and what it was over (or
        // short) by. Money put in, taken out or deducted isn't profit or loss. Not shown to staff,
        // who aren't told how much a report is over by.
        if(role === 'owner'){
          const made = list => money2(list.reduce((a, d)=> a + d.profit + d.diff, 0)), n = made([r]), all = made(diffs);
          html += `<div class="count-made${n < 0 ? ' loss' : ''}"><span>${n < 0 ? 'Total loss' : 'Total profit made'}</span> <strong>${fmt(Math.abs(n))}</strong><small>${PART_NAMES[r.base]} to ${name}${diffs.length > 1 ? ` · Whole day <b class="count-${all < 0 ? 'short' : 'over'}">${signedFmt(all)}</b>` : ''}</small></div>`;
        }
        html += whyHtml(day, part);
        html += '<div class="count-box">' + line(PART_NAMES[r.base] + ' total', fmt(r.start)) + fixedLine(r.corrected) + line('Profit since ' + PART_NAMES[r.base], signedFmt(r.profit)) + lateHtml(day, part) + loanLine(r.loan) + tookLine(r.took) + putInLine(r.putIn)
          + (x.added ? line('Money added', fmt(x.added)) : '') + (x.takenOut ? line('Money taken out', '−' + fmt(x.takenOut)) : '')
          + line('Should have', fmt(r.expected), 'total') + line('Counted', fmt(r.total))
          + (whole ? `<div class="count-line"><span>Whole day</span><strong class="count-${whole.cls}">${whole.text}</strong></div>` : '') + '</div>';
        if(r.oldPaid) html += `<div class="hint">${fmt(r.oldPaid)} was marked paid, but written down as an old payment, so it isn't expected in the cash or terminals.</div>`;
        // An entry deleted or restored since, rather than one logged late (those are below).
        const then = transactions.filter(t => !t.deleted && dayKey(new Date(t.date)) === day && Date.parse(t.date) <= profitTakenAt(x)).length;
        if(part === 'closing' && !c.closingTo && reportOpen(x) && then < x.txCount) html += `<div class="hint">Transactions for this day changed after this report. Edit it to count again.</div>`;
      }
      // With nothing logged in between, each box can be compared with the one handed over.
      const old = taken && c[r.base].txCount === x.txCount ? c[r.base] : null;
      const moved = (id, amount) =>{ const o = old && old.terminals.find(t => t.id === id); return o ? small(money2(amount - o.amount)) : ''; };
      return html + '<div class="count-box">' + x.terminals.map(t => line(t.name, fmt(t.amount) + moved(t.id, t.amount))).join('')
        + line('Cash at hand', fmt(x.cash) + (old ? small(money2(x.cash - old.cash)) : '')) + (cashPartsOf(x).length > 1 ? cashLine(x) : '')
        + line('Pending', fmt(r.pending), 'owed') + line(name + ' total', fmt(r.total), 'total') + capitalLine(r.total, x)
        + `<div class="owed-meta logged-by">${taken ? 'Taken over' : 'Logged'} by ${escapeHtml(nameFor(loggerOf(x)))} · ${stampText(x.firstAtMs || x.atMs)}${x.firstBy ? `<br>Edited by ${escapeHtml(nameFor(x.by))} · ${stampText(x.atMs)}` : ''}</div></div>`
        + (reportOpen(x) ? `<button class="pdfbtn" id="${taken ? 'countEditToBtn' : 'countEditBtn'}" type="button">Edit ${name}${taken ? '' : ' report'}</button><div class="hint count-lock">Can be edited until ${stampText(editUntil(x)).split(' · ')[1]}.</div>`
          : `<div class="hint count-lock">${lockedText()}</div>`);
    };
    const html = reportHtml(countPart) + (c[countPart + 'To'] ? reportHtml(countPart + 'To') : '');
    if(root._html === html && root.innerHTML) return;
    root._html = html;
    root.innerHTML = html;
    root.querySelectorAll('.capital-line').forEach(b => b.addEventListener('click', ()=> openSettingsAt('setCatCapital')));
    const move = $('#lateMoveBtn');
    if(move) move.addEventListener('click', ()=> openReportMoves(day));
    const edit = $('#countEditBtn');
    if(edit) edit.addEventListener('click', ()=>{ countEditing = true; renderCount(); });
    const editTo = $('#countEditToBtn');
    if(editTo) editTo.addEventListener('click', ()=>{ countPart += 'To'; countEditing = true; renderCount(); });
  }
  $('#countPart').querySelectorAll('button').forEach(btn => btn.addEventListener('click', ()=>{ countPart = btn.dataset.val; countEditing = false; renderCount(); }));
  // A past report opens in full, with the way to take over from it if it's the latest.
  function openPastReport(e){
    const row = e.target.closest('.past-report');
    if(!row || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    $('#countDay').value = row.dataset.day; countPart = reportOf(row.dataset.part); countEditing = false;
    cashStatus('#countStatus', '');
    renderCount();
    $('#countPart').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  ['#countHistory', '#shortList'].forEach(s => ['click', 'keydown'].forEach(ev => $(s).addEventListener(ev, openPastReport)));
  $('#countDay').addEventListener('change', ()=>{
    const box = $('#countDay');
    if(!box.value || box.value > box.max) box.value = box.max;
    if(box.value < box.min) box.value = box.min;
    countPart = reportOf(countPart); countEditing = false; renderCount();
  });
  $('#countSaveBtn').addEventListener('click', ()=>{
    const fail = msg => cashStatus('#countStatus', msg, 'error');
    const day = countDay(), part = countPart, c = counts[day] || {}, name = PART_NAMES[part];
    const before = c[part] ? comparedWith(c, part) : partBefore(c, part);
    if(c[part] && !reportOpen(c[part])) return renderCount();
    // Sent later, a change could arrive after the report has locked, and be lost.
    if(c[part] && !reachable()) return fail('Connect to the internet to edit a saved report.');
    if(!(txReady || (txTodayLive && part !== 'opening' && day === dayKey(new Date())))) return fail('Still loading the transactions. Try again in a moment.');
    const terminals = countTerminals(c[part]).map(t => ({ id: t.id, name: t.name, amount: countVal('t:' + t.id) }));
    // Every terminal and the cash must be filled in, so a forgotten box is never saved as ₦0.
    const blank = terminals.filter(t => countInput('t:' + t.id).value.trim() === '').map(t => ({ name: t.name, box: countInput('t:' + t.id) }));
    if(!cashEntered().length) blank.push({ name: 'cash at hand', box: cashInputs()[0] });
    if(blank.length){
      const names = blank.map(b => b.name), last = names.pop();
      if(blank[0].box) blank[0].box.focus();
      return fail(`Enter ${names.length ? names.join(', ') + ' and ' : ''}${last} (0 if there is none).`);
    }
    const data = { cash: money2(cashEntered().reduce((a, n)=> a + n, 0)), cashParts: cashEntered(), terminals, by: currentUser.uid, atMs: Date.now() };
    // A correction keeps who logged it first, and when.
    if(c[part]) Object.assign(data, { firstBy: c[part].firstBy || c[part].by, firstAtMs: c[part].firstAtMs || c[part].atMs,
      changes: (c[part].changes || (c[part].firstBy ? [{ by: c[part].by, atMs: c[part].atMs, from: countCompare(day, part).total }] : [])).concat({ by: data.by, atMs: data.atMs, from: countCompare(day, part).total }) });
    fillReport(data, day, part, c, before);
    const asked = JSON.stringify([day, part, data.terminals, data.cashParts]), doubt = doubted === asked ? '' : countDoubts(day, part, data);
    if(doubt){ doubted = asked; doubts.push({ day, part, text: doubt, asked }); return showDoubt(doubt); }
    // What was asked goes with the report, and whether anything was changed after it, for the owner.
    const said = ((c[part] || {}).asked || []).concat(doubts.filter(d => d.day === day && d.part === part).map(d => ({ text: d.text.slice(0, 300), by: currentUser.uid, atMs: data.atMs, changed: d.asked !== asked })));
    if(said.length) data.asked = said.slice(-6);
    armTapTwice($('#countSaveBtn'), 'Save ' + name, 'Tap again to save', ()=>{
      if(part === 'closing') noteSummary(day);
      noteAlert(day, part, data.atMs);
      fb.setDoc(bdoc('counts', day), { day, [part]: data, updatedBy: currentUser.uid, updatedAt: fb.serverTimestamp() }, { mergeFields: ['day', part, 'updatedBy', 'updatedAt'] })
        .then(()=>{ if(part === 'closing') sendDueSummary(); sendDueAlerts(); })
        .catch(err => fail('Not saved: ' + err.message));
      const passed = noteWhy(day, part);
      countEditing = false; showDoubt(''); doubts = []; doubted = '';
      cashStatus('#countStatus', name + ' saved ✓' + (passed ? ' What you told Ledger about it is passed on too.' : ''), 'deepgreen');
      renderCount();
    });
  });
  attachCommaFormatting($('#pendingAmount'));
  [['pending', renderPending], ['count', renderCount]].forEach(([id, draw]) =>{
    $(`#${id}Toggle`).addEventListener('click', ()=>{
      const content = $(`#${id}Content`), open = content.style.display !== 'block';
      content.style.display = open ? 'block' : 'none';
      $(`#${id}Caret`).classList.toggle('open', open);
      if(open) draw();
    });
  });

  function cloudAddTx(tx){
    const payload = Object.assign({}, tx, {
      loggedBy: currentUser.uid,
      loggedByName: nameFor(currentUser.uid),
      day: dayKey(new Date(tx.date)),
      deleted: false,
      // No internet when logged: its time comes from the phone, so it's shown as "logged offline".
      offline: !navigator.onLine,
      createdAt: fb.serverTimestamp()
    });
    // Not awaited: offline, this resolves only once uploaded. The live listener shows the
    // entry straight away either way.
    fb.setDoc(bdoc('transactions', tx.id), payload)
      .catch(err => setStatus('Not saved: ' + err.message, 'error'));
  }

  // "Delete" never erases: it marks the entry deleted, so the owner can still see it.
  function cloudSoftDelete(ids){
    const byId = id => transactions.find(t => String(t.id) === String(id));
    if(ids.length === 1) logActivity('delete', txSummary(byId(ids[0])));
    else if(ids.length > 1) logActivity('clear', `${ids.length} entries · ${fmt(ids.reduce((s, id) => s + ((byId(id) || {}).amount || 0), 0))} in total`);
    const batch = fb.writeBatch(fb.db);
    ids.forEach(id => batch.update(bdoc('transactions', id), {
      deleted: true, deletedAt: fb.serverTimestamp(), deletedBy: currentUser.uid, ...(role === 'owner' ? { changedAt: fb.serverTimestamp() } : {})
    }));
    batch.commit().catch(err => setStatus('Could not delete: ' + err.message, 'error'));
    markLocal(ids, { deleted: true, deletedBy: currentUser.uid, deletedAtMs: Date.now() });
  }
  function cloudRestore(id){
    logActivity('restore', txSummary(transactions.find(t => String(t.id) === String(id))));
    fb.updateDoc(bdoc('transactions', id), { deleted: false, deletedAt: null, deletedBy: null, changedAt: fb.serverTimestamp() })
      .catch(err => setStatus('Could not restore: ' + err.message, 'error'));
    markLocal([id], { deleted: false, deletedBy: null, deletedAtMs: null });
  }
  // Older entries were fetched once rather than listened to, so update them by hand.
  function markLocal(ids, changes){
    const set = new Set(ids);
    olderTx.forEach(t => { if(set.has(t.id)) Object.assign(t, changes); });
    mergeTransactions();
    render();
  }

  // Staff still in training: set by the owner with the Trainee box in Settings > Team.
  // It only labels them "TRAINEE STAFF"; they can do everything other staff can.
  const isTrainee = uid => !!(teamMembers[uid] && teamMembers[uid].trainee && uid !== ownerId());
  // Whether they were a trainee when an entry was logged: now (since the box was ticked; no
  // start = from the beginning), or during an earlier stretch noted when the box was unticked.
  function wasTraineeAt(uid, ms){
    const m = teamMembers[uid];
    if(!m || uid === ownerId() || isNaN(ms)) return false;
    if(m.trainee && (m.traineeSince === null || ms >= m.traineeSince)) return true;
    return m.traineeHistory.some(p => (p.from === null || p.from === undefined || ms >= p.from) && ms < p.to);
  }
  function updateWhoLabel(){
    $('#shopsBtn').hidden = role !== 'owner'; $('#bellBtn').hidden = !role; drawMind();
    if(!currentUser || !role) { $('#whoLabel').textContent = ''; return; }
    const roleLabel = role === 'owner' ? 'OWNER' : (isTrainee(currentUser.uid) ? 'TRAINEE STAFF' : 'STAFF');
    const name = teamNames[currentUser.uid];
    // Reads as "Business · Name · Role" (the separators are hidden; the layout splits it in two rows).
    const sep = '<span class="who-sep"> · </span>';
    const chip = `<span class="role-chip ${role}">${roleLabel}</span>`;
    const person = `<span class="who-person">${name ? `<span class="who-name">${escapeHtml(name)}</span>${sep}` : ''}${chip}</span>`;
    $('#whoLabel').innerHTML = bizName ? `<span class="who-biz">${escapeHtml(bizName)}</span>${sep}${person}` : person;
    const bizInput = $('#bizNameInput');
    if(bizInput && document.activeElement !== bizInput) bizInput.value = bizName;
  }

  function renderTeamUI(){
    renderSettingsValues();
    const el = $('#teamInputs');
    if(!el || role !== 'owner') return;
    if(el.querySelector('input:focus')) return; // don't wipe a name being typed
    const members = [ownerId()].concat(staffUids());
    el.innerHTML = members.map(uid=>{
      const m = teamMembers[uid] || { name: '', email: '', active: true };
      const isOwnerRow = uid === ownerId();
      const loginBits = [];
      if(m.username || isUsernameLogin(m.email)) loginBits.push('username: ' + (m.username || displayLogin(m.email)));
      if(m.email && !isUsernameLogin(m.email)) loginBits.push(m.email);
      const meta = isOwnerRow ? '' : `<div class="team-meta">${escapeHtml(loginBits.join(' · ') || 'no email saved')}${m.active ? '' : ' · <span class="removed-tag">access removed</span>'}</div>
        <div class="team-actions">
          ${!isOwnerRow && m.active ? `<label class="team-trainee"><input type="checkbox" class="team-trainee-input" data-uid="${uid}"${m.trainee ? ' checked' : ''} /> Trainee</label>` : ''}
          ${m.email && !isUsernameLogin(m.email) ? `<button type="button" class="team-reset" data-uid="${uid}">Send password reset email</button>` : ''}
          ${m.active ? `<button type="button" class="team-remove danger" data-uid="${uid}">Remove access</button>` : `<button type="button" class="team-restore" data-uid="${uid}">Restore access</button><button type="button" class="team-delete danger" data-uid="${uid}">Delete permanently</button>`}
        </div>`;
      return `<div class="team-row${m.active ? '' : ' removed'}"><div class="field"><label>${isOwnerRow ? 'You (owner)' : (m.trainee ? 'Trainee staff' : 'Staff')}</label><input type="text" class="team-name-input" data-uid="${uid}" autocomplete="off" placeholder="Name" /></div>${meta}</div>`;
    }).join('');
    el.querySelectorAll('.team-name-input').forEach(inp=>{
      inp.value = teamNames[inp.dataset.uid] || '';
      inp.addEventListener('change', ()=>{
        const v = inp.value.trim();
        if(inp.dataset.uid === ownerId()){ renameOwner(inp, v); return; }
        const was = teamNames[inp.dataset.uid] || 'blank';
        // merge, so renaming never touches someone's access or email
        fb.setDoc(bdoc('staff', inp.dataset.uid), { name: v }, { merge: true })
          .then(()=> logActivity('staff_changed', `Name: ${was} → ${v || 'blank'}`))
          .catch(err => setStatus('Name not saved: ' + err.message, 'error'));
      });
    });
    el.querySelectorAll('.team-trainee-input').forEach(box=>{
      box.addEventListener('change', ()=>{
        box.blur(); // lets the Team list redraw with the new label
        // Ticked: a trainee from now. Unticked: the stretch they were one is kept, so the
        // entries they logged as a trainee still say so.
        const m = teamMembers[box.dataset.uid] || {};
        const change = box.checked
          ? { trainee: true, traineeSince: Date.now() }
          : { trainee: false, traineeSince: null, traineeHistory: (m.traineeHistory || []).concat([{ from: m.traineeSince === undefined ? null : m.traineeSince, to: Date.now() }]) };
        fb.setDoc(bdoc('staff', box.dataset.uid), change, { merge: true })
          .then(()=> logActivity('staff_changed', `${nameFor(box.dataset.uid)} is ${change.trainee ? 'now' : 'no longer'} a trainee`))
          .catch(err => setStatus('Trainee setting not saved: ' + err.message, 'error'));
      });
    });
    el.querySelectorAll('.team-remove').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        armTapTwice(btn, 'Remove access', 'Tap again to remove', ()=>{
          fb.updateDoc(bdoc('staff', btn.dataset.uid), { active: false, removedAt: fb.serverTimestamp() })
            .then(()=> logActivity('staff_removed', nameFor(btn.dataset.uid)))
            .catch(err => setStatus('Could not remove: ' + err.message, 'error'));
        });
      });
    });
    el.querySelectorAll('.team-delete').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        armTapTwice(btn, 'Delete permanently', 'Tap again to delete', ()=>{
          // Removes them from this business and frees their login to be added elsewhere.
          const uid = btn.dataset.uid, uname = (teamMembers[uid] || {}).username, who = nameFor(uid);
          otherShopOf(uid).then(there =>{
            const batch = fb.writeBatch(fb.db);
            batch.delete(bdoc('staff', uid));
            // Their login stays if they work in another of the owner's shops now.
            if(!there){
              batch.delete(fb.doc(fb.db, 'users', uid));
              if(uname) batch.delete(fb.doc(fb.db, 'usernames', uname));
            }
            return batch.commit();
          }).then(()=> logActivity('staff_deleted', who)).catch(err => setStatus('Could not delete: ' + err.message, 'error'));
        });
      });
    });
    el.querySelectorAll('.team-restore').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const uid = btn.dataset.uid;
        otherShopOf(uid).then(there =>{
          if(there && there.active) throw worksElsewhere(nameFor(uid), there);
          const batch = fb.writeBatch(fb.db);
          batch.update(bdoc('staff', uid), { active: true, removedAt: null });
          // They worked in another of the owner's shops since: their login opens this one again.
          if(there){
            batch.set(fb.doc(fb.db, 'users', uid), { businessId: bizId, role: 'staff' });
            const m = teamMembers[uid] || {};
            if(m.username && m.email) batch.set(fb.doc(fb.db, 'usernames', m.username), { email: m.email, businessId: bizId });
          }
          return batch.commit();
        }).then(()=> logActivity('staff_restored', nameFor(btn.dataset.uid)))
          .catch(err => setStatus('Could not restore: ' + err.message, 'error'));
      });
    });
    el.querySelectorAll('.team-reset').forEach(btn=>{
      btn.addEventListener('click', async ()=>{
        const m = teamMembers[btn.dataset.uid];
        if(!reachable()){ btn.textContent = 'No internet — connect to send it.'; return; }
        btn.disabled = true; btn.textContent = 'Sending…';
        try{
          await sendResetEmail(m.email);
          btn.textContent = 'Reset email sent ✓';
        }catch(err){ btn.textContent = 'Could not send — ' + ((err && err.code) || 'error'); }
        finally{ btn.disabled = false; }
      });
    });
  }

  // A few owner actions need the server itself (creating a login, checking a username is
  // free, sending an email, the admin list). Offline they'd wait forever, so say so instead;
  // everything else (logging, deleting, restoring, rates, names) saves now and uploads later.
  const NEEDS_INTERNET = 'This needs an internet connection — connect and try again. Everything else works offline.';
  function offlineBlock(statusEl){
    if(reachable()) return false;
    if(statusEl){ statusEl.className = 'status error'; statusEl.textContent = NEEDS_INTERNET; }
    return true;
  }

  function addStaffError(err){
    const code = (err && err.code) || '';
    if(code === 'auth/email-already-in-use') return 'That email already has a login. Enter the password they use, or tap "Restore access" on their row if they were only removed.';
    if(code === 'permission-denied') return 'That login (or username) already belongs to another business, so it can\'t be added here.';
    if(code === 'auth/weak-password') return 'The password must be at least 6 characters.';
    if(code === 'auth/invalid-email') return "That email address doesn't look right.";
    if(code === 'auth/network-request-failed') return 'No internet connection — connect and try again.';
    if(code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') return 'Firebase is blocking new logins: in Firebase → Authentication → Settings → User actions, turn on "Enable create (sign-up)".';
    return (err && err.message) || 'Could not add.';
  }

  // A login works in one shop. Where this one works now, if that's another shop of this owner's.
  async function otherShopOf(uid){
    if(shopList().length < 2) return null;
    let at;
    try{ at = await fb.getDoc(fb.doc(fb.db, 'users', uid)); }
    catch(e){ if(e.code === 'permission-denied') return null; throw e; } // no shop yet, or another owner's
    const id = at.exists() ? at.data().businessId : null;
    if(!id || id === bizId || ownerOf(id) !== ownerId()) return null;
    const row = await fb.getDoc(fb.doc(fb.db, 'businesses', id, 'staff', uid));
    return { id, name: shopNameOf(id), active: row.exists() && row.data().active !== false };
  }
  const worksElsewhere = (who, shop) => Object.assign(new Error(`${who} works in ${shop.name}. Remove their access there first, then add them here.`), { code: 'other-shop' });
  async function grantStaffAccess(uid, name, email, username){
    const there = await otherShopOf(uid);
    if(there && there.active) throw worksElsewhere(name, there);
    // Written together: their place in this business's team, the users/{uid} pointer their
    // login uses to find this business, and (if given) their username. The rules refuse the
    // pointer if the login belongs to a different business, and the username if it's taken.
    const batch = fb.writeBatch(fb.db);
    const staffData = { name, email: email || '', active: true, addedAt: fb.serverTimestamp() };
    if(username) staffData.username = username;
    batch.set(bdoc('staff', uid), staffData, { merge: true });
    batch.set(fb.doc(fb.db, 'users', uid), { businessId: bizId, role: 'staff' });
    if(username) batch.set(fb.doc(fb.db, 'usernames', username), { email, businessId: bizId });
    // Changing someone's username releases their old one.
    const previous = (teamMembers[uid] || {}).username;
    if(username && previous && previous !== username) batch.delete(fb.doc(fb.db, 'usernames', previous));
    await batch.commit();
  }

  $('#addStaffBtn').addEventListener('click', async ()=>{
    if(!fb || role !== 'owner') return;
    const name = $('#newStaffName').value.trim();
    const realEmail = $('#newStaffEmail').value.trim();
    const username = $('#newStaffUsername').value.trim().toLowerCase();
    const password = $('#newStaffPassword').value;
    const st = $('#addStaffStatus');
    st.className = 'status error';
    if(offlineBlock(st)) return;
    // Email is required (password resets go there); the username is their quick login.
    if(!name || !realEmail || !username || !password){ st.textContent = 'Enter their name, email, username and a password.'; return; }
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(realEmail)){ st.textContent = "That email address doesn't look right."; return; }
    if(!USERNAME_RE.test(username)){
      st.textContent = 'Usernames are 3–30 characters: letters, numbers, dots, dashes or underscores, starting with a letter or number.'; return;
    }
    const email = realEmail;
    const shown = username;
    if(username){
      try{
        const taken = await fb.getDoc(fb.doc(fb.db, 'usernames', username));
        if(taken.exists() && (ownerOf(taken.data().businessId) !== ownerId() || (taken.data().email || '').toLowerCase() !== email.toLowerCase())){
          const suffix = (bizName || 'shop').toLowerCase().replace(/[^a-z0-9]+/g,'').slice(0,10) || 'shop';
          st.textContent = `The username "${username}" is already taken. Choose a different one (for example ${username}.${suffix}).`; return;
        }
      }catch(e){}
    }
    const btn = $('#addStaffBtn');
    const resetBtn = $('#addStaffResetBtn');
    btn.disabled = true;
    resetBtn.style.display = 'none';
    st.className = 'status';
    st.textContent = 'Creating their login…';
    try{
      // A separate, in-memory Firebase instance creates the account, so the owner stays
      // signed in here (creating a user on the main instance would switch to that user).
      let uid, existing = false;
      try{
        uid = await fb.createLogin(email, password);
      }catch(err){
        if(!err || err.code !== 'auth/email-already-in-use') throw err;
        // The email already has a login (e.g. someone deleted permanently and now re-added).
        // Signing in with it on the spare instance proves who it is and gives us its UID.
        st.textContent = 'That login already exists — checking it…';
        try{ uid = await fb.loginUid(email, password); existing = true; }
        catch(signInErr){
          const code = signInErr && signInErr.code;
          if(code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/invalid-login-credentials'){
            resetBtn.dataset.email = email; resetBtn.style.display = '';
            const e2 = new Error(`That email already has a login, but not with this password. Enter the password they use now — or send them a reset email below, ask them to choose a new password, then add them again with it.`);
            e2.code = 'existing-login-wrong-password';
            throw e2;
          }
          throw signInErr;
        }
      }
      if(uid === ownerId()){ const e3 = new Error("That's your own login — it can't be added as staff."); e3.code = 'own-login'; throw e3; }
      await grantStaffAccess(uid, name, email, username);
      logActivity('staff_added', existing ? name + ' (added back)' : name);
      st.className = 'status deepgreen';
      st.textContent = existing
        ? `${name} added back ✓ They can sign in with ${shown} and their existing password.`
        : `${name} added ✓ They can sign in now with ${shown} and the password you set.`;
      $('#newStaffName').value = ''; $('#newStaffEmail').value = ''; $('#newStaffUsername').value = ''; $('#newStaffPassword').value = '';
    }catch(err){
      st.className = 'status error';
      st.textContent = (err && ['existing-login-wrong-password', 'own-login', 'other-shop'].includes(err.code)) ? err.message : addStaffError(err);
    }finally{
      btn.disabled = false;
    }
  });

  $('#addStaffResetBtn').addEventListener('click', async ()=>{
    const btn = $('#addStaffResetBtn');
    if(!reachable()){ btn.textContent = 'No internet — connect to send the reset email.'; return; }
    btn.disabled = true; btn.textContent = 'Sending…';
    try{
      await sendResetEmail(btn.dataset.email);
      btn.textContent = `Reset email sent to ${btn.dataset.email} ✓`;
    }catch(err){ btn.textContent = 'Could not send — check the email address.'; }
    finally{ btn.disabled = false; }
  });

  $('#addStaffByUidBtn').addEventListener('click', async ()=>{
    if(!fb || role !== 'owner') return;
    const uid = $('#newStaffUid').value.trim();
    const name = $('#newStaffName').value.trim();
    const email = $('#newStaffEmail').value.trim();
    const st = $('#addStaffStatus');
    st.className = 'status error';
    if(offlineBlock(st)) return;
    if(!uid || !name){ st.textContent = 'Enter their name above and paste their User UID.'; return; }
    if(uid === ownerId() || /[\/\s]/.test(uid)){ st.textContent = "That UID doesn't look right."; return; }
    try{
      await grantStaffAccess(uid, name, email);
      logActivity('staff_added', name);
      st.className = 'status deepgreen';
      st.textContent = `${name} added ✓`;
      $('#newStaffUid').value = ''; $('#newStaffName').value = ''; $('#newStaffEmail').value = '';
    }catch(err){ st.textContent = addStaffError(err); }
  });

  function renderLoggedByFilter(){
    renderMenuValues();
    const el = $('#loggedByFilter');
    // People whose access was removed drop out of the filter; their entries still count
    // under Everyone.
    const staff = staffUids().filter(uid => teamMembers[uid].active);
    if(state.loggedByFilter !== 'All' && state.loggedByFilter !== ownerId() && !staff.includes(state.loggedByFilter)
        && !(role === 'staff' && currentUser && state.loggedByFilter === currentUser.uid && !Object.keys(teamMembers).length)){ // (own name kept while the team list loads)
      state.loggedByFilter = 'All';
    }
    // Owner and staff alike filter everything by person (see matchesLoggedBy).
    if(!role || staff.length === 0){ el.style.display = 'none'; return; }
    const opts = [['All', 'Everyone']].concat([ownerId()].concat(staff).map(uid => [uid, nameFor(uid)]));
    el.style.display = 'grid';
    // Anyone with the app open right now is shown "breathing" (see isLive).
    el.innerHTML = opts.map(([val, label]) => {
      const live = val !== 'All' && isLive(val);
      const cls = [state.loggedByFilter === val ? 'active' : '', live ? 'live' : ''].filter(Boolean).join(' ');
      return `<button data-val="${val}" class="${cls}"${live ? ' title="Has the app open now"' : ''}>${escapeHtml(label)}</button>`;
    }).join('');
    el.querySelectorAll('button').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        state.loggedByFilter = btn.dataset.val;
        renderLoggedByFilter();
        render();
      });
    });
  }

  // Which of this device's old records aren't in the cloud yet (checked once per session when
  // Settings opens, so a device whose records were uploaded elsewhere doesn't keep asking).
  let importMissing = null; // Set of ids, or null before the check
  let importChecking = false;
  let importCheckedFor = null; // the business the check was for
  const pendingLegacy = () => legacyTransactions.filter(tx => tx && tx.id && tx.date && (importMissing === null || importMissing.has(String(tx.id))));
  // An entry counts as already uploaded if the cloud has the same id, or the same entry
  // (provider, type, amount, fee and time) uploaded from another device under another id.
  const txSignature = tx => [String(tx.provider || '').toLowerCase(), tx.type, Number(tx.amount) || 0, Number(tx.customerFee) || 0, String(tx.phoneDate || tx.date || '').slice(0, 16)].join('|');
  // Old records belong to the original single-business ledger, so only its owner is offered them
  // (a new owner signing in on the same device never is). Entries logged offline after the
  // switch don't need this: they upload by themselves when the internet is back.
  const importIgnoreKey = () => LS_PREFIX + 'importIgnored:' + bizId;
  function importIgnoredFor(ids){ try{ return localStorage.getItem(importIgnoreKey()) === ids.slice().sort().join(','); }catch(e){ return false; } }
  async function checkImportUploaded(){
    if(importCheckedFor !== bizId){ importCheckedFor = bizId; importMissing = null; }
    if(!fb || role !== 'owner' || !currentUser || bizId !== LEGACY_OWNER_UID) return;
    if(importChecking || importMissing !== null || legacyTransactions.length === 0) return;
    importChecking = true;
    try{
      const ids = legacyTransactions.filter(tx => tx && tx.id).map(tx => String(tx.id));
      const snaps = await Promise.all(ids.map(id => fb.getDoc(bdoc('transactions', id))));
      let missing = ids.filter((id, i) => !snaps[i].exists());
      if(missing.length){
        if(olderState !== 'loaded') await loadOlderTransactions();
        const inCloud = new Set(transactions.map(txSignature));
        const byId = new Map(legacyTransactions.map(tx => [String(tx.id), tx]));
        missing = missing.filter(id => !inCloud.has(txSignature(byId.get(id))));
      }
      importMissing = new Set(missing);
    }catch(e){ importMissing = null; }
    importChecking = false;
    renderImportUI();
  }
  function renderImportUI(){
    const sec = $('#importSection');
    const pending = pendingLegacy();
    const n = pending.length;
    if(role !== 'owner' || n === 0 || importMissing === null || importIgnoredFor(pending.map(tx => String(tx.id)))){ sec.style.display = 'none'; return; }
    sec.style.display = '';
    $('#importHint').textContent = importDone
      ? `This phone's ${n} older transactions have been uploaded. Uploading again is safe — it won't create duplicates.`
      : `This device still has ${n} transaction${n === 1 ? '' : 's'} saved from before the switch to online sync that ${n === 1 ? "isn't" : "aren't"} in the cloud yet. Upload them once so they're backed up and included in your totals. They'll be marked as logged by you.`;
    $('#importBtn').textContent = importDone ? `Upload again (${n})` : `Upload ${n} transaction${n === 1 ? '' : 's'}`;
  }

  // Ignore hides the box on this device until different old records turn up.
  $('#importIgnoreBtn').addEventListener('click', ()=>{
    try{ localStorage.setItem(importIgnoreKey(), pendingLegacy().map(tx => String(tx.id)).sort().join(',')); }catch(e){}
    renderImportUI();
  });
  $('#importBtn').addEventListener('click', async ()=>{
    if(!fb || role !== 'owner') return;
    const btn = $('#importBtn');
    const st = $('#importStatus');
    const list = pendingLegacy();
    const BATCH = 400; // Firestore allows up to 500 writes per batch
    let uploaded = 0;
    if(offlineBlock(st)) return;
    btn.disabled = true;
    st.className = 'status';
    try{
      for(let i = 0; i < list.length; i += BATCH){
        const batch = fb.writeBatch(fb.db);
        list.slice(i, i + BATCH).forEach(tx=>{
          const id = String(tx.id);
          // Same id as on the phone, so uploading twice overwrites instead of duplicating.
          batch.set(bdoc('transactions', id), Object.assign({}, tx, {
            id, loggedBy: currentUser.uid, loggedByName: nameFor(currentUser.uid),
            day: dayKey(new Date(tx.date)), deleted: false, createdAt: fb.serverTimestamp(), imported: true
          }));
        });
        st.textContent = `Uploading… ${Math.min(i + BATCH, list.length)} of ${list.length}`;
        await batch.commit();
        uploaded = Math.min(i + BATCH, list.length);
      }
      importDone = true;
      list.forEach(tx => importMissing && importMissing.delete(String(tx.id)));
      try{ await store.set('cloudImported', '1'); }catch(e){}
      st.textContent = `Uploaded ${list.length} transactions ✓`;
      st.className = 'status deepgreen';
      reloadAllTransactions();
      renderImportUI();
      render();
    }catch(err){
      st.textContent = `Upload stopped after ${uploaded} (${err.message}). Tap again to continue — nothing will be duplicated.`;
      st.className = 'status error';
    }finally{
      btn.disabled = false;
    }
  });

  function showGate(mode, message){
    $('#appWrap').style.display = 'none';
    $('#authGate').style.display = '';
    $('#authLoading').style.display = mode === 'loading' ? '' : 'none';
    $('#authForm').style.display = mode === 'form' ? '' : 'none';
    $('#signupForm').style.display = mode === 'signup' ? '' : 'none';
    $('#setupForm').style.display = mode === 'setup' ? '' : 'none';
    $('#verifyForm').style.display = mode === 'verify' ? '' : 'none';
    $('#resetForm').style.display = mode === 'reset' ? '' : 'none';
    $('#actionForm').style.display = mode === 'action' ? '' : 'none';
    $('#authRole').closest('.auth-card').querySelector('#authSub').style.display = (mode === 'form') ? '' : 'none';
    $('#authBlocked').style.display = mode === 'blocked' ? '' : 'none';
    $('#authBlockedSignOut').style.display = mode === 'blocked' ? '' : 'none';
    $('#authApplyAgain').style.display = 'none';
    if(mode === 'loading') $('#authLoading').textContent = message || 'Connecting…';
    if(mode === 'blocked') $('#authBlocked').textContent = message || '';
  }

  // Reset and confirmation emails go through Ledger's own email service (email-service/).
  // If it can't be reached or can't send, the sign-in provider's plain email goes instead,
  // so nobody is ever left without a way back into their account.
  const EMAIL_SERVICE = new URLSearchParams(location.search).get('emulator') === '1' ? 'http://127.0.0.1:8787' : 'https://ledger-email.fuse-proxy.workers.dev';
  // Connects to the service before it's needed: on a phone, connecting is a good part of the wait.
  function warmEmailService(){
    if(!EMAIL_SERVICE) return;
    const link = Object.assign(document.createElement('link'), { rel:'preconnect', href: EMAIL_SERVICE, crossOrigin:'anonymous' });
    document.head.appendChild(link);
    setTimeout(()=> link.remove(), 10000);
  }
  async function postEmailService(path, body, wait = 10000){
    if(!EMAIL_SERVICE) return false;
    let res;
    try{
      // Plain text, so the browser doesn't first ask the service for permission and wait for the answer.
      res = await fetch(EMAIL_SERVICE + path, { method:'POST', headers:{ 'Content-Type':'text/plain' }, body: JSON.stringify(body), signal: AbortSignal.timeout(wait) });
    }catch(e){ return false; }
    if(res.status === 409) throw Object.assign(new Error('Email in use'), { code:'auth/email-already-in-use' });
    if(res.status === 429) throw Object.assign(new Error('Too many tries'), { code:'auth/too-many-requests' });
    return res.ok;
  }
  async function sendResetEmail(email){
    if(!await postEmailService('/reset', { email })) await fb.sendPasswordResetEmail(fb.auth, email);
  }
  async function sendVerifyEmail(user){
    if(!await postEmailService('/verify', { idToken: await user.getIdToken() })) await fb.sendEmailVerification(user);
  }

  // Call just after the password is checked: that gives the new sign-in the service asks for.
  async function sendChangeEmail(user, email){
    if(!await postEmailService('/change-email', { idToken: await user.getIdToken(), email })) await fb.verifyBeforeUpdateEmail(user, email);
  }

  // ---------- Emails to the owner: a backup every week, and the day's summary ----------
  // On for the platform's own shop, off elsewhere until the owner turns them on: a copy stays in Ledger's Gmail.
  function mailOn(key, from = settings){ return typeof from[key] === 'boolean' ? from[key] : bizId === PLATFORM_ADMIN_UID; }
  const MAIL_TEST = new URLSearchParams(location.search).get('mail') === '1';
  const MAIL_AUTO = MAIL_TEST || new URLSearchParams(location.search).get('emulator') !== '1';
  const BACKUP_EVERY = 7 * 86400e3, BACKUP_MAX = 400000; // a file of up to about this many characters can be emailed
  let lastBackup = null, backupBusy = false, summaryBusy = false, mailTimer = null, mailRun = 0; // lastBackup: null = not known yet, atMs 0 = never
  function stopMails(){ mailRun++; clearTimeout(mailTimer); lastBackup = null; }
  function startMails(){
    stopMails();
    if(!MAIL_AUTO) return;
    const run = mailRun;
    const next = ms =>{ mailTimer = setTimeout(async ()=>{
      try{ await checkMails(); }catch(e){}
      if(run === mailRun) next(MAIL_TEST ? 1500 : 10 * 60000);
    }, ms); };
    next(MAIL_TEST ? 1500 : 60000); // out of the way of opening, and after the older transactions
  }
  async function checkMails(){
    if(!fb || !role || !reachable()) return;
    await sendDueSummary(); await sendDueAlerts();
    if(role === 'owner') await keepAlerts();
    if(role !== 'owner' || !mailOn('autoBackup') || !txReady || olderState !== 'loaded') return;
    const run = mailRun;
    await readLastBackup(); // another phone may have sent it
    if(run === mailRun && lastBackup && Date.now() - lastBackup.atMs > BACKUP_EVERY) await mailBackup();
  }
  async function readLastBackup(){
    const run = mailRun;
    try{
      const snap = await fb.getDoc(bdoc('settings', 'backup')), d = snap.exists() ? snap.data() : {};
      if(run === mailRun && !(snap.metadata.fromCache && !snap.exists())) lastBackup = { atMs: d.atMs || 0, count: d.count || 0, whole: d.whole === true };
    }catch(e){}
    renderMails();
  }
  // Everything, while that's small enough to email. After that, what was logged since a week
  // before the last one, so together they still hold everything.
  function backupFile(){
    const all = transactions.slice().sort((a, b)=> a.date < b.date ? -1 : 1);
    let list = all, csv = transactionsToCsv(all), from = null;
    if(csv.length > BACKUP_MAX){
      from = dayKey(new Date(lastBackup && lastBackup.atMs ? lastBackup.atMs - BACKUP_EVERY : Date.now() - 35 * 86400e3));
      const start = new Date(from + 'T00:00:00').toISOString();
      list = all.filter(t => t.date >= start); csv = transactionsToCsv(list);
      if(csv.length > BACKUP_MAX) return null;
    }
    const bytes = new TextEncoder().encode(csv);
    let raw = '';
    for(let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return { day: dayKey(new Date()), count: list.length, from, whole: !from || !!(lastBackup && lastBackup.whole), file: btoa(raw).replace(/.{1,76}/g, '$&\r\n').trimEnd() };
  }
  // Returns what to say if it didn't go, or nothing if it did.
  async function mailBackup(){
    if(backupBusy) return 'Already sending one.';
    backupBusy = true;
    const run = mailRun;
    try{
      const file = backupFile();
      if(!file) return 'Too big to email. Use Download full backup below.';
      if(!await postEmailService('/backup', Object.assign({ idToken: await currentUser.getIdToken(), ...(bizId === ownerId() ? {} : { business: bizId }) }, file), 60000)) return "Couldn't send it. Check your internet connection and try again.";
      if(run !== mailRun) return;
      lastBackup = { atMs: Date.now(), count: file.count, whole: file.whole };
      fb.setDoc(bdoc('settings', 'backup'), lastBackup).catch(()=>{});
      logActivity('export', `Backup emailed · ${file.count} transaction${file.count === 1 ? '' : 's'}`);
    }catch(err){
      return err.code === 'auth/too-many-requests' ? 'One was just sent. Try again in a minute.' : "Couldn't send it. Check your internet connection and try again.";
    }finally{ backupBusy = false; renderMails(); }
  }
  // The phone that saves the Night report sends the summary, once the report is online. Until it's gone it's remembered here.
  const summaryKey = () => LS_PREFIX + 'summaryDue_' + bizId;
  function noteSummary(day){
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    if(mailOn('dailySummary') && day >= dayKey(yesterday)) try{ localStorage.setItem(summaryKey(), day); }catch(e){}
  }
  async function sendDueSummary(){
    let day = null;
    try{ day = localStorage.getItem(summaryKey()); }catch(e){}
    if(!day || !MAIL_AUTO || summaryBusy || !txReady || !countsReady || !pendingReady || !reachable()) return;
    const key = summaryKey(), c = counts[day], old = new Date(); old.setDate(old.getDate() - 3);
    if(day < dayKey(old) || !mailOn('dailySummary')){ localStorage.removeItem(key); return; }
    if(!c || !c.closing) return;
    summaryBusy = true;
    const savedAt = c.closing.atMs;
    try{
      const open = allPending().filter(p => !p.settled), today = dayKey(new Date()), p = dayProfit(day), diffs = {};
      partsIn(c).filter(x => !isHandover(x)).forEach(x =>{ diffs[x] = diffOf(day, x); });
      const sent = await postEmailService('/summary', { idToken: await currentUser.getIdToken(), business: bizId, day, diffs, figures: { profit: p.profit, count: p.n, total: countCompare(day, 'closing').total,
        pending: money2(open.reduce((a, x)=> a + owedLeft(x), 0)), owing: open.length, overdue: open.filter(x => x.dueDay && x.dueDay < today).length } });
      // Corrected while it was being sent: that one still has to go.
      if(sent && (counts[day] || c).closing.atMs === savedAt) localStorage.removeItem(key);
    }catch(e){} // tried again shortly
    finally{ summaryBusy = false; }
  }
  // ---------- Alerts on the owner's phone ----------
  // The phone that saves a report short or over tells the service, once the report is online. Until then it's remembered here.
  const PUSH_KEY = 'BKI4hA5RPbYuAu5mvrqCJeA4YIr5crDVuath9FiIl6k5M9p5HR-yGqBzhlvR4z4Le7JLluK2_84rI4Fq8LsHSE4';
  const alertKey = () => LS_PREFIX + 'alertDue_' + bizId, alertOn = () => LS_PREFIX + 'phoneAlerts_' + currentUser.uid;
  const alertsDue = () =>{ try{ const l = JSON.parse(localStorage.getItem(alertKey())); return Array.isArray(l) ? l : []; }catch(e){ return []; } };
  const keepDue = l =>{ try{ if(l.length) localStorage.setItem(alertKey(), JSON.stringify(l.slice(-20))); else localStorage.removeItem(alertKey()); }catch(e){} };
  let alertBusy = false, alertSaying = '';
  function noteAlert(day, part, atMs){ if(role === 'staff') keepDue(alertsDue().filter(x => x.day !== day || x.part !== part).concat({ day, part, atMs, uid: currentUser.uid })); }
  async function sendDueAlerts(){
    if(alertBusy || !MAIL_AUTO || !fb || role !== 'staff' || !txReady || !countsReady || !pendingReady || !reachable()) return;
    alertBusy = true;
    const shop = bizId;
    try{
      for(const x of alertsDue()){
        const drop = () => keepDue(alertsDue().filter(y => y.day !== x.day || y.part !== x.part || y.atMs !== x.atMs)), r = (counts[x.day] || {})[x.part];
        if(x.uid !== currentUser.uid || !r || r.atMs !== x.atMs || Date.now() - x.atMs > 2 * 86400e3){ drop(); continue; } // changed since, or too old to matter
        const diff = diffOf(x.day, x.part);
        if(diff === null || (Math.abs(diff) < 1 && !r.firstBy)){ drop(); continue; }
        const sent = await postEmailService('/alert', { idToken: await currentUser.getIdToken(), business: shop, day: x.day, part: x.part, diff: money2(diff) });
        if(shop !== bizId || !role) return;
        if(sent) drop();
      }
    }catch(e){} // tried again shortly
    finally{ alertBusy = false; }
  }
  window.addEventListener('online', ()=> setTimeout(sendDueAlerts, 3000));
  const alertsWork = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const wantsAlerts = () =>{ try{ return localStorage.getItem(alertOn()) === '1'; }catch(e){ return false; } };
  const alertsHere = () => role === 'owner' && alertsWork() && Notification.permission === 'granted' && wantsAlerts();
  // Every shop of the owner's keeps the list of phones to alert (the 5 newest).
  async function listPhone(sub, on){
    const me = sub.toJSON(), phone = { endpoint: me.endpoint, p256dh: me.keys.p256dh, auth: me.keys.auth };
    for(const s of shopList()){
      const ref = fb.doc(fb.db, 'businesses', s.id, 'settings', 'alerts'), snap = await fb.getDoc(ref); let l = [];
      try{ l = JSON.parse(snap.data().phones); }catch(e){}
      if(on ? l.some(p => p.endpoint === phone.endpoint) : !l.some(p => p.endpoint === phone.endpoint)) continue;
      await fb.setDoc(ref, { phones: JSON.stringify((on ? [phone] : []).concat(l.filter(p => p.endpoint !== phone.endpoint)).slice(0, 5)) });
    }
  }
  async function setPhoneAlerts(on){
    alertSaying = '';
    try{
      if(on && await Notification.requestPermission() !== 'granted'){ alertSaying = "Alerts are blocked for Ledger. Allow them in this phone's settings, then switch this on again."; return renderAlerts(); }
      const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no)=> setTimeout(no, 10000, new Error('worker')))]);
      let sub = await reg.pushManager.getSubscription();
      if(on){
        const key = Uint8Array.from(atob(PUSH_KEY.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
        // One made with an older key can't be used any more.
        if(sub && sub.options && sub.options.applicationServerKey && String(new Uint8Array(sub.options.applicationServerKey)) !== String(key)){ await sub.unsubscribe(); sub = null; }
        sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        await listPhone(sub, true);
        localStorage.setItem(alertOn(), '1');
      }else{
        localStorage.removeItem(alertOn());
        if(sub){ await sub.unsubscribe(); await listPhone(sub, false); }
      }
    }catch(e){ alertSaying = on ? "Couldn't switch it on. Check your internet connection and try again." : ''; }
    renderAlerts(); if(sheet === 'bell') renderSheet();
  }
  // On each opening: the phone's address can change, and a new shop has no list yet.
  let alertsKept = '';
  async function keepAlerts(){ const now = currentUser.uid + shopList().length; if(alertsKept !== now && alertsHere()){ alertsKept = now; await setPhoneAlerts(true); } }
  // Signed out, this phone stops at once: the next person to use it isn't the owner.
  async function dropAlerts(){
    if(!alertsWork()) return;
    try{ const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription(); if(sub) await sub.unsubscribe(); }catch(e){}
  }
  function renderAlerts(){
    if(role !== 'owner') return;
    $('#phoneAlerts').checked = alertsHere(); $('#phoneAlerts').disabled = !alertsWork();
    $('#phoneAlertsHint').textContent = alertSaying || (alertsWork() ? 'It comes the moment a staff member saves the report, even when Ledger is closed. It shows on the lock screen. Sign out, and it stops on this phone.'
      : /iPhone|iPad/.test(navigator.userAgent) ? 'On an iPhone, add Ledger to your Home Screen first: in Safari tap Share, then Add to Home Screen. Open Ledger from there and come back here.' : "This browser can't show alerts. Open Ledger in Chrome.");
  }
  $('#phoneAlerts').addEventListener('change', async ()=>{ const box = $('#phoneAlerts'), on = box.checked; box.disabled = true; await setPhoneAlerts(on); });
  if('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e =>{ if(e.data === 'bell' && role === 'owner' && sheet !== 'bell') openSheet('bell'); });
  function renderMails(){
    if(role !== 'owner') return;
    renderAlerts();
    $('#autoBackup').checked = mailOn('autoBackup');
    $('#dailySummary').checked = mailOn('dailySummary');
    const to = (currentUser && currentUser.email) || 'your email';
    $('#autoBackupHint').textContent = `Your transactions, as a spreadsheet, to ${to}. Pending and Daily Reports aren't in it. It goes when you open Ledger. ${!lastBackup ? '' : lastBackup.atMs ? `Last sent ${stampText(lastBackup.atMs)}, with ${lastBackup.count.toLocaleString('en-US')} transaction${lastBackup.count === 1 ? '' : 's'}.` : 'None sent yet.'}`;
    renderSettingsValues();
  }
  ['autoBackup', 'dailySummary'].forEach(key => $('#' + key).addEventListener('change', ()=>{
    settings[key] = $('#' + key).checked;
    saveSettings(); renderMails();
    if(settings[key] && MAIL_AUTO) checkMails().catch(()=>{});
  }));
  $('#setCatBackup .settings-row').addEventListener('click', ()=>{ if(fb && role === 'owner') readLastBackup(); });
  $('#mailBackupBtn').addEventListener('click', async ()=>{
    const btn = $('#mailBackupBtn'), st = $('#mailBackupStatus'), say = (msg, cls) =>{ st.className = 'status ' + cls; st.textContent = msg; };
    if(!fb || role !== 'owner' || offlineBlock(st)) return;
    btn.disabled = true; say('Sending…', '');
    try{
      if(olderState !== 'loaded') await loadOlderTransactions();
      if(!lastBackup) await readLastBackup();
      const wrong = !txReady || olderState !== 'loaded' ? 'Still loading the transactions. Try again in a moment.' : await mailBackup();
      say(wrong || `Sent to ${currentUser.email} ✓`, wrong ? 'error' : 'deepgreen');
    }finally{ btn.disabled = false; }
  });

  // Links in the app's emails open here rather than on the sign-in provider's own page.
  // The email templates' action URL has to point at this page for that to happen.
  const EMAIL_ACTION_MODES = ['resetPassword', 'verifyEmail', 'recoverEmail', 'verifyAndChangeEmail'];
  function showActionResult(message){
    $('#authStatus').textContent = '';
    $('#actionMsg').textContent = message;
    showGate('action');
  }
  function emailActionFailed(err, mode){
    if((err && err.code) === 'auth/network-request-failed'){
      showGate('loading', 'No internet connection — connect, then reload this page.');
      return;
    }
    if(mode === 'verifyAndChangeEmail'){ showActionResult('This link has expired or was already used. If your email hasn\'t changed, sign in and ask for a new link in Settings → My business.'); return; }
    showActionResult('This link has expired or was already used. Go to sign in and tap "Forgot password?" to get a new one.');
  }
  async function handleEmailAction(authMod, mode, code){
    showGate('loading', 'Checking your link…');
    $('#actionContinue').addEventListener('click', ()=>{
      // Drops the used code from the address; a test run keeps ?emulator=1.
      const keep = new URLSearchParams(location.search).get('emulator') === '1' ? '?emulator=1' : '';
      location.replace(location.pathname + keep);
    });
    try{
      if(mode === 'verifyEmail'){
        await authMod.applyActionCode(fb.auth, code);
        showActionResult('Your email is verified. You can now sign in to Ledger.');
      }else if(mode === 'verifyAndChangeEmail'){
        const info = await authMod.checkActionCode(fb.auth, code), old = (info.data.previousEmail || '').toLowerCase();
        await authMod.applyActionCode(fb.auth, code);
        // The old sign-in on this phone has just stopped working, so it's closed properly.
        await fb.auth.authStateReady();
        if(fb.auth.currentUser && (fb.auth.currentUser.email || '').toLowerCase() === old) await authMod.signOut(fb.auth);
        showActionResult(`Your email is now ${info.data.email}. Sign in with it and your usual password. If you have a username, it works again after that.`);
      }else if(mode === 'recoverEmail'){
        const info = await authMod.checkActionCode(fb.auth, code);
        await authMod.applyActionCode(fb.auth, code);
        showActionResult(`Your login email is back to ${info.data.email}. If you didn't ask for the change, reset your password at sign in.`);
      }else{
        const email = await authMod.verifyPasswordResetCode(fb.auth, code);
        $('#resetMsg').textContent = `Choose a new password for ${email}.`;
        showGate('reset');
        $('#resetForm').addEventListener('submit', async (e)=>{
          e.preventDefault();
          const st = $('#authStatus'); const btn = $('#resetSubmit');
          const pw = $('#resetPassword').value;
          st.className = 'status error';
          if(pw.length < 6){ st.textContent = 'Use at least 6 characters.'; return; }
          if(pw !== $('#resetPassword2').value){ st.textContent = "Those two passwords don't match."; return; }
          btn.disabled = true;
          st.textContent = '';
          try{
            await authMod.confirmPasswordReset(fb.auth, code, pw);
            showActionResult('Your password has been changed. Sign in with your new password.');
          }catch(err){
            if((err && err.code) === 'auth/network-request-failed') st.textContent = 'No internet connection — connect and try again.';
            else if((err && err.code) === 'auth/weak-password') st.textContent = 'That password is too weak. Try a longer one.';
            else emailActionFailed(err);
          }finally{ btn.disabled = false; }
        });
      }
    }catch(err){ emailActionFailed(err, mode); }
  }

  function onAuthChange(user){
    stopListeners();
    stopAccessListeners();
    currentUser = user;
    recentTx = []; olderTx = []; olderState = 'idle'; olderGen++; transactions = [];
    recentSure = olderSure = false;
    teamNames = {}; teamMembers = {}; pendingUploads = 0;
    hideSettingsPanels();
    closeEmailForm(); $('#emailWaiting').style.display = 'none'; $('#ownerEmailStatus').textContent = ''; $('#ownerUsernameStatus').textContent = '';
    if(!user){
      role = null; settingsUnlocked = false; placeSideCards(); refreshedFrom = null;
      delete document.body.dataset.role;
      showGate('form');
      if(loginMismatchMsg){
        // Keep their choice so they can just tap the other one.
        $('#authStatus').textContent = loginMismatchMsg;
        $('#authStatus').className = 'status error';
        loginMismatchMsg = '';
      }else{
        loginChoice = null; // signed out: the next person chooses afresh
        renderLoginChoice();
      }
      return;
    }
    role = null; settingsUnlocked = false; bizId = null; bizName = ''; placeSideCards();
    findBusiness(user);
  }

  const REMOVED_MSG = 'Your access to this ledger has been removed. Ask the owner if this is a mistake.';
  let accessUnsubs = [];
  function stopAccessListeners(){ accessUnsubs.forEach(u => u()); accessUnsubs = []; }

  // Works out who this login is: the owner of businesses/{uid}, a salesperson listed in
  // users/{uid}, or neither yet (a new owner finishing setup, or someone not added).
  function findBusiness(user){
    stopAccessListeners();
    shopWatched = shopMeta = null; ownerOk = false; ownerMeta = {};
    showGate('loading', 'Checking access…');
    let decided = false, answered;
    const answer = new Promise(done => { answered = done; }); // Firebase itself has said whether they own a business
    accessUnsubs.push(fb.onSnapshot(fb.doc(fb.db, 'businesses', user.uid), { includeMetadataChanges: true }, (snap)=>{
      if(!snap.metadata.fromCache) answered();
      if(snap.exists() && snap.data().suspended){
        // The phone's saved copy may be out of date (e.g. just restored): when online, wait
        // for Firebase's live answer before locking anyone out.
        if(snap.metadata.fromCache && navigator.onLine) return;
        decided = true; lockOut(SUSPENDED_MSG); return;
      }
      if(snap.exists() && snap.data().removed === true){
        // Access removed for 3 months: keep listening, so a restore opens the ledger again.
        if(snap.metadata.fromCache && navigator.onLine) return;
        decided = true; showAccessRemoved(snap.data()); return;
      }
      if(snap.exists() && snap.data().approved === false){
        // Waiting for the platform admin's approval, or declined. Keep listening (unlike
        // lockOut), so the ledger opens by itself the moment it's approved.
        if(snap.metadata.fromCache && navigator.onLine) return;
        decided = true; waitForApproval(snap.data().declined === true); return;
      }
      if(snap.exists()){
        // (This phone's copy may still have the old username: when online, wait for the live one.)
        if(loginUsername && loginUsername !== snap.data().ownerUsername && snap.metadata.fromCache && navigator.onLine) return;
        decided = true;
        if(rejectUsernameCase(snap.data().ownerUsername || '')) return;
        ownerMeta = snap.data() || {};
        ownerUsername = ownerMeta.ownerUsername || '';
        if(document.activeElement !== $('#ownerUsernameInput')) $('#ownerUsernameInput').value = ownerUsername;
        openOwnerShop(user, !snap.metadata.fromCache && !snap.metadata.hasPendingWrites);
        return;
      }
      if(decided) return;
      if(snap.metadata.fromCache && !navigator.onLine){ showGate('loading', 'No internet connection — connect once to finish signing in.'); return; }
      if(pendingSignup) return; // their business is being created right now
      decided = true;
      findStaffBusiness(user, answer);
    }, ()=> { answered(); if(!decided){ decided = true; findStaffBusiness(user, answer); } }));
  }

  // Nothing saved on this phone about this login, and Firebase hasn't answered: that says nothing
  // about whether they have access, so keep waiting. The ledger opens by itself once it's through.
  function waitForAnswer(snap){
    if(snap.exists() || !snap.metadata.fromCache) return false;
    showGate('loading', navigator.onLine ? 'The internet is weak. Still trying to finish signing in…' : 'No internet connection — connect once to finish signing in.');
    return true;
  }

  function findStaffBusiness(user, answer){
    let known = null; // what was last acted on, since an answer from Firebase can repeat the phone's own copy
    const notAddedMsg = `This account (${displayLogin(user.email) || user.uid}) doesn't have access to a ledger. Ask your business owner to add it in Settings → Team.`;
    accessUnsubs.push(fb.onSnapshot(fb.doc(fb.db, 'users', user.uid), { includeMetadataChanges: true }, async (snap)=>{
      if(waitForAnswer(snap)) return;
      const now = snap.exists() ? snap.data().businessId : '';
      if(now === known) return;
      // Moved to another of the owner's shops, while this phone's copy still said the old one: open afresh.
      if(known && now){ switching = true; stopListeners(); stopAccessListeners(); location.reload(); return; }
      known = now;
      if(!snap.exists()){
        // Not on anyone's team. Never offered a new business before it's sure they don't own one already.
        await answer;
        if(role || currentUser !== user) return;
        if(user.uid === LEGACY_OWNER_UID){ if(!rejectLoginMismatch('owner')) showSetup(true); return; }
        // Someone on the original ledger whose owner hasn't moved it across yet.
        try{
          const legacy = await fb.getDoc(fb.doc(fb.db, 'staff', user.uid));
          if(legacy.exists()){ lockOut('Your business is moving to the new version of the ledger. Ask the owner to sign in once to finish, then sign in again.'); return; }
        }catch(e){}
        if(role || currentUser !== user) return; // their own business was found meanwhile
        if(loginIntent === 'staff'){ lockOut(notAddedMsg); return; }
        showSetup(false); // an owner whose sign-up didn't finish
        return;
      }
      const b = snap.data().businessId;
      watchStaffAccess(user, b);
    }, ()=> lockOut(notAddedMsg)));
  }

  function watchStaffAccess(user, b){
    const notAddedMsg = `This account (${displayLogin(user.email) || user.uid}) doesn't have access to this ledger. Ask the owner to add it in Settings → Team.`;
    accessUnsubs.push(fb.onSnapshot(fb.doc(fb.db, 'businesses', b, 'staff', user.uid), { includeMetadataChanges: true }, async (snap)=>{
      if(snap.exists() && snap.data().active !== false){
        if(role !== 'staff'){
          bizId = b;
          enterApp('staff'); // the shop's name follows from the listener below
        }
        return;
      }
      if(waitForAnswer(snap)) return;
      lockOut(role === 'staff' ? REMOVED_MSG : notAddedMsg);
    }, async ()=>{
      // Denied: either they were removed, or the whole business was suspended.
      let suspended = false;
      let bizRemoved = false;
      try{ const biz = await fb.getDoc(fb.doc(fb.db, 'businesses', b)); suspended = !!(biz.exists() && (biz.data().suspended || biz.data().approved === false)); bizRemoved = !!(biz.exists() && biz.data().removed === true); }catch(e){}
      lockOut(suspended ? SUSPENDED_MSG : bizRemoved ? BIZ_REMOVED_STAFF_MSG : (role === 'staff' ? REMOVED_MSG : notAddedMsg));
    }));
    // Live: if the business is suspended mid-shift, lock them out.
    accessUnsubs.push(fb.onSnapshot(fb.doc(fb.db, 'businesses', b), { includeMetadataChanges: true }, (snap)=>{
      if(snap.exists() && snap.data().name && bizId === b){ bizName = snap.data().name.trim(); updateWhoLabel(); }
      if(snap.exists()){
        const was = JSON.stringify(bizOwner);
        bizOwner = { name: (snap.data().ownerName || '').trim(), phone: snap.data().ownerPhone || '' };
        if(role === 'staff' && was !== JSON.stringify(bizOwner)) renderPending();
      }
      if(!snap.exists() || (snap.metadata.fromCache && navigator.onLine)) return;
      if(snap.data().suspended) lockOut(SUSPENDED_MSG);
      else if(snap.data().removed === true) lockOut(BIZ_REMOVED_STAFF_MSG);
    }, ()=>{}));
  }

  // New business owners must confirm their email (Firebase emails them a link) before their
  // business is created; the rules check this too. Their business details wait on this phone.
  function pendingKey(){ return 'pendingBiz:' + (currentUser ? currentUser.uid : ''); }
  function savePending(details){ try{ localStorage.setItem(LS_PREFIX + pendingKey(), JSON.stringify(details)); }catch(e){} }
  function readPending(){ try{ return JSON.parse(localStorage.getItem(LS_PREFIX + pendingKey()) || 'null'); }catch(e){ return null; } }
  function clearPending(){ try{ localStorage.removeItem(LS_PREFIX + pendingKey()); }catch(e){} }
  function showVerify(note){
    showGate('verify');
    $('#verifyMsg').innerHTML = `<strong>Confirm your email</strong><br>We sent a link to <strong>${escapeHtml(currentUser.email || '')}</strong>. Open it (check spam too), then come back and tap the button below.`;
    if(note){ $('#authStatus').className = 'status error'; $('#authStatus').textContent = note; }
  }

  // "Which terminals do you use?" on the sign-up forms: null until one is picked.
  const pickedProviders = form => { const on = Array.from(document.querySelectorAll(`${form} .uses-pick input:checked`), i => i.value); return on.length ? on : null; };
  const PICK_MSG = 'Choose the terminals you use.';
  function showSetup(isLegacy){
    if(!isLegacy && currentUser && !currentUser.emailVerified){ showVerify(); return; }
    showGate('setup');
    if(!isLegacy){
      const pending = readPending();
      if(pending){
        if(!$('#setupBizName').value) $('#setupBizName').value = pending.name || '';
        if(!$('#setupOwnerName').value) $('#setupOwnerName').value = pending.ownerName || '';
        if(!pickedProviders('#setupForm')) (pending.providers || []).forEach(p =>{ const i = $(`#setupForm .uses-pick input[value="${p}"]`); if(i) i.checked = true; });
      }
    }
    $('#setupIntro').innerHTML = isLegacy
      ? '<strong>Name your business</strong><br>The ledger now supports separate businesses. Name yours, and everything you have now — transactions, settings and your team — moves into it. The old copy is kept as a backup.'
      : '<strong>Finish setting up your business</strong><br>Your account was created but your business wasn\'t. Name it to continue.';
    $('#setupForm').dataset.legacy = isLegacy ? '1' : '';
    $('#setupForm .uses-pick').style.display = isLegacy ? 'none' : ''; // their settings move with them
    $('#setupSubmit').textContent = isLegacy ? 'Create my business and move my ledger' : 'Create my business';
    $('#setupOwnerName').value = $('#setupOwnerName').value || '';
  }

  // Creates businesses/{uid} last, so the app opens only once everything is in place.
  async function createBusiness(name, ownerName, statusEl, isLegacy, username, phone, providers){
    // termsAcceptedAt must be the server time of this write (the rules check it).
    const uid = currentUser.uid;
    bizId = uid;
    const legacy = isLegacy ? await moveLegacyLedger(statusEl, false) : null;
    // One batch: the business itself, its settings and team, and each salesperson's
    // users/{uid} pointer (the rules only accept those for a business that exists).
    const batch = fb.writeBatch(fb.db);
    if(legacy){
      if(statusEl) statusEl.textContent = 'Moving settings and team…';
      if(legacy.settings) batch.set(fb.doc(fb.db, 'businesses', uid, 'settings', 'shop'), legacy.settings);
      legacy.staff.forEach(d=>{
        batch.set(fb.doc(fb.db, 'businesses', uid, 'staff', d.id), d.data(), { merge: true });
        if(d.id !== uid) batch.set(fb.doc(fb.db, 'users', d.id), { businessId: uid, role: 'staff' });
      });
    }
    batch.set(fb.doc(fb.db, 'businesses', uid, 'staff', uid), { name: ownerName, email: currentUser.email || '' }, { merge: true });
    const bizDoc = {
      // The owner's name (required at sign-up) is kept here too, so the admin list always has it.
      name, ownerUid: uid, ownerName, ownerEmail: currentUser.email || '', createdAt: fb.serverTimestamp(),
      termsAcceptedAt: fb.serverTimestamp(), termsVersion: TERMS_VERSION,
      // New businesses wait for the platform admin's approval (the rules insist on it).
      approved: uid === PLATFORM_ADMIN_UID
    };
    if(phone) bizDoc.ownerPhone = normalizePhone(phone);
    // Becomes a setting once Ledger opens (nothing can be saved to Settings before approval).
    if(providers) bizDoc.providers = providers;
    // The username picked at sign-up goes in the same batch: once the business exists and is
    // waiting for approval, the owner can't change it until it's approved.
    if(username){
      bizDoc.ownerUsername = username;
      batch.set(fb.doc(fb.db, 'usernames', username.toLowerCase()), { email: currentUser.email, businessId: uid });
    }
    batch.set(fb.doc(fb.db, 'businesses', uid), bizDoc);
    await batch.commit();
    if(username) ownerUsername = username;
  }

  // Copies the original single-business ledger (top-level collections) into the owner's
  // business. Same document ids, so nothing duplicates; with onlyMissing it leaves alone
  // anything already copied, so later changes (like a delete) aren't overwritten.
  async function moveLegacyLedger(statusEl, onlyMissing){
    const uid = currentUser.uid;
    const say = (t) => { if(statusEl){ statusEl.className = 'status'; statusEl.textContent = t; } };
    say('Reading your current ledger…');
    const [txSnap, staffSnap, settingsSnap] = await Promise.all([
      fb.getDocs(fb.collection(fb.db, 'transactions')),
      fb.getDocs(fb.collection(fb.db, 'staff')),
      fb.getDoc(fb.doc(fb.db, 'settings', 'shop'))
    ]);
    let existing = new Set();
    if(onlyMissing){
      const have = await fb.getDocs(fb.collection(fb.db, 'businesses', uid, 'transactions'));
      existing = new Set(have.docs.map(d => d.id));
    }
    const docs = txSnap.docs.filter(d => !existing.has(d.id));
    const BATCH = 400;
    for(let i = 0; i < docs.length; i += BATCH){
      const batch = fb.writeBatch(fb.db);
      docs.slice(i, i + BATCH).forEach(d => batch.set(fb.doc(fb.db, 'businesses', uid, 'transactions', d.id), d.data()));
      say(`Moving transactions… ${Math.min(i + BATCH, docs.length)} of ${docs.length}`);
      await batch.commit();
    }
    return { copied: docs.length, staff: staffSnap.docs, settings: settingsSnap.exists() ? settingsSnap.data() : null };
  }

  // Their access was removed for 3 months. Once the time is up they can apply again, which
  // puts the business back in the admin's waiting list.
  function showAccessRemoved(data){
    waitForApproval(false);
    const until = data.removedUntil && data.removedUntil.toDate ? data.removedUntil.toDate() : null;
    const canApply = !!until && until <= new Date();
    $('#authBlocked').textContent = canApply
      ? 'Your business\'s access to Ledger was removed. The 3 months are over, so you can apply again — your business will wait for approval by the Ledger team.'
      : `Your business's access to Ledger has been removed${until ? ` until ${longDate(until)}` : ''}. You can apply again after that. If you think this is a mistake, contact the Ledger team using the details in the Terms of Use.`;
    $('#authApplyAgain').style.display = canApply ? '' : 'none';
  }
  $('#authApplyAgain').addEventListener('click', async ()=>{
    if(!fb || !currentUser) return;
    const btn = $('#authApplyAgain'); const st = $('#authStatus');
    if(offlineBlock(st)) return;
    btn.disabled = true;
    try{
      await fb.updateDoc(fb.doc(fb.db, 'businesses', currentUser.uid), { removed: false, approved: false, declined: false, appliedAgainAt: fb.serverTimestamp() });
      st.textContent = '';
    }catch(err){ st.className = 'status error'; st.textContent = 'Could not apply again: ' + err.message; }
    finally{ btn.disabled = false; }
  });

  function waitForApproval(declined){
    ownerOk = false;
    stopListeners();
    role = null; settingsUnlocked = false;
    placeSideCards();
    recentTx = []; olderTx = []; transactions = [];
    delete document.body.dataset.role;
    showGate('blocked', declined ? DECLINED_MSG : PENDING_MSG);
  }

  function lockOut(message){
    stopListeners();
    stopAccessListeners();
    role = null; settingsUnlocked = false;
    placeSideCards();
    recentTx = []; olderTx = []; transactions = [];
    delete document.body.dataset.role;
    showGate('blocked', message);
  }

  async function loadBusinessSettings(){
    // Start clean, then use this business's last-known settings (if this phone has them)
    // so fees calculate straight away; the live copy from Firebase follows.
    settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    try{
      const cached = await store.get(settingsCacheKey());
      if(cached && cached.value) applyParsedSettings(JSON.parse(cached.value));
    }catch(e){}
    populateSettingsUI();
    refreshAuto();
    render();
  }

  function enterApp(newRole){
    if(rejectLoginMismatch(newRole)) return;
    role = newRole;
    document.body.dataset.role = role;
    settingsUnlocked = role === 'owner';
    placeSideCards();
    // Staff open on their own figures ("how am I doing today?"); Everyone is one tap away.
    state.loggedByFilter = role === 'staff' && currentUser ? currentUser.uid : 'All';
    $('#authGate').style.display = 'none';
    if($('#appWrap').style.display === 'none'){ $('#appWrap').style.display = ''; window.scrollTo(0, 0); }
    updateWhoLabel();
    updateSyncBadge();
    renderTeamUI();
    renderLoggedByFilter();
    renderImportUI();
    renderLegacyUI();
    renderAdminUI();
    loadBusinessSettings().then(startSettingsListener);
    startTeamListener();
    startCashListeners(); // small, so ahead of the transactions
    startTxListener();
    preloadOlderTransactions();
    startPresence();
    startActivityListener();
    startMails();
    startShops();
    if(signingIn){ signingIn = false; logActivity('login'); }
    render();
    openDesktopCardsOnce();
    returnAfterRefresh();
    goAfterSwitch();
    bellSoon();
  }
  // On a computer, Transaction Log, Performance Overview and Calculator start open each time
  // the app opens (each can still be closed); on a phone they start closed.
  let desktopCardsOpened = false;
  function openDesktopCardsOnce(){
    if(desktopCardsOpened || !desktopQuery.matches) return;
    desktopCardsOpened = true;
    if($('#logContent').style.display !== 'block') openLogDropdown();
    if($('#summaryContent').style.display !== 'block'){ $('#summaryContent').style.display = 'block'; $('#summaryCaret').classList.add('open'); }
    if($('#calcBody').style.display !== 'block') toggleCalculatorDropdown();
  }

  // ---------- Several shops ----------
  // An owner's first shop is businesses/{their UID}, and any more are {UID}-2 up to {UID}-10, each
  // with its own records, staff and settings. One is open at a time: opening another loads Ledger
  // afresh, so nothing of one shop can end up in another. The owner's name, email and phone are
  // kept on the first and copied to the rest (syncShops).
  const shopNo = id => Number(String(id).split('-')[1] || 1);
  const pickKey = uid => LS_PREFIX + 'shop_' + uid, GO_KEY = LS_PREFIX + 'goTo';
  function pickedShop(uid){
    let id = null;
    try{ id = sessionStorage.getItem(pickKey(uid)) || localStorage.getItem(pickKey(uid)); }catch(e){}
    return id && ownerOf(id) === uid && /^[^-]+(-([2-9]|10))?$/.test(id) ? id : uid;
  }
  // (Kept for this tab as well, so two tabs can each have their own shop open.)
  function pickShop(uid, id){ try{ sessionStorage.setItem(pickKey(uid), id); localStorage.setItem(pickKey(uid), id); }catch(e){} }
  let shopWatched = null, shopMeta = null, ownerOk = false;
  // Their first business is in order: open the shop they were last in.
  function openOwnerShop(user, live){
    ownerOk = true;
    const id = role === 'owner' ? bizId : pickedShop(user.uid);
    if(id === user.uid) shopMeta = ownerMeta;
    else if(shopWatched !== id){
      shopWatched = id; shopMeta = null;
      accessUnsubs.push(fb.onSnapshot(fb.doc(fb.db, 'businesses', id), { includeMetadataChanges: true }, snap =>{
        if(currentUser !== user || shopWatched !== id) return;
        if(waitForAnswer(snap)) return;
        const gone = !snap.exists() || snap.data().suspended || snap.data().removed === true;
        if(gone && snap.metadata.fromCache && navigator.onLine) return;
        if(gone) return backToFirstShop(user.uid);
        shopMeta = snap.data();
        if(ownerOk) shopReady(id);
      }, ()=>{ if(currentUser === user && shopWatched === id) backToFirstShop(user.uid); }));
    }
    if(shopMeta) shopReady(id);
    if(live){ syncOwnerEmail(); syncShops(); }
  }
  function shopReady(id){
    const first = id === ownerOf(id);
    bizId = id;
    bizName = (shopMeta.name || '').trim();
    // The limits on the owner's own details are the first shop's; each shop's name has its own.
    bizMeta = first ? ownerMeta : Object.assign({}, ownerMeta, { name: shopMeta.name, nameChangedAt: shopMeta.nameChangedAt || null, providers: null });
    renderEditLimits();
    if(role !== 'owner'){ try{ sessionStorage.setItem(pickKey(ownerOf(id)), id); }catch(e){} enterApp('owner'); } else updateWhoLabel();
    renderEditLimits();
  }
  function backToFirstShop(uid){
    pickShop(uid, uid);
    if(role === 'owner') return switchShop(uid);
    shopWatched = null; shopMeta = ownerMeta;
    if(ownerOk) shopReady(uid);
  }
  // go: where to be once it's open (see goTo).
  let switching = false;
  function switchShop(id, go){
    // Without a copy on this phone, anything not uploaded yet would be lost.
    if(!fb.keepsCopy && pendingUploads > 0) return `${pendingUploads} transaction${pendingUploads === 1 ? '' : 's'} not uploaded yet. Wait a moment, then try again.`;
    pickShop(currentUser.uid, id);
    if(pickedShop(currentUser.uid) !== id) return "This browser doesn't let Ledger remember which shop to open. Turn off private browsing, then try again.";
    try{ sessionStorage.removeItem(PLACE_KEY); if(go) sessionStorage.setItem(GO_KEY, JSON.stringify(go)); else sessionStorage.removeItem(GO_KEY); }catch(e){}
    switching = true;
    writePresence(false);
    try{ history.replaceState({}, ''); }catch(e){}
    location.reload();
  }

  let shops = [], shopsLive = false, shopsUnsub = null;
  const shopList = () => shops.some(s => s.id === ownerId()) ? shops : [{ id: ownerId(), name: ownerMeta.name || bizName }];
  const shopOff = s => !!s.suspended || s.removed === true;
  const shopNameOf = id => id === bizId ? bizName : ((shops.find(s => s.id === id) || {}).name || 'Shop').trim();
  function startShops(){
    if(role !== 'owner') return;
    const uid = currentUser.uid;
    shopsUnsub = fb.onSnapshot(fb.query(fb.collection(fb.db, 'businesses'), fb.where('ownerUid', '==', uid)), { includeMetadataChanges: true }, snap =>{
      shops = snap.docs.map(d => Object.assign({}, d.data(), { id: d.id })).filter(s => ownerOf(s.id) === uid).sort((a, b)=> shopNo(a.id) - shopNo(b.id));
      shopsLive = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
      syncShops();
      othersTimer = othersTimer || setTimeout(watchOthers, 3000); // out of the way of opening
      if(othersOn) watchOthers();
      renderSheet(); bellSoon();
    }, ()=>{ shops = []; shopsLive = false; renderSheet(); });
  }
  function stopShops(){
    if(shopsUnsub) shopsUnsub();
    shopsUnsub = null; shops = []; shopsLive = false;
    clearTimeout(othersTimer); othersTimer = null; othersOn = false;
    Object.values(others).forEach(stopOther); others = {};
    clearTimeout(bellTimer); bellTimer = null; bellItems = []; showBellCount(); mindOn = null; clearTimeout(mindTimer); drawMind();
  }
  // Brings a change to the owner's name, email or phone over to their other shops.
  const OWNER_DETAILS = ['ownerName', 'ownerEmail', 'ownerPhone'];
  let syncedShops = '';
  async function syncShops(){
    if(role !== 'owner' || !shopsLive || !ownerMeta.ownerUid || !reachable()) return;
    const uid = currentUser.uid, first = shops.find(s => s.id === uid);
    // Only once both copies of the first shop agree, so an older one is never copied out.
    if(!first || OWNER_DETAILS.some(k => (first[k] || null) !== (ownerMeta[k] || null))) return;
    const behind = shops.filter(s => s.id !== uid && !shopOff(s) && OWNER_DETAILS.some(k => (s[k] || null) !== (first[k] || null)));
    const now = JSON.stringify([behind.map(s => s.id), OWNER_DETAILS.map(k => first[k])]);
    if(!behind.length || now === syncedShops) return;
    syncedShops = now;
    behind.forEach(s =>{
      const change = {}, batch = fb.writeBatch(fb.db);
      OWNER_DETAILS.forEach(k =>{ if((s[k] || null) !== (first[k] || null)) change[k] = first[k] === undefined ? fb.deleteField() : first[k]; });
      batch.update(fb.doc(fb.db, 'businesses', s.id), change);
      batch.set(fb.doc(fb.db, 'businesses', s.id, 'staff', uid), { name: first.ownerName || '', email: first.ownerEmail || '' }, { merge: true });
      batch.commit().catch(()=>{}); // tried again the next time Ledger opens
    });
  }

  // --- The owner's other shops, for All shops and the bell
  // What they need is small and is kept up to date while Ledger is open: the team, settings, the
  // latest reports, money owed and the last two days of activity. Their transactions are fetched
  // only while All shops is open (watchShopTx).
  let others = {}, othersTimer = null, othersOn = false;
  const sinceYesterday = () =>{ const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 1); return d.getTime(); };
  function watchOthers(){
    othersOn = true;
    if(role !== 'owner' || !fb) return;
    const want = shops.filter(s => s.id !== bizId && !shopOff(s)).map(s => s.id);
    Object.keys(others).forEach(id =>{ if(!want.includes(id)){ stopOther(others[id]); delete others[id]; } });
    want.forEach(id =>{
      if(others[id]) return;
      const o = others[id] = { id, team: {}, names: {}, settings: DEFAULT_SETTINGS, counts: {}, open: [], recent: [], activity: [], moved: [], tx: null, got: {}, stops: [] };
      const col = name => fb.collection(fb.db, 'businesses', id, name), since = fb.Timestamp.fromMillis(sinceYesterday());
      const row = d => Object.assign({}, d.data({ serverTimestamps: 'estimate' }), { id: d.id });
      const listen = (key, query, take) => o.stops.push(fb.onSnapshot(query, snap =>{
        take(snap);
        o.got[key] = true; o.ready = ['team', 'settings', 'counts', 'open', 'recent', 'activity', 'moved'].every(k => o.got[k]);
        renderSheet(); bellSoon();
      }, ()=>{ o.failed = true; renderSheet(); }));
      listen('team', col('staff'), snap =>{
        o.team = {}; o.names = {};
        snap.docs.forEach(d =>{ const x = d.data(); o.team[d.id] = { name: x.name || '', active: x.active !== false }; if((x.name || '').trim()) o.names[d.id] = x.name.trim(); });
      });
      listen('settings', fb.doc(fb.db, 'businesses', id, 'settings', 'shop'), snap =>{ try{ o.settings = Object.assign({}, DEFAULT_SETTINGS, JSON.parse(snap.data().json)); }catch(e){} });
      listen('counts', fb.query(col('counts'), fb.orderBy('day', 'desc'), fb.limit(9)), snap =>{ o.counts = {}; snap.docs.forEach(d =>{ o.counts[d.id] = d.data({ serverTimestamps: 'estimate' }); }); });
      listen('open', fb.query(col('pending'), fb.where('settled', '==', false)), snap =>{ o.open = snap.docs.map(row); });
      listen('recent', fb.query(col('pending'), fb.where('lastPaidAt', '>=', since)), snap =>{ o.recent = snap.docs.map(row); });
      listen('activity', fb.query(col('activity'), fb.where('at', '>=', since), fb.orderBy('at', 'desc'), fb.limit(300)), snap =>{ o.activity = snap.docs.map(activityDoc); });
      // Transactions the owner moved to another report change how a report came out.
      listen('moved', fb.query(col('transactions'), fb.where('changedAt', '>=', fb.Timestamp.fromMillis(Date.now() - 9 * 86400e3))), snap =>{ o.moved = snap.docs.map(docToTx); });
    });
  }
  function stopOther(o){ o.stops.forEach(f => f()); if(o.txStop) o.txStop(); }
  // Runs fn as if that shop were the one open, so its figures come from the very same sums as in the shop
  // itself. fn only reads, and finishes before anything else runs.
  function inShop(id, fn){
    const o = others[id];
    if(id === bizId || !o) return fn();
    const was = [bizId, counts, settings, transactions, pendingOpen, pendingRecent, teamNames, teamMembers, pendingReady, countsReady, movedFrom, moved];
    try{
      [bizId, counts, settings, transactions, pendingOpen, pendingRecent, teamNames, teamMembers, pendingReady, countsReady, movedFrom, moved]
        = [id, o.counts, o.settings, o.tx || o.moved, o.open, o.recent, o.names, o.team, true, true, null, []];
      return fn();
    }finally{ [bizId, counts, settings, transactions, pendingOpen, pendingRecent, teamNames, teamMembers, pendingReady, countsReady, movedFrom, moved] = was; }
  }
  // Another shop's last RECENT_DAYS of transactions. As with the open one, a phone that has them
  // already asks only for what's new (see "What this phone already has").
  function watchShopTx(o){
    if(o.txStop) return;
    const col = fb.collection(fb.db, 'businesses', o.id, 'transactions'), recent = recentSinceISO(), stops = [], parts = {}, sure = {};
    const kept = o.base ? { newest: o.newest } : readKept(o.id);
    let over = false, checked = false;
    o.txStop = ()=>{ over = true; stops.forEach(f => f()); o.txStop = null; };
    o.txFailed = false;
    const newestOf = list => list.reduce((a, t)=> t.pending || !t.createdAtMs ? a : Math.max(a, t.createdAtMs), 0);
    const show = ()=>{
      const byId = new Map();
      [o.base, parts.changed, parts.late, parts.live].forEach(l => (l || []).forEach(t => byId.set(t.id, t)));
      o.tx = [...byId.values()];
      renderSheet();
    };
    // Counted once, in case this phone's copy has lost something: then it's all fetched again.
    const check = async ()=>{
      for(let i = 0; i < 2; i++){
        let n;
        try{ n = (await fb.getCountFromServer(fb.query(col, fb.where('date', '>=', recent), fb.orderBy('date', 'desc')))).data().count; }catch(e){ return; }
        if(over || n === o.tx.filter(t => t.phoneDate >= recent).length) return;
        await new Promise(res => setTimeout(res, 4000));
      }
      if(over || o.rechecked) return;
      o.rechecked = true; o.txStop(); o.base = null; o.tx = null;
      try{ localStorage.removeItem(keptKey(o.id)); }catch(e){}
      watchShopTx(o);
    };
    (async ()=>{
      if(!o.base){
        const snap = await (kept ? fb.getDocsFromCache : fb.getDocs)(fb.query(col, fb.where('date', '>=', recent), fb.orderBy('date', 'desc')));
        if(over) return;
        if(!kept && snap.metadata.fromCache && reachable()) throw new Error('not loaded');
        o.base = snap.docs.map(docToTx); o.baseSure = !!kept || !snap.metadata.fromCache;
      }
      const from = new Date(sinceYesterday()).toISOString(), since = fb.Timestamp.fromMillis(Math.max(0, (kept ? kept.newest : newestOf(o.base)) - KEPT_MARGIN));
      const listen = (name, query) => stops.push(fb.onSnapshot(query, { includeMetadataChanges: true }, snap =>{
        if(over) return;
        parts[name] = snap.docs.map(docToTx); sure[name] = !snap.metadata.fromCache;
        const all = sure.live && sure.late && sure.changed;
        o.txReady = o.txReady || all || !reachable();
        show();
        if(!all || !o.baseSure) return;
        const was = (o.base && readKept(o.id)) || { older: false, fullAt: Date.now() }, newest = newestOf(o.tx);
        o.newest = newest;
        if(newest && fb.keepsCopy) try{ localStorage.setItem(keptKey(o.id), JSON.stringify(Object.assign(was, { newest }))); }catch(e){}
        if(!checked && kept){ checked = true; check(); }
      }, ()=>{ if(!over){ o.txFailed = true; renderSheet(); } }));
      listen('live', fb.query(col, fb.where('date', '>=', from), fb.orderBy('date', 'desc')));
      listen('late', fb.query(col, fb.where('createdAt', '>=', since), fb.orderBy('createdAt', 'desc')));
      listen('changed', fb.query(col, fb.where('changedAt', '>=', since), fb.orderBy('changedAt', 'desc')));
    })().catch(()=>{ if(!over){ o.txFailed = true; o.txStop(); renderSheet(); } });
  }

  // --- The page over everything: Your shops, All shops, Add a shop and Notifications
  let sheet = null, sheetNote = '', sheetErr = '';
  const STAFF_SHEETS = ['bell', 'ask'];
  const SHEETS = { shops: 'Your shops', all: 'All shops', add: 'Add a shop', bell: 'Notifications', story: 'What happened', ask: 'Ask Ledger', teach: 'Teach Ledger' };
  const ICON = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SHOP_ICON = ICON('<path d="M4 10v9.500h16V10"/><path d="M3 9.500L5 4.500h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M10 19.500v-5h4v5"/>');
  const GO_ICON = '<svg class="go" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  const HERE_ICON = '<svg class="here" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg>';
  let sheetFocus = null;
  function openSheet(name){
    if(!role || (role !== 'owner' && !STAFF_SHEETS.includes(name))) return;
    if(!sheet) sheetFocus = document.activeElement;
    showSheet(name);
    addStep({ ledgerSheet: name, sheets: history.state && history.state.ledgerSheet ? (history.state.sheets || 1) + 1 : 1 }); // how many are open, one over the other
  }
  function showSheet(name){
    if(sheet !== name){ sheetNote = name === 'shops' ? sheetNote : ''; sheetErr = ''; if(name === 'bell') bellFresh = null; if(name === 'add') newShop = null; if(name === 'teach'){ teachNote = ''; teachGoing = null; } }
    sheet = name;
    $('#sheet').hidden = false; $('#sheet').scrollTop = 0; drawMind();
    $('#sheetTitle').textContent = SHEETS[name];
    $('#sheetBody')._html = null;
    document.documentElement.classList.add('sheet-open');
    if(name === 'shops' || name === 'all') watchOthers();
    if(name !== 'all') stopShopTx();
    renderSheet();
    $('#sheetClose').focus({ preventScroll: true });
  }
  function stopShopTx(){ Object.values(others).forEach(o =>{ if(o.txStop) o.txStop(); }); }
  function hideSheet(){
    if(!sheet) return;
    sheet = null; sheetNote = sheetErr = ''; newShop = null;
    $('#sheet').hidden = true; $('#sheetBody').innerHTML = ''; fitAsk();
    document.documentElement.classList.remove('sheet-open');
    stopShopTx(); drawMind();
    if(sheetFocus && sheetFocus.isConnected) sheetFocus.focus({ preventScroll: true });
  }
  function closeSheet(){ if(history.state && history.state.ledgerSheet) history.back(); else hideSheet(); }
  $('#sheetClose').addEventListener('click', closeSheet);
  window.addEventListener('popstate', ()=>{
    const name = history.state && history.state.ledgerSheet;
    if(name && SHEETS[name] && role && (role === 'owner' || STAFF_SHEETS.includes(name))) showSheet(name); else hideSheet();
  });
  // (Ahead of the Esc of whatever is under it.)
  document.addEventListener('keydown', e =>{ if(e.key === 'Escape' && sheet){ e.preventDefault(); e.stopImmediatePropagation(); closeSheet(); } }, true);
  $('#shopsBtn').addEventListener('click', ()=> openSheet('shops'));
  $('#bellBtn').addEventListener('click', ()=>{ if(sheet !== 'bell') openSheet('bell'); });

  function renderSheet(){
    if(!sheet || !role) return;
    const body = $('#sheetBody');
    if(sheet === 'add'){ if(!body._html){ body._html = 'add'; drawNewShop(); } return; }
    if(sheet === 'ask') return drawAsk();
    if(sheet === 'teach' && teachOpen !== null && $('#teachForm')) return; // what is being typed stays
    const html = { shops: shopsHtml, all: allShopsHtml, bell: bellHtml, story: storyHtml, teach: teachHtml }[sheet]();
    if(body._html === html) return;
    body._html = html; body.innerHTML = html;
  }
  const staffCount = team => Object.keys(team).filter(uid => uid !== ownerId() && team[uid].active !== false).length;
  function shopsHtml(){
    const list = shopList(), used = list.length;
    const row = s =>{
      const here = s.id === bizId, team = here ? teamMembers : (others[s.id] || { got: {} }).got.team ? others[s.id].team : null;
      const bits = [shopOff(s) ? 'Not available' : team ? `${staffCount(team)} staff` : '', here ? 'You are here' : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="sheet-row" data-shop="${s.id}"${shopOff(s) ? ' disabled' : ''}${here ? ' aria-current="true"' : ''}>${SHOP_ICON}<span><b>${escapeHtml((s.name || 'Shop').trim())}</b><small>${bits || '&nbsp;'}</small></span>${here ? HERE_ICON : GO_ICON}</button>`;
    };
    return `${sheetNote ? `<p class="sheet-note good" role="status">${escapeHtml(sheetNote)}</p>` : ''}${sheetErr ? `<p class="sheet-note bad" role="alert">${escapeHtml(sheetErr)}</p>` : ''}
      ${used > 1 ? `<div class="settings-rows"><button type="button" class="sheet-row" data-sheet="all">${ICON('<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>')}<span><b>All shops</b><small>Compare profit, reports and Pending</small></span>${GO_ICON}</button></div>` : ''}
      <div class="sheet-cap">${used > 1 ? 'Open a shop' : 'Your shop'}</div><div class="settings-rows">${list.map(row).join('')}</div>
      ${used < MAX_SHOPS ? '<button type="button" class="addbtn sheet-add" data-sheet="add">+ Add a shop</button>' : `<p class="sheet-note">You have ${MAX_SHOPS} shops, the most one owner can have.</p>`}
      ${used > 1 ? '' : '<p class="sheet-note">Run more than one shop? Add each one here and see them all from this login.</p>'}`;
  }
  // One shop's figures, worked out inside inShop.
  function shopFigures(id){
    const o = others[id], here = id === bizId, ready = here ? countsReady && pendingReady : !!(o && o.ready), gotTx = here ? txReady : !!(o && o.tx && o.txReady);
    return inShop(id, ()=>{
      const out = { ready, gotTx, failed: !here && !!o && (o.failed || o.txFailed) };
      if(gotTx){
        const d = new Date(), start = new Date(d.getFullYear(), d.getMonth(), 1).getTime(), today = dayProfit(dayKey(d));
        out.today = today.profit; out.n = today.n;
        out.month = money2(transactions.reduce((a, t)=> t.deleted || Date.parse(t.date) < start ? a : a + t.netProfit, 0));
      }
      if(ready){
        out.owed = money2(allPending().filter(p => !p.settled).reduce((a, p)=> a + owedLeft(p), 0));
        const day = Object.keys(counts).filter(k => partsIn(counts[k]).length).sort().pop();
        if(day){
          const part = partsIn(counts[day]).pop(), x = counts[day][part], v = verdictOf(day, part), at = x.firstAtMs || x.atMs;
          out.report = { name: PART_NAMES[part], v: v || { cls: '', text: 'Saved' }, by: nameFor(loggerOf(x)), at: dayKey(new Date(at)) === dayKey(new Date()) ? logTimeFormat.format(new Date(at)) : stampText(at) };
        }
      }
      return out;
    });
  }
  function allShopsHtml(){
    const list = shopList().filter(s => !shopOff(s));
    list.forEach(s =>{ const o = others[s.id]; if(o && !o.txStop && !o.txFailed) watchShopTx(o); });
    const all = list.map(s => ({ s, f: shopFigures(s.id) })), done = k => all.every(x => x.f[k]), sum = k => money2(all.reduce((a, x)=> a + (x.f[k] || 0), 0));
    const wait = '…', sign = n => n < 0 ? 'down' : 'up', cls = { ok: 'up', over: 'up', short: 'down' };
    const line = (label, value, c = '', small = '') => `<div class="shop-line"><span>${label}</span><b class="${c}">${value}${small ? `<small>${small}</small>` : ''}</b></div>`;
    const failed = all.filter(x => x.f.failed);
    return `<div class="settings-rows"><div class="all-total"><small>Profit today, ${list.length} shops</small><strong class="${done('gotTx') ? sign(sum('today')) : ''}">${done('gotTx') ? signedFmt(sum('today')) : wait}</strong></div>
      <div class="all-three"><div><small>This month</small><b>${done('gotTx') ? signedFmt(sum('month')) : wait}</b></div><div><small>Transactions today</small><b>${done('gotTx') ? all.reduce((a, x)=> a + x.f.n, 0) : wait}</b></div><div><small>Customers owe</small><b>${done('ready') ? fmt(sum('owed')) : wait}</b></div></div></div>
      ${failed.length ? `<p class="sheet-note bad" role="alert">Couldn't load everything for ${escapeHtml(failed.map(x => x.s.name).join(', '))}. Check your internet connection. <button type="button" class="linkish" data-again="1">Try again</button></p>` : ''}
      <div class="shop-cards">${all.map(({ s, f }) => `<button type="button" class="settings-rows shop-card" data-shop="${s.id}"><span class="shop-head"><b>${escapeHtml((s.name || 'Shop').trim())}</b><span>${s.id === bizId ? 'You are here' : 'Open'} ${GO_ICON}</span></span>
        ${line('Profit today', f.gotTx ? signedFmt(f.today) : wait, f.gotTx ? sign(f.today) : '')}${line('Profit this month', f.gotTx ? signedFmt(f.month) : wait)}
        ${f.report ? line(`${f.report.name} report`, escapeHtml(f.report.v.text.replace(' ✓', '')), cls[f.report.v.cls] || '', escapeHtml(`${f.report.by}, ${f.report.at}`)) : line('Latest report', f.ready ? 'None yet' : wait)}
        ${line('Customers owe', f.ready ? fmt(f.owed) : wait)}</button>`).join('')}</div>`;
  }
  $('#sheetBody').addEventListener('click', e =>{
    const b = e.target.closest('button');
    if(!b) return;
    if(b.dataset.sheet){ if(b.dataset.sheet === 'story') storyDay = null; if(b.dataset.sheet === 'teach') teachOpen = null; return openSheet(b.dataset.sheet); }
    if(b.dataset.alerts){ b.disabled = true; return setPhoneAlerts(true); }
    if(b.dataset.teach || b.dataset.untaught) return teachClick(b);
    if(b.dataset.ask === 'Teach Ledger more'){ teachOpen = null; return openSheet('teach'); }
    if(b.dataset.ask === 'Show me' && askLog.length && askLog[askLog.length - 1].note) return openNotice(askLog[askLog.length - 1].note);
    if(b.dataset.ask) return ask(b.dataset.ask);
    if(b.dataset.story){ storyDay = b.dataset.story; renderSheet(); const again = document.querySelector(`[data-story="${storyDay}"]`); if(again) again.focus(); return; }
    if(b.dataset.again){ Object.values(others).forEach(o =>{ o.txFailed = false; if(o.failed){ stopOther(o); delete others[o.id]; } }); watchOthers(); return renderSheet(); }
    if(b.dataset.shop){
      if(b.dataset.shop === bizId){ sheetFocus = null; return sheet === 'all' && history.state && history.state.ledgerSheet ? history.go(-2) : closeSheet(); }
      const problem = switchShop(b.dataset.shop);
      if(problem){ sheetErr = problem; renderSheet(); }
      return;
    }
    if(b.dataset.note) openNotice(bellItems.find(x => x.key === b.dataset.note));
  });

  // --- Add a shop: its name, and the terminals it uses with what each charges
  let newShop = null;
  function drawNewShop(){
    newShop = { on: settings.providers.slice(), rates: JSON.parse(JSON.stringify(settings.rates)), open: null };
    $('#sheetBody').innerHTML = `<form class="settings new-shop" id="newShopForm" novalidate>
      <div class="field"><label for="newShopName">Shop name</label><input type="text" id="newShopName" maxlength="60" autocomplete="off" /></div>
      <div class="settings-section"><h3>In use</h3><div class="hint">The terminals this shop uses. Tap Edit to change what one charges.</div><div class="settings-box"><div id="newUses"></div></div></div>
      <div class="settings-section" id="newRestWrap"><h3>Not in use</h3><div class="hint">Switch one on to use it in this shop.</div><div class="settings-box"><div id="newRest"></div></div></div>
      <p class="sheet-note">The new shop starts empty, with its own staff, Daily Reports, Pending and Capital. ${escapeHtml(bizName)} stays exactly as it is.</p>
      <div class="status" id="newShopStatus" role="status"></div>
      <button type="submit" class="addbtn" id="newShopBtn">Add this shop</button></form>`;
    drawNewTerminals();
    $('#newShopForm').addEventListener('submit', e =>{ e.preventDefault(); addShop(); });
    $('#newShopForm').addEventListener('change', e =>{
      const p = e.target.dataset.use;
      if(!p) return;
      if(!e.target.checked && newShop.on.length === 1){ e.target.checked = true; return newShopSays('Keep at least one terminal on.', 'error'); }
      newShopSays('');
      newShop.on = PROVIDERS.filter(x => x === p ? e.target.checked : newShop.on.includes(x));
      if(newShop.open === p) newShop.open = null;
      drawNewTerminals();
      $('#new' + p).focus({ preventScroll: true });
    });
    $('#newShopForm').addEventListener('click', e =>{
      const b = e.target.closest('.uses-charges');
      if(!b) return;
      newShop.open = newShop.open === b.dataset.p ? null : b.dataset.p;
      drawNewTerminals();
      const box = newShop.open && $('#newUses .new-rates input'); if(box) box.focus({ preventScroll: true }); else $(`#newShopForm .uses-charges[data-p="${b.dataset.p}"]`).focus({ preventScroll: true });
    });
    $('#newShopForm').addEventListener('input', e =>{
      const k = e.target.dataset.rate;
      if(k) newShop.rates[newShop.open][k] = Math.max(0, Number(e.target.value.replace(/,/g, '')) || 0);
    });
  }
  function newShopSays(text, cls){ const st = $('#newShopStatus'); if(st){ st.className = 'status' + (cls ? ' ' + cls : ''); st.textContent = text; } }
  function drawNewTerminals(){
    const field = (r, k, label) => `<label>${label}<input type="text" inputmode="decimal" autocomplete="off" data-rate="${k}" value="${k === 'pct' || k === 'vatRate' ? r[k] || 0 : withCommas(r[k] || 0)}" /></label>`;
    const row = p =>{
      const on = newShop.on.includes(p), r = newShop.rates[p], open = newShop.open === p;
      return `<div class="switchrow uses-row term-c" style="${termStyle(p)}"><label for="new${p}">${termTile(p)}${TERMS[p].name}</label><input type="checkbox" id="new${p}" data-use="${p}"${on ? ' checked' : ''} />
        ${on ? `<button type="button" class="uses-charges" data-p="${p}" aria-expanded="${open}"><span>Withdrawal ${r.pct || 0}%, ${fmt(r.flat || 0)} above ${fmt(r.threshold || 0)}<br>Transfer ${fmt(r.transfer || 0)}</span><strong>${open ? 'Done' : 'Edit ›'}</strong></button>` : ''}
        ${open ? `<div class="new-rates">${field(r, 'pct', 'Withdrawal %')}${field(r, 'threshold', 'Up to (₦)')}${field(r, 'flat', 'Flat fee above that (₦)')}${field(r, 'transfer', 'Transfer fee (₦)')}${field(r, 'vatRate', 'VAT (%)')}</div>` : ''}</div>`;
    };
    $('#newUses').innerHTML = PROVIDERS.filter(p => newShop.on.includes(p)).map(row).join('');
    const rest = PROVIDERS.filter(p => !newShop.on.includes(p));
    $('#newRest').innerHTML = rest.map(row).join('');
    $('#newRestWrap').hidden = !rest.length;
  }
  async function addShop(){
    const st = $('#newShopStatus'), btn = $('#newShopBtn'), name = $('#newShopName').value.trim(), uid = currentUser.uid, low = v => (v || '').trim().toLowerCase();
    if(!name){ newShopSays("Enter the shop's name.", 'error'); return $('#newShopName').focus(); }
    if(shopList().some(s => low(s.name) === low(name))) return newShopSays('You already have a shop with that name.', 'error');
    if(offlineBlock(st)) return;
    if(!shopsLive) return newShopSays("Your shops haven't loaded yet. Wait a moment, then try again.", 'error');
    const taken = shops.map(s => shopNo(s.id));
    let n = 2; while(taken.includes(n)) n++;
    if(n > MAX_SHOPS) return newShopSays(`You have ${MAX_SHOPS} shops, the most one owner can have.`, 'error');
    const id = `${uid}-${n}`, doc = (...p) => fb.doc(fb.db, 'businesses', id, ...p), batch = fb.writeBatch(fb.db);
    const details = {}; OWNER_DETAILS.forEach(k =>{ if(ownerMeta[k] !== undefined) details[k] = ownerMeta[k]; });
    // Fees and tips start as they are here. Capital, deductions, extra terminals and emails are each shop's own.
    const json = JSON.stringify(Object.assign({}, settings, { providers: newShop.on, rates: newShop.rates, terminals: [], loanRepayments: [], capital: 0, takeOuts: [], addIns: [], autoBackup: undefined, dailySummary: undefined }));
    batch.set(doc(), Object.assign({ name, ownerUid: uid, createdAt: fb.serverTimestamp() }, details));
    batch.set(doc('staff', uid), { name: ownerMeta.ownerName || '', email: currentUser.email || '' });
    batch.set(doc('settings', 'shop'), { json, updatedAt: fb.serverTimestamp() });
    btn.disabled = true; newShopSays('Adding…');
    try{
      await batch.commit();
      logActivity('profile', `Shop added: ${name}`);
      sheetNote = `${name} added ✓ Tap it to open.`;
      if(sheet === 'add') closeSheet();
    }catch(err){ newShopSays((err && err.code) === 'permission-denied' ? "It couldn't be added. Reload Ledger, then try again." : "It couldn't be added. Check your internet connection, then try again.", 'error'); }
    finally{ btn.disabled = false; }
  }

  // --- Notifications
  // Worked out from what's already there, so nothing extra is stored: reports and how they came out,
  // reports not entered, customers due, money paid back and transactions deleted, today and yesterday.
  // Nobody is told about what they did themselves. Staff see only their own shop's reports not
  // entered and customers due. What has been seen is remembered on this phone.
  let bellItems = [], bellTimer = null, bellFresh = null;
  const BELL_ICONS = { warn: '<path d="M12 8v5"/><path d="M12 16.500h.01"/><circle cx="12" cy="12" r="9"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', bin: '<path d="M5 7h14M10 7V4.500h4V7M7 7l1 12.500h8L17 7"/>',
    ok: '<path d="M5 12.500l4.500 4.500L19 7.500"/>', note: '<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5M8.500 9h7M8.500 12.500h4"/>', cash: '<rect x="3" y="6.500" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.500"/>' };
  // The shop that is open: the others are looked at one by one, with only its own notes here.
  let hereShop = null; const noticeShop = () => hereShop;
  const midnightOf = day => new Date(day + 'T00:00:00').getTime();
  // The reports this shop usually enters (most of its last 7 days), and an hour after the time it usually does.
  function usualReports(today){
    const days = Object.keys(counts).filter(d => d < today && partsIn(counts[d]).length).sort().slice(-7);
    if(days.length < 3) return [];
    return PARTS.filter(p => !isHandover(p)).map(part =>{
      const at = days.filter(d => counts[d][part]).map(d => firstAt(counts[d][part]) - midnightOf(d)).filter(ms => ms > 0 && ms < 30 * 3600e3).sort((a, b)=> a - b);
      return at.length >= days.length * 0.6 ? { part, due: at[at.length >> 1] + 3600e3 } : null;
    }).filter(Boolean);
  }
  function noticesHere(events){
    const out = [], now = Date.now(), since = sinceYesterday(), today = dayKey(new Date()), yesterday = dayKey(new Date(since)), me = currentUser.uid, owner = role === 'owner';
    // who: a customer's name, shortened if there isn't room so the rest of the line still shows.
    const add = (key, at, icon, colour, title, sub, go, who) => out.push({ key: `${bizId}|${key}`, shop: bizId, at, icon, colour, title, sub, go, who });
    if(owner) Object.keys(counts).filter(d => midnightOf(d) >= since - 86400e3).forEach(day => partsIn(counts[day]).forEach(part =>{
      const x = counts[day][part], at = x.atMs;
      if(!(at >= since) || loggerOf(x) === me || x.by === me) return;
      const v = verdictOf(day, part), who = nameFor(loggerOf(x)), go = { card: 'count', day, part };
      if(!v){ if(!isHandover(part)) add(`report:${day}:${part}`, at, 'ok', '', `${PART_NAMES[part]} report saved`, who, go); }
      else if(v.cls === 'ok'){ if(!isHandover(part)) add(`report:${day}:${part}:ok`, at, 'ok', 'green', `${PART_NAMES[part]} balanced`, who, go); }
      else add(`report:${day}:${part}:${v.text}`, at, 'warn', v.cls === 'short' ? 'red' : 'green', v.text, `${PART_NAMES[part]} · ${who}`, go);
    }));
    if(owner) Object.keys(counts).filter(d => midnightOf(d) >= since - 86400e3).forEach(day => partsIn(counts[day]).forEach(part => (counts[day][part].asked || []).forEach((a, i) =>{
      if(a.atMs >= since && a.by !== me && !a.changed) add(`asked:${day}:${part}:${i}`, a.atMs, 'warn', '', 'Saved without a change', `${nameFor(a.by)} · ${a.text}`, { card: 'count', day, part });
    })));
    // Left for them by whoever had the shop before: a shortage (the owner has it above), and notes.
    if(bizId === noticeShop()){
      const h = !owner && handFacts(); if(h) add(h.key, h.x.atMs, 'warn', 'red', h.v.text, `${PART_NAMES[h.part]} · ${h.who}`, { sheet: 'ask' });
      noteOpen().forEach(n => { if(n.atMs >= since) add(`note:${n.id}`, n.atMs, 'note', '', 'Note for you', `${nameFor(n.by)} · ${n.text}`, { sheet: 'ask' }); });
    }
    const usual = usualReports(today);
    [yesterday, today].forEach(day =>{
      const c = counts[day] || {}, missed = usual.filter(u => !c[u.part] && now > midnightOf(day) + u.due && midnightOf(day) + u.due >= since);
      if(!missed.length) return;
      // A day with none at all (closed, perhaps) is said once.
      if(!partsIn(c).length && missed.length > 1) add(`none:${day}`, midnightOf(day) + missed[0].due, 'clock', '', 'No reports entered', day === today ? 'Today' : 'Yesterday', { card: 'count', day, part: missed[0].part });
      else missed.forEach(u => add(`missed:${day}:${u.part}`, midnightOf(day) + u.due, 'clock', '', `${PART_NAMES[u.part]} report not entered`, '', { card: 'count', day, part: u.part }));
    });
    const open = allPending().filter(p => !p.settled && p.dueDay), at8 = midnightOf(today) + 8 * 3600e3, sum = l => fmt(money2(l.reduce((a, p)=> a + owedLeft(p), 0)));
    if(now >= at8) [[open.filter(p => p.dueDay === today), 'due today', ''], [open.filter(p => p.dueDay < today), 'overdue', 'red']].forEach(([l, word, colour])=>{
      if(l.length > 2) add(`${word}:${today}:all`, at8, 'clock', colour, `${l.length} customers are ${word}`, sum(l), { card: 'pending' });
      else l.forEach(p => add(`${word}:${today}:${p.id}`, at8, 'clock', colour, `is ${word}`, sum([p]), { card: 'pending' }, p.name));
    });
    if(!owner) return out;
    allPending().forEach(p => (p.payments || []).forEach(x =>{
      if(x.atMs >= since && x.by !== me) add(`paid:${p.id}:${x.atMs}`, x.atMs, 'cash', 'green', `paid back ${fmt(x.amount)}`, p.settled ? 'Paid in full' : `${fmt(owedLeft(p))} left`, { card: 'pending' }, p.name);
    }));
    events.filter(e => e.type === 'asked' && e.atMs >= since && e.uid !== me && e.detail && !(settings.skipped || []).includes(teachKey(e.detail)) && !askTaught(askWords(e.detail)) && !justTalk(e.detail)).forEach(e => add(`question:${e.id}`, e.atMs, 'warn', '', 'Question to answer', `${nameFor(e.uid)} · ${e.detail}`, { sheet: 'teach' }));
    events.filter(e => (e.type === 'delete' || e.type === 'clear') && e.atMs >= since && e.uid !== me).forEach(e =>
      add(`deleted:${e.id}`, e.atMs, 'bin', 'red', e.type === 'delete' ? 'Transaction deleted' : 'Transactions deleted', `${nameFor(e.uid)} · ${e.detail}`, { page: 'activity' }));
    return out;
  }
  function allNotices(){
    if(!role || !currentUser || !countsReady || !pendingReady || cashError) return [];
    hereShop = bizId; const list = noticesHere(activityEvents); hereShop = null;
    if(role === 'owner') Object.values(others).filter(o => o.ready).forEach(o => list.push(...inShop(o.id, ()=> noticesHere(o.activity))));
    return list.sort((a, b)=> b.at - a.at);
  }
  const seenKey = () => LS_PREFIX + 'bellSeen_' + currentUser.uid;
  function bellSeen(){ try{ const l = JSON.parse(localStorage.getItem(seenKey())); return Array.isArray(l) ? l : null; }catch(e){ return null; } }
  // The first time, only today's are new.
  function unseenNotices(){ const seen = bellSeen(), today = midnightOf(dayKey(new Date())); return bellItems.filter(x => seen ? !seen.includes(x.key) : x.at >= today); }
  function showBellCount(n = 0){
    const el = $('#bellCount');
    el.hidden = !n; el.textContent = n > 9 ? '9+' : n || '';
    $('#bellBtn').setAttribute('aria-label', n ? `Notifications, ${n} new` : 'Notifications');
  }
  // Called whenever something it's worked out from arrives; many can at once.
  function bellSoon(){ if(!bellTimer) bellTimer = setTimeout(()=>{ bellTimer = null; if(!role) return; bellItems = allNotices(); if(['bell', 'story', 'teach'].includes(sheet)) renderSheet(); if(sheet !== 'bell') showBellCount(unseenNotices().length); drawMind(); }, 200); }
  setInterval(()=>{ if(role && !document.hidden) bellSoon(); }, 60000);
  // ---------- the owner's report: all that happened in a day, in words ----------
  let storyDay = null;
  function dayStory(day){
    const out = [], on = ms => dayKey(new Date(ms)) === day, clock = ms => logTimeFormat.format(new Date(ms)), many = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
    const list = transactions.filter(t => !t.deleted && dayKey(new Date(t.date)) === day), sum = l => money2(l.reduce((a, t)=> a + t.netProfit, 0));
    const lines = [], loss = list.filter(t => t.netProfit < 0);
    if(list.length){
      lines.push({ at: 0, text: `${many(list.length, 'transaction')} logged, with ${signedFmt(sum(list))} profit.` });
      const by = {}; list.forEach(t => (by[t.loggedBy] = by[t.loggedBy] || []).push(t));
      if(Object.keys(by).length > 1) Object.keys(by).sort((a, b)=> by[b].length - by[a].length).forEach(u => lines.push({ text: `${nameFor(u)} logged ${by[u].length}, with ${signedFmt(sum(by[u]))} profit.` }));
      loss.slice(0, 3).forEach(t => lines.push({ bad: true, text: `The ${providerDisplay(t.provider)} ${fmt(t.amount)} at ${clock(Date.parse(t.date))} lost ${fmt(-t.netProfit)}: ${fmt(t.customerFee || 0)} was charged, less than its fees.` }));
      if(loss.length > 3) lines.push({ bad: true, text: `${loss.length - 3} more lost ${fmt(-sum(loss.slice(3)))} in all.` });
    }
    const gone = transactions.filter(t => t.deleted && dayKey(new Date(t.date)) === day);
    if(gone.length) lines.push({ bad: true, text: `${many(gone.length, 'transaction')} deleted, worth ${fmt(money2(gone.reduce((a, t)=> a + t.amount, 0)))}.` });
    out.push(['Transactions', lines, 'None logged.']);
    const reports = [], c = counts[day] || {};
    partsIn(c).forEach(part =>{
      const x = c[part], v = verdictOf(day, part), who = nameFor(loggerOf(x));
      reports.push({ bad: v && v.cls === 'short', text: `${PART_NAMES[part]}, by ${who} at ${clock(firstAt(x))}: ${v ? v.text.replace(' ✓', '') : 'saved'}.` });
      const why = v && v.cls !== 'ok' ? whyOff(day, part) : [];
      if(why.length) reports.push({ sub: true, text: why[0].text });
      (x.changes || []).forEach(e => reports.push({ sub: true, text: `Edited by ${nameFor(e.by)} at ${clock(e.atMs)}. The total was ${fmt(e.from)} before.` }));
      (x.asked || []).forEach(a => reports.push({ sub: true, text: askedText(a) }));
    });
    out.push(['Daily Reports', reports, 'None saved.']);
    const owed = [];
    allPending(true).forEach(p =>{
      const added = p.createdAt ? p.createdAt.toMillis() : 0;
      if(added && on(added)) owed.push({ at: added, text: `${nameFor(p.loggedBy)} added ${p.name}, ${fmt(p.edits && p.edits.length ? p.edits[0].from : p.amount)}${p.givenDay < day ? `, given ${dayText(p.givenDay)}` : ''}.` });
      (p.edits || []).filter(e => on(e.atMs)).forEach(e => owed.push({ at: e.atMs, text: e.to !== e.from ? `${nameFor(e.by)} corrected ${p.name} from ${fmt(e.from)} to ${fmt(e.to)}. That isn't counted as money moving.` : `${nameFor(e.by)} edited ${p.name}'s details.` }));
      (p.payments || []).filter(y => on(y.atMs)).forEach(y =>{ const old = oldPaid(p, y); owed.push({ at: y.atMs, text: old >= y.amount ? `${nameFor(y.by)} wrote down ${fmt(y.amount)} that ${p.name} had paid before. No cash came in.` : `${p.name} paid back ${fmt(money2(y.amount - old))}, recorded by ${nameFor(y.by)}.` }); });
      if(p.deleted && p.removedAtMs && on(p.removedAtMs)) owed.push({ at: p.removedAtMs, bad: true, text: `${nameFor(p.removedBy)} removed ${p.name}, with ${fmt(owedLeft(p))} owed.` });
    });
    owed.sort((a, b)=> a.at - b.at).forEach(l =>{ l.text = `${clock(l.at)}: ${l.text}`; });
    out.push(['Pending', owed, 'No changes.']);
    const cap = [['takeOuts', 'taken out'], ['addIns', 'added']].flatMap(([k, w]) => (settings[k] || []).filter(a => on(a.atMs)).map(a => ({ text: `${clock(a.atMs)}: ${fmt(a.amount)} ${w}.` })));
    if(cap.length) out.push(['Capital', cap, '']);
    return out;
  }
  function storyHtml(){
    const today = dayKey(new Date()), y = new Date(); y.setDate(y.getDate() - 1);
    const days = [[today, 'Today'], [dayKey(y), 'Yesterday']], day = storyDay && days.some(d => d[0] === storyDay) ? storyDay : today;
    const tabs = `<div class="story-days" role="group" aria-label="Day">${days.map(([d, n]) => `<button type="button" data-story="${d}" aria-pressed="${d === day}">${n}</button>`).join('')}</div>`;
    if(!txReady || !countsReady || !pendingReady) return tabs + '<div class="empty">Loading…</div>';
    return tabs + dayStory(day).map(([name, lines, none]) => `<div class="sheet-cap">${name}</div><div class="settings-rows story">${lines.length ? lines.map(l => `<p class="${l.sub ? 'sub' : ''}${l.bad ? ' bad' : ''}">${escapeHtml(l.text)}</p>`).join('') : `<p class="sub">${none}</p>`}</div>`).join('');
  }
  // ---------- Ask Ledger: the owner's questions, answered from the shop's own records ----------
  // It reads a question for what it's about, when, which terminal and who, then works the answer out
  // here on the phone. It never changes anything, and says so when it doesn't understand.
  const ASK_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const ASK_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const ASK_TITLES = ['mr', 'mrs', 'miss', 'mama', 'papa', 'madam', 'oga', 'chief', 'aunty', 'uncle', 'the', 'and', 'general', 'staff', 'manager', 'owner', 'road', 'shop'];
  const askWords = q => q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  // "Gm", "hru", "wat": written the long way before it's read. "Ga" and "ge" count only at the start.
  const SHORT_FIRST = { gm: 'good morning', gmorning: 'good morning', gud: 'good', gd: 'good', ga: 'good afternoon', ge: 'good evening', gn: 'good night', gnite: 'good night' };
  const SHORT = { hru: 'how are you', hwu: 'how are you', hbu: 'and you', wbu: 'and you', wyd: 'what are you doing', wassap: 'whats up', wagwan: 'whats up', u: 'you', ur: 'your', r: 'are', wat: 'what', wats: 'whats', wt: 'what', hw: 'how', wen: 'when', y: 'why', abt: 'about', cos: 'because', bcos: 'because', bcoz: 'because', pls: 'please', plz: 'please', tnx: 'thanks', thx: 'thanks', tanx: 'thanks', thnks: 'thanks', nite: 'night', mornin: 'morning', tmrw: 'tomorrow', tmr: 'tomorrow', yday: 'yesterday', yest: 'yesterday', '2day': 'today', tday: 'today', '2moro': 'tomorrow', trx: 'transactions', txn: 'transactions', txns: 'transactions', idk: 'i dont know', brb: 'i am coming', ttyl: 'bye', nvm: 'never mind', ppl: 'people', smh: 'can you imagine', omo: 'wow', gud: 'good', msg: 'message' };
  const askLong = q => q.split(/(\s+)/).map((x, i) =>{ const m = x.match(/^([^A-Za-z0-9]*)([A-Za-z0-9]+)([^A-Za-z0-9]*)$/), k = m && m[2].toLowerCase(), to = m && ((i === 0 && Object.hasOwn(SHORT_FIRST, k) && SHORT_FIRST[k]) || (Object.hasOwn(SHORT, k) && SHORT[k])); return to ? m[1] + to + m[3] : x; }).join('');
  // A word typed with one slip still counts, if it's long enough to be sure of.
  const askNear = (w, k) => w === k || (k.length > 5 && w.length > 4 && w[0] === k[0] && (lettersApart(w, k) <= 1 || (w.length === k.length && [...w].sort().join() === [...k].sort().join())));
  const askHas = (words, list) => list.split(' ').some(k => words.some(w => askNear(w, k)));
  function askWhen(words){
    const q = ' ' + words.join(' ') + ' ', now = new Date(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const day = n => new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + n), is = re => re.test(q);
    const span = (from, to, label) => ({ from, to, label, day: +to - +from < 90000000 ? dayKey(from) : null }), one = (d, label) => span(d, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1), label);
    const Y = d0.getFullYear(), M = d0.getMonth(), week = day(-((d0.getDay() + 6) % 7)), back = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    if(is(/ day before yesterday /)) return one(day(-2), dayText(dayKey(day(-2))));
    if(is(/ yesterdays? | last night /)) return one(day(-1), 'yesterday');
    if(is(/ (last|past) week /)) return span(back(week, -7), week, 'last week');
    if(is(/ (last|past) month /)) return span(new Date(Y, M - 1, 1), new Date(Y, M, 1), 'last month');
    if(is(/ (last|past) year /)) return span(new Date(Y - 1, 0, 1), new Date(Y, 0, 1), 'last year');
    const n = q.match(/ (?:last|past) (\d{1,3}) (day|week|month)s? /);
    if(n && +n[1]) return span(n[2] === 'day' ? day(1 - n[1]) : n[2] === 'week' ? day(1 - 7 * n[1]) : new Date(Y, M - n[1], d0.getDate() + 1), day(1), `in the last ${n[1]} ${n[2]}${n[1] === '1' ? '' : 's'}`);
    const dm = q.match(/ (\d{1,2})(?:st|nd|rd|th)? (?:of )?([a-z]{3,9}) /), md = q.match(/ ([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)? /);
    const month = w => ASK_MONTHS.findIndex(m => m === w || m.slice(0, 3) === w || (m === 'september' && w === 'sept'));
    for(const [num, w] of [dm && [dm[1], dm[2]], md && [md[2], md[1]]].filter(Boolean)) if(month(w) >= 0 && +num >= 1 && +num <= 31){
      const d = new Date(Y, month(w), +num); if(d > now) d.setFullYear(Y - 1);
      return one(d, 'on ' + dayText(dayKey(d)));
    }
    for(let i = 0; i < 12; i++) if(is(new RegExp(` (${ASK_MONTHS[i]}|${i === 4 ? '(?:in|for|of|since) may' : ASK_MONTHS[i].slice(0, 3)}) `)) && (i !== 4 || is(/ (in|for|of|since|last|this) may /))){
      const y = i > M ? Y - 1 : Y; return span(new Date(y, i, 1), new Date(y, i + 1, 1), `in ${ASK_MONTHS[i][0].toUpperCase() + ASK_MONTHS[i].slice(1)} ${y}`);
    }
    const wd = ASK_DAYS.findIndex(d => is(new RegExp(` ${d}s? `)));
    if(wd >= 0){ const ago = ((d0.getDay() + 6) % 7 - wd + 7) % 7, d = day(-(is(/ last /) && !ago ? 7 : ago)); return one(d, 'on ' + ASK_DAYS[wd][0].toUpperCase() + ASK_DAYS[wd].slice(1) + ', ' + dayText(dayKey(d))); }
    if(is(/ (this|the) week /)) return span(week, day(1), 'this week');
    if(is(/ (this|the) month /)) return span(new Date(Y, M, 1), day(1), 'this month');
    if(is(/ (this|the) year /)) return span(new Date(Y, 0, 1), day(1), 'this year');
    if(is(/ (all time|ever|since i started|since we started|altogether|overall) /)) return span(new Date(2000, 0, 1), day(1), 'since you started');
    if(is(/ (todays?|2day|tonight|now) /)) return one(d0, 'today');
    return null;
  }
  // Everyone a question could mean by a name: the full name, or a word of it nobody else has.
  function askNames(words, all, nameOf){
    const q = ' ' + words.join(' ') + ' ', full = all.filter(x => askWords(nameOf(x)).length && q.includes(' ' + askWords(nameOf(x)).join(' ') + ' '));
    if(full.length) return full;
    return all.filter(x => askWords(nameOf(x)).some(w => w.length > 2 && !ASK_TITLES.includes(w) && words.some(y => y === w || (w.length > 4 && y.length > 4 && y[0] === w[0] && lettersApart(y, w) <= 1))));
  }
  // How to do things in Ledger, and what to do when something goes wrong and the owner can't be
  // reached. The first that fits is used. What only the owner may decide, it leaves to them.
  const HOW_ASKED = / (how (do|can|to|should|would)|what (do|should|can|must) (i|we)|where (do|is|can)|can (i|we)|should (i|we)|help|steps|didnt|did not|doesnt|hasnt|refused|forgot|cant|cannot|wont|not working|wrong|mistake|failed|reversed|i want to|i need to) /;
  const HOW_TO = () =>{
    const wait = role === 'owner' ? '' : 'If the owner has not agreed to this before, wait for them.';
    return [
      [/ (password|sign in|login|log in) /, 'To get back in:', ['On the sign-in page, enter your email and tap Forgot password?', role === 'owner' ? 'Open the link in the email to choose a new one.' : 'No email of your own? The owner has to set a new password for you.', "Never share your password, or a code sent to your phone, with anyone."]],
      [/ (otp|pin|code|scam|scammer|fraud|suspicious|police) /, 'Stop, and do not give anything out.', ["Never share a PIN, password or code, even with someone who says they are from the bank.", "Don't pay out on an alert you were shown. Check the terminal's own balance.", role === 'owner' ? "Call the terminal company on the number in its own app." : "Wait for the owner, and don't send anything until they answer."]],
      [/ (didnt|did not|hasnt|refused|not) (yet )?(pay|paid)|without paying|never paid|yet to pay/, 'Write down what they owe:', ['Log the transaction as usual, if it went through.', 'Open Pending and tap Add a customer who owes.', 'Enter their name, the amount with the service fee, and today as the date given.', 'When they pay, tap Paid in full or Part payment.']],
      [/ (failed|reversed|reversal|declined|debited|not go through|didnt go through|refund|dispute) /, "Don't pay out again yet.", ["Check the terminal's own balance and history to see if the money moved.", "If it didn't go through, don't log it. If it is already logged, delete it.", role === 'owner' ? 'If the money left and did not arrive, take it up with the terminal company.' : 'If the money left and did not arrive, keep the receipt and wait for the owner before refunding anyone.']],
      [/ (part|half|some|bit) (of )?(the |his |her |their )?(payment|money|debt|it|pay)|paid (half|part|some)| installment/, 'Record a part payment:', ['Open Pending and find the customer.', 'Tap Part payment, enter what they paid, then Save.', 'Asked if it was paid today? Say No only if it was paid on an earlier day.']],
      [/ (paid back|pay back|paying back|paid me|repaid|has paid|paid their|paid his|paid her|paid in full|paid) /, 'Record what was paid back:', ['Open Pending and find the customer.', 'Tap Paid in full, then tap again. For less than all of it, use Part payment.']],
      [/ (lend|borrow|loan|on credit|credit|give (him|her|them|a customer|customer|cash|money)|gave (him|her|them|cash|money)) /, 'For money a customer will pay back:', [wait, 'Open Pending and tap Add a customer who owes.', 'Enter the name, the amount and the date given. A phone number and a pay-back date help.']],
      [/ (more money|collected more|raise|increase|lower|reduce|correct|change|edit|wrong).*(debt|pending|owe|owes|owed|customer) /, 'Correct an entry in Pending:', ['Open Pending, find the customer and tap Edit.', 'Change it and tap Save changes.', 'Ledger asks if the money moved today. Answer that carefully: the next report depends on it.']],
      [/ (report|count) .*(locked|edit|change|correct|wrong|mistake)|(edit|change|correct|wrong|mistake|unlock).* (report|count) /, 'Correct a Daily Report:', ['Open Daily Reports, pick the report and tap Edit.', role === 'owner' ? 'You can do that for 2 hours after it was first saved.' : 'You can do that for 10 minutes after it was first saved. After that, the owner has up to 2 hours.', "If it's locked, tell the owner. Don't change the next report to make up for it."]],
      [/ (take over|taking over|handover|hand over|shift|change staff|closing for the day|leaving) /, 'Hand over to the next person:', ['Whoever is leaving logs every transaction, then saves the report.', 'Whoever takes over signs in, opens Daily Reports and taps Taking over? Enter what you have.', 'They count again, so both counts are kept.']],
      [/ (short|shortage|not balance|not balancing|missing|incomplete|money is less) /, 'When a report is short:', ['Count the cash again, and check the balance on each terminal.', 'Log any transaction that was missed.', 'Check Pending: was cash given out, or a debt paid, that nobody wrote down?', 'Read What may have happened under the report.', "Still short? Save the true count. Never put in your own money or change a figure to make it balance."]],
      [/ (report|reports|count|counting|close|closing|balance the day) /, 'Save a Daily Report:', ['Log every transaction first.', 'Open Daily Reports and pick Morning, Afternoon, Evening or Night.', 'Enter the balance of each terminal and the cash in each place. Enter 0 where there is none.', 'Tap Save. If Ledger asks you to check something, check it before saving again.']],
      [/^(?!.* (remove|delete|cancel) .*(staffs?|workers?|terminals?|shops?) ).* (delete|remove|undo|cancel|logged (it )?twice|wrong (amount|transaction|entry|one|figure)|mistake|made an error|(change|edit|correct) (a |the |my |this )?transaction) /, 'Fix a wrong transaction:', ['Find it in the Transaction Log and tap delete, then tap again.', role === 'owner' ? 'You can delete one within 24 hours of logging it.' : 'You can delete your own on the day you logged it, within 2 hours. After that, tell the owner.', 'Then log it again with the right details.']],
      [/ (same bank|moniepoint to moniepoint|opay to opay|no fee|override) /, 'For a transfer to the same bank:', ['Enter it as usual, then tick override fee (same bank transfer).', "That takes out the fee and VAT the terminal didn't charge."]],
      [/ (withdraw|withdrawal|withdrew|withdraws).*(bill|bills|dstv|airtime|data|electricity) |(bill|dstv|airtime|data|electricity).*(withdraw|withdrawal|withdrew) /, 'For a withdrawal that also pays a bill:', ['Choose Bills, and tick Withdrawal.', 'Enter the amount withdrawn and each bill paid.', 'If cash is left, tick Gave cash to customer, and Kept as service fee/charge for your fee.']],
      [/ (withdraw|withdrawal|withdrew).*(transfer|send|sent) |(transfer|send).*(withdraw|withdrawal) /, 'For a withdrawal that is then transferred:', ['Choose Withdraw+Transfer.', 'Enter the amount withdrawn, then each amount transferred.', 'Say what happened to anything left over: given as cash, or kept as the service fee.']],
      [/ (bill|bills|dstv|airtime|data|electricity|betting) /, 'Log a bill:', ['Choose Bills, then the kind of bill.', 'Enter the amount and the service fee, and tap Add Transaction.']],
      [/ save a (transaction|withdrawal|transfer|bill) | (log|record|enter|add|new) .*(transaction|transactions|withdrawal|transfer|sale) /, 'Log a transaction:', ['Pick the terminal, then Withdrawal, Transfer, Withdraw+Transfer or Bills.', 'Enter the amount and the service fee.', 'Check the profit shown, then tap Add Transaction.']],
      [/ (internet|network|offline|connection|data finished|no data) /, 'Without internet:', ['Keep logging. Ledger keeps it on this phone and uploads it when the internet is back.', "Don't sign out until it says Connected.", 'A saved report can only be edited with internet.']],
      [/ (remind|reminder|call the customer|message) /, 'Remind someone who owes:', role === 'owner' ? ['Open Pending and find the customer.', 'Tap Remind, then Call or WhatsApp. They need a phone number: add it with Edit.'] : ['Open Pending and find the customer.', 'Tap Remind owner. It writes the message for the owner, who contacts the customer.']],
      [/ (charge|charges|fee|fees|price|discount|how much (do|should) (i|we) charge) /, role === 'owner' ? 'Your charges are in Settings:' : 'The owner sets the charges.', role === 'owner' ? ['What you charge customers is under What you charge.', 'What each terminal takes is under What providers charge.'] : ['Ask me what to charge, such as: charge for 5,000.', "Don't give a discount the owner hasn't agreed to.", 'If the profit shows a loss, the fee is too low for that transaction.']],
      [/ (add|new|remove|delete) .*(staffs?|workers?|terminals?|shops?) /, role === 'owner' ? 'That is in Settings:' : 'Only the owner can do that.', role === 'owner' ? ['Team is for staff, and Terminals for the terminals you use.', 'To add another shop, tap the Shops button at the top.'] : ['Write down what is needed and tell them when they are back.']],
      [/ (take|use|withdraw|borrow|spend) .*(money|cash|profit|capital) /, role === 'owner' ? 'Take money out in Settings:' : 'Only the owner can decide that.', role === 'owner' ? ['Open Capital, enter the amount and take it out there, so the next report expects it.'] : ['Leave the money in the shop until they answer.', 'If they agree by phone, ask them to record it in Ledger.']],
    ];
  };
  // What happens at a POS counter, however it's said: "customer is shouting at me", "boss is not
  // around". Safe, ordinary advice; anything about the shop's money still waits for the owner.
  const SITUATIONS = () =>{
    const own = role === 'owner', wait = t => own ? '' : t;
    return [
      [/ (rob|robbed|robber|robbers|robbery|thieves|armed|gun|threaten|threatening|threatened|unsafe|in danger) /, 'Your safety comes first. No money is worth your life.', ["Don't argue or fight. Give what they ask for.", 'When it is safe, call 112, then the owner.', 'Touch nothing, and write down what you remember.', 'Save a report of what is left once the owner says so.']],
      // The scams POS agents in Nigeria meet, each by the way it is told.
      [/ why .*customers? .*(important|matter|first|respect|nice|polite) | why .*(nice|polite|kind|patient|respect|care|greet|smile|good) .*customers? | (importance|value) of (a |the |our |good )?(customers?|customer (relations?|relationship|service|care)) | (who|where|what) .*(pays? (my|our|the|staff) (salary|salaries|wages)|(my|our|the) (salary|wages) comes? from) /, 'Customers are where the salary comes from.', ['Each one leaves a small service fee. Rent, light and salaries are all paid from it.', 'One unhappy customer often takes friends away too. One happy customer brings them.', 'They can go to another shop with the same service. How you treat them is the difference.', 'So greet first, say the charge before you start, stay patient, and say thank you.', 'Ask me for a story about customers to see how it works.']],
      [/ (common|types? of|kinds? of|latest|list of|list|all|known|new|pos|what) (the )?(pos )?(scams?|frauds?|scammers?|tricks) | (avoid|prevent|spot|stop|escape|fight|know|recognise|recognize|protect .*from) .*(scams?|scammers?|fraud|fraudsters?|tricks) | (scams?|fraud) (tips|list|to (know|avoid)) /, 'The scams to know, and how to stop each one:', ["Fake alert: they show a screenshot, SMS or app. Pay only when the money is in the terminal's own balance.", 'Reversal: they say it failed and want cash back. Refund nothing until you see it returned.', '"I sent too much": they want the extra back. Check what really came in first.', 'Fake support: a caller wants a PIN, code or app installed. End the call.', 'Card swap: cards look alike. Keep each card in sight, and give back the same one.', 'Fake or missing notes: count and check cash before you complete the transaction.', 'Rush and confusion: they hurry you or keep changing the amount. Stop, and start again.', 'Borrowed account: a stranger wants money sent through your account. Say no.']],
      [/ customers? .*(refund|reverse|reversal|money back|failed) | (reversal|refund) (scam|trick) /, "Don't refund until you can see the money came back.", ["Open the terminal's history and find the transaction: successful, pending, failed or reversed.", 'Successful: it went through. Show them politely.', 'Pending: nobody pays yet. Keep the receipt, and take their number.', 'Failed: their bank returns it to them. Check that no money reached you before you say so.', wait('A refund in cash is for the owner to approve.')]],
      [/ (sent|paid|transferred|pay) .*(too much|extra|excess|more than|by mistake) | (overpaid|overpayment|over paid) | (send|return|give) .*(the )?(balance|extra|excess|rest) (back|to) /, 'Check what really came in before you return anything.', ["Look at the terminal's own balance, not their screenshot.", 'If the extra is not there, it is a trick. Return nothing.', 'If it is there, return it only to the account it came from, never in cash or to another person.', wait('Ask the owner first if it is a large amount.')]],
      [/ (call|called|calls|calling|caller|phoned|texted|messaged) .*(bank|moniepoint|opay|palmpay|cbn|support|customer care|customer service|company|head office|efcc) | (bank|moniepoint|opay|palmpay|cbn|support|customer care) .*(called|calling|calls|texted|messaged) | (click|install|download|anydesk|teamviewer|link|update the app) /, 'Treat it as a scam, and end the call.', ['A real bank or terminal company never needs your PIN, password or code.', "Don't tap a link, install an app or share your screen.", "Don't call back that number. Use the one inside the terminal company's own app.", 'If you already gave something out, change the PIN and password now.', wait('Tell the owner straight away.')]],
      [/ (engineer|technician|agent|man|someone|somebody|stranger|person|customer) .*(upgrade|repair|fix|collect|check|borrow|hold|touch|take|use|swap|change) .*(the |our |my )?(terminal|pos|machine) /, "Don't let anyone take or touch the terminal.", ['A uniform or ID card is not proof. Ask for their name and who sent them.', own ? "Confirm it with the terminal company, on the number in its own app." : 'Nobody takes it until the owner confirms by phone.', 'Hold the terminal yourself, and hand it over only for a PIN.', 'After anyone handles it, check that it is really yours.']],
      [/ (wants?|wanted|asks?|asked|asking|let|allow|allowed|someone|somebody) .*(use|using|receive|receives|receiving|send|sending|put|pass) .*(through |into |to )?(my|our|your|the shop|shop|personal) (own )?account | (bank|personal) account .*(borrow|use|rent) /, "Don't let anyone pass money through your account.", ['It may be stolen, and your account can be blocked while it is investigated.', 'Use only the normal service on the terminal, for a customer who is present.', "Never use your own bank account for the shop's customers.", wait('If they insist, say only the owner can answer.')]],
      [/ (another persons?|someone elses?|somebody elses?|not (his|her|their)( own)?|different name|many|several|two|three|stolen) .*(atm )?cards? | cards? .*(not (his|hers|theirs)|stolen|declined|different name) /, 'Be careful with that card:', ['The customer should be present, and type the PIN without help.', "Many cards, a PIN read from paper, or a name that doesn't fit are warning signs. You may politely refuse.", 'After two failed tries, stop. Another wrong PIN can block the card.', "Don't accuse anyone or keep the card. Say the terminal can't complete it."]],
      [/ (pin|pins) .*(for me|for him|for her|for them|help|tell|told|type|enter|see|saw|write|cover) | (enter|type|put|press) .*(his|her|their|customers?) pin /, 'The customer types the PIN alone.', ['Hand them the terminal, look away, and keep other people back.', "Never type, ask for, repeat or write down a customer's PIN.", 'If they say it aloud, advise them to change it at their bank.']],
      [/ (change|changing|changed|changes) (his|her|their|the) (mind|amount) | (confusing|confuse|distracting|distract|tricking) | (recount|counting|swapped|switching|switched) .*(cash|money|notes) /, 'Stop, and start again from the beginning.', ['Take all the cash back and put it in front of you.', 'Finish or cancel what is on the terminal before you do anything new.', 'Agree the amount once more, aloud. Then count once alone, and once to them.', "Don't talk or answer calls while you count. Confusing you is how this trick works."]],
      [/ (suspicious|suspect|suspecting|looks? like a (scam|scammer|thief)|might be a (scam|scammer)|is this a scam|i think .*(scam|scammer|fraud|fake)) /, 'Slow down. You can always say no.', ["Don't give cash until the terminal's own balance shows the money.", "Don't accuse them. Say: the network is not clear, I can't complete this now.", 'Keep the receipt, and note the time and what happened.', wait('Tell the owner about it.'), 'If you feel in danger, let them go and call 112.']],
      [/ (scammed|defrauded|duped|been tricked|got tricked|lost money to) /, 'Act fast. The first hour matters.', ['Report it to the terminal company at once, on the number in its own app, and ask them to hold the money.', 'Keep the receipt, account number, amount, time and any messages. Delete nothing.', own ? 'Report it to the police too, and to the bank that received the money.' : 'Call the owner now. Hiding it makes it harder to recover.', "Don't pay anyone who says they can get it back. That is often the same scam again.", 'Log what happened truthfully, and count the cash.']],
      [/ (pressure|pressuring|pressured|pressurising|pressurizing|rushing|rush me|rushes|hurry|hurrying|impatient|disturbing|panic|panicking|nervous|anxious|shaking|calm|temper|patience) /, 'You are in control. Slow is safe.', ['Breathe in slowly, then out for longer. Do it three times.', 'Say: "I want to get this right for you. One minute, please."', 'Do one thing at a time: confirm the money, count it, then hand it over.', "Never skip the check because someone is shouting or in a hurry. Scammers hurry you on purpose.", 'If two people talk at once, say: "One person at a time, please."', 'Feeling shaky? Close the drawer, step back and drink some water.', 'Afterwards, count the cash. Then let it go: their anger is not your fault.']],
      // Rules as reported in December 2026; the terminal company's own limits may be lower.
      [/ (limit|limits|maximum|max) | (can|may) (a |the |one )?customer withdraw | withdraw (over |above |more than )?([1-9]\d{2,} ?(k|000)|1\d0 ?k|\d+ ?(m|million)) | how much can .*withdraw /, 'The cash withdrawal limits reported for POS agents:', ['One customer: ₦100,000 a day, and ₦500,000 a week across ATM, POS and bank.', 'One agent: ₦1,200,000 a day in all.', "Your terminal company may set its own limits. Its app shows them.", "Don't split a withdrawal to get around a limit."]],
      [/ (stamp duty|emtl|levy) | 50 (naira )?(charge|deduction|debit) /, 'Stamp duty is a government charge on transfers.', [`Ledger counts ${fmt(settings.stampFlat || 0)} on each transfer of ${fmt(settings.stampThreshold || 0)} or more.`, 'Since January 2026, the sender pays it, not the receiver.', 'It is separate from the transfer fee, and each transfer is charged on its own.']],
      [/ how long .*(reversal|reverse|refund|dispute|failed) | (reversal|refund|dispute) .*(how long|time|take|days|hours) /, 'A failed POS payment should be returned within 48 hours.', ['That is the time reported from the Central Bank rules. Some take longer.', 'Keep the receipt. The RRN on it helps the bank find the payment.', 'The customer should report it to their own bank, with the date, time and amount.', 'Not settled? They can complain to the Central Bank.']],
      [/ (alert|payment|transfer|money|screenshot) (is )?(real|genuine|original|true) | (confirm|verify) (the |a |an |if |this )?(alert|payment|transfer|money) | (showed?|shows|showing) me .*(alert|screenshot|sms|receipt) /, "Trust the terminal, not the customer's phone.", ["Open the terminal's own balance or history. The money must be there, with the right amount and name.", "If it isn't there, it has not come. Wait, and don't give cash.", 'Say politely: "I will pay you as soon as it lands."', 'A screenshot, SMS or printed receipt from them proves nothing.']],
      [/ (send|transfer|pay) (it |the money |him |her )?(first|before) .*(cash|pay|pays|money|give|gives|bring|brings) | (bring|give|pay) .*(cash|money) later /, 'Collect the cash first, then send.', ['Count it and check the notes before you touch the terminal.', 'Once a transfer goes, it is very hard to get back.', 'Say politely: "It is the rule here, for everyone."', wait("Only the owner can agree to money being paid later.")]],
      [/ (exchange|swap|change|turn) .*(cash|money) .*(transfer|account) /, 'That is a normal transfer. Collect the cash first.', ['Count the cash and check each note.', 'Read the account name aloud before you send.', 'Log it as a Transfer, with the service fee.']],
      [/ (nepa|phcn|power|light|electricity) .*(out|off|cut|gone|takes?|took|failure|outage) | (no|without) (light|power) | battery .*(low|dead|dying|finished|flat|down) /, 'Before the battery finishes:', ['Finish and log the transaction you are on.', 'Charge the terminals and phone from a power bank or generator, one at a time.', 'Stop taking new withdrawals below about 10%. A terminal that dies halfway causes disputes.', 'If one died mid-transaction, check its history before you try again.', 'At night without light, close early and stay safe.']],
      [/ (did not|didnt|forgot|left without|never|hasnt) .*(collect|collected|collecting|take|taking|took|pick|picked) .*(cash|money|change|balance) /, 'Keep it safe, and write it down:', ['Put that cash apart, with their name, the amount and the time.', 'Call them if you have their number.', 'Count it out again when they return, and check that it is the same person.', wait('Tell the owner, and mention it if the report comes out over.')]],
      [/ (leave|lock|close) the (shop|store|kiosk) | (go|going) (out|to the toilet|to eat) /, 'Never leave the cash or terminals alone.', ['Finish with the customer, then lock the cash and terminals away.', 'Lock the shop, even for a few minutes.', own ? 'Closing for the day? Save the report first.' : 'Tell the owner if you need more than a few minutes. Closing for the day? Save the report first.']],
      [/ (refuse|refused|refuses|refusing|wont|will not) .*(leave|go) /, 'Stay polite, and keep your distance.', ['Say once, calmly: "I can\'t help further with this today."', "Don't argue, touch or push them.", 'Close the cash drawer, and ask someone nearby to stay with you.', wait('Call the owner.'), 'If they threaten you, call 112.']],
      [/ (fake|false|counterfeit|torn) (alert|alerts|transfer|payment|money|note|notes|naira|receipt|cash) /, "Trust the terminal, not the customer's phone.", ["Check that the money is in the terminal's own balance or history. A text or screenshot is not proof.", "If it isn't there, don't give cash. Say politely that you are waiting for it to arrive.", 'Feel each note and hold it to the light. Politely return any that looks fake or badly torn.']],
      [/ (sent|send|transferred|paid|transfer|went) .*(wrong|another|different) (account|person|number|bank) | wrong account /, 'Act quickly, and keep the receipt:', ['Note the time, amount, account number and name it went to.', own ? 'Report it to the terminal company at once, on the number in its own app.' : 'Call the owner now, so they can report it to the terminal company.', "Ask the customer to tell their own bank too.", wait("Don't refund from the cash until the owner agrees."), 'Next time, read the account name aloud and let the customer confirm before you send.']],
      [/ (left|forgot|forgotten|dropped|abandoned) (behind )?(his |her |their |the |a |an )?(atm )?card /, 'Keep the card safe:', ['Put it away where nobody else can reach it, and never try to use it.', 'Call the customer if you have their number.', 'Give it back only to its owner. Check that the name matches.', wait('Tell the owner about it.')]],
      [/ customers? .*(says?|said|claims?|claiming|insists?|insisting|complain|complains|complaining) .*(incomplete|not complete|short|less|didnt (get|receive)|not received?|not correct) /, 'Stay calm and check it together:', ['Ask them to count it again in front of you.', "Open the transaction and compare its amount with what you gave.", 'Count your cash. If it is over by that amount, they are right.', "If it isn't, explain politely what the record shows.", wait('Still not agreed? Take their number and leave it for the owner.'), 'Next time, count the cash aloud before you hand it over.']],
      [/ (charge|charges|fee|fees) .*(too (much|high)|expensive) |too (much|high) .*(charge|fee) | (negotiate|negotiating|begging|bargain|bargaining) /, 'Explain the charge kindly:', ['Tell every customer the charge before you start, not after.', 'Say that it covers the terminal company\'s fee and the service.', own ? 'You can change your charges in Settings, under What you charge.' : "Keep to the owner's charges. A discount is theirs to give.", "If they still don't want it, let them go politely."]],
      [/ (angry|rude|shouting|shouts|yelling|insult|insults|insulting|insulted|abusing|abusive|fight|fighting|quarrel|quarrelling|upset|annoyed|(calling|called|calls) me (a )?(thief|names)|i (stole|took|cheated)|accus(e|es|ed|ing)( me)?|shout) /, 'Stay calm, and let them speak first.', ["Listen without interrupting. Then say: I'm sorry about this, let me check it for you.", 'Check the transaction in Ledger and on the terminal, and show them what it says.', "Don't shout back, and don't give out money just to end the argument.", wait('If it still isn\'t settled, take their number and say the owner will call.'), 'If you feel unsafe, move away and get help.']],
      [/ how (do|can|should|to|will|would) .*(ask|asking|remind|reminding|tell|make|get|beg|force|collect|recover) .*(pay|repay|money back|my money|debts?|owes?|owing|what they owe) /, own ? 'Be kind, be clear, and ask for a day.' : 'Leave the asking to the owner, and tell them who owes.', own ? ['In Pending, open the customer and tap Remind. The message is written for you.', 'If you call, say: "Good morning. Please, when can I expect the balance?" Then wait for the answer.', 'If all of it is too much, take a part today and agree a day for the rest.', "Don't shame them in front of others. People pay faster when they are respected."] : ['In Pending, open the customer and tap Remind. It writes the message to the owner for you.', 'If the customer pays you, enter it in Pending straight away.']],
      [/ (run|ran|running) out of cash | no (more )?cash | cash (is |has )?(finished|low|not enough|exhausted) | not enough cash | cash don finish /, 'When cash is low:', ['Tell customers before you start. Never withdraw for someone you can\'t pay.', 'Take transfers and bills first: customers who pay in cash bring some in.', 'Pay small withdrawals before large ones.', own ? 'Move money from a terminal to cash, and count again.' : 'Ask the owner for more cash. Don\'t borrow it yourself.']],
      [/ (terminal|pos|machine) .*(not working|isnt working|down|frozen|freezing|hang|hanging|hangs|stopped|spoilt|spoiled|blank|not coming on|wont come on|slow) /, 'When a terminal stops working:', ['Check its network and battery, then restart it.', 'If a transaction was halfway, check its history before you try again.', 'Use the other terminal while you wait.', own ? 'Still not working? Call the terminal company.' : 'Still not working? Tell the owner.', 'Its balance still counts in the Daily Report.']],
      [/ my own (money|cash|pocket) /, own ? 'Better not to mix the two.' : 'No. Never use your own money to balance.', ['It hides the real problem, and the next report can come out wrong.', 'Save the true count, even when it is short.', own ? 'If you put money in, record it in Settings, under Capital.' : 'Tell the owner what you counted. An honest shortage is easier to explain.']],
      [/ (transaction|transfer|payment|withdrawal|airtime|bill|recharge) .*(pending|processing|delayed|not delivered|hasnt (gone|landed|arrived)) | (try|retry|send|do) (it |the transfer |the transaction )?again /, "Don't repeat it yet.", ["Check the terminal's history. If it still says pending, wait for it to succeed, fail or reverse.", 'Sending it again can take the money twice.', "Don't give cash until it is confirmed.", 'Keep the receipt, and take the customer\'s number if it is slow.']],
      [/ (too many customers|crowd|crowded|long queue|queue|rush hour) /, 'One customer at a time:', ['Finish and log each one before you start the next.', 'Count cash aloud, and keep the drawer closed between customers.', "Don't let anyone hurry you. Most mistakes happen in a rush."]],
      [/ (owner|boss|oga|madam|employer) .*(not (around|available|here|answering|picking|reachable|responding)|isnt (around|here|answering|picking)|away|absent|unreachable|travelled|traveled|switched off|cant be reached|no dey) /, 'Carry on with the normal work, and keep a record.', ['Log every transaction, and save each report on time.', 'Leave these for the owner: lending, refunds, discounts, and taking money out.', 'Write down what is waiting, with names, amounts and times.', 'Ask me about anything else. In real danger, call 112.']],
      [/ (sick|salary|wages|day off|leave early|resign|resigning) /, own ? 'That is for you to decide.' : 'That is between you and the owner.', own ? ['If someone else takes over, let both of them count.'] : ['Tell them early, by phone or message.', 'If you must leave, log everything, save the report, and let whoever takes over count too.', 'Never leave the cash or terminals alone.']],
      [/ (tired|stressed|exhausted|overwhelmed|confused|scared|afraid) /, 'Take a breath. You can do this.', ['Do one customer at a time. It is fine to say: one moment, please.', 'Count twice when you are tired. That is when mistakes come.', 'Tell me the problem in a few words, and I will show you the steps.']],
      [/(how|ways|tips|advice|advise|teach|best way) .*(more customers|attract|customer service|treat (a |the |my |our )?customers?|talk to (a |the |my )?customers?|keep (my |our )?customers?|customers? (happy|come back|coming back)) /, 'Good service brings people back:', ['Greet every customer, and tell them the charge first.', 'Read the amount and account name back to them before you send.', 'Count the cash aloud, and offer the receipt.', 'If something goes wrong, say sorry and explain what you are doing about it.', 'Open on time, with enough cash and charged terminals.']],
      [/ (avoid|prevent|stop|reduce|dont want|not make) .*(short|shortage|shortages|mistake|mistakes|loss|losses|losing|error|errors) /, 'To avoid shortages and losses:', ['Log each transaction as soon as it is done, not later.', 'Count cash twice: once alone, once aloud to the customer.', 'Look at the profit shown before you tap Add Transaction.', 'Write debts in Pending the moment the money leaves.', 'If Ledger asks you to check a report, check before you save.']],
      [/ (teach|train|educate|coach|guide) me | (i am|im) new | new here | (what (is|are) )my (job|work|duties|duty) | how does ledger work | what should i know /, 'The work, in the order it happens:', ['Start: count the cash and each terminal, then save the Morning report.', 'Each customer: tell them the charge, confirm the details, finish it, then log it at once.', 'Money given on trust: only if the owner agrees, and write it in Pending.', 'Never share a PIN or code, and never trust an alert you were only shown.', 'End: log everything, count twice, and save your report before you hand over.']],
      [/^ (thank you|thanks|thank u|thx|well done|nice|good job|great|ok thanks|okay thanks|you are smart)( .*)?$/, "You're welcome. Ask me anytime.", []],
      [/ how are you /, "I'm ready to help. What do you need?", []],
      [/ (are you (human|a human|a person|real|ai|a robot|a bot)|who are you|what are you) /, "I'm Ledger's helper, not a person.", ["I answer from your shop's records and from advice built into Ledger.", 'When I don\'t know, I say so.']],
    ];
  };
  function askHow(words){
    const q = ' ' + words.join(' ') + ' ';
    const met = SITUATIONS().find(h => h[0].test(q));
    if(met) return met;
    return HOW_ASKED.test(q) && !/ (how much|how many) (do|does|did|have|has|was|were) /.test(q) ? HOW_TO().find(h => h[0].test(q)) : null;
  }
  // What staff may ask. The rest is the owner's: the shop's money, everyone's figures, and how much
  // a report is over by (they are only told it's in profit).
  const STAFF_ASK = ['how', 'help', 'change', 'future', 'owe', 'due', 'paid', 'profit', 'count', 'lost', 'best', 'compare', 'why', 'report', 'team', 'charge', 'tips', 'tip', 'now', 'fact', 'tx', 'lastreport', 'given', 'earn', 'amount'];
  const STAFF_START = ['Let me calculate here first', 'Work out my report', 'Tell me a story', 'How much do I charge for ₦5,000?', 'Who owes?', 'Common scams', 'A customer is rushing me', "Customer didn't pay for a transfer, what do I do?", 'The report is short, what do I do?', 'Give me advice', 'Teach me the basics', 'A customer is angry', 'How do I hand over?'];
  // "What are staff doing right?", "Is Joy making mistakes?", "How am I doing?": how someone's work is
  // going, or (with nobody named) how the shop is. Which side of it is asked for is the mood.
  function askReview(words, last){
    const q = ' ' + words.join(' ').replace(/ right now\b/, ' now') + ' ', any = re => re.test(q);
    const good = any(/ (right|rightly|correctly|properly|hard|hardest|well|good|great|better|praise|proud|commend|strengths?|strong|hardworking|excellent|thank|reward|bonus|deserves?) /);
    const bad = any(/ (wrong|wrongly|bad|badly|mistakes?|errors?|improve|improvement|problems?|issues?|poor|poorly|lazy|careless|weak|weakness|weaknesses|training|warn|warning|slow|complaints?|worry|worried|attention) /);
    const trust = any(/ (trust|trusted|honest|honestly|dishonest|steal|steals|stealing|stole|thief|cheat|cheats|cheating|fraud) /), how = any(/ (doing|perform|performing|performance|performed|serious|careful|review|rate|rating|assess|behaving|coping|progress) /) || any(/ (hows|how (is|are|was|were)|tell me about) /);
    const advice = any(/ (advice|advise|tips?|counsel|coach|improve|get better|do better|be (a )?better|learn|good at|succeed) /);
    // Staff asking how to do better: advice from their own work.
    if(role !== 'owner' && advice && !any(/ (staffs?|workers|team|shop|business) /) && !askNames(words, Object.keys(teamNames), u => teamNames[u]).some(u => u !== currentUser.uid)) return { about: 'team', mood: 'advice', staff: [currentUser.uid] };
    if(!good && !bad && !trust && !how && !advice) return null;
    // A figure, a report or a customer has an answer of its own; so has asking what to do.
    if(any(/ (how much|how many|profit|money|short|shortage|shortages|owes?|owing|pending|balance|debts?|transactions?|terminals?|fees?|charges?|what (do|should|can|must) (i|we) do|how (do|can|should) (i|we) (?!improve|get better|do better|grow)|(best|better|worse) (day|hour|than)) /) && !trust) return null;
    const mood = trust ? 'trust' : advice && !good && any(/ (advice|advise|tips?|help) /) ? 'advice' : good && !bad ? 'good' : bad && !good ? 'bad' : 'both';
    const named = askNames(words, Object.keys(teamNames), u => teamNames[u]);
    if(named.length) return { about: 'team', mood, staff: named };
    if(any(/ (staffs?|staves|workers?|team|employees?|trainees?|attendants?|cashiers?|agents?|sales (girl|boy)s?|my (girl|boy|people)s?|everyone|everybody) /)) return { about: 'team', mood, staff: [] };
    if(last.about === 'team' && any(/ (he|she|they|them|him|her|their|his) /)) return { about: 'team', mood, staff: last.staff };
    if(last.staff && last.staff.length && any(/ (he|she|they) /)) return { about: 'team', mood, staff: last.staff };
    if(any(/ who /) && (bad || good) && !any(/ (paid|customers?|owe|took|deleted|made|makes?) /)) return { about: 'team', mood, staff: [] };
    if(any(/ who /) && any(/ (doing|performing|needs?|deserves?|trust|steal|stealing|improve|making|working) /)) return { about: 'team', mood, staff: [] };
    if(role !== 'owner' && any(/ (i|me|my|am) /) && (how || any(/ (improve|work) /))) return { about: 'team', mood, staff: [currentUser.uid] };
    if(any(/ (customers?|report|reports|morning|afternoon|evening|night) /) || trust) return null;
    if(any(/ (business|shop|store|things|everything|anything|we|i|me|going|ledger) /) && (any(/ (doing|going|improve|advice|advise|tips?|grow|get better|do better|worry|worried|attention|problems?|issues?|wrong) /) || any(/ how (is|are) (my |the |our )?(business|shop|store|things|everything) /))) return { about: 'review', mood, staff: [] };
    return null;
  }
  // "What is staff doing?", "Is Joy online?", "How long has she been away?", "What time did they start?"
  function askNow(words, last, when){
    const q = ' ' + words.join(' ').replace(/ right now\b/, ' now') + ' ', any = re => re.test(q), uids = Object.keys(teamNames), own = role === 'owner';
    if((when && !when.day) || any(/ (how (do|can|should)|what (do|should|can|must)|should|right|rightly|correctly|properly|hard|hardest|well|good|great|better|best|wrong|wrongly|bad|badly|mistakes?|errors?|improve|careful|how much|how many (?!.* (online|offline|active|around|present|working|logging|at work|on duty) )|profit|owes?|short|shortage|password) /)) return null;
    let who = askNames(words, uids, u => teamNames[u]);
    if(!who.length && any(/ (owner|boss|oga|madam|employer) /) && !own) who = [ownerId()];
    if(!who.length && any(/ (he|she|they|him|her|them) /) && last.staff && last.staff.length) who = last.staff;
    if(!who.length && !any(/ (staffs?|staves|workers?|team|employees?|trainees?|attendants?|cashiers?|(girl|boy)s?|who|whos|anyone|anybody|somebody|someone|everyone|everybody|nobody) /) && !(last.about === 'now' && any(/ (he|she|they|them) /)) && !(own && any(/ they /) && !['owe', 'due', 'paid'].includes(last.about)) && !(own && any(/ (is|has|have|did|when|what time) .*(shop|store|business|we) .*(open|opened|close|closed) /) && !any(/ (do|should|can|will) we /))) return null;
    const time = any(/ (when|what time|which time|how early|how late) .*(start|started|open|opened|come|came|arrive|arrived|resume|resumed|begin|began|sign|signed|login|log in|logged in|close|closed|leave|left|stop|stopped|finish|finished|seen|online|log|logged|active) /);
    const there = any(/ (online|offline|on duty|at work|available|active|inactive|signed in|logged in|logged on|last seen|absent) /) || any(/ (is|are|anyone|anybody) .*(around|there|present|awake|open|closed) /) || any(/ (did|has|have) .*(come|came|resumed?|start|started|opened?|closed?|arrived?|left) /) || any(/ how long .*(away|gone|off|been|idle|quiet) /);
    const busy = any(/ (logging|working|busy|idle|serving|sleeping) /) || any(/ last (transaction|entry|activity|logged|log) /) || any(/ (what|whats|wetin) .*(doing|did .* do|been up to|up to|dey do) /);
    return time || there || busy ? { about: 'now', staff: who } : null;
  }
  // Plain facts about the shop: how many staff, which terminals, how many shops, today's date.
  function askFact(words){
    const q = ' ' + words.join(' ') + ' ', any = re => re.test(q), fact = (what, more) => ({ about: 'fact', fact: what, ...more });
    if(any(/^ (please )?(whats|what is|what|which|tell me)( the| todays)? (time|date|day)( of the day)?( is it| is today| today| now| is this| it is)* $/)) return fact('date');
    if(any(/ who (made|built|created|designed) (you|ledger|this app) /)) return fact('maker');
    if(any(/ (how many|number of) stor(y|ies) /)) return fact('stories');
    if(any(/ (what|whats) (is )?my (own )?(user ?name|email|name|login|role)( address)? | who am i /)) return fact('me');
    if(any(/ (what|whats) (is )?(the |my |our |this )*(shop|business|store|company)s? name | name of (the |my |our |this )(shop|business|store|company) /)) return fact('shop');
    if(any(/ who (is|are|owns) (the |my |our |this )*(owner|boss|oga|shop|business) $| name of (the |my )(owner|boss) /)) return fact('owner');
    const named = askNames(words, Object.keys(teamNames), u => teamNames[u]), people = any(/ (staffs?|staves|workers?|employees?|trainees?|attendants?|cashiers?|team( members?)?|(sales )?(girl|boy)s?|people (work|working)( for| with)? (me|us|here)) /);
    if((named.length || people) && any(/ (phone|contact|whatsapp|mobile)( number)?s? | number to call /)) return fact('phone');
    if((named.length || people) && any(/ (joined|join|employed|hired|date of joining) | how long .*(worked|been working|been with) /)) return fact('joined');
    // Someone's work, or whether they're online, has an answer of its own.
    if(any(/ (how (do|can|to|should)|can i|want to|need to) /)) return null;
    const work = any(/ (doing|did|online|offline|active|absent|present|around|on duty|at work|log|logs|logged|logging|transactions?|profit|money|short|shortages?|made|make|makes|best|worst|most|least|top|right|wrong|good|bad|trust|owes?|owing|paid|deserves?|needs?|should|salary|salaries|wages|online|mistakes?|serious|lazy|hardworking) /);
    if(any(/ who (else )?(has|have|had) access /) || (people && any(/ (removed?|former|past|old|left|sacked|fired|no longer|deactivated) /) && !any(/ (transactions?|customers?|terminals?) /))) return fact('staff', { gone: !any(/ has access | have access /) });
    if(people && any(/ (how many|who|which) .*(worked|logged|came|come) /) && !any(/ (most|best|least|transactions?|profit|now) /)) return fact('worked');
    if(people && !work && any(/ (how many|number of|list|names?|who (are|is|were)|whos|do (i|we) have|have (i|we)( got)?|i have|we have|show me|all my|tell me my|any trainees?|size of) /)) return fact('staff', { trainee: any(/ trainees? /) });
    const have = any(/ (how many|number of|list|names?|have|has|use|using|got|own|run) /);
    if(!have || any(/ (how much|profit|short|made|make|best|worst|most|today|yesterday|opened|open|closed|doing) /)) return null;
    if(any(/ (cash )?box(es)? /)) return fact('boxes');
    if(any(/ (how many|which|what|list|names?|do) .*(terminals?|machines?|pos) /) && !any(/ (charges?|fees?|limit|failed|network|down|balance|transactions?|report|scams?|customers?|when) /)) return fact('terminals');
    if(any(/ (how many|which|what|list|names?|do) .*(shops|stores|branches|businesses|shop|branch) /) && !any(/ (customers?|transactions?|staffs?) /)) return fact('shops');
    if(any(/ (how many|number of|list|names?) .*customers? /) && !any(/ (owe|owes|owed|owing|debt|paid|pay|due|overdue|late|served|serve|pending|withdraw|withdrew) /)) return fact('customers');
    return any(/ (deductions?|loans?|auto ?savings?) /) ? fact('deductions') : null;
  }
  // The amount in a question: 5000, 5,000, 5k, 1.5m.
  function askAmount(q){
    const m = q.toLowerCase().replace(/(\d),(?=\d{3})/g, '$1').match(/(\d+(?:\.\d+)?) ?(k|thousand|m|million)?(?![a-z0-9])/);
    return m ? +m[1] * (/^k|^t/.test(m[2] || '') ? 1000 : m[2] ? 1000000 : 1) : 0;
  }
  // "26 dec", "the last 30 days", "2 staff": a number that isn't money.
  const dayInWords = words => !!askWhen(words) && / \d{1,2} /.test(' ' + words.join(' ') + ' ') && !/ \d{1,3} \d{3} | \d{3,} | \d+k /.test(' ' + words.join(' ') + ' ');
  // The service fee in the shop's own table for an amount: one figure, or the two nearest where the table has a gap.
  function feeFor(amt){
    const fees = settings.customerFees || {}, top = feeTiers[feeTiers.length - 1], over = k => Math.max(fees[top] || 0, k * (settings.customerFeeAboveRate || 0));
    if(feeTiers.includes(amt)) return [fees[amt] || 0];
    const two = amt > top ? [over(Math.floor(amt / 10000)), over(Math.ceil(amt / 10000))] : [feeTiers.filter(t => t < amt).pop(), feeTiers.find(t => t > amt)].filter(Boolean).map(t => fees[t] || 0);
    return two[0] === two[1] ? [two[0]] : two;
  }
  // The part of the day a question names, but not the one in "good morning".
  const askPart = words =>{ const s = (' ' + words.join(' ') + ' ').replace(/ good (morning|afternoon|evening|night) /, ' ').replace(' tonight ', ' night '); return ['opening', 'afternoon', 'evening', 'closing'].find((p, i) => s.includes(` ${['morning', 'afternoon', 'evening', 'night'][i]} `)) || null; };
  // What to charge, the shop's own safety tips, and whether the money is safe.
  function askQuick(q, words, last, when){
    const any = re => re.test(' ' + words.join(' ') + ' '), amount = askAmount(q), combo = any(/ (withdraw|withdrawal|withdrew) .*(transfer|send) | (transfer|send) .*(withdraw|withdrawal) /);
    const fee = any(/ (charge|charges|fee|fees|price|prices|collect) /) && !any(/ (did|paid|pay|pays|went|profit|too|much is the profit|reduce|discount|expensive|providers?|takes?|vat|stamp|duty|emtl|levy|limit|50 naira charge) /) && !(when && !amount);
    if((fee && (amount || any(/ (table|list|how much|what (is|are) (the|my|our)|what (do|should) (i|we)) /))) || (last.about === 'charge' && amount && words.length < 7)) return { about: 'charge', amount, combo: combo || (last.about === 'charge' && !fee && last.combo) };
    if(any(/ (safety|security) (tips?|rules?|advice) | (stay|keep|be) .*(safe|secure) /) && !any(/ (card|robbers?) /)) return { about: 'tips' };
    if(any(/ (safe|secure|secured|protected|at risk|intact|complete) /) && any(/ (money|moneys|funds?|capital|cash|business) /) && !any(/ customers? /)) return { about: 'safe' };
    return null;
  }
  // The shop's own tips that speak to a question: two words in common, or one long one.
  function askTips(words, least = 2){
    const skip = ['what', 'when', 'where', 'with', 'should', 'would', 'could', 'have', 'does', 'they', 'them', 'this', 'that', 'your', 'from', 'before', 'about', 'there', 'their', 'customer', 'customers', 'transaction', 'transactions', 'money'];
    const real = l => [...new Set(l.filter(w => w.length > 3 && !skip.includes(w)).map(w => w.slice(0, 6)))], asked = real(words);
    return (settings.safetyTips || []).filter(t => (t || '').trim()).map(t =>{ const both = real(askWords(t)).filter(w => asked.includes(w)); return { t: t.trim(), n: both.length + both.filter(w => w.length > 5 && words.some(x => x.length > 7 && x.startsWith(w))).length }; }).filter(x => x.n >= least).sort((a, b)=> b.n - a.n).slice(0, 2).map(x => x.t);
  }
  // Real life, asked by whoever is at the counter. General advice, kept simple; where someone may be in danger
  // or ill it says who to turn to. Nothing typed here is saved or sent to anyone.
  // "Tell me about POS", "explain scams": the subject itself, not how today went. Only when nothing but the
  // subject is named: "tell me about my OPay today" is still answered from the records.
  const TOPIC_LEAD = /^(please|ok|okay|so|and|ledger|abeg|can you|could you|will you|i (want|would like|need) to (know|learn|understand)( more)?( about)?|help me (know|learn|understand)( about)?|tell me( more| all| everything| something| a little| small)?( about)?|teach me( more)?( about)?|talk( to me)? about|let us talk about|lets talk about|explain( more)?( about)?|describe|discuss|give me (information|info|details|tips|advice)( about| on)?|(information|info|tips|advice|more) (about|on)|what (is|are)|whats|what (do|should|must|can) (i|we|you|staff|a beginner) (need to |have to )?know( about| on)?|how (does|do|can|is|should)( (i|we|you))?|(the )?(types?|kinds?|forms?) of|(the )?(dangers?|risks?|basics?|problems?) (of|in|with)|everything about|learn about|know about|common|different|about|the|a|an|all|some) /;
  const TOPIC_TAIL = / (to me|for me|work|works|working|happen|done|in nigeria|in general|in full|please|today o|exactly|what (do|should|must|can) (i|we) (need to |have to )?know( about it)?|and what (do|should|must|can) (i|we) (need to |have to )?know|and how (it|they) works?)$/;
  function askTopic(words){
    let t = words.join(' ') + ' ', led = false; const bare = t.trim();
    for(let was = ''; was !== t; ){ was = t; t = t.replace(TOPIC_LEAD, ''); if(t !== was) led = true; const cut = (' ' + t.trim()).replace(TOPIC_TAIL, '').trim() + ' '; if(cut !== t && cut.trim()){ t = cut; led = true; } }
    t = t.trim();
    if(/^(use )?((the )?ledger|(this|the) app)$/.test(t) || (!t && / (about|is|use) (the )?ledger$/.test(' ' + bare))) t = 'ledger';
    if(/ (dangers?|risks?|problems?) (of|in|with) /.test(` ${bare}`) && /^(the )?pos/.test(t)) t = 'scams';
    if(!t) return /\b(need to|should|must) know$/.test(bare) ? TOPICS()[0] : null; // "what do I need to know?"
    return TOPICS().find(x => x.is.test(t) && (led || (x.bare && words.length < 4))) || null;
  }
  // Each is a short lesson, or `ask`: a question that is already answered well.
  const TOPICS = () =>{
    const own = role === 'owner', boss = own ? '' : 'Not sure? Ask the owner before you touch the money.', team = PROVIDERS.map(p => [p, providerDisplay(p)]);
    return [
      { is: /^(pos|pos (business|work|job|agents?|agency|agent business|terminals?|machines?|trade)|agency banking|mobile money|this (business|work|job)|the (business|work|job)|point of sale)$/, bare: 1, text: 'A POS shop gives people their money without the bank queue, for a small charge.',
        lines: ['POS means Point of Sale. The three main jobs are withdrawals (they pay the terminal, you give cash), transfers (they give cash, you send it) and bills.', 'What you earn is the charge, less what the terminal company takes. Ledger works that out for you.', 'You need two kinds of money: cash for withdrawals, and terminal balance for transfers and bills. When one runs low, swap some of the other.', 'Pay out only when the money is in the terminal\'s own balance. Never trust a screenshot, an SMS or a rush.', 'Log every transaction as it happens, and count at every report. That is how you catch a mistake the same day.', 'Be kind to customers. The one you treat well comes back, and brings others.'], next: ['Teach me the work', 'Common scams', 'Tell me about float', 'Tell me a story'] },
      { is: /^(the work|my work|work|the job|my job|how to do the work)$/, ask: 'teach me pos business' },
      { is: /^(pos )?(scams?|scammers?|frauds?|fraudsters?|tricks?|419|yahoo( boys)?|cheats?)( (tricks|types|methods))?$|^(dangers?|risks?)( (of|in) pos)?$|^pos (scams?|frauds?|dangers?|risks?|tricks?)$/, bare: 1, ask: 'common scams' },
      { is: /^(start|open|begin|starting|opening|run|running|to start|to open) (a |my |my own |your own |the )?pos( (business|shop|stand|work))?$/, text: 'Start small, start safe, and write everything down from the first day.',
        lines: ['Get a terminal from a licensed company. Compare what each one charges, and how fast it sends money.', 'Choose a busy, well-lit place where people already need cash: a market, a bus stop, a school.', 'Keep your capital apart from your own money. Begin with what you can afford to have tied up.', 'Set your charges and show them, so there is no argument.', 'Learn the common scams before your first customer.', 'Log every transaction, and count at each report.'], next: ['Common scams', 'Tell me about float', 'Tell me about POS'] },
      { is: /^(pins?|bvn|nin|otp|otps|passwords?|codes?|pin codes?|bvn and nin|card details)$/, text: 'A PIN, password, OTP, BVN or card number is for its owner only.', lines: ['An OTP is a code that lets someone into an account once. Nobody honest will call to ask for it.', 'Your bank, the terminal company and Ledger will never ask for your PIN or password.', 'Let customers type their own PIN. Look away, and never write it down.', own ? 'If one was shared, change it now and call the bank or terminal company.' : 'If one was shared, tell the owner now so it can be changed.'], next: ['Common scams', 'Tell me about card cloning'] },
      { is: /^(shortages?|a shortage|being short|short reports?|missing money)$/, text: 'A shortage means you counted less than Ledger expected.', lines: ['Most often: a transaction not logged, a wrong amount, cash given out and not put in Pending, or a miscount.', 'Count again first, calmly, one place at a time.', 'Compare each terminal\'s history with the Transaction Log since the last report.', 'Never add your own money quietly, or change a figure to make it fit. Say what happened.'], next: ['Were we short?', 'What should I check?', 'Work out my report'] },
      { is: /^(terminals?|a terminal|pos terminals?|the terminals?|pos machines?)$/, text: 'A terminal is the machine that takes card payments and sends transfers. Each has a balance of its own.', lines: ['Its balance is your real proof of payment, not the paper and not the customer\'s phone.', 'Charge it before you open, and keep a second network or terminal if you can.', 'Lock it away when you step out. If it is lost, have it blocked at once.', own ? 'Turn terminals on or off, and set their charges, in Settings.' : 'If one stops working, tell the owner.'], next: ['Which terminal made the most?', 'Tell me about float', 'What are my charges?'].slice(own ? 0 : 1) },
      { is: /^((bad |poor |no )?network|network (failure|issues?|problems?)|(bad|poor|no) (service|connection)|downtime|failed network)$/, text: 'When the network is bad, slow down. This is when people lose money.', lines: ['Tell customers before they start, so nobody is surprised.', 'Don\'t repeat a payment that says pending. Check the terminal\'s history first.', 'Never pay out because "it will soon enter".', 'You can keep logging in Ledger with no internet. It sends by itself later.'], next: ['What if a transfer is pending?', 'How do I calm an angry customer?'] },
      { is: /^(the )?stamp duty$/, ask: 'what is stamp duty' },
      { is: /^(trust|honesty|being honest|integrity)$/, text: 'Trust is the real capital of a POS shop. People hand you money because of it.', lines: ['Say the charge before, not after.', 'Give the right change, even when nobody would notice.', 'Own up to a mistake early. It costs less than hiding it.'], next: ['Tell me a story', 'Tell me about customers'] },
      { is: /^(safety|security|staying safe|how to stay safe|stay safe|protection|(protect|secure|guard|keep) (my |the |our )?(shop|business|store|money|cash)( safe)?)$/, text: 'Three things need protecting: you, the money and your codes.', lines: ['You first. If someone threatens you, give them the money. It can be replaced.', 'Keep little cash in sight, move the rest away often, and never count a large amount in front of people.', 'Your PIN, password and codes are for nobody, even someone who says they are from the bank.', 'Pay out only on what the terminal\'s own balance shows.', 'Lock the cash and terminals away, even for a few minutes.'], next: ['Common scams', 'Tell me about robbery', 'How do I know a fake alert?'] },
      { is: /^(robbery|robbers?|armed robbers?|thieves|theft|stealing|attacks?)$/, bare: 1, text: 'Your life comes first. No amount is worth it.', lines: ['During: stay calm, keep your hands where they can see them, and give what they ask for. Don\'t argue or chase.', 'After: lock up, call 112 and ' + (own ? 'the terminal company, to block the terminals.' : 'the owner, who will have the terminals blocked.'), 'Write down what you remember, and count what is left with someone.', 'Before it happens: keep little cash out, don\'t go to the bank at the same time each day, and don\'t close alone late.'], next: ['Tell me about safety', 'How do I calm down?'] },
      { is: /^(withdrawals?|cash ?out|cash withdrawals?|withdrawing( money)?)$/, text: 'In a withdrawal the customer pays your terminal, and you give them cash.', lines: ['Tell them the charge first, and check that you have the cash.', 'Enter the amount, let them put in their own PIN, and wait for "successful".', 'Check that the money is in the terminal\'s own balance, then count the cash out twice.', 'Log it with the charge. Your cash goes down and the terminal goes up.'], next: ['Tell me about transfers', 'A withdrawal failed but the customer was debited', 'What are my charges?'] },
      { is: /^(transfers?|deposits?|sending money|money transfers?|cash deposits?)$/, text: 'In a transfer the customer gives you cash, and you send it from your terminal.', lines: ['Collect the cash and the charge first, and check each note.', 'Read the account number and name back to them before you send.', 'Wait for "successful". If it says pending, don\'t send it again.', 'Log it with the charge. Your cash goes up and the terminal goes down.'], next: ['Tell me about withdrawals', 'What if a transfer is pending?', 'How do I spot fake money?'] },
      { is: /^(bills?|bill payments?|paying bills?|airtime|data|airtime and data|dstv|electricity|electricity bills?|nepa bills?|cable( tv)?)$/, text: 'For a bill, the customer gives you cash and you pay it from the terminal.', lines: ['Read the meter, decoder or phone number back to them before you pay. A wrong one is hard to reverse.', 'Collect the money and your charge first.', 'Give them the token or receipt, and keep a copy until they confirm it works.', 'In Ledger, log it under Bills and pick the kind of bill.'], next: ['Tell me about transfers', 'What are my charges?'] },
      { is: /^(chargebacks?|disputes?|reversals?|reversed (transactions?|payments?))$/, bare: 1, text: 'A chargeback is when a customer\'s bank takes a payment back, because the customer says they didn\'t get the money.', lines: ['It can come days after you paid out the cash, so your record is your proof.', 'Keep the receipt, and log the time, amount and terminal for each withdrawal.', own ? 'Answer the terminal company quickly, with the receipt. Late answers are often lost.' : 'If the terminal shows one, tell the owner the same day.', 'For large amounts, ask for a name and phone number before you pay out.'], next: ['Common scams', 'Tell me about withdrawals'] },
      { is: /^(float|liquidity|cash|cash flow|cash and float|running cash|working (cash|money))$/, text: 'Float is the money you work with: cash in the drawer, and the balance in each terminal.', lines: ['Withdrawals use up cash and fill the terminal. Transfers and bills do the opposite.', 'Look at both before a busy hour. If one is low, swap: withdraw to get cash, or deposit cash to fill the terminal.', 'Keep a floor you never go below, and tell customers early when you are near it.', own ? 'Keep your capital apart from your profit, so you always know what is yours to spend.' : 'Tell the owner before it runs out, not after.', boss].filter(Boolean), next: ['What to do when cash is low', ...(own ? ['How much do I have?'] : []), 'Teach me the work'] },
      { is: /^(daily reports?|a daily report|saving reports?|counting|counting cash|daily counts?)$/, text: 'A Daily Report compares what you counted with what Ledger expected.', lines: ['There are four in a day: Morning, Afternoon, Evening and Night.', 'Enter the balance of each terminal and the cash in each place. Put 0 where there is none.', 'Ledger adds the profit logged since the last report. If the count is lower, something was not logged, or money is missing.', 'Not ready to save? Work it out here first. Nothing is saved until you do it yourself.'], next: ['Work out my report', 'Why are we short?', 'What should I check?'] },
      { is: /^(card cloning|cloned cards?|card skimming|skimming|card fraud|stolen cards?)$/, bare: 1, text: 'Card fraud is when someone uses a card that isn\'t theirs, or a copy of one.', lines: ['Warning signs: several cards, many wrong PINs, a rush, or a very large amount from someone new.', 'Let the customer hold their own card and type their own PIN. Never write a PIN down.', 'Check the terminal for anything loose or added to the card slot.', 'If it feels wrong, say politely that the network is down, and don\'t pay out.', own ? 'Report it to the terminal company the same day.' : 'Tell the owner the same day.'], next: ['Common scams', 'Tell me about chargebacks'] },
      { is: /^(loans?|lending|borrowing|credit|giving credit|loan apps?)$/, text: 'Borrow only for something that will earn more than the loan costs.', lines: ['Add up everything you will pay back, not just the amount each week.', 'Never take a loan to pay another one, and be careful of loan apps that ask for your contacts.', 'Giving customers credit is a loan too: agree a date, and write it in Pending.', own ? 'Never use working capital for it. The shop can\'t open without that money.' : 'Never lend from the shop\'s cash without the owner.'], next: ['Who is overdue?', 'How do I save from my salary?', 'Life advice'] },
      { is: /^(cbn|central bank|the central bank|cbn rules?|pos rules?|(pos )?(rules|laws?|regulations?|limits?)|cbn (limits?|laws?|regulations?)|pos (registration|licen[cs]es?))$/, bare: 1, text: 'The Central Bank (CBN) makes the rules for POS agents: who can be one, and how much can be withdrawn in a day.', lines: ['The rules and limits change, so I won\'t give you a figure that may be old. Your terminal company\'s app has the current ones.', own ? 'Keep your registration with the terminal company and your ID up to date.' : 'If a customer asks about a limit, check the terminal or ask the owner.', 'Don\'t split one large withdrawal to get round a limit. It can get a terminal blocked.'], next: ['Common scams', 'Tell me about POS'] },
      { is: /^(customers|customer (service|care|relations?|relationships?)|serving customers|treating customers|good service|handling customers)$/, ask: 'how do i get more customers' },
      { is: /^(ledger|this app|the app|this ledger|ledger app|you)$/, ask: 'introduce yourself' },
      { is: /^(settings|the settings|control center)$/, text: own ? 'Settings is where you make Ledger fit your shop.' : 'Most settings belong to the owner.', lines: own ? ['Terminals in use, what you charge, and what each company takes.', 'Your staff, your capital, take out profit, and deductions.', 'Backups, emails and phone alerts.', 'Open the menu at the top, then Settings.'] : ['You can change the text size and day or dark mode at the top.', 'For your password or a wrong charge, ask the owner.'], next: own ? ['How do I add staff?', 'What are my charges?'] : ['What can I do better?', 'Tell me a story'] },
      { is: /^(my|the|our|this) (shop|business|store)$|^(shop|business)$/, ask: own ? 'how is business' : 'how am i doing' },
      ...team.map(([p, name]) => ({ is: new RegExp(`^${p.toLowerCase()}$|^${askWords(name).join(' ')}$`), ask: `how much did ${own ? 'we' : 'i'} make on ${p.toLowerCase()} this month` })),
    ];
  };
  const LIFE_NEXT = ['Life advice', 'How do I save from my salary?', 'Tell me a story'];
  const LIFE = [
    [/ (kill|harm|hurt|hang|poison) (my|him|her|them)sel(f|ves) | (end|take) (my|his|her) (own )?life | (want|wants|wanna|going) to die | (suicide|suicidal) | (no reason to|dont want to|tired of) (live|life|living)(?! in) | better off dead /, 'I am really glad you said it. Please don\'t stay alone with this.', ['Call someone you trust now, and tell them the truth: "I need you to stay with me."', 'If you may act on it, or someone else may, call 112 or go to the nearest hospital now.', 'Move away from anything you could use to hurt yourself.', 'This feeling can pass, and people do get better with help. You matter more than the shop or any mistake.', "I'm only a helper inside an app, so please talk to a person today."], ['How do I calm down?']],
    [/^(?!.* customers? ).* (beats?|beating|hits?|hitting|slaps?|slapped|raped?|molest(s|ed|ing)?|touch(es|ed|ing)|harass(es|ed|ing)?|abus(es|ed|ing)|threatens?|threatened|threatening|blackmail(s|ed|ing)?) (on )?me /, 'That is not your fault, and you should not face it alone.', ['Get to a safe place first. If you are in danger now, call 112.', 'Tell one person you trust today.', 'If you are hurt, go to a hospital. For sexual assault, go as soon as you can.', 'Keep messages and photos, and write down dates.', 'If it happens at work, tell the owner. If it is the owner, tell family, the police or a legal aid office.'], []],
    [/ (my|his|her) (mother|mum|mom|father|dad|brother|sister|wife|husband|son|daughter|child|baby|friend|parents?|uncle|aunt|aunty|grand(ma|pa|mother|father)) (is |has |just )*(died|dead|passed|late) | (someone|somebody|he|she) (has |just )*died | (lost|losing|buried|burying) my (mother|mum|mom|father|dad|brother|sister|wife|husband|son|daughter|child|baby|friend|parents?|uncle|aunt|aunty|grand(ma|pa|mother|father)) | (grieving|bereaved|mourning) /, 'I am so sorry for your loss.', ['There is no right way to grieve, and no timetable. Crying is not weakness.', 'Let people help with food, calls and the children.', "Tell the owner you need time. You don't have to pretend at the counter.", 'Eat something, drink water and rest, even a little.', 'If it still feels too heavy after some weeks, talk to a counsellor, a doctor or your faith leader.'], []],
    [/ (i am|im|i feel|feeling|feel|so) (so |very |really )?(sad|lonely|depressed|down|hopeless|worthless|heartbroken|empty|unhappy|low) | (i have )?depression /, "I'm sorry it feels heavy. You don't have to carry it alone.", ['Tell one person you trust how you really feel, today.', 'Do one small thing: wash, eat, step outside, or call a friend.', 'Hard days end. This is how you feel now, not who you are.', 'If it lasts more than two weeks, or you can\'t eat, sleep or work, see a doctor or a counsellor.', 'If you ever think of hurting yourself, call 112 or go to a hospital straight away.'], ['Motivate me', 'Life advice']],
    [/ (borrow|borrowed|borrows|lend|lent|loaned|owes me) .*my (own )?money | (lend|lending|give) (money |cash )?to (a |my )?(friend|family|brother|sister|relative) /, 'Lend only what you can afford not to get back.', ['Agree on the date and amount in writing, even in a chat message.', 'Remind them kindly, before the date and not after.', 'If they struggle, accept small parts. It saves the money and the friendship.', "Never lend the shop's money. If a customer owes the shop, it goes in Pending."], ['How do I save from my salary?']],
    [/ (is|are|was) (admitted )?(in|at|to) (the )?hospital | my (mother|mum|mom|father|dad|brother|sister|wife|husband|son|daughter|child|baby|friend) (is|are) (very |so |seriously )*(sick|ill) /, "I'm sorry to hear that. Family comes first.", ['Call the owner and explain. Most people will understand if you tell them early.', 'Before you leave, count with someone and save the report, so nothing is left on you.', 'Ask the doctor to write down the treatment and the cost.', 'Share the load: let one person visit, another cook and another handle the money.', 'Eat and rest too. You can only help if you are standing.'], []],
    [/ (boss|oga|madam|owner|manager) .*(angry|upset|shout|shouts|shouting|insults?|insulting|unfair|hates?|annoyed) .*(me )?/, 'Let it cool first, then talk about it honestly.', ['Listen to the end, and don\'t answer back in the heat of it.', 'If you were wrong, say so, and say what you will do differently.', 'If you were not, explain calmly later, in private, with the record in Ledger.', 'Ask: "What would you like me to do better?" It shows you are serious.', 'Nobody should hit you or threaten you. If that happens, get away and tell someone you trust.'], ['How am I doing?']],
    [/ (ask|asking|request) (for )?(a |an |my )?(raise|increase|increment|promotion|more pay|better pay) | (increase|raise) my (salary|pay) | (has not|have not|hasnt|havent|not|didnt|did not|wont|refused to|refuses to) (paid|pay|paying) (me|my salary|my wages) | (owe|owes|owing) me (my )?salary | (delayed|unpaid) salary /, 'Ask calmly, in private, and with facts.', ['Choose a quiet moment, not in front of customers.', 'Show your work: the days you came, clean reports, and customers who ask for you. I can show you how you are doing.', 'Say exactly what you are asking for, and listen to the answer.', 'Late salary? Ask for a date, and write down what was agreed.', "Never take it from the drawer. That can cost you your name, even if you're owed."], ['How am I doing?']],
    [/ (colleague|coworker|co worker|partner|another staff|other staff|someone|somebody|staff|worker|attendant) .*(is |are |was )(stealing|taking money|cheating|dishonest) /, 'Be careful with it: facts first, quietly.', ['Write down what you saw, with the day and time. Not what you guess.', own => own ? 'Check the reports and deleted transactions, then ask them privately and listen.' : 'Tell the owner in private. Don\'t confront them, and don\'t gossip about it.', 'A shortage is not proof. Often it is a transaction nobody logged.', "Count together at every change, so that nobody carries another person's shortage."], []],
    [/ (make|making|earn|get|have) (more|extra|better|enough) (money|profit|sales|income|customers) | (grow|increase|boost|expand) (my |the |our )*(business|shop|profit|sales|income) | (get|become|be) rich | (get|attract|bring|find) (more |new )customers /, 'More profit in POS comes from a few plain things:', ['Treat people so well that they come back. It costs nothing.', 'Open on time and keep cash ready for the busy hours. Ask me which hour is best.', 'Offer everything: transfers, bills and airtime, not only withdrawals.', 'Never charge below the table. Ask me if any transaction lost money.', 'Log everything, and find out about each shortage the same day.', 'Cut what you waste before you look for more.'], ['Which hour was best?', 'Did any transaction lose money?', 'A story about customers']],
    [/ (do|use|spend|invest|investing|keep) .*(with |of )?(my |the |our )(profits?|savings) /, 'Decide before the money comes in:', ['First, the shop\'s costs: rent, light, salaries and anything owed.', 'Then a safety fund, so that one bad month doesn\'t close the shop.', 'Then growth: add some to your working capital, or fix what slows you down.', 'Then pay yourself a fixed amount, instead of taking from the drawer.', "For investments, speak to someone licensed. I'm not an adviser, and a sure, quick profit is usually a scam."], ['Is my money safe?', 'Which hour was best?']],
    [/ (bet|bets|betting|gambling|gamble|ponzi|double my money|doubling|get rich quick|investment (scheme|platform|app)) .*(stop|lose|lost|losing|should|addict|addicted|win|good|safe|join|help|advice) | (stop|quit|addicted to|should i|can i|join|help .*with) .*(bet|betting|gambling|gamble|ponzi|investment scheme|double my money) /, 'Be careful. Betting and "double your money" offers are built so that most people lose.', ["Never use the shop's money, rent or school fees for it. Not even to \"win it back\".", 'If someone promises a big, sure profit quickly, treat it as a scam.', 'To stop: delete the apps, tell someone you trust, and let them hold you to it.', 'Put the same amount in savings each day instead. In a month you will still have it.'], ['How do I save from my salary?', 'A story about saving']],
    [/ (my|own) (salary|pay|money|income|finances?) .*(finish|finishes|finished|enough|last|manage|managing|budget|save|saving|spend) | (save|saving|manage|managing|budget|spend|spending) .*(from |of |with )?(my |own )?(salary|money|pay|income) | (budget|budgeting) | (i am|im|always) broke | (spend|spending) too much /, 'Give every naira a job on the day you are paid:', ['First, what you must pay: food, transport, rent and light.', 'Save before you spend, even ₦500. About one part in ten is a good start.', 'Write down everything you spend for two weeks. The leak shows itself.', 'Build a small emergency fund before anything big, about one month of your needs.', "Keep your own money and the shop's money apart, always.", 'Wait a day before you buy something you didn\'t plan.'], ['I am in debt', 'A story about saving']],
    [/ (i am|im|we are) (in|drowning in) (debt|debts) | (loan|lending) apps? | (should i|can i|want to|need to|how (do|can) i) .*(borrow|take a loan|collect a loan|get a loan) | (pay off|clear|settle) my (debts?|loans?) /, 'Debt gets smaller with a plan:', ['Write down everyone you owe, how much and when.', 'Talk to them before the date, and offer an amount you can really keep to.', 'Clear the one with the highest interest first, and take no new loan to pay an old one.', 'Before any loan, ask for the full amount you will pay back. Check that the lender is registered.', "Never borrow from the shop's drawer. Ask the owner openly instead."], ['How do I save from my salary?']],
    [/ (marriage|relationship|love|dating|family) (advice|problems?|issues?|tips|matters?) | (advice|advise me|tips) (on|about|for) (my )?(marriage|relationship|love|dating|family) | (broke up|breakup|break up|left me|cheated on me|cheating on me|divorce) | (my|with my) (wife|husband|girlfriend|boyfriend|partner|fiancee?|parents?|mother|father|mum|dad|brother|sister|in ?laws?|family|friends?) .*(fight|fighting|quarrel|quarrelling|angry|upset|problem|problems|issue|not talking|misunderstanding|ignores?|jealous|dont understand|doesnt understand) | (fight|fighting|quarrel|quarrelled|problem|problems|issue|issues) with (my|a) (wife|husband|girlfriend|boyfriend|partner|parents?|mother|father|mum|dad|brother|sister|family|friend) /, 'Talk when you are both calm, not in the heat of it.', ['Listen first, to understand. Repeat what you heard before you answer.', 'Say "I felt hurt when..." and not "You always...".', 'Fight the problem, not the person. Leave old matters out of it.', "Say sorry for your own part, even if it's small.", 'If you can\'t settle it, ask someone wise that you both respect.', 'If anyone is being hurt or threatened, safety comes first. Call 112.'], ['How do I control my anger?']],
    [/ (control|manage|handle) (my )?(anger|temper) | (i get|i am|im) (too |so |very |easily )*angry | (short|hot|bad) temper | anger management | calm (myself )?down /, 'Anger is normal. What you do in the first minute is what counts.', ['Stop. Breathe in slowly, then out for longer, five times.', 'Step away, drink some water, and say nothing you can\'t take back.', 'Ask yourself: will this matter in a week?', 'Say it later, quietly: what happened, how you felt and what you need.', 'Lack of sleep, hunger and money worries feed anger. Look after those too.'], ['A story about staying calm']],
    [/ (cant|cannot|dont|not|unable to) sleep | sleep (well|better|early) | insomnia | wake up (early|late) | (i am|im|always) (always )?late (to|for) work /, 'Good sleep makes everything easier, counting cash included.', ['Go to bed and get up at the same time every day, at weekends too.', 'Put the phone away 30 minutes before bed. Charge it far from you.', 'No energy drinks, tea or coffee in the evening.', 'Worried? Write it down for tomorrow, and leave it on the paper.', 'Prepare your clothes and transport money at night, and mornings get lighter.', 'If it goes on for weeks, see a doctor.'], []],
    [/^ (i am|im|i feel) (so |very |really )*(sick|ill) $| my (head|body|stomach|tooth|chest|waist|back) (is |are |dey )?(aching|aches|paining|pains|hurting|hurts) | (headache|fever|malaria|typhoid|not feeling (fine|well|good)|feel(ing)? (ill|unwell|weak|dizzy)|stomach (ache|pain|upset)|chest pain|body pains?|back pain|dizzy|vomiting|ulcer|(lose|losing|gain|reduce) weight|high blood pressure|bp) | (my )?(health|healthy) (advice|tips|living)? ?/, "I'm not a doctor, but don't work through it if it's serious.", ['Chest pain, trouble breathing, fainting, heavy bleeding or a very high fever: go to a hospital now, or call 112.', 'Otherwise rest, drink clean water and eat something light.', 'Fever? Get tested before you take malaria drugs. Ask a pharmacist, not a friend.', 'Tell the owner early, so that someone can cover for you.', 'Each day: water, a proper meal, a short walk, and a few minutes sitting if you stand all day.'], []],
    [/ (my|own|our) (child|children|kids?|son|daughter|baby) | school fees | (raise|raising|train) (a |my )?(child|children|kids) /, 'Children remember your time more than your money.', ['Ten minutes a day with the phone away means a lot to them.', 'Praise what they do right, and correct calmly and in private.', 'Keep your word to them, even in small things.', 'For school fees, put a little aside every week, and ask the school early about paying in parts.', 'Never leave children alone with cash, or in the shop at night.'], ['How do I save from my salary?']],
    [/ (learn|acquire) (a |new |any )*(skills?|trade|handwork) | (start|open|starting|build) (a|my|my own) (own )?(small )?business | side (business|hustle) | (go|going) back to school | (which|what) (skill|course|business) | (my|better|new) (career|job) /, 'Start small, and start with what is near you.', ['Choose one skill that people around you already pay for.', 'Give it 30 minutes a day for three months. Steady beats fast.', 'Learn from someone doing it, and offer to help them.', 'Test a business with a small amount before you put savings in it.', 'What you do here counts too: honesty, records and treating customers well are how businesses are built.'], ['How do I save from my salary?', 'A story about success']],
    [/ (my )?(goals?|dreams?|purpose|future plans?) | (be|become) (successful|rich|great|somebody|confident|a better person) | (succeed|success) in life | (i have|i) (no |lack )confidence | (build|gain|improve) (my )?(confidence|self esteem) | (i am|im) (so |very |too )?(shy|a failure|useless|lazy|stuck) | (what|how) .*(do|live) (with )?my life | feel like giving up | (i )?want to give up /, 'Big things are built from small days.', ['Write one goal for this year, and one small step for this week.', 'Do the step at the same time each day until it is a habit.', "Don't measure your beginning against someone else's middle.", 'When you fail, ask "what did this teach me?" and go again.', 'Stay close to people who are growing. Thank the ones who help you.'], ['Motivate me', 'How do I save from my salary?']],
    [/ (manage|managing|manage my) (my )?time | time management | (procrastinate|procrastinating|procrastination|distracted) | work life | (balance|balancing) .*(work|life|family|school) | no time for (myself|family|my) /, 'You can\'t make more time, but you can choose what goes first.', ['Each morning, write the three things that matter most today.', 'Do the hardest one first, before the phone takes over.', 'One thing at a time. Finishing beats starting.', 'Guard one time in the week for family, and one for rest.', 'Say no kindly to what doesn\'t matter.'], []],
    [/ (forgive|forgiveness|betrayed|betrayal|jealous|jealousy|envy|envious|peer pressure|bad friends?|fake friends?|trust people|gossip(ing|s)? about me|make friends) /, 'Choose people who bring out the best in you.', ['Forgiving is putting the load down. It does not mean trusting them the same way again.', 'Watch what people do, more than what they say.', "A real friend can tell you the truth, and is glad when you do well.", "If a friend pushes you to do wrong, or to touch the shop's money, that is not a friend.", 'You don\'t have to answer gossip. Your character answers it.'], []],
    [/^ (ok |okay )?(good ?night|goodnight|bye|good bye|goodbye|see you|see you tomorrow)( ledger)? $/, 'Good night, and well done today.', ['Before you go: count the cash, save the report, and lock the cash and terminals away.', 'Get home safely, and rest.'], ['How am I doing?']],
    [/ (joke|jokes|make me laugh|something funny) /, 'Why did the POS terminal go to school? To get a better connection.', ["Smile with the next customer. It's catching."], ['Tell me a story', 'Motivate me']],
    [/^ i (really )?(love|like) (you|ledger|this app) $/, 'Thank you! That is kind.', ["I'm only a helper inside an app, but I'm glad to be useful."], ['Tell me a story']],
    [/^ (you are|youre|u are|this is|ledger is) (so |very )?(stupid|useless|dumb|foolish|mad|rubbish|not smart|nonsense) $/, "I'm sorry I got it wrong.", ['Ask me again in a few plain words, one thing at a time.'], []],
    [/ (i am|im|so|very) (so |very )?(hungry|thirsty) /, 'Then eat something, and drink some water. You think and count better after it.', ['Finish with the customer in front of you, and lock the drawer first.', 'Keep a small snack and water at the shop for busy days.'], []],
    [/ (weather|forecast|will it rain|premier league|who won (?!.* (19|20)\d\d )(?!the (nobel|world war|civil war))|(football|match) (scores?|results?)|latest news|in the news|dollar rate|exchange rate|\d+ (dollars?|pounds|euros?) (in|to) naira|going to rain|fuel price) /, "I can't see that. I have no news, weather, scores or prices.", ['I know your shop, POS work, and everyday life advice.'], []],
    [/ (real life|life (advice|lessons?|tips|skills?)|(advice|advise me|teach me|talk to me|lessons?) (on|about|for) (real )?life|about life|what is life|meaning of life|live (a )?(good|better|happy) life|how to be happy|be happy) /, 'What helps most people, most days:', ['Keep your word, even in small things. It is your name.', 'Spend less than you earn, and save before you spend.', 'Sleep, eat and move. A tired mind sees every problem bigger.', 'Be kind, but learn to say no.', 'Ask for help early, not when it is too late.', "Don't compare your life with what people show online.", 'Say thank you, and say sorry.'], ['How do I save from my salary?', 'I have a problem with my family', 'How do I achieve my goals?', 'Motivate me']]
  ];
  // ---------- Stories for the team ----------
  // Short made-up stories from POS shops, each with a happy ending, a question to answer, why it matters, and one
  // thing to do today. Most are about treating customers well. The right answer is written first; they're shown mixed.
  // What the boss writes down in "Who pays the salary?": one withdrawal, picked from the service fee table in Settings,
  // less the terminal charges, then a month of customers like that one. Only the rent is an example.
  function salarySum(){
    const p = settings.providers[0] || 'Moniepoint', fees = settings.customerFees || {}, all = feeTiers.filter(a => a >= 1000).map(a =>{ const b = computeBreakdown(p, 'Withdrawal', a), fee = fees[a] || 0; return { a, fee, b, left: money2(fee - b.total) }; }).filter(l => l.left > 0);
    if(!all.length) return [];
    const x = all[Math.floor(Math.random() * all.length)], month = money2(x.left * 40 * 26), step = month >= 9000 ? 1000 : 100, rent = Math.floor(month / 3 / step) * step, fewer = money2(x.left * 30 * 26);
    return [['A customer withdraws', fmt(x.a)], ['Our service fee', fmt(x.fee)], [`${providerDisplay(p)} takes`, '−' + fmt(x.b.base)], ...(x.b.stamp ? [['Stamp duty', '−' + fmt(x.b.stamp)]] : []), ...(x.b.autosave ? [[forStaff('Auto save'), '−' + fmt(x.b.autosave)]] : []), ['Left from one customer', fmt(x.left), 1],
      ['40 customers a day, 26 days', fmt(month)], ['Say rent, light and data', '−' + fmt(rent)], ['Left for salaries and growth', fmt(money2(month - rent)), 1], ['If 10 of the 40 stop coming', fmt(money2(fewer - rent)), 1]];
  }
  const TALES = [
    { on: 'customer patience respect', title: 'The old man and the long queue', say: ["Baba Sule came to Ngozi's shop to withdraw ₦5,000. He was slow, and he forgot his PIN the first time. The people behind him began to complain.", 'Ngozi smiled and said, "Take your time, sir. We are not in a hurry." To the queue she said, "Thank you for waiting. You are next."', 'He remembered, collected his money and prayed for her. The next week he came back with his three sons. They all run shops, and they became her regular customers.'], ask: 'What did Ngozi do best?', pick: ['She gave him respect and kept the queue calm', 'She told him to come back later', 'She typed the PIN for him'], why: 'People forget the amount they withdrew. They remember how you made them feel, and they tell others.', today: 'Say "take your time" to one customer who is slow.' },
    { on: 'honest honesty trust money', title: 'The extra ₦10,000', say: ['A customer gave Emeka cash for a ₦40,000 transfer and rushed off to catch a bus. Emeka counted again. It was ₦50,000.', 'Nobody had seen it. He put the extra ₦10,000 aside, wrote down the time, and told his boss.', "In the evening she ran back, almost crying. It was her child's school money. Emeka handed it over. She told everyone at the school gate, and that month was the shop's busiest."], ask: 'Why did Emeka write it down and tell his boss?', pick: ['So the money was safe and everyone knew the truth', 'So he could share it with his boss', 'So he could charge her for keeping it'], why: "Honesty when nobody is looking is what makes people trust a shop with their money.", today: 'Count cash twice, once alone and once aloud to the customer.' },
    { on: 'scam scams fraud alert fake', title: 'The alert that never landed', say: ['A well-dressed man asked Halima for ₦60,000 cash. He showed her his phone: "See? Transfer successful."', 'Halima smiled. "Thank you, sir. Let me check my side." The money was not in the terminal. He raised his voice and said she was wasting his time.', 'She stayed polite: "I will pay you as soon as it lands." He walked out. That night she heard that two shops on the street had lost money to him. Her drawer was complete, and her boss thanked her in front of everyone.'], ask: 'What protected Halima?', pick: ["She trusted the terminal, not his phone", 'She argued with him', 'She paid him half first'], why: 'You can be polite and still be firm. A real customer will wait for the money to land.', today: "Check the terminal's own balance before every payout." },
    { on: 'calm anger angry shouting pressure', title: 'The man who came in shouting', say: ['"You people are thieves!" a man shouted at Tunde. His withdrawal had failed, but his bank had debited him.', 'Tunde wanted to shout back. He took one slow breath instead. "I am sorry this happened, sir. Let us look at it together." He found the failed transaction and explained that the bank should return it. He gave him the receipt and the steps.', 'Two days later the man came back, quiet this time. The money had returned. He apologised, bought Tunde a cold drink, and now sends his workers there.'], ask: 'What turned the man around?', pick: ['Tunde stayed calm and helped him with the problem', 'Tunde shouted louder than him', 'Tunde ignored him until he left'], why: 'Most angry customers are really worried about their money. Calm the worry, and the anger goes.', today: 'When a voice goes up, let yours go down.' },
    { on: 'customer greeting name kindness', title: 'The power of a name', say: ['There were four POS shops on one street, all with the same charges. Blessing wondered how to make hers different.', 'She began to learn names. "Good morning, Mr Okoro. How is the shop today?" "Welcome, Mummy Tobi." It cost nothing.', "In two months people were walking past three shops to reach hers. When one of them opened a supermarket, he asked Blessing's boss to put a POS inside it. Blessing was chosen to run it."], ask: 'Why did people walk past the other shops?', pick: ['She made them feel known and welcome', 'Her charges were the lowest', 'Her shop was the biggest'], why: 'A greeting is the cheapest thing you can give, and customers come back for it.', today: 'Learn the names of two customers, and use them.' },
    { on: 'customer failed transfer pending explain', title: 'Three phone calls', say: ["Mrs Bello sent ₦30,000 to her sister in hospital. The terminal said pending. She was shaking.", 'Femi did not say "it is not my fault". He said, "I won\'t send it again yet, so that you don\'t lose money twice. Give me your number, and I will call you."', 'He called after 20 minutes, and again after an hour. On the third call he said, "It has landed." She wept with joy. She still tells people, "That boy called me three times."'], ask: 'What mattered most to Mrs Bello?', pick: ['Femi kept her informed', 'Femi sent the money again at once', 'Femi told her to face her bank'], why: 'Silence makes people panic. A short update, even with no news, builds trust.', today: 'If a customer is waiting on something, update them before they ask.' },
    { on: 'honest honesty short shortage mistake', title: 'Short by ₦2,000', say: ['Closing time. Ruth counted three times, and she was short by ₦2,000. Her friend whispered, "Just say nothing."', 'Ruth thought about it all through sweeping the floor. Then she called her boss: "I am short by ₦2,000, and I don\'t know why yet."', 'They checked together. One transfer had not been logged. It took five minutes to find. Her boss said, "Because you told me quickly, we found it." A month later, Ruth was given the keys to the shop.'], ask: 'Why did Ruth get the keys?', pick: ['Her boss could trust her to tell the truth', 'She never made a mistake', 'She paid it from her own pocket'], why: 'A mistake told early is easy to fix. A hidden one grows, and trust goes with it.', today: 'If something looks wrong, say it the same day.' },
    { on: 'scam scams caller call support otp pin', title: 'The friendly caller', say: ['"Good afternoon, I am calling from your terminal company. We are upgrading you. Read me the code on your phone."', 'He knew the name of the shop. He sounded kind. Joseph nearly read it out. Then he remembered: nobody real ever asks for a code.', '"I will call the company myself," he said, and ended the call. The company confirmed that nobody had called. Joseph told every shop on the street, and one of them was on the phone with the same man at that very moment. He saved them just in time.'], ask: 'What should you do when a caller asks for a code?', pick: ['End the call, and contact the company yourself', 'Read out only half of the code', 'Ask the caller to prove who they are'], why: "Scammers can know your name and your shop. The code is the only thing they are missing.", today: 'Tell one other person: never read out a code.' },
    { on: 'team teamwork trainee help teach', title: 'The new girl', say: ['Amina was new and slow. She mixed up the bill payments, and customers sighed.', 'Chidi could have laughed. He sat beside her on quiet afternoons instead, and they practised ten bills together. "I was worse than this in my first week," he told her.', 'In three weeks she was faster than he was. When Chidi fell ill, Amina ran the shop alone for four days, and the reports balanced every night. The owner raised the pay of both.'], ask: "What did Chidi's patience bring?", pick: ['A stronger team that could cover for him', 'More work for himself', 'Someone to blame for mistakes'], why: 'Teaching someone takes an hour. Having someone you can rely on lasts for years.', today: 'Teach one thing you know, or ask one thing you are not sure of.' },
    { on: 'save saving savings money future dream', title: 'The Milo tin', say: ['Every evening Kunle put ₦500 in an old Milo tin. His friends laughed. "What can ₦500 do?"', 'Some days he wanted to open it for suya. He shook it, heard the money, and walked on.', 'After a year of evenings there was ₦182,500. He paid for a computer course. Today he still works at the shop, and he also builds simple websites for the businesses around it. The tin is on his desk, half full again.'], ask: 'What made the difference for Kunle?', pick: ['He did a small thing every day', 'He won the money', 'He borrowed from the shop drawer'], why: 'Small amounts, kept up, become big ones. Keep your own money and the shop\'s money apart, always.', today: 'Put a small amount of your own money aside, and do it again tomorrow.' },
    { on: 'growth grow success learn career motivate', title: 'The notebook', say: ['Grace was a POS attendant with a notebook. Whenever a customer asked something she couldn\'t answer, she wrote it down and found out that night.', '"How do I reverse a wrong transfer?" "Why was I charged ₦50?" Page after page filled up.', 'In a year she was the person everyone on the street came to ask. Her boss opened a second shop and said, "You know this work better than I do. Run it." She still carries the notebook.'], ask: "What was Grace's secret?", pick: ['She turned each question into something she learned', 'She knew everything from the start', 'She told customers to ask someone else'], why: 'It is fine to say "I don\'t know, let me find out." It is what you do next that counts.', today: 'Learn the answer to one question a customer asks you. You can ask me too.' },
    { on: 'customer small respect kindness', title: 'The ₦500 customer', say: ['Every day a young man in dusty clothes withdrew ₦500. One attendant used to sigh: "Only ₦500 again?"', 'Musa greeted him the same way he greeted the man with ₦200,000. "Well done, my brother. Hard work will pay."', 'It did. The young man was learning carpentry, and a year later he had a workshop and six workers. He pays them through Musa\'s shop every Friday. "You greeted me when I had nothing," he said.'], ask: 'What does this story teach?', pick: ['Respect every customer, whatever the amount', 'Serve the big customers first', 'Small customers waste time'], why: 'You never know who is standing in front of you, or who they will become.', today: 'Give your smallest customer your best greeting.' },
    { on: 'customer sorry apology mistake', title: 'One word', say: ['Joy was tired, and she sent ₦15,000 to the wrong meter number. The customer, Mr Danladi, was furious.', 'She could have said "you didn\'t say it clearly". She said, "I am sorry. I should have read it back to you. Let me call them now, and tell my boss."', 'It took two hours and three calls, but it was put right. Mr Danladi shook his head and laughed. "People here never say sorry. You did." He has bought his light from her ever since.'], ask: 'What should Joy do next time, before she sends?', pick: ['Read the number and name back to the customer', 'Send it faster', 'Ask the customer to sign a paper'], why: 'A real apology plus action can win a customer for life. Reading it back stops the mistake before it starts.', today: 'Read back every number and name before you press send.' },
    { on: 'calm pressure queue rush busy', title: 'Nine people and one terminal', say: ['It was the day before Christmas. Nine people were in front of Ifeanyi, and everyone was talking at once.', 'His hands began to shake. He put the terminal down, breathed out slowly and said, "I will attend to everyone. One person at a time. Madam, you are first."', 'He served one, logged it, then the next. A man in the queue began to help people line up. In forty minutes everybody had been served, and at closing the cash was correct to the last naira. "How did you do that?" his boss asked. "One at a time, sir."'], ask: 'What helped Ifeanyi most?', pick: ['He slowed down and finished one before the next', 'He served three people together', 'He stopped logging until later'], why: 'Rushing feels faster, but mistakes cost more time. Calm spreads too. When you slow down, so do they.', today: 'When it gets busy, breathe out slowly, and finish one customer first.' },
    { on: 'honest honesty card trust', title: 'The card on the counter', say: ['At noon Sadiq found a bank card on the counter. The queue had gone, and nobody knew whose it was.', 'He did not try to use it or show it around. He put it in the drawer and told his boss.', 'At five a woman came in, sweating. "Please, did you see..." Sadiq asked her for the name on the card, and it matched. She was the head of a women\'s group. The next meeting brought him forty new customers.'], ask: 'Why did Sadiq ask for the name before giving it back?', pick: ['To be sure it went to the right owner', 'To make her wait', 'To ask her for a reward'], why: 'Kindness and care go together. Being careful with what belongs to others is a way to respect them.', today: 'Look at the counter after each customer. Hand back what they forget.' },
    { on: 'customer pin privacy trust grandmother', title: "Grandma's PIN", say: ['Grandma Ronke held out her card. "My son, my PIN is..." she began, loudly, with five people behind her.', '"Please don\'t tell me, Grandma," said Dele gently. He turned the terminal to her and asked the others to step back. "Only you should know it. Press it here. I am looking away."', 'She pressed it slowly, and it worked. "Nobody ever explained that to me," she said. She now brings her whole church group, and tells them, "This boy will protect you."'], ask: 'What did Dele protect?', pick: ["Her money and her trust", 'His time', 'The terminal'], why: 'A good attendant keeps customers safe, even from their own mistakes, without making them feel foolish.', today: 'Look away, and let each customer type the PIN alone.' },
    { on: 'customer competition loyal service', title: 'The cheaper shop next door', say: ['A new shop opened beside Uche\'s, and it charged ₦50 less. Uche was afraid. By Wednesday half of his customers had gone.', 'He did not insult the new shop. He swept the front, put out two chairs for older people, kept clean notes ready, and thanked everyone who came.', 'By the end of the month they were coming back. "There, they shout at us," one woman said. "Here, I can sit down." The ₦50 did not matter to her.'], ask: 'How did Uche win them back?', pick: ['He gave better service', 'He spoke badly about the other shop', 'He stopped charging'], why: 'People will pay a little more to be treated well.', today: 'Do one small thing for comfort: a chair, clean notes or a thank you.' },
    { on: 'calm no credit pending customer firm', title: 'A kind no', say: ['"Give me ₦20,000. I will transfer tomorrow. Don\'t you trust me?" It was a neighbour. Everybody was watching Esther.', 'She felt her face go hot. Then she said softly, "I do respect you, sir. The money is not mine, and only my boss can agree to that. Shall we call now?"', 'He called. The boss agreed to ₦5,000, and it was written down with the date. He paid it back on time and told Esther, "You said no to me with respect. I would want you in my own shop."'], ask: 'How did Esther say no?', pick: ['Kindly, with a reason and a way forward', 'By walking away', 'By giving him the money secretly'], why: 'No is not rude when it comes with respect. It protects you, your boss and the customer.', today: 'Practise it once: "Only my boss can agree to that. Shall we call?"' },
    { on: 'team handover report teamwork', title: 'The two-minute handover', say: ['Bola and Samuel used to argue every day. "It was short before I came!" "No, it was short after!"', 'One day Bola said, "Let us count it together, before I go." It took two minutes. They both agreed on the figure and saved it in the report.', 'The arguments stopped that week. They began to share lunch. A year later they opened a small shop together, and they still count the cash together at every change.'], ask: 'What ended the arguments?', pick: ['Counting together and saving the report', 'Blaming the other person first', 'Not counting at all'], why: 'A clear record protects friends. Nobody has to defend themselves when both have seen the figure.', today: 'Count with the next person before you hand over.' },
    { on: 'calm bad day smile attitude mood', title: 'The bad morning', say: ['Peace had missed the bus, it was raining, and her phone screen had cracked. When she reached the shop, she wanted to frown at everyone.', 'The first customer was a little girl sent to buy airtime. "Aunty, are you okay?" Peace laughed, for the first time that day. "I am now."', 'She decided to start her day again from that moment. The girl\'s mother came later to meet "the aunty who laughed". She was hiring for her own business, and Peace\'s younger brother got the job.'], ask: 'What did Peace decide?', pick: ['One bad moment does not have to spoil the day', 'To close the shop and go home', 'To let customers feel her anger'], why: "Customers didn't cause your bad morning, and a smile often helps you before it helps them.", today: 'If today started badly, start it again now. Greet the next customer warmly.' },
    { on: 'customer salary paid pay wages important', title: 'Who pays the salary?', say: ['"Oga pays me," said Yusuf, when customers were waiting and he was busy on his phone. His boss smiled, and took out a pen and paper.', '"Let us count it together, with our own service fee. Say 40 customers like this one come each day, for 26 days."', salarySum, '"The rent stays the same, even when customers don\'t come," said his boss. Yusuf looked up at the people waiting, and put his phone away. "Good morning, ma. Sorry to keep you." In three months the shop was so busy that his pay went up.'], ask: 'Who really pays the salary?', pick: ['The customers who keep coming back', 'The terminal company', 'The boss, whether customers come or not'], why: 'The boss hands you the salary, but every customer puts a little of it in the drawer.', today: 'Thank each customer as if they had just paid you. In a way, they have.' },
    { on: 'customer phone attention listen', title: 'Two minutes on the phone', say: ['Kemi was laughing at a video when a man asked for ₦50,000. "One minute," she said, without looking up. When she did, he had gone.', 'Her colleague Bayo saw it happen. The next day he put a small box under the counter. "Phones sleep here when a customer comes in."', 'They both did it. The man passed again on Friday, and Kemi stood up to greet him. "I am sorry about last time, sir." He stayed, and he has come every Friday since.'], ask: 'Why did the man leave the first time?', pick: ['Nobody gave him attention', 'The charge was too high', 'The network was bad'], why: 'A customer who feels ignored rarely complains. They just go to the next shop.', today: 'Look up, greet and put the phone down when someone walks in.' },
    { on: 'customer lost return regular', title: 'The customer who stopped coming', say: ['Mr Ade came every morning for a year. Then he stopped. "Maybe he travelled," everyone said.', 'Zainab saw him across the road and greeted him. "We have missed you, sir. Did we do something wrong?" He was quiet for a while. "Someone threw my money on the counter. I am not a beggar."', 'She apologised, and told the team. From that day they placed the money in each customer\'s hand and said thank you. Mr Ade came back the next morning. So did two neighbours he had warned to stay away.'], ask: 'How did Zainab win him back?', pick: ['She asked, listened and put it right', 'She gave him free transactions', 'She told him it was not her'], why: 'Losing one customer often means losing their friends as well. Asking kindly can bring them all back.', today: 'Hand over money with respect: in the hand, counted, with a thank you.' },
    { on: 'customer market woman trust community', title: 'The woman who sold pepper', say: ['Mama Sikira could not read well. She always asked, "My daughter, how much is there?" Other shops told her to hurry.', 'Hauwa read her every figure slowly, and showed her how to know the notes on the screen. "It is your money, Mama. You should understand it."', 'The market women chose Mama Sikira as their leader. At her first meeting, 60 women asked her where to send their savings from. She pointed at one shop only. Hauwa\'s.'], ask: 'What did Hauwa give that others did not?', pick: ['Time, and a clear explanation', 'A lower charge', 'A free gift'], why: 'People trust the person who helps them understand, not the one who makes them feel small.', today: 'Explain one charge or receipt slowly to someone who looks unsure.' },
    { on: 'customer charge fee explain honest', title: 'Say it before, not after', say: ['"₦300? You did not tell me!" It happened to Gift almost every day, and every day it ended in a quarrel.', 'Her boss gave her one sentence to try: "The charge is ₦300, sir. Shall I go on?" She said it before each transaction, every single time.', 'The quarrels stopped in a week. Some people said no and left, but most said, "Thank you for telling me." One man said he comes because "here, there is no surprise".'], ask: 'What ended the quarrels?', pick: ['Telling the charge before starting', 'Removing the charge', 'Telling the charge after paying'], why: 'People rarely fight over a fair charge. They fight over a surprise.', today: 'Say the charge first, and wait for a yes.' },
    { on: 'customer rain care kindness', title: 'The umbrella', say: ['It poured all afternoon. A pregnant woman finished her withdrawal and stood at the door, looking at the sky.', '"Please sit, ma," said Obinna, and he brought his own chair. When the rain got lighter, he walked her to the junction with his umbrella.', 'She had the baby that same week. Months later she came in with the child and her husband, who managed a filling station. He had been looking for a POS agent he could trust to work there. He did not need to look any further.'], ask: 'Why did Obinna give up his chair?', pick: ['He cared about her as a person', 'He knew who her husband was', 'She paid him for it'], why: 'He expected nothing. Real kindness is remembered long after the transaction.', today: 'Offer a seat to someone who needs it more than you.' },
    { on: 'customer complaint listen feedback', title: 'The complaint that helped', say: ['"Your shop is too dark, and I can\'t see my money," a customer grumbled. Ini wanted to say, "Then go somewhere else."', 'She wrote it down and told her boss instead. That weekend they fixed a bright bulb over the counter.', 'People could count their money easily, and they felt safer in the evening. The shop began to earn more after 6 pm than it did all morning. The man who had grumbled was the first to notice. "So you people listen!"'], ask: 'What is a complaint, really?', pick: ['Free advice on how to get better', 'An insult to answer back', 'Something to hide from the boss'], why: 'For each person who complains, others think the same and say nothing. Thank the one who speaks.', today: 'Ask one regular customer: "What can we do better?" Then tell the owner.' },
    { on: 'customer young student respect', title: 'The student with ₦1,000', say: ['Tolu, a student, needed ₦1,000 for her bus. Her bank was down, and she was close to tears. Two shops had already chased her away.', '"Sit down, let us try again in five minutes," said Mfon. They tried three times. On the third it worked. "Read well," Mfon told her.', 'Tolu told her whole hostel. There were 200 students, and soon most of them were coming to Mfon. The day Tolu graduated, she came to take a picture with "the person who did not chase me away".'], ask: 'What did Mfon do that others would not?', pick: ['Tried again, patiently', 'Gave her money from the drawer', 'Sent her to another shop'], why: 'The customers with the smallest amounts can have the biggest circle of friends.', today: "Don't chase anyone away. Try once more, or explain what they can do." },
    { on: 'customer language welcome respect', title: 'Sannu, Kaabo, Nnoo', say: ['Ebuka worked in a town where people spoke many languages. An old trader came in and struggled to explain himself in English.', 'Ebuka knew only one word of Hausa. "Sannu, Baba." The old man\'s face lit up. He laughed, and spoke slowly, and with hands and smiles they finished the transfer.', 'After that Ebuka learned to greet in five languages. The traders at the motor park call him "our brother" now, and their drivers stop at his shop before every trip.'], ask: 'What opened the door for Ebuka?', pick: ["A greeting in the customer's own language", 'Speaking English louder', 'Asking for an interpreter'], why: 'A greeting in someone\'s own language says: you belong here.', today: 'Learn one greeting in a language your customers speak.' },
    { on: 'customer clean neat first impression', title: 'The clean counter', say: ['Nobody could say why Ogechi\'s mornings were busy and the evenings quiet. It was the same shop, with the same charges.', 'Then her boss saw it. Ogechi wiped the counter, swept the front and wore a neat top. By evening there were wrappers on the floor and a plate of food by the terminal.', 'They agreed on five minutes of cleaning at every handover. The evenings picked up within weeks. "This place looks serious," a new customer said, and he paid in his whole day\'s sales.'], ask: 'What did customers read from a clean shop?', pick: ['These people are careful with money too', 'The charges must be high', 'Nothing. It makes no difference'], why: 'Before you say a word, the shop has already spoken for you.', today: 'Clear the counter and sweep the front before the next busy hour.' },
    { on: 'customer thank gratitude thanks', title: 'Thank you, and come again', say: ['Rita decided on a small test. For one week she would say "Thank you, and come again" to every customer, and mean it.', 'On Monday it felt strange. By Wednesday people were saying it back. By Saturday a quiet man, who had never once spoken, said, "You know, you are the only person who has thanked me all day."', 'He was a tailor. He made the whole team matching tops for Christmas, and refused to take money for it. Rita never stopped saying it.'], ask: 'What did a simple thank you do?', pick: ['It made people feel valued', 'It wasted time', 'It made people ask for a discount'], why: 'They had other shops to choose from, and they chose yours. That deserves a thank you.', today: 'End each transaction with "Thank you, and come again."' },
    { on: 'customer remember promise word', title: 'The promise at 4 o\'clock', say: ['"There is no cash now, but come at four and I will have your ₦80,000," Victor told a builder. The man had workers to pay.', 'At half past three it was still not complete. Victor called him: "I have ₦60,000 now, and the rest is coming by five. Shall I keep it for you?"', '"You called me?" the builder said, surprised. He came, collected it in two parts and paid his workers. He has six building sites now, and he withdraws for all of them with Victor.'], ask: 'What made the builder trust Victor?', pick: ['Victor told him early when the plan changed', 'Victor had all the money at four', 'Victor promised him more'], why: "Keep your word. When you can't, say it early. Both build trust.", today: "Promise only what you can do, and call before you're late." },
    { on: 'customer gossip privacy secret trust', title: 'What Sandra did not say', say: ['"How much did that Alhaji withdraw?" a neighbour whispered, leaning over the counter.', 'Sandra smiled. "Ah, I can\'t discuss anyone\'s money. I would not discuss yours either." The neighbour laughed and let it go.', 'Neither of them knew that the Alhaji was still by the door. He said nothing that day. The next week he moved all of his staff payments to her shop. "I want a person who can keep quiet," he told her boss.'], ask: 'Why did the Alhaji choose her shop?', pick: ["She kept a customer's business private", 'She told him what the neighbour said', 'She offered him a lower charge'], why: 'If you talk about one customer to another, both learn not to trust you. It can also put someone in danger.', today: "Keep each customer's name and amount to yourself." },
    { on: 'customer team colleague fight front', title: 'Not in front of the customer', say: ['Two attendants, Ladi and Moses, were arguing over whose turn it was to sweep. A customer stood there with money in his hand. He looked at them both, and left.', 'They watched him cross the road to another shop. "That was our money walking away," said Ladi quietly.', 'They made a rule: customer first, quarrel later. The funny thing is that by the time the customers had gone, they had usually forgotten the quarrel. By December the shop had its best month, and they shared the bonus.'], ask: 'What rule did they make?', pick: ['Customer first, quarrel later', 'Whoever shouts louder wins', 'Never talk to each other'], why: 'Customers want to leave their money with people who are calm and work together.', today: 'If something annoys you at work, keep it until the customer has gone.' },
    { on: 'customer extra mile growth service', title: 'One step more', say: ['A woman paid her light bill with Nnamdi. The token came, and most people would have stopped there.', '"Do you know how to load it, ma?" She did not. He wrote the numbers out in large print and explained the steps. An hour later he called: "Did the light come on?" She screamed, "It came!"', 'She was the secretary of an estate with 90 houses. She put his shop\'s number on the notice board. Bill payments doubled, and Nnamdi was made supervisor.'], ask: 'What was the "one step more"?', pick: ['Making sure her problem was really solved', 'Printing two receipts', 'Asking her for a tip'], why: 'Finishing the transaction is the job. Making sure it worked is what people talk about.', today: 'After one bill or transfer, ask: "Has it worked for you?"' }
  ];
  const FIRST_TALE = TALES.findIndex(t => t.title === 'Who pays the salary?'); // where everyone starts
  let talesTold = [], talesRead = null;
  const talesKey = () => 'ledger-tales-' + currentUser.uid;
  function readTales(){
    if(!talesRead || talesRead.who !== currentUser.uid){ let list = []; try{ list = JSON.parse(localStorage.getItem(talesKey())) || []; }catch(e){} talesRead = { who: currentUser.uid, list: Array.isArray(list) ? list : [] }; talesTold = []; }
    return talesRead.list;
  }
  // The three answers in the order they're shown: the right one isn't always first.
  const taleChoices = i => [0, 1, 2].map(k => (k + i) % 3);
  function askTale(q, words, last, when){
    const s = ' ' + words.join(' ') + ' ', any = re => re.test(s), open = last.about === 'tale' && !last.done;
    if(open){
      const order = taleChoices(last.tale), at = TALES[last.tale].pick.findIndex(p => askWords(p).join(' ') === words.join(' ')), letter = s.match(/^ (?:option |answer |number |its |it is |i think |i pick |i choose )*([abc123]) $/);
      const picked = at >= 0 ? at : letter ? order['abc'.includes(letter[1]) ? 'abc'.indexOf(letter[1]) : +letter[1] - 1] : -1;
      if(picked >= 0) return { about: 'tale', tale: last.tale, picked, done: true };
      if(any(/ (dont know|not sure|no idea|the answer|tell me the answer|skip|give up) /)) return { about: 'tale', tale: last.tale, picked: -1, done: true };
    }
    const more = last.about === 'tale' && any(/ (another|next|more|again|one more|continue) /) && words.length < 7;
    if(!more && !(any(/ (story|stories|storytime|tale|tales|gist me|folktale) /) && (!when || any(/ (a|another|any|some|stories|tell me) /)) && !any(/ (whats the|what is the) story | how many /))
      && !any(/ (im|i am|am|feeling|feel|so) (so |very |really )?(bored|idle) | (motivate|inspire|encourage|entertain|quiz|test) me | (motivation|motivational|inspiration|something (interesting|inspiring|nice|positive)|ask me (a |some )?questions?) /)) return null;
    const read = readTales(), all = TALES.map((_, i) => i), topic = words.filter(w => w.length > 2 && !['story', 'stories', 'about', 'another', 'tell', 'with', 'happy', 'ending', 'endings', 'more', 'pos', 'the', 'and', 'for', 'any'].includes(w));
    const near = i => topic.some(w => TALES[i].on.split(' ').some(k => askNear(w, k) || w === k + 's' || w === k + 'ing')), fits = all.filter(near), from = fits.length ? fits : all;
    if(!fits.length && !read.length && !talesTold.length) return { about: 'tale', tale: FIRST_TALE };
    const pickFrom = [from.filter(i => !read.includes(i) && !talesTold.includes(i)), all.filter(i => !fits.length && !read.includes(i)), from.filter(i => !talesTold.includes(i)), from].map(l => l.filter(i => i !== last.tale)).find(l => l.length) || from;
    const tale = pickFrom[Math.floor(Math.random() * pickFrom.length)];
    return { about: 'tale', tale };
  }
  function tellTale(r){
    const t = TALES[r.tale], more = ['Another story', 'A story about customers', 'A story about staying calm'];
    if(!r.done){
      talesTold = talesTold.filter(i => i !== r.tale).concat(r.tale);
      return { text: t.title, tale: t.say.map(x => typeof x === 'function' ? x() : x).filter(x => x.length), ask: t.ask, lines: [], next: taleChoices(r.tale).map(k => t.pick[k]), pick: true };
    }
    const read = readTales(); if(!read.includes(r.tale)){ read.push(r.tale); try{ localStorage.setItem(talesKey(), JSON.stringify(read)); }catch(e){} }
    const done = TALES.filter((_, i) => read.includes(i)).length;
    return { text: r.picked === 0 ? "That's right. Well done!" : r.picked > 0 ? 'Good try. The better answer is:' : 'The answer is:', lines: [r.picked === 0 ? '' : t.pick[0] + '.', t.why, 'Try it today: ' + t.today, done === TALES.length ? `You have finished all ${done} stories. Read them again any time, or share one with a new staff member.` : `You have finished ${done} of ${TALES.length} stories.`].filter(Boolean), next: more };
  }
  // ---------- Small talk ----------
  // "What's up?", "how far", "thank you": answered like a person would, with a little of today in it. Only a message
  // that is nothing but small talk is matched, so a question about the shop is never taken for one.
  const CHAT_CALLS = ' ledger bro brother sis sister boss oga madam sir ma dear friend my guy buddy man o oh sha jare abeg please there again today too everyone ', chatSaid = {};
  const HELLO = /^(?:hi+|hello+|hey+|helo|hallo|hy|yo|morning|afternoon|evening|good (?:morning|afternoon|evening|day)|greetings|sannu|kaabo|nnoo|bawo)( |$)/;
  const dayPart = () =>{ const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  const chatName = () =>{ const n = nameFor(currentUser.uid); return /^(owner|staff)$/i.test(n) ? '' : ', ' + n; };
  // How today is going, said in a line or two. Staff hear only about their own work.
  function chatPulse(r){
    if(r.quiet) return [];
    const from = +askWhen(['today']).from, own = role !== 'owner', l = transactions.filter(t => !t.deleted && Date.parse(t.date) >= from && (!own || t.loggedBy === currentUser.uid)), sum = money2(l.reduce((a, t)=> a + t.netProfit, 0)), many = (k, w) => `${k.toLocaleString('en-US')} ${w}${k === 1 ? '' : 's'}`;
    const day = dayKey(new Date()), late = allPending().filter(p => !p.settled && p.dueDay && p.dueDay < day), short = own ? [] : askReports(askWhen(['today'])).filter(o => o.diff !== null && o.diff <= -1);
    return [l.length ? `${own ? 'You have' : 'We have'} logged ${many(l.length, 'transaction')} today, with ${sum < 0 ? '−' : ''}${fmt(Math.abs(sum))} profit.${sum > 0 ? ' Keep it up.' : ''}` : own ? "You haven't logged anything yet today." : 'Nothing is logged yet today.',
      short.length ? `One thing to look at: ${many(short.length, 'report')} came out short today.` : '', late.length ? `${many(late.length, 'customer')} ${late.length === 1 ? 'is' : 'are'} late to pay back.` : ''].filter(Boolean);
  }
  // [what was said, the ways to answer it, lines under it, what to offer next]
  const CHAT = [
    [/^$/, r => / (morning|afternoon|evening|day) /.test(` ${r.words.join(' ')} `) ? [`${dayPart()}${chatName()}! Good to see you.`, `${dayPart()}${chatName()}! How is it going?`, `${dayPart()}${chatName()}! I hope you are well.`] : [`${dayPart()}${chatName()}! Good to see you.`, `${dayPart()}${chatName()}! How is it going?`, `Hello${chatName()}! I'm here.`], chatPulse, 1],
    [/^(what ?s ?up|whats? ?sup|sup|wassup|wazzup|wats ?up|whatsup|how far|how far now|how now|wetin dey|wetin dey sup|wetin dey happen|how things?|how is it going|hows it going|how is everything|hows everything|how is life|hows life|whats new|what is new|whats good|whats the gist|any gist|any news|xup)$/, () => [`All good here${chatName()}! I'm keeping an eye on the books.`, `I'm good${chatName()}! Just watching the numbers.`, `Not much${chatName()}. Glad you came by.`], chatPulse, 1],
    [/^(how are (you|u|we)( doing| feeling)?|how r u|how (you|u|una) dey|you dey|una dey|how is your day( going)?|hows your day( going)?|how body|how do you do|how have you been|you good|are you (ok|okay|fine|good)|hope (you are|youre|u are|you) (fine|good|ok|okay|well|dey))$/, () => [`I'm doing well, thank you for asking${chatName()}. How are you?`, "I'm fine! I don't get tired, that's the good part of being an app. And you?", `Very well, thank you. How is your day going${chatName()}?`], () => [], 0, ["I'm fine", "I'm tired", "What's up?"]],
    [/^(and )?(i am|im|i|am|we are|were)? ?(am |dey |doing |very |also |just )*(fine|good|great|ok|okay|well|kampe|alright|happy|excited|blessed|dey|not bad|it was (good|fine|great|ok|okay)|my day (was|is) (good|fine|great|going well|ok|okay)|no wahala)( thanks| thank you| and you| what about you| you nko| we thank god| thank god)*$/, () => ["Glad to hear it! Let's have a good day.", 'Good! That makes two of us.', "That's what I like to hear."], chatPulse, 1],
    [/^(i am|im|am|i|we are|my day is|today is|it is|its)? ?(not (fine|good|ok|okay|great|happy|doing well|too good|feeling it)|bad|having a bad day|had a bad day|(a )?bad day|stressed|so stressed|stressed out|overwhelmed|frustrated|worried|fed up)( at all)?$/, () => ["I'm sorry. Some days are like that.", "Sorry to hear it. It won't always feel like this."], () => ['Take one small thing at a time, and drink some water.', 'Want to talk about it? Tell me what happened, in a few words. I also have advice, or a story if you need a break.'], 0, ['How do I calm down?', 'Tell me a story', 'Tell me a joke']],
    [/^(what (are|r) (you|u) (doing|up to)|what do you do all day|are you busy|you busy|wetin you dey do)$/, () => ['Watching the books and waiting for you.', "Counting, checking, and hoping nobody forgets to log a transaction."], chatPulse, 1],
    [/^(are you (there|here|awake|online|working|listening)|you there|anybody (there|home)|can you hear me|test|testing|knock knock)$/, () => [`I'm here${chatName()}. What do you need?`, 'Yes, right here. Go on.'], () => [], 0],
    [/^(whats|what is|tell me) your name|do you have a name|what (should|can|do) i call you$/, () => ["I'm Ledger. I look after the books here, and I like a good chat too.", "Call me Ledger. I'm the one who never forgets a transaction."], () => [], 0],
    [/^(where (are you from|do you live|are you)|how old are you|when were you (born|made)|whats your age)$/, () => ["I live inside this app, right next to your transactions. I have no birthday, but I have a very good memory for figures."], () => [], 0],
    [/^(do|did|can|have|are) you (sleep|eat|eaten|chop|rest|slept|sleep well|dream|get tired|tired|bored|hungry|married|single|have (a )?(feelings|family|friends?|wife|husband|girlfriend|boyfriend|children))( yet| well| now)?$|^you don chop$/, () => ["No, I'm only an app, so there's no food, sleep or family for me. But I hope you have eaten!", "Not me! I'm an app: I run on your phone's battery. Look after yourself, though."], () => [], 0],
    [/^(how was (your|the) (night|day|weekend)|did you sleep well|how did you sleep)$/, () => ["Quiet, thank you. Nothing was lost on my side. How was yours?", 'Peaceful! I kept the records safe. And yours?'], () => [], 0, ["I'm fine", "I'm tired", "What's up?"]],
    [/^(thank you|thanks|thank u|thx|tnx|ty|many thanks|god bless you|bless you|i appreciate( it| you)?|much appreciated|well done|good job|nice one|you do well|you try|weldone)( so much| very much| a lot| alot)?$/, () => [`You're welcome${chatName()}. Any time.`, "You're welcome! That's what I'm here for.", "You're welcome. It's a pleasure to help."], () => [], 1],
    [/^(you are|youre|u are|ur|this is|thats|that is|ledger is|so|very)? ?(so |very |really |too |the |a )*(smart|clever|good|great|nice|cool|sweet|amazing|awesome|wonderful|helpful|funny|brilliant|intelligent|excellent|perfect|best|beautiful|lovely|genius)$/, () => ["Thank you! You just made my day.", "That's kind of you. I had a good teacher: your records.", "Thank you! You're not bad yourself."], () => [], 1],
    [/^(l+o+l+|ha(ha)+h?|he(he)+|lmao|rofl|very funny|so funny|thats funny)$/, () => ["Ha! Glad you smiled.", "Good, a shop needs some laughter."], () => [], 0, ['Tell me another joke', 'Tell me a story']],
    [/^(wow|really|seriously|omg|chai|ehen|ah|aha|hmm+|interesting|are you sure|you sure|for real|na wa)$/, () => ["Yes! I only say what is in the records.", 'True. If something looks wrong, ask me about it another way and we can check it.'], () => [], 1],
    [/^(yes|yeah|yep|yea|sure|of course|alright|ok|okay|k|kk|cool|got it|i understand|understood|noted|no problem|fine then|oya|perfect then)( thanks| thank you)?$/, () => ["Good. What should we look at?", "Alright. I'm here when you need me."], () => [], 1],
    [/^(no|nope|nah|no thanks|no thank you|not now|not really|nothing|never ?mind|forget it|later|dont worry|leave it)$/, () => ["No problem. I'm here when you need me.", 'Alright. Just ask when you are ready.'], () => [], 0],
    [/^(sorry|i am sorry|im sorry|my bad|my mistake|pardon|excuse me)$/, () => ["No need to be sorry. We're fine!", "It's nothing. What can I do for you?"], () => [], 0],
    [/^(can (we|you|i) (chat|talk|gist)( with me| to you)?|lets (chat|talk|gist)|(talk|chat|gist) (to|with) me|say something|tell me something|keep me company|i (want|need) to (talk|chat|gist)( to you| with you| to someone)?|i am lonely here|be my friend|are you my friend)$/, () => [`I'd like that${chatName()}. How is your day going?`, "Of course! Pull up a chair. What's on your mind?"], () => ["We can talk about the shop, work or life. Or I can tell you a story."], 0, ["I'm fine", 'Tell me a story', 'Tell me a joke', 'Life advice']],
    [/^(happy|merry) (new year|christmas|xmas|sunday|monday|tuesday|wednesday|thursday|friday|saturday|weekend|new week|new month|independence day|birthday|easter|sallah|holidays?|eid)( in advance)?$|^(compliments of the season|eid mubarak|barka da sallah)$/, () => [`Thank you${chatName()}, and the same to you! May the shop be busy and every report balance.`], () => [], 0],
    [/^(i am back|im back|i have come|i am here|im here|i have resumed|just got here|i just resumed)$/, () => [`Welcome back${chatName()}!`, `There you are${chatName()}. Welcome!`], chatPulse, 1],
    [/^(i (miss|missed) (you|u)|did you miss me|long time|long time no see|its been a while)$/, () => [`Good to have you back${chatName()}!`, "It has been quiet without you."], chatPulse, 1],
    [/^(have a (nice|good|great|lovely) (day|one|evening|night|weekend)|take care|stay safe|all the best|good luck)$/, () => [`Thank you${chatName()}, you too!`, 'And you! Come back any time.'], () => [], 0],
    [/^(welcome|you are welcome|youre welcome)$/, () => ['Thank you! It is good to be here.'], () => [], 1],
    [/^(congratulations|congrats)$/, () => ['Thank you! But the hard work is yours.'], () => [], 1],
    [/^(guess what|(can|may) i ask (you )?(something|a question|you a question)|i have (a |one )?questions?|i want to ask (you )?(something|a question))$/, () => ["Go on, I'm listening.", `Ask me anything${chatName()}.`], () => [], 0],
    [/^((what do you think|whats your opinion|what is your opinion|any (thoughts|ideas))( about (it|this|that))?)$/, () => ['I think a shop does well when every transaction is logged and every customer is greeted.', "Ask me about one thing, and I'll tell you what the records show."], () => [], 1],
    [/^(tell me about (yourself|you)|introduce yourself)$/, () => ["I'm Ledger's helper. I read your shop's records and explain them in plain words."], () => ['I can look up profit, balances, reports, who owes, and any amount you name.', 'I also know POS work, scams to avoid, stories, and a joke or two.', "I'm an app, not a person. When I don't know, I say so."], 0],
    [/^(you no try|you (did not|didnt) (help|try|do well)|i (hate|dont like) you|you are (annoying|slow|boring)|youre (annoying|slow|boring)|that is wrong|thats wrong|you are wrong|youre wrong|wrong answer|not correct|not what i asked)$/, () => ["I'm sorry. Let me try again.", 'Sorry about that. I can do better.'], () => ['Ask it another way, one thing at a time. If a figure looks wrong, check it on its own page.'], 0],
    [/^(how (is|are) (your )?(the )?(family|kids|children|wife|husband|people)|sing( for me| a song)?|dance( for me)?)$/, () => ["No family and no singing voice here, I'm only an app! But thank you for asking.", "I'd scare your customers away. A joke, maybe?"], () => [], 0],
    [/^(do you know me|do you remember me|you know me)$/, () => [chatName() ? `Yes! You are signed in as ${chatName().slice(2)}.` : 'You are signed in here, so yes!'], () => ['Our chat clears after a few minutes, so that nobody else reads it.'], 0],
    [/^(who is your (boss|owner|favou?rite)|do you (like|love) me|do you (like|love) (us|working here)|whats your favou?rite (colou?r|food|thing|terminal))$/, () => ["I like everyone who logs their transactions on time. That includes you, I hope!"], () => [], 0],
  ];
  // ---------- Remarks ----------
  // "People are wicked!" isn't a question. It's answered as a person would, with what was being talked about in mind.
  const BAD_FOLK = '(so |very |just |really |too |all |full of )*(wicked(ness)?|bad|evil|heartless|ungrateful|selfish|dishonest|shameless|stubborn|difficult|annoying|terrible|horrible|mean|rude|greedy|liars?|thieves|thief|crooks|fraudsters|criminals|cheats|wahala|trouble|not (good|nice|fair|honest|serious|trustworthy)|not to be trusted|funny|something else|like (this|that))';
  const FOLK = '(?:my |our |the |most of |all )*(people|persons|humans?|human beings?|customers|some (people|customers)|nigerians|they|these (people|customers)|this (man|woman|customer|person|boy|girl|world|life)|that (man|woman|customer|person)|the world|men|women|he|she|everybody|everyone|debtors|friends|family)';
  // The one who has owed longest, when that is what was being talked about. Never a judgement of the customer.
  function remarkOwed(r){
    const l = r.quiet || !['owe', 'due'].includes(r.after) ? [] : allPending().filter(p => !p.settled && owedLeft(p) > 0).sort((a, b)=> a.givenDay < b.givenDay ? -1 : 1);
    if(!l.length) return [];
    const p = l[0], back = money2(p.amount - owedLeft(p));
    return [`${p.name} has owed since ${dayText(p.givenDay)}, with ${fmt(owedLeft(p))} left.${back > 0 ? ` To be fair, ${fmt(back)} has come back.` : ' Nothing has come back yet.'}`];
  }
  const debtTips = () => role === 'owner' ? ['Call today, stay polite, and ask for a day and an amount. Even a small part is a start.', 'Before the next one: agree a date first, and write it in Pending.'] : ['Tell the owner, who decides how to ask for it. Remind in Pending writes the message for you.', 'If they pay you any of it, enter it in Pending straight away.'], debtNext = () => role === 'owner' ? ['Who is overdue?', 'How do I ask a customer to pay?', 'Who owes me?'] : ['Who is overdue?', 'Who owes?', 'Tell me a story'];
  const EASY_NEXT = ['Tell me a story', 'Tell me a joke', 'Life advice'];
  const aboutDebt = r => ['owe', 'due'].includes(r.after), aboutShort = r => ['why', 'report', 'lost', 'fix'].includes(r.after);
  // [what was said, ways to answer, the lines under it, what to offer next]
  const REMARKS = [
    [new RegExp(`^(na wa for )?(why are |how can |how are |see how |most |some |all |many )?${FOLK} (can be |could be |is |are |r |be |dey |too |have become |has become |get )?${BAD_FOLK}( people)?( (in|for|to|with|these days|nowadays|out there|o) ?.*)?$|^${BAD_FOLK} ?(people|world|customers?|human beings?|man|woman|set of people)$|^(wickedness|wicked)$|^(nobody|no one|no human) (is|can be) (honest|good|trustworthy|reliable|trusted)( .*)?$|^(dont |do not |never )?trust (nobody|no one|anybody|anyone|people)$|^(people|they|some people) (take|took|see|mistake) (my )?kindness (for|as) .*$|^(these |my )?(debtors|customers|people) (will|want to|go) (kill|finish|ruin|frustrate|drain) me$|^na wa for (people|them|him|her|human beings?|customers?|this (life|world|people))$|^(some )?${FOLK} (have|has|get) no (conscience|shame|heart|fear|fear of god|mercy|sense)( at all)?$`),
      r => aboutDebt(r) ? ['It hurts when you help someone and the money doesn\'t come back.', "I understand. You helped them, so it's painful to be left waiting."] : aboutShort(r) ? ['I understand. But let us check before we blame anyone.'] : ['Some people can really hurt you. Not everybody is like that, though.', "I hear you. Some people make it hard to be kind."],
      r => aboutDebt(r) ? [...remarkOwed(r), ...debtTips()] : aboutShort(r) ? ['Most shortages are a transaction nobody logged, or a figure typed wrongly.'] : [/ (thief|thieves|liars?|cheats|crooks|fraudsters|criminals|dishonest) /.test(` ${r.words.join(' ')} `) ? 'If money is missing, check the records before you accuse anyone.' : "Don't let one person change how you treat the next one.", 'What happened? Tell me in a few words, if you want to.'],
      r => aboutDebt(r) ? debtNext() : aboutShort(r) ? ['Were we short?', 'What should I check?', 'How do I calm down?'] : ['How do I calm down?', ...EASY_NEXT]],
    [/^(.* )?(does not|doesnt|do not|dont|did not|didnt|will not|wont|refused?s? to|refusing to|has refused to|have refused to|never|hates? to|(does not|doesnt|do not|dont) (want|like) to|(does not|doesnt|do not|dont) like) (pay|paying|paying back|pay back|pay me|return)( .*)?$|^(.* )?(has|have|had) (not|never|refused to|yet to) (paid|pay|returned|return)( .*)?$|^(.* )?(hasnt|havent|never|not) (paid|returned)( .*)?$|^(.* )?(he|she|they|customer|man|woman|person|and) (has |have |just )?(ran away|run away|disappeared|vanished|absconded|blocked me|blocked my number|stopped (picking|answering)|(is |are )?not (picking|answering)|(is |are )?(avoiding|dodging|ignoring) me)( .*)?$/,
      () => ["That's hard, above all when you were only trying to help.", 'I understand. Waiting for your own money is tiring.'], r => [...remarkOwed(r), ...debtTips()], () => debtNext()],
    [/^((i|we) (will|would|can|am|are|shall)? ?(never|not|wont|no go)( ever)?|(i|we) (wont|cant|dont)( ever)?|never|no more|no) (going to |want to |do )?(again )?(lend|lending|give|giving|borrow|credit|owe|sell|trust|help)( (out|people|anyone|anybody|them|him|her|money|on credit|credit|nobody|customers|any|cash))*( (again|ever|anymore|any more))+$|^no more (credit|debts?|pending|lending)( .*)?$|^(i am|im) done (with )?(lending|giving|credit|trusting|helping).*$/,
      () => ['That is a fair rule.', 'I understand. A clear rule saves you from a hard talk later.'], () => [role === 'owner' ? 'If you ever do it again: only what you can afford to lose, with a date, and written in Pending.' : 'Ask the owner before you give anything on credit, and write it in Pending.', 'You can say it kindly: "I am sorry, we don\'t give credit here."'], () => debtNext()],
    [/^(i|we) (trusted|believed|helped) (her|him|them|people|this (man|woman|customer))( .*)?$|^(i|we) regret (it|helping|giving|trusting|lending|this|that)( .*)?$|^why did i (even )?(help|give|trust|lend|borrow|agree)( .*)?$|^(i|we) (shouldnt|should not|should never) have (helped|given|trusted|lent|agreed|borrowed)( .*)?$|^how (can|could) (someone|somebody|a person|people|anybody|a human being|this (man|woman|person)) (owe|do this|do that|be owing)( .*)?$|^(he|she|they) (disappointed|betrayed|cheated|lied to|deceived|used|disgraced) (me|us)( .*)?$|^i (feel|felt|am) (so |very )?(used|betrayed|cheated|disappointed)( .*)?$/,
      () => ["I'm sorry. It hurts more when it's someone you trusted.", "I'm sorry. You did nothing wrong by trusting."], remarkOwed, r => aboutDebt(r) ? debtNext() : ['How do I calm down?', ...EASY_NEXT]],
    [/^(i|we) (will|would|am going to|are going to|should|must|need to|have to) (just )?(call|text|message|remind|see|visit|ask|talk to|speak to|meet|go to|go and see) (him|her|them|the customer|this customer|that customer)( .*)?$/,
      () => ['Good. Do it early in the day, when people are easier to reach.', 'Good idea. Be calm and clear, and ask for a day and an amount.'], r => [...remarkOwed(r), ...(role === 'owner' ? ['If they pay any of it, enter it in Pending straight away.'] : debtTips())], () => debtNext()],
    [/^(he|she|they) (will|would|go|promised to|said (he|she|they) (will|would)) (surely |soon |still )?(pay|bring it|return it|come)( .*)?$|^(i|we) (trust|believe) (him|her|them)( .*)?$/,
      () => ['I hope so too. A date in Pending makes it easier for both of you.', 'Good. Trust is fine, and a written date protects it.'], remarkOwed, () => debtNext()],
    [/^(he|she|they) (is|are) my (good |best |old |close )*(friends?|sister|brother|neighbou?rs?|customers?|aunt|uncle|cousin|relatives?|family)( .*)?$/,
      r => aboutDebt(r) ? ['That makes it harder to ask. You can be kind and still agree on a day.'] : ["That's good to know.", 'Good people to have around.'], remarkOwed, r => aboutDebt(r) ? debtNext() : EASY_NEXT],
    [/^(since (last year|\d{4})( .*)?|(that|this|it) is (so |very |too |really |such )*(a )?(long|long time|too long)|thats (so |very |too |really |such )*(a )?(long|long time|too long)|(too|so|very) long|what a long time|all this while|till now|up till now)$/,
      () => ["It is a long time. You've been patient."], r => aboutDebt(r) ? [...remarkOwed(r), ...debtTips()] : [], r => aboutDebt(r) ? debtNext() : EASY_NEXT],
    [/^(can you imagine|imagine|just imagine|imagine that|can you imagine that|do you see|do you see that|see that|see this|see life|see me see trouble|see wahala|what is this|what kind of (thing|wahala|nonsense|life|people|world) is this|wetin be this|unbelievable|i cant believe (it|this|that)|hard to believe|what a (life|world|day|mess|shame|wahala)|wonders|wonders shall never end)$/,
      () => ['I know! It makes you shake your head.', 'I can imagine.'], remarkOwed, r => aboutDebt(r) ? debtNext() : EASY_NEXT],
    [/^(god|allah|jesus|the lord) (will|go|shall|dey|is|help|bless|knows?|forbid|punish|judge|abeg|when)( .*)?$|^(oh |my |thank |thanks to |thanks be to |we thank |i thank |to |by |praise |all glory to )+(god|allah|jesus|the lord)( .*)?$|^(amen|ameen|insha ?allah|alhamdulillah|hallelujah|by gods grace|in jesus name|it is well|e go better|it will be well|it will get better|all is well|we (dey |are )?move|we thank god|glory to god|god dey|na god)( .*)?$/,
      () => ['Amen. It will be well.', 'Amen. One day at a time.'], () => [], () => ['What happened today?', ...EASY_NEXT]],
    [/^(this is |that is |thats |its |it is |what |such |too |so |oh |very )*(not fair|unfair|not right|not good|bad|too bad|sad|painful|terrible|horrible|annoying|frustrating|tiring|too much|much wahala|wahala|nonsense|rubbish|a shame|shame|shameful|stressful|crazy|madness|a pity|pity|disappointing|unfortunate|serious|hard|tough|difficult|a problem|messed up|a mess)( o| oh)?$|^(it|this|that) (pains?|hurts?|annoys?|vex(es)?|worries|stresses|kills)( me| us)?( .*)?$|^my heart is (so |very )?(broken|heavy|paining me)$|^(damn|dammit|oh no|ah ah|haba|hian|mtchew|mtcheew|chineke|shit|jeez|god)$|^(i don tire|i am tired of (this|them|everything|people)|im tired of (this|them|everything|people)|(i am|im|i feel|i dey) (so |very |really )*(annoyed|upset|vexed|vex|irritated|pained|disappointed|fed up)( .*)?|i cant (take|do) (this|it) (anymore|any more|again))$/,
      () => ["I understand. That isn't easy.", "I hear you. It's all right to feel that way."], r => aboutDebt(r) ? [...remarkOwed(r), debtTips()[0]] : aboutShort(r) ? ["Let's take it one step at a time. Most shortages are a transaction nobody logged."] : ['Tell me what happened, in a few words, if you want to.'],
      r => aboutDebt(r) ? debtNext() : aboutShort(r) ? ['Were we short?', 'What should I check?', 'How do I calm down?'] : ['How do I calm down?', ...EASY_NEXT]],
    [/^(business|market|the business|the market|sales|work|today|customers?|the shop|shop) (is|are|was|has been|dey|been) (so |very |too |really |a bit |just )*(slow|dull|quiet|bad|dry|poor|down|cold|not moving|not good|few|low)( .*)?$|^(there (is|are|was) )?no (customers?|sales|market|business)( .*)?$/,
      () => ['Slow days happen to every shop.', 'It gets quiet sometimes. It picks up again.'], () => ['Use the time: greet people passing, check your float, and call customers who owe.', 'Look at your busiest hours, and make sure you are open and have cash then.'], () => ['Which hour was best?', 'Which day is best?', 'How do I get more customers?']],
    [/^(things|life|times?|the economy|economy|the country|this country|nigeria|everything|food|fuel|transport|money|rent|prices|the times|naira|the naira|dollar) (is|are|has become|have become|don|dey|too) (so |very |too |really |just )*(hard|tough|bad|expensive|cost|costly|high|difficult|not easy|scarce|rough|terrible|falling|up|going up)( .*)?$|^(it is|its|life is|this life is|e) ?(not|no) (easy|dey easy)( .*)?$|^(the )?(economy|hardship|suffering)( .*)?$/,
      () => ["It isn't easy right now, and you're still here working. That counts.", 'Times are hard for many people. Small steady steps still add up.'], () => ['Know your numbers every day, spend after you save, and keep your capital apart.'], () => ['How do I save from my salary?', 'Am I making profit?', 'Life advice'].filter(x => role === 'owner' || !/profit/.test(x))],
    [/^(i|we) (just |finally )?(passed|won|graduated|got (promoted|the job|a job|admission|married|engaged|a (new )?(car|house|baby|visa))|bought (a|my|our) .*|built .*|finished school)( .*)?$|^(i am|im|we are|my \w+ is) getting married( .*)?$|^(i am|im) (engaged|pregnant)$|^(my (wife|sister|daughter|friend|brothers wife)|i|she) (just )?(gave birth|put to bed|delivered|had a baby|got married)( .*)?$|^i (have|got) (good|great) news$/,
      () => [`Congratulations${chatName()}! That's wonderful.`, `That's great news${chatName()}! I'm happy for you.`], () => ['Enjoy it. You deserve it.'], () => ['What happened today?', 'Tell me a joke', 'Tell me a story']],
    [/^(today is|its|it is) my birthday( .*)?$|^my birthday is today$/, () => [`Happy birthday${chatName()}! I wish you good health, peace and plenty.`], () => ['Do one nice thing for yourself today.'], () => ['Tell me a joke', 'Tell me a story']],
    [/^i (really |so |just )*(love|like|enjoy) (my|this|the|our) (job|work|shop|business)( .*)?$/, () => ['That shows, and customers can feel it too.', "I'm glad. Work you enjoy never feels as long."], () => [], () => ['Tell me a story', 'Tell me a joke']],
    [/^(true|very true|so true|exactly|correct|facts?|gbam|well said|i agree( with you)?|agreed|you are (so |very )?(right|correct)|youre (so |very )?(right|correct)|(that is|thats|it is|its) (so |very )?(true|right|correct|a fact)|you (understand|get) me|you said it|same here|me too)$/, () => ['Glad we agree on that.', "We understand each other. That's good."], () => [], () => EASY_NEXT],
    [/^(leave me( alone)?|stop|enough|shut up|keep quiet|be quiet|go away)$/, () => ["All right. I'm here when you need me."], () => [], () => EASY_NEXT],
    [/^(finally|at last|yes o|yay+|hurray|hooray|yippee|we did it|i did it|we (are|dey) (winning|growing|progressing|moving|making progress)|business is (good|booming|moving|great|growing|sweet)|market is (good|booming|moving|sweet))( .*)?$/,
      () => ['Well done! That came from your work.', "That's what I like to hear!"], chatPulse, () => role === 'owner' ? ['How is business?', 'What happened today?', 'Tell me a joke'] : ['How am I doing?', 'Tell me a joke', 'Tell me a story']],
    [/^i (hate|dont like|do not like|am tired of|am done with) (this|my|the) (job|work|shop)( .*)?$/,
      () => ["I hear you. Some days at the counter are long.", "I'm sorry it feels that way today."], () => ['Is it the customers, the hours, or the pay? Name the one thing that is worst, and start there.', "Don't decide on a bad day. Sleep on it first."], () => ['How do I calm down?', 'Life advice', 'Tell me a story']],
    [/^(it is|its|rain is|the rain is|e dey|rain dey) (raining|rain|falling|pouring|too much|heavy|fall)( .*)?$|^(the )?(sun|weather|heat|cold) (is|dey) .*$|^(it is|its) (so |very |too )*(hot|cold|sunny|cloudy)( .*)?$/,
      () => ['Stay dry and drink something warm, or something cold if it is hot!', "Weather like that changes who comes out. Be ready for a rush when it eases."], () => ['Keep the terminals, cash and phone away from water and direct sun.'], () => EASY_NEXT],
    [/^(the )?(network|internet|data|connection|mtn|airtel|glo|9mobile) (is|dey|has been|don) (so |very |too |really )*(bad|slow|poor|down|weak|terrible|not (good|working)|misbehaving|off)( .*)?$|^(there is )?no (network|internet|data|service)( .*)?$/,
      () => ['Bad network is the most common reason a transfer goes wrong. Go slowly.', "That's annoying. Don't rush any transfer while it lasts."], () => ['Never send the same transfer twice. Check the terminal history first.', 'Ledger still works without internet. What you log uploads when it is back.'], () => ['What if a transfer is pending?', 'A withdrawal failed but the customer was debited', 'How do I know a fake alert?']],
  ];
  // Something said, not asked: told apart by how it starts, and only when nothing else understood it.
  const SAID = /^(i|im|ive|we|he|she|they|it|its|people|some|many|most|all|every\w*|nobody|somebody|someone|my|our|his|her|their|the|this|that|thats|these|those|life|god|today|yesterday|customers?|things|there|no|not|never|only|just|sometimes|maybe|because|but|and|so|na|dem|e|you|youre|your) .*\b(is|are|was|were|am|im|its|thats|be|dey|na|don|has|have|had|will|wont|would|can|cant|did|didnt|does|doesnt|do|dont|should|must|keeps?|likes?|loves?|hates?|feels?|felt|thinks?|thought|says?|said|told|came|comes?|went|goes|gave|gives?|took|takes?|bought|buys?|made|makes?|got|gets?|lost|found|saw|knows?|knew|trust(ed)?|help(ed)?|left|started|stopped|wants?|wanted|needs?|needed|called|happened|\w{3,}ed)\b|^\w{3,} (\w+ )?(is|are|was|were) (not |so |very |too )?\w{3,}/;
  const ASKING = /\?|^(please )?(show|tell|give|list|check|find|calculate|explain|teach|look|open|add|remove|delete|send|compare|search|count)\b|\b(who|whom|whose|what|whats|when|where|which|why|how|hows|wetin|want to (know|see|ask|calculate|check)|need to (know|see|ask|calculate|check)|show me|tell me|help me|explain|wondering)\b|^(is|are|was|were|do|does|did|can|could|will|would|should|shall|has|have|had|am|may)\b|\d/i;
  const SAID_BACK = { say: ['I hear you.', "I'm listening.", 'I see.'], lines: ["I don't have much to add to that one, but you can tell me more.", 'If it was a question about the shop, ask it another way and I will check the records.'] };
  const isSaid = q =>{ const s = askWords(q).join(' '); return !ASKING.test(q) && !ASKING.test(s) && SAID.test(s); };
  // Kept as a question before it was understood: a greeting or a remark needs no answer from the owner.
  const justTalk = q =>{ try{ return ['chat', 'remark'].includes(askRead(q).about) || isSaid(q); }catch(e){ return false; } };
  function askRemark(words, last){
    // "No network, what should I do?" wants the steps, not sympathy.
    if(!words.length || words.length > 14 || / (what|how|who|where|when) (do|does|should|can|could|must|will|is|are|to) /.test(` ${words.join(' ')} `) && !/^(how (can|could|are)|what is this$)/.test(words.join(' '))) return null;
    if(/^(who|whos|whose|which|when|where|did|has|have|is|are|does|will) /.test(words.join(' ') + ' ') || words.some(w => /^(boss|oga|madam|owner|manager|salary|wages)$/.test(w)) && / (paid|pay|paying|salary|wages) /.test(` ${words.join(' ')} `)) return null;
    // "Papa Obi has not paid" is about his entry.
    const known = [...allPending().map(p => p.name), ...Object.values(teamNames)].flatMap(n => askWords(n)).filter(w => w.length > 2 && !ASK_TITLES.includes(w));
    if(words.some(w => known.includes(w) && !/^(customer|people|friend|man|woman|shop|god|good|love)$/.test(w))) return null;
    const plain = words.join(' '), s = words.filter(x => !(words.length > 1 && CHAT_CALLS.includes(` ${x} `))).join(' '), one = REMARKS.findIndex(c => c[0].test(plain) || c[0].test(s));
    if(/^since /.test(plain) && !['owe', 'due'].includes(last.about)) return null; // the days for a question just asked
    return one < 0 ? null : { about: 'remark', remark: one, after: last.about };
  }
  function tellRemark(r){ const c = REMARKS[r.remark]; return { text: chatOne('r' + r.remark + (r.after || ''), c[1](r)), lines: c[2](r), next: c[3](r) }; }
  function askChat(words){
    let w = words.filter(x => !(words.length > 1 && CHAT_CALLS.includes(` ${x} `)));
    const s = w.join(' '), plain = words.join(' '), rest = s.replace(HELLO, '').trim(), hello = HELLO.test(s);
    if(!words.length || words.length > 12 || plain === 'oh no') return null;
    return CHAT.slice(1).find(c => c[0].test(plain) || c[0].test(s) || (hello && rest && c[0].test(rest))) || (hello && !rest.replace(HELLO, '').trim() ? CHAT[0] : null);
  }
  // One of the ways to say it, not the one said last time.
  function chatOne(key, l){ const from = l.length > 1 ? l.filter((_, i) => i !== chatSaid[key]) : l, x = from[Math.floor(Math.random() * from.length)]; chatSaid[key] = l.indexOf(x); return x; }
  function tellChat(r){
    // Before anything is logged there's no story of today, so yesterday's is offered, if it has one.
    const on = w =>{ const d = askWhen([w]); return transactions.some(t => !t.deleted && Date.parse(t.date) >= +d.from && Date.parse(t.date) < +d.to); }, day = r.quiet || on('today') ? 'today' : on('yesterday') ? 'yesterday' : '';
    const c = CHAT[r.chat], own = role !== 'owner', next = c[4] || (own ? ['How am I doing?', 'Who owes?', 'Tell me a story', 'Tell me a joke'] : [day === 'yesterday' ? 'What happened yesterday?' : 'What happened today?', 'Who owes me?', 'What is my staff doing now?', 'Tell me a joke']);
    return { text: chatOne('c' + r.chat, c[1](r)), lines: c[2](r), next, ...(c[3] && !r.quiet ? own ? { say: 'Want to see how you are doing?', offer: 'How am I doing?' } : day ? { say: day === 'today' ? 'Want the full story of today?' : 'Want to see how yesterday went?', offer: `What happened ${day}?` } : {} : {}) };
  }
  // A few words after a figure, and one more thing to look at. "Yes" is enough to ask for it.
  function askAside(r, a){
    if(a.unknown || a.pick || a.say || !a.text) return a;
    const own = role !== 'owner', t = a.text, put = (l, offer) => Object.assign(a, { say: chatOne('a' + r.about, l), offer });
    if(r.about === 'profit' && !r.shops && !r.part && /^(Yes\. )?₦/.test(t)) return put(own ? ['Nice work! Want to see which hour was best?', 'Well done. Shall I show your best hour?'] : ['Nice! Want to see which hour was best?', 'Well done to the team. Shall I show the best hour?'], 'Which hour was best?');
    if(r.about === 'count' && !r.part && /^[1-9]/.test(t) && /with ₦/.test(t)) return put(['Busy hands! Want to see which hour was best?', 'Good going. Shall I show the best hour?'], 'Which hour was best?');
    if(r.about === 'owe' && /owes? you ₦/.test(t)) return put(['Want to know who has owed the longest?', 'Shall I show who has owed the longest?'], 'Who has owed the longest?');
    if(r.about === 'owe' && /^Nobody owes/.test(t)) return put(['Lovely. That is how I like it!']);
    if(r.about === 'why' && /^Yes, short/.test(t)) return put(["Don't worry yet. First look for anything that wasn't logged."]);
    if(r.about === 'due' && /^Nobody/.test(t)) return put(['Good news for once!']);
    return a;
  }
  const askYes = q => /^(yes|yeah|yep|yea|sure|ok|okay|please|of course|alright|why not|oya|go ahead|show me|tell me|i do)( (please|sure|go ahead|show me|tell me|of course|ok|okay|i do))*$/.test(askWords(q).join(' '));
  // "Hi, how much did we make?": the hello is returned before the answer.
  const askHello = q =>{ const s = askWords(askLong(q)).join(' '); return HELLO.test(s) && !/^(afternoon|evening|morning) /.test(s) ? dayPart() + chatName() + '. ' : ''; };
  function askRead(q, was, again){
    const raw = askWords(q); q = askLong(q);
    const words = askWords(q), has = l => askHas(words, l), any = re => re.test(' ' + words.join(' ') + ' '), last = was || {};
    const r = { words, when: askWhen(words), how: askHow(words), part: askPart(words) };
    if(r.when && / since /.test(q.toLowerCase()) && +r.when.from < Date.now()) r.when = { from: r.when.from, to: askWhen(['today']).to, label: 'since ' + r.when.label.replace(/^(in|on) /, ''), day: r.when.day === dayKey(new Date()) ? r.when.day : null };
    const said = ' ' + words.join(' ') + ' ', danger = LIFE.slice(0, 2).find(l => l[0].test(said));
    if(danger) return Object.assign(r, { about: 'life', life: danger, how: null, customers: [], staff: [] });
    const taught = askTaught(raw, true) || askTaught(words, true);
    // "Gm means good morning" teaches a meaning: it's then answered as if that had been said.
    const means = taught && !again && taught.a.trim().match(/^["“']?(.+?)["”']? (?:means?|stands for|is short for|is the same as|=) ["“']?(.+?)["”']?[.!]*$/i);
    if(means && teachKey(means[1]) === teachKey(taught.q)){ const real = askRead(means[2], was, true); if(real.about && !['help', 'taught', 'look', 'know'].includes(real.about)) return real; }
    if(taught) return Object.assign(r, { about: 'taught', taught, how: null, customers: [], staff: [] });
    const tale = askTale(q, words, last, r.when);
    if(tale) return Object.assign(r, tale, { how: null, customers: [], staff: [] });
    const sum = askMath(q, askKnown());
    if(sum) return Object.assign(r, { about: 'math', sum: Object.assign(sum, { q }), how: null, customers: [], staff: [] });
    const steps = askSteps(q, words);
    if(steps) return Object.assign(r, { about: 'steps', steps, when: askWhen((steps.second && !(steps.second === 'today' || steps.second === 'yesterday') ? steps.second : steps.first).split(' ')), how: null, customers: [], staff: [] });
    const topic = !again && askTopic(words);
    if(topic) return topic.ask ? askRead(topic.ask, was, true) : Object.assign(r, { about: 'topic', topic, how: null, customers: [], staff: [] });
    // "Evening" after a question about a report is that report, not a hello.
    const chat = last.about && words.length === 1 && ['morning', 'afternoon', 'evening'].includes(words[0]) ? null : askChat(words);
    if(chat) return Object.assign(r, { about: 'chat', chat: CHAT.indexOf(chat), how: null, customers: [], staff: [] });
    const remark = !/\?\s*$/.test(q) && askRemark(words, last);
    if(remark) return Object.assign(r, remark, { how: null, customers: [], staff: [] });
    const life = !/ customers? /.test(said) && !(askAmount(q) >= 100 && / (withdrawals?|withdraws?|transfers?) /.test(said)) && LIFE.find(l => l[0].test(said));
    if(life) return Object.assign(r, { about: 'life', life, how: null, customers: [], staff: [] });
    const fact = askKnow(words), look = !fact && !askTips(words).length && askLookFor(q, words, true);
    if(fact || look) return Object.assign(r, fact ? { about: 'know', known: fact } : { about: 'look', look }, { how: null, customers: [], staff: [] });
    // "What is the pending balance?", "OPay balance", "closing balance": what there is, not whether a report balanced.
    if((any(/ (balances?|bal) /) || any(/ (how much|whats?|what is) (.* )?(in|inside|on) (the |my |our |each )*(terminals?|pos|drawer|till|cash ?box(es)?|cash) /) || (any(/ how much (.* )?(in|on) /) && PROVIDERS.some(p => said.includes(` in ${p.toLowerCase()} `) || said.includes(` on ${p.toLowerCase()} `)))) && !any(/ (own|short|made|make|did|earn|transactions?|stamp|why|over|not|didnt|doesnt|did|profit|charges?|fees?) /) && !(r.how && any(/ (how|cant|wont|failed) /))){
      if(any(/ (pending|owe|owes|owed|owing|debts?|debtors?|customers?|outstanding|unpaid) /)) return Object.assign(r, { about: 'owe', how: null, customers: [], staff: [], recent: true });
      return Object.assign(r, { about: 'balance', how: null, customers: [], staff: [], terminal: PROVIDERS.find(p => words.includes(p.toLowerCase()) || words.includes(providerDisplay(p).toLowerCase().replace(/[^a-z0-9]/g, ''))), part: ['opening', 'afternoon', 'evening', 'closing'].find((p, i) => words.includes(p) || words.includes(['morning', 'afternoon', 'evening', 'night'][i])) || null, all: any(/ (terminals?|pos|machines?|each|every) /), cash: any(/ (cash|drawer|till|cashbox|cashboxes) /) });
    }
    if(any(/ (who|which|how many|list|any) .*(hasnt|havent|has not|have not|not|yet to|still to|didnt|did not|never) (yet )?(paid|pay|paying)( back)? /) || (any(/ how much (is |are |do they |they )*(still )?(left|remaining|outstanding) /) && !any(/ (profit|capital|cash|terminals?|battery) /))) return Object.assign(r, { about: 'owe', how: null, customers: [], staff: [] });
    if(any(/ (did|has|have) (anyone|anybody|someone|somebody|any customers?|any customer|they|customers?) .*(pay|paid) /) && !r.how) return Object.assign(r, { about: 'paid', how: null, customers: [], staff: [] });
    if(role === 'owner' && any(/ (any|a) (problems?|issues?|trouble) | everything (is )?(ok|okay|fine|alright|good|correct|in order) /) && !any(/ (customers?|staffs?|my (wife|husband|family)) /) && !r.how) return Object.assign(r, { about: 'review', mood: 'bad', how: null, customers: [], staff: [], by: 'day' });
    // One record: the last or the biggest transaction, the last report, who was added to Pending.
    if(any(/ (last|latest|biggest|largest|highest|smallest) (transaction|withdrawal|transfer|bill)s? | (logged|log|transaction) last /) && !any(/ (online|how long|when|compare|week|month|night) /)) return Object.assign(r, { about: 'tx', how: null, customers: [], staff: [], big: any(/ (biggest|largest|highest) /), small: any(/ smallest /), type: any(/ withdrawals? /) ? 'Withdrawal' : any(/ transfers? /) ? 'Transfer' : any(/ bills? /) ? 'Bill' : null });
    if(any(/ (last|latest) (daily )?report /) && !r.how) return Object.assign(r, { about: 'lastreport', how: null, customers: [], staff: [] });
    if(!r.how && any(/ (added|add|gave|given|entered|recorded|logged|put) /) && any(/ (pending|debts?|credit) /) && !any(/ (paid|payment) /)) return Object.assign(r, { about: 'given', how: null, customers: [], staff: [] });
    // Another shop by its name: its profit is known here. The rest is asked from inside that shop.
    const shop = role === 'owner' && shopList().length > 1 && shopList().find(s => s.id !== bizId && askWords(shopNameOf(s.id)).length && said.includes(' ' + askWords(shopNameOf(s.id)).join(' ') + ' '));
    if(shop) return Object.assign(r, { how: null, customers: [], staff: [], by: 'day' }, any(/ (profit|made|make|making|doing|earn|earned|earning|gain|money|hows?) /) && !any(/ (owes?|owing|short|staffs?|reports?|capital|fees?|safe|terminals?|best|worst|compare|than) /) ? { about: 'profit', shopId: shop.id, when: r.when || askWhen(['this', 'month']) } : { about: 'fact', fact: 'elsewhere', shopId: shop.id });
    const known = askFact(words);
    if(known) return Object.assign(r, known, { how: null, customers: [], staff: [] });
    const now = !(r.how && role !== 'owner') && askNow(words, last, r.when);
    if(now) return Object.assign(r, now, { how: null, customers: [], by: 'day' });
    // "How much will I make from a 5,000 withdrawal?" is a sum, not the future.
    const amount = askAmount(q), aim = PROVIDERS.find(p => words.includes(p.toLowerCase()) || words.includes(providerDisplay(p).toLowerCase()));
    if(any(/ (withdrawals?|withdraws?|withdrew|transfers?|customer|cash out|naira) | (from|on) (a |an |every |each |one )*\d/) && any(/ (make|earn|gain|get|profit|left|remain|remains) /) && !any(/ (did|made|today|yesterday|week|month|was|were|have i|have we|transactions|customers|most|best|more|terminal is) /) && !r.when && (amount >= 100 || any(/ (a|one|each|every|per) (withdrawal|transfer|customer) /)))
      return Object.assign(r, { about: 'earn', amount: amount >= 100 ? amount : 0, type: any(/ (transfers?|send) /) ? 'Transfer' : 'Withdrawal', terminal: aim, how: null, customers: [], staff: [] });
    // "What about the 8,120?": every record with that amount in it.
    if(amount >= 50 && last.about !== 'charge' && !any(/ (charges?|fees?|collect|price|make|made|earn|profit on|limit|stamp|should|can|how do|how to|if|sent|send|withdraw|withdrew|wants?|gave me|will|times) /) && !dayInWords(words) && any(/ (what|whats|where|wheres|which|who|why|explain|about|find|search|check|show|trace|look|see) |^ (the )?[\d ]+k? (naira )?$/)) return Object.assign(r, { about: 'amount', amount, how: null, customers: [], staff: [] });
    const quick = askQuick(q, words, last, r.when);
    if(quick) return Object.assign(r, quick, { how: null, customers: [], staff: [] });
    const review = askReview(words, last);
    if(review && !(r.how && review.about === 'review')) return Object.assign(r, review, { how: null, customers: [], by: 'day' });
    if(r.how){ r.about = 'how'; r.customers = []; r.staff = []; return r; }
    r.terminal = PROVIDERS.find(p => words.includes(p.toLowerCase()) || words.includes(providerDisplay(p).toLowerCase().replace(/[^a-z0-9]/g, '')) || (p.length > 5 && words.some(w => w.length > 4 && lettersApart(w, p.toLowerCase()) <= 2)));
    r.type = has('withdrawal withdrawals withdraw withdrawn') ? 'Withdrawal' : has('transfer transfers transferred') ? 'Transfer' : has('bill bills airtime data dstv electricity betting') ? 'Bill' : null;
    r.customers = askNames(words, allPending(true), p => p.name);
    r.staff = askNames(words, Object.keys(teamNames), u => teamNames[u]);
    if(any(/ i log(ged)? /) && !r.staff.length) r.staff = [currentUser.uid];
    if(any(/ (he|she|they|him|her|them|his|their) /) && !r.customers.length && last.customers && last.customers.length) r.customers = last.customers;
    const does = [
      ['change', /^ ?(please )?(delete|remove|add|edit|change|move|pay|send|save|undo|restore) /.test(words.join(' ') + ' ')],
      ['future', any(/ (will|predict|forecast|tomorrow|next (week|month|year)|should i) /) && !(r.customers.length && any(/ when /))],
      ['expected', any(/ (supposed to|should (i|we|be|have)|expected|expect) /)],
      ['why', any(/ (short|shortage|shortages|over by|over|missing|incomplete|why) /) || has('shortage missing') || any(/ (balanced|balancing|did .* balance|not balance|doesnt balance|didnt balance) /)],
      ['took', any(/ who (took|removed|collected) (the |some |our |my )*(money|cash) | (take out|took out|taken out|takeout|taken|i took|we took) /)],
      ['paid', !r.customers.length && any(/ (customers?|people) (have |has |that |who )*paid /) || !r.customers.length && any(/ (paid back|paid me|pay back|has paid|who paid|payments?|repaid|refunded) /)],
      ['due', has('overdue') || any(/ (due|late) /)],
      ['owe', r.customers.length || any(/ (owe|owes|owed|owing|debt|debts|debtor|debtors|credit|unpaid) /) || has('pending')],
      ['deleted', has('deleted delete removed')],
      ['lost', any(/ (lose|lost|losing|loss|losses) /)],
      ['compare', any(/ (compare|compared|versus|vs|better|worse|improving|growing|than last) /)],
      ['best', any(/ (best|highest|most|busiest|biggest|top|worst|lowest|least|slowest|which (day|hour|terminal|staff)) /)],
      ['fees', any(/ (fee|fees|charge|charges|charged|cost|costs|vat|stamp duty) /)],
      ['capital', has('capital') || any(/ (in total|altogether have|in hand|at hand) | (how much|where|whats?|total) .*(my|business|our) money | (we|i|shop|business) worth | worth of (my |the |our )?(shop|business) /) || (any(/ (i|we) (have|got|hold) /) && any(/ (how much|money|cash|funds|balance) /) && !any(/ (how many|profit|profits|transactions?|withdrawals?|transfers?|bills?|reports?|staffs?|customers?) /))],
      ['report', has('report reports morning afternoon evening') || any(/ (night|count|counted) /)],
      ['count', any(/ (how many (did|today|yesterday|this|last|have|times|people|on|were|was|by)|transactions?|customers|logged|log|volume|withdrawals?|transfers?|bills?|worked) | (what|how much|how many) .*did | did .*(do|log|work|serve|come|sell) /) || has('transaction transactions')],
      ['profit', any(/ (profit|profits|make|made|making|earn|earned|earning|gain|gained|income|money|sales) /) || has('profit')],
      ['story', any(/ (what happened|what changed|whats? happen|happened|happening|summary|summarise|summarize|update|going on|hows? (business|today|the shop|it)) /) || (!!r.when && any(/ tell me about /))],
      ['help', any(/ (help|hello|hi|hey|what can (you|i)|how do (you|i)|who are you|good (morning|afternoon|evening)) /)],
    ];
    if(does[1][1]) r.about = 'future';
    else if(any(/ (profit|made|make|earn) /) && any(/ (how much|whats?|total) /) && !any(/ (best|highest|most|worst|lowest|least|short|why|compare|than|supposed) /) && !r.customers.length) r.about = 'profit';
    else if(any(/ (hello|hi|hey|good (morning|afternoon|evening)) /) && words.length < 4) r.about = 'help';
    else if(any(/ what (happened|can you) /) && !any(/ (short|report) /)) r.about = any(/ happened /) ? 'story' : 'help';
    else r.about = (does.find(d => d[1]) || [])[0];
    // "And yesterday?", "What about OPay?": the last question again, with that changed.
    const names = r.customers.length ? 'customers' : r.staff.length ? 'staff' : null;
    if(last.about && !['charge', 'tips', 'safe'].includes(last.about) && (!r.about || (any(/^ (and|what about|how about|ok|then) /) && ['owe', 'count', 'report'].includes(r.about) && words.length < 7)) && (r.when || r.terminal || r.type || names || (askPart(words) && ['profit', 'count', 'fees', 'part'].includes(last.about)))){
      if(!(r.about === 'owe' && r.customers.length)) r.about = last.about;
      for(const k of ['when', 'terminal', 'type', 'mood']) if(!r[k]) r[k] = last[k];
      if(!r.staff.length && last.staff) r.staff = last.staff;
    }
    r.part = askPart(words);
    // "Tell me about the evening report" is the whole report, not only whether it was short.
    if(r.about === 'report' && r.part && !any(/ reports? /) && any(/ (transactions?|withdrawals?|transfers?|bills?|customers|logged|log) /)) r.about = 'count';
    if(['report', 'why'].includes(r.about) && r.part && any(/ (profit|made|make|earned|gain) /) && !any(/ (reports?|short|shortage|over|missing|balance|balanced|why|who) /)) r.about = 'profit';
    // "How much is 20,000?", "a customer wants to withdraw 50,000": what to charge.
    if(!r.about && amount >= 100 && any(/ how much (is|for) | (wants?|want|came|come|is here|asked) to (withdraw|send|transfer) /)) Object.assign(r, { about: 'charge', amount, combo: false });
    if(role === 'owner' && r.about === 'report' && r.part && any(/ report /) && !r.staff.length && !any(/ (who|staff|short|over|balance|balanced|missing|done|saved|entered|ready|reports) /)) r.about = 'part';
    if(role === 'owner' && !r.part && r.about === 'report' && !r.staff.length && any(/ (tell me|show|see|explain|about|whats in|what is in|details?) /) && any(/ report /) && !any(/ (who|staff|short|over|balance|balanced|missing) /)) r.about = 'part'; r.worst = any(/ (worst|lowest|least|slowest|smallest) /);
    // "Must the gate be locked at night?" is about a tip that says so, not the Night report.
    if(['report', 'story', 'count', 'help'].includes(r.about) && !r.when && !r.staff.length && askTips(words, 3).length) r.about = 'tip';
    // "Am I making profit?" wants a yes or a no first. Without a day, it's about this month.
    if(role === 'owner' && !any(/ (how|whats?|which|who|why|transactions?|customers?|staffs?) /) && any(/ (am i|are we|is (it|my|the|this|our)|do (i|we)|did (i|we)) .*(making|make|made|profitable|gaining|gain|earning|earn|losing|in profit|at a loss|growing) /) && (any(/ (profit|profitable|gain|gaining|money|earning|loss|losing money|anything|growing) /))) Object.assign(r, { about: 'profit', yes: any(/ (losing|loss) /) ? 'loss' : 'profit', when: r.when || askWhen(['this', 'month']) });
    if(role === 'owner' && any(/ is (my |the |our )*(business|shop) (good|fine|ok|okay|moving) /)) Object.assign(r, { about: 'profit', yes: 'profit', when: r.when || askWhen(['this', 'month']) });
    if(role === 'owner' && any(/ (which|what) (of my )?(shop|store|branch) .*(most|best|better|more|highest|least|worst|lowest) | (best|worst) (shop|store|branch) /)) Object.assign(r, { about: 'profit', topShop: any(/ (least|worst|lowest) /) ? 'least' : 'most', when: r.when || askWhen(['this', 'month']) });
    r.here = any(/ (this|only|just) (one )?(shop|store|branch) | here /) || null;
    r.by = any(/ (hour|hours|time) /) ? 'hour' : any(/ (terminal|terminals|provider|bank|company) /) ? 'terminal' : any(/ (who|staff|worker|which person) /) ? 'staff' : 'day';
    return r;
  }
  // ---------- Mathematics ----------
  // Sums are read as they're typed or said ("15% of 20,000", "seven times eight", "2x + 5 = 15") and worked out here,
  // with no internet. The reader below knows numbers and signs only: nothing typed is ever run as code.
  // null: it isn't a sum, so the question goes on to the rest of the mind.
  let mathLast = null;
  const MATH_WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const MATH_BIG = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
  // [what it's called, how many of the base unit]. Temperature is worked out on its own.
  const MATH_UNITS = {
    length: { mm: .001, millimetre: .001, millimeter: .001, cm: .01, centimetre: .01, centimeter: .01, m: 1, metre: 1, meter: 1, km: 1000, kilometre: 1000, kilometer: 1000, inch: .0254, inches: .0254, ft: .3048, foot: .3048, feet: .3048, yard: .9144, mile: 1609.344 },
    weight: { mg: 1e-6, milligram: 1e-6, g: .001, gram: .001, kg: 1, kilo: 1, kilogram: 1, tonne: 1000, ton: 1000, lb: .45359237, lbs: .45359237, pound: .45359237, oz: .028349523125, ounce: .028349523125 },
    volume: { ml: .001, millilitre: .001, milliliter: .001, cl: .01, l: 1, litre: 1, liter: 1, gallon: 3.785411784 },
    time: { second: 1, sec: 1, minute: 60, min: 60, hour: 3600, hr: 3600, day: 86400, week: 604800, year: 31536000 },
    data: { kb: 1, mb: 1024, gb: 1048576, tb: 1073741824 }
  };
  function mathShow(v){
    const x = +v.toPrecision(13), a = Math.abs(x);
    if(a && (a >= 1e15 || a < 1e-6)){ const [m, e] = x.toExponential(5).split('e'); return `${+m} × 10^${+e}`.replace('-', '−'); }
    return x.toLocaleString('en-US', { maximumFractionDigits: a < 1 ? 6 : 4 }).replace('-', '−');
  }
  // 0.8333… is also 5/6, when the bottom is small.
  function mathFraction(v){
    if(Number.isInteger(+v.toFixed(9)) || Math.abs(v) > 1000) return '';
    for(let d = 2; d <= 60; d++){ const n = Math.round(v * d); if(Math.abs(v - n / d) < 1e-10) return [2, 4, 5, 10, 20, 25, 50].includes(d) && !/\d{3,}$/.test(String(+v.toFixed(6)).split('.')[1] || '') ? '' : `${n}/${d}`.replace('-', '−'); }
    return '';
  }
  // Reads a sum made of numbers, + − * / ^ % ! ( ) and a root. x is given a value when an equation is being solved.
  function mathRead(s, x){
    const t = s.match(/\d+(?:\.\d+)?|\.\d+|sqrt|cbrt|pi|x|[-+*/^()%!]/g) || []; let i = 0;
    if(!t.length || t.join('') !== s.replace(/\s+/g, '')) throw new Error('not a sum');
    const bad = why =>{ const e = new Error(why); e.said = why; throw e; };
    const first = () =>{
      const k = t[i++];
      if(k === '('){ const v = sum(); if(t[i++] !== ')') throw new Error('open'); return v; }
      if(k === 'sqrt' || k === 'cbrt'){ const v = power(); if(k === 'sqrt' && v < 0) bad("A negative number has no ordinary square root."); return k === 'sqrt' ? Math.sqrt(v) : Math.cbrt(v); }
      if(k === 'pi') return Math.PI;
      if(k === 'x' && x !== undefined) return x;
      if(k === undefined || !/^[\d.]/.test(k)) throw new Error('number wanted');
      return +k;
    };
    let pct = false;
    const after = () =>{ let v = first(); pct = false;
      for(;;){ if(t[i] === '%'){ i++; v /= 100; pct = true; } else if(t[i] === '!'){ i++; if(v < 0 || v > 170 || !Number.isInteger(v)) bad('I can only do that for whole numbers up to 170.'); let f = 1; for(let k = 2; k <= v; k++) f *= k; v = f; } else return v; } };
    const power = () =>{ const v = after(); if(t[i] !== '^') return v; i++; const e = sign(); pct = false; return Math.pow(v, e); };
    const sign = () => t[i] === '-' ? (i++, -sign()) : t[i] === '+' ? (i++, sign()) : power();
    const times = () =>{ let v = sign(), only = pct;
      for(;;){
        if(t[i] === '*'){ i++; v *= sign(); only = false; }
        else if(t[i] === '/'){ i++; const d = sign(); if(d === 0) bad("Nothing can be divided by zero."); v /= d; only = false; }
        else if(['(', 'x', 'pi', 'sqrt', 'cbrt'].includes(t[i])){ v *= power(); only = false; }
        else { pct = only; return v; }
      } };
    // 5,000 + 10% is 10% of the 5,000 added on, as on a calculator.
    const sum = () =>{ let v = times(); while(t[i] === '+' || t[i] === '-'){ const s2 = t[i++] === '+' ? 1 : -1, w = times(); v += s2 * (pct ? v * w : w); } pct = false; return v; };
    const v = sum();
    if(i !== t.length) throw new Error('left over');
    if(!isFinite(v)) bad('That number is too big for me.');
    return v;
  }
  // "two hundred and fifty thousand" as 250000, "half of" as 0.5 *, "5k" as 5000.
  function mathPlain(q){
    let s = ' ' + q.toLowerCase().replace(/[’']/g, '').replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/₦|\bngn\b|\bnaira\b|#(?=\d)|\bn(?=\d)/g, ' ').replace(/[×✕✖]/g, '*').replace(/÷/g, '/').replace(/[−–—]/g, '-').replace(/²/g, '^2').replace(/³/g, '^3').replace(/√/g, ' sqrt ').replace(/π/g, ' pi ').replace(/\bper ?cent(age)?\b/g, (m, a) => a ? 'percentage' : '%') + ' ';
    if(!/ (to|in|into) (km|cm|mm|m|miles?|feet|foot|ft|inch|inches|yards?|met(re|er)s?|kilomet(re|er)s?) /.test(s)) s = s.replace(/(\d)m\b/g, '$1 million');
    s = s.replace(/(\d) ?(k|thousand)\b/g, (m, d) => d + 'e3').replace(/(\d) ?(million|mil)\b/g, '$1e6').replace(/(\d) ?billion\b/g, '$1e9').replace(/\d+(?:\.\d+)?e\d/g, m => String(+m));
    const w = s.split(/(\s+|[-+*/^()%=?!,])/), out = []; let cur = null, all = 0;
    const end = () =>{ if(cur !== null){ out.push(String(all + cur)); cur = null; all = 0; } };
    for(let i = 0; i < w.length; i++){
      const k = w[i];
      if(k in MATH_WORDS){ cur = (cur || 0) + MATH_WORDS[k]; continue; }
      if(k in MATH_BIG && cur !== null){ if(k === 'hundred') cur *= 100; else { all += cur * MATH_BIG[k]; cur = 0; } continue; }
      if(cur !== null){
        const next = w.slice(i + 1).find(y => y.trim() && y !== '-');
        if((/^\s*$/.test(k) || (k === '-' && MATH_WORDS[w[i + 1]] < 10 && w[i - 1] !== '')) && (next in MATH_WORDS || next in MATH_BIG || next === 'and')) { if(!/^\s*$/.test(k) || k) { if(next === 'and' || next in MATH_BIG || (cur % 100 >= 20 && cur % 10 === 0 && MATH_WORDS[next] < 10) || cur === 0 || cur % 100 === 0) continue; } else continue; }
        if(k === 'and' && (cur % 100 === 0) && (cur || all) && next in MATH_WORDS) continue;
      }
      if(cur !== null && /^\s+$/.test(k)){ end(); out.push(k); continue; }
      end(); out.push(k);
    }
    end();
    return out.join('').replace(/\s+/g, ' ');
  }
  // A day in words: "25 december", "march 3 2027", "christmas". ahead: the next one, when no year is said.
  function mathDay(s, ahead){
    const now = new Date(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()), fixed = { christmas: '25 december', 'new year': '1 january', 'independence day': '1 october', valentine: '14 february' };
    for(const k in fixed) s = s.replace(new RegExp(`\\b${k}s?( day)?\\b`), fixed[k]);
    if(/\btoday|now\b/.test(s)) return d0; if(/\btomorrow\b/.test(s)) return new Date(+d0.getFullYear(), d0.getMonth(), d0.getDate() + 1); if(/\byesterday\b/.test(s)) return new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - 1);
    const m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)? (?:of )?([a-z]{3,9})(?:,? (\d{4}))?\b/), n = s.match(/\b([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?\b/);
    for(const [d, w, y] of [m && [m[1], m[2], m[3]], n && [n[2], n[1], n[3]]].filter(Boolean)){
      const k = ASK_MONTHS.findIndex(x => x === w || x.slice(0, 3) === w || (w === 'sept' && x === 'september')); if(k < 0) continue;
      const at = new Date(y ? +y : now.getFullYear(), k, +d); if(at.getMonth() !== k) return null;
      if(!y && ahead && at < d0) at.setFullYear(at.getFullYear() + 1);
      return at;
    }
    return null;
  }
  // known: figures from the shop that a sum may use by name, such as "today's profit".
  function askMath(q, known){
    if(q.length > 200) return null;
    let s = mathPlain(q), used = [], money = /₦|naira|\bngn\b/i.test(q);
    if(/^\s*(\+?234|0)\d{9,10}\s*$/.test(s) || /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(s)) return null;
    Object.keys(known || {}).forEach(k =>{ const re = new RegExp(`\\b(?:my |our |the )?${k}\\b`); if(re.test(s) && /[+*/%^]| - |\d|\b(times|divided|share|split|half|double|twice|minus|plus)\b/.test(s.replace(re, ''))){ const got = known[k](), v = typeof got === 'object' ? got.v : got; s = s.replace(re, ` ${v < 0 ? `(${v})` : v} `); used.push(`${k.replace('todays', "today's").replace('yesterdays', "yesterday's").replace(/^./, c => c.toUpperCase())} is ${typeof got === 'object' && !got.money ? mathShow(v) : fmt(Math.abs(v)) + (v < 0 ? ' lost' : '')}.`); money = money || typeof got !== 'object' || got.money; } });
    s = s.replace(/\s+/g, ' ').trim();
    const show = v => money ? (v < 0 ? '−' : '') + fmt(Math.abs(v)) : mathShow(v), any = re => re.test(s), N = '(-?\\d+(?:\\.\\d+)?)', nums = () => (s.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    const give = (text, lines, value) => ({ text, lines: used.concat(lines || []).filter(Boolean), last: value !== undefined && isFinite(value) ? { v: value, money } : null });
    const whole = s;
    // "If I remove 15,000 from this total, what's left?"
    s = s.replace(/\b(this|that|the|my|our) (last |previous |earlier )?(total|answer|result|amount|sum|figure)\b|\bwhat (we|i) (just )?(calculated|got|had)( earlier| before)?\b|\bthe (last|previous) (one|total|answer)\b/g, 'that').replace(/,? ?\b(whats? (is )?left|how much is left|how much (will )?remains?|what remains|what will i have|what do i get)\b/g, '').replace(/^if (i|we|you) /, '').replace(/\b(deduct|take away|take off|take out)\b/g, 'subtract').replace(/\bremove\b(?= \d)/, 'subtract').replace(/^(so|and|then|now|also|please|ok|okay) /, '').trim();
    let m;
    if((m = s.match(new RegExp(`difference between ${N} and ${N}`)))){ const v = Math.abs(m[1] - m[2]), b = Math.min(+m[1], +m[2]), a = Math.max(+m[1], +m[2]); if(b >= 100) money = true; return give(show(v), [`${show(a)} - ${show(b)} = ${show(v)}`.replace(' - ', ' − '), b > 0 ? `The bigger one is ${mathShow(+(v / b * 100).toFixed(2))}% more.` : ''], v); }
    if((m = s.match(new RegExp(`${N} ?% (?:commission|charge|fee|discount|profit|vat|tax) (?:on|of|for|from) ${N}`))) || ((m = s.match(new RegExp(`(?:commission|charge|fee|discount|profit|vat|tax) (?:on|of|for|from) ${N} (?:at|is|of|by) ${N} ?%`))) && (m = [m[0], m[2], m[1]])) || (m = s.match(new RegExp(`(?:commission|charge|fee|vat|tax) of ${N} ?% (?:on|of|for|from) ${N}`)))){ const v = m[1] * m[2] / 100; if(+m[2] >= 100) money = true; return give(show(v), [`${mathShow(+m[1])}% of ${show(+m[2])}`, `Left after it: ${show(m[2] - v)}`], v); }
    // ---- percentages ----
    if((m = s.match(new RegExp(`${N} (?:is )?(?:what|which) (?:%|percentage) of ${N}`))) || ((m = s.match(new RegExp(`(?:what|which) (?:%|percentage) (?:is|of) ${N} (?:of|out of|is|are) ${N}`))) && (/(?:%|percentage) of/.test(m[0]) ? (m = [m[0], m[2], m[1]]) : m)) || (m = s.match(new RegExp(`${N} (?:out of|of|over) ${N} (?:as a |in |to )(?:%|percentage)`)))){
      const [a, b] = [+m[1], +m[2]]; if(!b) return give('Nothing can be a percentage of zero.');
      money = false; return give(`${mathShow(a / b * 100)}%`, [`${mathShow(a)} ÷ ${mathShow(b)} × 100`], a / b * 100);
    }
    if((any(/%|percentage/) || any(/\b(increase|decrease|change|rise|drop|growth)\b/)) && (m = s.match(new RegExp(`from ${N} to ${N}`)))){
      const [a, b] = [+m[1], +m[2]]; if(!a) return give('A change from zero has no percentage.');
      const p = (b - a) / Math.abs(a) * 100; return give(`${mathShow(Math.abs(p))}% ${p < 0 ? 'less' : 'more'}`, [`The difference is ${show(Math.abs(b - a))}. Divided by ${show(a)}, times 100.`], p);
    }
    if((m = s.match(new RegExp(`(?:increase|raise|add|decrease|reduce|remove|drop|cut|lower|subtract) ${N} by ${N} ?%`))) || (m = s.match(new RegExp(`${N} (?:increased|raised|decreased|reduced|cut|lowered) by ${N} ?%`)))){
      const up = any(/\b(increase|increased|raise|raised|add)\b/), part = m[1] * m[2] / 100, v = up ? +m[1] + part : m[1] - part; return give(show(v), [`${mathShow(+m[2])}% of ${show(+m[1])} is ${show(part)}, ${up ? 'added on' : 'taken off'}.`], v);
    }
    if((m = s.match(new RegExp(`(?:add|remove|subtract|take) ${N} ?% (?:to|from|off) ${N}`)))){ const up = any(/\badd\b/), part = m[2] * m[1] / 100, v = up ? +m[2] + part : m[2] - part; return give(show(v), [`${mathShow(+m[1])}% of ${show(+m[2])} is ${show(part)}, ${up ? 'added on' : 'taken off'}.`], v); }
    if((m = s.match(new RegExp(`${N} ?% (?:off|discount (?:on|of|from)|less than) ${N}`))) || ((m = s.match(new RegExp(`${N} (?:with |less |minus |at )?(?:a )?${N} ?% (?:off|discount)`))) && (m = [m[0], m[2], m[1]]))){
      const part = m[2] * m[1] / 100, v = m[2] - part; return give(show(v), [`${mathShow(+m[1])}% of ${show(+m[2])} is ${show(part)}, taken off.`], v);
    }
    // ---- interest, buying and selling, sharing ----
    if(any(/\binterest\b/) && (m = s.match(/(\d+(?:\.\d+)?) ?%/))){
      const rate = +m[1], t = s.match(/(\d+(?:\.\d+)?) ?(year|yr|month|week|day)s?/), rest = s.replace(m[0], ' ').replace(t ? t[0] : '', ' ').match(/\d+(?:\.\d+)?/g);
      if(rest && t){
        const p = Math.max(...rest.map(Number)), monthly = any(/% ?(a|per|every|each|\/)? ?month|monthly/), T = +t[2 - 1] * ({ year: 1, yr: 1, month: 1 / 12, week: 7 / 365, day: 1 / 365 })[t[2]] * (monthly ? 12 : 1), compound = any(/\bcompound/), v = compound ? p * Math.pow(1 + rate / 100, T) - p : p * rate / 100 * T; money = true;
        return give(`${show(v)} interest, ${show(p + v)} in all.`, [compound ? `Compound interest: ${show(p)} × (1 + ${mathShow(rate)}%)^${mathShow(T)}, less the ${show(p)}.` : `Simple interest: ${show(p)} × ${mathShow(rate)}% × ${mathShow(T)} ${monthly ? 'months' : 'years'}.`, compound ? '' : 'With compound interest it would be more.'], v);
      }
    }
    if((m = s.match(new RegExp(`\\b(?:bought|buy|buys|cost|costs)\\b[^\\d]*${N}[^\\d]*\\b(?:sold|sell|sells|sale)\\b[^\\d]*${N}`))) && +m[1]){
      const [a, b] = [+m[1], +m[2]], d = b - a; money = true; return give(d < 0 ? `A loss of ${show(-d)}.` : `${show(d)} gain.`, [`That is ${mathShow(Math.abs(d) / a * 100)}% ${d < 0 ? 'lost' : 'on'} the ${show(a)} it cost.`], d);
    }
    if((m = s.match(new RegExp(`\\b(?:share|split|divide)\\b[^\\d]*${N}[^\\d]*\\b(?:between|among|amongst|by|into|for|with|to)\\b[^\\d]*${N}`))) && +m[2] > 0 && +m[1]){
      const [a, b] = [+m[1], +m[2]], v = a / b, whole = Math.floor(v), left = +(a - whole * b).toFixed(6); return give(`${show(v)} each.`, [`${show(a)} ÷ ${mathShow(b)}`, left && Number.isInteger(a) && Number.isInteger(b) ? `In whole numbers: ${show(whole)} each, with ${show(left)} left over.` : ''], v);
    }
    if(!any(/\b(withdraw|transfer|transaction|staff|customer)/) && ((m = s.match(new RegExp(`${N} [a-z ]*?(?:at|for|@|of|costs?|cost me) ${N} (?:each|per|apiece)`))) || (m = s.match(new RegExp(`${N} [a-z ]*each [a-z ]*?${N}`))))){ const v = m[1] * m[2]; return give(show(v), [`${mathShow(+m[1])} × ${show(+m[2])}`], v); }
    if((m = s.match(new RegExp(`\\bchange\\b.*?(?:from|for|out of) ${N}.*?${N}`)))){ const v = m[1] - m[2]; money = true; return give(v < 0 ? `It is not enough. ${show(-v)} more is needed.` : `${show(v)} change.`, [`${show(+m[1])} − ${show(+m[2])}`], v); }
    // ---- lists ----
    if(any(/\b(average|mean|median|sum|total|add up|add|biggest|largest|smallest|maximum|minimum|highest|lowest)\b/) && nums().length > 1 && !any(/[*/^%=]/) && !s.replace(/\b(what|whats|is|the|of|find|calculate|average|mean|median|sum|total|add|up|together|biggest|largest|smallest|maximum|minimum|highest|lowest|number|numbers|between|in|and|these|me|give|please|to|for)\b/g, '').replace(/-?\d+(?:\.\d+)?|[\s,?.:;+&]/g, '')){
      const l = s.replace(/(\d) ?- ?(?=\d)/g, '$1 ').match(/-?\d+(?:\.\d+)?/g).map(Number), all = l.reduce((a, b)=> a + b, 0), o = l.slice().sort((a, b)=> a - b), k = l.length;
      const [name, v, how] = any(/\b(average|mean)\b/) ? ['', all / k, `They add up to ${show(all)}. Divided by ${k}.`] : any(/\bmedian\b/) ? ['', k % 2 ? o[(k - 1) / 2] : (o[k / 2 - 1] + o[k / 2]) / 2, `In order: ${o.map(show).join(', ')}. The middle one is taken.`] : any(/\b(biggest|largest|maximum|highest)\b/) ? ['', o[k - 1], ''] : any(/\b(smallest|minimum|lowest)\b/) ? ['', o[0], ''] : ['', all, l.map(show).join(' + ')];
      return give(name + show(v), [how], v);
    }
    // ---- whole numbers ----
    const gcd = (a, b)=> b ? gcd(b, a % b) : a, ints = nums().filter(x => Number.isInteger(x) && x > 0 && x <= 1e9);
    if(any(/\b(hcf|gcf|gcd|highest common factor|greatest common (factor|divisor))\b/) && ints.length > 1){ const v = ints.reduce(gcd); return give(mathShow(v), [`The biggest number that divides ${ints.map(mathShow).join(' and ')} exactly.`], v); }
    if(any(/\b(lcm|lowest common multiple|least common multiple)\b/) && ints.length > 1){ const v = ints.reduce((a, b)=> a / gcd(a, b) * b); return give(mathShow(v), [`The smallest number that ${ints.map(mathShow).join(' and ')} all divide exactly.`], v); }
    const least = x =>{ for(let i = 2; i * i <= x; i++) if(x % i === 0) return i; return x; };
    if(any(/\bprime\b/) && any(/\bis\b/) && ints.length === 1){ const x = ints[0], f = least(x); return x > 1 && f === x ? give(`Yes, ${mathShow(x)} is a prime number.`, ['Only 1 and itself divide it exactly.']) : give(`No, ${mathShow(x)} is not a prime number.`, [x > 1 ? `${mathShow(f)} × ${mathShow(x / f)} makes it.` : 'The first prime number is 2.']); }
    if(any(/\bfactors? of\b/) && ints.length === 1){ const x = ints[0], l = []; for(let i = 1; i * i <= x; i++) if(x % i === 0){ l.push(i); if(i * i !== x) l.push(x / i); } let p = [], y = x; while(y > 1){ const f = least(y); p.push(f); y /= f; } return give(l.sort((a, b)=> a - b).map(mathShow).join(', '), [p.length > 1 ? `As prime numbers: ${p.join(' × ')}` : '']); }
    if((m = s.match(/\bis (\d+) (?:an )?(even|odd)\b/))){ const even = !(m[1].slice(-1) % 2); return give(`${even === (m[2] === 'even') ? 'Yes' : 'No'}, ${mathShow(+m[1])} is ${even ? 'even' : 'odd'}.`); }
    if((m = s.match(/\b(\d{1,4}) times ?tables?\b/)) || (m = s.match(/\b(?:multiplication|times) tables? (?:of|for) (\d{1,4})\b/))) return give(`The ${m[1]} times table:`, Array.from({ length: 12 }, (_, i) => `${m[1]} × ${i + 1} = ${mathShow(m[1] * (i + 1))}`));
    // ---- days and ages ----
    const DAY = 86400000, gap = (a, b)=> Math.round((b - a) / DAY), d0 = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()), long = d => `${ASK_DAYS[(d.getDay() + 6) % 7].replace(/^./, c => c.toUpperCase())}, ${dayText(dayKey(d))}`;
    if((m = s.match(/\b(?:how many )?(days?|weeks?) (?:are )?(?:left )?(?:there )?(?:to|until|till|before) (.+)/)) && any(/how many|days? (to|until|till)/)){ const d = mathDay(m[2], true); if(d && d > d0){ const k = gap(d0, d); return give(`${mathShow(k)} day${k === 1 ? '' : 's'}`, [`${long(d)}${k > 13 ? `: ${Math.floor(k / 7)} weeks${k % 7 ? ` and ${k % 7} day${k % 7 === 1 ? '' : 's'}` : ''}` : ''}.`], k); } }
    if((m = s.match(/\bdays?\b.*\b(?:between|from) (.+?) (?:and|to) (.+)/))){ const a = mathDay(m[1]), b = mathDay(m[2]); if(a && b){ if(b < a && !/\d{4}/.test(m[2])) b.setFullYear(b.getFullYear() + 1); const k = Math.abs(gap(a, b)); return give(`${mathShow(k)} days`, [`${long(a)} to ${long(b)}.`], k); } }
    if((m = s.match(/\bwhat (?:day|date) (?:is|was|will (?:it )?be|falls?) (?:it )?(?:in )?(\d+) (day|week)s?(?: (?:from (?:now|today)|time|ago))?/))){ const d = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + (/ago/.test(s) ? -1 : 1) * m[1] * (m[2] === 'week' ? 7 : 1)); if(isFinite(d)) return give(long(d) + '.'); }
    if((m = s.match(/\b(?:what|which) day(?: of the week)? (?:is|was|will|does|did) (.+)/)) && !/\b(best|worst|highest|lowest|most|least)\b/.test(m[1])){ const d = mathDay(m[1]); if(d && /\d|christmas|new year|independence|valentine/.test(m[1])) return give(long(d) + '.'); }
    if((m = s.match(/\bborn (?:in|on) (.*?)(\d{4})\b/)) && any(/how old|age|born/) && +m[2] > 1900 && +m[2] <= d0.getFullYear()){ const y = d0.getFullYear() - m[2], d = mathDay(`${m[1]}${m[2]}`); if(d){ const had = new Date(d0.getFullYear(), d.getMonth(), d.getDate()) <= d0; return give(`${had ? y : y - 1} years old.`, [], had ? y : y - 1); } return give(`${y} years old, or ${y - 1} if the birthday hasn't come this year.`, [`${d0.getFullYear()} − ${m[2]}`], y); }
    // ---- measures ----
    if((m = s.match(/(-?\d+(?:\.\d+)?) ?(?:degrees? |°)?(c|f|celsius|fahrenheit) (?:to|in|into|as) (?:degrees? )?(c|f|celsius|fahrenheit)\b/)) && m[2][0] !== m[3][0]){ const v = m[2][0] === 'c' ? m[1] * 9 / 5 + 32 : (m[1] - 32) * 5 / 9; money = false; return give(`${mathShow(v)}°${m[3][0].toUpperCase()}`, [m[2][0] === 'c' ? 'Times 9, divided by 5, plus 32.' : 'Less 32, times 5, divided by 9.'], v); }
    if((m = s.match(/(\d+(?:\.\d+)?) ?([a-z]+) (?:to|in|into|as|is how many) ([a-z]+)\b/)) || ((m = s.match(/how many ([a-z]+) (?:are |is )?(?:there )?(?:in|make|makes) (?:an? )?(\d+(?:\.\d+)?)? ?([a-z]+)\b/)) && (m = [m[0], m[2] || '1', m[3], m[1]]))){
      const unit = (g, w) => g[w] !== undefined ? w : g[w.replace(/s$/, '')] !== undefined ? w.replace(/s$/, '') : null;
      for(const k in MATH_UNITS){ const g = MATH_UNITS[k], a = unit(g, m[2]), b = unit(g, m[3]); if(a && b){ const v = m[1] * g[a] / g[b]; money = false; return give(`${mathShow(v)} ${m[3]}`, [`1 ${a} is ${mathShow(g[a] / g[b])} ${m[3]}.`], v); } }
    }
    // ---- shapes ----
    if(any(/\b(area|perimeter|circumference|volume)\b/) && nums().length){
      const n = nums(), sq = any(/\bsquare\b/) && n.length === 1, r = any(/diameter/) ? n[0] / 2 : n[0];
      if(any(/\b(circle|circumference)\b/)){ const c = any(/circumference|perimeter/), v = c ? 2 * Math.PI * r : Math.PI * r * r; return give(mathShow(v), [c ? `2 × π × ${mathShow(r)}` : `π × ${mathShow(r)}²`], v); }
      if(any(/\barea\b/) && any(/triangle/) && n.length > 1){ const v = n[0] * n[1] / 2; return give(mathShow(v), [`${mathShow(n[0])} × ${mathShow(n[1])} ÷ 2`], v); }
      if(any(/\bvolume\b/) && n.length > 2){ const v = n[0] * n[1] * n[2]; return give(mathShow(v), [n.slice(0, 3).map(mathShow).join(' × ')], v); }
      if(any(/\barea\b/) && (n.length === 2 || sq)){ const v = n[0] * (sq ? n[0] : n[1]); return give(mathShow(v), [`${mathShow(n[0])} × ${mathShow(sq ? n[0] : n[1])}`], v); }
      if(any(/\bperimeter\b/) && (n.length === 2 || sq)){ const v = 2 * (n[0] + (sq ? n[0] : n[1])); return give(mathShow(v), [sq ? `4 × ${mathShow(n[0])}` : `2 × (${mathShow(n[0])} + ${mathShow(n[1])})`], v); }
      if(any(/\bperimeter\b/) && n.length === 3){ const v = n[0] + n[1] + n[2]; return give(mathShow(v), [n.map(mathShow).join(' + ')], v); }
    }
    // ---- "I had 5,000 and spent 1,200. How much is left?" ----
    if(/\b(how much|how many|whats? left|what remains)\b/.test(whole) && /\b(left|remain|remains|remaining|have now|now have|in all|altogether)\b/.test(whole) && (m = whole.match(/\b(?:have|had|has|got|with|start with) (\d+(?:\.\d+)?)\b/)) && !any(/%/)){
      let v = +m[1]; const steps = [show(v)], re = /\b(spend|spent|give|gave|lose|lost|pay|paid|remove|removed|use|used|sell|sold|eat|ate|take out|took out|buy|bought|get|got|add|added|receive|received|earn|earned|find|found|collect|collected)\b[^\d]{0,30}?(\d+(?:\.\d+)?)/g, rest = whole.slice(m.index + m[0].length); let k, seen = 0;
      while((k = re.exec(rest))){ const up = /^(get|got|add|receive|earn|find|found|collect)/.test(k[1]); v += (up ? 1 : -1) * k[2]; steps.push(`${up ? '+' : '−'} ${show(+k[2])}`); seen++; }
      if(seen) return give(show(v), [`${steps.join(' ')} = ${show(v)}`], v);
    }
    // ---- a plain sum, or an equation ----
    let e = ' ' + s + ' ';
    const asked = /\b(calculate|solve|what is|whats|how much is|work out|compute|evaluate|simplify)\b/.test(e);
    e = e.replace(/\b(please|pls|abeg|ledger|hey|hi|ok|okay|so|then|now|can you|could you|help me|tell me|do you know|whats|what is|what does|what|how much is|how much|calculate|compute|work out|work this out|find|solve( for [a-z])?|evaluate|simplify|the answer (to|of)|the value of|answer|equals?( to)?|make|makes|give|gives|the sum|the)\b/g, m2 => /^(equals?( to)?|makes?|gives?)$/.test(m2) ? ' = ' : ' ').replace(/[?]/g, ' ').replace(/(\s*=\s*)+$/, ' ').replace(/^(\s*=\s*)+/, ' ').replace(/[.,]\s*$/, ' ');
    e = e.replace(/\braised to( power( of)?)?\b|\bto\s+power( of)?\b/g, '^').replace(/\bsquared\b/g, '^2').replace(/\bcubed\b/g, '^3').replace(/\b(square root|root|sq rt)( of)?\b/g, ' sqrt ').replace(/\bcube sqrt|\bcube root( of)?\b/g, ' cbrt ')
      .replace(/\b(multiplied by|multiply by|times|multiply)\b/g, '*').replace(/\b(divided by|divide by|divide|over)\b/g, '/').replace(/\b(plus|added to|add)\b/g, '+').replace(/\b(minus|less|take away|subtract)\b/g, '-').replace(/\bfactorial( of)? (\d+)/g, '$2!').replace(/(\d) factorial\b/g, '$1!')
      .replace(/\b(a )?half of\b/g, '0.5*').replace(/\b(a |one )?quarter of\b/g, '0.25*').replace(/\bthree quarters of\b/g, '0.75*').replace(/\b(a |one )?third of\b/g, '(1/3)*').replace(/\b(double|twice)\b/g, '2*').replace(/\b(triple)\b/g, '3*').replace(/% of\b/g, '%*').replace(/([\d)]) ?x ?(?=[\d(])/g, '$1*').replace(/([\d)]) ?x ?(?=[\d(])/g, '$1*').trim();
    // "Divide that by 2", "+ 500": on from the last answer.
    e = e.replace(/^x ?(?=\d)/, '* ');
    if(mathLast && (/\b(that|it|this|the answer|the result|ans)\b/.test(e) || /^[-+*/^] ?\d[\d. ]*%?$/.test(e) && (e[0] !== '-' || / /.test(e)))&& /\d/.test(e)){
      let on = e.replace(/^\/ (that|it|this) by /, 'ans / ').replace(/^\* (that|it|this) by /, 'ans * ').replace(/^\+ (\d[\d.]*) to (that|it|this)$/, 'ans + $1').replace(/^- (\d[\d.]*) from (that|it|this)$/, 'ans - $1').replace(/^(that|it|this) (\+|-|\*|\/) /, 'ans $2 ').replace(/\b(that|it|this|result|ans)\b/g, ' ans ');
      if(/^[-+*/^]/.test(on)) on = 'ans ' + on;
      if(!/[a-z]/.test(on.replace(/\b(ans|sqrt|cbrt|pi)\b/g, ''))){ const before = mathLast; e = on.replace(/\bans\b/g, `(${mathLast.v})`); money = money || before.money; }
    }
    const letters = [...new Set(e.replace(/sqrt|cbrt|pi/g, ' ').match(/[a-z]/g) || [])];
    try{
      if(e.includes('=')){
        const sides = e.split('='); if(sides.length !== 2) return null;
        if(!letters.length){ const a = mathRead(sides[0]), b = mathRead(sides[1]); return Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a)) ? give('Yes, that is right.', [], a) : give(`No. It is ${show(a)}.`, [], a); }
        if(letters.length > 1 || /[a-z]{2}/.test(e.replace(/sqrt|cbrt|pi/g, ' '))) return null;
        const v = letters[0], f = x => mathRead(sides[0].replace(/sqrt|cbrt|pi|[a-z]/g, k => k === v ? 'x' : k), x) - mathRead(sides[1].replace(/sqrt|cbrt|pi|[a-z]/g, k => k === v ? 'x' : k), x);
        const c = f(0), p = f(1), n = f(-1), a = (p + n) / 2 - c, b = (p - n) / 2, near = (x, y) => Math.abs(x - y) < 1e-6 * Math.max(1, Math.abs(x), Math.abs(y));
        if(![2, 3, -4].every(x => near(f(x), a * x * x + b * x + c))) return give("I can solve that kind only when the letter is plain or squared.");
        if(Math.abs(a) < 1e-9){ if(Math.abs(b) < 1e-9) return give(Math.abs(c) < 1e-9 ? `Any number works for ${v}.` : `No number works for ${v}.`); const x = -c / b, fr = mathFraction(x); return give(`${v} = ${mathShow(x)}`, [fr ? `As a fraction: ${fr}` : '', `Check: put ${mathShow(x)} in place of ${v}, and both sides are ${mathShow(mathRead(sides[1].replace(/sqrt|cbrt|pi|[a-z]/g, k => k === v ? 'x' : k), x))}.`], x); }
        const d = b * b - 4 * a * c; if(d < -1e-9) return give(`No ordinary number works for ${v}.`, ['The part under the square root is negative.']);
        const r = Math.sqrt(Math.max(0, d)), xs = [(-b + r) / (2 * a), (-b - r) / (2 * a)].map(x => x || 0); return give(near(xs[0], xs[1]) ? `${v} = ${mathShow(xs[0])}` : `${v} = ${mathShow(Math.max(...xs))} or ${v} = ${mathShow(Math.min(...xs))}`, ['Both work when put back in.'].slice(near(xs[0], xs[1]) ? 1 : 0), xs[0]);
      }
      if(letters.length || !/\d|pi/.test(e) || !/[+*/^%!-]|sqrt|cbrt/.test(e.replace(/^\s*-/, ''))) return null;
      if(/^24 ?\/ ?7$/.test(e) && !asked) return null;
      if(/^[\d.]+ ?%$/.test(e) || /^\d+(-\d+)+$/.test(e.replace(/ /g, '')) && !/ - |minus|less/.test(s) && !asked) return null;
      e = e.replace(/\((\d+(?:\.\d+)?)\)/g, '$1'); if(/^\d[\d.]*( ?[-+] ?\d[\d.]*)+$/.test(e) && e.match(/\d[\d.]*/g).every(n => +n >= 100)) money = true; // amounts, not counts
      const v = mathRead(e), fr = money ? '' : mathFraction(v), tidy = e.replace(/\s+/g, '').replace(/\d+(?:\.\d+)?/g, k => mathShow(+k)).replace(/sqrt/g, '√').replace(/cbrt/g, '∛').replace(/pi/g, 'π').replace(/%\*/g, '% of ').replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/\+/g, ' + ').replace(/([\d)%!])-/g, '$1 − ').replace(/\s+/g, ' ');
      return give(show(v), [`${tidy} = ${show(v)}`, fr ? `As a fraction: ${fr}` : ''], v);
    }catch(err){ return err.said ? give(err.said) : null; }
  }
  // The shop's own figures a sum may use by name. Staff get their own.
  const madeOn = (from, to) => money2(transactions.filter(t => !t.deleted && Date.parse(t.date) >= +from && Date.parse(t.date) < +to && (role === 'owner' || t.loggedBy === currentUser.uid)).reduce((a, t)=> a + t.netProfit, 0));
  const askSums = Object.fromEntries([['todays profit', ['today']], ['profit today', ['today']], ['yesterdays profit', ['yesterday']], ['profit this week', ['this', 'week']], ['this weeks profit', ['this', 'week']], ['profit this month', ['this', 'month']], ['this months profit', ['this', 'month']]].map(([k, w]) => [k, () =>{ const at = askWhen(w); return madeOn(at.from, at.to); }]));
  // ---------- What it knows beyond the shop ----------
  // Kept in the app, so it works without internet: capitals, money, words in our languages, everyday facts, food,
  // short messages to send, riddles, proverbs. What isn't here is looked up (askLook).
  const pairs = t => Object.fromEntries(t.split('|').map(x => x.split(':')));
  const STATE_CAPITALS = pairs('abia:Umuahia|adamawa:Yola|akwa ibom:Uyo|anambra:Awka|bauchi:Bauchi|bayelsa:Yenagoa|benue:Makurdi|borno:Maiduguri|cross river:Calabar|delta:Asaba|ebonyi:Abakaliki|edo:Benin City|ekiti:Ado Ekiti|enugu:Enugu|gombe:Gombe|imo:Owerri|jigawa:Dutse|kaduna:Kaduna|kano:Kano|katsina:Katsina|kebbi:Birnin Kebbi|kogi:Lokoja|kwara:Ilorin|lagos:Ikeja|nasarawa:Lafia|niger:Minna|ogun:Abeokuta|ondo:Akure|osun:Osogbo|oyo:Ibadan|plateau:Jos|rivers:Port Harcourt|sokoto:Sokoto|taraba:Jalingo|yobe:Damaturu|zamfara:Gusau');
  const COUNTRY_CAPITALS = pairs('nigeria:Abuja|ghana:Accra|benin republic:Porto-Novo|togo:Lomé|cameroon:Yaoundé|chad:N\'Djamena|niger republic:Niamey|ivory coast:Yamoussoukro|senegal:Dakar|mali:Bamako|liberia:Monrovia|sierra leone:Freetown|gambia:Banjul|egypt:Cairo|morocco:Rabat|algeria:Algiers|tunisia:Tunis|libya:Tripoli|sudan:Khartoum|ethiopia:Addis Ababa|kenya:Nairobi|uganda:Kampala|tanzania:Dodoma|rwanda:Kigali|angola:Luanda|zambia:Lusaka|zimbabwe:Harare|botswana:Gaborone|namibia:Windhoek|mozambique:Maputo|france:Paris|germany:Berlin|italy:Rome|spain:Madrid|portugal:Lisbon|netherlands:Amsterdam|belgium:Brussels|switzerland:Bern|austria:Vienna|poland:Warsaw|ukraine:Kyiv|russia:Moscow|turkey:Ankara|greece:Athens|sweden:Stockholm|norway:Oslo|denmark:Copenhagen|finland:Helsinki|ireland:Dublin|england:London|uk:London|united kingdom:London|scotland:Edinburgh|usa:Washington, D.C.|america:Washington, D.C.|united states:Washington, D.C.|canada:Ottawa|mexico:Mexico City|brazil:Brasília|argentina:Buenos Aires|chile:Santiago|colombia:Bogotá|peru:Lima|jamaica:Kingston|china:Beijing|japan:Tokyo|india:New Delhi|pakistan:Islamabad|south korea:Seoul|north korea:Pyongyang|indonesia:Jakarta|malaysia:Kuala Lumpur|thailand:Bangkok|vietnam:Hanoi|philippines:Manila|singapore:Singapore|saudi arabia:Riyadh|dubai:Abu Dhabi, for the United Arab Emirates|uae:Abu Dhabi|united arab emirates:Abu Dhabi|qatar:Doha|iran:Tehran|iraq:Baghdad|lebanon:Beirut|israel:Jerusalem. Some countries keep their embassies in Tel Aviv|australia:Canberra|new zealand:Wellington');
  const COUNTRY_MONEY = pairs('nigeria:the naira (₦)|ghana:the cedi|benin republic:the CFA franc|togo:the CFA franc|cameroon:the CFA franc|niger republic:the CFA franc|chad:the CFA franc|senegal:the CFA franc|ivory coast:the CFA franc|kenya:the Kenyan shilling|uganda:the Ugandan shilling|tanzania:the Tanzanian shilling|south africa:the rand|egypt:the Egyptian pound|morocco:the dirham|ethiopia:the birr|rwanda:the Rwandan franc|usa:the US dollar|america:the US dollar|united states:the US dollar|canada:the Canadian dollar|uk:the pound sterling|england:the pound sterling|united kingdom:the pound sterling|france:the euro|germany:the euro|italy:the euro|spain:the euro|portugal:the euro|netherlands:the euro|ireland:the euro|belgium:the euro|greece:the euro|china:the yuan|japan:the yen|india:the rupee|pakistan:the Pakistani rupee|russia:the rouble|turkey:the lira|switzerland:the Swiss franc|saudi arabia:the riyal|qatar:the Qatari riyal|dubai:the dirham|uae:the dirham|brazil:the real|mexico:the peso|south korea:the won|australia:the Australian dollar|sweden:the krona');
  const SAY_IT = { // Yoruba, Hausa, Igbo
    'thank you': ['E se', 'Na gode', 'Daalu'], 'good morning': ['E kaaro', 'Ina kwana', 'Ututu oma'], 'good afternoon': ['E kaasan', 'Barka da rana', 'Ehihie oma'], 'good evening': ['E kaale', 'Barka da yamma', 'Mgbede oma'], 'good night': ['O daaro', 'Sai da safe', 'Ka chi fo'],
    welcome: ['E kaabo', 'Barka da zuwa', 'Nnoo'], 'how are you': ['Bawo ni', 'Yaya dai', 'Kedu'], sorry: ['E pele', 'Yi hakuri', 'Ndo'], please: ['E jowo', 'Don Allah', 'Biko'], money: ['Owo', 'Kudi', 'Ego'], water: ['Omi', 'Ruwa', 'Mmiri'], food: ['Ounje', 'Abinci', 'Nri'], yes: ['Beeni', 'Eh', 'Ee'], no: ["Rara", "A'a", 'Mba'], goodbye: ['O dabo', 'Sai an jima', 'Ka o di'], hello: ['Bawo', 'Sannu', 'Ndewo']
  };
  SAY_IT.thanks = SAY_IT['thank you']; SAY_IT.bye = SAY_IT.goodbye;
  const PROVERBS = ['However long the night, the dawn will break.', 'A patient person will eat ripe fruit.', 'It takes a village to raise a child.', 'Little by little, the bird builds its nest.', 'If you want to go fast, go alone. If you want to go far, go together.', 'Smooth seas do not make skilful sailors.', 'What an elder sees sitting down, a child may not see standing up.', 'The best time to plant a tree was twenty years ago. The second best time is now.'];
  const RIDDLES = [['What has hands but cannot clap?', 'A clock.'], ['What gets wetter the more it dries?', 'A towel.'], ['What has a neck but no head?', 'A bottle.'], ['What goes up but never comes down?', 'Your age.'], ['The more you take, the more you leave behind. What are they?', 'Footsteps.'], ['What has to be broken before you can use it?', 'An egg.'], ['What has many keys but opens no door?', 'A piano.'], ['What can fill a room but takes up no space?', 'Light.'], ['What belongs to you, but other people use it more than you do?', 'Your name.'], ['What is full of holes but still holds water?', 'A sponge.']];
  const FUN_FACTS = ['Honey can stay good for thousands of years when it is kept sealed and dry.', 'An octopus has three hearts.', 'Bananas are berries, but strawberries are not.', 'A day on Venus is longer than its year.', 'Your heart beats about 100,000 times a day.', 'Lightning is hotter than the surface of the sun.', 'Nigeria has more than 500 languages.', 'Bees can recognise human faces.', 'The naira replaced the Nigerian pound on 1 January 1973.', 'Sound travels about four times faster in water than in air.'];
  let riddleNow = null;
  // [how it's asked, the answer, more lines, what to ask next]. A function works it out from the question.
  const KNOW = [
    [/ capital (city )?(of|for) | (state|country)s? capital /, s =>{
      const at = (s.match(/ capital (?:city )?(?:of|for) (?:the )?(.+?) $/) || [])[1]; if(!at) return null;
      const k = at.replace(/ (state|country|please|now)$/g, '').trim(), state = / state/.test(at), name = k.replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/^(Uk|Usa|Uae)$/, c => c.toUpperCase());
      if(k === 'niger' && !state) return ['Niger State: Minna. Niger Republic: Niamey.'];
      if(k === 'south africa') return ['South Africa has three: Pretoria, Cape Town and Bloemfontein.', ['Pretoria is where the government sits.']];
      const c = (state && STATE_CAPITALS[k]) || COUNTRY_CAPITALS[k] || STATE_CAPITALS[k] || (k === 'fct' && 'Abuja'); return c ? [`The capital of ${name}${STATE_CAPITALS[k] && !COUNTRY_CAPITALS[k] ? ' State' : ''} is ${c}.`] : null;
    }],
    [/ (currency|money) (of|in|for|do they use in|does) | (which|what) (currency|money) /, s =>{ const k = Object.keys(COUNTRY_MONEY).filter(x => s.includes(` ${x} `)).sort((a, b)=> b.length - a.length)[0]; return k && !/ (made|make|much) /.test(s) ? [`${k.replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/^(Uk|Usa|Uae)$/, c => c.toUpperCase())} uses ${COUNTRY_MONEY[k]}.`, ["For today's rate, check your bank's app."]] : null; }],
    [/ (how many|list|name|mention|what are) (the )?(all )?(the )?(\d+ )?states? .*(nigeria|there|we have)?/, s => / nigeria | federation /.test(s) ? ['Nigeria has 36 states, and the Federal Capital Territory, Abuja.', [Object.keys(STATE_CAPITALS).map(x => x.replace(/\b[a-z]/g, c => c.toUpperCase())).join(', ') + '.']] : null],
    [/ (yoruba|hausa|igbo|our languages) /, s =>{ const k = Object.keys(SAY_IT).filter(x => s.includes(` ${x} `)).sort((a, b)=> b.length - a.length)[0]; if(!k) return / (say|speak|translate|teach|learn|mean|word) /.test(s) ? ['I know a few greetings and common words. Ask me one.', [], ['Thank you in Yoruba', 'Good morning in Hausa', 'Welcome in Igbo']] : null;
      const w = SAY_IT[k], one = ['yoruba', 'hausa', 'igbo'].findIndex(x => s.includes(` ${x} `)), names = ['Yoruba', 'Hausa', 'Igbo']; return [one < 0 ? `"${k[0].toUpperCase() + k.slice(1)}" in our languages:` : `"${w[one]}" is ${k} in ${names[one]}.`, names.map((x, i) => i === one ? '' : `${x}: ${w[i]}`).filter(Boolean)]; }],
    [/ (riddles?|puzzle|brain teaser|quiz me|test my brain) /, () =>{ const pick = chatOne('riddle', RIDDLES.map(y => y[0])); riddleNow = RIDDLES.find(x => x[0] === pick) || RIDDLES[0]; return [riddleNow[0], ['Think about it, then ask for the answer.'], ['What is the answer?', 'Another riddle']]; }],
    [/^ (whats?|what is|tell me|show me|give me|i give up|i dont know)?( ?(the|please))* ?(answer|i give up)( to (the|that) riddle)? $/, () => riddleNow ? [riddleNow[1], ['Did you get it?'], ['Another riddle', 'Tell me a fun fact']] : null],
    [/ (proverbs?|quotes?|wise saying|words? of wisdom|something wise) /, () => [chatOne('proverb', PROVERBS), [], ['Another proverb', 'Tell me a story']]],
    [/ (fun|interesting|random|amazing|cool|another|one) facts? | something interesting | teach me something new | did you know /, () => [chatOne('facts', FUN_FACTS), [], ['Another fun fact', 'Give me a riddle']]],
    // ---- messages to send ----
    [/ (write|draft|compose|help me (write|with)|give me) .*(apolog(y|ise|ize)|sorry) .*(message|text|note|letter|customer)?/, () => ['Here is one you can change:', ['Good day. We are sorry for what happened at our shop today. It should not have been that way. Thank you for your patience. We have put it right and hope to serve you better next time.']]],
    [/ (write|draft|compose|give me) .*(thank|appreciat)/, () => ['Here is one you can change:', ['Thank you for doing business with us. Your trust keeps this shop going, and we look forward to seeing you again.']]],
    [/ (write|draft|compose|give me) .*birthday /, () => ['Here is one you can change:', ['Happy birthday! May this new year of your life bring good health, peace and plenty of reasons to smile. Have a wonderful day.']]],
    [/ (write|draft|compose|give me) .*(leave|day off|permission|absence|excuse) /, () => ['Here is one you can change:', ["Good day. Please may I have a day off on [date]? The reason is [reason]. I will close my report and hand over before then. Thank you."]]],
    [/ (write|draft|compose|give me) .*(new year|christmas|festive|holiday|season) /, () => ['Here is one you can change:', ['Compliments of the season from all of us. Thank you for your support this year. We wish you joy, peace and good business in the year ahead.']]],
    [/ (write|draft|compose|give me) .*(advert|promo|promotion|flyer|status|post|announcement) /, () => ['Here is one you can change:', ['Need cash fast? Come to [shop name] at [place]. Withdrawals, transfers, airtime, data and bills, done quickly and politely. We open from [time] to [time].']]],
    [/ (write|compose|tell me|give me|say) .*(poem|poetry|rhyme) /, () => ['The Morning Shop', ['The shutter lifts, the day is new,', 'The first to come smiles back at you.', 'Count it well and write it down,', 'The most trusted shop in town.']]],
    // ---- food ----
    [/ (cook|make|prepare|recipe) .*jollof|jollof .*recipe /, () => ['Jollof rice, simply:', ['Blend tomatoes, red pepper and onion. Fry the blend in hot oil until it is thick and no longer sour.', 'Add stock, curry, thyme, bay leaf, seasoning and salt.', 'Add washed parboiled rice. The liquid should be about level with the rice.', 'Cover tightly on low heat until soft, about 30 minutes. Stir once, near the end.']]],
    [/ (cook|make|prepare|recipe) .*(egusi|melon soup)|egusi .*recipe /, () => ['Egusi soup, simply:', ['Fry onion and blended pepper in palm oil.', 'Mix ground egusi with a little water, drop it in, and let it set before you stir.', 'Add stock, cooked meat or fish, crayfish and seasoning. Cook for 15 minutes.', 'Add washed ugu or bitter leaf, and cook for 3 to 5 minutes more.']]],
    [/ (cook|make|prepare|recipe) .*(beans|ewa)|beans recipe /, () => ['Beans, simply:', ['Pick and wash the beans. Boil until nearly soft.', 'Add onion, pepper, palm oil, crayfish and salt.', 'Cook on low heat until soft and thick. Add ripe plantain near the end if you like.']]],
    [/ (cook|make|prepare|recipe) .*(noodles|indomie|spaghetti|pasta)/, () => ['Quick and good:', ['Fry onion, pepper and tomato in a little oil.', 'Add water and the seasoning, and let it boil.', 'Add the noodles or pasta and cook until soft. Finish with an egg or vegetables.']]],
    [/ (cook|make|prepare|recipe) .*(fried rice)/, () => ['Fried rice, simply:', ['Cook rice in stock with curry and thyme until just soft. Let it cool.', 'Fry onion, carrot, green beans, peas and liver or prawns for a few minutes.', 'Add the rice a little at a time on high heat, and season it.']]],
    [/ (cook|make|prepare|recipe) .*(pancakes?|puff ?puff)/, () => ['Puff-puff, simply:', ['Mix 3 cups of flour, half a cup of sugar, 2 teaspoons of yeast and a pinch of salt.', 'Add warm water until it is thick and stretchy. Cover for 45 minutes to rise.', 'Drop small balls into deep hot oil, and turn until golden.']]],
    [/ what (should|can|do) (i|we) (eat|cook|chop) /, () => [chatOne('food', ['Rice and beans with fried plantain. Cheap, and it fills you.', 'Yam and egg sauce. Ready in 20 minutes.', 'Jollof rice, if you have the time.', 'Garri and soup, with plenty of vegetables.', 'Noodles with an egg, on a busy day.']), [], ['How do I cook jollof rice?', 'How do I cook egusi soup?']]],
    // ---- money and business words ----
    [/ (what is|whats|meaning of|explain|define|what does) (the |a |an )?inflation( mean)? /, () => ['Inflation is when prices rise over time, so the same money buys less.', ['At 20% a year, what cost ₦1,000 last year costs about ₦1,200 now.']]],
    [/ (what is|whats|meaning of|explain|define|what does) (the |a |an )?(gdp|gross domestic product)( mean)? /, () => ['GDP is the value of everything a country makes and sells in a year.']],
    [/ (what is|whats|meaning of|explain|define|what does) (the |a |an )?vat( mean)? /, () => ['VAT is Value Added Tax, paid on goods and services.', ['In Nigeria it is 7.5%, as far as I know.', 'On POS, it is charged on the fee, not on the whole amount.']]],
    [/ (what is|whats|meaning of|explain|define|what does) (a |an )?(asset|liability|assets|liabilities)( and (asset|liability|assets|liabilities))?( mean)? /, () => ['An asset puts money in your pocket or can be sold. A liability takes money out.', ['A POS terminal that earns is an asset. A loan is a liability.']]],
    [/ (difference between) .*(profit|revenue|capital|turnover) .*(profit|revenue|capital|turnover) /, () => ['Three different things:', ['Capital is the money the shop works with.', 'Revenue, or turnover, is all the money that comes in from selling.', 'Profit is what is left after the costs are paid.']]],
    [/ (what is|whats|meaning of|explain|define|what does) (a |an |the )?(cash flow|cashflow)( mean)? /, () => ['Cash flow is money coming in and going out.', ['A shop can make a profit and still run out of cash, when too many customers owe it.']]],
    [/ (what is|whats|meaning of|explain|define|what does) (a |an |the )?compound interest( mean)? /, () => ['It is interest that also earns interest.', ['₦10,000 at 10% a year becomes ₦11,000, then ₦12,100, then ₦13,310.'], ['Compound interest on 50,000 at 10% for 3 years']]],
    [/ (what is|whats|meaning of|full meaning of|what does) (the )?(pos|atm|cbn|ussd|otp|nin|cvv|sms|gps|usb|cpu|ram|pdf|who|un|ecowas|nafdac|efcc|inec|nnpc|waec|jamb|nysc|led|wifi|html|asap|faq|ai|cctv|url|vpn|sim|imei|apn)( (stand for|mean|full meaning))? $/, s =>{
      const full = pairs('pos:Point of Sale|atm:Automated Teller Machine|cbn:Central Bank of Nigeria|ussd:Unstructured Supplementary Service Data, the codes you dial such as *123#|otp:One-Time Password. Never share it|nin:National Identification Number|cvv:Card Verification Value, the 3 numbers behind a card. Never share it|sms:Short Message Service|gps:Global Positioning System|usb:Universal Serial Bus|cpu:Central Processing Unit|ram:Random Access Memory|pdf:Portable Document Format|who:World Health Organization|un:United Nations|ecowas:Economic Community of West African States|nafdac:National Agency for Food and Drug Administration and Control|efcc:Economic and Financial Crimes Commission|inec:Independent National Electoral Commission|nnpc:Nigerian National Petroleum Company|waec:West African Examinations Council|jamb:Joint Admissions and Matriculation Board|nysc:National Youth Service Corps|led:Light-Emitting Diode|wifi:a name for wireless internet, not short for anything|html:HyperText Markup Language, what web pages are written in|asap:As Soon As Possible|faq:Frequently Asked Questions|ai:Artificial Intelligence, computers doing things that seem to need thinking|cctv:Closed-Circuit Television|url:Uniform Resource Locator, a web address|vpn:Virtual Private Network|sim:Subscriber Identity Module|imei:International Mobile Equipment Identity, your phone\'s own number. Dial *#06# to see it|apn:Access Point Name');
      const k = s.trim().split(' ').find(w => w in full && !(w === 'who' && !/ who /.test(s))); return k ? [`${k === 'wifi' ? 'Wi-Fi' : k.toUpperCase()}: ${full[k]}.`] : null; }],
    // ---- the world ----
    [/ (how many|name|list|what are) (the )?(planets?|solar system) /, () => ['There are eight planets.', ['From the sun: Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune.']]],
    [/ (how many|name|list|what are) (the )?(\d |seven )?continents? /, () => ['There are seven continents.', ['Africa, Antarctica, Asia, Australia, Europe, North America and South America.']]],
    [/ (how many|name|list|what are) (the )?(\d |seven )?colou?rs? .*rainbow /, () => ['A rainbow has seven colours.', ['Red, orange, yellow, green, blue, indigo and violet.']]],
    [/ how many days .*(in|has|have) (a |one )?(leap )?year | how many (weeks|months|hours) .*(in|has) (a |one )?(year|day) /, s => [/ leap /.test(s) ? 'A leap year has 366 days.' : / weeks /.test(s) ? 'A year has 52 weeks and 1 day.' : / months /.test(s) ? 'A year has 12 months.' : / hours /.test(s) && / day /.test(s) ? 'A day has 24 hours.' : / hours /.test(s) ? 'A year has 8,760 hours.' : 'A year has 365 days, and a leap year has 366.']],
    [/ why (is|does|do) (the )?sky (look |looks |appear )?(is )?blue /, () => ['Sunlight has every colour in it. Air scatters blue light the most, so blue reaches your eyes from every side.']],
    [/ (what|how) (causes?|makes?|does|do|is) (the )?(rain|rainfall)( form| fall| made| formed)? /, () => ['The sun turns water into vapour, which rises, cools and becomes clouds.', ['When the drops in a cloud get heavy enough, they fall as rain.']]],
    [/ (what|how) (causes?|makes?|does|do) (the )?(thunder|lightning)( form| happen)? /, () => ['Electricity builds up inside a storm cloud and jumps. That flash is lightning.', ['It heats the air so fast that the air bursts outward. That sound is thunder.', 'In a storm, stay indoors and unplug what you can.']]],
    [/ (what is|whats|explain|define) (the )?gravity /, () => ['Gravity is the pull between things that have mass. The Earth pulls you down, and the sun holds the planets.']],
    [/ (what is|whats|explain|define) (the )?photosynthesis /, () => ['It is how plants make their food, from sunlight, water and carbon dioxide.', ['They give out oxygen as they do it.']]],
    [/ (speed of light|how fast is light) /, () => ['Light travels about 300,000 kilometres in one second.']],
    [/ (speed of sound|how fast is sound) /, () => ['Sound travels about 343 metres in one second, in air.']],
    [/ (how far|distance) .*(moon) /, () => ['The moon is about 384,400 km away.']], [/ (how far|distance) .*(sun) /, () => ['The sun is about 150 million km away.', ['Its light takes about 8 minutes to reach us.']]],
    [/ how many (human )?bones /, () => ['An adult has 206 bones.', ['A baby is born with about 300, and some join together.']]],
    [/ how many teeth /, () => ['An adult has 32 teeth, counting the wisdom teeth.']], [/ (boiling point|water boils?) /, () => ['Water boils at 100°C at sea level, and freezes at 0°C.']],
    [/ (biggest|largest) (animal|creature) /, () => ['The blue whale, the largest animal known to have lived.']], [/ (fastest) (land )?animal /, () => ['The cheetah, on land: about 100 km an hour over a short distance.', ['In a dive, the peregrine falcon is faster than any.']]], [/ tallest animal /, () => ['The giraffe.']],
    [/ (highest|tallest) mountain /, () => ['Mount Everest, 8,849 metres above the sea.', ['The highest in Africa is Kilimanjaro. In Nigeria it is Chappal Waddi, in Taraba.']]], [/ longest river /, () => ['The Nile, by most measurements. Some say the Amazon.', ['The longest in Nigeria is the Niger.']]],
    [/ how old is (the )?(earth|world) /, () => ['The Earth is about 4.5 billion years old.']], [/ (is|are) (the )?(earth|world) (really )?(round|flat) /, () => ['The Earth is round, a little wider at the middle.', ['Ships, planes and satellites go all the way round it every day.']]],
    [/ (how|what makes|why) (do |does |can )?(a |an |the )?(aero|air)?(planes?|aircrafts?|birds?) (stay |to )?(fly|up) /, () => ['The wing pushes air down, and the air pushes the wing up. That push is called lift.', ['A plane needs its engines for speed. A bird gets it by flapping.']]],
    [/ who (invented|made|created|discovered) (the )?(tele)?phone /, () => ['Alexander Graham Bell got the first patent for the telephone, in 1876.', ['Others, such as Elisha Gray and Antonio Meucci, worked on one too.']]], [/ who (invented|made|created) (the )?(light ?bulb|bulb|electric light) /, () => ['Thomas Edison made the first light bulb that was practical to sell, in 1879.', ['Joseph Swan made one in England at about the same time.']]],
    [/ (when|what year) (did|was) .*(world war|ww) ?(1|one|i|first) |.*first world war .*(start|end|begin)/, () => ['The First World War was from 1914 to 1918.']], [/ (when|what year) (did|was) .*((world war|ww) ?(2|two|ii)|second world war) /, () => ['The Second World War was from 1939 to 1945.']],
    [/ (largest|biggest) (country|nation) /, s => / africa /.test(s) ? ['Algeria is the largest country in Africa by land. Nigeria has the most people.'] : ['Russia is the largest country by land. India has the most people.']], [/ (largest|biggest|deepest) ocean /, () => ['The Pacific Ocean. It is also the deepest.']],
    [/ (when|what year) (did|was|is) .*nigeria.* (independence|independent) | nigerian? independence (day|year|date) /, () => ['Nigeria became independent on 1 October 1960.', ['It became a republic on 1 October 1963.']]],
    [/ (who) (wrote|composed) .*(things fall apart) /, () => ['Chinua Achebe wrote Things Fall Apart, published in 1958.']],
    [/ how (much|many) (water|glasses of water|cups of water) .*(drink|day) /, () => ['About 6 to 8 glasses a day is a good guide for most adults.', ['Drink more when it is hot. If a doctor has given you a limit, follow that.']]],
    [/ how (many|much) (hours|sleep) .*(sleep|need|night) /, () => ['Most adults need 7 to 9 hours of sleep a night.']],
    // ---- phone and data ----
    [/ (phone|battery) .*(drain|drains|draining|die|dies|dying|last|run down|finish) | save (my )?battery /, () => ['Make the battery last:', ['Lower the screen brightness, and turn off Bluetooth and location when you are not using them.', 'Close apps you have finished with, and use battery saver.', 'Keep it out of the sun, and use a good charger.', 'If it dies quickly even so, the battery may be old.']]],
    [/ (phone|ledger|app|it) .*(slow|hanging|freezing|hangs|freezes) /, () => ['Try these, one at a time:', ['Close the other apps, then restart the phone.', 'Check that the phone has free space.', 'Move to where the network is better.', 'Nothing logged in Ledger is lost when you close it. It is kept and sent when there is internet.']]],
    [/ (save|reduce|manage) .*(data|mb) | data .*(finish|finishes|finishing|drains) /, () => ['Make your data last:', ['Turn off automatic updates and videos that play by themselves.', 'Turn on data saver.', 'Check which app uses the most, in your phone settings.', 'Ledger itself uses very little.']]]
  ];
  function askKnow(words){
    const s = ' ' + words.join(' ') + ' ';
    for(const k of KNOW) if(k[0].test(s)){ const a = k[1](s); if(a) return { text: a[0], lines: a[1] || [], next: a[2] || ['Tell me a fun fact', 'Give me a riddle'] }; }
    return null;
  }
  // ---------- What the owner taught it ----------
  const TEACH_SKIP = ' a an the is are was were be do does did to of in on at for and or my our your his her their i we you me us it this that please what how when where who which can should will pls find get see tell there abeg ledger ';
  const teachKey = q => askWords(q).join(' ');
  // A question asked in nearly the same words as one the owner answered. exact: the very same words.
  function askTaught(words, exact){
    const l = settings.taught || [], s = words.join(' '), same = l.find(t => teachKey(t.q) === s);
    if(same || exact) return same || null;
    const real = w => w.filter(x => !TEACH_SKIP.includes(` ${x} `)).map(x => x.length > 3 ? x.replace(/s$/, '') : x), mine = real(words);
    if(!mine.length) return null;
    const near = l.map(t =>{ const k = real(askWords(t.q)), hit = k.filter(x => mine.some(w => askNear(w, x) || askNear(x, w))).length; return { t, score: k.length ? hit / Math.max(k.length, mine.length) : 0, hit }; }).sort((a, b)=> b.score - a.score)[0];
    return near && near.score >= .75 && (near.hit > 1 || mine.length === 1) ? near.t : null;
  }
  // ---------- Looking things up ----------
  // Only a general question is looked up, and never one that names anybody or anything of the shop's.
  const SHOP_WORDS = ' i me my mine we us our ours he she him her they them profit staff staffs customer customers owner boss oga madam manager short shortage report reports pending terminal terminals moniepoint opay palmpay transaction transactions transfer withdrawal withdraw charge charges fee fees online offline today yesterday tonight logged log logging owe owes owing shop shops ledger capital balance balanced cash money account password pin paid pay working work deducted deduction salary morning afternoon evening night week month overdue late doing lazy hardworking lying stealing you your yours ';
  const LOOK_ASK = /^ (?:(?:please|pls|ok|okay|so|hey|ledger|abeg|can you|could you|do you know|i want to know|tell me|look up|search|search for|google|find out) )*(who|what|whats|where|wheres|when|which|why|how|define|definition of|meaning of|full meaning of|explain|about|tell me about|describe|history of|is|are|does|do|did|was|were|can) (?=\S)/;
  function askLookFor(q, words, strict){
    const s = ' ' + words.join(' ') + ' ', names = [...Object.keys(teamNames).map(u => teamNames[u]), ...allPending(true).map(p => p.name), ...shopList().map(x => x.name || '')].flatMap(n => askWords(n)).filter(w => w.length > 2 && !ASK_TITLES.includes(w));
    const asked = s.replace(/^ (?:(?:please|pls|can you|could you|do you know|i want to know|tell me|ledger|abeg) )+/, ' ').trim().split(' ');
    if(words.length < (strict && / who (is|was|are|were) | what does /.test(s) ? 4 : 2) || asked.some(w => SHOP_WORDS.includes(` ${w} `) || names.includes(w) || /^\d{5,}$/.test(w)) || /[₦@]/.test(q)) return null;
    const forced = / (look up|search|search for|google) /.test(s), m = s.match(LOOK_ASK);
    if(!m && !forced) return null;
    if(strict && !forced && !/^ (?:(?:please|pls|do you know|tell me|can you tell me) )*(who (is|was|are|were|invented|discovered|founded|wrote|won|created|built|made|painted|sang|sings|owns) |when (did|was|is|were) |where (is|was|are|were) |what is the (capital|population|meaning|currency|language|history) |(?:please )?(?:can you )?tell me about (?!fake|scam|fraud|pos |bvn|safety|alert|it |that |this )|(define|definition of|meaning of|what is the meaning of) |what does \S+ mean )/.test(s)) return null;
    const word = (s.match(/ (?:define|definition of|meaning of(?: the word)?) (?:the word )?([a-z]+) $/) || s.match(/ what (?:does|do) (?:the word )?([a-z]+) mean $/) || [])[1];
    const topic = s.replace(LOOK_ASK, ' ').replace(/ (look up|search for|search|google|please|pls|now|currently|the meaning of|meaning of) /g, ' ').replace(/^ (is|was|are|were|does|do|did|about|mean) /, ' ').replace(/^ (a|an|the) /, ' ').trim();
    return topic.length > 1 ? { topic, word, who: / who /.test(s), ask: m ? m[1] : 'what' } : null;
  }
  const LOOK_FAIL = "I couldn't find a good answer to that one, so I won't guess.";
  async function askLook(look){
    const get = async url =>{ const stop = new AbortController(), t = setTimeout(()=> stop.abort(), 9000); try{ const x = await fetch(url, { signal: stop.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); if(!x.ok) throw new Error('not loaded'); return await x.json(); } finally{ clearTimeout(t); } };
    const next = ['Tell me a fun fact', 'Give me a riddle'], sentences = t => (t.replace(/\s*\([^()]*\)/g, '').replace(/\s+/g, ' ').match(/.+?(?:[a-z0-9)"”%]{2}[.!?](?= [A-Z"“]|$)|$)/g) || []).map(x => x.trim()).filter(x => x.length > 15);
    if(!reachable()) return { text: "I need internet to look that up. Ask me again when you're online.", lines: [], next };
    try{
      if(look.word){
        const d = await get(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(look.word)}`).catch(()=> null), l = ((d && d.en) || []).flatMap(p => p.definitions.map(x => [p.partOfSpeech, new DOMParser().parseFromString(x.definition, 'text/html').body.textContent.replace(/\s+/g, ' ').trim()])).filter(x => x[1] && x[1].length < 260 && !/^\((obsolete|archaic|slang)/i.test(x[1])).slice(0, 3);
        if(l.length) return { text: `${look.word[0].toUpperCase() + look.word.slice(1)}:`, lines: l.map(([p, t]) => `${p}. ${t}`), say: 'From Wiktionary.', next };
      }
      // The page with that very name first; then a search.
      const wiki = more => get(`https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&${more}&prop=extracts%7Cpageprops&ppprop=disambiguation&exintro=1&explaintext=1`).then(d => Object.values((d.query || {}).pages || {}).filter(p => p.extract && !(p.pageprops && 'disambiguation' in p.pageprops)).sort((a, b)=> (a.index || 0) - (b.index || 0)));
      const keys = askWords(look.topic).filter(w => !TEACH_SKIP.includes(` ${w} `)), alike = (w, k) => askNear(w, k) || askNear(k, w) || (w.length > 4 && k.length > 4 && w.slice(0, 5) === k.slice(0, 5)), has = (words, k) => words.some(w => alike(w, k));
      if(!keys.length) return { text: LOOK_FAIL, lines: [], next, unknown: true };
      let pages = keys.length < 4 ? await wiki(`redirects=1&titles=${encodeURIComponent(look.topic[0].toUpperCase() + look.topic.slice(1))}`) : [];
      const named = pages.length > 0;
      if(!named){
        const made = /\bis (?:a|an|the) [^.]{0,60}\b(film|album|song|novel|television|single|episode|band|video game|book|play|series|drama|musical)\b/i;
        pages = (await wiki(`generator=search&gsrlimit=5&exlimit=5&gsrsearch=${encodeURIComponent(look.topic)}`)).map(p =>{ const t = askWords(p.title).filter(w => !TEACH_SKIP.includes(` ${w} `)), body = askWords(p.extract), hit = t.filter(w => keys.some(k => alike(w, k))).length; return { p, fit: t.length ? hit / t.length : 0, all: keys.filter(k => has(t, k) || has(body, k)).length / keys.length }; })
          .filter(x => x.fit >= .6 && x.all >= .6 && (/ (film|movie|album|song|novel|book|series|band) /.test(` ${look.topic} `) || !made.test(x.p.extract.slice(0, 260)))).sort((a, b)=> b.all + b.fit - a.all - a.fit).map(x => x.p);
      }
      if(!pages.length) return { text: LOOK_FAIL, lines: [], next, unknown: true };
      // The sentence that answers best: with most of the question's words in it, and a name or a year where one is wanted.
      const best = pages[0], l = sentences(best.extract), title = askWords(best.title), rest = keys.filter(k => !has(title, k));
      const office = /^(list of )?(president|vice president|governor|king|queen|pope|prime minister|chief justice|speaker|minister|senate president|secretary|emir|oba)/i.test(best.title), now = look.who && office && pages.map(p => sentences(p.extract).find(x => /\b(incumbent|current)\b/i.test(x) && /[A-Z][a-z]+ [A-Z]/.test(x.slice(4)))).find(Boolean);
      const WON = /\b(champions|won (?:the|their|its) (?:\w+ ){0,2}(?:title|tournament|championship|world cup|election)|defeat(?:ed|ing)|beating)\b/i;
      const score = x => rest.filter(k => k === 'won' ? WON.test(x) : has(askWords(x), k)).length * 2 + (look.ask === 'when' && /\b[12]\d{3}\b/.test(x) ? 1 : 0) + (look.who && /[a-z,] [A-Z][a-z]+ [A-Z]/.test(x) ? .5 : 0), top = l.slice().sort((a, b)=> score(b) - score(a))[0];
      const first = now || (rest.length || look.ask === 'when' ? top : l[0]);
      if(!first || (rest.length && !now && score(first) < 2) || (look.ask === 'when' && !/\b[12]\d{3}\b/.test(first)) || (look.who && office && !now)) return { text: LOOK_FAIL, lines: [], next, unknown: true };
      return { text: first, lines: l.filter(x => x !== first && x.length < 320).slice(0, 2), say: `From Wikipedia, "${best.title}". It can be out of date.`, next };
    }catch(e){ return { text: "I couldn't look that up just now. Check your internet connection and ask again.", lines: [], next }; }
  }
  // ---------- The desk: sums kept, and a report worked out before it is saved ----------
  // Each person's own, on this phone: nobody else sees it, the owner included, and nothing here is a record of the
  // shop. A draft only fills in the Daily Reports form. Saving it is still done there, by the person who counted.
  const PAD_SUMS = 60, PAD_DAYS = 30;
  let padCopy = null, padFor = '';
  const padKey = () => `ledger_pad_${bizId}_${currentUser.uid}`;
  function pad(){
    if(padFor !== padKey()){
      padFor = padKey(); padCopy = null; mathLast = null;
      try{ padCopy = JSON.parse(localStorage.getItem(padFor)); }catch(e){}
      padCopy = Object.assign({ sums: [], names: {}, figures: [], draft: null, on: 0 }, padCopy);
      padCopy.sums = padCopy.sums.filter(x => x.atMs > Date.now() - PAD_DAYS * 86400e3);
      const l = padCopy.sums[padCopy.sums.length - 1]; if(l && l.v !== undefined) mathLast = { v: l.v, money: l.money };
    }
    return padCopy;
  }
  function padSave(){ try{ localStorage.setItem(padFor, JSON.stringify(padCopy)); }catch(e){} }
  // Every sum answered is kept, with when it was done.
  function padKeep(sum){
    const p = pad(); if(sum.last) mathLast = sum.last;
    if(p.on) p.on = Date.now();
    p.sums.push({ q: sum.q, text: sum.text, how: sum.lines.find(l => / = /.test(l)) || sum.lines[0] || '', atMs: Date.now(), ...(sum.last || {}) });
    p.sums = p.sums.slice(-PAD_SUMS); padSave();
  }
  const padMoney = (v, money) => money ? (v < 0 ? '−' : '') + fmt(Math.abs(v)) : mathShow(v);
  const padRow = x => [x.how && x.how.length < 60 ? x.how.replace(/ = .*$/, '') : x.q, x.text.length < 40 ? x.text : padMoney(x.v, x.money)];
  const PAD_NEXT = ['Show my calculations', 'Work out my report'];
  // ---- the report draft ----
  const draftName = d => PART_NAMES[d.part];
  // Gone once that report is saved, or its day has passed.
  function padDraft(){
    const p = pad(), d = p.draft; if(!d) return null;
    if((counts[d.day] || {})[d.part] || (d.day !== dayKey(new Date()) && d.part !== 'closing')){ p.draft = null; padSave(); return null; }
    return d;
  }
  const draftItems = d => countTerminals().map(t => ({ id: 't:' + (t.id || t.name), name: t.name })).concat({ id: 'cash', name: 'Cash at hand' }).map(x => ({ ...x, v: d.got[x.id] }));
  const draftSum = v => money2([].concat(v).reduce((a, n)=> a + n, 0));
  // The report this one is measured from: when it was taken, and how it came out itself.
  function sinceOf(day, part){
    const b = measuredFrom(day, part), x = counts[day][part]; if(!b) return null;
    const c = counts[day], base = comparedWith(c, part), at = base ? { day, part: base } : x.from;
    return { from: b.from, name: b.name, day: at.day, part: at.part, off: diffOf(at.day, at.part) };
  }
  function draftCheck(d){
    const terminals = countTerminals().map(t => ({ id: t.id || t.name, name: t.name, amount: d.got['t:' + (t.id || t.name)] })), c = counts[d.day], data = { cash: draftSum(d.got.cash), cashParts: [].concat(d.got.cash), terminals, by: currentUser.uid, atMs: Date.now() };
    fillReport(data, d.day, d.part, c || {}, partBefore(c || {}, d.part));
    const doubt = countDoubts(d.day, d.part, data), out = { doubt, pending: data.pending || 0 };
    counts[d.day] = Object.assign({}, c, { [d.part]: data });
    try{ const x = countCompare(d.day, d.part); Object.assign(out, { total: x.total, base: x.base, before: x.base ? balances(c[x.base]) + (savedPending(c[x.base]) || 0) : null, profit: x.profit, corrected: x.corrected, putIn: x.putIn || 0, took: x.took || 0, loan: x.loan, expected: x.expected, diff: diffOf(d.day, d.part), v: verdictOf(d.day, d.part), why: whyOff(d.day, d.part), m: sinceOf(d.day, d.part) }); }
    finally{ if(c) counts[d.day] = c; else delete counts[d.day]; }
    return out;
  }
  function draftSay(d, first){
    const items = draftItems(d), left = items.filter(x => x.v === undefined), have = items.filter(x => x.v !== undefined), rows = have.map(x => [x.name, fmt(draftSum(x.v))]), name = draftName(d), day = d.day === dayKey(new Date()) ? '' : ` for ${dayText(d.day)}`;
    d.ask = left.length ? left[0].id : null; d.seen = Date.now(); padSave();
    if(left.length){
      if(have.length) rows.push(['So far', fmt(money2(have.reduce((a, x)=> a + draftSum(x.v), 0))), 1]);
      return { text: `${first || ''}${left[0].id === 'cash' ? 'How much cash is at hand?' : `How much is in ${left[0].name}?`}`, draft: `${name} report${day}`, rows, lines: [left[0].id === 'cash' ? 'If it is in several places, send each one: 50,000 + 20,000 + 4,500.' : have.length ? '' : 'You can type a sum, or several at once, such as: OPay 90,000, cash 45,000.', left.length > 1 && have.length ? `Still needed: ${left.map(x => x.name).join(', ')}.` : ''].filter(Boolean), next: have.length ? ['Leave it for later'] : [] };
    }
    const x = draftCheck(d), own = role === 'owner', lines = [];
    if(d.got.cash.length > 1) lines.push(`Cash: ${d.got.cash.map(fmt).join(' + ')}.`);
    rows.push(['Pending', fmt(x.pending)], ['Total', fmt(x.total), 1]);
    // Staff aren't shown what it is measured against until it's saved, here as on the form: the count must be what was really there.
    if(x.base && own){
      rows.push([`${PART_NAMES[x.base]} total`, fmt(money2(x.before))], ['Profit logged since', signedFmt(x.profit)], ...[['Pending corrected', x.corrected], ['Added by the owner', x.putIn], ['Taken out by the owner', -x.took], [(x.loan || {}).name || 'Deducted', -((x.loan || {}).amount || 0)]].filter(k => k[1]).map(([k, n]) => [k, signedFmt(n)]));
      rows.push(['Should have', fmt(x.expected), 1]);
    } else if(x.diff && own) rows.push(['Should have', fmt(money2(x.total - x.diff)), 1]);
    if(own && x.v && x.v.cls !== 'ok') (x.why || []).slice(0, 2).forEach(w => lines.push(w.text));
    if(x.doubt && !lines.includes(x.doubt)) lines.push(x.doubt + ' Check it before you save.');
    if(!own && !x.doubt) lines.push('Nothing looks wrong with the figures. Ledger will tell you if it balances once it is saved.');
    return { text: own && x.v ? `${first || ''}${name}: ${x.v.text.replace(' ✓', '')}.` : `${first || ''}Your ${name} report comes to ${fmt(x.total)}.`, draft: `${name} report${day}`, rows, lines, say: `This is a draft. It is not in Daily Reports yet.`, next: ['Put it in Daily Reports', 'What should I check?', 'Change cash at hand', 'Start the report again'] };
  }
  // Wanting to work out a report, however it's said: "calculate the morning acc before I open", "let me see what I have
  // before we start", "we are about to close". Asking about a saved one ("check the morning report") is not that.
  function draftWanted(said){
    const any = re => re.test(said);
    if(any(/ (who|when|why|did|didnt|not|was|were|download|pdf|send|password|email|yesterday|last (week|month)) | (customers?|bank|his|her|their|new|an?|staff) (bank )?(account|acc) | (account|acc) (number|name|details?|statement|officer|balance of) | (close|open) (the |this |my )?(calculator|settings|app|ledger|chat|account with) /)) return false;
    const acc = any(/ (reports?|accounts?|accs?|accts?|accounting|books|shift|figures?|balancing) /), part = any(/ (morning|afternoon|evening|night|opening|closing) /), doing = any(/ (calculat\w*|calc|work(ing)? ?out|prepar\w*|creat\w*|make|mak|do|doing|start\w*|draft|build|balance|balancing|begin|count\w*|enter\w*|write|writing|fill|sum|add|tally|settle|reconcile|arrange|carry( it)? out|run|finish|rush) /);
    const have = any(/ (what|how much|everything|all|the money|the cash|money|cash|balances?|terminals?) (all )?(is |that |it |are )?(i|we|the shop|dey|with me|at hand|on ground|in the shop)( now)?( get| have| has| dey| hold)? /) || any(/ (my|our|the) (balances?|money|cash|terminals?) /), before = any(/ (before|b4|then|until) .*(open\w*|clos\w*|start\w*|resum\w*|save|submit|enter|customers?|leave|go home|hand over|work) /);
    if(any(/ rough /) && (acc || part)) return true;
    if(acc && doing && (part || before || any(/ (here|first|inside|with you|in this chat|on this chat|in here|in there) /) || any(/ (my|our|the|today|todays) (daily |own )?(reports?|accounts?|accs?|accts?|books|shift) /))) return true;
    if(doing && part && any(/ (first|before|now|here|own) /) && said.trim().split(' ').length < 12 && !any(/ (profit|sales|charges?|transactions?|story|prayer|good) /)) return true;
    if((have || acc) && (before || any(/ (on ground|at hand) (now|first|today) /)) && !any(/ (profit|sales|owes?|owing|pay|salary|charge) /)) return true;
    if(doing && any(/ (everything|all) (that )?(i|we) (have|get)( now| here| at hand)* $/)) return true;
    // "Morning acc", "opening account": on its own, when it isn't in yet.
    if(/^ (the |todays |my )?(morning|afternoon|evening|night|opening|closing) (acc|acct|account|accounts|accounting|balancing)( first| now| please| here)? $/.test(said)){ const p = draftPart(said), c = counts[dayKey(new Date())] || {}; return !!p && !c[p]; }
    return any(/ (about to|ready to|want to|wan|wanna|going to|time to|lets|let us|its time to|preparing to) (open|close|resume|start work|hand over)( up)?( the| my| our)?( shop| store| kiosk| work)?( now| today| for the day| for today| up)* $/);
  }
  const draftPart = said => askPart(said.trim().split(' ')) || (/ opening | (before|to|lets|let us) (i |we |you )?(open|resume|start work) | b4 (i |we )?open | wan open /.test(said) ? 'opening' : / closing | (close|closing) (the shop |shop |up )?for (the day|today) /.test(said) ? 'closing' : null);
  // Which report comes next: the first one not saved after the latest, near this time of day.
  function draftStart(words, said, q){
    const p = pad(), today = dayKey(new Date()), yes = words.includes('yesterday') || words.includes('yesterdays'), day = yes ? askWhen(['yesterday']).day : today, c = counts[day] || {}, main = PARTS.filter(x => !isHandover(x)), h = new Date().getHours(), last = main.filter(x => c[x]).pop(), open = main.filter(x => !c[x] && (!last || main.indexOf(x) > main.indexOf(last)));
    const asked = draftPart(said), part = yes ? (open.includes('closing') ? 'closing' : null) : asked ? (open.includes(asked) ? asked : null) : open.find(x => ({ opening: 10, afternoon: 15, evening: 20, closing: 24 })[x] > h) || open[open.length - 1];
    if(!part) return { text: yes ? "Yesterday's Night report is already saved." : asked ? `The ${PART_NAMES[asked]} report ${c[asked] ? 'is already saved' : "can't be added now, because a later one is saved"}.` : "Today's reports are all saved.", lines: ['A saved report can only be corrected in Daily Reports, while it is still open to edit.'], next: [...(!yes && open.length ? [`Work out the ${PART_NAMES[open[0]]} report`] : []), 'Tell me about the ' + PART_NAMES[(asked && c[asked] ? asked : last) || 'closing'].toLowerCase() + ' report', 'Let me calculate here first'] };
    const was = padDraft();
    if(was && was.part === part && was.day === day && Object.keys(was.got).length && !/ (again|new|afresh|over) /.test(said)) return draftSay(was, "Let's go on from where you stopped. ");
    p.draft = { day, part, got: {}, ask: null, atMs: Date.now() }; p.on = 0; padSave();
    // Figures sent along with it: "calculate morning acc, Moniepoint 250,000, cash 40,000".
    const along = /\d{3}/.test(q || '') && padNamed(q.split(/,(?!\d{3})|[;\n]|\.\s|:\s/).filter(x => /\d/.test(x)).join(', '), p.draft);
    if(along && along.got) Object.assign(p.draft.got, along.got);
    return draftSay(p.draft, `Let's work out the ${PART_NAMES[part]} report. `);
  }
  // "I think someone sent 5,100 and hasn't collected cash": what that would do to the count, weighed against how far
  // off it is. `by` is what it adds to the count: cash still here is more than there should be, cash gone is less.
  const REASONS = [
    { up: 1, re: / (sent|send|paid|transfer(red)?|deposited|withdrew|withdrawn?|pos) .*(hasnt|havent|not|didnt|did not|wasnt|isnt|werent|never|yet to|without|forgot( to)?) .*(collect\w*|take|taken|taking|pick\w*|come for|given|give|got|get|receive\w*) .*(cash|money|it|change) | (hasnt|havent|not|didnt|wasnt|never|yet to) .*(collect\w*|pick\w*|come for) .*(cash|money) | (i|we) (havent|have not|didnt|did not|never|yet to|forgot to) .*(give|given|gave|pay|paid) .*(him|her|them|customer|cash) | (cash|money) .*(hasnt|havent|not|didnt|wasnt|isnt|never|yet to) .*(given|collected|taken|picked) /, fact: a => `A customer is owed ${a} in cash. They sent the money and have not collected it.`, what: a => `A customer who sent ${a} and has not collected it leaves that cash with you`, keep: a => `Put ${a} apart for the customer, with their name and the time. It is not the shop's money.` },
    { up: -1, re: / (transfer|alert|payment|money|it|he|she|they|customer|person) .*(hasnt|havent|not|didnt|did not|never|yet to|still) .*(enter\w*|land\w*|comes?|came|coming|drop\w*|reflect\w*|arriv\w*|show\w*|sent|send|transfer\w*) | (gave|given|collected|took) .*(cash|money) .*(hasnt|havent|not|didnt|never|yet to|before|without) .*(paid|pay|sent|send|transfer\w*|enter\w*|land\w*) | (terminal|history|moniepoint|opay|alert) .*(no|not|didnt|cant|dont|never) .*(see|seen|find|found|came|come|enter\w*|land\w*|there|inside) | (no|not|didnt|cant|dont|never) .*(see|seen|find|found|came|come|enter\w*|land\w*|there) .*(terminal|history|moniepoint|opay|alert) /, fact: a => `${a} in cash was given out before the money came in. Check that it arrives.`, what: a => `Cash of ${a} given out before the money came in`, keep: () => "Check the terminal's own history. If it has still not come in, call the customer." },
    { up: 1, re: / (paid|pays|pay) (me |us )?(back|their debt|his debt|her debt|what (he|she|they) owes?) .*(not|didnt|havent|forgot|never) .*(record\w*|enter\w*|writ\w*|log\w*|mark\w*|add\w*) | (not|didnt|havent|forgot( to)?|never) .*(record\w*|enter\w*|mark\w*|log\w*|writ\w*) .*(paid back|payment|debt) /, fact: a => `A debt of ${a} was paid back and is not recorded in Pending yet.`, what: a => `A debt of ${a} paid back and not recorded`, keep: () => 'Record it in Pending, then the count and Pending agree.' },
    { up: -1, count: 1, re: / (forgot|didnt|did not|havent|not) .*(to )?(count|counted|add|added|include|included) .*(cash|drawer|bag|box|purse|safe|pocket|envelope|coins?) | (more|another|other|extra) .*(in|inside|at) (the |my |another |other )*(drawer|bag|box|purse|safe|pocket|envelope|house|home) /, fact: a => `${a} in cash was left out of the count.`, what: a => `Cash of ${a} that was not counted`, keep: () => 'Add it to the count.' },
    { up: -1, re: / (credit|owes?|owing|pending|lent|loaned) .*(not|didnt|havent|forgot|never) .*(record\w*|enter\w*|add\w*|writ\w*|log\w*|pending) | (not|didnt|havent|forgot( to)?|never) .*(add|put|enter|record|write|log)\w* .*(pending|credit) /, fact: a => `${a} was given on credit and is not in Pending yet.`, what: a => `${a} given on credit and not added to Pending`, keep: () => 'Add the customer to Pending, with the amount and the date.' },
    { up: -1, re: / (bought|buy|spent|spend|used|removed|took|take|taken|gave|given|paid) .*(fuel|diesel|petrol|light|nepa|food|transport|data|water|from (the )?(cash|drawer|money|shop)|out of|for (the )?(shop|rent|repairs?)|owner|boss|oga|madam|expenses?) /, fact: a => `${a} was taken from the cash and not written down.`, what: a => `${a} taken from the cash and not written down`, keep: () => 'Write down who took it and what it was for. Money the owner took out goes in Capital.' }
  ];
  // What the conversation has settled, one sentence for each amount: it goes to the next person with the report.
  function fact(d, a, text){ d.facts = (d.facts || []).filter(f => f.a !== a).concat({ a, text }).slice(-4); padSave(); }
  const factsSay = d => (d.facts || []).map(f => f.text).join(' ');
  function draftWhy(d, q, said){
    if(!d.seen || d.seen < Date.now() - 45 * 60000 || draftItems(d).some(x => x.v === undefined)) return null;
    const own = role === 'owner', nums = (mathPlain(q).match(/\d+(\.\d+)?/g) || []).map(Number).filter(n => n >= 50), name = `${draftName(d)} report`;
    const total = / (total|sum|addition|adding|calculation|figures?|count) .*(correct|right|okay|ok|accurate|complete|good|balanced?) | (correct|right) (total|sum|figure) /.test(said) && !/ (not|isnt|wrong) (correct|right|balanced?) /.test(said);
    if(total && (!nums.length || nums.length === 1)){
      const x = draftCheck(d), why = d.why && d.why.sum === x.total ? d.why : null, off = own && x.diff !== null && Math.abs(x.diff) >= 1;
      const asked = nums[0], sum = !asked || Math.abs(asked - x.total) < 1, rows = [['Total', fmt(x.total), 1]];
      if(own && x.diff !== null){ rows.push(['Should have', fmt(money2(x.total - x.diff))]); if(off) rows.push([x.diff < 0 ? 'Short by' : 'Over by', fmt(Math.abs(x.diff)), 1]); if(off && why){ rows.push([why.by > 0 ? 'Belongs to the customer' : 'Your reason', signedFmt(-why.by)]); const rest = money2(x.diff - why.by); rows.push([rest < 0 ? 'Then short by' : rest > 0 ? 'Then over by' : 'Then', rest ? fmt(Math.abs(rest)) : 'Balanced', 1]); } }
      const text = !sum ? `No. Your figures add up to ${fmt(x.total)}, not ${fmt(asked)}.` : off ? `The adding is right, but the ${draftName(d)} count is not. It is ${x.diff < 0 ? 'short' : 'over'} by ${fmt(Math.abs(x.diff))}.` : own && x.diff !== null ? 'Yes, the adding is right and it balances.' : `Yes, your figures add up to ${fmt(x.total)}.`;
      const lines = off && why && !why.fits ? [`The ${fmt(why.a)} you mentioned doesn't explain it.`] : off && why ? [`The ${fmt(why.a)} you mentioned would explain ${Math.abs(money2(x.diff - why.by)) < 1 ? 'all of it' : 'most of it'}. Check that it really happened.`] : [];
      if(!own) lines.push('Whether it balances is shown once it is saved.');
      return { total: true, text, draft: name, rows, lines, say: 'This is a draft. It is not in Daily Reports yet.', next: ['What should I check?', 'Change cash at hand', 'Put it in Daily Reports'] };
    }
    if(nums.length !== 1 || /^ (how|what|who|when|where|which|did|do|does|show|tell) /.test(said)) return null;
    const why = REASONS.find(x => x.re.test(said)); if(!why) return null;
    const a = nums[0], by = why.up * a, amt = fmt(a), x = draftCheck(d), diff = x.diff, up = by > 0 ? 'higher' : 'lower', does = `${why.what(amt)}, so the count comes out ${amt} ${up}.`, next = [...(why.count ? [`Add ${a.toLocaleString('en-US')} to cash`] : []), 'What should I check?', 'Change cash at hand'];
    const out = (text, lines, rows) => ({ text, draft: name, rows: rows || [], lines, say: 'This is a draft. It is not in Daily Reports yet.', next });
    fact(d, a, why.fact(amt));
    // Staff aren't told before saving how far off it is, so only which way it pulls.
    if(!own || diff === null) return out(`That would make the count ${amt} ${up} than it should be.`, [does, why.keep(amt), ...(own ? [] : ['Tell the owner. Whether it balances is shown once it is saved.'])]);
    const rest = money2(diff - by), near = Math.abs(rest) <= Math.max(100, Math.abs(diff) * .1), same = diff * by > 0, side = n => n < 0 ? `short by ${fmt(-n)}` : `over by ${fmt(n)}`;
    d.why = { a, by, sum: x.total, fits: same && near }; padSave();
    const rows = [[diff < 0 ? 'Short by' : diff > 0 ? 'Over by' : 'Now', diff ? fmt(Math.abs(diff)) : 'Balanced'], ['That would make it', signedFmt(by)], [rest ? `${rest * diff > 0 ? 'Still' : 'Then'} ${rest < 0 ? 'short' : 'over'} by` : 'Left', rest ? fmt(Math.abs(rest)) : '₦0', 1]];
    if(same && near) return out(Math.abs(rest) < 1 ? 'Yes, that would explain all of it.' : `That would explain nearly all of it. ${fmt(Math.abs(rest))} is left.`, [does, why.keep(amt), 'Check that it really happened before you save.'], rows);
    if(same && Math.abs(by) < Math.abs(diff)) return out(`That explains only part of it. You would still be ${side(rest)}.`, [does, why.keep(amt)], rows);
    if(same) return out(`That is more than the difference. You would then be ${side(rest)}.`, [does, why.keep(amt)], rows);
    // The wrong way round: it hides a bigger difference. The opposite may be what happened.
    rows[2][0] = rest < 0 ? 'Really short by' : 'Really over by';
    const turned = REASONS[by > 0 ? 1 : 0], back = money2(diff + by), other = diff && Math.abs(back) <= Math.max(100, Math.abs(diff) * .1) && (why === REASONS[0] || why === REASONS[1]);
    return out(`${diff ? "No, that doesn't explain it. It" : 'It balances now, so that'} would mean you are really ${side(rest)}.`, [does, ...(other ? [`Could it be the other way round? ${turned.what(amt)} would explain ${Math.abs(back) < 1 ? 'all of it' : `all but ${fmt(Math.abs(back))}`}.`, "Check the terminal's own history for it."] : []), why.keep(amt)], rows);
  }
  // "Just checked the terminal, someone sent 5,100": the money is in. What it does to the count turns on whether their
  // cash was given, so that is asked, after looking for it in the log (as the amount, or the amount and its fee).
  const SENT_IN = / (sent|sends|send|transferred|deposited|credited|received|came|entered|landed|dropped|reflected|alert) /, SENT_NOT = / (hasnt|havent|didnt|did not|not|never|no|without|if|how|what|who|when|where|why|which|can|should|remind|call|fake|yesterday|(i|we|owner|boss|oga|madam) (just |have |already )?(sent|send|transferred|deposited)|(sent|send) (it |money )?(out|to)) /;
  const SENT_NEXT = ['The cash was given', 'They have not collected it'];
  function sentLogged(a, since){
    const from = since || Date.now() - 18 * 3600e3, t = transactions.filter(x => !x.deleted && /Withdraw/.test(x.type) && Date.parse(x.date) > from && (role === 'owner' || x.loggedBy === currentUser.uid) && (Math.abs(x.amount - a) < .01 || Math.abs(x.amount + (x.customerFee || 0) - a) < .01)).pop();
    return t ? { yes: true, text: `A withdrawal of ${fmt(t.amount)} with a service fee of ${fmt(t.customerFee || 0)} was logged ${dayKey(new Date(t.date)) === dayKey(new Date()) ? 'at' : 'on'} ${handAt(Date.parse(t.date))}. Check that it is this one.` } : { yes: false, text: role === 'owner' ? `No withdrawal of ${fmt(a)} is logged since.` : `You have not logged a withdrawal of ${fmt(a)}.` };
  }
  // When something happened, from "yesterday at 10:06pm", "last night", "this morning at 7". at: null when only the day is known.
  function saidWhen(q, said){
    const m = q.toLowerCase().replace(/(\d)\.(\d\d) ?(?=[ap]m)/, '$1:$2').match(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b|\b(\d{1,2}):(\d{2})\b/), night = / (last night|yesterday night|yesternight) /.test(said), back = night || / (yesterday|yday|yestaday) /.test(said) ? 1 : 0;
    if(!m && !back) return null;
    const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - back);
    if(!m) return { day: dayKey(day), at: null, text: night ? 'last night' : 'yesterday' };
    let h = Number(m[1] || m[4]); const min = Number(m[2] || m[5] || 0); if(h > 23 || min > 59) return null;
    if(m[3]) h = h % 12 + (m[3] === 'p' ? 12 : 0); else if(night && h < 12 && h > 4) h += 12;
    day.setHours(h, min); let at = day.getTime(); if(at > Date.now() + 60000 && !back) at -= 86400e3;
    return { day: dayKey(new Date(at)), at, text: `${dayKey(new Date(at)) === dayKey(new Date()) ? '' : 'yesterday '}at ${logTimeFormat.format(new Date(at))}` };
  }
  // "Someone sent 5,100 yesterday at 10:06pm, which was counted in our total, but the cash wasn't given": the money of a
  // customer that was already inside the report this one is measured from. That total was too high by it, so once the
  // cash is gone the next count comes out short by exactly that much, though nothing is lost.
  const BEFORE_GONE = 'No, it was given or kept apart', BEFORE_HERE = 'Yes, it is still there';
  function draftBefore(d, q, said){
    const p = pad(), full = d && !draftItems(d).some(x => x.v === undefined); if(!full) return null;
    const own = role === 'owner', done = a => ({ lines: [], next: ['What should I check?', 'Change cash at hand', 'Put it in Daily Reports'], draft: `${draftName(d)} report`, say: 'This is a draft. It is not in Daily Reports yet.', ...a });
    const nums = (mathPlain(q.replace(/\b\d{1,2}([:.]\d{2})?\s*[ap]\.?m\b|\b\d{1,2}:\d{2}\b/gi, ' ')).match(/\d+(\.\d+)?/g) || []).map(Number).filter(n => n >= 50);
    // The money already spoken of: an answer to the question just asked, or any time later when its amount is named.
    const open = p.sent && p.sent.before && p.sent.atMs > Date.now() - 15 * 60000 ? p.sent : null, was = open || (d.known && nums[0] === d.known.a ? d.known : null), named = was && nums.length === 1 && nums[0] === was.a;
    if(was && (named || !nums.length) && !(named && saidWhen(q, said)) && said.trim().split(' ').length < (named ? 26 : 12) && !/ (what|how|why|when|where|which|much|many|note) /.test(said)){
      const gone = / (given|gave|kept apart|keep apart|apart|removed|took it out|took out|left (it|them) out|collected|gone|not there|not in|separate\w*|aside) /.test(said) && !/ (not|hasnt|havent|never|wasnt) (been |yet )?(given|collected|gave|collect) /.test(said) || /^ (no|nope) /.test(said), here = askYes(q) || / (still|inside|there|in the box\w*|counted|not collected|hasnt|havent|wasnt) /.test(said);
      if(!gone && !here) return null;
      const x = draftCheck(d), diff = own ? x.diff : null, a = was.a, amt = fmt(a), of = `the ${was.before} total`; p.sent = null; d.known = was; const term = (draftItems(d).find(i => i.id !== 'cash' && said.includes(' ' + askWords(i.name).join(' ') + ' ')) || {}).name;
      if(!gone){
        fact(d, a, `A customer is still owed ${amt}, sent ${was.when}. The money is in ${term || 'the terminal'} and their cash has not been given. When they collect it the count drops by ${amt}, and that is not a shortage.`);
        if(diff) return done({ text: diff < 0 ? `Then the ${fmt(-diff)} is still missing, and ${amt} of what you have belongs to the customer.` : `Then you are still over by ${fmt(diff)}, and ${amt} of what you have belongs to the customer.`,
          rows: [['Your total', fmt(x.total)], ["The customer's", '−' + amt], ["The shop's own", fmt(money2(x.total - a)), 1], ['Should have, without it', fmt(money2(x.total - diff - a))], [diff < 0 ? 'Still short by' : 'Still over by', fmt(Math.abs(diff)), 1]],
          lines: [`The ${amt}${term ? ` in ${term}` : ''} is in ${of} and in this count, so it explains nothing.`, ...(was.really ? [was.really] : []), ...x.why.filter(w => w.rest !== undefined).slice(0, 2).map(w => w.text), 'When the customer collects, the count drops by the same amount. That is not a loss.'], next: [FIND_NOTE, 'What should I check?', 'Change cash at hand'] });
        return done({ text: `Then it changes nothing here. ${amt} of what you have belongs to the customer.`, lines: [`The ${amt} is in ${of} and in this count, so the two agree.`, 'Put it apart, with their name and the time.'], next: [FIND_NOTE, 'What should I check?', 'Change cash at hand'] });
      }
      const rest = diff === null ? null : money2(diff + a), near = rest !== null && Math.abs(rest) <= Math.max(100, Math.abs(diff) * .1);
      fact(d, a, `${amt} in ${of} was a customer's money, sent ${was.when}. It has since been given out or kept apart, so this count is ${amt} lower. It is not lost.`);
      const log = `If the cash was given to them, check that the withdrawal is logged, so its service fee is counted.`;
      if(diff === null) return done({ text: `Then this count is ${amt} lower because of it, and nothing is lost.`, lines: [`That ${amt} was the customer's, never the shop's.`, log, 'Whether it balances is shown once it is saved.'] });
      return done({ text: near ? Math.abs(rest) < 1 ? 'Then nothing is missing. That explains all of it.' : `Then nothing much is missing. Only ${fmt(Math.abs(rest))} is left to explain.` : diff < 0 && rest < 0 ? `That explains ${amt} of it. You are still short by ${fmt(-rest)}.` : `Then you are really over by ${fmt(rest)}.`,
        rows: [[diff < 0 ? 'Short by' : 'Over by', fmt(Math.abs(diff))], [`Customer's money in ${of}`, fmt(a)], [Math.abs(rest) < 1 ? 'Left' : rest < 0 ? 'Really short by' : 'Really over by', fmt(Math.abs(rest)), 1]], lines: [...(was.really ? [was.really] : []), log], next: [FIND_NOTE, 'Put it in Daily Reports', 'What should I check?'] });
    }
    if(nums.length !== 1 || !/ (sent|sends|send|paid|transferred|transfer|deposited|withdrew|came|entered|landed|dropped|received|alert) /.test(said) || /^ (how|what|who|when|where|which|did|do|does|show|tell|why|i sent|we sent) /.test(said) || /\?\s*$/.test(q)) return null;
    const x = draftCheck(d), m = x.m, when = saidWhen(q, said), a = nums[0], amt = fmt(a); if(!m) return null;
    const counted = / (counted|included|added|inside|part of|in) .*(total|report|balance|count|account|figure|capital) /.test(said), before = when ? when.at ? when.at < m.from : when.day < dayKey(new Date(m.from)) || (when.day === dayKey(new Date(m.from)) && dayKey(new Date()) !== when.day) : counted && / (before|last|previous|earlier) /.test(said);
    if(!before) return null;
    const uncollected = REASONS[0].re.test(said), diff = own ? x.diff : null, rest = diff === null ? null : money2(diff + a), at = when ? when.text : `before the ${m.name} report`;
    // Their money came in during that report's own time, so it made that one look better than it was.
    const prior = own && m.off !== null && uncollected && when && when.at && handOffAt(m) < when.at ? money2(m.off - a) : null, side = n => Math.abs(n) < 1 ? 'balanced' : `${n < 0 ? 'short' : 'over'} by ${fmt(Math.abs(n))}`;
    p.sent = { a, atMs: Date.now(), before: m.name, when: at, really: prior === null ? '' : `${m.name} was really ${side(prior)}, not ${side(m.off)}, because the ${amt} was not the shop's.` };
    fact(d, a, `A customer sent ${amt} ${at}, and it was counted in the ${m.name} total${uncollected ? ' before their cash was given' : ''}.`);
    return done({ text: `So ${amt} of the ${m.name} total was the customer's. Is that cash still in the boxes you counted?`,
      lines: [`${m.name} was taken at ${handAt(m.from)}, after the money came in, so it was counted as the shop's.`, ...(diff !== null && diff < 0 && Math.abs(rest) <= Math.max(100, Math.abs(diff) * .1) ? [`If it has been given out or kept apart since, that explains ${Math.abs(rest) < 1 ? 'all' : `all but ${fmt(Math.abs(rest))}`} of the ${fmt(-diff)}.`] : ['If it has been given out or kept apart since, this count is lower by that much.']), 'If it is still in the boxes, it explains nothing.'], next: [BEFORE_GONE, BEFORE_HERE] });
  }
  // When the report before that one was taken.
  function handOffAt(m){ const c = counts[m.day], b = c && comparedWith(c, m.part), f = c && c[m.part].from, was = b ? c[b] : f && (counts[f.day] || {})[f.part]; return was ? profitTakenAt(was) : Infinity; }
  // "Leave a note about your findings": what was worked out here, in a few sentences.
  function findSay(d){
    if(!d || draftItems(d).some(x => x.v === undefined)) return '';
    const x = role === 'owner' ? draftCheck(d) : null, off = x && x.v && x.v.cls !== 'ok' && x.diff !== null && Math.abs(x.diff) >= 1 ? `The ${draftName(d)} count came out ${x.v.text[0].toLowerCase() + x.v.text.slice(1).replace('+', '')}.` : '', lead = off && x.diff < 0 ? x.why.find(w => w.rest !== undefined && !(d.facts || []).some(f => Math.abs(Math.abs(x.diff) - f.a) < 100 && /not lost/.test(f.text))) : null;
    return [off, factsSay(d) || (off && !lead ? 'Nothing found yet explains it.' : ''), lead ? `To check: ${lead.text}` : ''].filter(Boolean).join(' ');
  }
  const FIND_NOTE = 'Leave a note about your findings';
  // "What have we found so far?": the conversation, summed up.
  function draftSoFar(d, said){
    if(!/ (what (have|did) (we|you|i) (found|find|got|get|work\w* out|understand)|(your|the|our) findings|summar\w+|sum it up|recap|where are we|so far|what do you think|what happened (here|then|to it)|whats (left|missing|remaining)|what is (left|missing|remaining)|explain (it|this|the (shortage|difference))) /.test(said) || draftItems(d).some(x => x.v === undefined)) return null;
    const x = draftCheck(d), own = role === 'owner', facts = (d.facts || []).map(f => f.text), leads = own ? (x.why || []).filter(w => w.rest !== undefined).slice(0, 2).map(w => w.text) : [];
    return { text: own && x.v ? `${draftName(d)}: ${x.v.text.replace(' ✓', '')}. Here is what we have so far:` : facts.length ? 'Here is what we have so far:' : 'Nothing is noted yet.', draft: `${draftName(d)} report`, rows: [['Total', fmt(x.total)], ...(own && x.diff !== null ? [['Should have', fmt(money2(x.total - x.diff))]] : [])], lines: [...facts, ...leads, ...(facts.length || leads.length ? [] : ['Tell me anything you remember: money sent, cash given out, or something not written down.'])], say: 'This is a draft. It is not in Daily Reports yet.', next: [...(facts.length || (own && x.v) ? [FIND_NOTE] : []), 'What should I check?', 'Change cash at hand'] };
  }
  function draftSent(d, q, said){
    const p = pad(), full = d && !draftItems(d).some(x => x.v === undefined) ? d : null, done = a => ({ lines: [], next: full ? ['What should I check?', 'Change cash at hand'] : d ? ['Continue my report'] : ['Work out my report'], ...a, ...(full ? { draft: `${draftName(d)} report`, say: 'This is a draft. It is not in Daily Reports yet.' } : {}) });
    const x = full && role === 'owner' ? draftCheck(full) : null, diff = x && x.diff !== null ? x.diff : null;
    if(p.sent && !p.sent.before && p.sent.atMs > Date.now() - 15 * 60000 && !/\d/.test(q) && said.trim().split(' ').length < 11 && !/ (who|what|how|why|when|where|which|much|many) /.test(said)){
      const a = p.sent.a, amt = fmt(a), no = /^ (no|not yet|nope|not) | (not|hasnt|havent|didnt|never|yet to|still) .*(collect\w*|given|give|gave|take|taken|pick\w*|come|came|get|got)/.test(said), yes = askYes(q) || / (cash|money|it|them|him|her) .*(given|collected|gave|paid)|(gave|given|collected|took|paid) .*(cash|money|it|them|him|her) |^ (given|collected) /.test(said);
      if(no || yes){ p.sent = null; padSave(); }
      if(no) return (full && draftWhy(full, `someone sent ${a} and has not collected cash`, ` someone sent ${a} and has not collected cash `)) || done({ text: `Then ${amt} of the cash with you is theirs.`, lines: ["Put it apart, with their name and the time. It is not the shop's money.", 'Call them if you have their number.'] });
      if(yes){
        if(full) fact(full, a, `${amt} came in and the cash was given.`);
        const log = sentLogged(a), lines = [log.text, ...(log.yes ? [] : ['If it is not in the log under another amount, log it, so its service fee is counted.'])];
        // Typed before it landed, the terminal's balance is short by all of it.
        const old = 'If a terminal\'s balance was typed before the money came in, check it and type it again.', fits = diff !== null && diff < 0 && Math.abs(diff + a) <= Math.max(100, Math.abs(diff) * .1);
        if(diff === null) return done({ text: 'Good. The money is in the terminal and the cash is gone, so they balance each other.', lines: full ? [...lines, old] : lines });
        return done({ text: fits ? `This may be your ${fmt(-diff)}. Check that terminal's balance again.` : diff ? `Then it does not explain the ${fmt(Math.abs(diff))}. The money came in as the cash went out.` : 'Good. That balances, and so does your count.', lines: [...(fits ? [`If the balance you typed was from before the ${amt} came in, it is ${amt} too low.`, 'Type the balance again, with the name of the terminal, and I will work it out.'] : []), ...lines] });
      }
    }
    const nums = (mathPlain(q).match(/\d+(\.\d+)?/g) || []).map(Number).filter(n => n >= 50);
    if(nums.length !== 1 || !SENT_IN.test(said) || SENT_NOT.test(said) || /\?\s*$/.test(q)) return null;
    const a = nums[0], amt = fmt(a), log = sentLogged(a, x && x.m && x.m.from), short = diff !== null && diff < 0;
    p.sent = { a, atMs: Date.now() }; padSave();
    return done({ text: `So ${amt} came in. Was their cash given?`, lines: [log.text, `Not collected: ${amt} of the cash with you is theirs${short ? ', and the shortage is bigger than it looks' : ''}.`, `Given: the money in the terminal replaces the cash${short ? ', unless you typed that balance before it came in' : ''}.`], next: SENT_NEXT });
  }
  // ---------- Handing over: what the next person should know ----------
  // Two things are passed on: how the last report came out, worked out from the report itself, and the notes people
  // leave. Each is shown until it's answered with "Got it".
  const NOTE_KEEP_MS = 48 * 3600e3;
  const noteOpen = (all) => notes.filter(n => !n.done && n.by !== currentUser.uid && (!n.to || n.to === currentUser.uid || role === 'owner') && (all || !(n.seen || {})[currentUser.uid]) && n.atMs > Date.now() - NOTE_KEEP_MS).sort((a, b)=> a.atMs - b.atMs);
  // Said the plainest way there is: how much is missing, then what was counted and what it should have been.
  const handShort = (who, text, part) => `${(text.match(/₦[\d,.]*\d/) || ['Money'])[0]} was missing when ${who} counted for the ${part}${/handover/.test(part) ? '' : ' report'}.`;
  // A note keeps its writer's words; only its amounts, its ending and its full stop are put right.
  const noteTidy = text => text.replace(/(^|[^₦\d,.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?)(?![\d,]*\s+(?:customers?|people|times|transactions?|pieces?)\b)/g, '$1₦$2').replace(/\b(has|have) not (?:yet )?collected( yet)?(?=[.!]?$)/i, '$1 not collected their cash yet').replace(/[^.!?”")]$/, '$&.');
  // The first line of a note says whose it is.
  const lineHtml = l => l.includes('\n') ? `<b class="note-by">${escapeHtml(l.split('\n')[0])}</b>${escapeHtml(l.split('\n').slice(1).join(' '))}` : escapeHtml(l);
  const handAt = ms => dayKey(new Date(ms)) === dayKey(new Date()) ? logTimeFormat.format(new Date(ms)) : stampText(ms);
  // The last report, if someone else saved it and it came out short.
  function handFacts(all){
    const today = dayKey(new Date()), was = partsIn(counts[today]).length ? { day: today, part: partsIn(counts[today]).pop() } : lastReportBefore(today);
    if(!was) return null;
    const x = counts[was.day][was.part], v = verdictOf(was.day, was.part), at = firstAt(x);
    if(loggerOf(x) === currentUser.uid || x.by === currentUser.uid || at < Date.now() - NOTE_KEEP_MS || !v || v.cls !== 'short') return null;
    const key = `hand:${was.day}:${was.part}:${v.text}`;
    return !all && (pad().got || []).includes(key) ? null : { day: was.day, part: was.part, x, v, at, key, total: countCompare(was.day, was.part).total, diff: diffOf(was.day, was.part), who: nameFor(loggerOf(x)) };
  }
  function handBrief(all){
    if(!countsReady || !pendingReady) return null;
    const h = handFacts(all), l = noteOpen(all); if(!h && !l.length) return null;
    const who = [...new Set(l.map(n => nameFor(n.by)))], own = n => `${nameFor(n.by)}'s note${n.to && n.to !== currentUser.uid ? ` for ${nameFor(n.to)}` : ''} (${handAt(n.atMs)}):\n“${n.text}”`;
    return { hand: [h ? h.key : '', ...l.map(n => n.id)].join('|'), kept: true, tag: h ? 'Handover Alert' : 'Handover', text: h ? handShort(h.who, h.v.text, PART_NAMES[h.part]) : `${who.length === 1 ? who[0] : `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}`} left you ${l.length === 1 ? 'a note' : `${l.length} notes`}.`,
      lines: [...(h ? [`${h.who} counted ${fmt(h.total)}. It should have been ${fmt(money2(h.total - h.diff))}.`, `This was at ${handAt(h.at)}. The money was already missing before you took over.`] : []), ...l.slice(-6).map(own), ...(h ? ['Before you start, count all the cash and check every terminal. Write only what is really there in your own report.'] : [])], next: ['Got it', ...(h ? ['Work out my report'] : []), 'Leave a note'] };
  }
  function handGot(){
    const h = handFacts(), l = noteOpen(), p = pad(); if(!h && !l.length) return false;
    if(h){ p.got = (p.got || []).concat(h.key).slice(-20); padSave(); }
    const mine = l.filter(n => !n.to || n.to === currentUser.uid || role === 'owner'); if(mine.length){ noteSeen(mine.map(n => n.id)); mine.forEach(n =>{ n.seen = { ...(n.seen || {}), [currentUser.uid]: true }; }); }
    return true;
  }
  // What was said about the difference while the report was worked out here goes with it.
  function noteWhy(day, part){
    const d = pad().draft; if(!d || d.day !== day || d.part !== part || !factsSay(d)) return false;
    saveNote(`About the ${PART_NAMES[part]} count: ${factsSay(d)}`, null, `${day}:${part}`); return true;
  }
  const noteWho = () => Object.keys(teamNames).filter(u => u !== currentUser.uid && (u === ownerId() || (teamMembers[u] || {}).active !== false)).flatMap(u =>{ const n = teamNames[u].toLowerCase(), first = n.split(' ')[0]; return first !== n && first.length > 2 ? [[n, u], [first, u]] : [[n, u]]; }).concat([['owner', ownerId()], ['boss', ownerId()], ['oga', ownerId()]].filter(x => x[1] !== currentUser.uid)).sort((a, b)=> b[0].length - a[0].length);
  const NOTE_NEXT = '(?:(?:next|incoming|other|morning|afternoon|evening|night)(?: (?:shift|staff|person|one|cashier|attendant|team|worker))*|(?:staff|person|whoever|anyone|who) (?:that |who |is )*(?:takes?|taking|comes?|coming|resum\\w*)(?: over)?(?: next| in| after me)?|everyone|everybody|staffs?|all staffs?)';
  function noteLeave(text, to){
    const p = pad(); p.noteOn = 0; p.noteTo = null; padSave();
    text = noteTidy(text.trim().replace(/\s+/g, ' ').replace(/^./, c => c.toUpperCase()));
    if(/\b(pin|password|passcode|otp|cvv)\b[^\d]{0,20}\d{3,}/i.test(text)) return { text: "I won't pass on a PIN or a password.", lines: ['Never write one down for others. The owner can share access safely.'], next: ['Leave a note'] };
    saveNote(text, to, null);
    return { text: `Kept. I will tell ${to ? nameFor(to) : 'the next person'}.`, tag: 'Handover', lines: [`“${text}”`, 'They will see it when they open Ledger, with your name and the time.', ...(role === 'owner' ? [] : ['The owner can see it too.'])], next: ['Leave another note', 'Remove that note'] };
  }
  function noteAsk(q, words, said){
    const p = pad(), any = re => re.test(said), s = q.trim().replace(/^(?:(?:please|pls|abeg|can you|could you|i want to|i wan|i need to|help me|let me|also|and|ok|okay|now|then|so|just|you should|you can)\s+)+/i, '');
    if(any(/^ (got it|noted|seen|understood|i have seen it|i saw it|ok got it|okay got it) $/) && handGot()) return { text: `Good${chatName()}.`, lines: ['Count what you have before you start.'], next: ['Work out my report', 'Leave a note'] };
    if(any(/^ (remove|delete|cancel|take down|take off) (that|this|my|the|my last|the last) (note|message) $/)){ const n = notes.filter(x => x.by === currentUser.uid && !x.done).sort((a, b)=> a.atMs - b.atMs).pop(); if(!n) return { text: 'You have no note waiting.', lines: [], next: ['Leave a note'] }; noteDrop(n.id); n.done = true; return { text: 'That note is removed.', lines: [`“${n.text}”`], next: ['Leave a note'] }; }
    const lead = s.match(/^(?:leave|drop|write|add|make|pass|send|keep)(?: a| an| the| this| my| one| another)? (?:notes?|message|info|information)\b/i), tell = !lead && s.match(/^(?:tell|inform|remind|notify|warn|let)\b/i);
    if(lead || tell){
      let rest = s.slice((lead || tell)[0].length), to = null, found = false;
      const names = noteWho(), who = rest.match(new RegExp(`^\\s*(?:for |to |on to |across to )?(?:the |my |our )?(?:(${names.map(n => n[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '\\0'})|${NOTE_NEXT})(?![a-z0-9])`, 'i'));
      if(who){ found = true; rest = rest.slice(who[0].length); if(who[1]) to = names.find(n => n[0] === who[1].toLowerCase())[1]; }
      const open = /^\s*($|[:,\-–]|(that|about|saying|say)\b)/i.test(rest), text = rest.replace(/^(?:\s*(?:[:,\-–]|(?:taking over|know|that|about|saying|say|to)\b))+/i, '').trim();
      if(tell ? found && text && !/^(me|us)\b/i.test(text) && !/\?$/.test(text) : found || open){
        // "...about your findings", "...about this": what was worked out here.
        if(/^(?:(?:all |of )*(?:your|the|this|these|my|our|what|everything|it|that)\b.*\b(?:findings?|found|calculation|discover\w*|worked out|shortage|difference|report|draft|mistake|issue|problem)\b.*|it|this|that|everything|(?:the |this )?₦?[\d,]+)$/i.test(text)){
          const f = findSay(padDraft()); if(f) return noteLeave(f, to);
          if(!/\d/.test(text)) return { text: 'I have nothing worked out to pass on yet.', tag: 'Handover', lines: ['Work out your report with me first, or type the note yourself.'], next: ['Work out my report', 'Leave a note'] };
        }
        if(text) return noteLeave(text, to);
        p.noteOn = Date.now(); p.noteTo = to; padSave();
        return { text: `What should I tell ${to ? nameFor(to) : 'the next person'}?`, tag: 'Handover', lines: ['Type it in your own words. For instance: a customer has not collected ₦5,100, or there is little change left.'], next: ['Never mind'] };
      }
    }
    if(p.noteOn > Date.now() - 10 * 60000){
      const to = p.noteTo; p.noteOn = 0; p.noteTo = null; padSave();
      if(any(/^ (never mind|nevermind|cancel|no|nothing|stop|leave it|forget it) $/)) return { text: 'No problem. Nothing was left.', lines: [], next: ['Work out my report'] };
      if(!/\?\s*$/.test(q) && words.length > 1) return noteLeave(q, to);
    }
    // "Any note for me?", "was the last staff short?", "what should I know before I take over?"
    if(any(/ (fake|torn|naira|old|new|dirty|count|counting|paper|bank) /)) return null;
    if(any(/ (any|show|see|read|check|open|what|whats|is there|are there|my|todays) (me )?(the |my |all |other )*(handover |handing over )?(notes?|messages?) |^ (handover )?notes? $| (what|anything) .*(should|must|need to|to) (i )?know .*(tak(e|ing) over|start\w*|open\w*|resum\w*|shift) | (was|were|is|did|what|did) .*(last|previous|other|before me|pervious) .*(staff|person|shift|cashier|attendant) .*(short|balance\w*|say|said|leave|left|tell|write) /)){
      const b = handBrief(true); if(b) return { ...b, kept: false, hand: b.hand };
      const today = dayKey(new Date()), was = partsIn(counts[today]).length ? { day: today, part: partsIn(counts[today]).pop() } : lastReportBefore(today), x = was && counts[was.day][was.part], v = x && verdictOf(was.day, was.part);
      return { text: 'Nothing was left for you.', lines: x ? [`The last report is ${PART_NAMES[was.part]}, by ${nameFor(loggerOf(x))} at ${handAt(firstAt(x))}${v ? `: ${v.text.replace(' ✓', '')}` : ''}.`] : [], next: ['Leave a note', 'Work out my report'] };
    }
    return null;
  }
  // What to look at before saving. It's the same list whether the count is over or short: only the owner is told that here.
  function draftFix(d){
    const items = draftItems(d), left = items.filter(x => x.v === undefined), own = role === 'owner', lines = [], c = counts[d.day] || {};
    if(!items.some(x => x.v !== undefined)) return draftSay(d, 'Nothing is entered yet. ');
    if(left.length) lines.push(`Still needed: ${left.map(x => x.name).join(', ')}.`);
    const x = left.length ? null : draftCheck(d);
    if(x && x.doubt) lines.push(x.doubt);
    if(x && own) (x.why || []).slice(0, 3).forEach(w =>{ if(!lines.includes(w.text)) lines.push(w.text); });
    items.filter(i => i.id !== 'cash' && i.v === 0).forEach(i => lines.push(`${i.name} is ₦0. If there is money in it, enter its balance.`));
    const was = x && x.base && c[x.base], n = was ? (was.cashParts || []).filter(Boolean).length : 0, mine = d.got.cash ? [].concat(d.got.cash).filter(Boolean).length : 0;
    if(d.got.cash && n > mine) lines.push(`Last time cash was counted in ${n} places. You entered ${mine}.`);
    items.forEach((a, i) => items.slice(i + 1).forEach(b =>{ if(a.id !== 'cash' && b.id !== 'cash' && a.v && a.v === b.v) lines.push(`${a.name} and ${b.name} have the same amount. Check that one was not entered twice.`); }));
    if(x && x.pending) lines.push(`Pending is ${fmt(x.pending)}. If a customer has paid, record it in Pending first.`);
    const end = transactions.filter(t => !t.deleted && dayKey(new Date(t.date)) === dayKey(new Date())).reduce((a, t)=> Math.max(a, +new Date(t.date)), 0);
    lines.push(end ? `The last transaction logged was at ${logTimeFormat.format(new Date(end))}. Log any done after it.` : 'No transaction is logged today. Log any that was done.');
    return { text: x && own && x.v ? `${draftName(d)}: ${x.v.text.replace(' ✓', '')}. Here is what to check:` : 'Check these before you save:', draft: `${draftName(d)} report`, lines, say: 'To correct one, type it: cash 45,000, or add 5,000 to cash.' + (own ? '' : ' Enter only what is really there. I can tell you if it balances once it is saved.'), next: left.length ? ['Continue my report'] : ['Put it in Daily Reports', 'Change cash at hand', 'Start the report again'] };
  }
  // An amount: "45,000", "none", "200,000 + 35,500", or several, for cash kept in several places.
  function padAmount(q, many){
    let s = mathPlain(q).trim().replace(/^(?:(?:it|its|is|i|we|have|has|about|there|are|to|=|:|now|got|just|only|the|total|and|with|in|at|hand|balance|amount|of|be|should|was) )+/, '').replace(/[.\s]+$/, '').trim();
    if(/^(0|none|nothing|no|nil|zero|empty|no money|no cash)$/.test(s)) return [0];
    if(/^\d+(\.\d+)?(\s*(,|\+|&|and|\n|\s)\s*\d+(\.\d+)?)*$/.test(s)){ const l = s.match(/\d+(\.\d+)?/g).map(Number); return many || l.length === 1 ? l : /[+&]|and/.test(s) ? [draftSum(l)] : null; }
    const m = askMath(q, askKnown()); return m && m.last && isFinite(m.last.v) ? [money2(m.last.v)] : null;
  }
  const PAD_FILL = / (is|has|have|had|and|in|to|change|the|make|set|it|with|now|balance|at|hand|correct|total|was|i|we|got|for|put|add|my|our|a|should|be|not|of|money|then|also|so|ok|okay|please|on|there|report|update) /g;
  // "Moniepoint 1 250,000, OPay 90,000 and cash 45,000": each amount with the name before it.
  function padNamed(q, d){
    const plain = mathPlain(q).replace(/\s+/g, ' ').trim(), items = draftItems(d), keys = [];
    items.forEach(x =>{ const n = x.name.toLowerCase(), stem = n.replace(/ \d+$/, ''); keys.push([n, x.id]); if(x.id === 'cash') keys.push(['cash', 'cash']); else if(items.filter(y => y.name.toLowerCase().replace(/ \d+$/, '') === stem).length === 1) keys.push([stem, x.id]); else keys.push([stem, null, stem]); });
    const at = []; keys.sort((a, b)=> b[0].length - a[0].length).forEach(([k, id, stem]) =>{ const re = new RegExp(`(?<![a-z])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'g'); let m; while((m = re.exec(plain))) if(!at.some(a => m.index < a.to && m.index + k.length > a.from)) at.push({ from: m.index, to: m.index + k.length, id, stem }); });
    if(!at.length) return null;
    if(at.length === 1 && at[0].id && at[0].from === 0 && at[0].to >= plain.trim().length) return { ask: at[0].id };
    at.sort((a, b)=> a.from - b.from);
    const got = {}; let rest = plain.slice(0, at[0].from);
    for(let i = 0; i < at.length; i++){
      const seg = plain.slice(at[i].to, at[i + 1] ? at[i + 1].from : undefined).replace(/^\s*(at hand|balance)/, '').replace(/[,;&\s]*(and)?[,;&\s]*$/, '').replace(/^[\s:=,-]+/, ''), words = seg.replace(/[\d.,+*/()&=:%-]/g, ' ').split(' ').filter(Boolean);
      if(words.some(w => !PAD_FILL.source.includes(w) || w.length < 2 && !['i', 'a'].includes(w))) return null;
      const v = seg ? padAmount(seg.replace(new RegExp(PAD_FILL.source.trim().replace(/^ | $/g, ''), 'g'), m => ['and'].includes(m) ? m : ''), at[i].id === 'cash') : undefined;
      if(at[i].id === null && v) return { which: at[i].stem };
      if(v && v.every(n => n >= 0)) got[at[i].id] = at[i].id === 'cash' ? v : v[0]; else if(v) return { minus: true }; else if(at.length === 1) return /\b(change|edit|correct|fix|redo|update)\b/.test(plain) ? { ask: at[i].id } : null;
    }
    if((' ' + rest.replace(/[^a-z]+/g, '  ') + ' ').replace(PAD_FILL, ' ').replace(PAD_FILL, ' ').trim()) return null;
    return Object.keys(got).length ? { got } : null;
  }
  // ---- figures with names: "Cash sales 120,000, transfers 250,000, expenses 25,000" ----
  const PAD_OUT = /\b(expens\w*|spent|spend|fuel|diesel|petrol|rent|salar\w*|wages?|charges?|costs?|bought|transport|repairs?|light|nepa|data|airtime bought|food|lost|loss|refunds?|loans?|deduct\w*|minus|less|tax|paid out|money out)\b/;
  const PAD_LABEL = /\b(sales?|transfers?|withdrawals?|bills?|pos|cash|card|income|revenue|deposits?|commission|profit|expens\w*|fuel|diesel|rent|salar\w*|charges?|transport|airtime|data|repairs?|transactions?|spent|loans?|refunds?|electricity|betting)\b/;
  function padFigures(q, words){
    const p = pad(), plain = mathPlain(q).replace(/\s+/g, ' ').trim().replace(/^(?:(?:my|our|the|today|todays|we|i|have|had|add|also|and|so|then|ok|okay|please|include|here are|figures?|are|is) )+/, ''), l = [], re = /([a-z][a-z /]{1,34}?)\s*(?:is|are|was|were|of|=|:|-|to)?\s*(\d+(?:\.\d+)?)(?=\s*(?:,|;|and\b|\n|\.|$|[a-z]))/g; let m, used = 0;
    if(/[*/^%?]|\b(how|what|who|why|when|which|if)\b/.test(plain.replace(/ \/ /g, ' '))) return null;
    while((m = re.exec(plain))){ const label = m[1].replace(/^(?:(?:and|the|my|our|we|i|change|make|set|add|total|a|also|for|had|have|got) )+/, '').trim(); if(!label || !PAD_LABEL.test(label) || label.split(' ').length > 4) return null; l.push({ label: label.replace(/\bpos\b/, 'POS').replace(/^./, c => c.toUpperCase()), v: +m[2], out: PAD_OUT.test(label) }); used += m[0].length; }
    if(!l.length || used < plain.replace(/\b(and|naira)\b|[,.;]/g, '').trim().length * .75 || (l.length < 2 && !p.figures.length)) return null;
    // One amount on its own only changes a figure already here, or adds one when told to.
    if(l.length < 2 && !p.figures.some(f => f.label.toLowerCase() === l[0].label.toLowerCase()) && !/^ ?(add|also|and|include|plus|expens|spent)/.test(words.join(' '))) return null;
    if(p.figuresDay !== dayKey(new Date())) p.figures = [];
    p.figuresDay = dayKey(new Date());
    l.forEach(f =>{ const old = p.figures.find(x => x.label.toLowerCase() === f.label.toLowerCase()); if(old) old.v = f.v; else p.figures.push(f); });
    p.figures = p.figures.slice(-20); return figuresSay("Here are your figures so far.");
  }
  function figuresSay(text){
    const p = pad(), sum = l => money2(l.reduce((a, f)=> a + f.v, 0)), into = p.figures.filter(f => !f.out), out = p.figures.filter(f => f.out), total = sum(into), net = money2(total - sum(out));
    const rows = into.map(f => [f.label, fmt(f.v)]).concat(into.length ? [['Total in', fmt(total), 1]] : [], out.map(f => [f.label, '−' + fmt(f.v)]), out.length ? [['Left after expenses', padMoney(net, true), 1]] : []);
    mathLast = { v: out.length ? net : total, money: true }; padSave();
    return { text, draft: 'Your figures', rows, lines: ['Add another, or correct one: expenses 30,000.'], say: 'Kept as a draft, from what you typed. Daily Reports needs what is in each terminal and the cash counted.', next: ['Work out my report', 'Clear my figures'] };
  }
  // ---- what was worked out before ----
  function padRecall(words, said){
    const p = pad(), when = askWhen(words), one = / (last|previous|earlier|before) (calculation|sum|total|answer|one|figure) | (was|is) (the|my) (total|answer|figure|sum|result) | (total|answer|figure|sum) (that )?(i|we) (calculated|got|had|did) /.test(said) && !/ (calculations|sums|all) /.test(said);
    const l = p.sums.filter(x => !when || !when.day || (x.atMs >= +when.from && x.atMs < +when.to)), at = ms => dayKey(new Date(ms)) === dayKey(new Date()) ? `at ${logTimeFormat.format(new Date(ms))}` : `on ${stampText(ms)}`;
    if(!l.length) return { text: when && when.day && p.sums.length ? `You calculated nothing ${when.label}.` : "You haven't calculated anything here yet.", lines: ['Type a sum and I will keep it.'], next: ['Let me calculate here first'] };
    if(one){ const x = l[l.length - 1]; if(x.v !== undefined) mathLast = { v: x.v, money: x.money }; return { text: `You got ${x.text.replace(/\.$/, '')} ${at(x.atMs)}.`, lines: [x.how || x.q], next: ['Show my calculations'] }; }
    const show = l.slice(-12);
    return { text: `${l.length === 1 ? 'Your calculation' : `Your ${l.length > 12 ? 'last 12' : l.length} calculations`}${when && when.day ? ' ' + when.label : ''}:`, tag: 'Calculations', rows: show.map(padRow), lines: [`The first here was done ${at(show[0].atMs)}, the last ${at(show[show.length - 1].atMs)}.`, ...Object.keys(p.names).slice(-6).map(k => `${k[0].toUpperCase() + k.slice(1)}: ${padMoney(p.names[k].v, p.names[k].money)}`)], say: 'Only you can see these. They are your own sums, not records of the shop.', next: [...(padDraft() ? ['Continue my report'] : ['Work out my report']), 'Clear my calculations'] };
  }
  // Figures a sum may use by name: the shop's, and the ones this person named.
  const askKnown = () => Object.assign({}, askSums, Object.fromEntries(Object.entries(pad().names).map(([k, x]) => [k, () => x])));
  // Whether a message is for the desk, and the answer. null: it's for the rest of the mind.
  function padAsk(q){
    const words = askWords(q), said = ' ' + words.join(' ') + ' ', p = pad(), d = padDraft(), any = re => re.test(said), how = any(/ (how (do|can|to|should|would)|what (do|should)) /);
    if(!words.length && !/\d/.test(q)) return null;
    const note = noteAsk(q, words, said); if(note) return note;
    const plain = mathPlain(q).trim();
    if(/^(put it in|open|send it to|submit (it|this)?( to| in)?|fill in|put this in|take me to|save it (in|to))( the| my)? daily reports?$/.test(words.join(' ')) || (d && any(/^ (submit|save|put|send) (it|this|the report|my report)( now| please| in| there)? $/))) return !d ? null : draftItems(d).some(x => x.v === undefined) ? draftSay(d, 'Not yet, something is missing. ') : { text: `I've filled in the ${draftName(d)} report. Check it, then tap Save.`, lines: [], next: [], put: { card: 'count', day: d.day, part: d.part, fill: d.got } };
    if(any(/^ (leave it|stop|finish later|leave it for later|later|pause)( for later| for now| now)? $/) && d && d.ask){ d.ask = null; padSave(); return { text: `Kept. Say "continue my report" when you are ready.`, lines: [], next: ['Continue my report'] }; }
    if(any(/ (clear|delete|wipe|remove|forget|erase) (all )?(my |the |these |all )*(calculations?|sums?|workings?|maths?) /)){ p.sums = []; p.names = {}; mathLast = null; padSave(); return { text: 'Your calculations are cleared.', lines: ['Nothing in the shop\'s records was touched.'], next: PAD_NEXT.slice(1) }; }
    if(any(/ (clear|delete|wipe|remove|forget) (all )?(my |the |these )*figures /)){ p.figures = []; padSave(); return { text: 'Your figures are cleared.', lines: [], next: PAD_NEXT }; }
    if(!how && any(/ (show|see|list|check|open|what are|whats|remember|recall|bring back) (me )?(all )?(my |the |our |of )*(previous |last |old |earlier )*(calculations?|sums|workings?|maths|calculation history) | what (did|have|had) (i|we) (just )?(calculate|calculated|add|added|work out|worked out) | (total|answer|figure|sum|amount|result) (that )?(i|we) (just |last )?(calculated|got|worked out|had) | (last|previous) (calculation|sum|answer) | remember (what|the|my) .*calculat| (i|we) calculated (earlier|before|yesterday|today|last) |^ my calculations? $/) && !any(/ (add|remove|minus|subtract|divide|times|plus) .*\d/)) return padRecall(words, said);
    if(any(/ (where (did )?(we|i) stop(ped)?|where (we|i) (left off|stopped)|continue (my|the|with|from|where)|lets (continue|finish)|finish (my|the|yesterdays|todays) report|go on with (my|the) report|resume|(show|see) (me )?(my |the )?(report )?draft|use the figures i) /) && !how){
      if(any(/ yesterdays? /) && any(/ report /)) return draftStart(words, said);
      if(d) return draftSay(d, Object.keys(d.got).length ? "Let's go on from where you stopped. " : '');
      if(p.figures.length) return figuresSay('Here is where you stopped.');
      if(any(/ report /)) return draftStart(words, said);
      return p.sums.length ? padRecall(words, said) : { text: 'There is nothing unfinished here.', lines: [], next: ['Let me calculate here first', 'Work out my report'] };
    }
    const rough = any(/ rough (sheet|work|paper|book|note|page)s? /), wants = !how && draftWanted(said);
    if(rough && !wants) return { text: `Yes${chatName()}. Use me as your rough sheet.`, lines: ['Work out a report before you enter it, or just do a sum.', 'Nothing here goes into the shop\'s records until you put it in Daily Reports and tap Save.'], next: ['Work out my report', 'Let me calculate here first', 'Show my calculations'] };
    if(wants) return draftStart(words, said, q);
    if(!how && (any(/ (calculate|work ?out|prepare|create|make|do|start|draft|build|try|balance|begin|count) (my |the |todays |our |a |this |yesterdays |daily |morning |afternoon |evening |night |closing |new )*(report|reports|account|accounts|acc|count|shift|books|transactions)( here| first| now| again| for| with| please| today| before| in| $)/) || any(/ (start the report again|help me balance|report draft|balance (up )?(my|the|todays) ) /) || any(/^ work out my report $/)) && !any(/ (did|who|when|why|was|is|not|didnt|download|pdf|how much|how many|total) /)) return draftStart(words, said, q);
    if(!how && any(/ (calculate|calculations?|calculator|do (some |a )?(maths?|sums?)|add up|work something out) /) && !/\d/.test(q) && !any(/ (total|sales|profit|charges?|fees?|for (a|the) customer|how much|owes?|interest|percentage) /)){ p.on = Date.now(); mathLast = null; padSave(); return { text: `Go ahead${chatName()}. Type it as you would on the calculator.`, lines: ['Send one sum, or go step by step: 250,000 then + 175,000 then − 20,000.', 'I keep every one, so you can ask me for it later.'], say: 'To work out a whole report, tap the button.', next: ['Work out my report', ...(p.sums.length ? ['Show my calculations'] : [])] }; }
    // ---- the report being worked out ----
    if(d){
      if(any(/ (whats|what is|anything|something|is it|suggest|where) .*(wrong|fix|fixes|correct|missing|mistake|error) | what (should|can|do) i (check|fix|correct) | (check|recheck|cross check|look at|fix|correct) (it|this|my (report|figures?|account|acc|work)|the (report|figures?|account))( for me| first| please| again)* $| (does|did|will|is) (it|this|my report|the report) (balanced?|tally|correct|right|okay|ok) | (not|isnt|doesnt|dont) (balance|balancing|tally\w*|correct) |^ suggest( a| some)? fix(es)? $/)) return draftFix(d);
      // "Add 5,000 to cash", "remove 2,000 from OPay".
      const move = plain.match(/^(?:please |abeg )?(add|plus|include|put|remove|subtract|take(?: out| away| off)?|minus|deduct|reduce) (\d+(?:\.\d+)?)(?: more| naira| extra)* (?:to|from|in|into|on|inside|with) (?:the |my )?([a-z][a-z0-9 ]*)$/);
      if(move){
        const at = padNamed(move[3].replace(/ (at hand|box|terminal|balance|again|too|please)$/, ''), d), up = /^(add|plus|include|put)$/.test(move[1]);
        if(at && at.ask){
          const was = d.got[at.ask], sum = was === undefined ? 0 : draftSum(was), to = money2(sum + (up ? 1 : -1) * move[2]);
          if(to < 0) return { text: `That takes out more than is there. ${draftItems(d).find(x => x.id === at.ask).name} is ${fmt(sum)}.`, lines: [], next: [] };
          d.got[at.ask] = at.ask === 'cash' ? (up && [].concat(was || []).length < CASH_BOXES_MAX ? [].concat(was || [], +move[2]) : [to]) : to; padSave(); return draftSay(d);
        }
      }
      const had = JSON.stringify(d.facts || []), why = draftBefore(d, q, said) || draftWhy(d, q, said) || draftSent(d, q, said) || draftSoFar(d, said);
      if(why){
        // Something was settled: it goes to the next person with the report.
        if(JSON.stringify(d.facts || []) !== had) why.say = 'Noted. When you save this in Daily Reports, I will pass it on to the next person.';
        return why;
      }
      const named = padNamed(q, d);
      if(named){
        if(named.which) return { text: `Which ${named.which}?`, lines: draftItems(d).filter(x => x.name.toLowerCase().startsWith(named.which)).map(x => x.name), next: [] };
        if(named.minus) return { text: "An amount in a report can't be below zero.", lines: [], next: [] };
        if(named.ask){ delete d.got[named.ask]; return draftSay(d); }
        Object.assign(d.got, named.got); padSave(); return draftSay(d);
      }
      if(d.ask && !/[a-z]{3}/.test(plain.replace(/\b(none|nothing|nil|zero|empty|and|its|have|has|about|there|naira|sqrt|the|plus|minus|times|cash|money)\b/g, ''))){
        const v = padAmount(q, d.ask === 'cash');
        if(v && v.some(n => n < 0)) return { text: "An amount in a report can't be below zero.", lines: [], next: [] };
        if(v){ d.got[d.ask] = d.ask === 'cash' ? v.slice(0, CASH_BOXES_MAX) : v[0]; padSave(); return draftSay(d); }
      }
    }
    if(!d){ const sent = draftSent(null, q, said); if(sent) return sent; }
    // ---- figures and sums ----
    let m;
    if(p.figures.length && p.figuresDay === dayKey(new Date()) && (m = said.match(/^ (?:remove|delete|take out) (?:the )?(.+?) $/))){ const i = p.figures.findIndex(f => f.label.toLowerCase() === m[1]); if(i >= 0){ p.figures.splice(i, 1); return figuresSay('Removed. Here is what is left.'); } }
    if(!how){ const f = padFigures(q, words); if(f) return f; }
    if((m = q.toLowerCase().trim().match(/^(?:please )?(?:save|keep|remember|store|name|call) (?:(?:it|that|this|the total|this figure|that figure|the answer|₦?([\d,.]+k?)) )?(?:as )?(?:the |my )?([a-z][a-z ]{1,23})?[.!]?$/)) && (mathLast || m[1]) && !/^(number|sum|staff|customer|figure|this figure|me|it|that|name|owner|my name|to |us|them|you|the|water)/.test(m[2] || 'x')){
      const v = m[1] ? (askMath('0 + ' + m[1], {}) || { last: null }).last : mathLast; if(!v) return null;
      const val = { v: v.v, money: m[1] ? v.v >= 100 : mathLast.money };
      if(m[2]){ p.names[m[2].trim()] = val; padSave(); return { text: `Kept: ${m[2].trim()} is ${padMoney(val.v, val.money)}.`, lines: [`You can use it in a sum: ${m[2].trim()} + 5,000.`], next: ['Show my calculations'] }; }
    }
    if((m = said.match(/^ (?:please )?(?:remember|keep|save|note) (?:this |that |the |my )?(?:figure|amount|number|total|it|this|that)?(?: down)? ?(?:\d.*)?$/))){
      const n = (plain.match(/\d+(\.\d+)?/) || [])[0], v = n ? { v: +n, money: +n >= 100 } : mathLast;
      if(v){ mathLast = v; p.sums.push({ q: 'A figure to remember', text: padMoney(v.v, v.money), how: 'A figure to remember', atMs: Date.now(), ...v }); padSave(); return { text: `I'll remember ${padMoney(v.v, v.money)}.`, lines: ['Give it a name if you like: call it drawer.'], next: ['Show my calculations'] }; }
    }
    if(any(/^ (undo|remove|take off|cancel) (the |my )*(last|that|previous) (amount|one|figure|number|sum|entry)? ?$|^ undo $/) && p.sums.length){
      const x = p.sums[p.sums.length - 1], t = (x.how || '').replace(/ = .*$/, '').match(/^(.*) [+−×÷] [\d,.]+$/), again = t && askMath(t[1].replace(/−/g, '-'), {}), one = t && !again && askMath('0 + ' + t[1], {});
      const got = again || one; if(!got || !got.last) return { text: 'There is only one amount in that sum.', lines: [x.how || x.q], next: ['Show my calculations'] };
      const sum = { q: t[1], text: padMoney(got.last.v, x.money), lines: [`${t[1]} = ${padMoney(got.last.v, x.money)}`], last: { v: got.last.v, money: x.money } }; padKeep(sum); return { text: sum.text, lines: ['The last amount is taken out.', ...sum.lines], next: [] };
    }
    if(p.on > Date.now() - 30 * 60000){
      if(any(/^ (done|finish|finished|thats all|stop|end|close( the)? calculator|thank you|thanks) $/)){ p.on = 0; padSave(); return { text: mathLast ? `Done. You ended on ${padMoney(mathLast.v, mathLast.money)}.` : 'Done.', lines: ['I have kept your calculations.'], next: PAD_NEXT }; }
      if(mathLast && (any(/^ (total|the total|answer|equals?|whats the total|so) $/) || /^\s*=\s*$/.test(q))) return { text: padMoney(mathLast.v, mathLast.money), lines: [], next: [] };
      if(any(/^ (clear|c|ac|reset|new|start again|start over|new sum|new calculation) $/)){ mathLast = null; return { text: 'Cleared. Start a new one.', lines: ['The ones before are still kept.'], next: [] }; }
      // A number alone starts a new sum. Several in a row are added up.
      const l = /^\d+(\.\d+)?([\s,&]+(and )?\d+(\.\d+)?)*$/.test(plain) && plain.match(/\d+(\.\d+)?/g).map(Number);
      if(l && l.length === 1){ mathLast = { v: l[0], money: l[0] >= 100 }; return { text: padMoney(l[0], mathLast.money), lines: [], say: 'Now + , − , × or ÷ and the next number.', next: [] }; }
      if(l){ const sum = askMath(l.join(' + '), {}); if(sum){ sum.q = q; padKeep(sum); return { text: sum.text, lines: sum.lines, next: [] }; } }
    }
    if(!mathLast && any(/^ (please )?(add|remove|subtract|minus|divide|multiply|deduct|take) .*(that|it|this|total) $/) && /\d/.test(q)) return { text: "I don't have an earlier total to work on.", lines: ['Send the whole sum, such as 45,000 + 20,000.'], next: [] };
    return null;
  }
  // Put back when the chat has been cleared: today's sums and a draft that isn't finished.
  function padRecap(){
    const p = pad(), d = padDraft(), today = p.sums.filter(x => dayKey(new Date(x.atMs)) === dayKey(new Date()));
    if(d && Object.keys(d.got).length){ const rows = draftItems(d).filter(x => x.v !== undefined).map(x => [x.name, fmt(draftSum(x.v))]); return [{ kept: true, text: 'You have a report that is not finished.', draft: `${draftName(d)} report`, rows, lines: [], next: ['Continue my report', 'Start the report again', ...(today.length ? ['Show my calculations'] : [])] }]; }
    return today.length ? [{ kept: true, text: today.length === 1 ? 'Your last calculation:' : `Your last ${Math.min(5, today.length)} calculations today:`, tag: 'Calculations', rows: today.slice(-5).map(padRow), lines: [], next: [...new Set(['Show my calculations', 'Let me calculate here first', 'Work out my report', ...(role === 'owner' ? ASK_START : STAFF_START)])].slice(0, 6) }] : [];
  }
  // ---------- Several steps in one question ----------
  // "Add today's withdrawals and transfers, remove the charges, then compare with yesterday": each figure is taken
  // from the records and shown, then added or taken away in the order it was said.
  const STEP_FIGURES = [
    ['withdrawals', /\bwithdrawals?\b/, l => l.filter(t => /Withdraw/.test(t.type)).reduce((a, t)=> a + t.amount, 0)], ['transfers', /\btransfers?\b/, l => l.filter(t => t.type === 'Transfer').reduce((a, t)=> a + t.amount, 0)], ['bills', /\bbills?\b/, l => l.filter(t => t.type === 'Bill').reduce((a, t)=> a + t.amount, 0)],
    ['sales', /\b((cash |total |my |all )*sales|volume|total transactions)\b/, l => l.reduce((a, t)=> a + t.amount, 0)], ['service fees', /\b(service fees?|service charges?|commissions?)\b/, l => l.reduce((a, t)=> a + (t.customerFee || 0), 0)], ['charges', /\b(charges|expenses?|terminal fees|costs?|fees)\b/, l => l.reduce((a, t)=> a + (t.customerFee || 0) - t.netProfit, 0)], ['profit', /\bprofits?\b/, l => l.reduce((a, t)=> a + t.netProfit, 0)]
  ];
  function askSteps(q, words){
    let s = ' ' + words.join(' ') + ' '; if(/ (how (do|can|to)|who|which|best|highest|lowest|worst|short|owes?|hour|staff|why|explain|customers?|loan) /.test(s) || /\d{3}/.test(q)) return null;
    const named = STEP_FIGURES.filter(f => f[1].test(s)), cmp = s.match(/ (?:compare|compared|difference|versus|vs|than|against) /), verbs = / (add|sum|plus|remove|subtract|minus|less|take away|deduct) /.test(s), sales = / (total|calculate|how much|whats?) .*sales | sales (today|yesterday|this|last)/.test(s) || / (todays|yesterdays) sales /.test(s);
    if(!(named.length > 1 && verbs) && !(cmp && named.length && !(named.length === 1 && named[0][0] === 'profit' && !/ (yesterday|today)/.test(s))) && !(sales && named.length === 1)) return null;
    const PER = ['today', 'yesterday', 'this week', 'last week', 'this month', 'last month'], norm = s.replace(/ todays /g, ' today ').replace(/ yesterdays /g, ' yesterday ').replace(/ this weeks /g, ' this week ').replace(/ last weeks /g, ' last week ').replace(/ this months /g, ' this month ').replace(/ last months /g, ' last month '), found = PER.map(x => [norm.indexOf(` ${x} `), x]).filter(x => x[0] >= 0).sort((a, b)=> a[0] - b[0]).map(x => x[1]);
    if(askPart(words) || (askWhen(words) && !found.length)) return null;
    if(cmp && found.length === 1) found.unshift(...({ yesterday: ['today'], 'last week': ['this week'], 'last month': ['this month'] }[found[0]] || []));
    const first = found[0] || 'today', before = { today: 'yesterday', 'this week': 'last week', 'this month': 'last month' }, second = cmp ? found[1] || before[first] : null;
    if(cmp && !second) return null;
    // Each figure takes the sign of the last word before it.
    const steps = named.map(f =>{ const at = norm.search(f[1]), verb = (norm.slice(0, at).match(/\b(add|sum|plus|remove|subtract|minus|less|take away|deduct)\b/g) || []).pop(); return { at, name: f[0], up: !/remove|subtract|minus|less|take|deduct/.test(verb || ''), of: f[2] }; }).sort((a, b)=> a.at - b.at);
    return { first, second, steps, expenses: / expenses? /.test(s), cash: / (cash )?sales /.test(s) };
  }
  function tellSteps(x){
    if(role !== 'owner' && x.steps.some(s => s.name === 'charges')) return { text: 'Only the owner can see the charges.', lines: [], next: STAFF_START.slice(1, 4) };
    const total = {}, rows = [], up = k => k[0].toUpperCase() + k.slice(1);
    [x.first, x.second].filter(Boolean).forEach(k =>{ const w = askWhen(k.split(' ')), l = transactions.filter(t => !t.deleted && Date.parse(t.date) >= +w.from && Date.parse(t.date) < +w.to && (role === 'owner' || t.loggedBy === currentUser.uid)); let sum = 0;
      x.steps.forEach(s =>{ const v = money2(s.of(l)); sum += s.up ? v : -v; rows.push([`${up(k)}: ${s.name}`, padMoney(s.up ? v : -v, true)]); }); total[k] = money2(sum); if(x.steps.length > 1) rows.push([up(k), padMoney(total[k], true), 1]); });
    const d = x.second ? money2(total[x.first] - total[x.second]) : 0, a = total[x.first], b = total[x.second], pc = b ? Math.abs(d / b * 100) : 0;
    mathLast = { v: x.second ? d : a, money: true };
    return { text: x.second ? d ? `${up(x.first)} is ${d > 0 ? 'higher' : 'lower'} than ${x.second}, by ${fmt(Math.abs(d))}${pc ? ` (${mathShow(+pc.toFixed(1))}%)` : ''}.` : `${up(x.first)} and ${x.second} are the same.` : `${padMoney(a, true)} ${x.first}.`, tag: 'From the records', rows, lines: [x.cash ? 'Sales here means the total amount of every transaction logged.' : '', x.expenses ? 'Ledger does not record expenses, so I used what the terminals charged.' : '', role === 'owner' ? '' : 'These are your own transactions.'].filter(Boolean), next: role === 'owner' ? ['How much did we make today?', 'Compare with last month'] : ['How am I doing?'] };
  }
  // Two or three questions in one message are answered one by one: "Tell me about pending. Who paid?"
  const ASK_FIGURES = ['part', 'profit', 'count', 'owe', 'due', 'paid', 'given', 'fees', 'lost', 'deleted', 'took', 'capital', 'balance', 'report', 'lastreport', 'why', 'now', 'tx', 'fact'];
  function askParts(q, was){
    if(askMath(q, askKnown()) || askSteps(q, askWords(q)) || askTaught(askWords(q), true)) return [q];
    const known = x => !!askRead(x, was).about, all = askWords(q);
    if((was && was.about === 'tale' && !was.done) || LIFE.slice(0, 2).some(l => l[0].test(' ' + all.join(' ') + ' '))) return [q];
    const cut = q.split(/\?+|[\n;]+|(?<=[a-z]{3})[.!]+\s+/i).map(x => x.trim()).filter(x => askWords(x).length);
    const parts = cut.flatMap(x =>{ const two = x.split(/,? (?:and|then) (?:also )?(?!what (?:should|do|can|must) (?:i|we)\b)(?=(?:who|what|whats|how|when|where|which|did|is|are|was|were|tell|show)\b)/i); if(two.length > 1 && two.every(known)) return two;
      // "My profit today and pending balance": two figures. "On OPay and Moniepoint": one question for each terminal.
      const pair = x.split(/ and /i), kinds = pair.map(p => askRead(p, null).about);
      if(pair.length === 2 && kinds[0] !== kinds[1] && kinds.every(k => ASK_FIGURES.includes(k))) return pair;
      const named = PROVIDERS.filter(p => askWords(x).includes(p.toLowerCase()) || askWords(x).includes(providerDisplay(p).toLowerCase()));
      return named.length > 1 && !askHas(askWords(x), 'compare better best most') ? named.slice(0, 3).map(p => askWords(x).filter(w => w !== 'and' && !named.some(o => o !== p && [o.toLowerCase(), providerDisplay(o).toLowerCase()].includes(w))).join(' ')) : [x];
    });
    // "Good morning. How much did we make?": what isn't a question is left out when another part is.
    const real = parts.filter(x => known(x) && !['help', 'chat'].includes(askRead(x, was).about)), rest = parts.filter(x => !known(x) && askWords(x).length > 2 && !askWhen(askWords(x)));
    // Nothing but small talk, in more than one sentence: the last of it is answered.
    if(!real.length && parts.length > 1 && !known(q)){ const talk = parts.filter(x => askRead(x, was).about === 'chat').pop(); if(talk) return [talk]; }
    return !real.length || parts.length < 2 ? [q] : parts.filter(x => real.includes(x) || rest.includes(x)).slice(0, 3);
  }
  const askGone = p => p.deleted || p.settled;
  function askReports(when){
    const from = when ? dayKey(when.from) : '', to = when ? dayKey(new Date(+when.to - 1)) : '9999';
    return Object.keys(counts).filter(d => d >= from && d <= to).sort().reverse().flatMap(day => partsIn(counts[day]).slice().reverse().map(part => ({ day, part, x: counts[day][part], diff: diffOf(day, part), v: verdictOf(day, part) })));
  }
  // The answer: text, any lines under it, and what could be asked next.
  function askAnswer(r){
    if(r.about === 'tale') return tellTale(r);
    if(r.about === 'chat') return tellChat(r);
    if(r.about === 'remark') return tellRemark(r);
    if(r.about === 'topic') return { text: r.topic.text, lines: r.topic.lines, next: r.topic.next };
    if(r.about === 'math'){ padKeep(r.sum); return { text: r.sum.text, lines: r.sum.lines, next: pad().sums.length > 1 ? ['Show my calculations'] : [] }; }
    if(r.about === 'steps') return tellSteps(r.steps);
    if(r.about === 'know') return { ...r.known };
    if(r.about === 'taught') return { text: r.taught.a, lines: [], next: [], say: role === 'owner' ? 'You taught me this.' : 'The owner taught me this.' };
    if(r.about === 'life') return { text: r.life[1], lines: r.life[2].map(l => typeof l === 'function' ? l(role === 'owner') : l), next: r.life[3].length ? r.life[3] : LIFE_NEXT };
    if(role === 'owner') return askWork(r);
    const me = currentUser.uid, mine = ['profit', 'count', 'tx', 'lost', 'best', 'compare'].includes(r.about), no = (text, next) => ({ text, lines: [], next: next || STAFF_START.slice(1, 4) });
    if(r.about === 'review') return no("Only the owner can see how the whole shop is doing. I can tell you how you are doing.", ['How am I doing?', 'Give me advice']);
    if(r.about === 'story' && (!r.when || r.when.day)) r = { ...r, about: 'count' };
    else if(r.about && !STAFF_ASK.includes(r.about)) return no("Only the owner can see that. Ask them when they're back.");
    if(!r.customers) r.customers = [];
    // Staff may know who is online, such as whether the owner can be asked, but not what anyone did or when.
    if(r.about === 'now'){
      const others = (r.staff.length ? r.staff : [ownerId(), ...staffUids().filter(u => teamMembers[u].active)]).filter(u => u !== me), on = others.filter(isLive), list = l => l.map(u => nameFor(u)).join(' and ');
      if(!others.length) return no('You are signed in here now. Ask how you are doing to see your own work.', ['How am I doing?']);
      return no(!reachable() ? "I can't see who is online without internet." : on.length ? `${list(on)} ${on.length > 1 ? 'are' : 'is'} online now.` : r.staff.length ? `${list(others)} ${others.length > 1 ? 'are' : 'is'} not online now. Try a phone call.` : 'Nobody else is online now.', ['The owner is not around', 'How am I doing?']);
    }
    if(r.about === 'fact' && (['shops', 'deductions', 'worked', 'elsewhere'].includes(r.fact) || r.gone)) return no("Only the owner can see that. Ask them when they're back.");
    if(r.about === 'fact') return askWork(r);
    if(r.about === 'team' && !(r.staff || []).length) return no("Only the owner can ask about someone else's work. You can ask about your own.", ['How am I doing?', ...STAFF_START.slice(1, 3)]);
    if((r.staff || []).some(u => u !== me) || (['why', 'report', 'best'].includes(r.about) && (r.by === 'staff' || r.words.some(w => ['who', 'staff'].includes(w))))) return no("Only the owner can ask about someone else's work. You can ask about your own.");
    const a = askWork(mine || r.about === 'count' ? { ...r, staff: [me] } : r);
    a.next = a.next.filter(q => /^(How am I doing|Teach me|Safety tips|Common scams|How much do I charge|What are my charges|How do I know|Who owes|Who else owes|Who is overdue|Who has owed|Who paid|Which hour|Which day was best|Did any|How much did we make|How much will I make|Were we short)/.test(q));
    if(r.about === 'help') a.next = STAFF_START;
    if(a.unknown) Object.assign(a, { next: STAFF_START, text: "I didn't understand that one, so I won't guess. Say it in a few plain words, such as: transfer failed, customer is angry, or how do I save a report." });
    return a;
  }
  // "This evening": what counts in that day's Evening report, with its hours said. What was logged after it is told
  // too, since the evening goes on after the count. null: the question isn't about one part of a day.
  function askSpan(r, today){
    const w = r.when || today;
    if(!r.part || !w.day || !['profit', 'count', 'fees', 'part', 'best', 'lost'].includes(r.about)) return null;
    const c = counts[w.day], parts = partsIn(c).filter(p => !isHandover(p)), at = parts.indexOf(r.part), clock = ms => logTimeFormat.format(new Date(ms)), l = transactions.filter(t => !t.deleted && dayKey(new Date(t.date)) === w.day), of = t => reportFor(t), name = PART_NAMES[r.part], which = w.label === 'today' ? "today's" : w.label === 'yesterday' ? "yesterday's" : 'the', on = /^(today|yesterday)$/.test(w.label) ? '' : ' ' + w.label;
    if(at < 0){
      const last = parts[parts.length - 1], left = l.filter(t => !of(t));
      if(!last || PARTS.indexOf(last) > PARTS.indexOf(r.part) || w.day !== dayKey(new Date())) return { missing: name, when: w, list: [], after: [] };
      return { when: { ...w, label: `since the ${PART_NAMES[last]} report at ${clock(profitTakenAt(c[last]))}` }, list: left, after: [], open: `The ${name} report isn't saved yet.` };
    }
    const from = at ? profitTakenAt(c[parts[at - 1]]) : null, to = profitTakenAt(c[r.part]), next = parts[at + 1], later = l.filter(t =>{ const x = of(t); return next ? x && x.day === w.day && x.part === next : !x; });
    return { when: { ...w, label: `in ${which} ${name} report${on}, ${from ? `${clock(from)} to ${clock(to)}` : `up to ${clock(to)}`}` }, list: l.filter(t =>{ const x = of(t); return x && x.day === w.day && x.part === r.part; }), after: later,
      afterLabel: next ? `After it, up to the ${PART_NAMES[next]} report at ${clock(profitTakenAt(c[next]))}` : w.day === dayKey(new Date()) ? 'After it, up to now' : 'After it, that day', all: l };
  }
  function askWork(r){
    const say = (text, lines, next, unknown) => ({ text, lines: lines || [], next: next || [], unknown }), n = (k, w) => `${k.toLocaleString('en-US')} ${w}${k === 1 ? '' : 's'}`;
    const today = askWhen(['today']), span = askSpan(r, today), when = span ? span.when : r.when || today, sumOf = (l, f) => money2(l.reduce((a, t)=> a + f(t), 0)), net = l => sumOf(l, t => t.netProfit);
    const inTime = w => { const a = w.from.toISOString(), b = w.to.toISOString(); return transactions.filter(t => t.date >= a && t.date < b); };
    const fits = t => (!r.terminal || t.provider === r.terminal) && (!r.type || t.type === r.type || (r.type === 'Withdrawal' && t.type === 'WithdrawTransfer')) && (!r.staff.length || r.staff.includes(t.loggedBy));
    const list = (span ? span.list : inTime(when)).filter(t => !t.deleted && fits(t)), clock = ms => logTimeFormat.format(new Date(ms)), dayOf = d => d === dayKey(new Date()) ? 'today' : dayText(d);
    const kind = { Withdrawal: 'withdrawal', Transfer: 'transfer', Bill: 'bill' }[r.type] || 'transaction';
    const of = `${r.terminal ? ` on ${providerDisplay(r.terminal)}` : ''}${r.staff.length ? ` by ${r.staff.map(u => nameFor(u)).join(' and ')}` : ''}`, open = allPending().filter(p => !p.settled), owed = l => sumOf(l, owedLeft);
    const upTo = (l, k = 6) => l.length > k ? l.slice(0, k).concat(`…and ${l.length - k} more.`) : l;
    const none = `No ${kind}s logged${of} ${when.label}.`;
    const spread = (l, f, name) =>{ const by = {}; l.forEach(t => (by[f(t)] = by[f(t)] || []).push(t)); return Object.keys(by).map(k => ({ k, name: name(k), n: by[k].length, net: net(by[k]) })).sort((a, b)=> b.net - a.net); };
    const reportLine = o => `${dayText(o.day)}, ${PART_NAMES[o.part]}, by ${nameFor(loggerOf(o.x))}: ${o.v ? o.v.text.replace(' ✓', '') : 'saved'}.`;
    if(span && span.missing) return say(`No ${span.missing} report was saved ${when.label}, so I can't tell what was made then.`, [], [`How much did we make ${when.label}?`]);
    const spanLines = () =>{ if(!span) return []; const mine = l => l.filter(fits), a = mine(span.after), all = mine(span.all || []); return [span.open, a.length ? `${span.afterLabel}: ${signedFmt(net(a))} from ${n(a.length, kind)}` : '', all.length > list.length ? `Whole day: ${signedFmt(net(all))} from ${n(all.length, kind)}` : ''].filter(Boolean); };
    switch(r.about){
      // One report, all of it.
      case 'part': {
        const d = r.when ? r.when.day : r.part && !(counts[dayKey(new Date())] || {})[r.part] ? dayKey(new Date()) : null, o = r.when && !d ? null : askReports(d ? { from: new Date(d + 'T00:00:00'), to: new Date(+new Date(d + 'T00:00:00') + 86400000) } : null).filter(x => !r.part || x.part === r.part)[0];
        if(!o) return say(`No ${r.part ? PART_NAMES[r.part] + ' ' : ''}report is saved ${when === today ? 'today' : r.when ? r.when.label : 'today'}.`, [], ['Tell me about the last report', 'What happened today?']);
        const x = o.x, c = countCompare(o.day, o.part), b = c.base, lines = [];
        lines.push(`Cash: ${fmt(x.cash || 0)}`, ...(x.terminals || []).map(t => `${t.name}: ${fmt(t.amount || 0)}`), `Owed by customers: ${fmt(c.pending)}`, `Total counted: ${fmt(c.total)}`);
        if(b) lines.push(`Profit logged since ${PART_NAMES[b]}: ${signedFmt(c.profit)}`);
        if(b && c.loan.amount) lines.push(`${c.loan.name || 'Deduction'} taken off: ${fmt(c.loan.amount)}`);
        if(b) lines.push(`Should have been: ${fmt(c.expected)}`);
        if(o.v && o.v.cls !== 'ok') lines.push(...whyOff(o.day, o.part).slice(0, 2).map(f => f.text), o.diff > 0 ? 'Over means more was counted than was written down. For instance, a transaction not logged, or money a customer paid back that nobody recorded.' : 'Short means less was counted than was written down. For instance, cash given out and not logged, or a customer who owes and was not added to Pending.');
        return say(`${PART_NAMES[o.part]} report, ${dayOf(o.day)} at ${clock(firstAt(x))}, by ${nameFor(loggerOf(x))}: ${o.v ? o.v.text.replace(' ✓', '') : 'saved'}.`, lines, [`How much was made ${/^closing/.test(o.part) ? 'at night' : 'in the ' + PART_NAMES[reportOf(o.part)].toLowerCase()}${o.day === dayKey(new Date()) ? '' : ' on ' + dayText(o.day)}?`, 'What happened today?', 'Were we short this week?']);
      }
      // What one withdrawal or transfer leaves, from the shop's own charges.
      case 'earn': {
        const type = r.type, what = type.toLowerCase(), used = r.terminal ? [r.terminal] : settings.providers.slice(), left = (p, a, fee) => money2(fee - computeBreakdown(p, type, a).total), word = x => x < 0 ? `a loss of ${fmt(-x)}` : fmt(x);
        const parts = (p, a) =>{ const b = computeBreakdown(p, type, a); return [`${providerDisplay(p)} takes ${fmt(b.base)}`, b.vat ? `VAT ${fmt(b.vat)}` : '', b.stamp ? `stamp duty ${fmt(b.stamp)}` : '', b.autosave ? `${autoName('auto save')} ${fmt(b.autosave)}` : ''].filter(Boolean).join(', '); };
        if(!r.amount) return say(`What you make on a ${what} with ${providerDisplay(used[0])}, for instance:`, feeTiers.map(a => `${fmt(a)}: charge ${fmt(feeFor(a)[0])}, left with ${word(left(used[0], a, feeFor(a)[0]))}`), [`How much will I make from a ₦5,000 ${what}?`, 'What are my charges?']);
        const a = r.amount, fees = feeFor(a), p = used[0], got = fees.map(f => left(p, a, f)), one = got[0], span2 = `between ${word(Math.min(...got))} and ${word(Math.max(...got))}`;
        const lines = [`You charge ${fees.length > 1 ? `between ${fmt(Math.min(...fees))} and ${fmt(Math.max(...fees))}: your table has no charge for exactly ${fmt(a)}` : fmt(fees[0])}. ${parts(p, a)}.`];
        used.slice(1).forEach(q2 => lines.push(`On ${providerDisplay(q2)}: ${fees.map(f => word(left(q2, a, f))).join(' or ')}. ${parts(q2, a)}.`));
        if(fees.length === 1 && one > 0) lines.push(`For instance, 10 of them a day leave ${fmt(money2(one * 10))}, and ${fmt(money2(one * 260))} in 26 days.`);
        if(fees.length === 1 && one <= 0) lines.push(`Your charge doesn't cover the fees on this one. Look at your charges in Settings.`);
        const other = [2000, 10000, 20000].filter(x => x !== a).slice(0, 2).map(x => `${fmt(x)} leaves ${word(left(p, x, feeFor(x)[0]))}`); lines.push(`Other amounts on ${providerDisplay(p)}: ${other.join(', and ')}.`);
        return say(fees.length > 1 ? `You make ${span2} from a ${fmt(a)} ${what} on ${providerDisplay(p)}.` : one < 0 ? `You lose ${fmt(-one)} on a ${fmt(a)} ${what} with ${providerDisplay(p)}.` : `You make ${fmt(one)} from a ${fmt(a)} ${what} on ${providerDisplay(p)}.`, lines, [type === 'Withdrawal' ? `How much will I make from a ${fmt(a)} transfer?` : `How much will I make from a ${fmt(a)} withdrawal?`, `How much do I charge for ${fmt(a)}?`]);
      }
      // Wherever an amount is written down.
      case 'amount': {
        const a = r.amount, same = x => Math.abs((x || 0) - a) < .5, found = [], own = role !== 'owner', put = (text, lines2) => found.push({ text, lines: lines2 || [] }), next = ['How much did we make today?', 'What happened today?'];
        if(!own){
          (settings.loanRepayments || []).filter(l => l.amount && same(l.amount)).slice(-1).forEach(l =>{
            const d = dayKey(new Date()), on = l.from <= d && !(l.to && d > l.to), t = inTime(today).filter(x => !x.deleted), made = net(t);
            put(`${fmt(a)} is ${l.name || 'your deduction'}, taken off every day at the ${PART_NAMES[l.part || 'closing']} report.`, [`From ${dayText(l.from)}${l.to ? ` to ${dayText(l.to)}` : ', with no end date'}.`, 'It left the account on purpose, so a report is not called short because of it.'].concat(on && made ? [`It is not taken off today's profit figure. ${signedFmt(made)} less ${fmt(a)} is ${signedFmt(money2(made - a))}.`] : []));
          });
          if(settings.capital && same(settings.capital)) put(`${fmt(a)} is your working capital, set in Settings.`);
          (settings.takeOuts || []).filter(x => same(x.amount)).slice(-3).reverse().forEach(x => put(`${fmt(a)} was taken out on ${stampText(x.atMs)}${x.note ? `: ${x.note}` : ''}.`));
          (settings.addIns || []).filter(x => same(x.amount)).slice(-3).reverse().forEach(x => put(`${fmt(a)} was added to the capital on ${stampText(x.atMs)}.`));
          askReports(null).forEach(o =>{
            const at = `the ${PART_NAMES[o.part]} report of ${dayOf(o.day)}`, c = countCompare(o.day, o.part);
            if(o.diff !== null && same(Math.abs(o.diff)) ) put(`${fmt(a)} is how much ${at} was ${o.diff > 0 ? 'over' : 'short'} by.`, whyOff(o.day, o.part).slice(0, 1).map(f => f.text));
            if(same(c.total)) put(`${fmt(a)} is the total counted in ${at}.`);
            if(same(o.x.cash)) put(`${fmt(a)} is the cash counted in ${at}.`);
            (o.x.terminals || []).filter(t => same(t.amount)).forEach(t => put(`${fmt(a)} is the ${t.name} balance in ${at}.`));
            if(c.base && c.profit && same(c.profit)) put(`${fmt(a)} is the profit logged for ${at}.`);
          });
          const t = inTime(today).filter(x => !x.deleted); if(t.length && same(net(t))) put(`${fmt(a)} is today's profit, from ${n(t.length, 'transaction')}.`);
        }
        if(open.length && same(owed(open))) put(`${fmt(a)} is everything customers owe you, from ${n(open.length, 'customer')}.`);
        allPending(true).filter(p => !p.deleted).forEach(p =>{
          if(same(p.amount)) put(`${fmt(a)} was given to ${p.name} on ${dayText(p.givenDay)}. ${p.settled ? 'It is all paid back.' : `${fmt(owedLeft(p))} is left.`}`);
          else if(!p.settled && same(owedLeft(p))) put(`${fmt(a)} is what ${p.name} still owes.`);
          (p.payments || []).filter(y => same(y.amount) && !same(p.amount)).forEach(y => put(`${fmt(a)} was paid back by ${p.name} on ${stampText(y.atMs)}.`));
        });
        const all = transactions.filter(t => !t.deleted && same(t.amount) && (!own || t.loggedBy === currentUser.uid)).sort((x, y)=> Date.parse(y.date) - Date.parse(x.date));
        if(all.length) put(`${n(all.length, 'transaction')} of ${fmt(a)}${own ? ' by you' : ''} in the records I have open, with ${signedFmt(net(all))} profit.`, all.slice(0, 3).map(t => `For instance, ${typeLabel(t)} on ${providerDisplay(t.provider)}, ${dayOf(dayKey(new Date(t.date)))} at ${clock(Date.parse(t.date))}, by ${nameFor(t.loggedBy)}: ${signedFmt(t.netProfit)} profit`));
        if(!found.length) return say(`I can't find ${fmt(a)} in the records I have open.`, [`I looked at transactions, Pending${own ? '' : ', reports, deductions and money taken out or added'}.`, 'It may be older, or a sum of several things. Tell me what it was for and I can look again.'], own ? ['How much did we make today?', 'Who owes?'] : next);
        return say(found[0].text, upTo(found[0].lines.concat(found.slice(1).flatMap(f => [f.text])), 8), next);
      }
      case 'how': return say(r.how[1], r.how[2].filter(Boolean));
      case 'tips': {
        const tips = (settings.safetyTips || []).map(t => (t || '').trim()).filter(Boolean);
        return tips.length ? say(role === 'owner' ? 'Your safety tips:' : 'Safety tips from the owner:', tips, role === 'owner' ? ['Is my money safe?', 'Common scams'] : ['Common scams', 'How do I know a fake alert?', 'Teach me the basics']) : say('No safety tips are saved.');
      }
      case 'charge': {
        const fees = settings.customerFees || {}, whose = role === 'owner' ? 'Your' : "The owner's", per = `${fmt(settings.customerFeeAboveRate || 0)} per ${fmt(10000)}`, tier = t => `${fmt(t)}: ${fmt(fees[t] || 0)}`, amt = r.amount;
        const ranges = comboRanges.map(c =>{ const [a, b] = c.label.replace(/,/g, '').match(/\d+/g).map(Number); return { a, b: b || Infinity, fee: formatFeeDisplay((settings.customerFeesCombo || {})[c.id]), label: c.label }; }), range = c => `${c.label}: ${c.fee}`;
        const top = feeTiers[feeTiers.length - 1], next = ['How much do I charge for ₦10,000?', 'What are my charges?'];
        if(!amt) return say(`${whose} charges:`, feeTiers.map(tier).concat(`Above ${fmt(top)}: ${per}`, ranges.map(c => `Withdraw+Transfer, ${range(c)}`)), next.slice(0, 1));
        if(r.combo){
          const hit = ranges.filter(c => amt >= c.a && amt <= c.b), near = [ranges.filter(c => c.b < amt).pop(), ranges.find(c => c.a > amt)].filter(Boolean);
          return hit.length === 1 ? say(`Charge ${hit[0].fee} for Withdraw+Transfer of ${fmt(amt)}.`, [], next) : say(hit.length ? `${fmt(amt)} is where two charges meet:` : `${whose} table has no Withdraw+Transfer charge for ${fmt(amt)}. The nearest are:`, (hit.length ? hit : near).map(range), next);
        }
        if(feeTiers.includes(amt)) return say(`Charge ${fmt(fees[amt] || 0)} for ${fmt(amt)}.`, [], next);
        // Above the table: so much for each 10,000, never less than the table's last charge.
        if(amt > top){ const sum = n => Math.max(fees[top] || 0, n * (settings.customerFeeAboveRate || 0)), low = sum(Math.floor(amt / 10000)), high = sum(Math.ceil(amt / 10000)); return say(low === high ? `Charge ${fmt(high)} for ${fmt(amt)}.` : `Charge between ${fmt(low)} and ${fmt(high)} for ${fmt(amt)}.`, [`Above ${fmt(top)}, it is ${per}.`], next); }
        const under = feeTiers.filter(t => t < amt).pop(), over = feeTiers.find(t => t > amt);
        if(under && (fees[under] || 0) === (fees[over] || 0)) return say(`Charge ${fmt(fees[over] || 0)} for ${fmt(amt)}.`, [`It is the same for ${fmt(under)} and ${fmt(over)}.`], next);
        return say(`${whose} table has no charge for exactly ${fmt(amt)}. The nearest are:`, [under, over].filter(Boolean).map(tier), next);
      }
      // Everything recorded that bears on whether the money is all there. What can't be seen is said.
      case 'safe': {
        const s = shopNow(), w = askWhen(['last', '7', 'days']), check = [], fine = [], blind = "I can't see your bank or terminal accounts. Compare each balance in the terminal's own app with the last report.";
        if(!s) return say("I can't tell yet. There's no Daily Report to check against.", ['Count the cash and terminals, then save one in Daily Reports.', blind]);
        const seen = askReports(w).filter(o => o.diff !== null), short = seen.filter(o => o.diff <= -1), over = seen.filter(o => o.diff >= 1), above = money2(s.total - (settings.capital || 0));
        const warned = askReports(w).filter(o => (o.x.asked || []).some(a => !a.changed)), gone = inTime(w).filter(t => t.deleted), late = open.filter(p => p.dueDay && p.dueDay < dayKey(new Date()));
        if(Date.now() - s.at > 86400000) check.push(`The last count was ${PART_NAMES[s.part]}, ${dayOf(s.day)}. Count again to be sure.`);
        if(settings.capital) (above < 0 ? check : fine).push(above < 0 ? `Below your ${fmt(settings.capital)} capital by ${fmt(-above)}.` : `Your ${fmt(settings.capital)} capital is all there${above ? `, with ${fmt(above)} above it` : ''}.`);
        if(short.length) check.push(`${n(short.length, 'report')} came out short in the last 7 days, by ${fmt(money2(short.reduce((a, o)=> a - o.diff, 0)))}.`); else if(seen.length) fine.push('No report was short in the last 7 days.');
        if(over.length) check.push(`${n(over.length, 'report')} came out over in the last 7 days, by ${fmt(money2(over.reduce((a, o)=> a + o.diff, 0)))}. Find out what wasn't recorded.`);
        if(warned.length) check.push(`${n(warned.length, 'report')} saved without a change after Ledger asked for a check.`);
        if(gone.length) check.push(`${n(gone.length, 'transaction')} deleted in the last 7 days, worth ${fmt(sumOf(gone, t => t.amount))}.`);
        if(late.length) check.push(`${fmt(owed(late))} is overdue from ${n(late.length, 'customer')}.`);
        const where = `${fmt(s.total)} at the last count: ${fmt(s.inHand)} in cash and terminals, and ${fmt(s.pending)} with customers.`;
        return say(check.length ? `Not everything is settled. ${n(check.length, 'thing')} to check:` : 'Yes, as far as your records show.', check.concat(where, fine, blind), check.length ? ['Were we short this week?', 'What was deleted this week?', 'Who owes me?'] : ['Who owes me?', 'How are my staff doing?']);
      }
      case 'change': return say("I can only answer questions. I never change your records, so nothing here can be broken. Make that change on its own page.", [], ['What happened today?']);
      case 'future': {
        // What the last days were like, as something to go by.
        const by = {}; inTime({ from: new Date(+today.from - 7 * 86400000), to: today.from }).filter(t => !t.deleted && (role === 'owner' || t.loggedBy === currentUser.uid)).forEach(t =>{ const d = dayKey(new Date(t.date)); by[d] = (by[d] || 0) + t.netProfit; });
        const d = Object.values(by), avg = d.length ? money2(d.reduce((a, x)=> a + x, 0) / d.length) : 0;
        return say("I can't see the future or decide for you. I can tell you what your records show so far.", d.length && r.words.some(w => ['make', 'profit', 'earn', 'gain', 'get'].includes(w)) ? [`For instance, on ${n(d.length, 'day')} with transactions in the last 7, ${role === 'owner' ? 'the shop' : 'you'} made ${signedFmt(avg)} a day on average.`] : [], ['How much did we make this month?', 'Which day is best?']);
      }
      case 'help': return say('Ask me about your shop. I answer from what is recorded in Ledger, and never change anything.', ['For instance: How much was made this evening? What about the ₦5,000? How much will I make from a ₦10,000 withdrawal?', 'I can also tell you a story, give advice, or just chat.'], ASK_START);
      case 'profit': {
        // More than one shop: all of them together, then each. ask() has worked them out.
        if(r.shops){
          const got = r.shops.filter(s => !s.failed), sum = money2(got.reduce((a, s)=> a + s.net, 0)), k = got.reduce((a, s)=> a + s.n, 0), ranked = r.shops.slice().sort((a, b)=> (a.failed ? 1 : 0) - (b.failed ? 1 : 0) || b.net - a.net), money = x => x < 0 ? `a loss of ${fmt(-x)}` : `${fmt(x)} profit`, missing = got.length < r.shops.length;
          const lines = ranked.map(s => s.failed ? `${s.name}: couldn't load. Check your connection and ask again.` : `${s.name}: ${signedFmt(s.net)} from ${n(s.n, 'transaction')}${when.day ? '' : `, ${signedFmt(s.today)} today`}`), top = r.topShop === 'least' ? got.slice().sort((a, b)=> a.net - b.net)[0] : ranked[0];
          if(missing) lines.push('The total leaves out what couldn\'t load.');
          if(r.yes) lines.push("That's after terminal fees, but before rent, salaries and other costs.");
          const next = ['Which shop made the most?', `How much did this shop make ${when.label}?`, 'Were we short?'];
          if(r.topShop) return say(got.length > 1 ? `${top.name} made the ${r.topShop} ${when.label}: ${money(top.net)}.` : "I couldn't load your other shops to compare. Check your connection and ask again.", lines, next.slice(1));
          return say(`${r.yes ? (sum > 0) === (r.yes === 'profit') ? 'Yes. ' : 'No. ' : ''}${money(sum)[0].toUpperCase() + money(sum).slice(1)} ${when.label}, from ${n(k, 'transaction')} in ${r.shopId ? r.shops[0].name : n(got.length, 'shop')}.`, r.shopId && !missing ? [`Today: ${signedFmt(got[0].today)}`] : lines, next);
        }
        if(r.topShop) return say(`You have one shop in Ledger, with ${signedFmt(net(list))} profit ${when.label}.`, [], ['Which terminal made the most?']);
        if(!list.length) return say(none, spanLines(), ['How much did we make yesterday?']);
        if(!r.staff.length && r.words.some(w => ['each', 'every', 'per'].includes(w)) && r.words.some(w => /^(staffs?|workers?)$/.test(w))){ const by = spread(list, t => t.loggedBy, u => nameFor(u)); return say(`${signedFmt(net(list))} profit ${when.label}, by staff:`, by.map(x => `${x.name}: ${signedFmt(x.net)} from ${n(x.n, 'transaction')}`), ['How are my staff doing?']); }
        const lines = spanLines(), day = when.day, plain = !span && !r.terminal && !r.type && !r.staff.length;
        if(role === 'owner' && plain && day && counts[day]){
          const extra = money2(askReports(when).filter(o => comparedWith(counts[o.day], o.part)).reduce((a, o)=> a + (o.diff || 0), 0));
          if(Math.abs(extra) >= 1) lines.push(extra > 0 ? `Your reports counted ${fmt(extra)} more than that. Nobody has recorded where it came from, so I don't call it profit yet.` : `Your reports are also short by ${fmt(-extra)}, which isn't taken off this figure.`);
        }
        if(!r.terminal) spread(list, t => t.provider, providerDisplay).slice(0, 4).forEach((x, i, all) =>{ if(all.length > 1) lines.push(`${x.name}: ${signedFmt(x.net)} from ${n(x.n, 'transaction')}`); });
        const total = net(list);
        if(r.yes){
          const now = new Date(), prior = askWhen(['last', 'month']), extra = [], t = inTime(today).filter(x => !x.deleted && fits(x));
          if(!day) extra.push(`Today: ${signedFmt(net(t))} from ${n(t.length, 'transaction')}`);
          if(when.label === askWhen(['this', 'month']).label){ const to = new Date(Math.min(+prior.from + (+now - +when.from), +when.from)), was = net(inTime({ from: prior.from, to }).filter(x => !x.deleted && fits(x))); if(was) extra.push(`Last month, up to the same time: ${signedFmt(was)}`); }
          return say(`${(total > 0) === (r.yes === 'profit') ? 'Yes.' : 'No.'} ${total < 0 ? `A loss of ${fmt(-total)}` : `${fmt(total)} profit`}${of} ${when.label}, from ${n(list.length, kind)}.`, [...extra, ...lines, "That's after terminal fees, but before rent, salaries and other costs."], ['Compare with last month', 'Which day was best?', 'Were we short?']);
        }
        if(r.olderShops) lines.push(`This is ${shopNameOf(bizId)} only. Open your other shop to see its older figures.`);
        return say(`${total < 0 ? `A loss of ${fmt(-total)}` : `${fmt(total)} profit`}${of} ${when.label}, from ${n(list.length, kind)}.`, lines, [day ? 'Which hour was best?' : 'Which day was best?', 'How much did we pay in fees?', 'Were we short?']);
      }
      case 'count': {
        if(!list.length) return say(none, spanLines());
        const team = r.staff.length ? [] : spread(list, t => t.loggedBy, u => nameFor(u)).sort((a, b)=> b.n - a.n);
        return say(`${n(list.length, kind)}${of} ${when.label}, worth ${fmt(sumOf(list, t => t.amount))}, with ${signedFmt(net(list))} profit.`, spanLines().concat(team.length > 1 ? team.map(x => `${x.name} logged ${x.n}, with ${signedFmt(x.net)} profit`) : []), ['Which hour was best?', 'Did any transaction lose money?']);
      }
      case 'fees': {
        if(!list.length) return say(none);
        const took = sumOf(list, t => t.customerFee || 0), cost = money2(took - net(list));
        return say(`${fmt(cost)} went to fees and charges${of} ${when.label}.`, [`You charged customers ${fmt(took)}.`, `${signedFmt(net(list))} was left as profit.`], ['How much did we make?']);
      }
      case 'lost': {
        const bad = list.filter(t => t.netProfit < 0).sort((a, b)=> a.netProfit - b.netProfit);
        return bad.length ? say(`${n(bad.length, 'transaction')}${of} lost ${fmt(-net(bad))} ${when.label}.`, upTo(bad.map(t => `${when.day ? '' : dayText(dayKey(new Date(t.date))) + ', '}${clock(Date.parse(t.date))}: ${providerDisplay(t.provider)} ${fmt(t.amount)}, charged ${fmt(t.customerFee || 0)}, lost ${fmt(-t.netProfit)}`)), ['Were we short?'])
          : say(list.length ? `No. None of the ${n(list.length, kind)}${of} ${when.label} lost money.` : none, [], ['Were we short?']);
      }
      case 'deleted': {
        const gone = inTime(when).filter(t => t.deleted && fits(t));
        return gone.length ? say(`${n(gone.length, 'deleted transaction')}${of} ${when.label}, worth ${fmt(sumOf(gone, t => t.amount))}.`, upTo(gone.map(t => `${providerDisplay(t.provider)} ${fmt(t.amount)}, logged ${when.day ? '' : dayText(dayKey(new Date(t.date))) + ' '}at ${clock(Date.parse(t.date))}${t.deletedBy ? `, deleted by ${nameFor(t.deletedBy)}` : ''}`))) : say(`No deleted transactions${of} ${when.label}.`);
      }
      case 'best': {
        const w = span ? { ...when, day: (r.when || today).day } : r.when || (r.by === 'day' ? askWhen(['this', 'month']) : today), l = span ? list : inTime(w).filter(t => !t.deleted && fits(t)), top = r.worst ? 'lowest' : 'highest';
        if(!l.length) return say(`No transactions logged${of} ${w.label}.`);
        const hour = h => logTimeFormat.format(new Date(2026, 0, 1, +h)).replace(':00', '');
        const by = r.by === 'day' && w.day ? 'hour' : r.by, s = by === 'hour' ? spread(l, t => new Date(t.date).getHours(), h => `${hour(h)} to ${hour(+h + 1)}`) : by === 'terminal' ? spread(l, t => t.provider, providerDisplay) : by === 'staff' ? spread(l, t => t.loggedBy, u => nameFor(u)) : spread(l, t => dayKey(new Date(t.date)), dayText);
        if(r.worst) s.reverse();
        return say(`${s[0].name} had the ${top} profit${of} ${w.label}: ${signedFmt(s[0].net)} from ${n(s[0].n, 'transaction')}.`, s.slice(1, 4).map(x => `${x.name}: ${signedFmt(x.net)} from ${n(x.n, 'transaction')}`).concat(by === 'hour' ? ['By the time each was logged.'] : []), ['How much did we make this month?']);
      }
      case 'compare': {
        const now = new Date(), M = now.getMonth(), Y = now.getFullYear(), byWeek = r.words.includes('week'), byDay = r.words.includes('yesterday');
        const a = byWeek ? askWhen(['this', 'week']) : byDay ? today : askWhen(['this', 'month']);
        const start = byWeek ? new Date(a.from.getFullYear(), a.from.getMonth(), a.from.getDate() - 7) : byDay ? askWhen(['yesterday']).from : new Date(Y, M - 1, 1), end = new Date(Math.min(+start + (+now - +a.from), +a.from));
        const A = net(inTime(a).filter(t => !t.deleted && fits(t))), B = net(inTime({ from: start, to: end }).filter(t => !t.deleted && fits(t))), d = money2(A - B), old = byWeek ? 'last week' : byDay ? 'yesterday' : 'last month';
        return say(d ? `${d > 0 ? 'Better' : 'Lower'} than ${old}${of}, by ${fmt(Math.abs(d))}.` : `The same as ${old}${of}.`, [`${a.label[0].toUpperCase() + a.label.slice(1)}: ${signedFmt(A)}`, `${old[0].toUpperCase() + old.slice(1)}, up to the same time: ${signedFmt(B)}`]);
      }
      case 'owe': {
        if(r.customers.length){
          const live = r.customers.filter(p => !askGone(p)), l = live.length ? live : r.customers.filter(p => !p.deleted);
          if(!l.length) return say(`${r.customers[0].name} was removed from Pending${r.customers[0].removedBy ? ` by ${nameFor(r.customers[0].removedBy)}` : ''}, with ${fmt(owedLeft(r.customers[0]))} owed.`);
          const names = [...new Set(l.map(p => p.name))].join(' and ');
          const lines = l.flatMap(p => [`${l.length > 1 ? p.name + ': ' : ''}${fmt(p.amount)} given on ${dayText(p.givenDay)}${p.dueDay && !p.settled ? `, to pay back by ${dayText(p.dueDay)}${p.dueDay < dayKey(new Date()) ? ' (overdue)' : ''}` : ''}`].concat((p.payments || []).map(y => oldPaid(p, y) >= y.amount ? `${fmt(y.amount)} was an old payment, written down on ${dayText(y.day)}` : `${fmt(y.amount)} paid back on ${dayText(y.day)}, recorded by ${nameFor(y.by)}`)));
          return say(live.length ? `${names} owe${new Set(l.map(p => p.name)).size > 1 ? '' : 's'} ${fmt(owed(l))}.` : `${names} owe${new Set(l.map(p => p.name)).size > 1 ? '' : 's'} nothing. It's all paid back.`, upTo(lines, 8), ['Who else owes me?']);
        }
        if(!open.length) return say('Nobody owes you.');
        const seen = [];
        if(r.recent || r.words.includes('new')){
          const given = sumOf(open.filter(p => p.givenDay === dayKey(new Date())), p => p.amount), back = sumOf(allPending(true).filter(p => !p.deleted).flatMap(p => (p.payments || []).filter(y => y.atMs >= +today.from && y.atMs < +today.to).map(y => y.amount - oldPaid(p, y))), x => x);
          seen.push(given ? `Given out today: ${fmt(given)}` : 'Nothing was given out today', back ? `Paid back today: ${fmt(back)}` : 'Nothing was paid back today');
        }
        const big = open.slice().sort((a, b)=> owedLeft(b) - owedLeft(a)), old = open.slice().sort((a, b)=> a.givenDay.localeCompare(b.givenDay))[0];
        if(r.words.some(w => ['longest', 'oldest'].includes(w))) return say(`${old.name}, since ${dayText(old.givenDay)}. ${fmt(owedLeft(old))} is left.`);
        if(r.words.some(w => ['most', 'biggest', 'highest'].includes(w))) return say(`${big[0].name} owes the most: ${fmt(owedLeft(big[0]))}, given on ${dayText(big[0].givenDay)}.`, big.slice(1, 4).map(p => `${p.name}: ${fmt(owedLeft(p))}`));
        return say(`${n(open.length, 'customer')} owe${open.length === 1 ? 's' : ''} you ${fmt(owed(open))}.`, seen.concat(upTo(big.map(p => `${p.name}: ${fmt(owedLeft(p))}, since ${dayText(p.givenDay)}`), 10)), ['Who has owed the longest?', 'Who is overdue?', 'Who paid back this week?']);
      }
      case 'due': {
        const now = dayKey(new Date()), late = open.filter(p => p.dueDay && p.dueDay < now), soon = open.filter(p => p.dueDay === now), no = open.filter(p => !p.dueDay).length;
        return say(late.length ? `${n(late.length, 'customer')} ${late.length === 1 ? 'is' : 'are'} overdue, owing ${fmt(owed(late))}.` : 'Nobody is overdue.', upTo(late.map(p => `${p.name}: ${fmt(owedLeft(p))}, since ${dayText(p.dueDay)}`)).concat(soon.map(p => `${p.name}: ${fmt(owedLeft(p))}, due today`), no ? [`${n(no, 'customer')} ${no === 1 ? 'has' : 'have'} no pay-back date, so I can't tell for them.`] : []), ['Who owes me?']);
      }
      case 'paid': {
        const got = allPending(true).filter(p => !p.deleted).flatMap(p => (p.payments || []).filter(y => y.atMs >= +when.from && y.atMs < +when.to).map(y => ({ p, y, old: oldPaid(p, y) }))).sort((a, b)=> b.y.atMs - a.y.atMs), real = money2(got.reduce((a, g)=> a + g.y.amount - g.old, 0));
        return got.length ? say(real ? `${fmt(real)} was paid back ${when.label}.` : `Nothing new was paid back ${when.label}.`, upTo(got.map(g => g.old >= g.y.amount ? `${g.p.name}: ${fmt(g.y.amount)}, an old payment only written down` : `${g.p.name}: ${fmt(money2(g.y.amount - g.old))}, recorded by ${nameFor(g.y.by)}`)), ['Who owes me?']) : say(`Nobody paid back ${when.label}.`, [], ['Who owes me?']);
      }
      case 'took': {
        const l = (settings.takeOuts || []).filter(a => a.atMs >= +when.from && a.atMs < +when.to);
        return l.length ? say(`${fmt(sumOf(l, a => a.amount))} was taken out ${when.label}.`, upTo(l.map(a => `${dayText(dayKey(new Date(a.atMs)))}, ${clock(a.atMs)}: ${fmt(a.amount)}`))) : say(`Nothing was taken out ${when.label}.`, [], ['How much was taken out this month?']);
      }
      case 'tx': {
        const pool = (r.when ? list : transactions.filter(t => !t.deleted && fits(t))).slice().sort((a, b)=> r.big ? b.amount - a.amount : r.small ? a.amount - b.amount : Date.parse(b.date) - Date.parse(a.date));
        if((r.big || r.small) && !r.when) return askWork({ ...r, when: today });
        if(!pool.length) return say(r.when ? none : `No ${kind} is recorded${of}.`);
        const tell = t => `${typeLabel(t)} ${fmt(t.amount)} on ${providerDisplay(t.provider)}, ${dayOf(dayKey(new Date(t.date)))} at ${clock(Date.parse(t.date))}, by ${nameFor(t.loggedBy)}`, t = pool[0];
        return say(`${r.big ? `The biggest ${when.label}` : r.small ? `The smallest ${when.label}` : 'The last one'}: ${tell(t)}.`, [`Service fee: ${fmt(t.customerFee || 0)}`, `Profit: ${signedFmt(t.netProfit)}`].concat(pool.length > 1 ? [`Before it: ${tell(pool[1])}`].slice(r.big || r.small ? 1 : 0) : []), ['How many transactions today?', 'Did any transaction lose money?']);
      }
      case 'lastreport': {
        const o = askReports(null)[0];
        if(!o) return say('No Daily Report is saved yet.');
        return say(`${PART_NAMES[o.part]}, ${dayOf(o.day)} at ${clock(firstAt(o.x))}, by ${nameFor(loggerOf(o.x))}.`, role === 'owner' && o.v ? [o.v.text.replace(' ✓', '') + '.'] : [], ['Were we short?', 'What is the pending balance?']);
      }
      case 'given': {
        const l = allPending(true).filter(p => !p.deleted && p.createdAt && p.createdAt.toMillis() >= +when.from && p.createdAt.toMillis() < +when.to);
        return say(l.length ? `${n(l.length, 'customer')} ${l.length === 1 ? 'was' : 'were'} added to Pending ${when.label}, with ${fmt(sumOf(l, p => p.amount))}.` : `Nobody was added to Pending ${when.label}.`, upTo(l.map(p => `${p.name}: ${fmt(p.amount)}, added by ${nameFor(p.loggedBy)}`)), ['What is the pending balance?', 'Who paid back today?']);
      }
      case 'balance': {
        const day = r.when ? r.when.day : r.part && counts[dayKey(new Date())] && counts[dayKey(new Date())][r.part] ? dayKey(new Date()) : null, last = shopNow();
        if(!last) return say("There's no Daily Report yet, so I don't know any balance.");
        if(r.when && !day) return say('Ask for one day at a time, such as: OPay balance yesterday.');
        const d = day || last.day, at = r.part ? partsIn(counts[d]).find(p => reportOf(p) === r.part || p === r.part) : partsIn(counts[d]).pop();
        if(!at) return say(`No ${r.part ? PART_NAMES[r.part] + ' ' : ''}report was saved ${d === dayKey(new Date()) ? 'today' : 'on ' + dayText(d)}, so I don't know that balance.`, [], ['How much do I have?']);
        const x = counts[d][at], whenAt = `${PART_NAMES[at]} report, ${dayOf(d)} at ${clock(firstAt(x))}`, l = x.terminals || [], note = 'Entered in that report. I can\'t see the balance on the terminal itself.', next = ['How much do I have?', 'What is the pending balance?'];
        if(r.terminal || r.all){
          const fit = l.filter(t => !r.terminal || terminalStem(t.name).toLowerCase() === terminalStem(providerDisplay(r.terminal)).toLowerCase());
          if(!fit.length) return say(`${r.terminal ? providerDisplay(r.terminal) + ' has' : 'No terminal has'} ${r.terminal ? 'no ' : 'a '}balance in the ${whenAt}.`, [], next);
          return say(`${r.terminal ? providerDisplay(r.terminal) : 'All terminals'}: ${fmt(sumOf(fit, t => t.amount || 0))} in the ${whenAt}.`, (fit.length > 1 ? fit.map(t => `${t.name}: ${fmt(t.amount || 0)}`) : []).concat(note), next);
        }
        if(r.cash) return say(`Cash: ${fmt(x.cash || 0)} in the ${whenAt}.`, ['Entered in that report.'], next);
        if(r.part || r.when){ const c = countCompare(d, at); return say(`${fmt(c.total)} in the ${whenAt}.`, [`In cash and terminals: ${fmt(money2(c.total - c.pending))}`, `Owed by customers: ${fmt(c.pending)}`], next); }
        return askWork({ ...r, about: 'capital' });
      }
      case 'expected': case 'capital': {
        const s = shopNow();
        if(!s) return say("There's no Daily Report yet, so I don't know what is in the shop.");
        const since = sumOf(transactions.filter(t => !t.deleted && Date.parse(t.date) > profitTakenAt(counts[s.day][s.part])), t => t.netProfit), above = money2(s.total - (settings.capital || 0));
        const lines = [`In cash and terminals: ${fmt(s.inHand)}`, `Owed by customers: ${fmt(s.pending)}`].concat(settings.capital ? [`${above < 0 ? 'Below' : 'Above'} your ${fmt(settings.capital)} capital by ${fmt(Math.abs(above))}`] : [], since ? [`Profit logged since then: ${signedFmt(since)}`] : []);
        if(r.about === 'expected') return say(`About ${fmt(money2(s.total + since))}: what was there at ${PART_NAMES[s.part]}, ${dayOf(s.day)}, and the profit logged since.`, lines, ['Were we short?']);
        return say(`${fmt(s.total)} at the last count, ${PART_NAMES[s.part]}, ${dayOf(s.day)} at ${clock(s.at)}.`, lines, ['How much should we have now?']);
      }
      case 'why': case 'report': {
        const wants = r.words.some(w => ['who', 'staff'].includes(w)), w = r.when || (wants ? null : today);
        let l = askReports(w).filter(o => (!r.part || reportOf(o.part) === r.part) && (!r.staff.length || r.staff.includes(loggerOf(o.x))));
        const label = w ? w.label : `in your last ${n(Object.keys(counts).length, 'day')} with reports`;
        if(!l.length) return say(`No ${r.part ? PART_NAMES[r.part] + ' ' : ''}report saved${r.staff.length ? ` by ${nameFor(r.staff[0])}` : ''} ${label}.`, [], ['Were we short yesterday?']);
        const short = l.filter(o => o.diff !== null && o.diff <= -1), over = l.filter(o => o.diff !== null && o.diff >= 1);
        if(wants){
          const by = {}; short.forEach(o => (by[loggerOf(o.x)] = by[loggerOf(o.x)] || []).push(o));
          const rows = Object.keys(by).map(u => ({ u, n: by[u].length, sum: money2(by[u].reduce((a, o)=> a - o.diff, 0)) })).sort((a, b)=> b.sum - a.sum);
          return rows.length ? say(`${nameFor(rows[0].u)} was short the most ${label}: ${fmt(rows[0].sum)} in ${n(rows[0].n, 'report')}.`, rows.slice(1, 5).map(x => `${nameFor(x.u)}: ${fmt(x.sum)} in ${n(x.n, 'report')}`).concat('A shortage can be a mistake in what was entered. Check before blaming anyone.')) : say(`Nobody was short ${label}.`);
        }
        const off = l.filter(o => o.diff !== null && Math.abs(o.diff) >= 1), focus = r.about === 'why' && r.words.some(x => ['short', 'shortage', 'missing'].includes(x)) && short.length ? short : off;
        const lines = (w && w.day ? l.slice().reverse() : focus).slice(0, 8).flatMap(o => [reportLine(o)].concat(o.v && o.v.cls !== 'ok' && w && w.day ? whyOff(o.day, o.part).filter(f => role === 'owner' || o.diff < 0 || f.rest === undefined).slice(0, 1).map(f => f.text) : []));
        const lead = short.length ? `Yes, short in ${n(short.length, 'report')} ${label}, by ${fmt(money2(short.reduce((a, o)=> a - o.diff, 0)))}.` : over.length ? `Not short ${label}. ${role === 'owner' ? `${n(over.length, 'report')} came out over, by ${fmt(money2(over.reduce((a, o)=> a + o.diff, 0)))}.` : 'It came out in profit.'}` : l.some(o => o.diff !== null) ? `No. Every report balanced ${label}.` : `Saved ${label}. There's nothing to compare it with yet.`;
        return say(lead, lines, ['Who was short most?', 'What happened today?']);
      }
      // Right now (or on one day): who has Ledger open, for how long they haven't, and what they last did.
      case 'now': {
        const people = r.staff.length ? r.staff : staffUids().filter(u => teamMembers[u].active), now = Date.now(), day = when.day, live = day === dayKey(new Date());
        if(!people.length) return say('You have no staff in Ledger yet. Add them in Settings, under Team.');
        const long = ms =>{ const m = Math.max(1, Math.round(ms / 60000)), h = Math.floor(m / 60), d = Math.floor(h / 24); return d ? n(d, 'day') + (h % 24 ? ` ${n(h % 24, 'hour')}` : '') : h ? n(h, 'hour') + (m % 60 ? ` ${m % 60} min` : '') : `${m} min`; };
        const at = ms => (dayKey(new Date(ms)) === dayKey(new Date()) ? '' : `${dayText(dayKey(new Date(ms)))} at `) + clock(ms), did = recordActivity().concat(activityEvents);
        const about = people.map(u =>{
          const mine = did.filter(e => e.uid === u && e.atMs >= +when.from && e.atMs < +when.to && e.atMs <= now).sort((a, b)=> a.atMs - b.atMs), tx = inTime(when).filter(t => t.loggedBy === u && !t.deleted), name = nameFor(u);
          const times = tx.map(t => Date.parse(t.date)), all = live ? transactions.filter(t => t.loggedBy === u && !t.deleted && Date.parse(t.date) <= now) : tx, lastTx = all.reduce((a, t)=> Math.max(a, Date.parse(t.date)), 0), newest = all.find(t => Date.parse(t.date) === lastTx), seen = (presence[u] || {}).lastSeenMs || 0, on = isLive(u), gap = now - lastTx, lines = [];
          if(live){
            if(!on) lines.push(seen ? `Last seen ${at(seen)}, ${long(now - seen)} ago.` : 'Ledger has never seen them online.');
            if(lastTx) lines.push(`${on && gap < 600000 ? 'Logging transactions now. The last was' : 'Last transaction'} ${gap < 60000 ? 'just now' : `${long(gap)} ago`}: ${typeLabel(newest)} ${fmt(newest.amount)} on ${providerDisplay(newest.provider)}.`);
            if(!tx.length) lines.push('No transaction logged today.');
          }
          if(mine.length) lines.push(live ? `First record today: ${clock(mine[0].atMs)}.` : `First record: ${clock(mine[0].atMs)}. Last record: ${clock(mine[mine.length - 1].atMs)}.`);
          if(tx.length){ const hour = times.filter(t => now - t < 3600000).length; lines.push(`${n(tx.length, 'transaction')}${live ? ' today' : ''}, with ${signedFmt(net(tx))} profit.${live && hour ? ` ${hour} in the last hour.` : ''}`); }
          const saved = askReports(when).filter(o => loggerOf(o.x) === u)[0];
          if(saved) lines.push(`Last report${live ? ' today' : ''}: ${PART_NAMES[saved.part]}, at ${clock(firstAt(saved.x))}.`);
          if(!live && !mine.length) lines.push('Nothing recorded.');
          return { name, on, seen, lines, busy: on && lastTx && gap < 600000, gap: lastTx ? gap : 0 };
        });
        const on = about.filter(p => p.on), one = about.length === 1 && about[0], next = [one ? `How is ${one.name} doing?` : 'How are my staff doing?', 'Which hour was best?'];
        const lines = one ? one.lines : about.flatMap(p => [`${p.name}${live ? (p.busy ? ', online and logging' : p.on ? ', online' : ', offline') : ''}: ${p.lines.join(' ')}`]);
        if(!live) return say(`What ${one ? one.name : 'your staff'} did ${when.label}:`, lines, next);
        const blind = !reachable();
        lines.push(blind ? 'Connect to the internet to see who is online now.' : on.length < about.length ? 'Offline means Ledger is not open on their screen, or they have no internet. They may still be serving customers.' : `Checked at ${clock(now)}.`);
        return say(blind ? "You have no internet, so I can't see who is online. This is the last I know:" : one ? (one.busy ? `${one.name} is online and logging transactions.` : one.on ? `${one.name} is online${one.gap ? (one.gap < 600000 ? '' : `, but has logged nothing for ${long(one.gap)}`) : ', but has logged nothing today'}.` : one.seen ? `${one.name} has been offline for ${long(now - one.seen)}.` : `${one.name} is offline.`)
          : `${on.length ? on.length : 'None'} of your ${about.length} staff ${on.length === 1 ? 'is' : 'are'} online now.`, lines, next);
      }
      case 'fact': {
        const own = role === 'owner', you = own ? 'You have' : 'The shop has', active = staffUids().filter(u => teamMembers[u].active), next = own ? ['What is my staff doing now?', 'How are my staff doing?', 'Is my money safe?'] : STAFF_START.slice(0, 3);
        switch(r.fact){
          case 'date': return say(`It's ${clock(Date.now())} on ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`, ["That's by this phone's clock."], next);
          case 'elsewhere': return say(`From here I can only tell you ${shopNameOf(r.shopId)}'s profit.`, [`Open ${shopNameOf(r.shopId)} at the top of the page, then ask me again there.`], [`How much did ${shopNameOf(r.shopId)} make this month?`]);
          case 'worked': { const l = spread(inTime(when).filter(t => !t.deleted), t => t.loggedBy, u => nameFor(u)).sort((a, b)=> b.n - a.n); return say(l.length ? `${n(l.length, 'person').replace('persons', 'people')} logged transactions ${when.label}.` : `Nobody has logged a transaction ${when.label}.`, l.map(x => `${x.name}: ${n(x.n, 'transaction')}`), ['What is my staff doing now?', 'How are my staff doing?']); }
          case 'maker': return say("I'm part of Ledger, the profit tracker for POS agents.", ["I answer from your shop's records and from advice built into Ledger."], next);
          case 'stories': return say(`I know ${TALES.length} stories, and you have finished ${TALES.filter((_, i) => readTales().includes(i)).length}.`, [], ['Tell me a story', 'A story about customers']);
          case 'me': { const m = teamMembers[currentUser.uid] || {}, user = own ? ownerUsername : m.username; return say(`You are signed in as ${nameFor(currentUser.uid)}.`, [own ? 'You are the owner.' : isTrainee(currentUser.uid) ? 'You are a trainee.' : 'You are staff.'].concat(user ? ['Username: ' + user] : [], own && currentUser.email ? ['Email: ' + currentUser.email] : []), next); }
          case 'shop': return say(`This shop is ${shopNameOf(bizId)}.`, [], next);
          case 'owner': return say(own ? `You are, ${nameFor(ownerId())}.` : `The owner is ${nameFor(ownerId())}.`, [], own ? next : ['Is the owner online?', ...next.slice(0, 2)]);
          case 'phone': return say("Ledger doesn't keep staff phone numbers, only customers' in Pending.", [], next);
          case 'joined': return say("Ledger doesn't record when someone joined.", own ? ['Settings, under Team, shows who has access.'] : [], next);
          case 'boxes': return say(`Daily Reports opens ${CASH_BOXES_START} cash boxes, and you can have up to ${CASH_BOXES_MAX}.`, ['If the last count used more, it opens that many.'], next);
          case 'terminals': { const l = countTerminals(); return l.length ? say(`${you} ${n(l.length, 'terminal')} in Ledger.`, l.map(t => t.name), own ? ['Which terminal made the most?', 'What are my charges?'] : ['What are my charges?']) : say('No terminal is turned on yet. Turn them on in Settings, under Terminals.'); }
          case 'shops': { const l = shopList(); return say(`You have ${n(l.length, 'shop')} in Ledger.`, l.map(s => shopNameOf(s.id) + (l.length > 1 && s.id === bizId ? ', open now' : '')), next); }
          case 'customers': { const owe = new Set(pendingOpen.map(p => p.name.trim().toLowerCase())).size; return say("I can't tell. Ledger records transactions, not who each customer is.", [owe ? `Only customers who owe are kept by name: ${owe} now.` : 'Only customers who owe are kept by name, and nobody owes now.'], ['Who owes?', 'How many transactions today?']); }
          case 'deductions': { const l = loanFor(dayKey(new Date())); return say(l.amount ? `One deduction is on: ${l.name}, ${fmt(l.amount)} a day.` : 'No deduction is on today.', ['See or change it in Settings, under Deductions.'], next); }
        }
        const gone = staffUids().filter(u => !teamMembers[u].active), names = l => l.map(u => nameFor(u)).join(' and ');
        if(r.gone) return say(gone.length ? `${n(gone.length, 'person').replace('persons', 'people')} no longer ${gone.length === 1 ? 'has' : 'have'} access.` : 'Nobody has had their access removed.', gone.map(u => nameFor(u)), ['How many staff do I have?', ...next.slice(0, 1)]);
        const list = r.trainee ? active.filter(isTrainee) : active;
        if(!list.length) return say(r.trainee ? `${you} no trainee now.` : own ? 'You have no staff in Ledger yet. Add them in Settings, under Team.' : 'The shop has no staff in Ledger yet.', [], next);
        return say(r.trainee ? `${you} ${n(list.length, 'trainee')} now.` : `${you} ${list.length} staff now${own ? ', not counting you' : ''}.`, list.map(u => nameFor(u) + (isTrainee(u) && !r.trainee ? ', trainee' : '') + (u === currentUser.uid ? ' (you)' : reachable() && isLive(u) ? ', online now' : '')).concat(own && gone.length && !r.trainee ? [`No longer has access: ${names(gone)}`] : []), next);
      }
      case 'team': {
        const w = r.when || askWhen(['last', '30', 'days']), mine = role !== 'owner', logged = inTime(w), saved = askReports(w);
        const people = (r.staff.length ? r.staff : Object.keys(teamMembers).filter(u => u !== ownerId() && teamMembers[u].active)).map(u =>{
          const l = logged.filter(t => t.loggedBy === u && !t.deleted), lost = l.filter(t => t.netProfit < 0), gone = logged.filter(t => t.deleted && t.deletedBy === u);
          const reps = saved.filter(o => loggerOf(o.x) === u), checked = reps.filter(o => o.diff !== null), short = checked.filter(o => o.diff <= -1), over = checked.filter(o => o.diff >= 1), fine = checked.length - short.length - over.length;
          const warned = reps.filter(o => (o.x.asked || []).some(a => a.by === u && !a.changed)), back = allPending(true).filter(p => !p.deleted).flatMap(p => (p.payments || []).filter(y => y.by === u && y.atMs >= +w.from && y.atMs < +w.to && oldPaid(p, y) < y.amount));
          const good = [], bad = [];
          if(l.length) good.push(`Logged ${n(l.length, 'transaction')}, with ${signedFmt(net(l))} profit.`);
          if(l.length && !lost.length) good.push('No transaction lost money.');
          if(fine) good.push(fine === checked.length ? `${fine === 1 ? 'The one report' : `All ${fine} reports`} checked against the one before balanced.` : `${fine} of ${n(checked.length, 'report')} balanced.`);
          if(checked.length && !short.length && fine < checked.length) good.push('No report was short.');
          if(back.length) good.push(`Recorded ${n(back.length, 'payment')} from customers who owed.`);
          if(short.length) bad.push(`Short in ${short.length} of ${n(checked.length, 'report')}, by ${fmt(money2(short.reduce((a, o)=> a - o.diff, 0)))}.`);
          if(over.length && !mine) bad.push(`Over in ${short.length ? over.length : `${over.length} of ${checked.length}`} ${(short.length ? over.length : checked.length) === 1 ? 'report' : 'reports'}, by ${fmt(money2(over.reduce((a, o)=> a + o.diff, 0)))}. Something may not have been recorded.`);
          if(lost.length) bad.push(`${n(lost.length, 'transaction')} lost ${fmt(-net(lost))}. The charge was too low.`);
          if(warned.length) bad.push(`Saved ${n(warned.length, 'report')} without a change after Ledger asked for a check.`);
          if(gone.length) bad.push(`Deleted ${n(gone.length, 'transaction')}, worth ${fmt(sumOf(gone, t => t.amount))}. That can be a mistake put right.`);
          const tips = [];
          if(short.length) tips.push(`Short in ${short.length} of ${n(checked.length, 'report')}: log everything first, then count the cash twice before saving.`);
          if(warned.length) tips.push(`Saved ${n(warned.length, 'report')} after a warning: when Ledger asks for a check, check before saving again.`);
          if(lost.length) tips.push(`${n(lost.length, 'transaction')} lost money: look at the profit shown before tapping Add Transaction.`);
          if(gone.length) tips.push(`Deleted ${n(gone.length, 'transaction')}: read the amount back to the customer before adding it.`);
          return { u, tips, short: short.length, name: nameFor(u), n: l.length + reps.length + back.length + gone.length, good, bad };
        }).sort((a, b)=> b.n - a.n);
        if(!people.length) return say('You have no staff in Ledger yet. Add them in Settings, under Team.');
        const did = people.filter(p => p.n), idle = people.filter(p => !p.n), one = did.length === 1, who = mine ? 'you' : r.staff.length ? people.map(p => p.name).join(' and ') : one ? did[0].name : 'your staff';
        const next = mine ? ['Which hour was best?', 'Who owes?'] : [r.mood === 'good' ? `What ${r.staff.length === 1 ? `does ${people[0].name}` : 'do staff'} need to improve?` : `What ${r.staff.length === 1 ? `is ${people[0].name}` : 'are staff'} doing right?`, 'Who was short most?'];
        if(!did.length) return say(`Nothing is recorded for ${who} ${w.label}, so I can't say.`, [], next);
        if(r.mood === 'advice'){
          const some = did.some(p => p.tips.length), basics = ['Log each transaction as soon as it is done.', 'Count cash aloud before you hand it over.', 'Read the account name back before you send.'];
          return say(some ? `My advice for ${who}, from ${w.label.replace(/^in /, '')}:` : `Nothing recorded for ${who} needs work ${w.label}. To keep it that way:`, some ? did.flatMap(p => p.tips.map(t => one ? t : `${p.name}: ${t}`)).concat(mine ? basics.slice(1, 2) : ['Show them kindly. Most of these are habits, not dishonesty.']) : basics, mine ? ['How am I doing?', 'Teach me the basics'] : ['How are my staff doing?']);
        }
        const part = (p, k) => `${one ? '' : `${p.name}: `}${p[k].join(' ')}`, side = k => one ? did[0][k] : did.filter(p => p[k].length).map(p => part(p, k));
        const good = side('good'), bad = side('bad'), none = `Nothing recorded needs work ${w.label}.`;
        const lines = r.mood === 'good' ? (good.length ? good : ['Nothing I can point to yet.']) : r.mood === 'bad' ? bad.slice()
          : one ? good.concat(bad.length ? bad.map(b => `To work on: ${b}`) : [none]) : did.flatMap(p => [part(p, 'good')].filter(() => p.good.length).concat(p.bad.length ? `${p.name}, to work on: ${p.bad.join(' ')}` : []));
        if(!one && r.mood === 'bad' && bad.length) did.filter(p => !p.bad.length).forEach(p => lines.push(`${p.name}: nothing recorded needs work.`));
        // Only the latest 31 days of reports are kept on the phone.
        if(Object.keys(counts).length > 30 && dayKey(w.from) < Object.keys(counts).sort()[0]) lines.push(`Reports are only included from ${dayText(Object.keys(counts).sort()[0])}.`);
        if(idle.length) lines.push(`Nothing recorded for ${idle.map(p => p.name).join(', ')}.`);
        if(r.mood !== 'good' && did.some(p => p.short)) lines.push(mine ? 'A shortage can be a mistake in what was entered.' : 'A shortage can be a mistake in what was entered. Check before blaming anyone.');
        lines.push(r.mood === 'trust' ? "Records can't show whether someone is honest. Check the cash and the terminals yourself." : "This is only what's recorded. I can't see how customers are treated.");
        const Who = who[0].toUpperCase() + who.slice(1);
        return say(r.mood === 'good' ? `What ${who} did right ${w.label}:` : r.mood === 'bad' ? (bad.length ? `What ${who} can improve, from ${w.label.replace(/^in /, '')}:` : `${Who}: ${none[0].toLowerCase() + none.slice(1)}`) : r.mood === 'trust' ? `I can't tell you who to trust, only what ${who} recorded ${w.label}:` : `How ${who} did ${w.label}:`, lines, next);
      }
      case 'review': {
        const w = r.when || askWhen(['this', 'month']), look = about => askWork({ words: [], customers: [], staff: [], by: 'day', about, when: w }).text;
        const l = inTime(w).filter(t => !t.deleted), reps = askReports(w), bad = [], good = [];
        if(!l.length && !reps.length) return say(`Nothing was recorded ${w.label}.`);
        if(!r.when) good.push(askWork({ words: [], customers: [], staff: [], by: 'day', about: 'compare' }).text);
        (l.some(t => t.netProfit < 0) ? bad : good).push(l.some(t => t.netProfit < 0) ? look('lost') : 'No transaction lost money.');
        const off = reps.filter(o => o.diff !== null), short = off.filter(o => o.diff <= -1), over = off.filter(o => o.diff >= 1);
        if(short.length) bad.push(`${n(short.length, 'report')} came out short, by ${fmt(money2(short.reduce((a, o)=> a - o.diff, 0)))}.`); else if(off.length) good.push('No report was short.');
        if(over.length) bad.push(`${n(over.length, 'report')} came out over, by ${fmt(money2(over.reduce((a, o)=> a + o.diff, 0)))}. Something may not have been recorded.`);
        const late = open.filter(p => p.dueDay && p.dueDay < dayKey(new Date()));
        if(late.length) bad.push(look('due')); else if(open.length) bad.push(look('owe'));
        const lines = r.mood === 'bad' ? bad : r.mood === 'good' ? good : good.concat(bad);
        return say(r.mood === 'bad' ? (bad.length ? 'What needs your attention:' : `Nothing recorded ${w.label} needs your attention.`) : `${look('profit')}`, lines, ['How are my staff doing?', 'Were we short?', 'Who owes me?']);
      }
      case 'story': {
        const day = when.day || dayKey(new Date()), all = dayStory(day).flatMap(([, l]) => l.map(x => x.text));
        return all.length ? say(`Here is ${dayOf(day) === 'today' ? 'today' : dayText(day)} so far:`.replace(dayOf(day) === 'today' ? '' : ' so far', ''), upTo(all, 12), ['Were we short?', 'Who owes me?']) : say(`Nothing was recorded ${when.label}.`);
      }
    }
    const near = askTaught(r.words);
    if(near) return askAnswer({ ...r, about: 'taught', taught: near });
    const tips = askTips(r.words);
    if(tips.length) return say(tips.length > 1 ? 'Your safety tips say:' : 'Your safety tip says:', tips, ['Safety tips']);
    return say("I didn't understand that one, so I won't guess. Try asking about profit, your staff, shortages, fees, or who owes you.", [], ASK_START, true);
  }
  const ASK_START = ['How much did we make today?', 'Let me calculate here first', 'Work out my report', 'Were we short?', 'Who owes me?', 'Is my money safe?', 'What is my staff doing now?', 'Which hour was best?', 'Compare with last month', 'What happened yesterday?'];
  const ASK_ICON = ICON('<path d="M4 5.500h16v11H11l-4.500 3.500v-3.500H4z"/><path d="M10 9.300a2 2 0 1 1 2.600 1.900c-.4.150-.6.4-.6.800"/><path d="M12 14h.01"/>');
  // The conversation is cleared 7 minutes after the last question, so the next person to pick up the phone doesn't read it.
  // This person's own sums and unfinished report are kept (pad), and shown again.
  const ASK_KEEP_MS = 7 * 60000, plainHtml = t => escapeHtml(t);
  let askLog = [], askLast = null, askShop = null, askOffer = null, askBusy = false, askAt = 0, askTimer = null, askMissed = null;
  function clearOldAsk(){
    if(!askLog.length || askBusy || Date.now() - askAt < ASK_KEEP_MS) return;
    if(askLog.every(m => m.kept)) return;
    askLog = padRecap(); askLast = null; askOffer = null; askMissed = null;
    if(sheet === 'ask' && $('#askLog')) $('#askLog').innerHTML = askHtml();
  }
  document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState !== 'hidden') clearOldAsk(); });
  function askHtml(){
    const escapeHtml = t => plainHtml(String(t).replace(/([+−])₦/g, '$1\u2060₦')); // a sign never ends a line without its amount
    const bubble = m => m.me ? `<div class="ask-me">${escapeHtml(m.text)}</div>` : `<div class="ask-it">${THINK_ICON}<div>${m.draft || m.tag ? `<span class="ask-tag">${m.draft ? '<b>Draft</b>' : ''}${escapeHtml(m.draft || m.tag)}</span>` : ''}<p>${escapeHtml(m.text)}</p>${m.rows && m.rows.length ? `<div class="ask-tale"><dl>${m.rows.map(([k, v, sum]) => `<div${sum ? ' class="sum"' : ''}><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl></div>` : ''}${m.tale ? `<div class="ask-tale">${m.tale.map(x => Array.isArray(x) ? `<dl>${x.map(([k, v, sum]) => `<div${sum ? ' class="sum"' : ''}><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>` : `<span>${escapeHtml(x)}</span>`).join('')}<b>${escapeHtml(m.ask)}</b></div>` : ''}${m.lines.length ? `<ul>${m.lines.map(l => `<li>${lineHtml(l)}</li>`).join('')}</ul>` : ''}${m.say ? `<small class="ask-say">${escapeHtml(m.say)}</small>` : ''}</div></div>`;
    const last = askLog[askLog.length - 1], next = askBusy ? [] : last ? last.next || [] : role === 'owner' ? ASK_START : STAFF_START;
    return (askLog.length ? askLog.map(bubble).join('') : `<div class="ask-hello">${THINK_ICON}<b>${role === 'owner' ? 'Ask about your shop' : 'Ask when you are not sure'}</b><small>${role === 'owner' ? 'I answer from your records, do sums, and can help with most things. I never change a record myself.' : "I do sums, help you work out your report, teach you the work, and tell you what to do when something goes wrong."}</small></div>`)
      + (askBusy ? '<div class="ask-it wait">Looking…</div>' : '') + (next.length ? `<div class="ask-next${last && last.pick ? ' pick' : ''}">${next.map((q, i) => `<button type="button" data-ask="${escapeHtml(q)}">${last && last.pick ? `<i>${'ABC'[i]}</i>` : ''}${escapeHtml(q)}</button>`).join('')}</div>` : '');
  }
  function drawAsk(){
    if(askShop !== bizId + currentUser.uid){ askShop = bizId + currentUser.uid; // another shop, or another person on this phone
      askLog = padRecap(); askLast = null; askOffer = null; askMissed = null; askBusy = false; }
    clearOldAsk();
    const body = $('#sheetBody');
    if(!$('#askForm')){
      body._html = 'ask';
      body.innerHTML = '<div id="askLog" aria-live="polite"></div><form id="askForm" class="ask-form"><input type="text" id="askBox" maxlength="200" autocomplete="off" enterkeyhint="send" aria-label="Your question" placeholder="Ask a question" /><button type="submit" aria-label="Ask"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5.500 11.500L12 5l6.500 6.500"/></svg></button></form>';
      const brief = !askBusy && handBrief(); if(brief && !askLog.some(m => m.hand === brief.hand)) askLog.push(brief);
      $('#askBox').addEventListener('input', askTyped);
      $('#askForm').addEventListener('submit', e =>{ e.preventDefault(); const q = $('#askBox').value.trim(); if(q && !askBusy){ $('#askBox').value = ''; ask(q); } });
    }
    $('#askLog').innerHTML = askHtml();
  }
  // "189499" becomes 189,499 as it's typed, alone, in a sum or in a sentence. Left alone: a year (unless it's said as
  // money), a PIN or code, phone and account numbers (starting with 0, or 10 figures and more), dates and "20k".
  const ASK_MONEY = /(₦|#|\b(sent|send|sends|paid|pay|pays|gave|give|given|add|remove|minus|plus|charge|charged|deposit(ed)?|withdrew|withdraw|transfer(red)?|collected|took|naira|owes?))\s*$/i, ASK_CODE = /(\*|\b(pin|code|otp|digits?|ending|ends|number|no\.?|dial|call|terminal id|ref))( (is|in|with|was))?[\s:]*$/i;
  function askCommas(text){
    const raw = text.replace(/(\d),(?=\d)/g, '$1'), sum = /^[\d\s.,+\-–−*×x÷/()%=₦]+$/i.test(raw);
    if(/\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(raw)) return raw;
    return raw.replace(/(^|[^\d.])(\d+)(?=(\.\d*)?(.?))/g, (all, before, n, dec, next, at) => n[0] === '0' || n.length > 9 || n.length < 4 || (!sum && (ASK_CODE.test(raw.slice(0, at) + before) || (/^(19[5-9]\d|20[0-3]\d)$/.test(n) && n !== '2000' && !ASK_MONEY.test(raw.slice(0, at) + before)))) || (/[a-z]/i.test(next) && !(sum && /x/i.test(next))) || /[a-z]/i.test(before) ? all : before + n.replace(/\B(?=(\d{3})+$)/g, ','));
  }
  function askTyped(e){
    const box = e.target; if(e.isComposing) return;
    const now = askCommas(box.value); if(now === box.value) return;
    // The cursor stays after the same figure or letter.
    let left = box.value.slice(0, box.selectionStart).replace(/(\d),(?=\d|$)/g, '$1').length, at = 0;
    for(; at < now.length && left > 0; at++) if(!(now[at] === ',' && /\d/.test(now[at - 1] || '') && /\d/.test(now[at + 1] || ''))) left--;
    box.value = now; box.setSelectionRange(at, at);
  }
  // Each shop's profit in a period, for an owner with more than one. The others' transactions are fetched for this,
  // and go back RECENT_DAYS. null: there's only one shop, or the question is about part of this one.
  async function askShops(r, still){
    const list = shopList().filter(s => !shopOff(s) && (!r.shopId || s.id === r.shopId)), from = r.when ? r.when.from : new Date(new Date().setHours(0, 0, 0, 0)), to = r.when ? r.when.to : new Date(8.64e15);
    if(role !== 'owner' || r.about !== 'profit' || (list.length < 2 && !r.shopId) || r.here || r.part || r.terminal || r.type || r.staff.length || r.customers.length) return null;
    if(from.toISOString() < recentSinceISO()){ if(r.shopId) Object.assign(r, { about: 'fact', fact: 'elsewhere' }); else r.olderShops = true; return null; }
    watchOthers();
    list.forEach(s =>{ const o = others[s.id]; if(o && !o.txStop){ o.txReady = false; watchShopTx(o); } });
    const ready = s => s.id === bizId || (others[s.id] && ((others[s.id].tx && others[s.id].txReady) || others[s.id].txFailed));
    for(let i = 0; i < 75 && still() && !list.every(ready); i++) await new Promise(f => setTimeout(f, 200));
    if(!still()) return null;
    const midnight = midnightOf(dayKey(new Date()));
    return list.map(s =>{
      const o = others[s.id], name = shopNameOf(s.id);
      if(s.id !== bizId && !(o && o.tx && o.txReady && !o.txFailed)) return { name, failed: true, net: 0, n: 0, today: 0 };
      return inShop(s.id, ()=>{ const l = transactions.filter(t => !t.deleted && Date.parse(t.date) >= +from && Date.parse(t.date) < +to), sum = x => money2(x.reduce((a, t)=> a + t.netProfit, 0)); return { name, net: sum(l), n: l.length, today: sum(transactions.filter(t => !t.deleted && Date.parse(t.date) >= midnight)) }; });
    });
  }
  async function ask(q){
    if(askBusy || !role) return;
    const who = currentUser.uid, shop = bizId, still = () => bizId === shop && currentUser && currentUser.uid === who, draw = ()=>{ if(sheet === 'ask' && still()){ drawAsk(); const mine = $('#askLog').querySelectorAll('.ask-me'); if(mine.length) mine[mine.length - 1].scrollIntoView({ block: 'start', behavior: 'smooth' }); } };
    clearOldAsk();
    askLog.push({ me: true, text: q }); askBusy = true; askAt = Date.now(); draw();
    const teaching = askLog.length > 1 && askLog[askLog.length - 2].teach;
    if(teaching && role === 'owner' && !/^(cancel|no|never ?mind|stop|leave it)$/i.test(q)){ askBusy = false; askOffer = askMissed = null; const ok = teachSave(teaching, q); askLog.push({ text: ok ? 'Thank you. I know that one now, and so do your staff.' : 'I need a few words for the answer.', lines: ok ? [`${teaching}: ${q}`] : [], next: ok ? ['Teach Ledger more', ...ASK_START.slice(0, 2)] : [], ...(ok ? {} : { teach: teaching }) }); return draw(); }
    if(askOffer && askYes(q)) q = askOffer;
    askOffer = null;
    const answers = [], missed = askMissed; askMissed = null;
    const special = missed && await askAboutMissed(q, missed, still);
    if(!still()) return;
    // The desk needs today's records for a report, but never for a sum.
    let mine = special || null;
    if(!mine) try{ if(!askTale(q, askWords(q), askLast || {}, null)) mine = padAsk(q); if(mine && mine.draft && mine.draft !== 'Your figures' && !(txReady && countsReady && pendingReady)) mine = { text: 'Still loading your records. Ask again in a moment.', lines: [], next: [q] }; }catch(e){ mine = null; }
    if(mine) answers.push(mine);
    else for(const part of askParts(q, askLast)){
      const one = await askOne(part, still, askWhen(askWords(q)));
      if(!one) return;
      if(!answers.some(x => x.text === one.text && x.lines.join() === one.lines.join())) answers.push(one);
    }
    askBusy = false;
    askAt = Date.now(); clearTimeout(askTimer); askTimer = setTimeout(clearOldAsk, ASK_KEEP_MS + 500);
    const last = answers[answers.length - 1];
    if(last.unknown) askMissed = last.unknownAs || q;
    if(!answers[0].chat && !answers[0].tale && !mine) answers[0].text = askHello(q) + answers[0].text;
    answers.slice(0, -1).forEach(x =>{ x.say = null; });
    askOffer = last.offer || null;
    if(answers.length > 1 && !last.pick) last.next = [...new Set(answers.flatMap(x => x.pick ? [] : x.next || []))].slice(0, 4);
    askLog.push(...answers); if(askLog.length > 60) askLog = askLog.slice(-60);
    draw();
    if(last.put){ openNotice({ shop: bizId, go: last.put }); }
  }
  // ---------- What it couldn't answer ----------
  // The owner's own are kept in Questions to answer. A staff member's go there only when they say so.
  function askUnknown(q, r, a){
    const own = role === 'owner', text = q.slice(0, 200);
    a.unknownAs = text;
    if(own) logActivity('asked', text);
    const look = askWords(q).length > 1 && askLookFor('look up ' + q, askWords('look up ' + q)) ? ['Look it up online'] : [];
    a.next = [own ? 'Teach me the answer' : 'Ask the owner', ...look, ...(a.next || []).slice(0, 3)];
    a.say = own ? 'I have kept this in Questions to answer.' : 'I can send this question to the owner, so I know it next time.';
  }
  async function askAboutMissed(q, missed, still){
    const s = askWords(q).join(' ');
    if(/^look it up( online)?( please)?$/.test(s)){ const look = askLookFor('look up ' + missed, askWords('look up ' + missed)); return look ? askLook(look) : null; }
    if(role === 'owner' && /^(teach (me|you)( the answer)?|i (will|want to) teach you)$/.test(s)) return { text: 'Good. Type the answer the way you want me to give it.', lines: [], next: [], teach: missed };
    if(role !== 'owner' && /^(ask|tell|send (it )?to) (the )?(owner|boss|oga|madam)( for me| please)?$|^send( it)?( please)?$/.test(s)){
      const sent = await Promise.race([sendAsked(missed), new Promise(f => setTimeout(f, 6000, 'later'))]);
      return sent === true ? { text: 'Sent to the owner.', lines: ['When they answer it, I will know it too.'], next: STAFF_START.slice(0, 4) } : sent === 'later' ? { text: "It will go to the owner when you're online.", lines: [], next: STAFF_START.slice(0, 4) } : { text: "I couldn't send it. Tell the owner yourself for now.", lines: [], next: STAFF_START.slice(0, 4) };
    }
    return null;
  }
  async function sendAsked(text){
    if(!fb || !bizId || !currentUser) return false;
    const id = Date.now().toString(36) + '-' + currentUser.uid.slice(0, 6) + '-' + Math.random().toString(36).slice(2, 8);
    try{ await fb.setDoc(bdoc('activity', id), { type: 'asked', uid: currentUser.uid, at: fb.serverTimestamp(), detail: text.slice(0, 200) }); return true; }catch(e){ return false; }
  }
  // Asked in the last 7 days, not answered or put aside, the newest first. The same question from two people is one.
  function questionsLeft(){
    const out = [], seen = new Set(settings.skipped || []);
    activityEvents.filter(e => e.type === 'asked' && e.detail).forEach(e =>{
      const k = teachKey(e.detail); if(!k || seen.has(k) || askTaught(askWords(e.detail)) || justTalk(e.detail)) return;
      const same = out.find(x => x.k === k); if(same){ if(!same.by.includes(e.uid)) same.by.push(e.uid); } else out.push({ k, q: e.detail, by: [e.uid], atMs: e.atMs });
    });
    return out;
  }
  let teachOpen = null, teachNote = '', teachGoing = null;
  function teachHtml(){
    const left = questionsLeft(), known = (settings.taught || []).slice().reverse(), row = (x, i) => `<button type="button" class="sheet-row" data-teach="${i}">${ASK_ICON}<span><b>${escapeHtml(x.q)}</b><small>${escapeHtml(x.by.map(u => u === currentUser.uid ? 'You' : nameFor(u)).join(' and '))} · ${agoText(x.atMs)}</small></span>${GO_ICON}</button>`;
    if(teachOpen !== null) return `<form id="teachForm" class="teach" novalidate><div class="field"><label for="teachQ">Question</label><input type="text" id="teachQ" maxlength="200" autocomplete="off" value="${escapeHtml(teachOpen)}" /></div>
      <div class="field"><label for="teachA">Answer</label><textarea id="teachA" maxlength="500" rows="5" placeholder="Type it the way you want your staff to hear it"></textarea></div>
      <p class="sheet-note">Your staff will see this answer too, so leave out passwords, PINs and anything private.</p><div class="status" id="teachStatus" role="status"></div>
      <button type="submit" class="addbtn">Save answer</button>${teachOpen ? '<button type="button" class="addbtn ghost" data-teach="skip">Not needed</button>' : ''}<button type="button" class="linkish teach-back" data-teach="back">Back to the list</button></form>`;
    return `${teachNote ? `<p class="sheet-note good" role="status">${escapeHtml(teachNote)}</p>` : ''}
      <div class="sheet-cap">Questions to answer</div>${left.length ? `<div class="settings-rows">${left.map(row).join('')}</div>` : '<p class="sheet-note">None. What I can\'t answer shows here for 7 days.</p>'}
      <button type="button" class="addbtn sheet-add" data-teach="new">+ Teach something new</button>
      ${known.length ? `<div class="sheet-cap">What you taught</div><div class="settings-rows">${known.map(t => `<div class="taught"><span><b>${escapeHtml(t.q)}</b><small>${escapeHtml(t.a)}</small></span><button type="button" class="linkish" data-untaught="${escapeHtml(t.id)}">${teachGoing === t.id ? 'Tap again' : 'Remove'}</button></div>`).join('')}</div>` : ''}`;
  }
  function teachClick(b){
    const k = b.dataset.teach;
    teachNote = '';
    if(b.dataset.untaught){
      if(teachGoing !== b.dataset.untaught){ teachGoing = b.dataset.untaught; renderSheet(); const again = document.querySelector(`[data-untaught="${CSS.escape(teachGoing)}"]`); if(again) again.focus(); return; }
      settings.taught = (settings.taught || []).filter(t => t.id !== teachGoing); teachGoing = null; teachNote = 'Removed.'; saveSettings(); return renderSheet();
    }
    teachGoing = null;
    if(k === 'skip'){ settings.skipped = (settings.skipped || []).concat(teachKey(teachOpen)).slice(-150); saveSettings(); teachOpen = null; bellSoon(); }
    else if(k === 'back') teachOpen = null;
    else teachOpen = k === 'new' ? '' : (questionsLeft()[+k] || { q: '' }).q;
    $('#sheetBody')._html = null; renderSheet();
    const box = $(teachOpen ? '#teachA' : '#teachQ'); if(box) box.focus({ preventScroll: true });
  }
  // Saved with the shop's settings, which the team already reads. false: something is missing.
  function teachSave(q, a){
    q = q.trim(); a = a.trim(); if(!teachKey(q) || !a) return false;
    const k = teachKey(q);
    settings.taught = (settings.taught || []).filter(t => teachKey(t.q) !== k).concat({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), q: q.slice(0, 200), a: a.slice(0, 500), atMs: Date.now() }).slice(-150);
    saveSettings(); bellSoon(); return true;
  }
  $('#sheetBody').addEventListener('submit', e =>{
    if(e.target.id !== 'teachForm') return;
    e.preventDefault();
    if(!teachSave($('#teachQ').value, $('#teachA').value)){ $('#teachStatus').className = 'status error'; $('#teachStatus').textContent = 'Enter the question and the answer.'; return; }
    teachOpen = null; teachNote = 'Saved. I know that one now, and so do your staff.'; $('#sheetBody')._html = null; renderSheet();
  });
  // ---------- It speaks first ----------
  // One message at a time, in the corner: the most pressing thing not yet seen, or a hello once a day. ✕ puts it away
  // for good, with all that happened before it, even what is still loading. The Calculator, Settings, Control Center and every full page cover it.
  let mindOn = null, mindTimer = null;
  const mindKey = () => LS_PREFIX + 'mindSaid_' + currentUser.uid;
  function mindSaid(){ try{ const l = JSON.parse(localStorage.getItem(mindKey())); return Array.isArray(l) ? l : []; }catch(e){ return []; } }
  function mindDone(shut){ if(mindOn && role) try{ localStorage.setItem(mindKey(), JSON.stringify(mindSaid().filter(k => typeof k === 'string').concat(mindOn.keys).slice(-300).concat(mindOn.note || shut ? Date.now() : mindSaid().filter(k => typeof k === 'number')))); }catch(e){} mindOn = null; clearTimeout(mindTimer); }
  function mindWords(x){
    const [a, b] = String(x.sub || '').split(' · '), low = t => t[0].toLowerCase() + t.slice(1), key = x.key.split('|')[1] || '';
    const where = x.shop !== bizId ? `${shopNameOf(x.shop)}: ` : '';
    if(key.startsWith('missed:')) return `${where}The ${x.title.replace(' report not entered', '')} report has not been entered${x.at < midnightOf(dayKey(new Date())) ? ' for yesterday' : ''}.`;
    if(key.startsWith('none:')) return `${where}No reports were entered ${low(x.sub)}.`;
    if(key.startsWith('report:')) return b ? `${where}The ${a} report is ${low(x.title).replace('+', '')}. ${b} saved it.` : `${where}The ${x.title.replace(/ (report saved|balanced)$/, '')} report ${/balanced$/.test(x.title) ? 'balanced' : 'is in'}. ${x.sub} saved it.`;
    if(key.startsWith('deleted:')) return `${where}${a} deleted ${x.title.startsWith('Transactions') ? 'transactions' : 'a transaction'}: ${String(x.sub).slice(a.length + 3)}.`;
    if(key.startsWith('hand:')) return handShort(b, x.title, a);
    if(key.startsWith('note:')) return `${a} left a note: “${String(x.sub).slice(a.length + 3)}”`;
    if(key.startsWith('question:')) return `${where}${a} asked something I couldn't answer: “${String(x.sub).slice(a.length + 3)}”`;
    return `${where}${x.who ? x.who + ' ' : ''}${x.title}${x.sub ? `. ${x.sub}` : ''}.`;
  }
  function mindNext(x){
    const key = x.key.split('|')[1] || '', part = (key.match(/^report:[\d-]+:(\w+)/) || [])[1];
    return ['Show me', ...(part && x.shop === bizId ? [`Tell me about the ${PART_NAMES[reportOf(part)].toLowerCase()} report`, 'Were we short?'] : /^(missed|none)/.test(key) ? ['Work out my report'] : /due|paid/.test(key) ? ['Who owes me?'] : []), 'Let me calculate here first'];
  }
  function drawMind(){
    const box = $('#mind'); if(!box) return;
    box.hidden = !role;
    if(!role){ mindOn = null; $('#mindCard').hidden = true; return; }
    if(!sheet && !mindOn && countsReady && pendingReady && !cashError){
      const said = mindSaid(), rank = x => x.colour === 'red' ? 0 : /^(asked|missed|none|question)/.test(x.key.split('|')[1]) ? 1 : x.icon === 'warn' ? 2 : 3, since = Math.max(0, ...said.filter(k => typeof k === 'number')), l = unseenNotices().filter(x => x.at > since && !said.includes(x.key)).sort((a, b)=> rank(a) - rank(b) || b.at - a.at);
      const hello = `hello:${dayKey(new Date())}`;
      if(l.length) mindOn = { keys: l.map(x => x.key).concat(hello), text: mindWords(l[0]), more: l.length - 1, note: l[0] };
      else if(txReady && !said.includes(hello)){ mindOn = { keys: [hello], text: `${dayPart()}${chatName()}. How can I help you today?`, more: 0 }; clearTimeout(mindTimer); mindTimer = setTimeout(()=>{ if(mindOn && !mindOn.note){ mindDone(); drawMind(); } }, 20000); }
    }
    const card = $('#mindCard'), show = !!mindOn && !sheet;
    if(show && $('#mindText').textContent !== mindOn.text) $('#mindText').textContent = mindOn.text;
    if(show){ $('#mindMore').textContent = mindOn.more ? `and ${mindOn.more} more` : ''; $('#mindMore').hidden = !mindOn.more; }
    card.hidden = !show;
  }
  function openMind(){
    const m = mindOn; mindDone(); drawMind();
    openSheet('ask');
    if(!m || (m.note && /\|(hand|note):/.test(m.note.key) && askLog.some(x => x.hand))) return;
    const more = m.more ? [`There ${m.more === 1 ? 'is 1 more' : `are ${m.more} more`} in Notifications, at the bell.`] : [];
    askLog.push({ text: m.text, lines: more, next: m.note ? mindNext(m.note) : role === 'owner' ? ASK_START : STAFF_START, note: m.note }); askAt = Date.now(); clearTimeout(askTimer); askTimer = setTimeout(clearOldAsk, ASK_KEEP_MS + 500);
    drawAsk();
  }
  // The keyboard covers the bottom of the page without making it shorter, which left the question box floating in the
  // middle with the page behind showing under it. While it's open, Ask Ledger takes the part of the screen that is left.
  let tallest = 0, tallWide = 0;
  function fitAsk(){
    const v = window.visualViewport, el = $('#sheet'); if(!v) return;
    if(innerWidth !== tallWide){ tallWide = innerWidth; tallest = 0; }
    tallest = Math.max(tallest, document.documentElement.clientHeight, v.height);
    const typing = sheet === 'ask' && document.activeElement === $('#askBox') && v.height < tallest - 120, was = el.classList.contains('typing');
    if(!typing && !was) return;
    const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-zoom')) || 1;
    el.classList.toggle('typing', typing);
    el.style.top = typing ? v.offsetTop / zoom + 'px' : ''; el.style.height = typing ? v.height / zoom + 'px' : '';
    if(typing && !was) el.scrollTop = el.scrollHeight;
  }
  if(window.visualViewport) ['resize', 'scroll'].forEach(e => visualViewport.addEventListener(e, fitAsk));
  ['focusin', 'focusout'].forEach(e => $('#sheet').addEventListener(e, ()=> setTimeout(fitAsk, 0)));
  $('#mindBtn').addEventListener('click', openMind);
  $('#mindOpen').addEventListener('click', openMind);
  $('#mindX').addEventListener('click', ()=>{ mindDone(true); drawMind(); $('#mindBtn').focus({ preventScroll: true }); });
  // One question's answer, or null if the person or the shop changed while it was being worked out.
  async function askOne(q, still, day){
    let a;
    try{
      const r = askRead(q, askLast);
      if(!r.when && ASK_FIGURES.includes(r.about) && !['owe', 'due', 'now', 'fact'].includes(r.about)) r.when = day; // "yesterday" is for every question in the message
      const needs = r.about === 'profit' && r.yes ? new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1) : r.about === 'team' && !r.when ? askWhen(['last', '30', 'days']).from : r.about === 'compare' || (r.about === 'review' && !r.when) ? new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1) : ['best', 'review'].includes(r.about) && !r.when ? new Date(new Date().getFullYear(), new Date().getMonth(), 1) : r.when && r.when.from;
      const older = needs && ['profit', 'count', 'fees', 'lost', 'deleted', 'best', 'compare', 'team', 'review', 'now', 'steps'].includes(r.about) && needs.toISOString() < recentSinceISO();
      if(older && olderState === 'idle') await loadOlderTransactions();
      for(let i = 0; older && olderState === 'loading' && i < 100; i++) await new Promise(f => setTimeout(f, 200));
      if(!still() || !role) return null;
      r.quiet = !txReady || !countsReady || !pendingReady;
      if(!['tale', 'life', 'chat', 'remark', 'topic', 'math', 'know', 'look', 'taught'].includes(r.about) && (!txReady || !countsReady || !pendingReady)) a = { text: 'Still loading your records. Ask again in a moment.', lines: [], next: [q] };
      else if(older && olderState !== 'loaded') a = { text: "Older transactions haven't loaded, so I'd get that wrong. Check your connection and ask again.", lines: [], next: [q] };
      else { r.shops = await askShops(r, still); if(!still() || !role) return null; a = r.about === 'look' ? await askLook(r.look) : askAnswer(r); if(r.about && !['help', 'change', 'future', 'chat', 'remark', 'topic', 'math', 'know', 'look', 'taught'].includes(r.about)) askLast = r; }
      // Not the shop's business, or not understood: a general question can be looked up.
      const look = a.unknown && r.about !== 'look' && askLookFor(q, r.words);
      if(look) a = await askLook(look);
      if(!still() || !role) return null;
      if(a.unknown && isSaid(q)) a = { text: chatOne('said', SAID_BACK.say), lines: SAID_BACK.lines, next: EASY_NEXT, chat: true };
      if(a.unknown) askUnknown(q, r, a);
      if(['chat', 'remark'].includes(r.about)) a.chat = true; else askAside(r, a);
    }catch(e){ a = { text: "Something went wrong working that out. Try asking it another way.", lines: [], next: [] }; }
    return still() ? a : null;
  }
  function bellHtml(){
    bellItems = allNotices();
    const fresh = unseenNotices().map(x => x.key), today = midnightOf(dayKey(new Date())), many = role === 'owner' && shopList().length > 1;
    bellFresh = new Set([...(bellFresh || []), ...fresh]);
    if(fresh.length || !bellSeen()) try{ localStorage.setItem(seenKey(), JSON.stringify([...(bellSeen() || []), ...bellItems.map(x => x.key)].filter((k, i, l) => l.indexOf(k) === i).slice(-400))); }catch(e){}
    showBellCount(0);
    const offer = role === 'owner' && alertsWork() && !alertsHere() ? `<div class="settings-rows story-top"><button type="button" class="sheet-row" data-alerts="on">${ICON('<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10.500 18h3M12 7v5M12 14.500h.01"/>')}<span><b>Alert this phone</b><small>${escapeHtml(alertSaying || 'When a report is short or over, even with Ledger closed')}</small></span>${GO_ICON}</button></div>` : '';
    const story = offer + (role === 'owner' ? `<div class="settings-rows story-top"><button type="button" class="sheet-row" data-sheet="story">${THINK_ICON}<span><b>What happened today</b><small>Everything in ${escapeHtml(shopNameOf(bizId) || 'your shop')}, explained</small></span>${GO_ICON}</button><button type="button" class="sheet-row" data-sheet="ask">${ASK_ICON}<span><b>Ask Ledger</b><small>Questions, sums, and your report</small></span>${GO_ICON}</button><button type="button" class="sheet-row" data-sheet="teach">${ICON('<path d="M3 8.500L12 4l9 4.500-9 4.500z"/><path d="M7 10.800V16c3 2.300 7 2.300 10 0v-5.200M21 8.500V14"/>')}<span><b>Teach Ledger</b><small>${questionsLeft().length ? `${questionsLeft().length} question${questionsLeft().length === 1 ? '' : 's'} to answer` : 'Give it answers for your staff'}</small></span>${GO_ICON}</button></div>` : `<div class="settings-rows story-top"><button type="button" class="sheet-row" data-sheet="ask">${ASK_ICON}<span><b>Ask Ledger</b><small>Sums, your report, and what to do</small></span>${GO_ICON}</button></div>`);
    if(!bellItems.length) return story + `<div class="bell-none">${ICON('<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15z"/><path d="M10 20.500a2.200 2.200 0 0 0 4 0"/><path d="M12 5V3.500"/>')}<b>${countsReady && pendingReady ? 'Nothing new' : 'Loading…'}</b><small>${role === 'owner' ? 'Reports, customers due, money paid back and deleted transactions show here.' : 'Customers due and reports not entered show here.'}</small></div>`;
    const row = x => `<button type="button" class="sheet-row bell-row" data-note="${escapeHtml(x.key)}"><span class="bell-ic ${x.colour}">${ICON(BELL_ICONS[x.icon])}</span><span><b${x.who ? ' class="named"' : ''}>${x.who ? `<span>${escapeHtml(x.who)}</span> ` : ''}<span>${escapeHtml(x.title)}</span></b><small>${escapeHtml([many ? shopNameOf(x.shop) : '', x.sub].filter(Boolean).join(' · ')) || '&nbsp;'}</small></span><span class="bell-at">${logTimeFormat.format(new Date(x.at))}<i class="${bellFresh.has(x.key) ? 'new' : ''}">${bellFresh.has(x.key) ? '<span class="sr-only">New</span>' : ''}</i></span></button>`;
    return story + [['Today', bellItems.filter(x => x.at >= today)], ['Yesterday', bellItems.filter(x => x.at < today)]].filter(([, l]) => l.length).map(([t, l]) => `<div class="sheet-cap">${t}</div><div class="settings-rows">${l.map(row).join('')}</div>`).join('');
  }
  function openNotice(x){
    if(!x) return;
    // Another shop's, or from inside Control Center: Ledger opens afresh at the right place.
    if(x.shop !== bizId || sideOpen() || $('#calcCard').classList.contains('calc-full')){ const problem = switchShop(x.shop, x.go); if(problem) setStatus(problem, 'error'); return; }
    sheetFocus = null;
    if(!(history.state && history.state.ledgerSheet)){ hideSheet(); return goTo(x.go); }
    window.addEventListener('popstate', ()=> setTimeout(goTo, 60, x.go), { once: true });
    history.go(-(history.state.sheets || 1)); // out of all of them
  }
  function goTo(go){
    if(!go || !role) return;
    if(go.sheet){ teachOpen = null; return openSheet(go.sheet); }
    if(go.page === 'activity'){ if(role === 'owner'){ openSide(); $('#activityToggle').click(); } return; }
    if($(`#${go.card}Content`).style.display !== 'block') $(`#${go.card}Toggle`).click();
    const card = $(`#${go.card}Toggle`).closest('.card');
    if(go.card === 'count'){
      if(go.day >= $('#countDay').min) $('#countDay').value = go.day;
      const saved = (counts[go.day] || {})[go.part];
      countPart = saved ? reportOf(go.part) : go.part; countEditing = false;
      cashStatus('#countStatus', ''); renderCount();
      if(go.fill && !saved) fillCount(go.fill);
    }
    card.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  // A draft worked out with the mind, put in the form's boxes. Nothing is saved until Save is tapped there.
  function fillCount(got){
    while(cashInputs().length < got.cash.length && cashBoxes < CASH_BOXES_MAX) $('#addCashBoxBtn').click();
    const put = (key, v) =>{ const el = countInput(key); if(el) el.value = v === undefined ? '' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }); };
    Object.keys(got).filter(k => k !== 'cash').forEach(k => put(k, got[k]));
    cashInputs().forEach((el, i) => put(el.dataset.key, got.cash[i]));
    showDoubt(''); renderCountTotals();
    cashStatus('#countStatus', 'Filled in from your draft. Check it, then tap Save.', 'deepgreen');
    clearTimeout($('#countStatus')._t); // it stays until Save is tapped
  }
  function goAfterSwitch(){
    let go = null;
    try{ go = JSON.parse(sessionStorage.getItem(GO_KEY)); sessionStorage.removeItem(GO_KEY); }catch(e){}
    if(!go) return;
    const until = Date.now() + 8000;
    (function wait(){ if(!role) return; if((countsReady && pendingReady) || Date.now() > until) goTo(go); else setTimeout(wait, 100); })();
  }

  function authErrorMessage(err){
    const code = (err && err.code) || '';
    if(['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email', 'auth/invalid-login-credentials'].includes(code)) return 'Wrong email or password.';
    if(code === 'auth/network-request-failed') return 'No internet connection — connect and try again.';
    if(code === 'auth/too-many-requests') return 'Too many attempts — wait a few minutes and try again.';
    return (err && err.message) || 'Sign-in failed.';
  }

  // BUSINESS OWNER / STAFF choice on the sign-in screen. It doesn't grant anything —
  // the account decides what someone can do — but signing in with the wrong one chosen is
  // refused with a clear message, so nobody ends up confused about which login they used.
  // Nothing is pre-selected or remembered: the person picks one every time they sign in.
  let loginChoice = null;
  let loginIntent = null;      // set only for a sign-in typed on this screen
  let loginUsername = '';      // the username typed, if it wasn't an email
  let loginMismatchMsg = '';
  function renderLoginChoice(){
    $('#authRole').querySelectorAll('button').forEach(b => { b.classList.toggle('active', b.dataset.val === loginChoice); b.setAttribute('aria-pressed', String(b.dataset.val === loginChoice)); });
    $('#authSub').textContent = loginChoice === 'owner' ? 'Sign in as BUSINESS OWNER'
      : loginChoice === 'staff' ? 'Sign in as STAFF'
      : 'Choose how you are signing in';
  }
  $('#authRole').querySelectorAll('button').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      loginChoice = btn.dataset.val;
      $('#authStatus').textContent = '';
      renderLoginChoice();
    });
  });
  renderLoginChoice();
  // Show / hide the password while typing it.
  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 6.1A9.7 9.7 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3.1 3.8M6.4 7.6A16.6 16.6 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.2 9.2 0 0 0 4.2-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  function setPwVisible(show){
    $('#authPassword').type = show ? 'text' : 'password';
    $('#authPwToggle').innerHTML = show ? EYE_OFF : EYE;
    $('#authPwToggle').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    $('#authPwToggle').setAttribute('aria-pressed', String(show));
  }
  setPwVisible(false);
  $('#authPwToggle').addEventListener('click', ()=>{ setPwVisible($('#authPassword').type === 'password'); $('#authPassword').focus(); });
  $('#authForm').addEventListener('submit', ()=> setPwVisible(false), true);
  // Returns true when the account doesn't match the option picked; signs it back out.
  // An owner's username has to be typed exactly as it was saved, capitals included.
  function rejectUsernameCase(saved){
    const typed = loginUsername;
    loginUsername = '';
    if(!typed || !saved || typed === saved || typed.toLowerCase() !== saved.toLowerCase()) return false;
    loginIntent = null; signingIn = false;
    loginMismatchMsg = 'Type your username exactly as you saved it, with the same capital and small letters. You can also sign in with your email.';
    fb.signOut(fb.auth);
    return true;
  }
  function rejectLoginMismatch(actualRole){
    const intent = loginIntent;
    loginIntent = null;
    if(!intent || intent === actualRole) return false;
    loginMismatchMsg = actualRole === 'owner'
      ? 'This is a BUSINESS OWNER login — choose "BUSINESS OWNER" and sign in again.'
      : 'This is a STAFF login — choose "STAFF" and sign in again.';
    fb.signOut(fb.auth);
    return true;
  }

  $('#authForm').addEventListener('submit', async (e)=>{
    e.preventDefault();
    if(!fb) return;
    if(!loginChoice){
      $('#authStatus').className = 'status error';
      $('#authStatus').textContent = 'Choose BUSINESS OWNER or STAFF first.';
      return;
    }
    loginIntent = loginChoice;
    loginUsername = $('#authEmail').value.includes('@') ? '' : $('#authEmail').value.trim();
    loginMismatchMsg = '';
    const btn = $('#authSubmit');
    const st = $('#authStatus');
    btn.disabled = true;
    st.className = 'status';
    st.textContent = 'Signing in…';
    try{
      signingIn = true;
      await fb.signInWithEmailAndPassword(fb.auth, await resolveLogin($('#authEmail').value), $('#authPassword').value);
      $('#authPassword').value = '';
      st.textContent = '';
    }catch(err){
      signingIn = false;
      st.textContent = authErrorMessage(err);
      st.className = 'status error';
    }finally{
      btn.disabled = false;
    }
  });

  $('#showSignup').addEventListener('click', ()=>{ $('#authStatus').textContent = ''; showGate('signup'); });
  $('#showSignin').addEventListener('click', ()=>{ $('#authStatus').textContent = ''; showGate('form'); });
  $('#setupSignOut').addEventListener('click', ()=>{ if(fb) fb.signOut(fb.auth); });

  function signupErrorMessage(err){
    const code = (err && err.code) || '';
    if(code === 'auth/email-already-in-use') return 'That email already has an account — go back and sign in instead.';
    if(code === 'auth/weak-password') return 'The password must be at least 6 characters.';
    if(code === 'auth/invalid-email') return "That email address doesn't look right.";
    if(code === 'auth/network-request-failed') return 'No internet connection — connect and try again.';
    if(code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') return 'New accounts are switched off in Firebase (Authentication → Settings → User actions → Enable create).';
    return (err && err.message) || 'Could not create the account.';
  }

  // Business owners only: creates their login, then their business. Salespeople are
  // added by their owner instead, so this never creates a salesperson.
  $('#signupForm').addEventListener('submit', async (e)=>{
    e.preventDefault();
    if(!fb) return;
    const name = $('#signupBizName').value.trim();
    const ownerName = $('#signupOwnerName').value.trim();
    const email = $('#signupEmail').value.trim();
    const phone = $('#signupPhone').value.trim();
    const password = $('#signupPassword').value;
    const st = $('#authStatus');
    if(!name || !ownerName || !email || !phone || !password){ st.className = 'status error'; st.textContent = 'Enter the business name, your name, your email, your phone number and a password.'; return; }
    const providers = pickedProviders('#signupForm');
    if(!providers){ st.className = 'status error'; st.textContent = PICK_MSG; return; }
    // A real number helps the Ledger team check new sign-ups before approving them.
    if(!/^\+?[0-9][0-9 ()-]{8,}$/.test(phone) || !validPhone(normalizePhone(phone))){ st.className = 'status error'; st.textContent = 'Enter a valid phone number, e.g. 0803 123 4567.'; return; }
    {
      const [byPhone, byEmail] = await Promise.all([activeBlock(blockKeyPhone(phone)), activeBlock(blockKeyEmail(email))]);
      if(byPhone || byEmail){ st.className = 'status error'; st.textContent = blockedSignupMsg(byPhone ? 'phone number' : 'email address', byPhone || byEmail); return; }
    }
    if(!$('#signupTerms').checked){ st.className = 'status error'; st.textContent = 'Tick the box to agree to the Terms of Use and Privacy Policy.'; return; }
    const username = $('#signupUsername').value.trim();
    if(username){
      const problem = await ownerUsernameProblem(username).catch(()=> '');
      if(problem){ st.className = 'status error'; st.textContent = problem; return; }
    }
    const btn = $('#signupSubmit');
    btn.disabled = true;
    st.className = 'status';
    st.textContent = 'Creating your account…';
    pendingSignup = { name, ownerName };
    loginIntent = 'owner';
    warmEmailService();
    try{
      const cred = await fb.createUserWithEmailAndPassword(fb.auth, email, password);
      currentUser = cred.user;
      savePending({ name, ownerName, username, phone: normalizePhone(phone), providers });
      await sendVerifyEmail(cred.user);
      $('#signupPassword').value = '';
      st.textContent = '';
      showVerify();
    }catch(err){
      st.className = 'status error';
      st.textContent = signupErrorMessage(err);
      if(currentUser){ showSetup(false); } else { showGate('signup'); }
    }finally{
      pendingSignup = null;
      btn.disabled = false;
    }
  });

  $('#verifyDone').addEventListener('click', async ()=>{
    if(!fb || !currentUser) return;
    const st = $('#authStatus'); const btn = $('#verifyDone');
    btn.disabled = true; st.className = 'status'; st.textContent = 'Checking…';
    try{
      await fb.reloadUser(currentUser);
      if(!fb.auth.currentUser.emailVerified){ st.className = 'status error'; st.textContent = "Not confirmed yet — open the link in the email first (check spam), then tap again."; return; }
      currentUser = fb.auth.currentUser;
      await currentUser.getIdToken(true); // so the rules see the confirmed email
      const pending = readPending();
      if(pending && pending.name && pending.ownerName){
        st.textContent = 'Setting up your business…';
        pendingSignup = pending;
        // The username was free when they signed up; if someone took it since, it's left off
        // and they can pick another in Settings once approved.
        let username = '';
        if(pending.username){ try{ if(!(await ownerUsernameProblem(pending.username))) username = pending.username; }catch(e){} }
        await createBusiness(pending.name, pending.ownerName, st, false, username, pending.phone || '', pending.providers);
        clearPending();
        st.textContent = '';
        if(!role) findBusiness(currentUser);
      }else{
        st.textContent = '';
        showSetup(false);
      }
    }catch(err){
      st.className = 'status error'; st.textContent = 'Could not finish: ' + ((err && err.message) || 'error') + ' — try again.';
      if(err && err.code === 'permission-denied'){
        const pending = readPending() || {};
        const [byPhone, byEmail] = await Promise.all([activeBlock(blockKeyPhone(pending.phone)), activeBlock(blockKeyEmail(currentUser && currentUser.email))]);
        if(byPhone || byEmail) st.textContent = blockedSignupMsg(byPhone ? 'phone number' : 'email address', byPhone || byEmail);
      }
    }finally{ pendingSignup = null; btn.disabled = false; }
  });
  $('#verifyResend').addEventListener('click', async ()=>{
    if(!fb || !currentUser) return;
    const st = $('#authStatus'), btn = $('#verifyResend');
    btn.disabled = true; st.className = 'status'; st.textContent = 'Sending…';
    try{ await sendVerifyEmail(currentUser); st.className = 'status deepgreen'; st.textContent = 'Sent again ✓ Check your inbox and spam folder.'; }
    catch(err){ st.className = 'status error'; st.textContent = (err && err.code) === 'auth/too-many-requests' ? 'Please wait a few minutes before sending another.' : "Couldn't send the email — try again."; }
    finally{ btn.disabled = false; }
  });
  $('#verifySignOut').addEventListener('click', ()=>{ if(fb) fb.signOut(fb.auth); });

  $('#setupForm').addEventListener('submit', async (e)=>{
    e.preventDefault();
    if(!fb || !currentUser) return;
    const name = $('#setupBizName').value.trim();
    const ownerName = $('#setupOwnerName').value.trim();
    const st = $('#authStatus');
    const phone = normalizePhone($('#setupPhone').value);
    const isAdminLogin = currentUser.uid === PLATFORM_ADMIN_UID;
    if(!name || !ownerName || (!isAdminLogin && !$('#setupPhone').value.trim())){ st.className = 'status error'; st.textContent = isAdminLogin ? 'Enter your business name and your name.' : 'Enter your business name, your name and your phone number.'; return; }
    if(!isAdminLogin && !validPhone(phone)){ st.className = 'status error'; st.textContent = 'Enter a valid phone number, e.g. 0803 123 4567.'; return; }
    const legacySetup = $('#setupForm').dataset.legacy === '1', providers = legacySetup ? null : pickedProviders('#setupForm');
    if(!legacySetup && !providers){ st.className = 'status error'; st.textContent = PICK_MSG; return; }
    if(!$('#setupTerms').checked){ st.className = 'status error'; st.textContent = 'Tick the box to agree to the Terms of Use and Privacy Policy.'; return; }
    const btn = $('#setupSubmit');
    btn.disabled = true;
    pendingSignup = { name, ownerName };
    try{
      await createBusiness(name, ownerName, st, legacySetup, '', phone, providers);
      clearPending();
      st.textContent = '';
    }catch(err){
      st.className = 'status error';
      st.textContent = 'Could not finish: ' + err.message + ' — tap the button to try again.';
    }finally{
      pendingSignup = null;
      btn.disabled = false;
      if(!role) findBusiness(currentUser);
    }
  });

  function renderAdminUI(){
    const isAdminNow = role === 'owner' && currentUser && currentUser.uid === PLATFORM_ADMIN_UID;
    $('#adminSection').style.display = isAdminNow ? '' : 'none';
    $('#setCatAdmin').style.display = isAdminNow ? '' : 'none';
  }
  const adminDateFormat = new Intl.DateTimeFormat('en-NG', { day:'numeric', month:'short', year:'numeric' });
  const adminTimeFormat = new Intl.DateTimeFormat('en-NG', { hour:'numeric', minute:'2-digit', hour12: true });
  const REMOVE_DAYS = 90; // "Remove access" lasts 3 months; suspending is for good
  async function loadAdminList(){
    const st = $('#adminStatus');
    const list = $('#adminList');
    if(offlineBlock(st)) return;
    st.className = 'status'; st.textContent = 'Loading…';
    try{
      const snap = await fb.getDocs(fb.collection(fb.db, 'businesses'));
      // An owner's other shops are listed on their card, and follow whatever is done to it.
      const more = {};
      snap.docs.filter(d => ownerOf(d.id) !== d.id).forEach(d =>{ (more[ownerOf(d.id)] = more[ownerOf(d.id)] || []).push({ id: d.id, name: d.data().name || '' }); });
      const rows = await Promise.all(snap.docs.filter(d => ownerOf(d.id) === d.id).map(async d=>{
        const data = d.data() || {};
        let email = data.ownerEmail || '';
        // The name in their Team row (kept up to date if they rename themselves), else the
        // name given at sign-up.
        let ownerName = '';
        try{
          const o = await fb.getDoc(fb.doc(fb.db, 'businesses', d.id, 'staff', d.id));
          if(o.exists()){ ownerName = o.data().name || ''; email = email || o.data().email || ''; }
        }catch(e){}
        ownerName = ownerName || (data.ownerName || '').trim();
        const createdAt = data.createdAt && data.createdAt.toDate ? data.createdAt.toDate() : null;
        const removedUntil = data.removedUntil && data.removedUntil.toDate ? data.removedUntil.toDate() : null;
        const declined = data.approved === false && data.declined === true;
        const pending = data.approved === false && !declined;
        const removed = data.removed === true;
        const suspended = !!data.suspended;
        const status = suspended ? 'suspended' : removed ? 'removed' : pending ? 'pending' : declined ? 'declined' : 'active';
        return { id: d.id, name: data.name || '', ownerName, email, phone: data.ownerPhone || '', createdAt, removedUntil, status, more: more[d.id] || [],
          createdMs: createdAt ? createdAt.getTime() : 0 };
      }));
      // Waiting for approval first, then newest first.
      rows.sort((a,b)=> ((b.status === 'pending') - (a.status === 'pending')) || (b.createdMs - a.createdMs));
      const waiting = rows.filter(r => r.status === 'pending').length;
      const statusText = r => ({ pending: 'Waiting for approval', declined: 'Declined', suspended: 'Suspended',
        removed: r.removedUntil ? `Access removed until ${adminDateFormat.format(r.removedUntil)}` : 'Access removed', active: 'Active' })[r.status];
      const actions = r => {
        if(r.id === PLATFORM_ADMIN_UID) return '';
        // New sign-ups: Approve or Decline (a declined one can still be approved later).
        // Approved: Remove access (3 months) or Suspend (for good), for misuse of the app.
        const btns = {
          pending: `<button type="button" class="admin-approve" data-id="${r.id}">Approve</button><button type="button" class="admin-decline danger" data-id="${r.id}">Decline</button>`,
          declined: `<button type="button" class="admin-approve" data-id="${r.id}">Approve after all</button>`,
          active: `<button type="button" class="admin-remove danger" data-id="${r.id}">Remove access (3 months)</button><button type="button" class="admin-suspend danger" data-id="${r.id}">Suspend</button>`,
          removed: `<button type="button" class="admin-restore" data-id="${r.id}">Restore access</button><button type="button" class="admin-suspend danger" data-id="${r.id}">Suspend</button>`,
          suspended: `<button type="button" class="admin-restore" data-id="${r.id}">Restore access</button>`
        }[r.status];
        return `<div class="team-actions">${btns}</div>`;
      };
      const line = (label, value) => `<div class="admin-row"><span class="admin-label">${label}</span><span class="admin-value">${value}</span></div>`;
      list.innerHTML = rows.map(r => `<div class="admin-biz is-${r.status}${r.status === 'suspended' || r.status === 'declined' || r.status === 'removed' ? ' suspended' : ''}${r.status === 'pending' ? ' pending' : ''}" data-id="${r.id}">
        <div class="admin-top"><span class="admin-type${r.id === PLATFORM_ADMIN_UID ? ' master' : ''}">${r.id === PLATFORM_ADMIN_UID ? 'MASTER ADMIN' : 'BUSINESS OWNER'}</span></div>
        ${line('Name', r.ownerName ? escapeHtml(r.ownerName) : '<span class="admin-none">—</span>')}
        ${line('Business name', r.name ? `<span class="admin-name">${escapeHtml(r.name)}</span>` : '<span class="admin-none">—</span>')}
        ${r.more.length ? line('Other shops', escapeHtml(r.more.map(s => s.name).join(', '))) : ''}
        ${line('Phone number', r.phone ? escapeHtml(formatPhone(r.phone)) : '<span class="admin-none">—</span>')}
        ${line('Email address', r.email ? escapeHtml(r.email) : '<span class="admin-none">—</span>')}
        ${line('Time created', r.createdAt ? `${adminDateFormat.format(r.createdAt)}, ${adminTimeFormat.format(r.createdAt)}` : '<span class="admin-none">—</span>')}
        ${line('Status', `<span class="admin-status">${statusText(r)}</span>`)}
        ${actions(r)}
      </div>`).join('');
      st.textContent = `${rows.length} business${rows.length === 1 ? '' : 'es'}` + (waiting ? ` · ${waiting} waiting for approval` : '');
      const byId = id => rows.find(r => r.id === id) || {};
      // The owner's email and phone, blocked from signing up again (until a date, or for good).
      const setBlocks = (batch, r, until, reason) => {
        const data = { until, reason, businessId: r.id, at: fb.serverTimestamp() };
        if(r.email) batch.set(fb.doc(fb.db, 'blocked', blockKeyEmail(r.email)), data);
        if(r.phone && validPhone(normalizePhone(r.phone))) batch.set(fb.doc(fb.db, 'blocked', blockKeyPhone(r.phone)), data);
      };
      const clearBlocks = (batch, r) => {
        if(r.email) batch.delete(fb.doc(fb.db, 'blocked', blockKeyEmail(r.email)));
        if(r.phone && validPhone(normalizePhone(r.phone))) batch.delete(fb.doc(fb.db, 'blocked', blockKeyPhone(r.phone)));
      };
      const run = async (label, fn) => {
        if(offlineBlock(st)) return;
        try{ await fn(); loadAdminList(); }
        catch(err){ st.className = 'status error'; st.textContent = `Could not ${label}: ` + err.message; }
      };
      const bizRef = id => fb.doc(fb.db, 'businesses', id);
      const allOf = (batch, r, change) => [r.id, ...r.more.map(s => s.id)].forEach(id => batch.update(bizRef(id), change));
      list.querySelectorAll('.admin-approve').forEach(btn=>{
        btn.addEventListener('click', ()=>{
          btn.disabled = true;
          run('approve', ()=>{
            const batch = fb.writeBatch(fb.db);
            batch.update(bizRef(btn.dataset.id), { approved: true, approvedAt: fb.serverTimestamp(), declined: false });
            byId(btn.dataset.id).more.forEach(s => batch.update(bizRef(s.id), { removed: false, removedUntil: null })); // applied again after a removal
            return batch.commit();
          })
            .finally(()=>{ btn.disabled = false; });
        });
      });

      // Declining, removing access and suspending ask for confirmation in a box on the card, saying
      // exactly what will happen; nothing changes until "Yes" is tapped.
      const askConfirm = (btn, message, yesLabel, onYes) => {
        const card = btn.closest('.admin-biz');
        list.querySelectorAll('.admin-confirm').forEach(el => el.remove());
        const box = document.createElement('div');
        box.className = 'admin-confirm';
        box.innerHTML = `<div class="admin-confirm-msg">${message}</div><div class="admin-confirm-btns"><button type="button" class="admin-confirm-no">Cancel</button><button type="button" class="admin-confirm-yes">${yesLabel}</button></div>`;
        card.appendChild(box);
        box.querySelector('.admin-confirm-no').addEventListener('click', ()=> box.remove());
        box.querySelector('.admin-confirm-yes').addEventListener('click', ()=>{
          box.querySelectorAll('button').forEach(b => b.disabled = true);
          onYes();
        });
        box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      };
      const bizLabel = r => `<strong>${escapeHtml(r.name || 'this business')}</strong>${r.ownerName ? ` (${escapeHtml(r.ownerName)})` : ''}`;
      list.querySelectorAll('.admin-decline').forEach(btn=>{
        btn.addEventListener('click', ()=>{
          const r = byId(btn.dataset.id);
          askConfirm(btn, `Decline the sign-up for ${bizLabel(r)}? The owner will see that their account wasn't approved, and won't be able to use Ledger. You can still approve them later with "Approve after all".`,
            'Yes, decline', ()=> run('decline', ()=> fb.updateDoc(bizRef(r.id), { declined: true, declinedAt: fb.serverTimestamp() })));
        });
      });
      list.querySelectorAll('.admin-remove').forEach(btn=>{
        btn.addEventListener('click', ()=>{
          const r = byId(btn.dataset.id);
          const untilDate = new Date(Date.now() + REMOVE_DAYS * 86400e3);
          askConfirm(btn, `Remove access for ${bizLabel(r)} for 3 months? Its owner and staff are locked out until <strong>${adminDateFormat.format(untilDate)}</strong>, and the owner's email and phone number can't create another account until then. You can restore them earlier.`,
            'Yes, remove access', ()=> run('remove access', ()=>{
              const until = fb.Timestamp.fromDate(untilDate);
              const batch = fb.writeBatch(fb.db);
              allOf(batch, r, { removed: true, removedAt: fb.serverTimestamp(), removedUntil: until });
              setBlocks(batch, r, until, 'removed');
              return batch.commit();
            }));
        });
      });
      list.querySelectorAll('.admin-suspend').forEach(btn=>{
        btn.addEventListener('click', ()=>{
          const r = byId(btn.dataset.id);
          askConfirm(btn, `Suspend ${bizLabel(r)} for good? Its owner and staff are locked out straight away, and the owner's email and phone number can <strong>never</strong> create another Ledger account. Only you can restore them.`,
            'Yes, suspend for good', ()=> run('suspend', ()=>{
              const batch = fb.writeBatch(fb.db);
              allOf(batch, r, { suspended: true, suspendedAt: fb.serverTimestamp() });
              setBlocks(batch, r, null, 'suspended');
              return batch.commit();
            }));
        });
      });
      list.querySelectorAll('.admin-restore').forEach(btn=>{
        btn.addEventListener('click', ()=> run('restore', ()=>{
          const r = byId(btn.dataset.id);
          const batch = fb.writeBatch(fb.db);
          allOf(batch, r, { suspended: false, suspendedAt: null, removed: false, removedUntil: null });
          clearBlocks(batch, r);
          return batch.commit();
        }));
      });
    }catch(err){
      st.className = 'status error';
      st.textContent = 'Could not load businesses: ' + err.message;
    }
  }
  $('#adminRefreshBtn').addEventListener('click', ()=>{ $('#adminRefreshBtn').textContent = 'Refresh list'; loadAdminList(); });

  // The "copy missing entries" box only shows when the old ledger really has entries this
  // business doesn't. Checked once per session when Settings opens; after a full check the
  // old ledger's size is remembered on this device, so later checks cost a single read.
  let legacyLedgerState = 'unknown'; // unknown | checking | missing | done
  const isLegacyOwnerNow = () => role === 'owner' && bizId === LEGACY_OWNER_UID;
  function renderLegacyUI(){
    $('#legacySection').style.display = (isLegacyOwnerNow() && legacyLedgerState === 'missing') ? '' : 'none';
  }
  async function checkLegacyLedger(){
    if(!fb || !isLegacyOwnerNow() || legacyLedgerState === 'checking' || legacyLedgerState === 'done') return;
    legacyLedgerState = 'checking';
    const key = LS_PREFIX + 'legacyCheckedCount:' + currentUser.uid;
    try{
      const total = (await fb.getCountFromServer(fb.collection(fb.db, 'transactions'))).data().count;
      let saved = null; try{ saved = localStorage.getItem(key); }catch(e){}
      if(saved !== null && Number(saved) === total){ legacyLedgerState = 'done'; }
      else{
        const [legacySnap, haveSnap] = await Promise.all([
          fb.getDocs(fb.collection(fb.db, 'transactions')),
          fb.getDocs(fb.collection(fb.db, 'businesses', currentUser.uid, 'transactions'))
        ]);
        const have = new Set(haveSnap.docs.map(d => d.id));
        const missing = legacySnap.docs.filter(d => !have.has(d.id)).length;
        legacyLedgerState = missing ? 'missing' : 'done';
        if(!missing){ try{ localStorage.setItem(key, String(total)); }catch(e){} }
      }
    }catch(e){ legacyLedgerState = 'unknown'; }
    renderLegacyUI();
  }
  $('#legacyRecopyBtn').addEventListener('click', async ()=>{
    const st = $('#legacyStatus');
    const btn = $('#legacyRecopyBtn');
    if(offlineBlock(st)) return;
    btn.disabled = true;
    try{
      const n = (await moveLegacyLedger(st, true)).copied;
      st.className = 'status deepgreen';
      st.textContent = n ? `Copied ${n} missing entr${n === 1 ? 'y' : 'ies'} ✓` : 'Nothing missing — everything is already here ✓';
      legacyLedgerState = 'unknown'; setTimeout(checkLegacyLedger, 2500); // hides the box once all is copied
      reloadAllTransactions(); render();
    }catch(err){
      st.className = 'status error';
      st.textContent = 'Could not copy: ' + err.message;
    }finally{ btn.disabled = false; }
  });

  // Owners can change their business name and their own name once every 30 days, and their
  // phone number once every 90 days (the rules enforce it too); the master admin is exempt.
  // Their email changes once in 365 days, the master admin's 3 times.
  const NAME_EDIT_DAYS = 30, PHONE_EDIT_DAYS = 90, EMAIL_EDIT_DAYS = 365;
  const isMasterAdmin = () => !!currentUser && currentUser.uid === PLATFORM_ADMIN_UID;
  function nextEditDate(atField, days){
    if(isMasterAdmin()) return null;
    const at = bizMeta[atField];
    const d = at && at.toDate ? at.toDate() : null;
    if(!d) return null;
    const next = new Date(d.getTime() + days * 86400e3);
    return next > new Date() ? next : null;
  }
  function renderEditLimits(){
    if(role !== 'owner') return;
    const nameNext = nextEditDate('nameChangedAt', NAME_EDIT_DAYS);
    const phoneNext = nextEditDate('phoneChangedAt', PHONE_EDIT_DAYS);
    $('#bizNameLimit').textContent = isMasterAdmin() ? 'As master admin you can change this any time.'
      : nameNext ? `Changed recently — you can change it again on ${longDate(nameNext)}.` : 'Can be changed once every 30 days.';
    $('#ownerPhoneLimit').textContent = isMasterAdmin() ? 'As master admin you can change this any time.'
      : phoneNext ? `Changed recently — you can change it again on ${longDate(phoneNext)}.` : 'Can be changed once every 3 months.';
    const phoneInput = $('#ownerPhoneInput');
    if(document.activeElement !== phoneInput) phoneInput.value = formatPhone(bizMeta.ownerPhone || '');
    showSaveButtons();
    $('#ownerEmailShown').value = (currentUser && currentUser.email) || bizMeta.ownerEmail || '';
    const emailNext = nextEmailDate(), left = 3 - emailTimes().length;
    $('#emailChangeBtn').disabled = !!emailNext;
    if(emailNext) closeEmailForm();
    $('#ownerEmailLimit').textContent = emailNext ? `${isMasterAdmin() ? 'Changed 3 times this year' : 'Changed recently'} — you can change it again on ${longDate(emailNext)}.`
      : isMasterAdmin() ? `Can be changed 3 times a year. ${left === 3 ? 'None used yet.' : `${left} left.`}` : 'Can be changed once a year.';
  }
  // The changes made in the last 365 days, newest first.
  const emailTimes = () => ['emailChangedAt', 'emailChangedAt2', 'emailChangedAt3'].map(k => bizMeta[k] && bizMeta[k].toDate ? bizMeta[k].toDate().getTime() : 0).filter(t => t > Date.now() - EMAIL_EDIT_DAYS * 86400e3);
  function nextEmailDate(){
    const t = emailTimes(), allowed = isMasterAdmin() ? 3 : 1;
    return t.length < allowed ? null : new Date(t[allowed - 1] + EMAIL_EDIT_DAYS * 86400e3);
  }
  function closeEmailForm(){
    $('#emailChangeForm').style.display = 'none'; $('#emailChangeBtn').style.display = '';
    $('#newEmailInput').value = ''; $('#emailPassword').value = '';
  }
  $('#emailChangeBtn').addEventListener('click', ()=>{
    $('#emailChangeForm').style.display = ''; $('#emailChangeBtn').style.display = 'none';
    $('#emailWaiting').style.display = 'none'; $('#ownerEmailStatus').textContent = '';
    $('#newEmailInput').focus();
  });
  $('#emailPassword').addEventListener('focus', warmEmailService);
  $('#emailCancelBtn').addEventListener('click', ()=>{ closeEmailForm(); $('#ownerEmailStatus').textContent = ''; });
  $('#emailChangeForm').addEventListener('submit', async e =>{
    e.preventDefault();
    if(!fb || role !== 'owner' || !currentUser) return;
    const st = $('#ownerEmailStatus'), btn = $('#emailSendBtn'), user = currentUser, email = $('#newEmailInput').value.trim().toLowerCase(), password = $('#emailPassword').value;
    st.className = 'status error';
    const next = nextEmailDate();
    if(next){ st.textContent = `You can change your email again on ${longDate(next)}.`; return; }
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){ st.textContent = 'Enter a valid email, e.g. ada@gmail.com.'; return; }
    if(email === (user.email || '').toLowerCase()){ st.textContent = "That's already your email."; return; }
    if(!password){ st.textContent = 'Enter your password.'; return; }
    if(offlineBlock(st)) return;
    // Opening the link signs every phone out, so nothing may still be waiting to upload.
    if(pendingUploads > 0){ st.textContent = `${pendingUploads} transaction${pendingUploads === 1 ? '' : 's'} not uploaded yet. Wait a moment, then try again.`; return; }
    btn.disabled = true; st.className = 'status'; st.textContent = 'Sending…';
    try{
      const [, blocked] = await Promise.all([fb.checkPassword(user, password), activeBlock(blockKeyEmail(email))]);
      if(blocked){ st.className = 'status error'; st.textContent = "That email can't be used on Ledger."; return; }
      await sendChangeEmail(user, email);
      closeEmailForm();
      st.textContent = '';
      $('#emailWaiting').innerHTML = `We sent a link to <strong>${escapeHtml(email)}</strong>. Open it to finish (check spam too).<br>Until then, keep signing in with ${escapeHtml(user.email)}. After you open it, every phone you're signed in on will ask you to sign in with the new email.`;
      $('#emailWaiting').style.display = '';
    }catch(err){
      const code = (err && err.code) || '';
      st.className = 'status error';
      st.textContent = /wrong-password|invalid-credential|invalid-login/.test(code) ? "That password isn't right."
        : code === 'auth/email-already-in-use' ? 'That email already has a Ledger login. Use a different one.'
        : code === 'auth/too-many-requests' ? 'Too many tries — wait a minute, then try again.'
        : code === 'auth/network-request-failed' ? 'No internet connection — connect and try again.' : "Couldn't send the link. Try again in a moment.";
    }finally{ btn.disabled = false; }
  });
  // After the link is opened and the owner signs in, the business, their Team row and their
  // username follow the new email. Nothing else is stored under an email.
  let emailSyncTried = '';
  async function syncOwnerEmail(){
    const user = currentUser, low = v => (v || '').toLowerCase();
    if(!fb || role !== 'owner' || !user || !user.email || low(bizMeta.ownerEmail) === low(user.email) || emailSyncTried === user.uid + user.email) return;
    emailSyncTried = user.uid + user.email;
    try{
      // A phone still on the old sign-in fails here, so it can't put the old email back.
      await fb.reloadUser(user); await user.getIdToken(true);
      if(currentUser !== user || role !== 'owner' || low(bizMeta.ownerEmail) === low(user.email)) return;
      const was = bizMeta.ownerEmail, email = user.email, change = { ownerEmail: email };
      if(was && low(bizMeta.previousEmail) === low(email)) change.previousEmail = null;
      else if(was) Object.assign(change, { previousEmail: was, emailChangedAt: fb.serverTimestamp(), emailChangedAt2: bizMeta.emailChangedAt || null, emailChangedAt3: bizMeta.emailChangedAt2 || null });
      const batch = fb.writeBatch(fb.db);
      batch.update(fb.doc(fb.db, 'businesses', user.uid), change);
      batch.set(fb.doc(fb.db, 'businesses', user.uid, 'staff', user.uid), { email }, { merge: true });
      if(ownerUsername) batch.set(fb.doc(fb.db, 'usernames', ownerUsername.toLowerCase()), { email, businessId: user.uid });
      await batch.commit();
      $('#emailWaiting').style.display = 'none';
      if(was) logActivity('profile', `Email: ${was} → ${email}`);
    }catch(e){} // tried again the next time Ledger opens
  }
  $('#bizNameInput').addEventListener('change', ()=>{
    const input = $('#bizNameInput');
    const v = input.value.trim();
    if(!v || !fb || role !== 'owner' || v === bizName) return;
    const was = bizName;
    const next = nextEditDate('nameChangedAt', NAME_EDIT_DAYS);
    if(next){ input.value = bizName; setStatus(`You can change your business name again on ${longDate(next)}.`, 'error'); return; }
    fb.updateDoc(fb.doc(fb.db, 'businesses', bizId), { name: v, nameChangedAt: fb.serverTimestamp() })
      .then(()=> logActivity('profile', `Business name: ${was} → ${v}`))
      .catch(err => { input.value = bizName; setStatus('Business name not saved: ' + err.message, 'error'); });
  });
  // The owner's own name (their Team row) is kept on the business too, where the limit applies.
  function renameOwner(input, v){
    const current = teamNames[ownerId()] || '';
    if(!v || v === current){ input.value = current; return; }
    const next = nextEditDate('ownerNameChangedAt', NAME_EDIT_DAYS);
    if(next){ input.value = current; setStatus(`You can change your name again on ${longDate(next)}.`, 'error'); return; }
    const batch = fb.writeBatch(fb.db);
    batch.update(fb.doc(fb.db, 'businesses', ownerId()), { ownerName: v, ownerNameChangedAt: fb.serverTimestamp() });
    batch.set(fb.doc(fb.db, 'businesses', ownerId(), 'staff', ownerId()), { name: v }, { merge: true });
    batch.commit().then(()=> logActivity('profile', `Name: ${current || 'blank'} → ${v}`)).catch(err => { input.value = current; setStatus('Name not saved: ' + err.message, 'error'); });
  }
  // Each Save shows only once there's something to save.
  function showSaveButtons(){
    $('#ownerPhoneBtn').hidden = normalizePhone($('#ownerPhoneInput').value) === normalizePhone(bizMeta.ownerPhone || '');
    $('#ownerUsernameBtn').hidden = $('#ownerUsernameInput').value.trim() === ownerUsername;
  }
  [['#ownerPhoneInput', '#ownerPhoneStatus'], ['#ownerUsernameInput', '#ownerUsernameStatus']].forEach(([input, status]) =>
    $(input).addEventListener('input', ()=>{ $(status).textContent = ''; showSaveButtons(); }));
  $('#ownerPhoneBtn').addEventListener('click', async ()=>{
    if(!fb || role !== 'owner') return;
    const st = $('#ownerPhoneStatus'); const input = $('#ownerPhoneInput');
    const phone = normalizePhone(input.value);
    st.className = 'status error';
    if(phone === normalizePhone(bizMeta.ownerPhone || '')){ st.className = 'status'; st.textContent = 'That\'s already your phone number.'; return; }
    if(!validPhone(phone)){ st.textContent = 'Enter a valid phone number, e.g. 0803 123 4567.'; return; }
    const next = nextEditDate('phoneChangedAt', PHONE_EDIT_DAYS);
    if(next){ st.textContent = `You can change your phone number again on ${longDate(next)}.`; input.value = formatPhone(bizMeta.ownerPhone || ''); return; }
    if(offlineBlock(st)) return;
    const block = await activeBlock(blockKeyPhone(phone));
    if(block){ st.textContent = 'That phone number can\'t be used on Ledger.'; return; }
    try{
      await fb.updateDoc(fb.doc(fb.db, 'businesses', ownerId()), { ownerPhone: phone, phoneChangedAt: fb.serverTimestamp() });
      logActivity('profile', 'Phone number');
      st.className = 'status deepgreen'; st.textContent = 'Phone number saved ✓';
    }catch(err){ st.textContent = 'Phone number not saved: ' + err.message; }
  });

  $('#ownerUsernameBtn').addEventListener('click', async ()=>{
    if(!fb || role !== 'owner' || !currentUser) return;
    const st = $('#ownerUsernameStatus'); const btn = $('#ownerUsernameBtn');
    const u = $('#ownerUsernameInput').value.trim();
    $('#ownerUsernameInput').value = u;
    if(u === ownerUsername){ st.className = 'status'; st.textContent = u ? `"${u}" is already your username.` : ''; return; }
    if(offlineBlock(st)) return;
    btn.disabled = true; st.className = 'status'; st.textContent = 'Saving…';
    try{
      const problem = u ? await ownerUsernameProblem(u) : '';
      if(problem){ st.className = 'status error'; st.textContent = problem; return; }
      await saveOwnerUsername(u);
      logActivity('profile', u ? 'Username' : 'Username removed');
      st.className = 'status deepgreen';
      showSaveButtons();
      st.textContent = u ? `Saved ✓ You can now sign in with "${u}" or your email.` : 'Username removed. Sign in with your email.';
    }catch(err){
      st.className = 'status error';
      st.textContent = (err && err.code) === 'permission-denied' ? `The username "${u}" is already taken. Choose a different one.` : 'Not saved: ' + ((err && err.message) || 'error');
    }finally{ btn.disabled = false; }
  });

  $('#authForgot').addEventListener('click', async ()=>{
    if(!fb) return;
    const st = $('#authStatus'), btn = $('#authForgot');
    const email = $('#authEmail').value.trim();
    if(!email){ st.className = 'status error'; st.textContent = 'Type your email above first, then tap "Forgot password?".'; return; }
    btn.disabled = true; st.className = 'status'; st.textContent = 'Sending…';
    warmEmailService();
    try{
      if(!email.includes('@')){
        // A username with an email behind it can still get a reset link (sent to that email).
        const resolved = await resolveLogin(email);
        if(isUsernameLogin(resolved)){ st.className = 'status error'; st.textContent = "This username has no email to send a reset link to. Ask your business owner to add an email for you, or to add you again with a new password."; return; }
        try{ await sendResetEmail(resolved); }catch(e){}
        st.className = 'status deepgreen';
        st.textContent = 'If that username has an email, a reset link is on its way to it. Check the inbox and spam folder.';
        return;
      }
      try{
        await sendResetEmail(email);
        st.className = 'status deepgreen';
        st.textContent = `If ${email} has a login, a reset link is on its way. Check your inbox and spam folder.`;
      }catch(err){
        st.className = 'status error';
        st.textContent = (err && err.code) === 'auth/network-request-failed' ? 'No internet connection — connect and try again.'
          : (err && err.code) === 'auth/too-many-requests' ? 'Too many tries — wait a minute, then try again.'
          : "Couldn't send the reset email — check the address.";
      }
    }finally{ btn.disabled = false; }
  });

  $('#signOutBtn').addEventListener('click', ()=>{
    if(pendingUploads > 0){
      const msg = `${pendingUploads} transaction${pendingUploads === 1 ? '' : 's'} not uploaded yet — connect to the internet before signing out.`;
      setStatus(msg, 'error');
      cashStatus('#topNote', msg, 'error'); // under the button, on whichever screen it was tapped
      return;
    }
    armTapTwice($('#signOutBtn'), 'Sign out', 'Confirm', async ()=>{
      // Noted first (waiting a moment at most), since it can't be written once signed out.
      await Promise.race([logActivity('logout'), new Promise(r => setTimeout(r, 1500))]);
      signOutNow();
    });
  });
  $('#authBlockedSignOut').addEventListener('click', ()=>{ if(fb) fb.signOut(fb.auth); });

  // Before saying who is signed in, Firebase checks the login with Google, and gives a weak connection
  // up to a minute to answer. Cut short, it goes by the login saved on this phone, as when offline
  // (Firebase still checks every read and write). Returns what puts the usual time limit back.
  const SIGNED_IN_MS = 2500;
  function hurryLoginCheck(){
    const usual = window.fetch;
    const quick = function(url, opts){
      if(!/identitytoolkit|securetoken/.test(String(url && url.url || url))) return usual.apply(window, arguments);
      const stop = new AbortController(), timer = setTimeout(()=> stop.abort(), SIGNED_IN_MS);
      return usual.call(window, url, Object.assign({}, opts, { signal: stop.signal })).finally(()=> clearTimeout(timer));
    };
    window.fetch = quick;
    return ()=>{ if(window.fetch === quick) window.fetch = usual; };
  }

  async function initCloud(){
    showGate('loading');
    try{
      const [appMod, authMod, fsMod] = await Promise.all(
        ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map(f => import(FIREBASE_SDK + f))
      );
      const app = appMod.initializeApp(FIREBASE_CONFIG);
      // As getAuth(), without its pop-up sign-in, which Ledger doesn't use: on phones it loads a Google
      // script before saying who is signed in, and a weak connection could hold that up for a minute.
      const usualTime = hurryLoginCheck();
      const auth = authMod.initializeAuth(app, { persistence: [authMod.indexedDBLocalPersistence, authMod.browserLocalPersistence, authMod.browserSessionPersistence] });
      let db, keepsCopy = true;
      try{
        // Keeps a copy on the phone so the app works offline and queues writes.
        db = fsMod.initializeFirestore(app, {
          localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager(), cacheSizeBytes: fsMod.CACHE_SIZE_UNLIMITED }),
          ignoreUndefinedProperties: true
        });
      }catch(e){
        keepsCopy = false;
        db = fsMod.initializeFirestore(app, { ignoreUndefinedProperties: true });
      }
      // ?emulator=1 points the page at a local Firebase emulator, for testing only.
      const useEmulator = new URLSearchParams(location.search).get('emulator') === '1';
      if(useEmulator){
        authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
        fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
      }
      auth.authStateReady().then(usualTime, usualTime);
      // Lets the phone find entries in its own copy by date, instead of reading through them all.
      try{
        const cacheIndexes = fsMod.getPersistentCacheIndexManager(db);
        if(cacheIndexes) fsMod.enablePersistentCacheIndexAutoCreation(cacheIndexes);
      }catch(e){}
      fb = {
        auth, db, keepsCopy, getDocsFromCache: fsMod.getDocsFromCache,
        onAuthStateChanged: authMod.onAuthStateChanged,
        signInWithEmailAndPassword: authMod.signInWithEmailAndPassword,
        signOut: authMod.signOut,
        createUserWithEmailAndPassword: authMod.createUserWithEmailAndPassword,
        sendEmailVerification: authMod.sendEmailVerification,
        reloadUser: authMod.reload,
        sendPasswordResetEmail: authMod.sendPasswordResetEmail,
        verifyBeforeUpdateEmail: authMod.verifyBeforeUpdateEmail,
        checkPassword: (user, password) => authMod.reauthenticateWithCredential(user, authMod.EmailAuthProvider.credential(user.email, password)),
        // Creates a login on a throwaway in-memory instance and returns its UID.
        createLogin: async (email, password)=>{
          const spare = appMod.getApps().find(a => a.name === 'create-login') || appMod.initializeApp(FIREBASE_CONFIG, 'create-login');
          let spareAuth;
          try{ spareAuth = authMod.initializeAuth(spare, { persistence: authMod.inMemoryPersistence }); }
          catch(e){ spareAuth = authMod.getAuth(spare); }
          if(useEmulator && !spareAuth.emulatorConfig) authMod.connectAuthEmulator(spareAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
          const cred = await authMod.createUserWithEmailAndPassword(spareAuth, email, password);
          const uid = cred.user.uid;
          await authMod.signOut(spareAuth);
          return uid;
        },
        // Signs in to an existing login on the same throwaway instance, just to learn its UID.
        loginUid: async (email, password)=>{
          const spare = appMod.getApps().find(a => a.name === 'create-login') || appMod.initializeApp(FIREBASE_CONFIG, 'create-login');
          let spareAuth;
          try{ spareAuth = authMod.initializeAuth(spare, { persistence: authMod.inMemoryPersistence }); }
          catch(e){ spareAuth = authMod.getAuth(spare); }
          if(useEmulator && !spareAuth.emulatorConfig) authMod.connectAuthEmulator(spareAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
          const cred = await authMod.signInWithEmailAndPassword(spareAuth, email, password);
          const uid = cred.user.uid;
          await authMod.signOut(spareAuth);
          return uid;
        },
        collection: fsMod.collection, doc: fsMod.doc, query: fsMod.query, where: fsMod.where,
        orderBy: fsMod.orderBy, limit: fsMod.limit, startAfter: fsMod.startAfter, onSnapshot: fsMod.onSnapshot, getDocs: fsMod.getDocs, getDoc: fsMod.getDoc, getCountFromServer: fsMod.getCountFromServer,
        setDoc: fsMod.setDoc, updateDoc: fsMod.updateDoc, deleteDoc: fsMod.deleteDoc, deleteField: fsMod.deleteField, writeBatch: fsMod.writeBatch,
        serverTimestamp: fsMod.serverTimestamp, Timestamp: fsMod.Timestamp
      };
      const linkParams = new URLSearchParams(location.search);
      const linkMode = linkParams.get('mode'), linkCode = linkParams.get('oobCode');
      if(linkCode && EMAIL_ACTION_MODES.includes(linkMode)) await handleEmailAction(authMod, linkMode, linkCode);
      else fb.onAuthStateChanged(auth, onAuthChange);
    }catch(err){
      showGate('loading', "Couldn't connect. Check your internet connection, then reload the page.");
    }
  }

  loadData();
  loadCalcState();
  initCloud();
})();
