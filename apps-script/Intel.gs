/**
 * SOCIAL ONE — Social Intelligence (backend)
 *
 * Three tabs of their own, separate from the clips data:
 *   social_comments  comment text from the brands' own channels, one row per comment (comment_id is unique)
 *   clip_snapshots   one row per clip per day (clips posted in the last 60 days), so growth can be measured over time
 *   saved_ideas      content ideas the team saved from the Home page
 *
 * Which platform can give comment text (checked 2026-12-15, see INTEL-TH.md):
 *   YouTube    commentThreads.list. The team's channel connection is read-only (youtube.readonly) and YouTube refuses it
 *              ("insufficient authentication scopes"), so comments are read with a YouTube Data API key that the team adds
 *              on the website (public comments on public clips only). 1 quota unit per request.
 *   Facebook   needs the pages_read_user_content permission in the team's Meta app, then a reconnect  → Permission Required
 *   Instagram  needs instagram_manage_comments in the team's Meta app, then a reconnect             → Permission Required
 *   TikTok     the connected API gives comment counts only, no text                                   → Not Available
 *
 * Sentiment, type and topic come from keyword rules (classifyComment_), so the team can see why a comment got its label.
 * The rules run again over every stored comment on each run, so a rule change also updates older comments.
 */

var CMT_DAYS = 30;        // read comments on clips posted in the last 30 days
var CMT_KEEP_DAYS = 180;  // comments older than this leave the sheet
var CMT_MAX_PAGES = 5;    // per clip per run (100 comments a page)
var SNAP_DAYS = 60;       // snapshot clips posted in the last 60 days
var SNAP_KEEP_DAYS = 70;  // snapshots older than this leave the sheet
var CMT_ACCOUNTS = ['yt-eloop', 'yt-moov', 'fb-eloop', 'fb-moov', 'ig-eloop', 'ig-moov', 'tt-eloop', 'tt-moov'];
var CMT_PLAT = { yt: 'YouTube', fb: 'Facebook', ig: 'Instagram', tt: 'TikTok' };

/* ------------------------------------------------------------------ rules: sentiment, type, topic */

