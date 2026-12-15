// Facebook rate limits and long runs: stop without wiping stored numbers, pause the Page, keep the daily sync going.
const { makeEnv } = require('./mock.js');
const logs = ctx => { return ctx.sh_('sync_log').rows.filter(Boolean).map(r => ({ status: r[3], message: String(r[4]) })); };
let pass = 0, fail = 0; const t = (n, c, x) => { if (c) pass++; else { fail++; console.log('FAIL', n, JSON.stringify(x)); } };
const ok = o => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(o) });
const bad = (m, code) => ({ getResponseCode: () => 400, getContentText: () => JSON.stringify({ error: { message: m, code } }) });

// 1) views rate-limited: the run stops before writing, stored daily numbers stay, the Page is paused
{
  const { ctx, props } = makeEnv();
  ctx.UrlFetchApp.fetch = url => {
    const u = new URL(url), p = Object.fromEntries(u.searchParams);
    if (/\/insights$/.test(u.pathname) && p.metric === 'page_media_view') return bad('Page Insights is temporarily rate limited. Please try again later.', 4);
    if (/\/insights$/.test(u.pathname)) return ok({ data: [{ name: p.metric, values: [{ value: 5, end_time: '2026-11-03T08:00:00+0000' }] }] });
    return ok({ data: [] });
  };
  ctx.setup();
  Object.assign(props, { 'FB_PT_fb-eloop': 'pt1', 'FB_PAGE_fb-eloop': '111', 'FB_FMT_fb-eloop': ctx.FB_FMT });
  ctx.writeTable_('daily', [{ date: '2026-11-02', account: 'fb-eloop', views: 900, views_total: 1200, interactions: 7, source: 'facebook-api' }]);
  let threw = '';
  try { ctx.syncFacebook_('fb-eloop', false); } catch (e) { threw = e.message; }
  const row = ctx.readTable_('daily').find(r => r.date === '2026-11-02' && r.account === 'fb-eloop');
  t('rate limit stops the run with a clear message', /จำกัดการดึง/.test(threw), threw);
  t('stored views are not wiped', row && +row.views === 900 && +row.views_total === 1200, row);
  t('page paused for a while', +props['FB_COOLDOWN_fb-eloop'] > Date.now());
  t('error shown on the connect page', /จำกัดการดึง/.test(props['LAST_ERR_fb-eloop'] || ''), props['LAST_ERR_fb-eloop']);
  t('no stale run marker left', !props['FB_RUN_fb-eloop']);
  let calls = 0; const f0 = ctx.UrlFetchApp.fetch; ctx.UrlFetchApp.fetch = (...a) => { calls++; return f0(...a); };
  try { ctx.syncFacebook_('fb-eloop', false); } catch (e) { threw = e.message; }
  t('while paused, no calls to Facebook', calls === 0 && /ลองใหม่หลัง/.test(threw), [calls, threw]);
}

// 2) one metric refused (not a rate limit): its stored numbers stay, the others update
{
  const { ctx, props } = makeEnv();
  ctx.UrlFetchApp.fetch = url => {
    const u = new URL(url), p = Object.fromEntries(u.searchParams);
    if (/\/insights$/.test(u.pathname) && /follows|fan_/.test(p.metric)) return bad('(#100) The value must be a valid insights metric', 100);
    if (/\/insights$/.test(u.pathname) && p.metric === 'page_media_view' && p.breakdown) return ok({ data: [{ name: p.metric, values: [{ value: 5, is_from_ads: '0', end_time: '2026-11-03T08:00:00+0000' }, { value: 2, is_from_ads: '1', end_time: '2026-11-03T08:00:00+0000' }] }] });
    if (/\/insights$/.test(u.pathname)) return ok({ data: [{ name: p.metric, values: [{ value: 5, end_time: '2026-11-03T08:00:00+0000' }] }] });
    return ok({ data: [] });
  };
  ctx.setup();
  Object.assign(props, { 'FB_PT_fb-eloop': 'pt1', 'FB_PAGE_fb-eloop': '111', 'FB_FMT_fb-eloop': ctx.FB_FMT });
  ctx.writeTable_('daily', [{ date: '2026-11-02', account: 'fb-eloop', views: 900, subs_gained: 4, subs_lost: 1, net_followers: 3, source: 'facebook-api' }]);
  ctx.syncFacebook_('fb-eloop', false);
  const row = ctx.readTable_('daily').find(r => r.date === '2026-11-02' && r.account === 'fb-eloop');
  t('refused metric keeps stored followers', row && +row.subs_gained === 4 && +row.net_followers === 3, row);
  t('other metrics still update', row && +row.views === 5 && +row.views_total === 7, row);
  t('run finished and recorded its steps', !props['FB_RUN_fb-eloop'] && /เสร็จ/.test(props['FB_DEBUG_run_fb-eloop'] || ''), props['FB_DEBUG_run_fb-eloop']);
  t('warning names the real metric', logs(ctx).some(l => /page_daily_follows_unique/.test(l.message)), logs(ctx).map(l => l.message));
}

