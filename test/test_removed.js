// Clips deleted on a platform: hidden after a complete listing, restored if they come back, untouched on an empty listing.
const { makeEnv } = require('./mock.js');
const { ctx } = makeEnv();
let pass = 0, fail = 0; const t = (n, c, x) => { if (c) pass++; else { fail++; console.log('FAIL', n, JSON.stringify(x)); } };
ctx.setup();
const rows = () => [
  { account: 'tt-eloop', id: 'a', posted: '2026-11-01 10:00' },
  { account: 'tt-eloop', id: 'b', posted: '2026-11-02 10:00', title: 'เข้าร่วม LIVE', url: 'https://x/b', views: 900, likes: 4, thumb: 'https://c/b.jpg' },
  { account: 'tt-eloop', id: 'old', posted: '2025-12-30 10:00' },
  { account: 'tt-moov', id: 'c', posted: '2026-11-03 10:00' },
];
const inYear = c => String(c.posted).slice(0, 4) === '2026';
let clips = rows();
t('one missing clip marked', ctx.markRemoved_(clips, 'tt-eloop', { a: true }, inYear, 'T1', 'tiktok-api') === 1 && clips.find(c => c.id === 'b').removed === 'T1');
t('deleted clip keeps no title, link, cover or counts', (c => c.title === '' && c.url === '' && c.thumb === '' && c.views === '' && c.likes === '' && c.posted === '2026-11-02 10:00')(clips.find(c => c.id === 'b')), clips.find(c => c.id === 'b'));
t('other account and older year untouched', !clips.find(c => c.id === 'c').removed && !clips.find(c => c.id === 'old').removed);
ctx.markRemoved_(clips, 'tt-eloop', { a: true, b: true }, inYear, 'T2', 'tiktok-api');
t('clip that comes back is restored', !clips.find(c => c.id === 'b').removed);
clips = rows();
t('empty listing changes nothing', ctx.markRemoved_(clips, 'tt-eloop', {}, inYear, 'T3', 'tiktok-api') === 0 && !clips.some(c => c.removed));
// a TikTok Studio video file wins over the API: the API listing again does not bring the clip back, a later file does
clips = rows();
ctx.markRemoved_(clips, 'tt-eloop', { a: true }, inYear, 'T4', 'tiktok', 'file');
t('file hides a clip it leaves out', /^file /.test(clips.find(c => c.id === 'b').removed));
ctx.markRemoved_(clips, 'tt-eloop', { a: true, b: true }, inYear, 'T5', 'tiktok-api');
t('API listing does not restore a clip the file left out', /^file /.test(clips.find(c => c.id === 'b').removed));
ctx.markRemoved_(clips, 'tt-eloop', { a: true, b: true }, inYear, 'T6', 'tiktok', 'file');
t('a later file that lists it restores it', !clips.find(c => c.id === 'b').removed);
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