// [key, label, keywords]. Short Latin keywords (pd, qc, vs) only match as whole words.
var CMT_TOPICS = [
  ['battery', 'ความจุแบตเตอรี่', ['ความจุ', 'mah', 'แอมป์', 'battery', 'capacity', 'แบตอึด', 'แบตหมด', 'ชาร์จได้กี่รอบ', 'กี่รอบ', 'ใช้ได้กี่วัน', 'ใช้ได้นาน', '10000', '20000', '30000', '40000']],
  ['fast_charge', 'ชาร์จเร็ว (PD/QC)', ['ชาร์จเร็ว', 'ชาร์จไว', 'ชาร์จช้า', 'ชาร์จนาน', 'fast charge', 'fast charging', 'pd', 'qc', 'วัตต์', 'watt', '20w', '22.5w', '30w', '45w', '65w', '100w', '140w']],
  ['travel', 'เดินทาง / ขึ้นเครื่องบิน', ['เครื่องบิน', 'ขึ้นเครื่อง', 'สนามบิน', 'สายการบิน', 'เที่ยว', 'เดินทาง', 'travel', 'flight', 'airline', 'แคมป์']],
  ['compat', 'ใช้กับอุปกรณ์ / รุ่นที่รองรับ', ['iphone', 'ไอโฟน', 'ipad', 'ไอแพด', 'samsung', 'ซัมซุง', 'android', 'แอนดรอย', 'macbook', 'แมคบุ๊ค', 'โน้ตบุ๊ก', 'โน๊ตบุ๊ค', 'notebook', 'laptop', 'type-c', 'type c', 'usb-c', 'lightning', 'รองรับ', 'ใช้กับ', 'apple watch', 'airpods', 'nintendo']],
  ['heat', 'ความร้อนขณะชาร์จ', ['ร้อน', 'อุณหภูมิ', 'heat', 'overheat']],
  ['price', 'ราคา / โปรโมชัน', ['ราคา', 'โปรโมชั่น', 'โปรโมชัน', 'ส่วนลด', 'ลดราคา', 'แพง', 'ราคาถูก', 'ถูกมาก', 'ถูกจัง', 'คูปอง', 'โค้ดส่วนลด', 'บาท', 'price', 'discount', 'sale']],
  ['buy', 'ช่องทางซื้อ', ['ซื้อ', 'สั่งซื้อ', 'ที่ไหน', 'ลิงก์', 'ลิ้ง', 'link', 'shopee', 'lazada', 'ช้อปปี้', 'ลาซาด้า', 'ร้านไหน', 'หน้าร้าน', 'สาขา', 'tiktok shop', 'หาซื้อ', 'มีขาย']],
  ['quality', 'คุณภาพ / ประกัน', ['ทนทาน', 'ทนมาก', 'ทนดี', 'เสียแล้ว', 'เสียง่าย', 'เสียไว', 'พัง', 'บวม', 'ประกัน', 'เคลม', 'warranty', 'ซ่อม', 'คุณภาพ', 'ชาร์จไม่เข้า']],
  ['compare', 'รีวิว / เปรียบเทียบรุ่น', ['รีวิว', 'review', 'เทียบ', 'vs', 'ต่างกัน', 'ดีกว่า', 'รุ่นไหน', 'ตัวไหนดี', 'อันไหนดี', 'compare']],
  ['design', 'ดีไซน์ / ขนาด / สี', ['ดีไซน์', 'design', 'ขนาด', 'น้ำหนัก', 'พกพา', 'บางเบา', 'บางมาก', 'ตัวเล็ก', 'เล็กดี', 'สีอะไร', 'มีสี', 'สีอื่น', 'หลายสี', 'สีดำ', 'สีขาว', 'สีชมพู', 'สีฟ้า', 'สวย', 'น่ารัก']],
  ['wireless', 'ไร้สาย / แม่เหล็ก', ['แม่เหล็ก', 'magsafe', 'แมกเซฟ', 'ไร้สาย', 'wireless', 'magnetic']],
];
var CMT_NEG = ['แย่', 'ห่วย', 'พัง', 'บวม', 'ผิดหวัง', 'ไม่ดี', 'ไม่โอเค', 'ไม่เข้า', 'ไม่ติด', 'ช้ามาก', 'ร้อนมาก', 'เสียแล้ว', 'เสียง่าย', 'เสียไว', 'เคลม', 'ปัญหา',
  'ไม่ชอบ', 'ไม่คุ้ม', 'ไม่สวย', 'ไม่ประทับใจ', 'แพงไป', 'แพงมาก', 'หลอก', 'โกง', 'ไม่ตอบ', 'ไม่ได้ของ', 'ของปลอม', 'bad', 'worst', 'broken', 'terrible', 'poor', '👎', '😡', '😤'];
var CMT_POS = ['ดีมาก', 'ดีจัง', 'ดีเลย', 'ดีงาม', 'ใช้ดี', 'ของดี', 'ชอบ', 'เยี่ยม', 'สุดยอด', 'ปัง', 'เจ๋ง', 'คุ้ม', 'ประทับใจ', 'รัก', 'เลิฟ', 'เร็วมาก', 'ทนมาก', 'ทนดี',
  'แนะนำเลย', 'เริ่ด', 'สวย', 'น่ารัก', 'good', 'great', 'love', 'nice', 'awesome', 'amazing', 'perfect', '👍', '❤', '😍', '🔥', '🥰', '💯', '👏'];
var CMT_QUESTION = ['?', '？', 'ไหม', 'มั้ย', 'มั๊ย', 'หรือเปล่า', 'รึเปล่า', 'ป่าว', 'ยังไง', 'อย่างไร', 'เท่าไร', 'เท่าไหร่', 'กี่', 'ที่ไหน', 'ทำไม', 'อะไร', 'หรอ', 'เหรอ', 'ได้รึ', 'ตัวไหน', 'อันไหน', 'รุ่นไหน', 'แบบไหน',
  'how ', 'what ', 'where ', 'which ', 'can i', 'does it', 'is it'];
var CMT_INTEREST = ['ราคา', 'ซื้อ', 'สนใจ', 'อยากได้', 'ลิงก์', 'ลิ้ง', 'link', 'cf', 'จอง', 'โปรโมชั่น', 'โปรโมชัน', 'ส่วนลด', 'มีขาย', 'ขายที่', 'shopee', 'lazada', 'ช้อปปี้', 'ลาซาด้า',
  'หาซื้อ', 'price', 'buy', 'สั่งได้'];
