'use strict';
/* Creekview Inventory - single-page front end (no build step). */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICONS = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  count: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12h11L21 7H6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>', out: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  print: '<path d="M7 8V3h10v5M7 17H4v-7h16v7h-3M7 14h10v7H7z"/>', down: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  moon: '<path d="M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10z"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>', truck: '<path d="M2 6h11v10H2zM13 10h5l3 3v3h-8M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>',
};
const ic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;

const S = {
  user: null, areas: [], items: [], view: 'home',
  count: { area: 'all', q: '', f: 'all' },
  order: { group: 'vendor' },
  hist: { tab: 'orders', status: 'open', q: '' },
  admin: { tab: 'items', q: '', area: 'all', missing: false, type: '', hideLogins: true },
};

// ---------- utilities ----------
async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'creekview' }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login') { S.user = null; renderLogin(); throw new Error('Please sign in again'); }
  if (data.code === 'PASSWORD_CHANGE') { renderPassword(true); throw new Error(data.error); }
  if (!r.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}
function toast(msg, bad) {
  const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg;
  $('#toasts').append(t); setTimeout(() => t.remove(), bad ? 4500 : 2200);
}
const fail = (e) => toast(e.message, true);
const fmtDate = (iso) => iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
function ago(iso) {
  if (!iso) return 'never';
  const m = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} hr ago`;
  const d = Math.floor(h / 24); return d === 1 ? 'yesterday' : `${d} days ago`;
}
const when = (iso) => `<span title="${esc(fmtDate(iso))}">${esc(ago(iso))}</span>`;
const n = (v) => (v == null ? '-' : String(+(+v).toFixed(2)));
const STALE_DAYS = 30;
const isStale = (i) => !i.last_counted_at || Date.now() - new Date(i.last_counted_at) > STALE_DAYS * 864e5;
function statusOf(i) {
  if (i.on_hand == null) return 'Not counted';
  if (i.reorder_point == null || i.par_level == null) return 'Set levels';
  if (i.reorder_point >= i.par_level) return 'Check levels';
  return i.on_hand <= i.reorder_point ? 'ORDER' : 'OK';
}
const orderQty = (i) => (statusOf(i) === 'ORDER' ? Math.max(i.par_level - i.on_hand, 0) : 0);
const PILL = { 'ORDER': 'p-order', 'OK': 'p-ok', 'Set levels': 'p-warn', 'Check levels': 'p-warn', 'Not counted': 'p-none' };
function pills(i) {
  const s = statusOf(i);
  return `<span class="pill ${PILL[s]}">${s === 'ORDER' ? 'Order ' + n(orderQty(i)) : s}</span>`
    + (i.on_order > 0 ? `<span class="pill p-onorder">${ic('truck')}${n(i.on_order)} on order</span>` : '')
    + (i.backordered ? `<span class="pill p-back">${ic('flag')}Backordered</span>` : '');
}
const item = (id) => S.items.find((i) => i.id === +id);
const putItem = (it) => { const k = S.items.findIndex((i) => i.id === it.id); if (!it.active) { if (k >= 0) S.items.splice(k, 1); } else if (k >= 0) S.items[k] = it; else S.items.push(it); };
const isAdmin = () => S.user && S.user.role === 'admin';
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ---------- dialog ----------
const sheet = $('#sheet');
function dialog(html) { sheet.innerHTML = `<div class="dlg">${html}</div>`; if (!sheet.open) sheet.showModal(); }
const closeDialog = () => sheet.open && sheet.close();
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeDialog(); });
const dlgHead = (title, sub) => `<div class="dlg-h"><div class="grow"><h2>${esc(title)}</h2>${sub ? `<div class="muted small">${sub}</div>` : ''}</div><button class="icon-btn" data-act="close" aria-label="Close">${ic('x')}</button></div>`;
const formData = (form) => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v]));

// ---------- auth screens ----------
function renderLogin(err) {
  closeDialog();
  $('#app').innerHTML = `<div class="login"><form class="card" id="loginForm">
    <img class="full-logo" src="/logo-full.png" alt="Creekview Veterinary Center"><h1>Inventory</h1><p class="muted">Sign in with your own account so counts and orders are logged under your name.</p>
    ${err ? `<div class="err">${esc(err)}</div>` : ''}
    <label>Username<input type="text" name="username" autocomplete="username" autocapitalize="none" required autofocus></label>
    <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
    <button class="btn primary">Sign in</button></form></div>`;
}
function renderPassword(forced) {
  const body = `${forced ? '' : dlgHead('Change password')}
    <form id="pwForm">${forced ? `<img class="full-logo" src="/logo-full.png" alt="Creekview Veterinary Center"><h1>Set your password</h1><p class="muted">For security, choose a new password only you know before continuing.</p>` : ''}
    <div id="pwErr"></div>
    <label>Current${forced ? ' (temporary)' : ''} password<input type="password" name="current" autocomplete="current-password" required></label>
    <label>New password (8+ characters)<input type="password" name="next" autocomplete="new-password" minlength="8" required></label>
    <label>New password again<input type="password" name="again" autocomplete="new-password" minlength="8" required></label>
    <button class="btn primary">Save password</button></form>`;
  if (forced) { closeDialog(); $('#app').innerHTML = `<div class="login"><div class="card">${body}</div></div>`; } else dialog(body);
}

// ---------- shell ----------
const NAV = [['home', 'Home', 'home'], ['count', 'Count', 'count'], ['order', 'Order', 'cart'], ['history', 'History', 'clock'], ['admin', 'Admin', 'shield']];
function renderShell() {
  const toOrder = S.items.filter((i) => statusOf(i) === 'ORDER' && !(i.on_order > 0)).length;
  $('#app').innerHTML = `<div class="shell"><nav class="nav">
    <div class="brand"><img src="/logo-mark.png" alt=""><div>Creekview<small>Inventory</small></div></div>
    ${NAV.filter((v) => v[0] !== 'admin' || isAdmin()).map(([k, l, i]) => `<a href="#${k}" data-nav="${k}" class="${S.view === k ? 'on' : ''}">${ic(i)}<span>${l}</span>${k === 'order' && toOrder ? `<span class="badge">${toOrder}</span>` : ''}</a>`).join('')}
    <div class="me"><b>${esc(S.user.display_name)}</b>${esc(S.user.username)} · ${S.user.role}
      <div class="row"><button data-act="theme" title="Light / dark">${ic('moon')}</button><button data-act="pw" title="Change password">${ic('key')}</button><button data-act="logout">${ic('out')}Sign out</button></div></div>
  </nav><main id="main"></main></div>`;
  renderView();
}
const mobileTop = () => `<div class="mobile-top no-print"><img src="/logo-mark.png" alt=""><b class="grow">${esc(S.user.display_name)}</b>
  <button class="icon-btn" data-act="theme" aria-label="Theme">${ic('moon')}</button><button class="icon-btn" data-act="pw" aria-label="Change password">${ic('key')}</button><button class="icon-btn" data-act="logout" aria-label="Sign out">${ic('out')}</button></div>`;
function go(view) { if (location.hash !== '#' + view) location.hash = view; else route(); }
function route() {
  if (!S.user) return;
  let v = location.hash.slice(1) || 'home';
  if (!NAV.some((x) => x[0] === v) || (v === 'admin' && !isAdmin())) v = 'home';
  S.view = v; renderShell(); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
function renderView() {
  const m = $('#main');
  m.innerHTML = mobileTop() + ({ home: viewHome, count: viewCount, order: viewOrder, history: viewHistory, admin: viewAdmin }[S.view])();
  ({ count: drawCount, order: drawOrder, history: loadHistory, admin: drawAdmin }[S.view] || (() => {}))();
}

// ---------- home ----------
function viewHome() {
  const it = S.items, c = (f) => it.filter(f).length;
  const need = c((i) => statusOf(i) === 'ORDER' && !(i.on_order > 0)), onOrder = c((i) => i.on_order > 0), back = c((i) => i.backordered);
  const stale = c(isStale), levels = c((i) => ['Set levels', 'Check levels'].includes(statusOf(i)));
  const hr = new Date().getHours(), hi = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  return `<div class="hero"><div class="grow"><h1>${hi}, ${esc(S.user.display_name.split(' ')[0])}</h1>
      <p>${need ? `${need} item${need === 1 ? '' : 's'} need${need === 1 ? 's' : ''} ordering.` : 'Nothing needs ordering right now.'} ${stale ? `${stale} to count.` : 'All counts are fresh.'}</p></div>
      <button class="btn" data-act="goto" data-view="count">${ic('count')}Start counting</button></div>
    <div class="tiles">
      <button class="card tile red" data-act="goto" data-view="order"><b>${need}</b><span>Need ordering</span></button>
      <button class="card tile blue" data-act="hist-open"><b>${onOrder}</b><span>On order</span></button>
      <button class="card tile violet" data-act="count-filter" data-f="back"><b>${back}</b><span>Backordered</span></button>
      <button class="card tile grey" data-act="count-filter" data-f="todo"><b>${stale}</b><span>Not counted in ${STALE_DAYS} days</span></button>
      ${isAdmin() ? `<button class="card tile amber" data-act="admin-missing"><b>${levels}</b><span>Need par / reorder levels</span></button>` : ''}
    </div>
    <div class="head"><h2>Areas</h2><span class="muted small">Progress = counted in the last ${STALE_DAYS} days</span></div>
    <div class="areas">${S.areas.map((a) => {
      const list = it.filter((i) => i.area_id === a.id), done = list.filter((i) => !isStale(i)).length, ord = list.filter((i) => statusOf(i) === 'ORDER').length;
      return `<button class="card area" data-act="count-area" data-id="${a.id}"><div class="row"><h3 class="grow">${esc(a.name)}</h3>${ord ? `<span class="pill p-order">${ord} to order</span>` : ''}</div>
        <div class="bar"><i style="width:${list.length ? Math.round(done / list.length * 100) : 0}%"></i></div><span class="muted small">${done} of ${list.length} counted</span></button>`;
    }).join('')}</div>`;
}

// ---------- count ----------
function viewCount() {
  const c = S.count;
  return `<div class="head"><div class="grow"><h1>Count</h1><p class="muted">Tap + / − or type the number, then ✓. Each save is logged with your name and the time.</p></div></div>
    <div class="chips no-print" id="areaChips">${[{ id: 'all', name: 'All areas' }, ...S.areas].map((a) => `<button class="chip ${String(c.area) === String(a.id) ? 'on' : ''}" data-act="c-area" data-id="${a.id}">${esc(a.name)}</button>`).join('')}</div>
    <div class="row wrap no-print" style="margin-bottom:10px"><div class="search">${ic('search')}<input type="search" id="cq" placeholder="Search items…" value="${esc(c.q)}"></div></div>
    <div class="chips no-print" id="fChips"></div>
    <div class="card list" id="countList"></div>`;
}
function countRows() {
  const c = S.count, q = c.q.toLowerCase();
  const base = S.items.filter((i) => (c.area === 'all' || i.area_id === +c.area) && (!q || `${i.name} ${i.category || ''} ${i.sub_category || ''} ${i.location || ''} ${i.vendor || ''}`.toLowerCase().includes(q)));
  const F = { all: () => true, todo: isStale, order: (i) => statusOf(i) === 'ORDER', back: (i) => i.backordered };
  return { base, rows: base.filter(F[c.f]), F };
}
function rowHtml(i) {
  return `<div class="item" data-item="${i.id}"><div class="grow"><button class="name" data-act="item" data-id="${i.id}">${esc(i.name)}</button>
      <div class="meta"><span class="st">${pills(i)}</span><span>${esc([S.count.area === 'all' ? i.area : null, i.location, i.unit ? 'per ' + i.unit : null].filter(Boolean).join(' · '))}</span></div>
      <div class="meta who">${i.last_counted_at ? `Counted ${ago(i.last_counted_at)} by ${esc(i.last_counted_by)}` : 'Not counted in the app yet'}</div></div>
    <div class="stepper"><button data-act="dec" aria-label="Minus one">${ic('minus')}</button>
      <input type="number" inputmode="decimal" min="0" step="any" value="${i.on_hand ?? ''}" placeholder="–" aria-label="On hand for ${esc(i.name)}">
      <button data-act="inc" aria-label="Plus one">${ic('plus')}</button><button class="ok" data-act="save-count" aria-label="Save count" title="Save / confirm count">${ic('check')}</button></div></div>`;
}
function drawCount() {
  const { base, rows, F } = countRows(), c = S.count;
  $('#fChips').innerHTML = [['all', 'All'], ['todo', 'To count'], ['order', 'Needs order'], ['back', 'Backordered']]
    .map(([k, l]) => `<button class="chip ${c.f === k ? 'on' : ''}" data-act="c-f" data-f="${k}">${l}<i>${base.filter(F[k]).length}</i></button>`).join('');
  const shown = rows.slice(0, 300);
  $('#countList').innerHTML = shown.length ? shown.map(rowHtml).join('') + (rows.length > 300 ? `<div class="empty">Showing 300 of ${rows.length}. Pick an area or search to narrow down.</div>` : '')
    : `<div class="empty"><b>Nothing here</b>${c.f === 'todo' ? 'Everything in this view has been counted recently. Nice work!' : 'Try a different area, filter or search.'}</div>`;
}
const timers = new Map();
function markDirty(row) {
  row.classList.add('dirty');
  const id = row.dataset.item; clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => saveCount(row), 1500));
}
async function saveCount(row) {
  const id = row.dataset.item, input = $('input', row); clearTimeout(timers.get(id));
  if (input.value === '') { row.classList.remove('dirty'); return; }
  try {
    const { item: it } = await api(`/items/${id}/count`, 'POST', { qty: input.value });
    putItem(it);
    if (!row.isConnected) return;
    row.classList.remove('dirty'); row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
    $('.st', row).innerHTML = pills(it);
    $('.who', row).textContent = `Counted just now by ${it.last_counted_by}`;
  } catch (e) { fail(e); }
}

// ---------- item detail ----------
async function openItem(id, tab = 'counts') {
  const i = item(id); if (!i) return;
  dialog(`${dlgHead(i.name, esc([i.area, i.category, i.sub_category, i.location].filter(Boolean).join(' · ')))}
    <div class="row wrap">${pills(i)}</div>
    <div class="kv"><div><b>${n(i.on_hand)}</b><span>On hand${i.unit ? ' (' + esc(i.unit) + ')' : ''}</span></div><div><b>${n(i.reorder_point)}</b><span>Reorder point</span></div><div><b>${n(i.par_level)}</b><span>Par level</span></div></div>
    ${i.vendor ? `<div class="small muted">Vendor: ${esc(i.vendor)}</div>` : ''}${i.notes ? `<div class="small muted">Notes: ${esc(i.notes)}</div>` : ''}
    ${i.backordered ? `<div class="note"><b>Backordered</b> since ${esc(fmtDate(i.backorder_at))} (flagged by ${esc(i.backorder_by)})${i.backorder_note ? `<br>${esc(i.backorder_note)}` : ''}</div>` : ''}
    <div class="row wrap" style="margin:12px 0">
      <button class="btn sm" data-act="mark-ordered" data-id="${i.id}">${ic('cart')}Mark as ordered</button>
      <button class="btn sm" data-act="${i.backordered ? 'back-clear' : 'back-flag'}" data-id="${i.id}">${ic('flag')}${i.backordered ? 'Clear backorder' : 'Flag backorder'}</button>
      ${isAdmin() ? `<button class="btn sm" data-act="edit-item" data-id="${i.id}">Edit item</button>` : ''}</div>
    <div class="tabs">${[['counts', 'Counts'], ['orders', 'Orders'], ['changes', 'Changes']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="item-tab" data-id="${i.id}" data-tab="${k}">${l}</button>`).join('')}</div>
    <ul class="timeline" id="tl"><li class="muted">Loading…</li></ul>`);
  try {
    const h = await api(`/items/${id}/history`);
    const html = {
      counts: h.counts.map((c) => `<li><b>${n(c.prev_qty)} → ${n(c.qty)}</b> ${c.source === 'received' ? '<span class="pill p-onorder">delivery</span>' : ''}<div class="muted small">${esc(c.username)} · ${esc(fmtDate(c.at))}</div></li>`),
      orders: h.orders.map((o) => `<li><b>${n(o.qty)} ordered</b> ${orderPill(o)}<div class="muted small">by ${esc(o.ordered_by)} · ${esc(fmtDate(o.ordered_at))}${o.vendor ? ' · ' + esc(o.vendor) : ''}${o.received_at ? `<br>received ${n(o.received_qty)} by ${esc(o.received_by)} · ${esc(fmtDate(o.received_at))}` : ''}${o.note ? `<br>${esc(o.note)}` : ''}</div></li>`),
      changes: h.changes.map((c) => `<li>${esc(c.summary)}<div class="muted small">${esc(c.username)} · ${esc(fmtDate(c.at))}</div></li>`),
    }[tab];
    if ($('#tl')) $('#tl').innerHTML = html.join('') || `<li class="muted">Nothing logged yet.</li>`;
  } catch (e) { fail(e); }
}
const orderPill = (o) => `<span class="pill ${{ ordered: 'p-onorder', partial: 'p-warn', received: 'p-ok', cancelled: 'p-none' }[o.status]}">${{ ordered: 'Ordered', partial: `Partial ${n(o.received_qty)}/${n(o.qty)}`, received: 'Received', cancelled: 'Cancelled' }[o.status]}</span>`;
function backorderDialog(id) {
  const i = item(id);
  dialog(`${dlgHead('Flag as backordered', esc(i.name))}<form id="backForm" data-id="${i.id}">
    <label>Note for the team (optional)<textarea name="note" rows="3" maxlength="300" placeholder="e.g. Vendor says 3-4 weeks. Use the generic until then."></textarea></label>
    <div class="dlg-f"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">${ic('flag')}Flag backorder</button></div></form>`);
}
function orderOneDialog(id) {
  const i = item(id), q = orderQty(i) || 1;
  dialog(`${dlgHead('Mark as ordered', esc(i.name))}<form id="orderOneForm" data-id="${i.id}">
    ${i.on_order > 0 ? `<div class="note">Heads up: ${n(i.on_order)} already on order.</div>` : ''}${i.backordered ? `<div class="note">This item is flagged as backordered${i.backorder_note ? ': ' + esc(i.backorder_note) : '.'}</div>` : ''}
    <div class="grid2"><label>Quantity${i.unit ? ' (' + esc(i.unit) + ')' : ''}<input type="number" name="qty" min="0.01" step="any" value="${q}" required></label>
    <label>Vendor<input type="text" name="vendor" value="${esc(i.vendor || '')}" list="vendors" maxlength="80"></label></div>
    <label>Note (optional)<input type="text" name="note" maxlength="300" placeholder="PO number, rep name…"></label>${vendorList()}
    <div class="dlg-f"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">${ic('check')}I ordered this</button></div></form>`);
}
const vendorList = () => `<datalist id="vendors">${[...new Set(S.items.map((i) => i.vendor).filter(Boolean))].sort().map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;

// ---------- order ----------
function viewOrder() {
  return `<div class="head"><div class="grow"><h1>Order list</h1><p class="muted">Items at or below their reorder point. Tick what you ordered, then mark it - your name and the time are recorded.</p></div>
      <div class="row no-print"><button class="btn sm" data-act="print">${ic('print')}Print</button><a class="btn sm" href="/api/export/order-list.csv">${ic('down')}CSV</a></div></div>
    <div class="row wrap no-print" style="margin-bottom:12px"><div class="tabs" style="margin:0">${[['vendor', 'By vendor'], ['area', 'By area']].map(([k, l]) => `<button class="${S.order.group === k ? 'on' : ''}" data-act="o-group" data-g="${k}">${l}</button>`).join('')}</div>
      <button class="btn sm right" data-act="o-all">Select all</button></div>
    <div id="orderList"></div>
    <div class="card sticky hide no-print" id="orderBar"><b class="grow" id="orderN"></b><button class="btn primary" data-act="o-submit">${ic('check')}Mark as ordered</button></div>`;
}
function drawOrder() {
  const need = S.items.filter((i) => statusOf(i) === 'ORDER');
  const todo = need.filter((i) => !(i.on_order > 0)), pending = need.filter((i) => i.on_order > 0);
  const key = (i) => (S.order.group === 'vendor' ? i.vendor || 'No vendor set' : i.area);
  const groups = [...new Set(todo.map(key))].sort((a, b) => (a === 'No vendor set') - (b === 'No vendor set') || a.localeCompare(b));
  const line = (i, locked) => `<label class="item" style="margin:0;font-weight:400;font-size:15px;color:var(--ink)">
      ${locked ? '' : `<input type="checkbox" class="pick no-print" value="${i.id}">`}
      <div class="grow"><b>${esc(i.name)}</b><div class="meta"><span>On hand ${n(i.on_hand)} · reorder at ${n(i.reorder_point)} · par ${n(i.par_level)}${i.unit ? ' · ' + esc(i.unit) : ''}${S.order.group === 'vendor' ? ' · ' + esc(i.area) : i.vendor ? ' · ' + esc(i.vendor) : ''}</span>
        ${i.backordered ? `<span class="pill p-back" title="${esc(i.backorder_note || '')}">${ic('flag')}Backordered${i.backorder_note ? ': ' + esc(i.backorder_note) : ''}</span>` : ''}
        ${locked ? `<span class="pill p-onorder">${ic('truck')}${n(i.on_order)} on order since ${esc(ago(i.on_order_since))}</span>` : ''}</div></div>
      ${locked ? `<button class="btn sm no-print" data-act="mark-ordered" data-id="${i.id}">Order more</button>` : `<input type="number" class="qty oq" min="0.01" step="any" value="${n(orderQty(i))}" data-id="${i.id}" aria-label="Order quantity">`}</label>`;
  $('#orderList').innerHTML = (todo.length ? `<div class="card list">${groups.map((g) => `<div class="group-h">${esc(g)}<span class="muted">${todo.filter((i) => key(i) === g).length}</span></div>` + todo.filter((i) => key(i) === g).map((i) => line(i)).join('')).join('')}</div>`
    : `<div class="card empty"><b>All caught up</b>No items are at or below their reorder point${pending.length ? ' that are not already on order' : ''}.<br><span class="small">Items only show here once they have a count, a reorder point and a par level.</span></div>`)
    + (pending.length ? `<div class="head" style="margin-top:24px"><h2>Already on order</h2><span class="muted small">Still low, waiting on delivery</span></div><div class="card list">${pending.map((i) => line(i, true)).join('')}</div>` : '');
  updateOrderBar();
}
function updateOrderBar() {
  const k = $$('.pick:checked').length;
  $('#orderBar').classList.toggle('hide', !k);
  $('#orderN').textContent = `${k} item${k === 1 ? '' : 's'} selected`;
}
async function refresh() {
  const d = await api('/bootstrap'); Object.assign(S, { user: d.user, areas: d.areas, items: d.items });
}

// ---------- history ----------
function viewHistory() {
  const h = S.hist;
  return `<div class="head"><div class="grow"><h1>History</h1><p class="muted">Who ordered or counted what, and when.</p></div>
      <a class="btn sm no-print" href="/api/export/${h.tab === 'orders' ? 'orders' : 'counts'}.csv">${ic('down')}CSV</a></div>
    <div class="tabs">${[['orders', 'Orders'], ['counts', 'Counts']].map(([k, l]) => `<button class="${h.tab === k ? 'on' : ''}" data-act="h-tab" data-tab="${k}">${l}</button>`).join('')}</div>
    <div class="row wrap" style="margin-bottom:10px"><div class="search">${ic('search')}<input type="search" id="hq" placeholder="Search item, person${h.tab === 'orders' ? ' or vendor' : ''}…" value="${esc(h.q)}"></div></div>
    ${h.tab === 'orders' ? `<div class="chips">${[['open', 'Open'], ['all', 'All'], ['received', 'Received'], ['cancelled', 'Cancelled']].map(([k, l]) => `<button class="chip ${h.status === k ? 'on' : ''}" data-act="h-status" data-s="${k}">${l}</button>`).join('')}</div>` : ''}
    <div class="card list" id="histList"><div class="empty">Loading…</div></div>`;
}
async function loadHistory() {
  const h = S.hist, box = $('#histList');
  try {
    if (h.tab === 'orders') {
      const { orders } = await api(`/orders?status=${h.status}&q=${encodeURIComponent(h.q)}`);
      if (!$('#histList')) return;
      box.innerHTML = orders.map((o) => `<div class="item"><div class="grow"><button class="name" data-act="item" data-id="${o.item_id}" data-tab="orders">${esc(o.item)}</button>
          <div class="meta">${orderPill(o)}<span><b>${n(o.qty)}</b>${o.unit ? ' ' + esc(o.unit) : ''} · ordered by <b>${esc(o.ordered_by)}</b> · ${esc(fmtDate(o.ordered_at))}${o.vendor ? ' · ' + esc(o.vendor) : ''}</span></div>
          ${o.received_at ? `<div class="meta">Received ${n(o.received_qty)} by ${esc(o.received_by)} · ${esc(fmtDate(o.received_at))}</div>` : ''}
          ${o.status === 'cancelled' ? `<div class="meta">Cancelled by ${esc(o.closed_by)} · ${esc(fmtDate(o.closed_at))}</div>` : ''}${o.note ? `<div class="meta">${esc(o.note)}</div>` : ''}</div>
          ${['ordered', 'partial'].includes(o.status) ? `<div class="row no-print"><button class="btn sm primary" data-act="receive" data-id="${o.id}" data-item="${esc(o.item)}" data-left="${o.qty - o.received_qty}">${ic('truck')}Receive</button>${isAdmin() ? `<button class="btn sm danger" data-act="cancel-order" data-id="${o.id}" data-item="${esc(o.item)}">Cancel</button>` : ''}</div>` : ''}</div>`).join('')
        || `<div class="empty"><b>No orders found</b>${h.status === 'open' ? 'Nothing is waiting on delivery.' : 'Try a different filter or search.'}</div>`;
    } else {
      const { counts } = await api(`/counts?q=${encodeURIComponent(h.q)}`);
      if (!$('#histList')) return;
      box.innerHTML = counts.map((c) => `<div class="item"><div class="grow"><button class="name" data-act="item" data-id="${c.item_id}">${esc(c.item)}</button>
          <div class="meta"><span><b>${n(c.prev_qty)} → ${n(c.qty)}</b> · ${esc(c.area)} · <b>${esc(c.username)}</b> · ${esc(fmtDate(c.at))}</span>${c.source === 'received' ? '<span class="pill p-onorder">delivery</span>' : ''}</div></div></div>`).join('')
        || `<div class="empty"><b>No counts yet</b>Counts will show here as the team saves them.</div>`;
    }
  } catch (e) { fail(e); }
}
function receiveDialog(b) {
  dialog(`${dlgHead('Receive delivery', esc(b.dataset.item))}<form id="recvForm" data-id="${b.dataset.id}">
    <label>Quantity received now<input type="number" name="qty" min="0.01" step="any" value="${n(b.dataset.left)}" required></label>
    <label class="row" style="font-size:15px;color:var(--ink);font-weight:400"><input type="checkbox" name="add" checked> Add this to the on-hand count</label>
    <label class="row" style="font-size:15px;color:var(--ink);font-weight:400"><input type="checkbox" name="close"> Close the order even if it arrived short</label>
    <div class="dlg-f"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">${ic('check')}Save</button></div></form>`);
}

