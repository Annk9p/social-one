/**
 * SOCIAL ONE — backend (Google Sheet + Apps Script)
 *
 * Collects TikTok (CSV files dropped in Drive) and YouTube (API, channel owner logs in once)
 * into this spreadsheet, and serves the numbers as JSON to the dashboard on GitHub Pages.
 *
 * Files in this project: Code.gs, TikTok.gs, YouTube.gs, appsscript.json
 * Setup guide: SETUP-TH.md in the GitHub repo.
 */

var TABS = {
  daily: ['date', 'account', 'views', 'likes', 'comments', 'shares', 'pv', 'net_followers', 'followers', 'minutes_watched', 'subs_gained', 'subs_lost', 'source', 'updated_at', 'interactions', 'views_total', 'minutes_total', 'net_growth', 'file_kind'],
  monthly: ['month', 'account', 'key', 'value', 'source', 'updated_at'],
  clips: ['account', 'id', 'title', 'url', 'posted', 'views', 'likes', 'comments', 'shares', 'saves', 'type', 'product', 'boosted', 'source', 'updated_at', 'format', 'thumb', 'duration', 'removed', 'views_total', 'plays'],
  yt_top: ['month', 'account', 'rank', 'video_id', 'title', 'format', 'views'],
  yt_channel: ['account', 'as_of', 'channel_title', 'channel_id', 'subscribers', 'long_hours_365', 'shorts_views_90'],
  audience: ['account', 'as_of', 'kind', 'label', 'value'],
  targets: ['year', 'account', 'key', 'label', 'target', 'base', 'note'],
  notes: ['month', 'key', 'text', 'updated_at'],
  files: ['file_id', 'name', 'account', 'kind', 'rows', 'file_updated', 'imported_at', 'status', 'message'],
  sync_log: ['time', 'job', 'account', 'status', 'message'],
  // Social Intelligence (Intel.gs): kept apart from the clips data
  social_comments: ['comment_id', 'platform', 'brand', 'account', 'clip_id', 'clip_title', 'comment_text', 'created_at', 'like_count', 'reply_count', 'sentiment', 'intent', 'topic', 'fetched_at', 'source_url'],
  clip_snapshots: ['date', 'account', 'clip_id', 'views', 'likes', 'comments', 'shares', 'saves'],
  saved_ideas: ['idea_id', 'saved_at', 'brand', 'platform', 'topic', 'hook', 'format', 'reason', 'sources', 'status'],
};
// Columns kept as plain text so Sheets does not turn them into dates or numbers
var TEXT_COLS = ['date', 'month', 'posted', 'id', 'video_id', 'file_id', 'file_updated', 'imported_at', 'updated_at', 'time', 'as_of', 'label', 'channel_id', 'comment_id', 'clip_id', 'created_at', 'fetched_at', 'saved_at', 'idea_id'];

// 2026 targets and last-year values (from the team's Content OKR deck). Edit them in the "targets" tab.
var TARGETS_2026 = [
  ['tt-eloop', 'views', 'Views', 46000000, 40700000], ['tt-eloop', 'nf', 'Net Follower', 35000, ''], ['tt-eloop', 'er', 'Engagement Rate (%)', 1.8, 1.63],
  ['tt-moov', 'views', 'Views', 5000000, 4600000], ['tt-moov', 'nf', 'Net Follower', 10000, ''], ['tt-moov', 'er', 'Engagement Rate (%)', 2.15, 2.01],
  ['fb-eloop', 'views', 'Views organic', 5900000, 5300000], ['fb-eloop', 'watch', 'Watch time (นาที)', 17000, 15180], ['fb-eloop', 'nf', 'Net Follower', '', ''], ['fb-eloop', 'er', 'Engagement Rate (%)', 1.5, 0.96],
  ['fb-moov', 'views', 'Views organic', 230000, 194000], ['fb-moov', 'watch', 'Watch time (นาที)', 16000, 8940], ['fb-moov', 'nf', 'Net Follower', '', ''], ['fb-moov', 'er', 'Engagement Rate (%)', 2.3, 0.48],
  ['yt-eloop', 'views', 'Views', 160000, ''], ['yt-eloop', 'nf', 'Subscriber ใหม่', 2000, ''], ['yt-eloop', 'awt', 'Avg watch %', 42, 37.4], ['yt-eloop', 'er', 'Engagement Rate (%)', 1.2, ''],
  ['yt-moov', 'views', 'Views', 350000, 239000], ['yt-moov', 'nf', 'Subscriber ใหม่', 2000, ''], ['yt-moov', 'awt', 'Avg watch %', 55, 51.7], ['yt-moov', 'er', 'Engagement Rate (%)', 1.5, 1.01],
];

var PROPS = PropertiesService.getScriptProperties();
var SITE_URL = 'https://annk9p.github.io/social-one/#connect'; // where the "connected" page links back to
var TZ = 'Asia/Bangkok';
// Google stops a script run after 6 minutes without any error: long Facebook steps check the time left and stop early instead
var RUN_T0 = Date.now();
function timeLeft_() { return 330000 - (Date.now() - RUN_T0); }
/** Meta's "temporarily rate limited" / "too many calls" family. */
function fbRateLimited_(e) {
  return !!e && ([4, 17, 32, 613, 80001].indexOf(e.fbCode) >= 0 || /rate limit|too many calls|request limit|limit reached/i.test(String(e.message || e)));
}
/** After Meta rate-limits a Page, leave it alone for a while: every extra call keeps the limit on. */
function fbCoolDown_(acc, mins) {
  var until = new Date(Date.now() + mins * 60000);
  PROPS.setProperty('FB_COOLDOWN_' + acc, String(until.getTime()));
  return Utilities.formatDate(until, TZ, 'HH:mm');
}

/* ------------------------------------------------------------------ menu */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('CT OKR')
    .addItem('1) ติดตั้งครั้งแรก', 'setup')
    .addItem('2) ตั้งค่า OAuth และลิงก์เว็บแอป', 'showSettingsDialog')
    .addSeparator()
    .addItem('เชื่อม YouTube Eloop', 'connectYtEloop')
    .addItem('เชื่อม YouTube Moov', 'connectYtMoov')
    .addItem('ยกเลิกการเชื่อม YouTube Eloop', 'disconnectYtEloop')
    .addItem('ยกเลิกการเชื่อม YouTube Moov', 'disconnectYtMoov')
    .addSeparator()
    .addItem('ดึงข้อมูล YouTube ตอนนี้', 'syncYouTubeNow')
    .addItem('นำเข้าไฟล์ TikTok ตอนนี้', 'importTikTokNow')
    .addItem('ดูสถานะ', 'showStatus')
    .addSeparator()
    .addItem('ล้างรหัสทีม (ลืมรหัส)', 'resetTeamPass')
    .addToUi();
}

/* ------------------------------------------------------------------ setup */

function setup() {
  var ss = SpreadsheetApp.getActive();
  PROPS.setProperty('SHEET_ID', ss.getId());
  if (!PROPS.getProperty('YEAR')) PROPS.setProperty('YEAR', String(new Date().getFullYear()));
  Object.keys(TABS).forEach(function (t) { sh_(t); });
  var first = ss.getSheetByName('Sheet1') || ss.getSheetByName('ชีต1');
  if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);

  if (!readTable_('targets').length) {
    var y = PROPS.getProperty('YEAR');
    writeTable_('targets', TARGETS_2026.map(function (r) { return { year: y, account: r[0], key: r[1], label: r[2], target: r[3], base: r[4], note: '' }; }));
  }

  // Drive folders the team drops TikTok exports into
  var root = folderProp_('TT_FOLDER_ROOT', 'CT Social OKR · ไฟล์ TikTok', null);
  folderProp_('TT_FOLDER_tt-eloop', 'TikTok Eloop', root);
  folderProp_('TT_FOLDER_tt-moov', 'TikTok Moov', root);

  // Triggers: YouTube + TikTok every morning, TikTok folder check every hour
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['dailySync', 'importTikTok'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailySync').timeBased().atHour(6).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('importTikTok').timeBased().everyHours(1).create();

  log_('setup', '', 'ok', 'ติดตั้งแล้ว');
  try { SpreadsheetApp.getUi().alert('ติดตั้งเสร็จแล้ว',
    'สร้างแท็บข้อมูล โฟลเดอร์ TikTok ใน Google Drive และตั้งเวลาดึงข้อมูลทุกวัน 06:00 แล้ว\n\n' +
    'โฟลเดอร์สำหรับวางไฟล์ TikTok:\n' + root.getUrl() + '\n\n' +
    'ขั้นต่อไป: Deploy เป็นเว็บแอป แล้วตั้งค่าที่เหลือได้ที่หน้า ตั้งค่า บนเว็บแดชบอร์ด', SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { /* not opened from the sheet */ }
}

function folderProp_(prop, name, parent) {
  var id = PROPS.getProperty(prop);
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* recreate below */ } }
  var f = parent ? parent.createFolder(name) : DriveApp.createFolder(name);
  PROPS.setProperty(prop, f.getId());
  return f;
}

/* ------------------------------------------------------------------ settings dialog */

function showSettingsDialog() {
  var html = HtmlService.createHtmlOutput(
    '<style>body{font:14px/1.5 "IBM Plex Sans Thai",Arial,sans-serif;margin:0;padding:4px 8px}label{display:block;margin:10px 0 4px;font-weight:600}' +
    'input{width:100%;box-sizing:border-box;height:34px;padding:0 8px;border:1px solid #dfe3e9;border-radius:8px}small{color:#5b6472}' +
    'button{margin-top:14px;height:36px;padding:0 16px;border:0;border-radius:8px;background:#5b5bd6;color:#fff;font:inherit;cursor:pointer}</style>' +
    '<label>ลิงก์เว็บแอป (Web app URL ที่ลงท้ายด้วย /exec)</label><input id="u" value="' + esc_(PROPS.getProperty('WEBAPP_URL') || '') + '">' +
    '<small>ลิงก์นี้ต้องใส่ใน Google Cloud ช่อง Authorized redirect URIs ด้วย</small>' +
    '<label>OAuth Client ID</label><input id="i" value="' + esc_(PROPS.getProperty('OAUTH_CLIENT_ID') || '') + '">' +
    '<label>OAuth Client secret</label><input id="s" type="password" placeholder="' + (PROPS.getProperty('OAUTH_CLIENT_SECRET') ? 'บันทึกไว้แล้ว เว้นว่างถ้าไม่เปลี่ยน' : '') + '">' +
    '<button onclick="this.disabled=true;google.script.run.withSuccessHandler(function(){google.script.host.close()}).withFailureHandler(function(e){alert(e.message);}).saveSettings(' +
    'document.getElementById(\'u\').value,document.getElementById(\'i\').value,document.getElementById(\'s\').value)">บันทึกการตั้งค่า</button>'
  ).setWidth(460).setHeight(360);
  SpreadsheetApp.getUi().showModalDialog(html, 'ตั้งค่า OAuth และลิงก์เว็บแอป');
}

function saveSettings(url, clientId, secret) {
  url = String(url || '').trim();
  if (url && !/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) throw new Error('ลิงก์เว็บแอปต้องขึ้นต้นด้วย https://script.google.com/ และลงท้ายด้วย /exec');
  if (url) PROPS.setProperty('WEBAPP_URL', url);
  if (clientId) PROPS.setProperty('OAUTH_CLIENT_ID', String(clientId).trim());
  if (secret) PROPS.setProperty('OAUTH_CLIENT_SECRET', String(secret).trim());
}

/* ------------------------------------------------------------------ web app */

/** Clip cover for the slide deck: the browser cannot read TikTok/Meta/YouTube images directly (CORS), so the script
 *  fetches it and returns it as base64. Only image CDNs of the connected platforms, at most 1.5 MB. */
function thumbProxy_(u) {
  u = String(u || '');
  var host = (u.match(/^https:\/\/([^\/?#]+)/) || [])[1] || '';
  if (!/(^|\.)(tiktokcdn(-[a-z]+)?\.com|ibyteimg\.com|fbcdn\.net|cdninstagram\.com|ytimg\.com|ggpht\.com)$/i.test(host)) return { ok: false, error: 'host not allowed' };
  try {
    var r = UrlFetchApp.fetch(u, { muteHttpExceptions: true, followRedirects: true });
    if (r.getResponseCode() >= 400) return { ok: false, error: 'HTTP ' + r.getResponseCode() };
    var b = r.getBlob(), type = b.getContentType() || '';
    if (!/^image\//.test(type)) return { ok: false, error: 'not an image' };
    var bytes = b.getBytes();
    if (bytes.length > 1.5 * 1024 * 1024) return { ok: false, error: 'too large' };
    return { ok: true, data: 'data:' + type + ';base64,' + Utilities.base64Encode(bytes) };
  } catch (e) { return { ok: false, error: e.message }; }
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.state && (p.code || p.error)) {
    var who = CacheService.getScriptCache().get('oauth_' + p.state) || '';
    if (who === 'fb') return fbHandleCallback_(p);
    if (who.indexOf('tt:') === 0) return ttHandleCallback_(p, who.slice(3));
    return ytHandleCallback_(p);
  }
  if (p.api === 'connect') return json_(ytStartConnect_(p.acc));
  if (p.api === 'thumb') return json_(thumbProxy_(p.u));
  if (p.api === 'fbprobe') { try { return json_(fbProbe_(p.acc || 'fb-eloop', p.m)); } catch (e) { return json_({ ok: false, error: e.message }); } }
  var data;
  try { data = buildData_(); } catch (err) { data = { ok: false, error: String(err && err.message || err) }; }
  return json_(data);
}

/* ------------------------------------------------------------------ web API (POST from the dashboard)
 * Body: JSON sent as text/plain (no CORS preflight). Every action that changes something needs the team passcode,
 * which is set once from the dashboard's setup page and stored only as a salted hash.
 */
function doPost(e) {
  var b = {};
  try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, error: 'คำขอไม่ถูกต้อง' }); }
  try { return json_(webApi_(b)); } catch (err) { return json_({ ok: false, error: String(err && err.message || err) }); }
}

function webApi_(b) {
  if (b.api === 'setpass') return setPass_(b);
  checkPass_(b.pass);
  switch (b.api) {
    case 'check': return { ok: true };
    case 'oauth': return saveOAuth_(b);
    case 'disconnect': ytDisconnectCore_(b.acc); return { ok: true };
    case 'syncyt': return syncYtWeb_(b.acc);
    case 'upload': return uploadTikTok_(b);
    case 'import': return { ok: true, report: withLock_(importTikTok) };
    case 'target': return saveTarget_(b);
    case 'note': return saveNote_(b);
    case 'fbapp': return saveFbApp_(b);
    case 'fbconnect': return fbStartConnect_(b);
    case 'fbtoken': return fbAdoptUserToken_(String(b.token || '').trim());
    case 'fbpage': return fbPickPage_(b);
    case 'fbdisconnect': return fbDisconnect_(b.acc);
    case 'syncfb': return syncFbWeb_(b.acc);
    case 'ttapp': return saveTtApp_(b);
    case 'ttconnect': return ttStartConnect_(b.acc);
    case 'synctt': return syncTtWeb_(b.acc);
    case 'ttdisconnect': return ttDisconnect_(b.acc);
    case 'igdetect': return { ok: true, report: igDetect_() };
    case 'syncig': return syncIgWeb_(b.acc);
    case 'igdisconnect': return igDisconnect_(b.acc);
    case 'slides': return saveSlides_(b);
    case 'ytkey': return saveYtKey_(b);
    case 'ytkeyclear': return clearYtKey_();
    case 'synccomments': return { ok: true, report: syncComments_() };
    case 'idea': return saveIdea_(b);
    default: throw new Error('ไม่รู้จักคำสั่ง ' + b.api);
  }
}

function hash_(salt, pass) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + pass, Utilities.Charset.UTF_8));
}

function setPass_(b) {
  var np = String(b.newPass || '');
  if (np.length < 6) throw new Error('รหัสทีมต้องยาวอย่างน้อย 6 ตัวอักษร');
  if (PROPS.getProperty('ADMIN_HASH')) checkPass_(b.pass); // changing an existing passcode needs the old one
  var salt = Utilities.getUuid();
  PROPS.setProperties({ ADMIN_SALT: salt, ADMIN_HASH: hash_(salt, np) });
  log_('passcode', '', 'ok', 'ตั้งรหัสทีมจากหน้าเว็บ');
  return { ok: true };
}

function checkPass_(pass) {
  var h = PROPS.getProperty('ADMIN_HASH');
  if (!h) throw new Error('ยังไม่ได้ตั้งรหัสทีม ตั้งได้ที่หน้า ตั้งค่า');
  var cache = CacheService.getScriptCache(), fails = +(cache.get('pass_fail') || 0);
  if (fails >= 10) throw new Error('ใส่รหัสผิดหลายครั้ง ระบบล็อกไว้ 15 นาที');
  if (!pass || hash_(PROPS.getProperty('ADMIN_SALT'), String(pass)) !== h) {
    cache.put('pass_fail', String(fails + 1), 900);
    var err = new Error('รหัสทีมไม่ถูกต้อง'); err.badPass = true; throw err;
  }
}