var CMT_SUGGEST = ['อยากให้', 'ควรจะ', 'น่าจะทำ', 'ขอให้', 'ฝากทำ', 'ทำรุ่น', 'ทำสี', 'ออกรุ่น', 'เพิ่มสี', 'เพิ่มรุ่น', 'แนะนำให้', 'อยากได้แบบ', 'suggest', 'please make', 'should make'];

function cmtHas_(t, kw) {
  if (/^[a-z]{1,3}$/.test(kw)) return new RegExp('(^|[^a-z])' + kw + '([^a-z]|$)').test(t);
  return t.indexOf(kw) >= 0;
}
function cmtCount_(t, list) { return list.filter(function (k) { return cmtHas_(t, k); }).length; }

/** → { sentiment: positive|negative|neutral, intent: question|product_interest|suggestion|positive|negative|neutral|other, topics: [key] } */
function classifyComment_(text) {
  var t = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  var words = t.replace(/https?:\/\/\S+|@\S+/g, '').replace(/[^a-z0-9฀-๿]/g, '');
  var topics = CMT_TOPICS.filter(function (x) { return x[2].some(function (k) { return cmtHas_(t, k); }); }).map(function (x) { return x[0]; });
  // "ไม่ชอบ", "ไม่ค่อยดี" … count as negative, not positive
  var unNeg = t.replace(/ไม่(ค่อย)?\s*(ชอบ|ดี|คุ้ม|สวย|เร็ว|ทน|ประทับใจ|โอเค|รัก)/g, ' ');
  var negT = t.replace(/ไม่มีปัญหา|ไม่เคยพัง|ไม่เคยเสีย|ไม่ร้อน|ไม่แพง/g, ' ');
  var neg = cmtCount_(negT, CMT_NEG), pos = cmtCount_(unNeg, CMT_POS) + (negT !== t ? 1 : 0);
  var sentiment = neg > pos ? 'negative' : pos > neg ? 'positive' : (neg ? 'negative' : 'neutral');
  var intent;
  if (words.length < 2) intent = 'other';
  else if (cmtCount_(t, CMT_INTEREST)) intent = 'product_interest';
  else if (cmtCount_(t, CMT_QUESTION)) intent = 'question';
  else if (cmtCount_(t, CMT_SUGGEST)) intent = 'suggestion';
  else intent = sentiment;
  return { sentiment: sentiment, intent: intent, topics: topics };
}

/* ------------------------------------------------------------------ status per account */

function cmtState_(acc) { try { return JSON.parse(PROPS.getProperty('CMT_' + acc) || 'null'); } catch (e) { return null; } }
function cmtSetState_(acc, o) { PROPS.setProperty('CMT_' + acc, JSON.stringify(o)); }

/** What the website shows per account: ok | pending | permission | na | error, plus what is needed. */
function cmtStatus_(acc) {
  var p = acc.slice(0, 2), st = cmtState_(acc) || {};
  if (p === 'tt') return { status: 'na', need: 'API ที่เชื่อมอยู่ให้เฉพาะจำนวนคอมเมนต์ ไม่มีข้อความคอมเมนต์' };
  if (p === 'fb') return { status: 'permission', need: 'ต้องเพิ่มสิทธิ์ pages_read_user_content ในแอป Meta แล้วเชื่อม Facebook ใหม่' };
  if (p === 'ig') return { status: 'permission', need: 'ต้องเพิ่มสิทธิ์ instagram_manage_comments ในแอป Meta แล้วเชื่อม Instagram ใหม่' };
  // YouTube
  var key = !!PROPS.getProperty('YT_API_KEY');
  if (!key) return { status: 'permission', need: 'ต้องใส่ YouTube API key (สิทธิ์ที่เชื่อมช่องไว้อ่านคอมเมนต์ไม่ได้)', lastOk: st.lastOk || null };
  if (st.status === 'error') return { status: 'error', error: st.error, lastOk: st.lastOk || null, lastRun: st.lastRun || null };
  if (!st.lastOk) return { status: 'pending', need: 'ใส่ API key แล้ว รอดึงคอมเมนต์รอบแรก' };
  return { status: 'ok', lastOk: st.lastOk, lastRun: st.lastRun || null, added: st.added || 0 };
}

