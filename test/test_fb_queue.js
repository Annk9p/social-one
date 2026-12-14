// A Facebook whole-year re-pull (format version changed) runs in the background, not inside the web request.
const { makeEnv } = require('./mock.js');
const { ctx, props } = makeEnv();
let pass = 0, fail = 0; const t = (n, c, x) => { if (c) pass++; else { fail++; console.log('FAIL', n, JSON.stringify(x)); } };
let synced = 0; ctx.syncFacebook_ = () => { synced++; };
ctx.setup();
Object.assign(props, { 'FB_PT_fb-eloop': 'pt1', 'FB_PAGE_fb-eloop': '111', 'FB_FMT_fb-eloop': '5', 'FB_PT_fb-moov': 'pt2', 'FB_PAGE_fb-moov': '222', 'FB_FMT_fb-moov': ctx.FB_FMT });
const r = ctx.syncFbWeb_('fb-eloop');
t('old format: queued, not pulled in the request', synced === 0 && /เบื้องหลัง/.test(r.report[0]) && JSON.parse(props.FB_BACKFILL).join() === 'fb-eloop', [synced, r, props.FB_BACKFILL]);
t('background trigger created once', ctx.ScriptApp.getProjectTriggers().filter(x => x.getHandlerFunction() === 'fbBackfillPending').length === 1);
ctx.syncFbWeb_('fb-eloop');
t('pressing again does not add a second trigger', ctx.ScriptApp.getProjectTriggers().filter(x => x.getHandlerFunction() === 'fbBackfillPending').length === 1);
t('up-to-date account syncs right away', ctx.syncFbWeb_('fb-moov') && synced === 1, synced);
ctx.fbBackfillPending();
t('background run pulls the queued account', synced === 2 && !props.FB_BACKFILL, [synced, props.FB_BACKFILL]);
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