/** Sheet menu: forgot the passcode. Only the sheet owner can run this. */
function resetTeamPass() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('ล้างรหัสทีม', 'ล้างแล้วตั้งรหัสใหม่ได้ที่หน้า ตั้งค่า บนเว็บแดชบอร์ด', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  PROPS.deleteProperty('ADMIN_HASH'); PROPS.deleteProperty('ADMIN_SALT');
  log_('passcode', '', 'ok', 'ล้างรหัสทีมจากชีต');
}

function saveOAuth_(b) {
  var url = String(b.redirect || '').trim(), cid = String(b.clientId || '').trim(), sec = String(b.secret || '').trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) throw new Error('ลิงก์เว็บแอปไม่ถูกต้อง');
  if (cid && !/\.apps\.googleusercontent\.com$/.test(cid)) throw new Error('Client ID ต้องลงท้ายด้วย .apps.googleusercontent.com');
  if (!cid && !PROPS.getProperty('OAUTH_CLIENT_ID')) throw new Error('ใส่ Client ID');
  if (!sec && !PROPS.getProperty('OAUTH_CLIENT_SECRET')) throw new Error('ใส่ Client secret');
  PROPS.setProperty('WEBAPP_URL', url);
  if (cid) PROPS.setProperty('OAUTH_CLIENT_ID', cid);
  if (sec) PROPS.setProperty('OAUTH_CLIENT_SECRET', sec);
  log_('settings', '', 'ok', 'บันทึก Google OAuth จากหน้าเว็บ');
  return { ok: true };
}

function syncYtWeb_(acc) {
  var ids = acc ? [acc] : ['yt-eloop', 'yt-moov'], out = [];
  ids.forEach(function (id) {
    if (!YT_NAMES[id]) throw new Error('ไม่รู้จักบัญชี ' + id);
    if (!PROPS.getProperty('YT_RT_' + id)) { out.push(YT_NAMES[id] + ': ยังไม่ได้เชื่อม'); return; }
    try { syncYouTube_(id, !PROPS.getProperty('LAST_OK_' + id)); out.push(YT_NAMES[id] + ': ดึงสำเร็จ'); } catch (e) { out.push(YT_NAMES[id] + ': ' + e.message); }
  });
  return { ok: true, report: out };
}

/** Dashboard upload: save the file into the account's Drive folder, then import right away. */
/* ------------------------------------------------------------------ monthly slides
 * The dashboard builds the deck (.pptx) from the same numbers as the monthly report and sends it here.
 * Drive converts it into a Google Slides file in the team folder. This uses only the Drive access the
 * script already has, so no new permission is needed. If Drive will not convert it, the .pptx is kept
 * as is (it still opens in Google Slides from Drive).
 */
function saveSlides_(b) {
  var name = String(b.name || 'Content OKR').replace(/[\\/]/g, '_').slice(0, 150);
  var bytes = Utilities.base64Decode(String(b.data || ''));
  if (!bytes.length) throw new Error('ไฟล์สไลด์ว่าง');
  if (bytes.length > 30 * 1024 * 1024) throw new Error('ไฟล์สไลด์ใหญ่เกิน 30 MB');
  var folder = folderProp_('SLIDES_FOLDER', 'CT Social OKR · สไลด์สรุปรายเดือน', null);
  var PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  var boundary = 'ctokr' + Date.now();
  var meta = { name: name, mimeType: 'application/vnd.google-apps.presentation', parents: [folder.getId()] };
  var payload = Utilities.newBlob('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta)
      + '\r\n--' + boundary + '\r\nContent-Type: ' + PPTX + '\r\n\r\n').getBytes()
    .concat(bytes, Utilities.newBlob('\r\n--' + boundary + '--\r\n').getBytes());
  var res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
    method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: payload,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() === 200) {
    var f = JSON.parse(res.getContentText());
    log_('slides', '', 'ok', 'สร้าง Google Slides "' + name + '"');
    return { ok: true, converted: true, name: f.name, url: f.webViewLink || ('https://docs.google.com/presentation/d/' + f.id + '/edit') };
  }
  var why = res.getContentText().slice(0, 300);
  log_('slides', '', 'warn', 'แปลงเป็น Google Slides ไม่ได้ เก็บเป็น .pptx แทน: ' + why);
  var file = folder.createFile(Utilities.newBlob(bytes, PPTX, name + '.pptx'));
  return { ok: true, converted: false, name: file.getName(), url: file.getUrl() };
}

function uploadTikTok_(b) {
  if (['tt-eloop', 'tt-moov'].indexOf(b.acc) < 0) throw new Error('เลือกบัญชี TikTok');
  var name = String(b.name || 'tiktok.csv').replace(/[\\/]/g, '_').slice(0, 200);
  if (!/\.(csv|zip)$/i.test(name)) throw new Error(name + ': รองรับเฉพาะไฟล์ .csv หรือ .zip');
  var bytes = Utilities.base64Decode(String(b.data || ''));
  if (!bytes.length) throw new Error(name + ': ไฟล์ว่าง');
  if (bytes.length > 20 * 1024 * 1024) throw new Error(name + ': ไฟล์ใหญ่เกิน 20 MB');
  var file;
  try { file = ttFolder_(b.acc).createFile(Utilities.newBlob(bytes, /\.zip$/i.test(name) ? 'application/zip' : 'text/csv', name)); }
  catch (e) { throw new Error('บันทึกไฟล์ลง Google Drive ไม่ได้: ' + e.message); }
  // import this file right away (other files in the folders are picked up by the hourly job)
  return { ok: true, report: withLock_(function () { return importTikTok([{ f: file, acc: b.acc, upd: file.getLastUpdated().toISOString() }]); }) };
}

/** Report notes typed on the dashboard (Monthly Update, Next Step, analysis fields). Empty text removes the note. */
function saveNote_(b) { return locked_(function () {
  var month = String(b.month || ''), key = String(b.key || ''), text = String(b.text == null ? '' : b.text).slice(0, 5000);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('เดือนไม่ถูกต้อง');
  if (!/^[\w.-]{1,80}$/.test(key)) throw new Error('ชื่อช่องไม่ถูกต้อง');
  var rows = readTable_('notes').filter(function (r) { return !(String(r.month) === month && r.key === key); });
  if (text.trim()) rows.push({ month: month, key: key, text: text, updated_at: now_() });
  writeTable_('notes', rows);
  return { ok: true, at: now_() };
}, 60000); }

function saveTarget_(b) { var a = arguments; return locked_(function () { return saveTargetImpl_.apply(null, a); }, 60000); }
function saveTargetImpl_(b) {
  var field = b.field === 'base' ? 'base' : 'target', year = PROPS.getProperty('YEAR') || String(new Date().getFullYear());
  var v = b.value === '' || b.value == null ? '' : Number(b.value);
  if (v !== '' && !isFinite(v)) throw new Error('ตัวเลขไม่ถูกต้อง');
  var rows = readTable_('targets'), row = rows.filter(function (r) { return String(r.year) === year && r.account === b.account && r.key === b.key; })[0];
  if (!row) { row = { year: year, account: String(b.account), key: String(b.key), label: String(b.label || b.key), target: '', base: '', note: '' }; rows.push(row); }
  row[field] = v;
  writeTable_('targets', rows);
  return { ok: true };
}

/* One writer at a time: every job reads whole tables, changes them and writes them back, so two jobs running
 * together would overwrite each other's rows. Nested calls inside a job that already holds the lock just run. */
var LOCK_HELD_ = false;
function locked_(fn, waitMs) {
  if (LOCK_HELD_) return fn();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs || 60000)) throw new Error('ระบบกำลังดึงหรือนำเข้าข้อมูลอยู่ ลองใหม่อีกครั้งในไม่กี่นาที');
  LOCK_HELD_ = true;
  try { return fn(); } finally { LOCK_HELD_ = false; lock.releaseLock(); }
}
function withLock_(fn) { return locked_(fn, 120000); }

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** Everything the dashboard needs, in one JSON object. */
function buildData_() {
  var year = PROPS.getProperty('YEAR') || String(new Date().getFullYear());
  var accounts = {};
  var acc = function (id) { return accounts[id] = accounts[id] || { monthly: {}, lastDate: null, source: null }; };
  readTable_('monthly').forEach(function (r) {
    if (String(r.month).slice(0, 4) !== year) return;
    var a = acc(r.account), mi = +String(r.month).slice(5, 7) - 1;
    (a.monthly[r.key] = a.monthly[r.key] || [null, null, null, null, null, null, null, null, null, null, null, null])[mi] = r.value === '' ? null : Number(r.value);
    a.source = r.source;
  });
  readTable_('daily').forEach(function (r) {
    if (!accounts[r.account]) return;
    if (!accounts[r.account].lastDate || r.date > accounts[r.account].lastDate) accounts[r.account].lastDate = r.date;
  });
  var clips = readTable_('clips').filter(function (r) { return String(r.posted).slice(0, 4) === year && !r.removed; }).map(function (r) {
    return { acc: r.account, id: String(r.id), title: r.title, url: r.url, posted: r.posted, views: +r.views, likes: r.likes === '' ? null : +r.likes, comments: r.comments === '' ? null : +r.comments,
      shares: r.shares === '' ? null : +r.shares, saves: r.saves === '' ? null : +r.saves, format: r.format || '', type: r.type, product: r.product, boosted: r.boosted === true || r.boosted === 'TRUE',
      thumb: r.thumb || '', duration: r.duration === '' || r.duration == null ? null : +r.duration };
  });
  var ytTop = {};
  readTable_('yt_top').forEach(function (r) {
    var t = ytTop[r.account] = ytTop[r.account] || {};
    (t[r.month] = t[r.month] || []).push({ rank: +r.rank, title: r.title, format: r.format, views: +r.views, id: r.video_id });
  });
  var ytChannel = {};
  readTable_('yt_channel').forEach(function (r) { ytChannel[r.account] = { asOf: r.as_of, title: r.channel_title, subscribers: +r.subscribers, longHours365: r.long_hours_365 === '' ? null : +r.long_hours_365, shortsViews90: r.shorts_views_90 === '' ? null : +r.shorts_views_90 }; });
  var audience = {};
  readTable_('audience').forEach(function (r) {
    var a = audience[r.account] = audience[r.account] || { asOf: r.as_of, gender: [], territory: [], activity: [] };
    if (a[r.kind]) a[r.kind].push([r.label, +r.value]);
  });
  var targets = readTable_('targets').filter(function (r) { return String(r.year) === year; }).map(function (r) {
    return { account: r.account, key: r.key, target: r.target === '' ? null : +r.target, base: r.base === '' ? null : +r.base };
  });
  var notes = {};
  readTable_('notes').forEach(function (r) { (notes[r.month] = notes[r.month] || {})[r.key] = r.text; });
  var status = {};
  ['yt-eloop', 'yt-moov'].forEach(function (id) {
    status[id] = { connected: !!PROPS.getProperty('YT_RT_' + id), channel: PROPS.getProperty('YT_TITLE_' + id) || null, followers: +PROPS.getProperty('YT_SUBS_' + id) || null, lastSync: PROPS.getProperty('LAST_OK_' + id) || null, error: PROPS.getProperty('LAST_ERR_' + id) || null };
  });
  ['tt-eloop', 'tt-moov'].forEach(function (id) {
    status[id] = { lastImport: PROPS.getProperty('LAST_OK_' + id) || null, api: !!PROPS.getProperty('TTAPI_RT_' + id), user: PROPS.getProperty('TTAPI_USER_' + id) || null,
      live: JSON.parse(PROPS.getProperty('TTAPI_LIVE_' + id) || 'null'), lastSync: PROPS.getProperty('TTAPI_OK_' + id) || null, error: PROPS.getProperty('TTAPI_ERR_' + id) || null };
  });
  status.setup = { pass: !!PROPS.getProperty('ADMIN_HASH'), oauth: !!(PROPS.getProperty('OAUTH_CLIENT_ID') && PROPS.getProperty('OAUTH_CLIENT_SECRET')), redirect: PROPS.getProperty('WEBAPP_URL') || null,
    fbDebug: Object.keys(PROPS.getProperties ? PROPS.getProperties() : {}).filter(function (k) { return k.indexOf('FB_DEBUG_') === 0; }).map(function (k) { return PROPS.getProperty(k); }),
    tt: !!(PROPS.getProperty('TTAPI_KEY') && PROPS.getProperty('TTAPI_SECRET')),
    fb: !!(PROPS.getProperty('FB_APP_ID') && PROPS.getProperty('FB_APP_SECRET')), fbConfig: !!PROPS.getProperty('FB_CONFIG_ID'),
    fbPages: PROPS.getProperty('FB_UT') ? fbTeamPages_(JSON.parse(PROPS.getProperty('FB_PAGELIST') || '[]')) : [] };
  ['ig-eloop', 'ig-moov'].forEach(function (id) {
    status[id] = { connected: !!PROPS.getProperty('IG_ID_' + id), username: PROPS.getProperty('IG_USER_' + id) || null, followers: +PROPS.getProperty('IG_FOLLOWERS_' + id) || null,
      lastSync: PROPS.getProperty('LAST_OK_' + id) || null, error: PROPS.getProperty('LAST_ERR_' + id) || null };
  });
  ['fb-eloop', 'fb-moov'].forEach(function (id) {
    status[id] = { connected: !!PROPS.getProperty('FB_PT_' + id), page: PROPS.getProperty('FB_TITLE_' + id) || null, pageId: PROPS.getProperty('FB_PAGE_' + id) || null,
      followers: +PROPS.getProperty('FB_FOLLOWERS_' + id) || null, lastSync: PROPS.getProperty('LAST_OK_' + id) || null, error: PROPS.getProperty('LAST_ERR_' + id) || null };
  });
  status.log = readTable_('sync_log').filter(function (r) { return r.status !== 'ok'; }).slice(-8).reverse().map(function (r) {
    return { time: r.time, job: r.job, account: r.account, status: r.status, message: String(r.message).slice(0, 200) };
  });
  status.files = readTable_('files').sort(function (a, b) { return a.imported_at < b.imported_at ? 1 : -1; }).slice(0, 12).map(function (r) {
    return { name: r.name, account: r.account, kind: r.kind, rows: +r.rows || 0, at: r.imported_at, status: r.status, message: r.message };
  });
  var intel;
  try { intel = intelData_(); } catch (e) { intel = { ok: false, error: String(e && e.message || e) }; } // never blocks the rest of the data
  return { ok: true, year: +year, generatedAt: now_(), accounts: accounts, clips: clips, ytTop: ytTop, ytChannel: ytChannel, audience: audience, targets: targets, notes: notes, status: status, intel: intel };
}

/* ------------------------------------------------------------------ jobs */

function dailySync() {
  var errors = [];
  ['yt-eloop', 'yt-moov'].forEach(function (id) {
    if (!PROPS.getProperty('YT_RT_' + id)) return;
    try { syncYouTube_(id, false); } catch (e) { errors.push(YT_NAMES[id] + ': ' + e.message); }
  });
  var fbUpgrade = [];
  try { fbUpgrade = fbQueueUpgrade_(); } catch (e) { /* queue later */ }
  ['fb-eloop', 'fb-moov'].forEach(function (id) {
    if (!PROPS.getProperty('FB_PT_' + id) || fbUpgrade.indexOf(id) >= 0) return; // whole-year re-pull runs in the background
    try { syncFacebook_(id, false); } catch (e) { errors.push(FB_NAMES[id] + ': ' + e.message); }
  });
  ['ig-eloop', 'ig-moov'].forEach(function (id) {
    if (!PROPS.getProperty('IG_ID_' + id)) return;
    try { syncInstagram_(id, false); } catch (e) { errors.push(IG_NAMES[id] + ': ' + e.message); }
  });
  try { importTikTok(); } catch (e) { errors.push('TikTok: ' + e.message); }
  try { intelDaily_(); } catch (e) { log_('intel', '', 'error', e.message); } // clip snapshots + comments
  if (errors.length) notify_('SOCIAL ONE: ดึงข้อมูลไม่สำเร็จ', errors.join('\n'));
}

function syncYouTubeNow() {
  var done = [];
  ['yt-eloop', 'yt-moov'].forEach(function (id) {
    if (!PROPS.getProperty('YT_RT_' + id)) { done.push(YT_NAMES[id] + ': ยังไม่ได้เชื่อม'); return; }
    try { syncYouTube_(id, !PROPS.getProperty('LAST_OK_' + id)); done.push(YT_NAMES[id] + ': สำเร็จ'); } catch (e) { done.push(YT_NAMES[id] + ': ' + e.message); }
  });
  SpreadsheetApp.getUi().alert(done.join('\n'));
}

function importTikTokNow() {
  var r = importTikTok();
  SpreadsheetApp.getUi().alert(r.length ? r.join('\n') : 'ไม่มีไฟล์ใหม่ในโฟลเดอร์ TikTok');
}

function ttFolder_(acc) {
  var root = folderProp_('TT_FOLDER_ROOT', 'CT Social OKR · ไฟล์ TikTok', null);
  return folderProp_('TT_FOLDER_' + acc, acc === 'tt-eloop' ? 'TikTok Eloop' : 'TikTok Moov', root);
}