/* ------------------------------------------------------------------ YouTube comments */

function cmtYtFetch_(params) {
  var key = PROPS.getProperty('YT_API_KEY');
  if (!key) { var e0 = new Error('ยังไม่ได้ใส่ YouTube API key'); e0.reason = 'nokey'; throw e0; }
  var url = 'https://www.googleapis.com/youtube/v3/commentThreads?' + qs_(params) + '&key=' + encodeURIComponent(key);
  for (var i = 0; ; i++) {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true }), code = res.getResponseCode(), body = {};
    try { body = JSON.parse(res.getContentText() || '{}'); } catch (err) { /* not JSON */ }
    if (code < 400) return body;
    var er = body.error || {}, reason = (er.errors && er.errors[0] && er.errors[0].reason) || '';
    if ((code === 429 || code >= 500) && i < 2) { Utilities.sleep(1500 * (i + 1)); continue; } // retry twice
    var e = new Error('YouTube ' + code + ': ' + (er.message || 'ไม่ทราบสาเหตุ')); e.code = code; e.reason = reason; throw e;
  }
}

/** Read new comments on the account's recent clips. Adds rows to `rows` (dedup by comment_id). Returns the number added. */
function cmtSyncYt_(acc, clips, rows, seen) {
  var brand = acc.indexOf('eloop') >= 0 ? 'Eloop' : 'Moov', since = ymd_(new Date(Date.now() - CMT_DAYS * 864e5)), fetched = now_();
  var chRow = readTable_('yt_channel').filter(function (r) { return r.account === acc; })[0], channelId = chRow ? String(chRow.channel_id) : '';
  var vids = clips.filter(function (c) {
    return c.account === acc && !c.removed && String(c.posted).slice(0, 10) >= since && !(c.comments !== '' && +c.comments === 0);
  }).sort(function (a, b) { return String(b.posted).localeCompare(String(a.posted)); });
  var added = 0, skipped = 0;
  for (var v = 0; v < vids.length; v++) {
    if (timeLeft_() < 45000) { log_('comments', acc, 'warn', 'หยุดดึงคอมเมนต์ก่อนครบ เพราะเวลาใกล้หมด (ทำต่อรอบหน้า)'); break; }
    var c = vids[v], token = '', stop = false;
    for (var pg = 0; pg < CMT_MAX_PAGES && !stop; pg++) {
      var r;
      try { r = cmtYtFetch_({ part: 'snippet', videoId: c.id, maxResults: 100, order: 'time', textFormat: 'plainText', pageToken: token }); }
      catch (e) {
        if (e.reason === 'commentsDisabled' || e.code === 404) { skipped++; break; }
        throw e;
      }
      (r.items || []).forEach(function (it) {
        var s = it.snippet && it.snippet.topLevelComment && it.snippet.topLevelComment.snippet;
        if (!s) return;
        var id = String(it.id);
        if (seen[id]) { stop = true; return; } // newest first: the rest are stored already
        if (channelId && s.authorChannelId && s.authorChannelId.value === channelId) return; // the brand's own comments are not customer voice
        seen[id] = true; added++;
        rows.push({ comment_id: id, platform: 'YouTube', brand: brand, account: acc, clip_id: String(c.id), clip_title: String(c.title || '').slice(0, 200),
          comment_text: String(s.textOriginal || s.textDisplay || '').slice(0, 1000), created_at: Utilities.formatDate(new Date(s.publishedAt), TZ, 'yyyy-MM-dd HH:mm'),
          like_count: +s.likeCount || 0, reply_count: +(it.snippet.totalReplyCount || 0), fetched_at: fetched,
          source_url: 'https://www.youtube.com/watch?v=' + encodeURIComponent(c.id) + '&lc=' + encodeURIComponent(id) });
      });
      token = r.nextPageToken || '';
      if (!token) break;
    }
  }
  return { added: added, clips: vids.length, skipped: skipped };
}