// 2b) views come back without the organic/ads split: stored organic views stay
{
  const { ctx, props } = makeEnv();
  ctx.UrlFetchApp.fetch = url => {
    const u = new URL(url), p = Object.fromEntries(u.searchParams);
    if (/\/insights$/.test(u.pathname)) return ok({ data: [{ name: p.metric, values: [{ value: 50, end_time: '2026-11-03T08:00:00+0000' }] }] });
    return ok({ data: [] });
  };
  ctx.setup();
  Object.assign(props, { 'FB_PT_fb-eloop': 'pt1', 'FB_PAGE_fb-eloop': '111', 'FB_FMT_fb-eloop': ctx.FB_FMT });
  ctx.writeTable_('daily', [{ date: '2026-11-02', account: 'fb-eloop', views: 900, views_total: 1200, source: 'facebook-api' }]);
  ctx.syncFacebook_('fb-eloop', false);
  const row = ctx.readTable_('daily').find(r => r.date === '2026-11-02' && r.account === 'fb-eloop');
  t('no split: organic views kept, total updated', row && +row.views === 900 && +row.views_total === 50, row);
}

// 3) a run Google stopped at 6 minutes is reported by the next run
{
  const { ctx, props } = makeEnv();
  ctx.UrlFetchApp.fetch = () => ok({ data: [] });
  ctx.setup();
  Object.assign(props, { 'FB_PT_fb-eloop': 'pt1', 'FB_PAGE_fb-eloop': '111', 'FB_FMT_fb-eloop': ctx.FB_FMT, 'FB_RUN_fb-eloop': JSON.stringify({ at: '2026-12-15 06:06', stage: 'Content interactions' }) });
  ctx.syncFacebook_('fb-eloop', false);
  t('stopped run reported', logs(ctx).some(l => l.status === 'error' && /หยุดกลางคัน/.test(l.message) && /Content interactions/.test(l.message)));
}

// 4) daily sync: a Page waiting for its whole-year re-pull is left to the background; Instagram still runs
{
  const { ctx, props } = makeEnv();
  ctx.setup();
  Object.assign(props, { 'FB_PT_fb-eloop': 'pt1', 'FB_PAGE_fb-eloop': '111', 'FB_FMT_fb-eloop': 'old', 'FB_PT_fb-moov': 'pt2', 'FB_PAGE_fb-moov': '222', 'FB_FMT_fb-moov': ctx.FB_FMT, 'IG_ID_ig-eloop': '9' });
  const done = []; ctx.syncFacebook_ = id => done.push(id); ctx.syncInstagram_ = id => done.push(id); ctx.importTikTok = () => done.push('tt'); ctx.syncYouTube_ = () => {};
  ctx.dailySync();
  t('queued Page skipped, the rest run', done.join() === 'fb-moov,ig-eloop,tt' && JSON.parse(props.FB_BACKFILL).join() === 'fb-eloop', [done, props.FB_BACKFILL]);
  // background: one Page per run
  props.FB_BACKFILL = JSON.stringify(['fb-eloop', 'fb-moov']); done.length = 0;
  ctx.fbBackfillPending();
  t('background run does one Page and schedules the next', done.join() === 'fb-eloop' && JSON.parse(props.FB_BACKFILL).join() === 'fb-moov'
    && ctx.ScriptApp.getProjectTriggers().some(x => x.getHandlerFunction() === 'fbBackfillPending'), [done, props.FB_BACKFILL]);
}
// 5) ad posts: Meta says "reduce the amount of data" at 100 per page; smaller pages still count them
{
  const { ctx, props } = makeEnv();
  const asked = [];
  ctx.UrlFetchApp.fetch = url => {
    const u = new URL(url), p = Object.fromEntries(u.searchParams);
    if (/\/ads_posts$/.test(u.pathname)) {
      asked.push(+p.limit);
      if (+p.limit > 25) return bad("Please reduce the amount of data you're asking for, then retry your request", 1);
      return ok({ data: [{ id: '111_7', is_published: false, created_time: '2026-11-10T03:00:00+0000', reactions: { summary: { total_count: 9 } }, comments: { summary: { total_count: 1 } } }] });
    }
    if (/\/insights$/.test(u.pathname)) return ok({ data: [] });
    return ok({ data: [] });
  };
  ctx.setup();
  Object.assign(props, { 'FB_PT_fb-eloop': 'pt1', 'FB_PAGE_fb-eloop': '111', 'FB_FMT_fb-eloop': ctx.FB_FMT });
  const m = ctx.fbPostInter_('111', 'pt1', new Date(2026, 9, 1), new Date(2026, 11, 15), 'fb-eloop');
  t('ad posts counted with smaller pages', asked.join() === '100,25' && m['2026-11'] === 10, [asked, m]);
}
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