/** Read new or changed files in the TikTok folders (or just `only`), upsert rows, recompute monthly totals. */
function importTikTok(only) {
  var a = arguments;
  if (!Array.isArray(only)) try { fbQueueUpgrade_(); } catch (e) { log_('facebook', '', 'warn', 'ตั้งคิวดึงข้อมูลทั้งปีไม่ได้: ' + e.message); }
  var out = locked_(function () { return importTikTokImpl_.apply(null, a); }, 240000);
  // hourly trigger: catch up on today's clip snapshots and comments if the morning sync ran out of time
  if (only && only.triggerUid) try { intelDaily_(); } catch (e) { log_('intel', '', 'error', e.message); }
  return out;
}
function importTikTokImpl_(only) {
  var known = {};
  readTable_('files').forEach(function (r) { known[r.file_id] = r; });
  var queue = Array.isArray(only) ? only : [];
  // once: video exports imported before files could hide clips are read again
  var recheck = !PROPS.getProperty('TT_FILE_TRUTH_V1'), videoFiles = {};
  if (recheck) readTable_('files').forEach(function (r) { if (r.kind === 'videos') videoFiles[r.file_id] = true; });
  // once: replay every overview file oldest → newest so each day ends with the business-account numbers when there are any
  var replay = !PROPS.getProperty('TT_OVERVIEW_BIZ_V1');
  if (replay) { recheck = true; readTable_('files').forEach(function (r) { if (r.kind === 'overview') videoFiles[r.file_id] = true; }); }
  if (!Array.isArray(only)) ['tt-eloop', 'tt-moov'].forEach(function (acc) {
    try {
      var it = ttFolder_(acc).getFiles();
      while (it.hasNext()) {
        var f = it.next(), upd = f.getLastUpdated().toISOString();
        if (known[f.getId()] && known[f.getId()].file_updated === upd && !videoFiles[f.getId()]) continue;
        queue.push({ f: f, acc: acc, upd: upd });
      }
    } catch (e) { log_('tiktok', acc, 'warn', 'เปิดโฟลเดอร์ TikTok ใน Drive ไม่ได้: ' + e.message); }
  });
  if (recheck && !Array.isArray(only)) { PROPS.setProperty('TT_FILE_TRUTH_V1', now_()); PROPS.setProperty('TT_OVERVIEW_BIZ_V1', now_()); }
  if (!queue.length) return [];
  queue.sort(function (a, b) { return a.upd < b.upd ? -1 : 1; }); // newest file wins

  var daily = readTable_('daily'), clips = readTable_('clips'), audience = readTable_('audience');
  var dIdx = index_(daily, ['date', 'account']), cIdx = index_(clips, ['account', 'id']);
  var touched = {}, report = [], fileRows = readTable_('files');

  queue.forEach(function (q) {
    var parts = [], name = q.f.getName();
    try {
      var blob = q.f.getBlob();
      if (/\.zip$/i.test(name) || blob.getContentType() === 'application/zip') {
        Utilities.unzip(blob).forEach(function (b) { if (/\.csv$/i.test(b.getName())) parts.push({ name: name + '/' + b.getName(), text: b.getDataAsString('UTF-8') }); });
      } else if (/\.csv$/i.test(name)) parts.push({ name: name, text: blob.getDataAsString('UTF-8') });
      else throw new Error('รองรับเฉพาะไฟล์ .csv หรือ .zip');
    } catch (e) { fileRows = upsertFile_(fileRows, q, '', '', 0, 'error', e.message); report.push(name + ': ' + e.message); return; }

    parts.forEach(function (p) {
      var r = ttParseFile(p.text, { name: p.name, fileDate: q.f.getDateCreated(), account: q.acc });
      var acc = r.account || q.acc, n = 0, ts = now_();
      // The business-account export ("ภาพรวม", with การเติบโตสุทธิ) holds the numbers TikTok Studio shows, so it wins a day;
      // the standard Overview export only fills days without one. Within the same kind the newest file wins.
      var biz = !!r.weak;
      r.daily.forEach(function (d) {
        var key = d.date + '|' + acc, row = dIdx[key];
        if (!row) { row = { date: d.date, account: acc }; daily.push(row); dIdx[key] = row; }
        var keep = !biz && row.file_kind === 'business';
        Object.keys(d).forEach(function (k) {
          if (k === 'date' || d[k] == null) return;
          // "การเติบโตสุทธิ" from TikTok Studio's overview is the team's Net Follower: keep it in its own column
          if (biz && k === 'net_followers') row.net_growth = d[k];
          if (keep && row[k] !== '' && row[k] != null) return;
          row[k] = d[k];
        });
        if (biz) row.file_kind = 'business'; else if (!keep) row.file_kind = 'standard';
        row.source = 'tiktok-file'; row.updated_at = ts; n++;
      });
      r.clips.forEach(function (c) {
        var key = acc + '|' + c.id, row = cIdx[key];
        if (!row) { row = { account: acc, id: c.id, type: c.type, product: '', boosted: false }; clips.push(row); cIdx[key] = row; }
        ['title', 'url', 'posted', 'saves'].forEach(function (k) { row[k] = c[k]; });
        ['views', 'likes', 'comments', 'shares'].forEach(function (k) { row[k] = Math.max(Number(row[k]) || 0, Number(c[k]) || 0); }); // the API may already have newer counts
        if (!row.type) row.type = c.type; // keep the team's own label
        row.source = 'tiktok-file'; row.updated_at = ts; row.format = row.format || 'วิดีโอ'; n++;
      });
      var range = (p.name.match(/(\d{4})_(\d{2})_(\d{2})\s*-\s*(\d{4})_(\d{2})_(\d{2})/) || []);
      if (r.kind === 'videos' && acc && r.clips.length && range.length) {
        var from = range[1] + '-' + range[2] + '-' + range[3], to = range[4] + '-' + range[5] + '-' + range[6], inFile = {};
        r.clips.forEach(function (c) { inFile[String(c.id)] = true; });
        markRemoved_(clips, acc, inFile, function (c) { var d = String(c.posted).slice(0, 10); return d >= from && d <= to; }, ts, 'tiktok', 'file');
      }
      if (r.audience.length) {
        var kind = r.audience[0].kind, asOf = Utilities.formatDate(q.f.getDateCreated(), TZ, 'yyyy-MM-dd');
        audience = audience.filter(function (a) { return !(a.account === acc && a.kind === kind); })
          .concat(r.audience.map(function (a) { return { account: acc, as_of: asOf, kind: a.kind, label: a.label, value: a.value }; }));
        n += r.audience.length;
      }
      if (r.kind && acc) touched[acc] = true;
      fileRows = upsertFile_(fileRows, q, acc, r.kind || '', n, r.kind ? 'ok' : 'skip', r.warnings.join(' / '));
      report.push(p.name + ': ' + (r.kind ? (n + ' แถว') : 'ข้าม') + (r.warnings.length ? ' (' + r.warnings.join(' / ') + ')' : ''));
    });
  });

  writeTable_('daily', daily);
  writeTable_('clips', clips);
  writeTable_('audience', audience);
  writeTable_('files', fileRows);
  Object.keys(touched).forEach(function (acc) {
    replaceMonthly_(acc, 'tiktok-file', tiktokMonthly_(acc, daily, clips));
    PROPS.setProperty('LAST_OK_' + acc, now_());
    log_('tiktok', acc, 'ok', 'นำเข้าไฟล์แล้ว');
  });
  return report;
}

function upsertFile_(rows, q, acc, kind, n, status, msg) {
  rows = rows.filter(function (r) { return !(r.file_id === q.f.getId() && r.kind === kind); });
  rows.push({ file_id: q.f.getId(), name: q.f.getName(), account: acc, kind: kind, rows: n, file_updated: q.upd, imported_at: now_(), status: status, message: msg });
  return rows;
}

/** Monthly totals for one TikTok account: sums of daily rows, ER, and clip count. */
function tiktokMonthly_(acc, daily, clips) {
  var year = PROPS.getProperty('YEAR'), out = [];
  for (var m = 1; m <= 12; m++) {
    var ym = year + '-' + (m < 10 ? '0' : '') + m;
    // only days that came from a file (follower-only snapshots from the TikTok API have no views)
    var rows = daily.filter(function (r) { return r.account === acc && String(r.date).slice(0, 7) === ym && r.views !== '' && r.views != null; });
    var cl = clips.filter(function (c) { return c.account === acc && String(c.posted).slice(0, 7) === ym && !c.removed; });
    if (rows.length) {
      var s = function (k) { return rows.reduce(function (t, r) { return t + (Number(r[k]) || 0); }, 0); };
      // Net Follower: "การเติบโตสุทธิ" (overview) per day; days without it use the FollowerHistory change
      var netOf = function (r) { return r.net_growth !== '' && r.net_growth != null ? Number(r.net_growth) : (r.net_followers !== '' && r.net_followers != null ? Number(r.net_followers) : null); };
      var hasNet = rows.some(function (r) { return netOf(r) != null; });
      var hasPv = rows.some(function (r) { return r.pv !== '' && r.pv != null; });
      var v = s('views');
      out.push([ym, 'views', v], [ym, 'likes', s('likes')], [ym, 'comments', s('comments')], [ym, 'shares', s('shares')]);
      if (hasPv) out.push([ym, 'pv', s('pv')]);
      if (hasNet) out.push([ym, 'nf', rows.reduce(function (t, r) { return t + (netOf(r) || 0); }, 0)]);
      if (v) out.push([ym, 'er', Math.round((s('likes') + s('comments') + s('shares')) / v * 10000) / 100]);
    }
    if (cl.length) out.push([ym, 'output', cl.length]);
  }
  return out;
}

function replaceMonthly_(acc, source, rows) {
  var ts = now_();
  var all = readTable_('monthly').filter(function (r) { return !(r.account === acc && r.source === source); });
  rows.forEach(function (r) { all.push({ month: r[0], account: acc, key: r[1], value: r[2], source: source, updated_at: ts }); });
  all.sort(function (a, b) { return (a.account + a.month + a.key) < (b.account + b.month + b.key) ? -1 : 1; });
  writeTable_('monthly', all);
}

/* ------------------------------------------------------------------ status */