/** Read comments for every platform that allows it, then label every stored comment again. */
function syncComments_() {
  var cache = CacheService.getScriptCache();
  if (cache.get('cmt_run')) return ['ดึงคอมเมนต์กำลังทำงานอยู่แล้ว'];
  cache.put('cmt_run', '1', 300);
  var report = [];
  try {
    var keep = ymd_(new Date(Date.now() - CMT_KEEP_DAYS * 864e5));
    var rows = readTable_('social_comments').filter(function (r) { return String(r.created_at).slice(0, 10) >= keep; }), seen = {};
    rows.forEach(function (r) { seen[String(r.comment_id)] = true; });
    var clips = readTable_('clips');
    ['yt-eloop', 'yt-moov'].forEach(function (acc) {
      var st = cmtState_(acc) || {};
      if (!PROPS.getProperty('YT_API_KEY')) return;
      try {
        var r = cmtSyncYt_(acc, clips, rows, seen);
        cmtSetState_(acc, { status: 'ok', lastOk: now_(), lastRun: now_(), added: r.added });
        log_('comments', acc, 'ok', 'คอมเมนต์ใหม่ ' + r.added + ' รายการ จาก ' + r.clips + ' คลิป' + (r.skipped ? ' (ปิดคอมเมนต์ ' + r.skipped + ' คลิป)' : ''));
        report.push(YT_NAMES[acc] + ': คอมเมนต์ใหม่ ' + r.added + ' รายการ จาก ' + r.clips + ' คลิป');
      } catch (e) {
        var msg = e.reason === 'quotaExceeded' ? 'โควตา YouTube วันนี้หมดแล้ว ระบบจะลองใหม่พรุ่งนี้'
          : (e.code === 400 || e.reason === 'keyInvalid') ? 'YouTube API key ใช้ไม่ได้ ตรวจว่าคัดลอกครบ และเปิด YouTube Data API v3 ในโปรเจกต์เดียวกัน' : e.message;
        cmtSetState_(acc, { status: 'error', error: msg, lastOk: st.lastOk || null, lastRun: now_() });
        log_('comments', acc, 'error', msg);
        report.push(YT_NAMES[acc] + ': ' + msg);
      }
    });
    rows.forEach(function (r) { var k = classifyComment_(r.comment_text); r.sentiment = k.sentiment; r.intent = k.intent; r.topic = k.topics.join(','); });
    rows.sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
    writeTable_('social_comments', rows);
  } finally { cache.remove('cmt_run'); }
  return report;
}

/* ------------------------------------------------------------------ daily clip snapshots */

function snapshotClips_() {
  var today = ymd_(new Date()), since = ymd_(new Date(Date.now() - SNAP_DAYS * 864e5)), keep = ymd_(new Date(Date.now() - SNAP_KEEP_DAYS * 864e5));
  var rows = readTable_('clip_snapshots').filter(function (r) { return String(r.date) >= keep && String(r.date) !== today; }), n = 0;
  readTable_('clips').forEach(function (c) {
    if (c.removed || String(c.posted).slice(0, 10) < since || c.views === '' || c.views == null) return;
    rows.push({ date: today, account: c.account, clip_id: String(c.id), views: +c.views || 0, likes: c.likes === '' ? '' : +c.likes, comments: c.comments === '' ? '' : +c.comments,
      shares: c.shares === '' ? '' : +c.shares, saves: c.saves === '' ? '' : +c.saves });
    n++;
  });
  writeTable_('clip_snapshots', rows);
  return n;
}

/** Once a day (from the morning sync, or the hourly trigger if the morning one ran out of time): snapshots, then comments. */
function intelDaily_() {
  var today = ymd_(new Date());
  if (PROPS.getProperty('INTEL_DAY') === today) return;
  if (timeLeft_() < 90000) return;
  try { snapshotClips_(); } catch (e) { log_('snapshot', '', 'error', e.message); }
  PROPS.setProperty('INTEL_DAY', today);
  if (timeLeft_() > 60000) try { syncComments_(); } catch (e) { log_('comments', '', 'error', e.message); }
}

/* ------------------------------------------------------------------ web actions (need the team passcode) */

