// Social Intelligence backend: comment rules, YouTube comment sync (dedup, incremental, retry, errors), snapshots, saved ideas, data.
const { makeEnv } = require('./mock.js');
let pass = 0, fail = 0; const t = (n, c, x) => { if (c) pass++; else { fail++; console.log('FAIL', n, JSON.stringify(x)); } };
const res = (code, o) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(o) });
const KEY = 'AIzaTESTKEY_0123456789abcdefghijklmnop';
const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const thread = (id, text, mins, author) => ({ id, snippet: { totalReplyCount: 1, topLevelComment: { snippet: {
  textOriginal: text, publishedAt: new Date(Date.now() - mins * 60e3).toISOString(), likeCount: 3, authorChannelId: { value: author || 'UCfan' } } } } });

// 1) rules
{
  const { ctx } = makeEnv();
  const c = s => ctx.classifyComment_(s);
  t('question', c('ใช้กับ iPhone 15 ได้ไหมคะ').intent === 'question', c('ใช้กับ iPhone 15 ได้ไหมคะ'));
  t('compat topic', c('ใช้กับ iPhone 15 ได้ไหมคะ').topics.includes('compat'));
  t('product interest beats question', c('ราคาเท่าไหร่ครับ สนใจ').intent === 'product_interest', c('ราคาเท่าไหร่ครับ สนใจ'));
  t('positive', c('ใช้ดีมาก ชาร์จเร็วสุดๆ 👍').sentiment === 'positive' && c('ใช้ดีมาก ชาร์จเร็วสุดๆ 👍').topics.includes('fast_charge'));
  t('negated positive is negative', c('ไม่ชอบเลย ร้อนมาก').sentiment === 'negative', c('ไม่ชอบเลย ร้อนมาก'));
  t('"no problem" is not negative', c('ใช้มาปีนึงไม่มีปัญหาเลย').sentiment !== 'negative', c('ใช้มาปีนึงไม่มีปัญหาเลย'));
  t('suggestion', c('อยากให้ทำสีชมพูด้วยค่ะ').intent === 'suggestion', c('อยากให้ทำสีชมพูด้วยค่ะ'));
  t('emoji only → other', c('😂😂').intent === 'other', c('😂😂'));
  t('travel topic', c('เอาขึ้นเครื่องบินได้ไหม').topics.includes('travel'));
  t('"pd" only as a word', !c('update ใหม่').topics.includes('fast_charge') && c('รองรับ PD 20W').topics.includes('fast_charge'));
  t('which-one question', c('รีวิว E29 vs E35 ตัวไหนดีกว่า').intent === 'question' && c('รีวิว E29 vs E35 ตัวไหนดีกว่า').topics.includes('compare'));
  t('"เสียง" is not "เสีย"', c('เสียงในคลิปเพราะดี').sentiment !== 'negative', c('เสียงในคลิปเพราะดี'));
}

// 2) no key: nothing fetched, YouTube shows Permission Required; FB/IG permission, TikTok not available
{
  const { ctx } = makeEnv();
  let calls = 0; ctx.UrlFetchApp.fetch = () => { calls++; return res(200, {}); };
  ctx.setup();
  ctx.syncComments_();
  const d = ctx.intelData_();
  t('no calls without a key', calls === 0, calls);
  t('yt permission', d.status['yt-eloop'].status === 'permission', d.status['yt-eloop']);
  t('fb permission', d.status['fb-moov'].status === 'permission' && /pages_read_user_content/.test(d.status['fb-moov'].need));
  t('ig permission', d.status['ig-eloop'].status === 'permission' && /instagram_manage_comments/.test(d.status['ig-eloop'].need));
  t('tt not available', d.status['tt-eloop'].status === 'na');
  t('no comments', d.comments.length === 0);
}