function showStatus() {
  var lines = [];
  lines.push('ลิงก์เว็บแอป: ' + (PROPS.getProperty('WEBAPP_URL') || 'ยังไม่ได้ตั้ง'));
  ['yt-eloop', 'yt-moov'].forEach(function (id) {
    lines.push(YT_NAMES[id] + ': ' + (PROPS.getProperty('YT_RT_' + id) ? 'เชื่อมแล้ว (' + (PROPS.getProperty('YT_TITLE_' + id) || '') + ')' : 'ยังไม่ได้เชื่อม') +
      (PROPS.getProperty('LAST_OK_' + id) ? ' · ดึงล่าสุด ' + PROPS.getProperty('LAST_OK_' + id) : '') +
      (PROPS.getProperty('LAST_ERR_' + id) ? ' · ผิดพลาด: ' + PROPS.getProperty('LAST_ERR_' + id) : ''));
  });
  ['tt-eloop', 'tt-moov'].forEach(function (id) {
    var url = ''; try { url = ttFolder_(id).getUrl(); } catch (e) { url = 'เปิดไม่ได้: ' + e.message; }
    lines.push((id === 'tt-eloop' ? 'TikTok Eloop' : 'TikTok Moov') + ': นำเข้าล่าสุด ' + (PROPS.getProperty('LAST_OK_' + id) || '–') + '\n  โฟลเดอร์ ' + url);
  });
  SpreadsheetApp.getUi().alert('สถานะ SOCIAL ONE', lines.join('\n\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}

/* ------------------------------------------------------------------ sheet helpers */

function ss_() {
  var id = PROPS.getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
}

function sh_(name) {
  var ss = ss_(), s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    var h = TABS[name];
    s.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    s.setFrozenRows(1);
    h.forEach(function (k, i) { if (TEXT_COLS.indexOf(k) >= 0) s.getRange(1, i + 1, s.getMaxRows(), 1).setNumberFormat('@'); });
  }
  return s;
}

function readTable_(name) {
  var s = sh_(name), last = s.getLastRow(), h = TABS[name];
  if (last < 2) return [];
  return s.getRange(2, 1, last - 1, h.length).getValues().filter(function (r) { return r.join('') !== ''; }).map(function (r) {
    var o = {};
    h.forEach(function (k, i) { var v = r[i]; o[k] = v instanceof Date ? Utilities.formatDate(v, TZ, k === 'month' ? 'yyyy-MM' : ['time', 'updated_at', 'imported_at', 'posted'].indexOf(k) >= 0 ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd') : v; });
    return o;
  });
}

function writeTable_(name, objs) {
  var s = sh_(name), h = TABS[name], last = s.getLastRow();
  s.getRange(1, 1, 1, h.length).setValues([h]);
  if (last > 1) s.getRange(2, 1, last - 1, h.length).clearContent();
  if (!objs.length) return;
  if (s.getMaxRows() < objs.length + 1) s.insertRowsAfter(s.getMaxRows(), objs.length + 1 - s.getMaxRows());
  h.forEach(function (k, i) { if (TEXT_COLS.indexOf(k) >= 0) s.getRange(2, i + 1, objs.length, 1).setNumberFormat('@'); });
  s.getRange(2, 1, objs.length, h.length).setValues(objs.map(function (o) {
    return h.map(function (k) { var v = o[k]; return v == null ? '' : (TEXT_COLS.indexOf(k) >= 0 ? String(v) : v); });
  }));
}

/**
 * Clips deleted (or hidden) on the platform stay in the sheet but get a `removed` time, so the site, the slides and the
 * clip counts stop using them. Only called after a complete listing of the account for the window; a clip that shows up
 * again is restored. An empty listing while the sheet has clips is treated as a platform glitch and changes nothing.
 */
/** A deleted clip keeps only what stops it coming back (account, id, posting date, removed); its title, link, cover and counts go. */
function dropClipData_(c) {
  ['title', 'url', 'thumb', 'product'].forEach(function (k) { c[k] = ''; });
  ['views', 'likes', 'comments', 'shares', 'saves', 'duration'].forEach(function (k) { c[k] = ''; });
}

function markRemoved_(clips, acc, seen, inWindow, ts, job, by) {
  // by 'file': a TikTok Studio video export is the team's own list for its date range, so a clip it leaves out
  // stays hidden even while the API still lists it; only a later file brings it back
  by = by || 'api';
  var active = clips.filter(function (c) { return c.account === acc && inWindow(c) && !c.removed; });
  if (!Object.keys(seen).length && active.length) { log_(job, acc, 'warn', 'ไม่ได้ซ่อนคลิปที่หายไป เพราะแพลตฟอร์มส่งรายการว่างมา'); return 0; }
  var n = 0;
  active.forEach(function (c) { if (!seen[String(c.id)]) { c.removed = (by === 'file' ? 'file ' : '') + ts; dropClipData_(c); n++; } });
  clips.forEach(function (c) {
    if (c.account !== acc || !c.removed || !seen[String(c.id)]) return;
    if (by === 'file' || String(c.removed).indexOf('file') !== 0) c.removed = '';
  });
  if (n) log_(job, acc, 'ok', (by === 'file' ? 'ซ่อนคลิปที่ไม่อยู่ในไฟล์วิดีโอ TikTok Studio ' : 'ซ่อนคลิปที่ลบหรือไม่แสดงบนแพลตฟอร์มแล้ว ') + n + ' คลิป');
  return n;
}

function index_(rows, keys) {
  var m = {};
  rows.forEach(function (r) { m[keys.map(function (k) { return String(r[k]); }).join('|')] = r; });
  return m;
}

function log_(job, acc, status, msg) {
  var s = sh_('sync_log');
  s.appendRow([now_(), job, acc, status, String(msg).slice(0, 500)]);
  if (s.getLastRow() > 2000) s.deleteRows(2, s.getLastRow() - 2000);
}

function notify_(subject, body) {
  var to = PROPS.getProperty('ALERT_EMAILS') || Session.getEffectiveUser().getEmail();
  if (to) MailApp.sendEmail(to, subject, body + '\n\nดูสถานะได้ที่หน้า ตั้งค่า: ' + SITE_URL);
}

function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
function esc_(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

/* ================================================================== Facebook Pages
 * One Facebook login (a person who is admin of both the Meta app and the Pages) gives a long-lived user token;
 * from it the script takes a never-expiring Page token for each Page and pulls Page insights + Reels every morning.
 * Needs (set from the dashboard): Meta App ID + App secret, and the web app /exec URL as a Valid OAuth Redirect URI.
 */
var FB_V = 'v23.0';
var FB_NAMES = { 'fb-eloop': 'Facebook Eloop', 'fb-moov': 'Facebook Moov' };
var FB_GUESS = { 'fb-eloop': /eloop|orsen/i, 'fb-moov': /moov/i };
// Only the team's own Pages are kept and shown; other Pages of the person who logs in stay private
var FB_TEAM_PAGE = /eloop|orsen|moov/i;
function fbTeamPages_(list) {
  var keep = [PROPS.getProperty('FB_PAGE_fb-eloop'), PROPS.getProperty('FB_PAGE_fb-moov')];
  return (list || []).filter(function (pg) { return FB_TEAM_PAGE.test(pg.name || '') || keep.indexOf(pg.id) >= 0; });
}
var FB_SCOPES = 'pages_show_list,pages_read_engagement,read_insights';
// Daily Page metrics, each with fallbacks in case Meta renames or retires one
var FB_METRICS = [
  { key: 'views', names: ['page_media_view', 'page_impressions'], organic: true },   // team KPI = "From organic" in Business Suite
  { key: 'watch_ms', names: ['page_video_view_time'], organic: true },
  { key: 'follows', names: ['page_daily_follows_unique', 'page_fan_adds_unique'] },
  { key: 'unfollows', names: ['page_daily_unfollows_unique', 'page_fan_removes_unique'] },
  { key: 'eng', names: ['page_post_engagements'] }, // includes clicks; kept for reference only
];
var FB_FMT = '10'; // 10: interactions include ad-only posts; 9: Reels use Business Suite Views (organic, from their post), plays kept; 8: post views are organic only (total in views_total); 7: post views in smaller batches, stale Reel copies dropped; 6: a Reel's twin video post is not counted twice; 5: every post format, not only Reels // bump when the way numbers are counted changes: next sync re-pulls the whole year
var FB_REEL_VIEW_METRICS = ['blue_reels_play_count', 'fb_reels_total_plays', 'total_video_views'];

function fbGraph_(path, params, token) {
  var p = {};
  Object.keys(params || {}).forEach(function (k) { p[k] = params[k]; });
  if (token) p.access_token = token;
  var res = UrlFetchApp.fetch('https://graph.facebook.com/' + FB_V + '/' + path + '?' + qs_(p), { muteHttpExceptions: true });
  var body = {};
  try { body = JSON.parse(res.getContentText() || '{}'); } catch (e) { /* not JSON */ }
  if (res.getResponseCode() >= 400 || body.error) {
    var err = new Error('Facebook: ' + ((body.error && body.error.message) || ('HTTP ' + res.getResponseCode())));
    err.fbCode = body.error && body.error.code;
    throw err;
  }
  return body;
}

function saveFbApp_(b) {
  var id = String(b.appId || '').trim(), sec = String(b.secret || '').trim(), cfg = String(b.configId || '').trim();
  var url = String(b.redirect || '').trim();
  if (id && !/^\d{5,20}$/.test(id)) throw new Error('App ID ต้องเป็นตัวเลข');
  if (cfg && !/^\d{5,20}$/.test(cfg)) throw new Error('Configuration ID ต้องเป็นตัวเลข');
  if (!id && !PROPS.getProperty('FB_APP_ID')) throw new Error('ใส่ App ID');
  if (!sec && !PROPS.getProperty('FB_APP_SECRET')) throw new Error('ใส่ App secret');
  if (/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) PROPS.setProperty('WEBAPP_URL', url);
  if (id) PROPS.setProperty('FB_APP_ID', id);
  if (sec) PROPS.setProperty('FB_APP_SECRET', sec);
  if (b.configId !== undefined) { if (cfg) PROPS.setProperty('FB_CONFIG_ID', cfg); else PROPS.deleteProperty('FB_CONFIG_ID'); }
  log_('settings', '', 'ok', 'บันทึกกุญแจ Facebook จากหน้าเว็บ');
  return { ok: true };
}

/** Facebook login URL (the dashboard redirects the browser there). */
function fbStartConnect_(b) {
  var id = PROPS.getProperty('FB_APP_ID'), redirect = PROPS.getProperty('WEBAPP_URL');
  if (!id || !PROPS.getProperty('FB_APP_SECRET')) throw new Error('ยังไม่ได้ใส่กุญแจ Facebook (App ID และ App secret)');
  if (!redirect) throw new Error('ระบบยังไม่รู้ลิงก์เว็บแอป กด บันทึกกุญแจ Facebook อีกครั้ง');
  var state = Utilities.getUuid();
  CacheService.getScriptCache().put('oauth_' + state, 'fb', 3600);
  // auth_type=rerequest: Facebook shows the Page picker again instead of reusing the first choice
  var q = { client_id: id, redirect_uri: redirect, state: state, response_type: 'code', auth_type: 'rerequest' };
  var cfg = PROPS.getProperty('FB_CONFIG_ID');
  if (cfg) q.config_id = cfg; else q.scope = FB_SCOPES + (b && b.business ? ',business_management' : '') + (b && b.ig ? ',' + IG_SCOPES : ''); // Business pages / Instagram
  return { ok: true, url: 'https://www.facebook.com/' + FB_V + '/dialog/oauth?' + qs_(q) };
}

/** Facebook redirects back to the web app with ?code=...&state=... */
function fbHandleCallback_(p) {
  var page = function (ok, msg) {
    return HtmlService.createHtmlOutput('<div style="font:16px/1.6 \'IBM Plex Sans Thai\',Arial,sans-serif;max-width:520px;margin:48px auto;padding:0 16px">' +
      '<h2 style="margin:0 0 8px">' + (ok ? 'เชื่อม Facebook สำเร็จ' : 'เชื่อม Facebook ไม่สำเร็จ') + '</h2><p>' + msg + '</p>' +
      '<p><a href="' + SITE_URL + '" target="_top" style="display:inline-block;padding:9px 16px;border-radius:8px;background:#5b5bd6;color:#fff;text-decoration:none;font-weight:600">กลับไปหน้าแดชบอร์ด</a></p></div>').setTitle('เชื่อม Facebook');
  };
  CacheService.getScriptCache().remove('oauth_' + p.state);
  if (p.error) return page(false, 'Facebook แจ้งว่า: ' + esc_(p.error_description || p.error) + ' (ถ้ากดยกเลิกไป ให้เริ่มใหม่แล้วกดดำเนินการต่อ)');
  try {
    var tok = fbGraph_('oauth/access_token', { client_id: PROPS.getProperty('FB_APP_ID'), client_secret: PROPS.getProperty('FB_APP_SECRET'),
      redirect_uri: PROPS.getProperty('WEBAPP_URL'), code: p.code });
    var r = fbAdoptUserToken_(tok.access_token);
    return page(true, r.message);
  } catch (e) {
    log_('facebook-connect', '', 'error', e.message);
    return page(false, esc_(e.message));
  }
}

/** From a user token (any lifetime): store a long-lived one, list the Pages, auto-pick Eloop and Moov. */
function fbAdoptUserToken_(token) {
  if (!token) throw new Error('ไม่ได้รับ token จาก Facebook');
  var id = PROPS.getProperty('FB_APP_ID'), sec = PROPS.getProperty('FB_APP_SECRET');
  if (!id || !sec) throw new Error('ยังไม่ได้ใส่กุญแจ Facebook (App ID และ App secret)');
  var ut = token;
  try { ut = fbGraph_('oauth/access_token', { grant_type: 'fb_exchange_token', client_id: id, client_secret: sec, fb_exchange_token: token }).access_token || token; }
  catch (e) { throw new Error('แลก token แบบใช้ได้นานไม่สำเร็จ (' + e.message + ') ตรวจว่า token มาจากแอปเดียวกับ App ID ที่ใส่ไว้'); }
  var pages = [], r = fbGraph_('me/accounts', { fields: 'id,name,access_token', limit: 100 }, ut);
  for (var guard = 0; guard < 10; guard++) {
    pages = pages.concat(r.data || []);
    if (!(r.paging && r.paging.next)) break;
    r = JSON.parse(UrlFetchApp.fetch(r.paging.next, { muteHttpExceptions: true }).getContentText() || '{}');
  }
  // Pages the person reaches through a Business portfolio (needs business_management; ignored when not granted)
  try {
    var biz = fbGraph_('me/businesses', { fields: 'id,name,owned_pages.limit(100){id,name,access_token},client_pages.limit(100){id,name,access_token}', limit: 50 }, ut);
    (biz.data || []).forEach(function (bz) {
      ['owned_pages', 'client_pages'].forEach(function (k) {
        ((bz[k] && bz[k].data) || []).forEach(function (pg) {
          if (pg.access_token && !pages.some(function (x) { return x.id === pg.id; })) pages.push(pg);
        });
      });
    });
  } catch (e) { /* no business_management permission */ }
  if (!pages.length) throw new Error('บัญชี Facebook นี้ไม่เห็นเพจไหนเลย ตรวจว่าเป็นแอดมินเพจ และตอนกดอนุญาตได้ติ๊กเลือกเพจ Eloop กับ Moov');
  PROPS.setProperty('FB_UT', ut);
  var list = JSON.parse(PROPS.getProperty('FB_PAGELIST') || '[]'), seen = {};
  list.concat(pages.map(function (pg) { return { id: pg.id, name: pg.name }; })).forEach(function (pg) { seen[pg.id] = pg; });
  PROPS.setProperty('FB_PAGELIST', JSON.stringify(fbTeamPages_(Object.keys(seen).map(function (k) { return seen[k]; }))));
  var done = [], todo = [];
  Object.keys(FB_NAMES).forEach(function (acc) {
    var locked = PROPS.getProperty('FB_PAGE_' + acc), pick = null;
    if (locked) {
      pick = pages.filter(function (pg) { return pg.id === locked; })[0];
      if (!pick) { done.push(FB_NAMES[acc] + ' = เพจ "' + esc_(PROPS.getProperty('FB_TITLE_' + acc) || '') + '" (เชื่อมไว้แล้วจากบัญชีก่อนหน้า)'); return; }
    } else { var m = pages.filter(function (pg) { return FB_GUESS[acc].test(pg.name); }); if (m.length === 1) pick = m[0]; }
    if (pick) { fbSetPage_(acc, pick); done.push(FB_NAMES[acc] + ' = เพจ "' + esc_(pick.name) + '"'); } else todo.push(FB_NAMES[acc]);
  });
  try { var igr = igDetect_(); if (igr.length) done.push(igr.map(esc_).join('<br>')); } catch (e) { /* Instagram is optional */ }
  log_('facebook-connect', '', 'ok', 'เห็นเพจของทีม ' + fbTeamPages_(pages).length + ' เพจ · ' + done.join(', '));
  return { ok: true, pages: pages.length, message: (done.length ? done.join('<br>') + '<br>ระบบกำลังดึงข้อมูลย้อนหลังตั้งแต่ต้นปี ใช้เวลาไม่กี่นาที' : '') +
    (todo.length ? (done.length ? '<br><br>' : '') + 'ยังต้องเลือกเพจให้ ' + todo.join(' และ ') + ' ที่หน้าตั้งค่าในแดชบอร์ด' : '') };
}

function fbSetPage_(acc, pg) {
  if (!FB_NAMES[acc]) throw new Error('ไม่รู้จักบัญชี ' + acc);
  var other = acc === 'fb-eloop' ? 'fb-moov' : 'fb-eloop';
  if (PROPS.getProperty('FB_PAGE_' + other) === pg.id) throw new Error('เพจ "' + pg.name + '" เลือกไว้เป็น ' + FB_NAMES[other] + ' แล้ว');
  var o = {}; o['FB_PAGE_' + acc] = pg.id; o['FB_PT_' + acc] = pg.access_token; o['FB_TITLE_' + acc] = pg.name;
  PROPS.setProperties(o);
  PROPS.deleteProperty('LAST_ERR_' + acc);
  var pending = JSON.parse(PROPS.getProperty('FB_BACKFILL') || '[]');
  if (pending.indexOf(acc) < 0) pending.push(acc);
  PROPS.setProperty('FB_BACKFILL', JSON.stringify(pending));
  ScriptApp.newTrigger('fbBackfillPending').timeBased().after(10 * 1000).create();
}

/** Dashboard: choose which Page is Eloop / Moov (from the Pages the login could see). */
function fbPickPage_(b) {
  var ut = PROPS.getProperty('FB_UT');
  if (!ut) throw new Error('ยังไม่ได้เชื่อม Facebook');
  if (!FB_NAMES[b.acc]) throw new Error('ไม่รู้จักบัญชี ' + b.acc);
  var other = b.acc === 'fb-eloop' ? 'fb-moov' : 'fb-eloop';
  if (PROPS.getProperty('FB_PAGE_' + other) === String(b.pageId)) throw new Error('เพจนี้เลือกไว้เป็น ' + FB_NAMES[other] + ' แล้ว');
  var pg = fbGraph_(String(b.pageId), { fields: 'id,name,access_token' }, ut);
  if (!pg.access_token) throw new Error('ไม่ได้รับสิทธิ์ของเพจนี้ ตรวจว่าเป็นแอดมินเพจ');
  fbSetPage_(b.acc, pg);
  log_('facebook-connect', b.acc, 'ok', 'เลือกเพจ ' + pg.name);
  return { ok: true };
}

function fbDisconnect_(acc) {
  if (!FB_NAMES[acc]) throw new Error('ไม่รู้จักบัญชี ' + acc);
  var title = PROPS.getProperty('FB_TITLE_' + acc) || '';
  ['FB_PAGE_', 'FB_PT_', 'FB_TITLE_', 'FB_FOLLOWERS_', 'LAST_OK_', 'LAST_ERR_'].forEach(function (k) { PROPS.deleteProperty(k + acc); });
  if (!PROPS.getProperty('FB_PAGE_fb-eloop') && !PROPS.getProperty('FB_PAGE_fb-moov')) { PROPS.deleteProperty('FB_UT'); PROPS.deleteProperty('FB_PAGELIST'); }
  log_('facebook-connect', acc, 'ok', 'ยกเลิกการเชื่อม (เดิม: ' + title + ')');
  return { ok: true };
}

function fbBackfillPending() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'fbBackfillPending') ScriptApp.deleteTrigger(t); });
  var pending = JSON.parse(PROPS.getProperty('FB_BACKFILL') || '[]');
  // one Page per run: a whole year of one Page already takes most of the 6 minutes Google allows
  var rest = pending.slice(1);
  if (rest.length) { PROPS.setProperty('FB_BACKFILL', JSON.stringify(rest)); ScriptApp.newTrigger('fbBackfillPending').timeBased().after(10 * 60 * 1000).create(); }
  else PROPS.deleteProperty('FB_BACKFILL');
  pending.slice(0, 1).forEach(function (acc) {
    try { syncFacebook_(acc, true); } catch (e) {
      PROPS.setProperty('LAST_ERR_' + acc, 'ดึงข้อมูลทั้งปีไม่สำเร็จ: ' + e.message);
      log_('facebook', acc, 'error', 'ดึงข้อมูลทั้งปีไม่สำเร็จ: ' + e.message);
      if (!/จำกัดการดึง/.test(e.message)) notify_('SOCIAL ONE: ดึงข้อมูลย้อนหลัง ' + FB_NAMES[acc] + ' ไม่สำเร็จ', e.message); // a rate-limit pause retries on its own
    }
  });
}

/** A whole-year re-pull (after FB_FMT changes) is too long for a web request: run it in the background instead.
 *  Returns the accounts it queued. Also called by the hourly job, so the upgrade happens without anyone pressing a button. */
function fbQueueUpgrade_(ids) {
  var pending = JSON.parse(PROPS.getProperty('FB_BACKFILL') || '[]'), queued = [];
  (ids || Object.keys(FB_NAMES)).forEach(function (id) {
    if (!PROPS.getProperty('FB_PT_' + id) || PROPS.getProperty('FB_FMT_' + id) === FB_FMT) return;
    queued.push(id);
    if (pending.indexOf(id) < 0) pending.push(id);
  });
  if (!queued.length) return queued;
  PROPS.setProperty('FB_BACKFILL', JSON.stringify(pending));
  if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'fbBackfillPending'; }))
    ScriptApp.newTrigger('fbBackfillPending').timeBased().after(10 * 1000).create();
  return queued;
}

function syncFbWeb_(acc) {
  var ids = acc ? [acc] : Object.keys(FB_NAMES), out = [];
  var queued = fbQueueUpgrade_(ids.filter(function (id) { return FB_NAMES[id]; }));
  ids.forEach(function (id) {
    if (!FB_NAMES[id]) throw new Error('ไม่รู้จักบัญชี ' + id);
    if (!PROPS.getProperty('FB_PT_' + id)) { out.push(FB_NAMES[id] + ': ยังไม่ได้เชื่อม'); return; }
    if (queued.indexOf(id) >= 0) { out.push(FB_NAMES[id] + ': กำลังดึงข้อมูลทั้งปีใหม่อยู่เบื้องหลัง เสร็จในไม่กี่นาที แล้วกด Refresh Data'); return; }
    try { syncFacebook_(id, !PROPS.getProperty('LAST_OK_' + id)); out.push(FB_NAMES[id] + ': ดึงสำเร็จ'); } catch (e) { out.push(FB_NAMES[id] + ': ' + e.message); }
  });
  return { ok: true, report: out };
}

/** Day-by-day values of one Page metric. Insights allow at most ~90 days per call.
 * With `organic`, asks Meta to split by is_from_ads and returns { total, organic } (organic is null if Meta gave no split). */