/** Save the YouTube Data API key the team typed on the website, after one test request. The key is never logged or sent back. */
function saveYtKey_(b) {
  var key = String(b.key || '').trim();
  if (!/^[A-Za-z0-9_\-]{30,60}$/.test(key)) throw new Error('รูปแบบ API key ไม่ถูกต้อง');
  var vid = readTable_('clips').filter(function (c) { return c.account.indexOf('yt-') === 0 && !c.removed; })[0];
  var res = UrlFetchApp.fetch('https://www.googleapis.com/youtube/v3/videos?part=id&maxResults=1&id=' + encodeURIComponent(vid ? vid.id : 'dQw4w9WgXcQ') + '&key=' + encodeURIComponent(key), { muteHttpExceptions: true });
  if (res.getResponseCode() >= 400) {
    var er = {}; try { er = JSON.parse(res.getContentText()).error || {}; } catch (e) { /* not JSON */ }
    throw new Error('YouTube ไม่รับ API key นี้ (' + res.getResponseCode() + (er.message ? ': ' + er.message : '') + ') ตรวจว่าเปิด YouTube Data API v3 ไว้');
  }
  PROPS.setProperty('YT_API_KEY', key);
  log_('comments', '', 'ok', 'บันทึก YouTube API key สำหรับอ่านคอมเมนต์');
  return { ok: true, report: syncComments_() };
}

function clearYtKey_() {
  PROPS.deleteProperty('YT_API_KEY');
  ['yt-eloop', 'yt-moov'].forEach(function (a) { PROPS.deleteProperty('CMT_' + a); });
  log_('comments', '', 'ok', 'ลบ YouTube API key แล้ว (คอมเมนต์ที่ดึงไว้ยังอยู่)');
  return { ok: true };
}

function saveIdea_(b) {
  var rows = readTable_('saved_ideas');
  if (b.op === 'delete') {
    var n = rows.length;
    rows = rows.filter(function (r) { return String(r.idea_id) !== String(b.id); });
    if (rows.length === n) throw new Error('ไม่พบไอเดียนี้');
    writeTable_('saved_ideas', rows);
    return { ok: true };
  }
  var cut = function (v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); };
  var o = { idea_id: Utilities.getUuid().slice(0, 8), saved_at: now_(), brand: cut(b.brand, 20), platform: cut(b.platform, 20), topic: cut(b.topic, 200), hook: cut(b.hook, 300),
    format: cut(b.format, 120), reason: cut(b.reason, 400), sources: cut(b.sources, 300), status: 'saved' };
  if (!o.topic) throw new Error('ไอเดียต้องมีหัวข้อ');
  if (rows.some(function (r) { return r.topic === o.topic && r.hook === o.hook; })) throw new Error('บันทึกไอเดียนี้ไว้แล้ว');
  rows.unshift(o);
  writeTable_('saved_ideas', rows.slice(0, 300));
  return { ok: true, idea: o };
}

/* ------------------------------------------------------------------ data for the website */

function intelData_() {
  var since = ymd_(new Date(Date.now() - 90 * 864e5)), snapSince = ymd_(new Date(Date.now() - 35 * 864e5));
  var comments = readTable_('social_comments').filter(function (r) { return String(r.created_at).slice(0, 10) >= since; })
    .sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); }).slice(0, 3000).map(function (r) {
      return { id: String(r.comment_id), acc: r.account, clip: String(r.clip_id), title: r.clip_title, text: r.comment_text, at: r.created_at,
        likes: +r.like_count || 0, replies: +r.reply_count || 0, s: r.sentiment, i: r.intent, t: r.topic ? String(r.topic).split(',') : [], url: r.source_url };
    });
  var snaps = {};
  readTable_('clip_snapshots').forEach(function (r) {
    if (String(r.date) < snapSince) return;
    var eng = ['likes', 'comments', 'shares', 'saves'].reduce(function (t, k) { return t + (r[k] === '' ? 0 : +r[k] || 0); }, 0);
    (snaps[r.account + '|' + r.clip_id] = snaps[r.account + '|' + r.clip_id] || []).push([String(r.date), +r.views || 0, eng, r.comments === '' ? null : +r.comments]);
  });
  var status = {};
  CMT_ACCOUNTS.forEach(function (id) { status[id] = cmtStatus_(id); });
  var ideas = readTable_('saved_ideas').map(function (r) {
    return { id: String(r.idea_id), at: r.saved_at, brand: r.brand, platform: r.platform, topic: r.topic, hook: r.hook, format: r.format, reason: r.reason, sources: r.sources };
  });
  var topics = {}; CMT_TOPICS.forEach(function (x) { topics[x[0]] = x[1]; });
  return { ok: true, comments: comments, snaps: snaps, status: status, ideas: ideas, topics: topics, ytKey: !!PROPS.getProperty('YT_API_KEY') };
}
