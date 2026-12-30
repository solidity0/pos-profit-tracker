// Ask Ledger as a chat: an owner and two staff on their own phones, and a second shop. Run via ./run.sh chat.
const { chromium } = require('playwright');
const perfAware = require('./perf-aware.cjs');
const path = require('path'); const fs = require('fs');
const emu = require('./emulator.cjs');
const FB = path.join(__dirname, 'node_modules/firebase/');
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const PAGE = emu.WEB + '/index.html?emulator=1';
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+String(extra).replace(/\s+/g, ' ').slice(-500)+']':''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms=9000){ const t = Date.now(); while(Date.now()-t < ms){ try{ if(await fn()) return true; }catch(e){} await wait(120); } return false; }
const [OWNER, STAFF, OTHER] = emu.TEST_ACCOUNTS.map(a => a.uid), SECOND = emu.TEST_ACCOUNTS[0].uid + '-2';
const str = v => ({ stringValue: v }), yes = { booleanValue: true };

(async()=>{
  await emu.reset(emu.TEST_ACCOUNTS);
  await emu.adminWrite(`businesses/${OWNER}`, { name: str('Test Shop'), ownerUid: str(OWNER), ownerName: str('Boss'), approved: yes });
  await emu.adminWrite(`businesses/${OWNER}/staff/${OWNER}`, { name: str('Boss') });
  for(const [u, name] of [[STAFF, 'Helper'], [OTHER, 'Joy']]){ await emu.adminWrite(`businesses/${OWNER}/staff/${u}`, { name: str(name), active: yes }); await emu.adminWrite(`users/${u}`, { businessId: str(OWNER), role: str('staff') }); }
  await emu.adminWrite(`businesses/${SECOND}`, { name: str('Market Shop'), ownerUid: str(OWNER), ownerName: str('Boss'), approved: yes });
  await emu.adminWrite(`businesses/${SECOND}/staff/${OWNER}`, { name: str('Boss') });
  const b = await chromium.launch(), errs = [];
  async function open(email, as, size, touch){
    const c = await b.newContext({ viewport: size, colorScheme: 'light', serviceWorkers: 'block', hasTouch: !!touch, isMobile: !!touch }); await emu.usePorts(c);
    await c.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ path: FB + path.basename(new URL(r.request().url()).pathname), contentType: 'text/javascript' }));
    await c.route('https://fonts.googleapis.com/**', r => r.abort());
    const p = perfAware(await c.newPage()); p.on('pageerror', e => errs.push(as + ': ' + e.message));
    await p.goto(PAGE); await p.waitForSelector('#authForm', { state: 'visible' });
    await p.click(`#authRole button[data-val="${as}"]`); await p.fill('#authEmail', email); await p.fill('#authPassword', 'secret123'); await p.click('#authSubmit');
    await p.waitForSelector('#appWrap', { state: 'visible', timeout: 25000 }); return p;
  }
  const phone = { width: 390, height: 844 };
  const [op, sp, jp] = await Promise.all([open('owner@test.com', 'owner', phone, true), open('staff@test.com', 'staff', phone, true), open('stranger@test.com', 'staff', phone)]);
  const ask = async p =>{ if(!(await p.isVisible('#askForm').catch(()=> false))) await p.click('#mindBtn'); await until(()=> p.isVisible('#askForm')); };
  const log = p => p.innerText('#askLog'), tabs = p => p.locator('#askTabs button').allInnerTexts(), tab = async (p, name) =>{ await p.locator(`#askTabs [data-tab]:has-text("${name}")`).click(); await wait(250); };
  const type = async (p, q) =>{ await p.fill('#askBox', q); await p.click('#askForm button[aria-label="Ask"]'); }, last = (p, sel) => p.locator(`#askLog > ${sel}`).last();
  const shot = async (p, name) =>{ await wait(450); await p.screenshot({ path: path.join(OUT, name) }); }, bar = p => p.innerText('#remindBar').catch(()=> '');
  // A finger: ms is how long it stays, x how far to the right it goes.
  const finger = (p, sel, ms, x = 0) => p.evaluate(async ({ sel, ms, x }) =>{ const l = document.querySelectorAll('#askLog > ' + sel), el = l[l.length - 1]; el.scrollIntoView({ block: 'center' }); const b = (el.querySelector('.ask-me, .from-in') || el).getBoundingClientRect(), at = d => new Touch({ identifier: 1, target: el, clientX: b.left + 20 + d, clientY: b.top + 14 }), go = (type, d) => el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [at(d)], changedTouches: [at(d)] })); go('touchstart', 0); for(let d = 0; d < x; d += 15){ go('touchmove', d + 15); await new Promise(r => setTimeout(r, 16)); } await new Promise(r => setTimeout(r, ms)); window.pulled = el.style.transform; go('touchend', x); }, { sel, ms, x });
  const hold = async (p, sel) =>{ await finger(p, sel, 600); await p.waitForSelector('.hold', { timeout: 4000 }); await wait(200); }, pick = async (p, k) =>{ await p.click(`.hold [data-hold="${k}"]`); await wait(250); };
  await Promise.all([ask(op), ask(sp), ask(jp)]); await until(async()=> (await tabs(op)).length === 5);

  // ---------- who to chat with ----------
  check('the owner can choose Ledger, all staff, or one person, and the shop', /^Test Shop\s*▾?,Ledger,All staff,(Helper,Joy|Joy,Helper)$/.test((await tabs(op)).join().replace(/\s*\n\s*/g, ' ')), (await tabs(op)).join()); check('staff can choose Ledger or the owner', await until(async()=> (await tabs(sp)).join() === 'Ledger,Boss'), (await tabs(sp)).join());
  await tab(op, 'Helper'); check('a chat with one person holds only theirs', /No messages with Helper yet/.test(await log(op)) && (await op.getAttribute('#askBox', 'placeholder')) === 'Message Helper', await log(op)); await shot(op, 'chat-empty.png');
  await type(op, 'how much is in the drawer?'); await type(op, 'and buy 5,000 fuel');
  check('what is typed is there at once, with its time inside', /And buy ₦5,000 fuel\.\s*\d{1,2}:\d\d [ap]m/i.test(await last(op, '.ask-mine').locator('.ask-me').innerText()), await log(op));
  check('they see how many are waiting', await until(async()=> /Boss\s*2/.test((await tabs(sp)).join())) && !/drawer/.test(await log(sp)), (await tabs(sp)).join()); await shot(sp, 'chat-waiting.png');
  check('...and it is not in anyone else’s', !/2/.test((await tabs(jp)).join()), (await tabs(jp)).join());
  const tick = (p, n = 0) => p.locator('#askLog .ask-mine .ticks').nth(n).getAttribute('aria-label'); check('two ticks: received', await until(async()=> (await tick(op)) === 'Received', 25000), await tick(op));
  await tab(sp, 'Boss'); check('opening the chat reads them', await until(async()=> /How much is in the drawer\?[\s\S]*And buy ₦5,000 fuel\./.test(await log(sp))) && !/2/.test((await tabs(sp)).join()), await log(sp)); check('...and the ticks turn blue', await until(async()=> (await tick(op, 1)) === 'Read'), await tick(op, 1));
  check('nothing of Ledger’s own is said in it', !/Ledger|Looking/.test(await log(op)), await log(op));

  // ---------- reply: from the menu, and by pulling ----------
  await hold(sp, '.ask-from'); check('holding a message opens the menu', (await sp.locator('.hold [data-hold]').allInnerTexts()).join() === 'Reply,Forward,Copy,Add text to note,Info,Star,Delete,More…', (await sp.locator('.hold [data-hold]').allInnerTexts()).join()); await shot(sp, 'hold-from.png'); await pick(sp, 'reply');
  check('Reply shows what is answered', /^Boss\s*And buy ₦5,000 fuel\./.test(await sp.innerText('#askReply .ask-quote')), await sp.innerText('#askReply')); await shot(sp, 'reply-box.png'); await type(sp, 'ok ma, i will');
  check('...and it is in the message, for both', await until(async()=> /You\s*And buy ₦5,000 fuel\.\s*Ok ma, i will\./i.test(await last(op, '.ask-from').innerText())) && /Boss\s*And buy ₦5,000 fuel\.\s*Ok ma/.test(await last(sp, '.ask-mine').innerText()), await log(op));
  await finger(op, '.ask-from', 60, 30); check('a small pull does nothing', await op.isHidden('#askReply')); await finger(op, '.ask-from', 60, 120); check('pulling a message to the right answers it', /^Helper\s*Ok ma/.test(await op.innerText('#askReply .ask-quote')) && /translateX\((5[6-9]|[6-8]\d)/.test(await op.evaluate(()=> window.pulled)), await op.evaluate(()=> window.pulled)); check('...and it goes back to its place', await op.evaluate(()=> [...document.querySelectorAll('#askLog [data-mid]')].every(e => !e.style.transform)));
  await type(op, 'thank you'); check('...', await until(async()=> /You\s*Ok ma, i will\.\s*Thank you\./i.test(await last(sp, '.ask-from').innerText())), await log(sp)); await shot(op, 'chat-owner.png'); await shot(sp, 'chat-staff.png');
  await last(op, '.ask-from').locator('.ask-quote').click(); check('tapping what was answered goes to it', await until(()=> op.locator('#askLog .found').count()));

  // ---------- edit, info, star, delete ----------
  await hold(op, '.ask-mine'); check('one’s own can be edited', /Edit/.test(await op.innerText('.hold-menu'))); await shot(op, 'hold-mine.png'); await pick(op, 'edit'); await op.fill('.mail-box', 'Thank you, well done'); await op.click('[data-mail="save"]'); check('...and says Edited, for the other too', await until(async()=> /Edited \d/.test(await last(op, '.ask-mine').innerText())) && await until(async()=> /Thank you, well done\./.test(await log(sp)) && !/Thank you\./.test(await log(sp))), await log(sp));
  await hold(op, '.ask-mine'); await pick(op, 'info'); check('Info says when it went and was read', await until(async()=> /To\s*Helper[\s\S]*Sent[\s\S]*Edited[\s\S]*Helper/.test(await op.innerText('.hold-info'))), await op.innerText('.hold-info')); await shot(op, 'hold-info2.png'); await pick(op, 'close');
  await hold(op, '.ask-mine'); await pick(op, 'star'); check('Star marks it', (await last(op, '.ask-mine').locator('.ask-star').count()) === 1);
  await type(op, 'wrong message'); await until(async()=> /Wrong message/.test(await log(sp))); await hold(op, '.ask-mine'); await pick(op, 'drop'); await shot(op, 'hold-delete.png'); await pick(op, 'drop:all'); check('Delete for everyone takes it off theirs', await until(async()=> !/Wrong message/.test(await log(sp))) && /You deleted this message/.test(await log(op)), await log(sp));

  // ---------- both at once ----------
  await op.click('[data-both]'); check('Ledger can be in the same chat', (await op.getAttribute('[data-both]', 'aria-pressed')) === 'true' && (await op.getAttribute('#askBox', 'placeholder')) === 'Message Helper and Ledger');
  await type(op, 'how much did we make today?'); check('they get it, and Ledger answers here', await until(async()=> /How much did we make today\?/.test(await log(sp))) && await until(async()=> /profit|Nothing was recorded|transactions/i.test(await last(op, '.ask-it:not(.ask-from)').innerText())), await log(op)); await shot(op, 'chat-both.png');
  check('...for the owner alone', !/profit|recorded|Looking/i.test(await log(sp)) && !(await sp.locator('#askLog [data-with]').count()), await log(sp));
  const before = await op.locator('#askLog > .ask-it:not(.ask-from)').count(); await type(op, 'blorp zindle quax'); await until(async()=> /Blorp/.test(await log(sp))); await wait(1500); check('...and is quiet when it has no answer', (await op.locator('#askLog > .ask-it:not(.ask-from)').count()) === before && (await op.locator('#askLog .ask-mine:has-text("Blorp")').count()) === 1, await log(op));
  await op.click('[data-both]'); await tab(op, 'Ledger'); check('Ledger’s own chat has none of it', !/drawer|Blorp|How much did we make/i.test((await op.locator('#askLog > [data-mid]').allInnerTexts()).join()), await log(op));
  await type(op, 'show my starred messages'); check('starred messages can be asked for', await until(async()=> /Your starred message:\s*Thank you, well done\./.test(await last(op, '.ask-it').innerText())), await log(op));

  // ---------- emojis ----------
  await type(op, 'tell me a joke'); await until(async()=> /catching/.test(await last(op, '.ask-it').innerText())); await type(op, '😂');
  check('a laugh after a joke is understood', await until(async()=> /smiled|laughter/.test(await last(op, '.ask-it').innerText())), await last(op, '.ask-it').innerText()); await shot(op, 'chat-emoji.png');
  await type(op, '👍'); check('...and a thumb up', await until(async()=> !/smiled|laughter|understand/.test(await last(op, '.ask-it').innerText())), await last(op, '.ask-it').innerText());
  await type(op, '🦄'); check('...and a thing is called by its name', await until(async()=> /A unicorn!/.test(await last(op, '.ask-it').innerText())) && !/Questions to answer/.test(await last(op, '.ask-it').innerText()), await last(op, '.ask-it').innerText());
  await type(op, 'what does 🫠 mean?'); check('...or explained when asked', await until(async()=> /means "worried"/.test(await last(op, '.ask-it').innerText())), await last(op, '.ask-it').innerText()); await type(op, '🇳🇬'); await until(async()=> /flag of Nigeria/.test(await last(op, '.ask-it').innerText())); await shot(op, 'emoji-all.png');
  // Two days in one chat: one label at the top while it moves, none over the words once it rests.
  await op.evaluate(()=>{ const l = document.querySelector('#askLog'), was = [...l.children].filter(e => e.matches('.ask-it, .ask-mine')).slice(0, 8).map(e => e.cloneNode(true)), d = document.createElement('div'); d.className = 'ask-day'; d.textContent = 'Yesterday, 29 Dec 2026'; l.prepend(d, ...was); const s = document.querySelector('#sheet'); s.scrollTop = s.scrollHeight - 1; });
  const labels = () => op.evaluate(()=> [...document.querySelectorAll('#askLog .ask-day')].map(d => ({ see: +getComputedStyle(d).opacity > .5, y: Math.round(d.getBoundingClientRect().top) })).filter(d => d.see && d.y >= 0 && d.y < innerHeight));
  await op.evaluate(()=>{ document.querySelector('#sheet').scrollTop -= 60; }); await wait(400); let days = await labels(); check('one day shows while the chat moves, not two on top of each other', days.length === 1, JSON.stringify(days)); await op.screenshot({ path: path.join(OUT, 'day-moving.png') });
  await wait(1500); days = await labels(); check('...and none covers the words when it rests', days.length === 0, JSON.stringify(days)); await op.screenshot({ path: path.join(OUT, 'day-rest.png') });
  await op.evaluate(()=>{ document.querySelector('#sheet').scrollTop = 0; }); await wait(1700); days = await labels(); check('...but a day that starts there keeps its label', days.length >= 1, JSON.stringify(days));
  await type(op, 'so we have enough cash?'); check('enough cash is answered from the count', await until(async()=> /Daily Report yet|Yes|No|Maybe|about ₦/.test(await last(op, '.ask-it').innerText())), await last(op, '.ask-it').innerText());

  // ---------- all staff ----------
  await tab(op, 'All staff'); await type(op, 'we open by 7 tomorrow'); await until(async()=> /We open by 7/.test(await log(sp)));
  check('all staff get one sent to all', await until(async()=> /Boss\s*1/.test((await tabs(jp)).join())) && /We open by 7 tomorrow\./.test(await log(sp)), (await tabs(jp)).join()); await tab(jp, 'Boss'); await jp.locator('#askLog > .ask-from').last().click({ button: 'right' }); await pick(jp, 'reply'); await type(jp, 'noted ma');
  check('...and an answer to it comes back to that chat, with the name', await until(async()=> /Joy\s*You\s*We open by 7 tomorrow\.\s*Noted ma\./.test(await log(op))), await log(op)); check('...and to nobody else', !/Noted ma/i.test(await log(sp))); await shot(op, 'chat-all.png');
  check('...ticks are blue when all have read it', await until(async()=> (await tick(op)) === 'Read'), await tick(op));

  // ---------- several at once ----------
  await tab(op, 'Helper'); await hold(op, '.ask-mine'); await pick(op, 'more'); check('More chooses several', /1 selected/.test(await op.innerText('#askPick'))); await op.locator('#askLog > .ask-from').last().click(); check('...', /2 selected/.test(await op.innerText('#askPick')), await op.innerText('#askPick')); await shot(op, 'chat-pick.png');
  await op.click('[data-pick="forward"]'); await wait(200); await op.locator('.hold [data-hold^="to:"]:has-text("Joy")').click(); check('...and passes them on', await until(async()=> /Ok ma, i will/i.test(await log(jp))) && await op.isHidden('#askPick'), await log(jp));
  await hold(op, '.ask-from'); await pick(op, 'more'); await op.click('[data-pick="drop"]'); await wait(200); await pick(op, 'drop:me'); check('...or takes them out here', await until(async()=> !(await op.locator('#askLog > .ask-from').count())), await log(op));

  // ---------- from the page, and another shop ----------
  await sp.click('#sheetClose'); await until(async()=> !(await sp.isVisible('#sheet'))); await type(op, 'is the generator on?'); await until(async()=> /generator/.test(await bar(sp))); await sp.click('#remindBar [data-reply]'); check('Reply on the page opens that chat, with the message', await until(async()=> /^Boss\s*Is the generator on\?/.test(await sp.innerText('#askReply .ask-quote'))) && (await sp.locator('#askTabs [aria-pressed="true"]').innerText()) === 'Boss', await log(sp)); await type(sp, 'yes, it is on'); check('...', await until(async()=> /Yes, it is on\./.test(await log(op))));
  await op.fill('#askBox', 'half a'); await tab(op, 'Ledger'); check('what is half typed stays with its person', (await op.inputValue('#askBox')) === ''); await tab(op, 'Helper'); check('...', (await op.inputValue('#askBox')) === 'half a'); await op.fill('#askBox', '');
  await op.reload(); await op.waitForSelector('#askForm', { state: 'visible', timeout: 25000 }); await until(async()=> (await tabs(op)).length === 5); await tab(op, 'Helper'); check('a message that answers one taken out still shows it whole', await op.evaluate(()=> [...document.querySelectorAll('#askLog .ask-quote')].every(q => q.getBoundingClientRect().width > 70))); check('the chat is kept', /Is the generator on\?[\s\S]*Yes, it is on\./.test(await log(op)), await log(op));
  await op.evaluate(()=> document.documentElement.dataset.theme = 'night'); await shot(op, 'chat-dark.png'); await hold(op, '.ask-mine'); await shot(op, 'hold-dark.png'); await op.keyboard.press('Escape'); await tab(op, 'Ledger'); await shot(op, 'chat-ledger-dark.png'); await op.evaluate(()=> document.documentElement.dataset.theme = 'day'); await shot(op, 'chat-ledger.png');
  check('nothing runs off the side', await op.evaluate(()=> document.querySelector('#sheet').scrollWidth <= document.querySelector('#sheet').clientWidth + 1));
  // On a computer: right-click, or the arrow on the message.
  await op.setViewportSize({ width: 1500, height: 740 }); await tab(op, 'Helper'); await shot(op, 'chat-pc.png'); await last(op, '.ask-mine').locator('.ask-me').click({ button: 'right' }); check('a right-click opens the menu too', await until(()=> op.locator('.hold').count()) && await op.evaluate(()=>{ const m = document.querySelector('.hold-menu').getBoundingClientRect(); const l = document.querySelector('.hold-menu'); return m.bottom <= innerHeight && m.top > 0 && l.scrollHeight <= l.clientHeight + 1; })); await shot(op, 'hold-pc.png'); await op.keyboard.press('Escape'); check('Esc closes it, not the page', !(await op.locator('.hold').count()) && await op.isVisible('#askForm')); await op.setViewportSize(phone);
  // ---------- how many wait, from each person ----------
  await op.setViewportSize({ width: 390, height: 844 }); await tab(op, 'Ledger'); for(const p of [sp, jp]){ await ask(p); await tab(p, 'Boss'); }
  await type(sp, 'the light is back'); await wait(300); await type(jp, 'i am on my way'); await wait(300); await type(jp, 'traffic is bad');
  check('each person has their own count', await until(async()=>{ const t = (await tabs(op)).join('|'); return /Helper\s*1(\||$)/.test(t) && /Joy\s*2(\||$)/.test(t) && !/(Ledger|All staff)\s*\d/.test(t); }), (await tabs(op)).join('|')); check('...in sight, right after Ledger', await op.evaluate(()=>{ const l = [...document.querySelectorAll('#askTabs [data-tab]')], i = l.filter(b => b.querySelector('i')); return i.length === 2 && l[0].dataset.tab === '' && l.indexOf(i[1]) === 2 && i.every(b => b.getBoundingClientRect().right <= innerWidth); }), (await tabs(op)).join('|')); await shot(op, 'unread-day.png');
  await op.evaluate(()=> document.documentElement.dataset.theme = 'night'); await shot(op, 'unread-dark.png'); await op.click('#sheetClose'); check('the chat button has them all together', await until(async()=> (await op.textContent('#chatCount')) === '3' && await op.isVisible('#chatCount')), await op.textContent('#chatCount')); await shot(op, 'unread-home.png'); await op.evaluate(()=> document.documentElement.dataset.theme = 'day');
  await ask(op); await tab(op, 'Joy'); check('opening one chat clears only that one', await until(async()=>{ const t = (await tabs(op)).join('|'); return /Helper\s*1(\||$)/.test(t) && !/Joy\s*\d/.test(t); }), (await tabs(op)).join('|')); await tab(op, 'Helper'); await tab(op, 'Ledger'); check('...and then none is left', await until(async()=> !/\d/.test((await tabs(op)).join()) && (await op.textContent('#chatCount')) === ''), (await tabs(op)).join());
  await op.setViewportSize({ width: 1500, height: 740 });
  await op.click('[data-tab-shop]'); await wait(200); check('the shop can be changed from here', /Chat with staff in\s*Test Shop ✓\s*Market Shop/.test(await op.innerText('.hold-menu')), await op.innerText('.hold-menu')); await shot(op, 'chat-shops.png'); await Promise.all([op.waitForEvent('load'), op.locator('.hold [data-hold^="shop:"]:has-text("Market Shop")').click()]);
  check('...and Ask Ledger opens in that one', await until(async()=> /Market Shop/.test((await tabs(op)).join()) && await op.isVisible('#askForm'), 25000) && !/generator/.test(await log(op)), (await tabs(op).catch(()=> [])).join());

  check('no page errors', errs.length === 0, errs.join(' | '));
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  await b.close(); process.exit(failures ? 1 : 0);
})().catch(e =>{ console.error('CRASH', e); process.exit(2); });