function fbInsights_(pid, pt, metric, start, end, organic) {
  var total = {}, org = organic ? {} : null, gotSplit = false, s = new Date(start.getTime());
  var extra = organic ? { breakdown: 'is_from_ads' } : {};
  while (s <= end) {
    var e = new Date(Math.min(end.getTime(), s.getTime() + 89 * 86400000));
    var q = { metric: metric, period: 'day', since: ymd_(s), until: ymd_(new Date(e.getTime() + 86400000)) };
    Object.keys(extra).forEach(function (k) { q[k] = extra[k]; });
    var r;
    try { r = fbGraph_(pid + '/insights', q, pt); }
    catch (err) {
      if (!organic || err.fbCode === 190 || !extra.breakdown) throw err;
      extra = {}; continue; // this metric does not take a breakdown: plain totals, no organic split
    }
    if (organic && s.getTime() === start.getTime()) fbDebug_(metric, q, r);
    (r.data || []).forEach(function (d) {
      (d.values || []).forEach(function (v) {
        if (!v.end_time) return;
        var day = Utilities.formatDate(new Date(new Date(v.end_time).getTime() - 86400000), 'UTC', 'yyyy-MM-dd');
        if (v.is_from_ads != null) {
          // split rows: {value, end_time, is_from_ads: "0"} and {..., is_from_ads: "1"} for the same day
          var n = fbNum_(v.value), isAd = String(v.is_from_ads) === '1' || String(v.is_from_ads).toLowerCase() === 'true';
          total[day] = (total[day] || 0) + n;
          if (organic) { org[day] = (org[day] || 0) + (isAd ? 0 : n); gotSplit = true; }
          return;
        }
        total[day] = fbNum_(v.value);
        if (organic) { var o = fbOrganic_(v.value); if (o != null) { org[day] = o; gotSplit = true; } }
      });
    });
    s = new Date(e.getTime() + 86400000);
  }
  return organic ? { total: total, organic: gotSplit ? org : null } : total;
}

/** Organic part of a value split by is_from_ads, e.g. {"false": 120, "true": 900} or {"is_from_ads": {"false": 120}}. */
function fbOrganic_(v) {
  if (!v || typeof v !== 'object') return null;
  var found = null;
  (function walk(o) {
    Object.keys(o).forEach(function (k) {
      if (found != null) return;
      var x = o[k];
      if (x && typeof x === 'object') walk(x);
      else if (/^(false|0|no|organic|non_ads?|is_from_ads_false)$/i.test(k)) found = Number(x) || 0;
    });
  })(v);
  return found;
}

/** Keep one raw sample of the split response (numbers only, no tokens) so the format can be checked from the dashboard. */
function fbDebug_(metric, q, r) {
  try {
    var d = (r.data || [])[0] || {};
    PROPS.setProperty('FB_DEBUG_' + metric, JSON.stringify({ metric: metric, breakdown: q.breakdown || null, keys: Object.keys(d), values: (d.values || []).slice(0, 2), total_value: d.total_value || null }).slice(0, 1500));
  } catch (e) { /* debug only */ }
}

function fbNum_(v) {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object') return Object.keys(v).reduce(function (t, k) { return t + fbNum_(v[k]); }, 0);
  return Number(v) || 0;
}

/** Reels posted from `start`, with play counts. */
function fbReels_(pid, pt, start) {
  var reels = [], r = fbGraph_(pid + '/video_reels', { fields: 'id,post_id,description,created_time,permalink_url,picture,length,likes.summary(total_count).limit(0),comments.summary(total_count).limit(0)', limit: 50 }, pt);
  for (var guard = 0; guard < 30; guard++) {
    var older = false;
    (r.data || []).forEach(function (v) { if (new Date(v.created_time) >= start) reels.push(v); else older = true; });
    if (older || !(r.paging && r.paging.next)) { reels.complete = !r.error; break; }
    r = JSON.parse(UrlFetchApp.fetch(r.paging.next, { muteHttpExceptions: true }).getContentText() || '{}');
  }
  var metric = PROPS.getProperty('FB_REEL_METRIC');
  for (var i = 0; i < reels.length; i += 50) {
    var batch = reels.slice(i, i + 50), got = null, tries = metric ? [metric] : FB_REEL_VIEW_METRICS, lastErr = '';
    for (var t = 0; t < tries.length && !got; t++) {
      try {
        got = fbGraph_('', { ids: batch.map(function (v) { return v.id; }).join(','), fields: 'video_insights.metric(' + tries[t] + '){values}' }, pt);
        metric = tries[t];
      } catch (e) { lastErr = e.message; if (e.fbCode === 190) throw e; }
    }
    if (!got) { log_('facebook', '', 'warn', 'ดึงยอดวิว Reels ไม่ได้: ' + lastErr); break; }
    batch.forEach(function (v) {
      var ins = got[v.id] && got[v.id].video_insights && got[v.id].video_insights.data;
      v.views = ins && ins[0] && ins[0].values && ins[0].values[0] ? fbNum_(ins[0].values[0].value) : '';
    });
  }
  if (metric) PROPS.setProperty('FB_REEL_METRIC', metric);
  return reels;
}

/** Content interactions per month (reactions + comments + shares) of the posts and Reels published that month. */
function fbPostInter_(pid, pt, start, end, acc) {
  var out = {}, seen = {}, stat = { posts: 0, postInter: 0, reels: 0, reelInter: 0, reelsAlsoPosts: 0, adPosts: 0, adInter: 0 };
  var since = Math.floor(start.getTime() / 1000), until = Math.floor(end.getTime() / 1000) + 86400;
  var sumOf = function (x) { return (x && x.summary && x.summary.total_count) || 0; };
  var pages = function (path, fields, each, extra, untilOld) {
    var q = { fields: fields, since: since, until: until, limit: 100 };
    Object.keys(extra || {}).forEach(function (k) { q[k] = extra[k]; });
    // "Please reduce the amount of data you're asking for": ask for fewer posts per page and try again
    var tooBig = function (m) { return /reduce the amount of data/i.test(String(m)); };
    var r;
    for (var lim = [100, 25, 5], li = 0; ; li++) {
      q.limit = lim[li];
      try { r = fbGraph_(path, q, pt); break; } catch (e) { if (!tooBig(e.message) || li === lim.length - 1) throw e; }
    }
    for (var guard = 0; guard < 120; guard++) {
      (r.data || []).forEach(each);
      if (!(r.paging && r.paging.next)) break;
      // newest first: once a page reaches posts older than the window, the rest are older too
      if (untilOld && r.data && r.data.length && new Date(r.data[r.data.length - 1].created_time) < start) break;
      if (timeLeft_() < 60000) { stat.cut = path.split('/').pop(); break; }
      var next = r.paging.next;
      r = JSON.parse(UrlFetchApp.fetch(next, { muteHttpExceptions: true }).getContentText() || '{}');
      while (r.error && tooBig(r.error.message) && /[?&]limit=([0-9]+)/.test(next) && +RegExp.$1 > 5) {
        next = next.replace(/([?&]limit=)[0-9]+/, '$1' + Math.max(5, Math.floor(+RegExp.$1 / 4)));
        r = JSON.parse(UrlFetchApp.fetch(next, { muteHttpExceptions: true }).getContentText() || '{}');
      }
      if (r.error) throw new Error('Facebook: ' + r.error.message);
    }
  };
  pages(pid + '/posts', 'id,message,created_time,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares', function (p) {
    var ym = Utilities.formatDate(new Date(p.created_time), TZ, 'yyyy-MM');
    var n = sumOf(p.reactions) + sumOf(p.comments) + ((p.shares && p.shares.count) || 0);
    seen[p.id] = true; seen[String(p.id).split('_').pop()] = true;
    fbTwinKeys_(p.message, p.created_time).forEach(function (k) { seen['t|' + k] = true; });
    out[ym] = (out[ym] || 0) + n; stat.posts++; stat.postInter += n;
  });
  // ad-only posts (made in Ads Manager, never shown on the Page) are content too: Business Suite's "Content interactions" counts them
  try {
    pages(pid + '/ads_posts', 'id,is_published,created_time,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares', function (p) {
      if (p.is_published !== false || seen[p.id] || seen[String(p.id).split('_').pop()]) return; // published ones are already counted above
      var c = new Date(p.created_time);
      if (c < start || c.getTime() >= (end.getTime() + 86400000)) return;
      var ym = Utilities.formatDate(c, TZ, 'yyyy-MM'), n = sumOf(p.reactions) + sumOf(p.comments) + ((p.shares && p.shares.count) || 0);
      seen[p.id] = true;
      out[ym] = (out[ym] || 0) + n; stat.adPosts++; stat.adInter += n;
    }, { include_inline_create: true }, true);
  } catch (e) { if (e.fbCode === 190) throw e; log_('facebook', acc, 'warn', 'นับ interactions ของโพสต์โฆษณาไม่ได้: ' + e.message); }
  try {
    pages(pid + '/video_reels', 'id,post_id,description,created_time,likes.summary(total_count).limit(0),comments.summary(total_count).limit(0)', function (v) {
      if (new Date(v.created_time) < start) return;
      stat.reels++;
      if (seen[v.post_id] || seen[String(v.post_id || '').split('_').pop()] || seen[v.id] ||
          fbTwinKeys_(v.description, v.created_time).some(function (k) { return seen['t|' + k]; })) { stat.reelsAlsoPosts++; return; }
      var ym = Utilities.formatDate(new Date(v.created_time), TZ, 'yyyy-MM'), n = sumOf(v.likes) + sumOf(v.comments);
      out[ym] = (out[ym] || 0) + n; stat.reelInter += n;
    });
  } catch (e) { if (e.fbCode === 190) throw e; log_('facebook', acc, 'warn', 'นับ interactions ของ Reels ไม่ได้: ' + e.message); }
  PROPS.setProperty('FB_DEBUG_inter_' + acc, JSON.stringify({ interactions: stat, from: ymd_(start), to: ymd_(end) }));
  return out;
}

/** Page posts published from `start` with their format and views (post_media_view, or older names). */
var FB_POST_VIEW_METRICS = ['post_media_view', 'post_impressions'];
/** Some Pages publish a Reel and also get a separate video post for it in /posts (its own id, not the Reel's post_id).
 *  Such a twin has the same text and the same minute: these keys find it (empty text never matches). */
function fbTwinKeys_(text, created) {
  var t = String(text || '').split('\n')[0].replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!t || !created) return [];
  var ms = new Date(created).getTime();
  return [-60000, 0, 60000].map(function (o) { return t + '|' + Utilities.formatDate(new Date(ms + o), TZ, 'yyyy-MM-dd HH:mm'); });
}

function fbFeedPosts_(acc, pid, pt, start, end) {
  var posts = [], r = fbGraph_(pid + '/posts', { fields: 'id,message,created_time,permalink_url,full_picture,attachments{media_type,type},reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares',
    since: Math.floor(start.getTime() / 1000), until: Math.floor(end.getTime() / 1000) + 86400, limit: 100 }, pt);
  for (var guard = 0; guard < 60; guard++) {
    posts = posts.concat(r.data || []);
    if (!(r.paging && r.paging.next)) { posts.complete = true; break; }
    r = JSON.parse(UrlFetchApp.fetch(r.paging.next, { muteHttpExceptions: true }).getContentText() || '{}');
    if (r.error) throw new Error('Facebook: ' + r.error.message);
  }
  var FMT = { photo: 'รูปภาพ', album: 'อัลบั้ม', video: 'วิดีโอ', link: 'ลิงก์', share: 'ลิงก์', event: 'อีเวนต์', status: 'ข้อความ' };
  posts.forEach(function (p) {
    var a = p.attachments && p.attachments.data && p.attachments.data[0], mt = a ? String(a.media_type || a.type || '').toLowerCase() : '';
    p.format = !a ? 'ข้อความ' : (FMT[mt] || (/album/.test(mt) ? 'อัลบั้ม' : /video/.test(mt) ? 'วิดีโอ' : /photo/.test(mt) ? 'รูปภาพ' : /link|share/.test(mt) ? 'ลิงก์' : 'อื่นๆ'));
  });
  var metric = PROPS.getProperty('FB_POST_METRIC');
  for (var i = 0; i < posts.length; i += 20) { // 20 ids keep the URL under UrlFetch's length limit (Page post ids are long)
    var batch = posts.slice(i, i + 20), got = null, tries = metric ? [metric] : FB_POST_VIEW_METRICS;
    for (var t = 0; t < tries.length && !got; t++) {
      try { got = fbGraph_('', { ids: batch.map(function (p) { return p.id; }).join(','), fields: 'insights.metric(' + tries[t] + '){values}' }, pt); metric = tries[t]; }
      catch (e) { if (e.fbCode === 190) throw e; igDebug_(acc, 'fbpost_' + tries[t], e.message.slice(0, 200)); }
    }
    batch.forEach(function (p) {
      var d = got && got[p.id] && got[p.id].insights && got[p.id].insights.data;
      p.views = d && d[0] && d[0].values && d[0].values[0] ? fbNum_(d[0].values[0].value) : '';
    });
  }
  if (metric) PROPS.setProperty('FB_POST_METRIC', metric);
  // organic views are extra: if Meta refuses them, the posts still load with their total views
  try { fbPostOrganic_(acc, posts, pt); }
  catch (e) { if (e.fbCode === 190) throw e; posts.forEach(function (p) { p.organic = null; }); fbPostDebug_(acc, { error: String(e.message).slice(0, 300) }); }
  return posts;
}

/** Organic views per post (the "Organic" filter in Meta Business Suite): post_media_view split by is_from_ads.
 *  One small request per post, 5 at a time with a pause (Apps Script refuses bursts to one host: "rateMax").
 *  Sets p.organic (null when Meta gives no split) and p.paid. */
function fbPostOrganic_(acc, posts, pt) {
  var sample = null, ok = 0, failed = 0;
  var stopped = '';
  for (var i = 0; i < posts.length; i += 5) {
    if (timeLeft_() < 120000) { stopped = 'time'; break; } // newest posts first; older ones keep the organic numbers stored earlier
    if (i) Utilities.sleep(700);
    var batch = posts.slice(i, i + 5);
    var reqs = batch.map(function (p) {
      return { url: 'https://graph.facebook.com/' + FB_V + '/' + p.id + '/insights?' + qs_({ metric: 'post_media_view', breakdown: 'is_from_ads', access_token: pt }), muteHttpExceptions: true };
    });
    var res;
    try { res = UrlFetchApp.fetchAll ? UrlFetchApp.fetchAll(reqs) : reqs.map(function (q) { return UrlFetchApp.fetch(q.url, q); }); }
    catch (e) {
      Utilities.sleep(2000); // rate limit: wait, then once more one by one
      res = reqs.map(function (q) { try { Utilities.sleep(300); return UrlFetchApp.fetch(q.url, { muteHttpExceptions: true }); } catch (e2) { return { getContentText: function () { return JSON.stringify({ error: { message: e2.message } }); } }; } });
    }
    batch.forEach(function (p, j) {
      p.organic = null; p.paid = null;
      var body = {};
      try { body = JSON.parse(res[j].getContentText() || '{}'); } catch (e) { /* not JSON */ }
      if (body.error && fbRateLimited_({ fbCode: body.error.code, message: body.error.message })) stopped = 'rate';
      if (body.error) { failed++; if (!sample) sample = { error: String(body.error.message).slice(0, 200) }; if (body.error.code === 190) throw Object.assign(new Error('Facebook: ' + body.error.message), { fbCode: 190 }); return; }
      var org = 0, paid = 0, split = false;
      (body.data || []).forEach(function (d) {
        (d.values || []).forEach(function (v) {
          if (v.is_from_ads != null) {
            var n = fbNum_(v.value), isAd = String(v.is_from_ads) === '1' || String(v.is_from_ads).toLowerCase() === 'true';
            if (isAd) paid += n; else org += n;
            split = true;
          } else {
            var o = fbOrganic_(v.value);
            if (o != null) { org += o; paid += Math.max(0, fbNum_(v.value) - o); split = true; }
          }
        });
      });
      if (!sample || sample.error) sample = { id: p.id, data: (body.data || []).slice(0, 1).map(function (d) { return { name: d.name, values: (d.values || []).slice(0, 3) }; }) };
      if (split) { p.organic = org; p.paid = paid; ok++; }
    });
    if (stopped === 'rate') { fbCoolDown_(acc, 90); break; }
  }
  if (stopped) log_('facebook', acc, 'warn', 'ยอดวิว organic รายโพสต์ได้ ' + ok + ' จาก ' + posts.length + ' โพสต์ (' + (stopped === 'rate' ? 'Facebook จำกัดการดึงชั่วคราว' : 'ใกล้หมดเวลา 6 นาที') + ') โพสต์ที่เหลือใช้ตัวเลขเดิม');
  fbPostDebug_(acc, { posts: posts.length, split: ok, failed: failed, stopped: stopped, sample: sample });
}