// ---------- admin ----------
function viewAdmin() {
  const a = S.admin;
  return `<div class="head"><div class="grow"><h1>Admin</h1><p class="muted">Every change here is recorded in the audit log with your name and the time.</p></div></div>
    <div class="tabs">${[['items', 'Items & levels'], ['users', 'Users'], ['areas', 'Areas'], ['audit', 'Audit log']].map(([k, l]) => `<button class="${a.tab === k ? 'on' : ''}" data-act="a-tab" data-tab="${k}">${l}</button>`).join('')}</div><div id="adminBody"></div>`;
}
function drawAdmin() { ({ items: adminItems, users: adminUsers, areas: adminAreas, audit: adminAudit }[S.admin.tab])(); }
function adminItems() {
  const a = S.admin;
  $('#adminBody').innerHTML = `<div class="row wrap" style="margin-bottom:12px"><div class="search">${ic('search')}<input type="search" id="aq" placeholder="Search items…" value="${esc(a.q)}"></div>
      <select id="aArea" style="width:auto"><option value="all">All areas</option>${S.areas.map((x) => `<option value="${x.id}" ${String(a.area) === String(x.id) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <label class="row" style="margin:0;color:var(--ink)"><input type="checkbox" id="aMissing" ${a.missing ? 'checked' : ''}> Missing levels only</label>
      <button class="btn sm" data-act="archived">Archived</button><a class="btn sm" href="/api/export/inventory.csv">${ic('down')}CSV</a><button class="btn primary" data-act="add-item">${ic('plus')}Add item</button></div>
    <p class="muted small">Tip: type straight into Unit, Vendor, Reorder and Par - each box saves when you leave it.</p>
    <div class="card tbl-wrap"><table><thead><tr><th>Item</th><th>Area</th><th>On hand</th><th>Unit</th><th>Vendor</th><th>Reorder at</th><th>Par</th><th>Status</th></tr></thead><tbody id="aRows"></tbody></table></div>${vendorList()}`;
  drawAdminRows();
}
function drawAdminRows() {
  const a = S.admin, q = a.q.toLowerCase();
  const rows = S.items.filter((i) => (a.area === 'all' || i.area_id === +a.area) && (!q || `${i.name} ${i.vendor || ''} ${i.category || ''}`.toLowerCase().includes(q)) && (!a.missing || i.reorder_point == null || i.par_level == null));
  $('#aRows').innerHTML = rows.slice(0, 250).map((i) => `<tr data-item="${i.id}"><td><button class="name" style="background:none;border:0;padding:0;font-weight:650;cursor:pointer;text-align:left" data-act="edit-item" data-id="${i.id}">${esc(i.name)}</button></td>
      <td class="nowrap muted">${esc(i.area)}</td><td>${n(i.on_hand)}</td>
      <td><input class="cell" data-f="unit" value="${esc(i.unit || '')}" maxlength="40" aria-label="Unit"></td><td><input class="cell wide" data-f="vendor" value="${esc(i.vendor || '')}" list="vendors" maxlength="80" aria-label="Vendor"></td>
      <td><input class="cell" type="number" min="0" step="any" data-f="reorder_point" value="${i.reorder_point ?? ''}" aria-label="Reorder point"></td><td><input class="cell" type="number" min="0" step="any" data-f="par_level" value="${i.par_level ?? ''}" aria-label="Par level"></td>
      <td class="st nowrap">${pills(i)}</td></tr>`).join('') + (rows.length > 250 ? `<tr><td colspan="8" class="muted">Showing 250 of ${rows.length}. Search or pick an area to narrow down.</td></tr>` : '')
    || `<tr><td colspan="8" class="empty">No items match.</td></tr>`;
}
async function saveCell(input) {
  const tr = input.closest('tr'), i = item(tr.dataset.item), f = input.dataset.f;
  const val = input.value.trim() === '' ? null : input.type === 'number' ? Number(input.value) : input.value.trim();
  if ((i[f] ?? null) === val) return;
  const next = { ...i, [f]: val };
  // Wait for both numbers before saving an invalid pair while the admin tabs between them.
  if (next.reorder_point != null && next.par_level != null && next.reorder_point >= next.par_level) { toast('Par level must be higher than the reorder point', true); input.value = i[f] ?? ''; return; }
  try {
    const { item: it } = await api(`/admin/items/${i.id}`, 'PUT', next); putItem(it);
    $('.st', tr).innerHTML = pills(it); input.classList.add('saved'); setTimeout(() => input.classList.remove('saved'), 1200);
  } catch (e) { fail(e); input.value = i[f] ?? ''; }
}
function itemForm(i) {
  const v = i || {};
  dialog(`${dlgHead(i ? 'Edit item' : 'Add item')}<form id="itemForm" data-id="${v.id || ''}"><div id="formErr"></div>
    <label>Item name<input type="text" name="name" value="${esc(v.name || '')}" maxlength="160" required></label>
    <div class="grid2"><label>Area<select name="area_id" required>${S.areas.map((a) => `<option value="${a.id}" ${v.area_id === a.id || (!i && String(S.admin.area) === String(a.id)) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
    <label>Location<input type="text" name="location" value="${esc(v.location || '')}" maxlength="80"></label>
    <label>Category<input type="text" name="category" value="${esc(v.category || '')}" maxlength="80"></label>
    <label>Sub-category<input type="text" name="sub_category" value="${esc(v.sub_category || '')}" maxlength="80"></label>
    <label>Unit (box, bottle…)<input type="text" name="unit" value="${esc(v.unit || '')}" maxlength="40"></label>
    <label>Vendor<input type="text" name="vendor" value="${esc(v.vendor || '')}" list="vendors" maxlength="80"></label>
    <label>Reorder point<input type="number" name="reorder_point" min="0" step="any" value="${v.reorder_point ?? ''}"></label>
    <label>Par level<input type="number" name="par_level" min="0" step="any" value="${v.par_level ?? ''}"></label></div>
    <label>Notes<textarea name="notes" rows="2" maxlength="500">${esc(v.notes || '')}</textarea></label>${vendorList()}
    <p class="muted small">Reorder point: flag ORDER when on hand drops to this number. Par level: how many you want on the shelf after the order arrives.</p>
    <div class="dlg-f">${i ? `<button type="button" class="btn danger" data-act="archive-item" data-id="${i.id}" style="margin-right:auto">Archive</button>` : ''}<button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div></form>`);
}
async function adminUsers() {
  try {
    const { users } = await api('/admin/users'); S.users = users;
    $('#adminBody').innerHTML = `<div class="row" style="margin-bottom:12px"><span class="muted small grow">Give every person their own login - never share accounts, or the logs lose their meaning.</span><button class="btn primary" data-act="add-user">${ic('plus')}Add user</button></div>
      <div class="card list">${users.map((u) => `<div class="item"><div class="grow"><b>${esc(u.display_name)}</b> <span class="muted">@${esc(u.username)}</span>
        <div class="meta"><span class="pill ${u.role === 'admin' ? 'p-back' : 'p-none'}">${u.role}</span>${u.active ? '' : '<span class="pill p-order">deactivated</span>'}${u.must_change_password ? '<span class="pill p-warn">temp password</span>' : ''}<span>Last sign-in: ${esc(u.last_login_at ? fmtDate(u.last_login_at) : 'never')}</span></div></div>
        <div class="row"><button class="btn sm" data-act="edit-user" data-id="${u.id}">Edit</button><button class="btn sm" data-act="reset-user" data-id="${u.id}">${ic('key')}Reset password</button></div></div>`).join('')}</div>`;
  } catch (e) { fail(e); }
}
function userForm(u) {
  dialog(`${dlgHead(u ? `Edit @${u.username}` : 'Add user')}<form id="userForm" data-id="${u ? u.id : ''}"><div id="formErr"></div>
    ${u ? '' : `<label>Username (what they type to sign in)<input type="text" name="username" pattern="[a-zA-Z0-9._\\-]{3,40}" autocapitalize="none" required></label>`}
    <label>Full name<input type="text" name="display_name" value="${esc(u ? u.display_name : '')}" maxlength="80" required></label>
    <label>Role<select name="role"><option value="staff">Staff - count, order, receive, flag backorders</option><option value="admin" ${u && u.role === 'admin' ? 'selected' : ''}>Admin - everything, plus items, levels, users and audit log</option></select></label>
    ${u ? `<label class="row" style="font-size:15px;color:var(--ink);font-weight:400"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Account is active (untick when someone leaves)</label>`
      : `<label>Temporary password (8+ characters)<input type="text" name="password" minlength="8" autocomplete="off" required></label><p class="muted small">They will be asked to choose their own password the first time they sign in.</p>`}
    <div class="dlg-f"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div></form>`);
}
function resetForm(u) {
  dialog(`${dlgHead('Reset password', '@' + esc(u.username))}<form id="resetForm" data-id="${u.id}"><div id="formErr"></div>
    <label>New temporary password (8+ characters)<input type="text" name="password" minlength="8" autocomplete="off" required></label>
    <p class="muted small">They will be signed out everywhere and must choose a new password at next sign-in.</p>
    <div class="dlg-f"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Reset</button></div></form>`);
}
function adminAreas() {
  $('#adminBody').innerHTML = `<form id="areaForm" class="row" style="margin-bottom:12px"><input type="text" name="name" placeholder="New area name" maxlength="60" required><button class="btn primary">${ic('plus')}Add area</button></form>
    <div class="card list">${S.areas.map((a) => `<div class="item"><div class="grow"><b>${esc(a.name)}</b><div class="meta">${S.items.filter((i) => i.area_id === a.id).length} items</div></div><button class="btn sm" data-act="rename-area" data-id="${a.id}">Rename</button></div>`).join('')}</div>`;
}
async function adminAudit() {
  const a = S.admin;
  if (!$('#auditRows')) $('#adminBody').innerHTML = `<div class="row wrap" style="margin-bottom:12px"><div class="search">${ic('search')}<input type="search" id="auq" placeholder="Search by person or text…" value="${esc(a.q2 || '')}"></div>
      <select id="auType" style="width:auto">${[['', 'Everything'], ['item', 'Item changes'], ['user', 'User changes'], ['order', 'Orders'], ['backorder', 'Backorders'], ['area', 'Areas']].map(([k, l]) => `<option value="${k}" ${a.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="row" style="margin:0;color:var(--ink)"><input type="checkbox" id="auLogins" ${a.hideLogins ? 'checked' : ''}> Hide sign-ins</label>
      <a class="btn sm" href="/api/export/audit.csv">${ic('down')}CSV</a></div>
    <div class="card tbl-wrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody id="auditRows"></tbody></table></div>`;
  try {
    const { rows } = await api(`/admin/audit?q=${encodeURIComponent(a.q2 || '')}&type=${a.type}&hideLogins=${a.hideLogins ? 1 : 0}`);
    if ($('#auditRows')) $('#auditRows').innerHTML = rows.map((r) => `<tr><td class="nowrap">${esc(fmtDate(r.at))}</td><td class="nowrap"><b>${esc(r.username)}</b></td><td>${esc(r.summary)}</td></tr>`).join('') || `<tr><td colspan="3" class="empty">Nothing logged.</td></tr>`;
  } catch (e) { fail(e); }
}

// ---------- events ----------
const formErr = (e) => { const b = $('#formErr') || $('#pwErr'); if (b) b.innerHTML = `<div class="err">${esc(e.message)}</div>`; else fail(e); };
const ACT = {
  close: closeDialog,
  theme() { const d = document.documentElement, t = d.dataset.theme === 'dark' ? 'light' : 'dark'; d.dataset.theme = t; localStorage.setItem('theme', t); },
  pw: () => renderPassword(false),
  async logout() { await api('/logout', 'POST').catch(() => {}); S.user = null; location.hash = ''; renderLogin(); },
  goto: (b) => go(b.dataset.view),
  'hist-open'() { Object.assign(S.hist, { tab: 'orders', status: 'open', q: '' }); go('history'); },
  'count-filter'(b) { Object.assign(S.count, { area: 'all', f: b.dataset.f, q: '' }); go('count'); },
  'count-area'(b) { Object.assign(S.count, { area: b.dataset.id, f: 'all', q: '' }); go('count'); },
  'admin-missing'() { Object.assign(S.admin, { tab: 'items', missing: true, q: '', area: 'all' }); go('admin'); },
  'c-area'(b) { S.count.area = b.dataset.id; $$('#areaChips .chip').forEach((c) => c.classList.toggle('on', c === b)); drawCount(); },
  'c-f'(b) { S.count.f = b.dataset.f; drawCount(); },
  inc(b) { const r = b.closest('.item'), i = $('input', r); i.value = +(Number(i.value || 0) + 1).toFixed(2); markDirty(r); },
  dec(b) { const r = b.closest('.item'), i = $('input', r); i.value = Math.max(0, +(Number(i.value || 0) - 1).toFixed(2)); markDirty(r); },
  'save-count'(b) { const r = b.closest('.item'); if ($('input', r).value === '') return toast('Type a number first', true); saveCount(r); },
  item: (b) => openItem(b.dataset.id, b.dataset.tab),
  'item-tab': (b) => openItem(b.dataset.id, b.dataset.tab),
  'back-flag': (b) => backorderDialog(b.dataset.id),
  async 'back-clear'(b) { try { const { item: it } = await api(`/items/${b.dataset.id}/backorder`, 'POST', { backordered: false }); putItem(it); toast('Backorder cleared'); renderShell(); openItem(it.id); } catch (e) { fail(e); } },
  'mark-ordered': (b) => orderOneDialog(b.dataset.id),
  print: () => window.print(),
  'o-group'(b) { S.order.group = b.dataset.g; renderView(); },
  'o-all'() { const all = $$('.pick'), on = all.some((c) => !c.checked); all.forEach((c) => (c.checked = on)); updateOrderBar(); },
  async 'o-submit'(b) {
    const items = $$('.pick:checked').map((c) => ({ item_id: +c.value, qty: $(`.oq[data-id="${c.value}"]`).value }));
    b.disabled = true;
    try { const r = await api('/orders', 'POST', { items }); await refresh(); toast(`${r.count} item${r.count === 1 ? '' : 's'} marked as ordered`); renderShell(); } catch (e) { fail(e); b.disabled = false; }
  },
  'h-tab'(b) { S.hist.tab = b.dataset.tab; renderView(); },
  'h-status'(b) { S.hist.status = b.dataset.s; renderView(); },
  receive: (b) => receiveDialog(b),
  'cancel-order'(b) {
    dialog(`${dlgHead('Cancel this order?', esc(b.dataset.item))}<form id="cancelForm" data-id="${b.dataset.id}"><label>Reason (optional)<input type="text" name="reason" maxlength="300" placeholder="e.g. Vendor discontinued, ordered by mistake"></label>
      <div class="dlg-f"><button type="button" class="btn" data-act="close">Keep order</button><button class="btn primary">Cancel order</button></div></form>`);
  },
  'a-tab'(b) { S.admin.tab = b.dataset.tab; renderView(); },
  'add-item': () => itemForm(null),
  'edit-item': (b) => itemForm(item(b.dataset.id)),
  async 'archive-item'(b) {
    const i = item(b.dataset.id); if (!confirm(`Archive "${i.name}"? It will disappear from counts and order lists. Its history is kept and it can be restored.`)) return;
    try { await api(`/admin/items/${i.id}/archive`, 'POST', { active: false }); await refresh(); closeDialog(); toast('Item archived'); renderShell(); } catch (e) { fail(e); }
  },
  async archived() {
    try {
      const { items } = await api('/admin/items/archived');
      dialog(`${dlgHead('Archived items')}<ul class="timeline">${items.map((i) => `<li class="row"><span class="grow">${esc(i.name)} <span class="muted small">${esc(i.area)}</span></span><button class="btn sm" data-act="restore-item" data-id="${i.id}">Restore</button></li>`).join('') || '<li class="muted">No archived items.</li>'}</ul>`);
    } catch (e) { fail(e); }
  },
  async 'restore-item'(b) { try { await api(`/admin/items/${b.dataset.id}/archive`, 'POST', { active: true }); await refresh(); closeDialog(); toast('Item restored'); renderShell(); } catch (e) { fail(e); } },
  'add-user': () => userForm(null),
  'edit-user': (b) => userForm(S.users.find((u) => u.id === +b.dataset.id)),
  'reset-user': (b) => resetForm(S.users.find((u) => u.id === +b.dataset.id)),
  'rename-area'(b) {
    const a = S.areas.find((x) => x.id === +b.dataset.id);
    dialog(`${dlgHead('Rename area')}<form id="renameForm" data-id="${a.id}"><div id="formErr"></div><label>Area name<input type="text" name="name" value="${esc(a.name)}" maxlength="60" required></label>
      <div class="dlg-f"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div></form>`);
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  if (b.tagName !== 'A') e.preventDefault();
  ACT[b.dataset.act] && ACT[b.dataset.act](b);
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.classList.contains('pick')) updateOrderBar();
  else if (t.classList.contains('cell')) saveCell(t);
  else if (t.id === 'aArea') { S.admin.area = t.value; drawAdminRows(); }
  else if (t.id === 'aMissing') { S.admin.missing = t.checked; drawAdminRows(); }
  else if (t.id === 'auType') { S.admin.type = t.value; adminAudit(); }
  else if (t.id === 'auLogins') { S.admin.hideLogins = t.checked; adminAudit(); }
});
const dHist = debounce(loadHistory, 300), dAudit = debounce(adminAudit, 300);
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'cq') { S.count.q = t.value; drawCount(); }
  else if (t.id === 'aq') { S.admin.q = t.value; drawAdminRows(); }
  else if (t.id === 'hq') { S.hist.q = t.value; dHist(); }
  else if (t.id === 'auq') { S.admin.q2 = t.value; dAudit(); }
  else if (t.closest('.stepper')) markDirty(t.closest('.item'));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.closest('.stepper')) {
    e.preventDefault(); const row = e.target.closest('.item'); saveCount(row);
    const nx = row.nextElementSibling && $('input', row.nextElementSibling); if (nx) { nx.focus(); nx.select(); }
  }
  if (e.key === 'Enter' && e.target.classList.contains('cell')) e.target.blur();
});
const FORMS = {
  async loginForm(f, d) { try { await api('/login', 'POST', d); await start(); } catch (e) { renderLogin(e.message); } },
  async pwForm(f, d) {
    if (d.next !== d.again) return formErr(new Error('The two new passwords do not match'));
    await api('/password', 'POST', d); toast('Password changed'); closeDialog(); await start();
  },
  async backForm(f, d) { const { item: it } = await api(`/items/${f.dataset.id}/backorder`, 'POST', { backordered: true, note: d.note }); putItem(it); toast('Flagged as backordered'); renderShell(); openItem(it.id); },
  async orderOneForm(f, d) { await api('/orders', 'POST', { items: [{ item_id: +f.dataset.id, ...d }] }); await refresh(); closeDialog(); toast('Marked as ordered'); renderShell(); },
  async recvForm(f, d) { await api(`/orders/${f.dataset.id}/receive`, 'POST', { qty: d.qty, add_to_stock: !!d.add, close: !!d.close }); await refresh(); closeDialog(); toast('Delivery recorded'); renderShell(); },
  async cancelForm(f, d) { await api(`/orders/${f.dataset.id}/cancel`, 'POST', d); await refresh(); closeDialog(); toast('Order cancelled'); renderShell(); },
  async itemForm(f, d) {
    const id = f.dataset.id;
    await api(id ? `/admin/items/${id}` : '/admin/items', id ? 'PUT' : 'POST', d); await refresh(); closeDialog(); toast(id ? 'Item saved' : 'Item added'); renderShell();
  },
  async userForm(f, d) {
    const id = f.dataset.id;
    await api(id ? `/admin/users/${id}` : '/admin/users', id ? 'PUT' : 'POST', { ...d, active: !!d.active }); closeDialog(); toast('User saved'); adminUsers();
  },
  async resetForm(f, d) { await api(`/admin/users/${f.dataset.id}/reset-password`, 'POST', d); closeDialog(); toast('Password reset'); adminUsers(); },
  async areaForm(f, d) { await api('/admin/areas', 'POST', d); await refresh(); toast('Area added'); renderShell(); },
  async renameForm(f, d) { await api(`/admin/areas/${f.dataset.id}`, 'PUT', d); await refresh(); closeDialog(); toast('Area renamed'); renderShell(); },
};
document.addEventListener('submit', async (e) => {
  const f = e.target, h = FORMS[f.id]; if (!h) return;
  e.preventDefault();
  const btn = $('button.primary', f); if (btn) btn.disabled = true;
  try { await h(f, formData(f)); } catch (err) { formErr(err); } finally { if (btn && btn.isConnected) btn.disabled = false; }
});

// ---------- boot ----------
async function start() {
  const { user } = await api('/me');
  if (!user) return renderLogin();
  if (user.must_change_password) return renderPassword(true);
  await refresh(); route();
}
document.documentElement.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
// Pick up other people's counts and orders when coming back to the tab.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !S.user || sheet.open || $('.item.dirty') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  try { await refresh(); renderShell(); } catch { /* signed out */ }
});
start().catch(fail);