// 3) sync with a key: new comments stored with labels, own comments skipped, comments disabled skipped, retry on 500, dedup on rerun
{
  const { ctx, props } = makeEnv();
  ctx.setup();
  props.YT_API_KEY = KEY;
  ctx.writeTable_('yt_channel', [{ account: 'yt-eloop', as_of: day(0), channel_title: 'Eloop', channel_id: 'UCbrand', subscribers: 10 }]);
  ctx.writeTable_('clips', [
    { account: 'yt-eloop', id: 'v1', title: 'รีวิว E59', posted: day(3), views: 100, comments: 4 },
    { account: 'yt-eloop', id: 'v2', title: 'ปิดคอมเมนต์', posted: day(4), views: 50, comments: '' },
    { account: 'yt-eloop', id: 'v3', title: 'ไม่มีคอมเมนต์', posted: day(5), views: 50, comments: 0 },
    { account: 'yt-eloop', id: 'old', title: 'เก่า', posted: day(80), views: 50, comments: 9 },
    { account: 'yt-moov', id: 'm1', title: 'Moov', posted: day(2), views: 10, comments: 1 },
  ]);
  let failOnce = true; const seenVids = []; let keyInUrl = true;
  ctx.UrlFetchApp.fetch = url => {
    const u = new URL(url), p = Object.fromEntries(u.searchParams);
    if (p.key !== KEY) keyInUrl = false;
    seenVids.push(p.videoId);
    if (p.videoId === 'v2') return res(403, { error: { message: 'disabled', errors: [{ reason: 'commentsDisabled' }] } });
    if (p.videoId === 'm1' && failOnce) { failOnce = false; return res(503, { error: { message: 'backend' } }); }
    if (p.videoId === 'm1') return res(200, { items: [thread('m-c1', 'ซื้อได้ที่ไหนครับ', 30)] });
    if (!p.pageToken) return res(200, { items: [thread('c3', 'ใช้กับ iPhone ได้ไหม', 10), thread('c2', 'ขอบคุณที่ติดตามครับ', 20, 'UCbrand')], nextPageToken: 'P2' });
    return res(200, { items: [thread('c1', 'ใช้ดีมาก 👍', 60)] });
  };
  const rep = ctx.syncComments_();
  let rows = ctx.readTable_('social_comments');
  t('stored 3 customer comments', rows.length === 3, rows.map(r => r.comment_id));
  t('brand reply skipped', !rows.some(r => r.comment_id === 'c2'));
  t('old clips and zero-comment clips not read', !seenVids.includes('old') && !seenVids.includes('v3'), seenVids);
  t('comments-disabled clip skipped, run goes on', seenVids.includes('v2') && rows.some(r => r.comment_id === 'c1'));
  t('503 retried', rows.some(r => r.comment_id === 'm-c1'));
  t('key sent', keyInUrl);
  const c3 = rows.find(r => r.comment_id === 'c3');
  t('labels stored', c3 && c3.intent === 'question' && c3.topic === 'compat' && c3.brand === 'Eloop' && c3.platform === 'YouTube', c3);
  t('source link opens the comment', c3 && c3.source_url === 'https://www.youtube.com/watch?v=v1&lc=c3', c3 && c3.source_url);
  t('report', rep.length === 2 && /3|2/.test(rep[0]), rep);
  t('status ok', ctx.cmtStatus_('yt-eloop').status === 'ok' && ctx.cmtStatus_('yt-eloop').added === 2, ctx.cmtStatus_('yt-eloop'));
  // rerun: the newest comment is already stored → stops paging, no duplicates
  const before = seenVids.length;
  ctx.UrlFetchApp.fetch = url => {
    const p = Object.fromEntries(new URL(url).searchParams); seenVids.push(p.videoId + ':' + (p.pageToken || ''));
    if (p.videoId === 'v1') return res(200, { items: [thread('c4', 'แบตอึดไหม', 1), thread('c3', 'ใช้กับ iPhone ได้ไหม', 10)], nextPageToken: 'P2' });
    if (p.videoId === 'm1') return res(200, { items: [thread('m-c1', 'ซื้อได้ที่ไหนครับ', 30)] });
    return res(403, { error: { errors: [{ reason: 'commentsDisabled' }] } });
  };
  ctx.syncComments_();
  rows = ctx.readTable_('social_comments');
  t('incremental: one new, no duplicates', rows.length === 4 && new Set(rows.map(r => r.comment_id)).size === 4, rows.map(r => r.comment_id));
  t('incremental: stops at a stored comment', !seenVids.slice(before).includes('v1:P2'), seenVids.slice(before));
  t('newest first', rows[0].comment_id === 'c4');
  const d = ctx.intelData_();
  t('data: comments for the site', d.comments.length === 4 && d.comments[0].t.includes('battery') && d.ytKey === true, d.comments[0]);
  t('data: key never sent to the site', !JSON.stringify(d).includes(KEY));
}

// 4) errors: bad key / quota → error status, stored comments stay
{
  const { ctx, props } = makeEnv();
  ctx.setup(); props.YT_API_KEY = KEY;
  ctx.writeTable_('clips', [{ account: 'yt-eloop', id: 'v1', title: 'x', posted: day(1), views: 1, comments: 2 }]);
  ctx.writeTable_('social_comments', [{ comment_id: 'keep', platform: 'YouTube', brand: 'Eloop', account: 'yt-eloop', clip_id: 'v1', comment_text: 'ดีมาก', created_at: day(1) + ' 10:00' }]);
  ctx.UrlFetchApp.fetch = () => res(403, { error: { message: 'quota', errors: [{ reason: 'quotaExceeded' }] } });
  ctx.syncComments_();
  const st = ctx.cmtStatus_('yt-eloop');
  t('quota → error with a clear message', st.status === 'error' && /โควตา/.test(st.error), st);
  t('stored comments stay', ctx.readTable_('social_comments').length === 1);
  t('logged', ctx.readTable_('sync_log').some(r => r.job === 'comments' && r.status === 'error'));
}