function syncFacebook_(acc, full) { var a = arguments; return locked_(function () { return syncFacebookImpl_.apply(null, a); }, 240000); }
function syncFacebookImpl_(acc, full) {
  var pt = PROPS.getProperty('FB_PT_' + acc), pid = PROPS.getProperty('FB_PAGE_' + acc);
  if (!pt || !pid) throw new Error(FB_NAMES[acc] + ' ยังไม่ได้เชื่อม');
  if (PROPS.getProperty('FB_FMT_' + acc) !== FB_FMT) full = true;
  var cool = +PROPS.getProperty('FB_COOLDOWN_' + acc) || 0;
  if (cool > Date.now()) {
    var cmsg = 'Facebook จำกัดการดึงสถิติของเพจนี้ชั่วคราว ระบบจะลองใหม่หลัง ' + Utilities.formatDate(new Date(cool), TZ, 'HH:mm') + ' น.';
    PROPS.setProperty('LAST_ERR_' + acc, cmsg);
    throw new Error(cmsg);
  }
  // a run that Google stopped at 6 minutes leaves its marker behind: say so instead of failing silently
  var prevRun = PROPS.getProperty('FB_RUN_' + acc);
  if (prevRun) {
    try { prevRun = JSON.parse(prevRun); } catch (e) { prevRun = { stage: '?', at: '' }; }
    log_('facebook', acc, 'error', 'รอบก่อน (' + prevRun.at + ') หยุดกลางคันที่ขั้น "' + prevRun.stage + '" เพราะเกินเวลา 6 นาทีของ Google');
  }
  var runLog = [], stage = function (name) {
    runLog.push(name + '@' + Math.round((Date.now() - RUN_T0) / 1000) + 's');
    PROPS.setProperty('FB_RUN_' + acc, JSON.stringify({ at: now_(), stage: name, full: !!full }));
  };
  stage('เริ่ม');
  // current page followers for the all-accounts list (a failure here never stops the sync)
  try {
    var pf = fbGraph_(pid, { fields: 'followers_count,fan_count' }, pt);
    var pfN = pf.followers_count != null ? pf.followers_count : pf.fan_count;
    if (pfN != null) PROPS.setProperty('FB_FOLLOWERS_' + acc, String(pfN));
  } catch (e) { log_('facebook', acc, 'warn', 'อ่านจำนวนผู้ติดตามเพจไม่ได้: ' + e.message); }
  try {
    var year = +PROPS.getProperty('YEAR');
    var end = new Date(Date.now() - 86400000);
    if (end.getFullYear() > year) end = new Date(year, 11, 31);
    var start = full ? new Date(year, 0, 1) : new Date(Math.max(new Date(year, 0, 1).getTime(), new Date(end.getFullYear(), end.getMonth() - 1, 1).getTime()));
    if (end < start) return;

    // 1) daily Page metrics
    stage('สถิติรายวันของเพจ');
    var series = {}, used = [];
    FB_METRICS.forEach(function (m) {
      var lastErr = '';
      for (var i = 0; i < m.names.length && !series[m.key]; i++) {
        try {
          var got = fbInsights_(pid, pt, m.names[i], start, end, m.organic);
          if (m.organic) {
            series[m.key + '_total'] = got.total;
            if (got.organic) series[m.key] = got.organic;
            else {
              series[m.key] = {};
              if (m.key !== 'watch_ms') log_('facebook', acc, 'warn', m.names[i] + ': Meta ไม่ได้แยก organic/ads มาให้ ยังไม่ใส่ตัวเลข ' + m.key);
            }
          } else series[m.key] = got;
          used.push(m.key + '=' + m.names[i] + (m.organic ? (got.organic ? ' (organic)' : ' (ไม่มี organic)') : ''));
        }
        catch (e) {
          if (e.fbCode === 190) throw e;
          // rate-limited: stop now (nothing written yet) and leave the Page alone for a while
          if (fbRateLimited_(e)) { var at = fbCoolDown_(acc, 90); throw new Error('Facebook จำกัดการดึงสถิติของเพจนี้ชั่วคราว (' + e.message + ') ระบบจะลองใหม่หลัง ' + at + ' น.'); }
          if (!lastErr) lastErr = m.names[i] + ': ' + e.message; // the first name's error is the real one; older names are only fallbacks
        }
      }
      if (!series[m.key]) log_('facebook', acc, 'warn', 'ดึง ' + m.key + ' ไม่ได้: ' + lastErr);
    });
    var daily = readTable_('daily'), dIdx = index_(daily, ['date', 'account']), ts = now_(), days = {};
    Object.keys(series).forEach(function (k) { Object.keys(series[k]).forEach(function (d) { days[d] = true; }); });
    Object.keys(days).forEach(function (d) {
      if (d < ymd_(start) || d > ymd_(end)) return;
      var key = d + '|' + acc, row = dIdx[key], v = function (k) { return series[k] && series[k][d] != null ? series[k][d] : ''; };
      if (!row) { row = { date: d, account: acc }; daily.push(row); dIdx[key] = row; }
      var mins = function (k) { return v(k) === '' ? '' : Math.round(v(k) / 60000 * 10) / 10; };
      // only metrics that came back this run: a metric Meta refused today keeps the numbers stored earlier
      // views without Meta's organic/ads split are not the team's number: keep what is stored (totals still update)
      var some = function (k) { return series[k] && Object.keys(series[k]).length; };
      if (some('views')) row.views = v('views');
      if (some('views_total')) row.views_total = v('views_total');
      if (some('watch_ms')) row.minutes_watched = mins('watch_ms');
      if (some('watch_ms_total')) row.minutes_total = mins('watch_ms_total');
      if (series.follows) { row.subs_gained = v('follows'); row.net_followers = v('follows') === '' ? '' : v('follows') - (v('unfollows') || 0); }
      if (series.unfollows) row.subs_lost = v('unfollows');
      if (series.eng) row.interactions = v('eng');
      row.source = 'facebook-api'; row.updated_at = ts;
    });
    writeTable_('daily', daily);

    // 2) Reels (count per month, Top 5, views of the month's Reels)
    stage('Reels และโพสต์');
    var clips = readTable_('clips'), cIdx = index_(clips, ['account', 'id']), reelsOk = clips.some(function (c) { return c.account === acc; }), reelPosts = {}, reelTwins = {}, twinPosts = {};
    var fbSeen = {}, fbComplete = 0;
    try {
      var reelList = fbReels_(pid, pt, start);
      if (reelList.complete) fbComplete++;
      reelList.forEach(function (v) {
        fbSeen[String(v.id)] = true;
        var key = acc + '|' + v.id, row = cIdx[key], title = String(v.description || '').split('\n')[0].slice(0, 150) || 'Reel';
        if (!row) { row = { account: acc, id: v.id, type: ttGuessType(title), product: '', boosted: false }; clips.push(row); cIdx[key] = row; }
        row.title = title;
        row.url = v.permalink_url ? (/^https?:/.test(v.permalink_url) ? v.permalink_url : 'https://www.facebook.com' + v.permalink_url) : '';
        row.posted = Utilities.formatDate(new Date(v.created_time), TZ, 'yyyy-MM-dd HH:mm');
        if (v.views !== '' && v.views != null) row.views = v.views;
        row.likes = v.likes && v.likes.summary ? v.likes.summary.total_count : '';
        row.comments = v.comments && v.comments.summary ? v.comments.summary.total_count : '';
        row.shares = ''; row.saves = ''; row.format = 'Reel';
        row.thumb = v.picture || row.thumb || ''; if (v.length != null) row.duration = Math.round(+v.length);
        if (v.views !== '' && v.views != null) row.plays = v.views;
        if (v.post_id) reelPosts[String(v.post_id)] = String(v.id), reelPosts[String(v.post_id).split('_').pop()] = String(v.id);
        fbTwinKeys_(v.description, v.created_time).forEach(function (k) { reelTwins[k] = String(v.id); });
        row.source = 'facebook-api'; row.updated_at = ts;
      });
      reelsOk = true;
    } catch (e) { if (e.fbCode === 190) throw e; log_('facebook', acc, 'warn', 'ดึง Reels ไม่ได้: ' + e.message); }
    // every other post: photos, albums, videos, links, text
    try {
      var postList = fbFeedPosts_(acc, pid, pt, start, end);
      if (postList.complete) fbComplete++;
      var vsum = {}; // per month: organic "Views" (post_media_view) of Reel posts and of other posts, to compare with Business Suite
      postList.forEach(function (p) {
        fbSeen[String(p.id)] = true;
        var isReel = reelPosts[p.id] || reelPosts[String(p.id).split('_').pop()] ||
          (p.format === 'วิดีโอ' && fbTwinKeys_(p.message, p.created_time).map(function (k) { return reelTwins[k]; }).filter(Boolean)[0]);
        // the team's number is Business Suite "Views" (organic): a Reel takes it from its own post; Reel plays stay in `plays`
        var rrow = isReel && cIdx[acc + '|' + isReel];
        if (rrow && p.organic != null) { rrow.views = p.organic; rrow.views_total = p.views; rrow.boosted = p.paid > 0; }
        var vym = Utilities.formatDate(new Date(p.created_time), TZ, 'yyyy-MM'), vb = (vsum[vym] = vsum[vym] || { reel: [0, 0], post: [0, 0] })[isReel ? 'reel' : 'post'];
        vb[0]++; vb[1] += p.organic != null ? p.organic : (fbNum_(p.views) || 0);
        // a Reel's own post (by post_id, or same text and minute) is already stored as the Reel; drop any copy stored by earlier syncs
        if (reelPosts[p.id] || reelPosts[String(p.id).split('_').pop()] ||
            (p.format === 'วิดีโอ' && fbTwinKeys_(p.message, p.created_time).some(function (k) { return reelTwins[k]; }))) { twinPosts[acc + '|' + p.id] = true; return; }
        var key = acc + '|' + p.id, row = cIdx[key], title = String(p.message || '').split('\n')[0].slice(0, 150) || '(ไม่มีข้อความ)';
        if (!row) { row = { account: acc, id: p.id, type: ttGuessType(title), product: '', boosted: false }; clips.push(row); cIdx[key] = row; }
        row.title = title; row.url = p.permalink_url || '';
        row.posted = Utilities.formatDate(new Date(p.created_time), TZ, 'yyyy-MM-dd HH:mm');
        if (p.views !== '' && p.views != null) row.views_total = p.views;
        // the team counts organic views (Business Suite "Organic"); the total including ads stays in views_total
        if (p.organic != null) { row.views = p.organic; row.boosted = p.paid > 0; }
        else if (row.views !== '' && row.views != null && row.views_total !== '' && row.views_total != null) { /* keep the organic number from an earlier run */ }
        else if (p.views !== '' && p.views != null) row.views = p.views; else if (row.views == null || row.views === '') row.views = 0;
        row.likes = p.reactions && p.reactions.summary ? p.reactions.summary.total_count : '';
        row.comments = p.comments && p.comments.summary ? p.comments.summary.total_count : '';
        row.shares = p.shares ? p.shares.count : 0; row.saves = '';
        row.format = p.format;
        row.thumb = p.full_picture || row.thumb || '';
        row.source = 'facebook-api'; row.updated_at = ts;
      });
    } catch (e) { if (e.fbCode === 190) throw e; log_('facebook', acc, 'warn', 'ดึงโพสต์ (รูป/ลิงก์/ข้อความ) ไม่ได้: ' + e.message); }
    try { if (typeof vsum !== 'undefined') PROPS.setProperty('FB_DEBUG_vsum_' + acc, JSON.stringify({ acc: acc, at: now_(), views_by_month: vsum }).slice(0, 3000)); } catch (e) { /* debug only */ }
    // a Reel's twin video post stored by earlier syncs is the same content: drop it
    if (Object.keys(twinPosts).length) clips = clips.filter(function (c) { return !twinPosts[c.account + '|' + c.id]; });
    // posts and Reels deleted on the Page: only when both lists came back complete for the whole window
    if (fbComplete === 2) {
      var fbFrom = Utilities.formatDate(start, TZ, 'yyyy-MM-dd'), fbTo = ymd_(end) + ' 23:59';
      markRemoved_(clips, acc, fbSeen, function (c) { var d = String(c.posted); return c.source === 'facebook-api' && d >= fbFrom && d <= fbTo; }, ts, 'facebook');
    }
    writeTable_('clips', clips);

    // 3) content interactions per month, from the posts published that month
    stage('Content interactions');
    var inter = JSON.parse(PROPS.getProperty('FB_INTER_' + acc) || '{}');
    if (full) inter = {};
    try {
      var got = fbPostInter_(pid, pt, start, end, acc);
      for (var mi = start.getMonth(); mi <= end.getMonth(); mi++) { var k = year + '-' + (mi < 9 ? '0' : '') + (mi + 1); inter[k] = got[k] || 0; }
      PROPS.setProperty('FB_INTER_' + acc, JSON.stringify(inter));
    } catch (e) { if (e.fbCode === 190) throw e; log_('facebook', acc, 'warn', 'ดึง Content interactions จากโพสต์ไม่ได้: ' + e.message); }

    // 4) monthly totals for the whole year (from the daily table)
    var monthly = [];
    for (var mm = 1; mm <= 12; mm++) {
      var ym = year + '-' + (mm < 10 ? '0' : '') + mm;
      var rows = daily.filter(function (r) { return r.account === acc && String(r.date).slice(0, 7) === ym; });
      var has = function (k) { return rows.some(function (r) { return r[k] !== '' && r[k] != null; }); };
      var s = function (k) { return rows.reduce(function (t, r) { return t + (Number(r[k]) || 0); }, 0); };
      if (rows.length) {
        if (has('views')) monthly.push([ym, 'views', s('views')]);
        if (has('views_total')) monthly.push([ym, 'views_all', s('views_total')]);
        if (has('minutes_watched')) monthly.push([ym, 'watch', Math.round(s('minutes_watched'))]);
        else if (has('minutes_total') && has('views') && s('views_total')) monthly.push([ym, 'watch', Math.round(s('minutes_total') * s('views') / s('views_total'))]); // estimate
        if (has('minutes_total')) monthly.push([ym, 'watch_all', Math.round(s('minutes_total'))]);
        if (has('net_followers')) monthly.push([ym, 'nf', s('net_followers')]);
        if (has('interactions')) monthly.push([ym, 'eng_all', s('interactions')]);
        if (inter[ym] != null && has('views') && s('views')) monthly.push([ym, 'er', Math.round(inter[ym] / s('views') * 10000) / 100]);
      }
      if (inter[ym] != null) monthly.push([ym, 'inter', inter[ym]]);
      // Reels count; months without Reels count as 0 once Reels could be read at all
      var n = clips.filter(function (c) { return c.account === acc && !c.removed && String(c.posted).slice(0, 7) === ym && (c.format || 'Reel') === 'Reel'; }).length;
      if (n || (reelsOk && ym <= ymd_(end).slice(0, 7))) monthly.push([ym, 'output', n]);
      var np = clips.filter(function (c) { return c.account === acc && !c.removed && String(c.posted).slice(0, 7) === ym; }).length;
      if (np) monthly.push([ym, 'posts_all', np]);
    }
    stage('สรุปรายเดือน');
    replaceMonthly_(acc, 'facebook-api', monthly);
    if (full) PROPS.setProperty('FB_FMT_' + acc, FB_FMT);
    stage('เสร็จ');
    PROPS.setProperty('FB_DEBUG_run_' + acc, JSON.stringify({ acc: acc, full: !!full, steps: runLog }));
    PROPS.deleteProperty('FB_RUN_' + acc);
    PROPS.setProperty('LAST_OK_' + acc, now_());
    PROPS.deleteProperty('LAST_ERR_' + acc);
    log_('facebook', acc, 'ok', (full ? 'ดึงย้อนหลัง ' : 'ดึงข้อมูล ') + ymd_(start) + ' ถึง ' + ymd_(end) + ' · ' + used.join(', '));
  } catch (e) {
    PROPS.deleteProperty('FB_RUN_' + acc);
    try { PROPS.setProperty('FB_DEBUG_run_' + acc, JSON.stringify({ acc: acc, full: !!full, steps: runLog, error: String(e.message).slice(0, 200) })); } catch (e2) { /* debug only */ }
    var msg = e.fbCode === 190 ? 'สิทธิ์ Facebook หมดอายุหรือถูกยกเลิก (เช่น แอดมินเปลี่ยนรหัสผ่าน) กดเชื่อม Facebook ใหม่ที่หน้าตั้งค่า' : e.message;
    PROPS.setProperty('LAST_ERR_' + acc, String(msg).slice(0, 300));
    log_('facebook', acc, 'error', msg);
    throw new Error(msg);
  }
}

/* ------------------------------------------------------------------ temporary: compare Meta metrics for one month (numbers only)
 * GET ?api=fbprobe&acc=fb-eloop&m=2026-01 → monthly sums of candidate metrics. At most once every 2 minutes. Remove when settled. */
