// ABU FATIMA Accounts — Google Sheet sync
// Sheet: My App - Accounts (Abu-Fatima-INVENTORY)
// Setup (once): open the Drive Sheet -> Extensions -> Apps Script ->
// paste this whole file -> Deploy -> New deployment -> Web app ->
// Execute as: Me, Who has access: Anyone -> Deploy -> copy the Web app URL
// -> paste it in the website Accounts App -> Settings -> Save Settings.
function sheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (headers && sh.getLastRow() === 0) sh.appendRow(headers);
  return sh;
}
function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'ping') return out_({ ok: true, sheet: SpreadsheetApp.getActiveSpreadsheet().getName() });
  if (action === 'pull') {
    var sh = sheet_('Settings', ['Key', 'Value']);
    var v = sh.getRange('B2').getValue();
    return out_({ ok: !!v, data: v ? JSON.parse(v) : null });
  }
  return out_({ ok: false, error: 'unknown action' });
}
function doPost(e) {
  var body = JSON.parse(e.postData.contents);
  if (body.action !== 'push' || !body.data) return out_({ ok: false });
  var d = body.data;
  var sales = sheet_('Sales', ['Date', 'Box', 'Item', 'Amount (OMR)', 'Payment', 'Note']);
  sales.clearContents();
  sales.appendRow(['Date', 'Box', 'Item', 'Amount (OMR)', 'Payment', 'Note']);
  (d.sales || []).forEach(function (s) {
    sales.appendRow([s.date, s.box, s.item, s.amount, s.payment, s.note || '']);
  });
  var boxes = sheet_('Boxes', ['Box']);
  boxes.clearContents(); boxes.appendRow(['Box']);
  (d.boxes || []).forEach(function (b) { boxes.appendRow([b]); });
  var plan = sheet_('Plan6Month', ['Month', 'Target (OMR)']);
  plan.clearContents(); plan.appendRow(['Month', 'Target (OMR)']);
  Object.keys(d.plan || {}).sort().forEach(function (m) { plan.appendRow([m, d.plan[m]]); });
  var settings = sheet_('Settings', ['Key', 'Value']);
  settings.getRange('A1:B2').setValues([['Key', 'Value'], ['backupJson', JSON.stringify(d)]]);
  return out_({ ok: true, sales: (d.sales || []).length, boxes: (d.boxes || []).length });
}