// 5) saving the key: format check, test call, then a first sync; clearing it
{
  const { ctx, props } = makeEnv();
  ctx.setup();
  let threw = ''; try { ctx.saveYtKey_({ key: 'abc' }); } catch (e) { threw = e.message; }
  t('bad format refused before any call', /รูปแบบ/.test(threw), threw);
  ctx.UrlFetchApp.fetch = () => res(400, { error: { message: 'API key not valid' } });
  threw = ''; try { ctx.saveYtKey_({ key: KEY }); } catch (e) { threw = e.message; }
  t('refused key not stored', /ไม่รับ/.test(threw) && !props.YT_API_KEY, threw);
  ctx.UrlFetchApp.fetch = () => res(200, { items: [] });
  const r = ctx.saveYtKey_({ key: KEY });
  t('good key stored and first sync runs', r.ok && props.YT_API_KEY === KEY && Array.isArray(r.report));
  t('key not in the log', !ctx.readTable_('sync_log').some(x => String(x.message).includes(KEY)));
  ctx.clearYtKey_();
  t('cleared', !props.YT_API_KEY && ctx.cmtStatus_('yt-eloop').status === 'permission');
}

// 6) snapshots: one row per clip per day, recent clips only, old rows pruned, rerun same day replaces
{
  const { ctx } = makeEnv();
  ctx.setup();
  ctx.writeTable_('clips', [
    { account: 'tt-eloop', id: 't1', posted: day(5), views: 100, likes: 5, comments: 1, shares: 0, saves: 0 },
    { account: 'tt-eloop', id: 't2', posted: day(200), views: 100 },
    { account: 'fb-eloop', id: 'f1', posted: day(3), views: 10, removed: '2026-12-01' },
  ]);
  ctx.writeTable_('clip_snapshots', [{ date: day(90), account: 'tt-eloop', clip_id: 't1', views: 1 }, { date: day(1), account: 'tt-eloop', clip_id: 't1', views: 50 }]);
  ctx.snapshotClips_(); ctx.snapshotClips_();
  const rows = ctx.readTable_('clip_snapshots');
  t('snapshot rows', rows.length === 2 && rows.some(r => r.date === day(0) && +r.views === 100) && rows.some(r => r.date === day(1)), rows);
  const d = ctx.intelData_();
  t('snapshot series for the site', d.snaps['tt-eloop|t1'] && d.snaps['tt-eloop|t1'].length === 2, d.snaps);
}

// 7) intelDaily_ runs once a day
{
  const { ctx, props } = makeEnv();
  ctx.setup();
  ctx.intelDaily_();
  const d1 = props.INTEL_DAY; props.INTEL_DAY = d1;
  let n = 0; const f = ctx.snapshotClips_; ctx.snapshotClips_ = () => { n++; return f(); };
  ctx.intelDaily_();
  t('once a day', d1 === day(0) && n === 0, [d1, n]);
}
// 7b) the hourly TikTok API sync also takes today's snapshot when nothing else has
{
  const { ctx, props } = makeEnv();
  ctx.setup();
  delete props.INTEL_DAY;
  let n = 0; const f = ctx.snapshotClips_; ctx.snapshotClips_ = () => { n++; return f(); };
  ctx.syncTikTokApiAll();
  ctx.syncTikTokApiAll();
  t('hourly API sync takes the daily snapshot once', n === 1 && props.INTEL_DAY === day(0), [n, props.INTEL_DAY]);
}

// 8) saved ideas: save, duplicate refused, delete; web API needs the passcode
{
  const { ctx } = makeEnv();
  ctx.setup();
  const r = ctx.saveIdea_({ topic: 'ตอบคำถาม iPhone', hook: 'ใช้กับ iPhone ได้ไหม?', format: 'Shorts', reason: 'พบ 12 ครั้ง', sources: 'คอมเมนต์ YouTube 12 รายการ', brand: 'Eloop', platform: 'YouTube' });
  t('saved', r.ok && ctx.readTable_('saved_ideas').length === 1);
  let threw = ''; try { ctx.saveIdea_({ topic: 'ตอบคำถาม iPhone', hook: 'ใช้กับ iPhone ได้ไหม?' }); } catch (e) { threw = e.message; }
  t('duplicate refused', /แล้ว/.test(threw), threw);
  t('in site data', ctx.intelData_().ideas[0].topic === 'ตอบคำถาม iPhone');
  ctx.saveIdea_({ op: 'delete', id: r.idea.idea_id });
  t('deleted', ctx.readTable_('saved_ideas').length === 0);
  threw = ''; try { ctx.webApi_({ api: 'idea', topic: 'x' }); } catch (e) { threw = e.message; }
  t('web API needs the passcode', /รหัสทีม/.test(threw), threw);
}

// 9) the data endpoint still works when the intel part fails
{
  const { ctx } = makeEnv();
  ctx.setup();
  ctx.intelData_ = () => { throw new Error('boom'); };
  const d = ctx.buildData_();
  t('main data unaffected', d.ok === true && d.intel.ok === false && Array.isArray(d.clips));
}

console.log(`intel: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