function fbProbe_(acc, ym) {
  var cache = CacheService.getScriptCache();
  if (cache.get('fbprobe')) return { ok: false, error: 'ลองใหม่ใน 2 นาที' };
  cache.put('fbprobe', '1', 120);
  var pt = PROPS.getProperty('FB_PT_' + acc), pid = PROPS.getProperty('FB_PAGE_' + acc);
  if (!pt) return { ok: false, error: 'not connected' };
  ym = /^\d{4}-\d{2}$/.test(ym || '') ? ym : '2026-01';
  var start = new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1), end = new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0);
  var out = { page: {}, videos: {}, posts: {} };
  var since = ymd_(start), until = ymd_(new Date(end.getTime() + 86400000));
  [['page_video_view_time', 'is_from_ads'], ['page_video_view_time', 'is_from_followers'], ['page_video_views', ''], ['page_video_views', 'is_from_ads'], ['page_video_views_organic', ''],
   ['page_post_engagements', 'is_from_ads'], ['page_actions_post_reactions_total', ''], ['page_total_actions', ''], ['page_media_view', 'is_from_followers'],
   ['page_video_view_time_organic', ''], ['page_video_complete_views_30s_organic', ''], ['page_engaged_users', '']].forEach(function (c) {
    var key = c[0] + (c[1] ? '|' + c[1] : '');
    try {
      var q = { metric: c[0], period: 'day', since: since, until: until }; if (c[1]) q.breakdown = c[1];
      var r = fbGraph_(pid + '/insights', q, pt), sums = {};
      ((r.data || [])[0] || {}).values.forEach(function (v) { var k = c[1] && v[c[1]] != null ? c[1] + '=' + v[c[1]] : 'all'; sums[k] = (sums[k] || 0) + fbNum_(v.value); });
      out.page[key] = sums;
    } catch (e) { out.page[key] = 'ERR ' + e.message.slice(0, 120); }
  });
  // videos posted in the month: lifetime organic/total watch time and views
  try {
    var vids = fbGraph_(pid + '/videos', { fields: 'id,created_time', since: Math.floor(start.getTime() / 1000), until: Math.floor(end.getTime() / 1000) + 86400, limit: 100 }, pt).data || [];
    out.videos.count = vids.length;
    ['total_video_view_total_time_organic', 'total_video_view_total_time', 'total_video_views_organic', 'total_video_views', 'post_video_view_time', 'blue_reels_play_count'].forEach(function (m) {
      try {
        var got = fbGraph_('', { ids: vids.slice(0, 50).map(function (v) { return v.id; }).join(','), fields: 'video_insights.metric(' + m + '){values}' }, pt), sum = 0;
        Object.keys(got).forEach(function (id) { var d = got[id].video_insights && got[id].video_insights.data; if (d && d[0] && d[0].values && d[0].values[0]) sum += fbNum_(d[0].values[0].value); });
        out.videos[m] = sum;
      } catch (e) { out.videos[m] = 'ERR ' + e.message.slice(0, 120); }
    });
  } catch (e) { out.videos = 'ERR ' + e.message.slice(0, 120); }
  // posts published in the month: interaction fields
  try {
    var posts = fbGraph_(pid + '/posts', { fields: 'id,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares', since: Math.floor(start.getTime() / 1000), until: Math.floor(end.getTime() / 1000) + 86400, limit: 100 }, pt).data || [];
    out.posts.count = posts.length;
    ['post_engaged_users', 'post_clicks', 'post_reactions_by_type_total', 'post_activity_by_action_type'].forEach(function (m) {
      try {
        var got = fbGraph_('', { ids: posts.slice(0, 50).map(function (p) { return p.id; }).join(','), fields: 'insights.metric(' + m + '){values}' }, pt), sum = 0;
        Object.keys(got).forEach(function (id) { var d = got[id].insights && got[id].insights.data; if (d && d[0] && d[0].values && d[0].values[0]) sum += fbNum_(d[0].values[0].value); });
        out.posts[m] = sum;
      } catch (e) { out.posts[m] = 'ERR ' + e.message.slice(0, 120); }
    });
  } catch (e) { out.posts = 'ERR ' + e.message.slice(0, 120); }
  return { ok: true, acc: acc, month: ym, probe: out };
}

/* ================================================================== Instagram (professional accounts linked to the Facebook Pages)
 * Uses the Page token already stored for Facebook. Needs instagram_basic + instagram_manage_insights on the Meta app,
 * granted once with the dashboard's "Connect Instagram" button.
 */
var IG_OF = { 'ig-eloop': 'fb-eloop', 'ig-moov': 'fb-moov' };
var IG_NAMES = { 'ig-eloop': 'Instagram Eloop', 'ig-moov': 'Instagram Moov' };
var IG_SCOPES = 'instagram_basic,instagram_manage_insights';
var IG_FMT = '2'; // 2: every media type (posts, carousels), not only Reels
var IG_SUM_METRICS = ['views', 'total_interactions', 'likes', 'comments', 'shares', 'saves'];

/** Own property for the organic-views probe, so a full or broken shared debug entry never hides it. */
function fbPostDebug_(acc, obj) {
  try { PROPS.setProperty('FB_DEBUG_post_' + acc, JSON.stringify({ acc: acc, at: now_(), organic: obj }).slice(0, 3000)); } catch (e) { /* debug only */ }
}

function igDebug_(acc, key, obj) {
  try {
    var all = JSON.parse(PROPS.getProperty('FB_DEBUG_ig_' + acc) || '{}');
    all[key] = obj;
    PROPS.setProperty('FB_DEBUG_ig_' + acc, JSON.stringify(all).slice(0, 2500));
  } catch (e) { /* debug only */ }
}

/** Find the Instagram account linked to each connected Facebook Page. */
function igDetect_() {
  var out = [];
  Object.keys(IG_OF).forEach(function (acc) {
    var fb = IG_OF[acc], pt = PROPS.getProperty('FB_PT_' + fb), pid = PROPS.getProperty('FB_PAGE_' + fb);
    if (!pt) { out.push(IG_NAMES[acc] + ': เชื่อม ' + FB_NAMES[fb] + ' ก่อน'); return; }
    try {
      var r = fbGraph_(pid, { fields: 'instagram_business_account{id,username,followers_count}' }, pt), ig = r.instagram_business_account;
      if (!ig) { out.push(IG_NAMES[acc] + ': เพจนี้ยังไม่ได้ผูกบัญชี Instagram มืออาชีพ'); return; }
      var isNew = PROPS.getProperty('IG_ID_' + acc) !== ig.id;
      var o = {}; o['IG_ID_' + acc] = ig.id; o['IG_USER_' + acc] = ig.username || ''; o['IG_FOLLOWERS_' + acc] = String(ig.followers_count || '');
      PROPS.setProperties(o);
      PROPS.deleteProperty('LAST_ERR_' + acc);
      if (isNew) {
        var pending = JSON.parse(PROPS.getProperty('IG_BACKFILL') || '[]');
        if (pending.indexOf(acc) < 0) pending.push(acc);
        PROPS.setProperty('IG_BACKFILL', JSON.stringify(pending));
        ScriptApp.newTrigger('igBackfillPending').timeBased().after(10 * 1000).create();
      }
      out.push(IG_NAMES[acc] + ': @' + (ig.username || ig.id) + (isNew ? ' (กำลังดึงข้อมูลย้อนหลัง)' : ''));
      log_('instagram-connect', acc, 'ok', 'พบ @' + (ig.username || ig.id));
    } catch (e) {
      if (e.fbCode === 190) { out.push(IG_NAMES[acc] + ': สิทธิ์ Facebook หมดอายุ เชื่อม Facebook ใหม่'); return; }
      out.push(IG_NAMES[acc] + ': ' + e.message + ' (กด "เชื่อม Instagram" เพื่อให้สิทธิ์ Instagram)');
      igDebug_(acc, 'detect', e.message.slice(0, 300));
    }
  });
  return out;
}

function igBackfillPending() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'igBackfillPending') ScriptApp.deleteTrigger(t); });
  var pending = JSON.parse(PROPS.getProperty('IG_BACKFILL') || '[]');
  PROPS.deleteProperty('IG_BACKFILL');
  pending.forEach(function (acc) {
    try { syncInstagram_(acc, true); } catch (e) { notify_('SOCIAL ONE: ดึงข้อมูลย้อนหลัง ' + IG_NAMES[acc] + ' ไม่สำเร็จ', e.message); }
  });
}

function igDisconnect_(acc) {
  if (!IG_NAMES[acc]) throw new Error('ไม่รู้จักบัญชี ' + acc);
  ['IG_ID_', 'IG_USER_', 'IG_FOLLOWERS_', 'LAST_OK_', 'LAST_ERR_'].forEach(function (k) { PROPS.deleteProperty(k + acc); });
  log_('instagram-connect', acc, 'ok', 'ยกเลิกการเชื่อม');
  return { ok: true };
}

function syncIgWeb_(acc) {
  var ids = acc ? [acc] : Object.keys(IG_NAMES), out = [];
  ids.forEach(function (id) {
    if (!IG_NAMES[id]) throw new Error('ไม่รู้จักบัญชี ' + id);
    if (!PROPS.getProperty('IG_ID_' + id)) { out.push(IG_NAMES[id] + ': ยังไม่ได้เชื่อม'); return; }
    try { syncInstagram_(id, !PROPS.getProperty('LAST_OK_' + id)); out.push(IG_NAMES[id] + ': ดึงสำเร็จ'); } catch (e) { out.push(IG_NAMES[id] + ': ' + e.message); }
  });
  return { ok: true, report: out };
}

/** Totals of account metrics between two dates (Instagram allows at most 30 days per call). */
function igTotals_(acc, ig, pt, from, to) {
  var sums = {}, s = new Date(from.getTime());
  while (s <= to) {
    var e = new Date(Math.min(to.getTime(), s.getTime() + 29 * 86400000));
    var q = { period: 'day', metric_type: 'total_value', since: Math.floor(s.getTime() / 1000), until: Math.floor(e.getTime() / 1000) + 86400 };
    var got = null;
    try { got = fbGraph_(ig + '/insights', Object.assign({ metric: IG_SUM_METRICS.join(',') }, q), pt).data || []; }
    catch (err) {
      if (err.fbCode === 190) throw err;
      got = [];
      IG_SUM_METRICS.forEach(function (m) { // one bad metric fails the whole call: retry one by one
        try { got = got.concat(fbGraph_(ig + '/insights', Object.assign({ metric: m }, q), pt).data || []); }
        catch (e2) { if (e2.fbCode === 190) throw e2; igDebug_(acc, 'metric_' + m, e2.message.slice(0, 200)); }
      });
    }
    got.forEach(function (d) { if (d.total_value && d.total_value.value != null) sums[d.name] = (sums[d.name] || 0) + Number(d.total_value.value); });
    try {
      var f = fbGraph_(ig + '/insights', Object.assign({ metric: 'follows_and_unfollows', breakdown: 'follow_type' }, q), pt).data || [];
      ((f[0] && f[0].total_value && f[0].total_value.breakdowns && f[0].total_value.breakdowns[0] && f[0].total_value.breakdowns[0].results) || []).forEach(function (r) {
        var t = String((r.dimension_values || [])[0] || '').toUpperCase();
        if (t === 'FOLLOWER') sums.follows = (sums.follows || 0) + Number(r.value || 0);
        else if (t === 'NON_FOLLOWER') sums.unfollows = (sums.unfollows || 0) + Number(r.value || 0);
      });
    } catch (e3) { if (e3.fbCode === 190) throw e3; igDebug_(acc, 'follows', e3.message.slice(0, 200)); }
    s = new Date(e.getTime() + 86400000);
  }
  return sums;
}

