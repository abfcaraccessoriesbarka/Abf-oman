/**
 * Abu Fatima SHOP 2 Accounts -> NEW separate Google Sheet (do not use Shop 1 sheet) (SAFE version, prepared 2026-12-29, NOT deployed)
 * Setup:
 * 1. Open the accounts Sheet > Extensions > Apps Script > paste this file.
 * 2. Project Settings > Script Properties: add SYNC_SECRET (long phrase only owner knows)
 *    and SHEET_ID (the accounts sheet id). Do not put either in the website code.
 * 3. Deploy > Web app > Execute as: Me > Who has access: Anyone > copy /exec URL.
 * 4. In app Settings paste /exec URL + same secret phrase (browser-only storage).
 * Caller-supplied sheetId is ignored; only SHEET_ID from Script Properties is opened.
 */
function checkSecret(given){
  var want=PropertiesService.getScriptProperties().getProperty('SYNC_SECRET')||'';
  return !!want && String(given||'')===want;
}
function fixedSheetId(){
  return PropertiesService.getScriptProperties().getProperty('SHEET_ID')||'';
}
function doGet(e) {
  try {
    const action = String((e.parameter.action || '')).toLowerCase();
    if(!checkSecret(e.parameter.secret)) return json({ok:false,error:'unauthorized'});
    const sheetId = fixedSheetId();
    if (action === 'invoice_read') return invoiceRead(sheetId);
    if (action === 'stock_read') return stockRead(sheetId);
    if (action === 'backup_read') return backupRead(sheetId);
    if (action === 'ping') return json({ ok: true, time: new Date().toISOString() });
    return json({ ok: false, error: 'unknown action: ' + action });
  } catch (err) { return json({ ok: false, error: String(err) }); }
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if(!checkSecret(body.secret)) return json({ok:false,error:'unauthorized'});
    body.sheetId = fixedSheetId();
    var lock=LockService.getScriptLock(); lock.waitLock(30000);
    try{
      if (body.action === 'invoice_push') return invoicePush(body.sheetId, body.invoices || [], body.backup || null, body.stock || null);
      if (body.action === 'stock_push') return stockPush(body.sheetId, body.stock || []);
    } finally { lock.releaseLock(); }
    return json({ ok: false, error: 'unknown action' });
  } catch (err) { return json({ ok: false, error: String(err) }); }
}

function ss(sheetId) {
  if (sheetId) return SpreadsheetApp.openById(sheetId);
  return SpreadsheetApp.getActiveSpreadsheet();
}

function ensureTab(book, name, headers) {
  let sh = book.getSheetByName(name);
  if (!sh) sh = book.insertSheet(name);
  if (sh.getLastRow() === 0) sh.appendRow(headers);
  else {
    const h = sh.getRange(1, 1, 1, headers.length).getValues()[0].join('|');
    if (h !== headers.join('|')) throw new Error('Header mismatch on tab '+name+' - not cleared, check manually');
  }
  return sh;
}

var INV_HEADERS = ['no','date','customer','phone','pay','status','auth','tid','last4','ref','item','qty','rate','amount','total','note'];

var STOCK_HEADERS = ['name','brand','category','qty','net_qty','cost','value'];
function stockPush(sheetId, items) {
  const book = ss(sheetId);
  const sh = ensureTab(book, 'Stock', STOCK_HEADERS);
  sh.clear(); sh.appendRow(STOCK_HEADERS);
  items.forEach(x => sh.appendRow([x.name||'', x.brand||'', x.category||'', x.qty||0, x.net||0, x.cost||0, ((x.net||0)*(x.cost||0))]));
  return json({ ok: true, rows: items.length });
}
function stockRead(sheetId) {
  const book = ss(sheetId);
  const sh = book.getSheetByName('Stock');
  if (!sh || sh.getLastRow() < 2) return json({ ok: true, rows: [] });
  const vals = sh.getDataRange().getValues();
  const head = vals[0].map(h => String(h).trim().toLowerCase());
  const out = vals.slice(1).filter(r => r.join('').trim() !== '').map(r => {
    const o = {}; head.forEach((h, i) => { o[h] = r[i]; });
    return { name: String(o.name||''), brand: String(o.brand||''), category: String(o.category||''), qty: Number(o.qty)||0, net: Number(o.net_qty)||0, cost: Number(o.cost)||0, value: Number(o.value)||0 };
  });
  return json({ ok: true, rows: out });
}
function invoicePush(sheetId, rows, backup, stock) {
  const book = ss(sheetId);
  const sh = ensureTab(book, 'Invoices', INV_HEADERS);
  sh.clear(); sh.appendRow(INV_HEADERS);
  rows.forEach(r => sh.appendRow([
    r.no||'', r.date||'', r.customer||'', r.phone||'', r.pay||'', r.status||'',
    r.auth||'', r.tid||'', r.last4||'', r.ref||'', r.item||'',
    r.qty||0, r.rate||0, r.amount||0, r.total||0, r.note||''
  ]));
  if (stock && stock.length) { try { stockPush(sheetId, stock); } catch(e){} }
  if (backup) {
    let b = book.getSheetByName('InvoiceBackup');
    if (!b) b = book.insertSheet('InvoiceBackup');
    b.clear(); b.appendRow(['exported','json_chunk']);
    var full=JSON.stringify(backup);
    for(var i=0;i<full.length;i+=40000){
      b.appendRow([i===0?(backup.exported||new Date().toISOString()):'', full.substring(i,i+40000)]);
    }
  }
  return json({ ok: true, rows: rows.length });
}

function backupRead(sheetId) {
  const book = ss(sheetId);
  const b = book.getSheetByName('InvoiceBackup');
  if (!b || b.getLastRow() < 2) return json({ ok: true, backup: null });
  const vals = b.getDataRange().getValues();
  var joined=vals.slice(1).map(function(r){return String(r[1]||'');}).join('');
  try { return json({ ok: true, backup: JSON.parse(joined) }); }
  catch (e) { return json({ ok: true, backup: null }); }
}
function invoiceRead(sheetId) {
  const book = ss(sheetId);
  const sh = book.getSheetByName('Invoices');
  if (!sh || sh.getLastRow() < 2) return json({ ok: true, rows: [] });
  const vals = sh.getDataRange().getValues();
  const head = vals[0].map(h => String(h).trim().toLowerCase());
  const out = vals.slice(1).filter(r => r.join('').trim() !== '').map(r => {
    const o = {}; head.forEach((h, i) => { o[h] = r[i]; });
    return {
      no: String(o.no||''), date: String(o.date||''), customer: String(o.customer||''),
      phone: String(o.phone||''), pay: String(o.pay||''), status: String(o.status||''),
      auth: String(o.auth||''), tid: String(o.tid||''), last4: String(o.last4||''),
      ref: String(o.ref||''), item: String(o.item||''),
      qty: Number(o.qty)||0, rate: Number(o.rate)||0, amount: Number(o.amount)||0,
      total: Number(o.total)||0, note: String(o.note||'')
    };
  });
  return json({ ok: true, rows: out });
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