/** Reels and videos posted from `start`, with their insights. */
function igMedia_(acc, ig, pt, start) {
  var items = [], r = fbGraph_(ig + '/media', { fields: 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count,thumbnail_url,media_url', limit: 100 }, pt);
  for (var guard = 0; guard < 40; guard++) {
    var older = false;
    (r.data || []).forEach(function (m) {
      if (new Date(m.timestamp) < start) { older = true; return; }
      items.push(m);
    });
    if (older || !(r.paging && r.paging.next)) { items.complete = true; break; }
    r = JSON.parse(UrlFetchApp.fetch(r.paging.next, { muteHttpExceptions: true }).getContentText() || '{}');
    if (r.error) throw new Error('Instagram: ' + r.error.message);
  }
  var tries = ['views,shares,saved', 'views', 'reach'];
  for (var i = 0; i < items.length; i += 50) {
    var batch = items.slice(i, i + 50), got = null;
    for (var t = 0; t < tries.length && !got; t++) {
      try { got = fbGraph_('', { ids: batch.map(function (m) { return m.id; }).join(','), fields: 'insights.metric(' + tries[t] + '){name,values}' }, pt); }
      catch (e) { if (e.fbCode === 190) throw e; igDebug_(acc, 'media_' + tries[t], e.message.slice(0, 200)); }
    }
    batch.forEach(function (m) {
      var ins = (got && got[m.id] && got[m.id].insights && got[m.id].insights.data) || [];
      ins.forEach(function (d) { m['ins_' + d.name] = d.values && d.values[0] ? fbNum_(d.values[0].value) : ''; });
    });
  }
  return items;
}

function syncInstagram_(acc, full) { var a = arguments; return locked_(function () { return syncInstagramImpl_.apply(null, a); }, 240000); }
function syncInstagramImpl_(acc, full) {
  var fb = IG_OF[acc], pt = PROPS.getProperty('FB_PT_' + fb), ig = PROPS.getProperty('IG_ID_' + acc);
  if (!ig) throw new Error(IG_NAMES[acc] + ' ยังไม่ได้เชื่อม');
  if (PROPS.getProperty('IG_FMT_' + acc) !== IG_FMT) full = true; // re-pull the year once when what we store changes
  if (!pt) throw new Error('เชื่อม ' + FB_NAMES[fb] + ' ใหม่ก่อน (Instagram ใช้สิทธิ์ของเพจ Facebook)');
  try {
    var year = +PROPS.getProperty('YEAR');
    var end = new Date(Date.now() - 86400000);
    if (end.getFullYear() > year) end = new Date(year, 11, 31);
    var start = full ? new Date(year, 0, 1) : new Date(Math.max(new Date(year, 0, 1).getTime(), new Date(end.getFullYear(), end.getMonth() - 1, 1).getTime()));
    if (end < start) return;

    // 1) month totals
    var rows = [], months = [];
    for (var m = start.getMonth(); m <= end.getMonth(); m++) {
      var ms = new Date(year, m, 1), me = new Date(Math.min(new Date(year, m + 1, 0).getTime(), end.getTime()));
      if (ms < start) ms = start;
      var ym = Utilities.formatDate(ms, TZ, 'yyyy-MM'), t = igTotals_(acc, ig, pt, ms, me);
      months.push(ym);
      if (m === start.getMonth()) igDebug_(acc, 'totals_' + ym, t);
      if (t.views != null) rows.push([ym, 'views', t.views]);
      if (t.total_interactions != null) rows.push([ym, 'inter', t.total_interactions]);
      ['likes', 'comments', 'shares', 'saves'].forEach(function (k) { if (t[k] != null) rows.push([ym, k, t[k]]); });
      if (t.follows != null) rows.push([ym, 'nf', t.follows - (t.unfollows || 0)]);
      if (t.views && t.total_interactions != null) rows.push([ym, 'er', Math.round(t.total_interactions / t.views * 10000) / 100]);
    }

    // 2) Reels / videos → clips table
    var clips = readTable_('clips'), cIdx = index_(clips, ['account', 'id']), ts = now_(), mediaOk = false;
    try {
      var igList = igMedia_(acc, ig, pt, start), igSeen = {};
      igList.forEach(function (v) {
        igSeen[String(v.id)] = true;
        var key = acc + '|' + v.id, row = cIdx[key], title = String(v.caption || '').split('\n')[0].slice(0, 150) || 'Reel';
        if (!row) { row = { account: acc, id: v.id, type: '', product: '', boosted: false }; clips.push(row); cIdx[key] = row; }
        row.title = title; row.url = v.permalink || '';
        row.posted = Utilities.formatDate(new Date(v.timestamp), TZ, 'yyyy-MM-dd HH:mm');
        row.views = v.ins_views !== undefined && v.ins_views !== '' ? v.ins_views : (v.ins_reach !== undefined ? v.ins_reach : row.views || 0);
        row.likes = v.like_count != null ? v.like_count : ''; row.comments = v.comments_count != null ? v.comments_count : '';
        row.shares = v.ins_shares !== undefined ? v.ins_shares : ''; row.saves = v.ins_saved !== undefined ? v.ins_saved : '';
        if (!row.type) row.type = ttGuessType(title);
        row.thumb = v.thumbnail_url || (v.media_type !== 'VIDEO' ? v.media_url : '') || row.thumb || '';
        row.format = v.media_product_type === 'REELS' ? 'Reel' : v.media_type === 'CAROUSEL_ALBUM' ? 'อัลบั้ม' : v.media_type === 'IMAGE' ? 'รูปภาพ' : v.media_type === 'VIDEO' ? 'วิดีโอ' : 'อื่นๆ';
        row.source = 'instagram-api'; row.updated_at = ts;
      });
      if (igList.complete) {
        var igFrom = Utilities.formatDate(start, TZ, 'yyyy-MM-dd');
        markRemoved_(clips, acc, igSeen, function (c) { return c.source === 'instagram-api' && String(c.posted) >= igFrom; }, ts, 'instagram');
      }
      writeTable_('clips', clips);
      mediaOk = true;
    } catch (e) { if (e.fbCode === 190) throw e; log_('instagram', acc, 'warn', 'ดึงรายคลิปไม่ได้: ' + e.message); }
    if (mediaOk || clips.some(function (c) { return c.account === acc; })) {
      months.forEach(function (ym) {
        var inMonth = clips.filter(function (c) { return c.account === acc && !c.removed && String(c.posted).slice(0, 7) === ym; });
        rows.push([ym, 'output', inMonth.filter(function (c) { return c.format === 'Reel' || c.format === 'วิดีโอ' || !c.format; }).length]); // clips (Reels + videos)
        rows.push([ym, 'posts_all', inMonth.length]);
      });
    }

    // 3) keep months that were not refreshed this time
    var keep = readTable_('monthly').filter(function (r) { return r.account === acc && r.source === 'instagram-api' && months.indexOf(String(r.month)) < 0; })
      .map(function (r) { return [String(r.month), r.key, r.value]; });
    replaceMonthly_(acc, 'instagram-api', keep.concat(rows));

    // follower count right now
    try {
      var u = fbGraph_(ig, { fields: 'username,followers_count' }, pt);
      PROPS.setProperty('IG_FOLLOWERS_' + acc, String(u.followers_count || ''));
      if (u.username) PROPS.setProperty('IG_USER_' + acc, u.username);
    } catch (e) { if (e.fbCode === 190) throw e; }
    PROPS.setProperty('LAST_OK_' + acc, now_());
    PROPS.deleteProperty('LAST_ERR_' + acc);
    if (full) PROPS.setProperty('IG_FMT_' + acc, IG_FMT);
    log_('instagram', acc, 'ok', (full ? 'ดึงย้อนหลัง ' : 'ดึงข้อมูล ') + ymd_(start) + ' ถึง ' + ymd_(end));
  } catch (e) {
    var msg = e.fbCode === 190 ? 'สิทธิ์ Facebook/Instagram หมดอายุ กดเชื่อม Facebook ใหม่ที่หน้าตั้งค่า' : e.message;
    PROPS.setProperty('LAST_ERR_' + acc, String(msg).slice(0, 300));
    log_('instagram', acc, 'error', msg);
    throw new Error(msg);
  }
}

/* ================================================================== TikTok API (Display API, Login Kit for Web)
 * The brand account logs in once from the dashboard; the script then pulls followers, total likes and
 * per-video views/likes/comments/shares every hour. Works in the app's Sandbox for the accounts added as target users.
 * Needs (set from the dashboard): Client key + Client secret, and the web app /exec URL as Login Kit redirect URI.
 */
var TT_API = 'https://open.tiktokapis.com/v2/';
var TT_SCOPES = 'user.info.basic,user.info.profile,user.info.stats,video.list';
var TT_NAMES = { 'tt-eloop': 'TikTok Eloop', 'tt-moov': 'TikTok Moov' };

function saveTtApp_(b) {
  var key = String(b.clientKey || '').trim(), sec = String(b.secret || '').trim(), url = String(b.redirect || '').trim();
  if (key && !/^[A-Za-z0-9]{8,40}$/.test(key)) throw new Error('Client key ไม่ถูกต้อง');
  if (!key && !PROPS.getProperty('TTAPI_KEY')) throw new Error('ใส่ Client key');
  if (!sec && !PROPS.getProperty('TTAPI_SECRET')) throw new Error('ใส่ Client secret');
  if (/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) PROPS.setProperty('WEBAPP_URL', url);
  if (key) PROPS.setProperty('TTAPI_KEY', key);
  if (sec) PROPS.setProperty('TTAPI_SECRET', sec);
  log_('settings', '', 'ok', 'บันทึกกุญแจ TikTok จากหน้าเว็บ');
  return { ok: true };
}

function ttStartConnect_(acc) {
  if (!TT_NAMES[acc]) throw new Error('ไม่รู้จักบัญชี ' + acc);
  var key = PROPS.getProperty('TTAPI_KEY'), redirect = PROPS.getProperty('WEBAPP_URL');
  if (!key || !PROPS.getProperty('TTAPI_SECRET')) throw new Error('ยังไม่ได้ใส่กุญแจ TikTok (Client key และ Client secret)');
  if (!redirect) throw new Error('ระบบยังไม่รู้ลิงก์เว็บแอป กด บันทึกกุญแจ TikTok อีกครั้ง');
  var state = Utilities.getUuid();
  CacheService.getScriptCache().put('oauth_' + state, 'tt:' + acc, 3600);
  return { ok: true, url: 'https://www.tiktok.com/v2/auth/authorize/?' + qs_({ client_key: key, scope: TT_SCOPES, response_type: 'code', redirect_uri: redirect, state: state }) };
}

function ttTokenCall_(params) {
  params.client_key = PROPS.getProperty('TTAPI_KEY'); params.client_secret = PROPS.getProperty('TTAPI_SECRET');
  var res = UrlFetchApp.fetch(TT_API + 'oauth/token/', { method: 'post', payload: params, muteHttpExceptions: true,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' } });
  var j = {}; try { j = JSON.parse(res.getContentText() || '{}'); } catch (e) { /* not JSON */ }
  if (!j.access_token) { var err = new Error('TikTok: ' + (j.error_description || j.error || ('HTTP ' + res.getResponseCode()))); err.ttAuth = true; throw err; }
  return j;
}

function ttCall_(acc, method, path, body) {
  var at = CacheService.getScriptCache().get('ttat_' + acc);
  if (!at) {
    var rt = PROPS.getProperty('TTAPI_RT_' + acc);
    if (!rt) throw new Error(TT_NAMES[acc] + ' ยังไม่ได้เชื่อม TikTok API');
    var t = ttTokenCall_({ grant_type: 'refresh_token', refresh_token: rt });
    if (t.refresh_token) PROPS.setProperty('TTAPI_RT_' + acc, t.refresh_token); // TikTok rotates refresh tokens
    at = t.access_token;
    CacheService.getScriptCache().put('ttat_' + acc, at, Math.max(60, Math.min(21600, (t.expires_in || 3600) - 300)));
  }
  var opt = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + at } };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch(TT_API + path, opt), j = {};
  try { j = JSON.parse(res.getContentText() || '{}'); } catch (e) { /* not JSON */ }
  if (res.getResponseCode() >= 400 || (j.error && j.error.code && j.error.code !== 'ok')) {
    var err = new Error('TikTok: ' + ((j.error && (j.error.message || j.error.code)) || ('HTTP ' + res.getResponseCode())));
    err.ttAuth = res.getResponseCode() === 401 || /access_token|scope/i.test((j.error && j.error.code) || '');
    throw err;
  }
  return j.data || {};
}

/** TikTok redirects back to the web app with ?code=...&state=... */
function ttHandleCallback_(p, acc) {
  var page = function (ok, msg) {
    return HtmlService.createHtmlOutput('<div style="font:16px/1.6 \'IBM Plex Sans Thai\',Arial,sans-serif;max-width:520px;margin:48px auto;padding:0 16px">' +
      '<h2 style="margin:0 0 8px">' + (ok ? 'เชื่อม TikTok สำเร็จ' : 'เชื่อม TikTok ไม่สำเร็จ') + '</h2><p>' + msg + '</p>' +
      '<p><a href="' + SITE_URL + '" target="_top" style="display:inline-block;padding:9px 16px;border-radius:8px;background:#5b5bd6;color:#fff;text-decoration:none;font-weight:600">กลับไปหน้าแดชบอร์ด</a></p></div>').setTitle('เชื่อม TikTok');
  };
  CacheService.getScriptCache().remove('oauth_' + p.state);
  if (p.error) return page(false, 'TikTok แจ้งว่า: ' + esc_(p.error_description || p.error) + ' (ถ้ากดยกเลิกไป ให้เริ่มใหม่แล้วกดอนุญาต)');
  try {
    var t = ttTokenCall_({ grant_type: 'authorization_code', code: p.code, redirect_uri: PROPS.getProperty('WEBAPP_URL') });
    CacheService.getScriptCache().put('ttat_' + acc, t.access_token, Math.max(60, Math.min(21600, (t.expires_in || 3600) - 300)));
    var u = ttUserInfo_(acc, t.access_token);
    var handle = String(u.username || '').toLowerCase(), byHandle = TT_HANDLES[handle];
    if (byHandle && byHandle !== acc) return page(false, 'บัญชีที่ล็อกอินคือ @' + esc_(u.username) + ' ซึ่งเป็นของ ' + TT_NAMES[byHandle] + ' ลองใหม่แล้วล็อกอินบัญชีของ ' + TT_NAMES[acc]);
    var locked = PROPS.getProperty('TTAPI_OPENID_' + acc);
    if (locked && locked !== t.open_id) return page(false, TT_NAMES[acc] + ' เชื่อมไว้กับบัญชีอื่นแล้ว ถ้าจะเปลี่ยน ให้กด ยกเลิกการเชื่อม ที่หน้าตั้งค่าก่อน');
    var o = {}; o['TTAPI_RT_' + acc] = t.refresh_token; o['TTAPI_OPENID_' + acc] = t.open_id; o['TTAPI_USER_' + acc] = u.username || u.display_name || '';
    PROPS.setProperties(o);
    PROPS.deleteProperty('TTAPI_ERR_' + acc);
    ttEnsureTrigger_();
    try { syncTikTokApi_(acc); } catch (e) { /* the hourly job retries */ }
    log_('tiktok-connect', acc, 'ok', 'เชื่อมกับ @' + (u.username || u.display_name));
    return page(true, TT_NAMES[acc] + ' เชื่อมกับ <b>@' + esc_(u.username || u.display_name || '') + '</b> แล้ว ระบบอัปเดตผู้ติดตาม ถูกใจรวม และยอดรายคลิปให้ทุกชั่วโมง');
  } catch (e) {
    log_('tiktok-connect', acc, 'error', e.message);
    return page(false, esc_(e.message));
  }
}

function ttUserInfo_(acc, at) {
  var fields = 'open_id,display_name,username,follower_count,following_count,likes_count,video_count';
  if (at) {
    var res = UrlFetchApp.fetch(TT_API + 'user/info/?fields=' + fields, { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + at } });
    var j = JSON.parse(res.getContentText() || '{}');
    if (j.error && j.error.code && j.error.code !== 'ok') throw new Error('TikTok: ' + (j.error.message || j.error.code));
    return (j.data && j.data.user) || {};
  }
  return (ttCall_(acc, 'get', 'user/info/?fields=' + fields).user) || {};
}

function ttEnsureTrigger_() {
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'syncTikTokApiAll'; });
  if (!has) ScriptApp.newTrigger('syncTikTokApiAll').timeBased().everyHours(1).create();
}

/** Hourly job. */
function syncTikTokApiAll() {
  var errors = [];
  Object.keys(TT_NAMES).forEach(function (acc) {
    if (!PROPS.getProperty('TTAPI_RT_' + acc)) return;
    try { syncTikTokApi_(acc); } catch (e) { errors.push(TT_NAMES[acc] + ': ' + e.message); }
  });
  var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (errors.length && PROPS.getProperty('TTAPI_NOTIFIED') !== today) { // at most one email a day
    PROPS.setProperty('TTAPI_NOTIFIED', today);
    notify_('SOCIAL ONE: ดึงข้อมูล TikTok API ไม่สำเร็จ', errors.join('\n'));
  }
  // second hourly path for today's clip snapshots (once a day; the file import can be blocked by the lock)
  try { intelDaily_(); } catch (e) { log_('intel', '', 'error', e.message); }
}

function syncTtWeb_(acc) {
  var ids = acc ? [acc] : Object.keys(TT_NAMES), out = [];
  ids.forEach(function (id) {
    if (!TT_NAMES[id]) throw new Error('ไม่รู้จักบัญชี ' + id);
    if (!PROPS.getProperty('TTAPI_RT_' + id)) { out.push(TT_NAMES[id] + ': ยังไม่ได้เชื่อม'); return; }
    try { syncTikTokApi_(id); out.push(TT_NAMES[id] + ': ดึงสำเร็จ'); } catch (e) { out.push(TT_NAMES[id] + ': ' + e.message); }
  });
  return { ok: true, report: out };
}

function ttDisconnect_(acc) {
  if (!TT_NAMES[acc]) throw new Error('ไม่รู้จักบัญชี ' + acc);
  ['TTAPI_RT_', 'TTAPI_OPENID_', 'TTAPI_USER_', 'TTAPI_OK_', 'TTAPI_ERR_', 'TTAPI_LIVE_'].forEach(function (k) { PROPS.deleteProperty(k + acc); });
  CacheService.getScriptCache().remove('ttat_' + acc);
  log_('tiktok-connect', acc, 'ok', 'ยกเลิกการเชื่อม TikTok API');
  return { ok: true };
}

/** Followers, total likes and this year's videos (lifetime counts at the time of the call). */
function syncTikTokApi_(acc) { var a = arguments; return locked_(function () { return syncTikTokApiImpl_.apply(null, a); }, 240000); }
function syncTikTokApiImpl_(acc) {
  try {
    var u = ttUserInfo_(acc), now = now_();
    PROPS.setProperty('TTAPI_LIVE_' + acc, JSON.stringify({ followers: u.follower_count, likes: u.likes_count, videos: u.video_count, at: now }));
    if (u.username) PROPS.setProperty('TTAPI_USER_' + acc, u.username);

    // today's follower count → daily table (gives a day-by-day follower history from now on)
    var daily = readTable_('daily'), dIdx = index_(daily, ['date', 'account']), today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    var drow = dIdx[today + '|' + acc];
    if (!drow) { drow = { date: today, account: acc, source: 'tiktok-api' }; daily.push(drow); }
    drow.followers = u.follower_count; drow.updated_at = now;
    writeTable_('daily', daily);

    // videos posted this year
    var year = +PROPS.getProperty('YEAR'), since = new Date(year, 0, 1).getTime() / 1000, vids = [], cursor = null, listed = false;
    for (var guard = 0; guard < 60; guard++) {
      var d = ttCall_(acc, 'post', 'video/list/?fields=id,title,video_description,create_time,share_url,cover_image_url,view_count,like_count,comment_count,share_count,duration',
        cursor ? { max_count: 20, cursor: cursor } : { max_count: 20 });
      var older = false;
      (d.videos || []).forEach(function (v) { if (v.create_time >= since) vids.push(v); else older = true; });
      if (older || !d.has_more) { listed = true; break; }
      cursor = d.cursor;
    }
    var clips = readTable_('clips'), cIdx = index_(clips, ['account', 'id']), handle = PROPS.getProperty('TTAPI_USER_' + acc) || '';
    vids.forEach(function (v) {
      var id = String(v.id), key = acc + '|' + id, row = cIdx[key], title = String(v.title || v.video_description || '').split('\n')[0].slice(0, 150) || 'TikTok';
      if (row && String(row.removed || '').indexOf('file') === 0) return; // left out of the TikTok Studio file: keep no data for it
      if (!row) {
        row = { account: acc, id: id, type: ttGuessType(title), product: '', boosted: false, saves: '' };
        row.title = title;
        row.url = handle ? 'https://www.tiktok.com/@' + handle + '/video/' + id : (v.share_url || '');
        row.posted = Utilities.formatDate(new Date(v.create_time * 1000), TZ, 'yyyy-MM-dd HH:mm');
        clips.push(row); cIdx[key] = row;
      }
      if (!row.title) row.title = title;
      if (!row.url) row.url = handle ? 'https://www.tiktok.com/@' + handle + '/video/' + id : (v.share_url || '');
      // counts only grow: keep the larger of the file and the API number
      [['views', 'view_count'], ['likes', 'like_count'], ['comments', 'comment_count'], ['shares', 'share_count']].forEach(function (f) {
        if (v[f[1]] != null) row[f[0]] = Math.max(Number(row[f[0]]) || 0, Number(v[f[1]]) || 0);
      });
      if (v.cover_image_url) row.thumb = v.cover_image_url;
      if (v.duration != null) row.duration = +v.duration;
      row.updated_at = now; if (!row.source) row.source = 'tiktok-api'; row.format = row.format || 'วิดีโอ';
    });
    // clips deleted on TikTok (file imports included): the API lists every video of the year
    if (listed) {
      var ttSeen = {};
      vids.forEach(function (v) { ttSeen[String(v.id)] = true; });
      markRemoved_(clips, acc, ttSeen, function (c) { return String(c.posted).slice(0, 4) === String(year); }, now, 'tiktok-api');
    }
    writeTable_('clips', clips);
    // clip counts per month follow the new clips
    replaceMonthly_(acc, 'tiktok-file', tiktokMonthly_(acc, daily, clips));
    PROPS.setProperty('TTAPI_OK_' + acc, now);
    PROPS.deleteProperty('TTAPI_ERR_' + acc);
  } catch (e) {
    var msg = e.ttAuth ? 'สิทธิ์ TikTok หมดอายุหรือถูกยกเลิก กดเชื่อม TikTok ใหม่ที่หน้าตั้งค่า (' + e.message + ')' : e.message;
    PROPS.setProperty('TTAPI_ERR_' + acc, String(msg).slice(0, 300));
    log_('tiktok-api', acc, 'error', msg);
    throw new Error(msg);
  }
}

