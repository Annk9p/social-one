// TikTok overview uploads: the business-account file ("ภาพรวม") wins a day over the standard Overview export,
// in either upload order; the newest file of the same kind wins.
const { makeEnv } = require('./mock.js');
const { ctx } = makeEnv();
let pass = 0, fail = 0; const t = (n, c, x) => { if (c) pass++; else { fail++; console.log('FAIL', n, JSON.stringify(x)); } };
const post = b => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(b) } }).text);
ctx.setup(); post({ api: 'setpass', newPass: 'secret12' }); const P = 'secret12';
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const up = (name, csv) => post({ api: 'upload', pass: P, acc: 'tt-eloop', name, data: b64(csv) });
const std = v => 'Date,Video Views,Profile Views,Likes,Comments,Shares\n' + [1, 2].map(d => `2026-11-0${d},${v},10,1,0,0`).join('\n');
const biz = v => 'วันที่,ยอดเข้าชมวิดีโอ,ยอดเข้าชมโปรไฟล์,ถูกใจ,ความคิดเห็น,แชร์,การเติบโตสุทธิ\n' + [1, 2].map(d => `2026-11-0${d},${v},10,1,0,0,5`).join('\n');
const nov = () => ctx.readTable_('daily').filter(r => r.account === 'tt-eloop' && String(r.date).startsWith('2026-11')).map(r => r.views);
t('business file loads', up('ภาพรวม(2026_11_01-2026_11_30).csv', biz(100)).ok && nov().join() === '100,100', nov());
up('Overview.csv', std(130));
t('standard file after it does not replace business numbers', nov().join() === '100,100', nov());
up('ภาพรวม(2026_11_01-2026_11_30) (1).csv', biz(90));
t('newer business file wins', nov().join() === '90,90', nov());
const d2 = makeEnv().ctx; d2.setup();
const post2 = b => JSON.parse(d2.doPost({ postData: { contents: JSON.stringify(b) } }).text);
post2({ api: 'setpass', newPass: 'secret12' });
post2({ api: 'upload', pass: P, acc: 'tt-eloop', name: 'Overview.csv', data: b64(std(130)) });
post2({ api: 'upload', pass: P, acc: 'tt-eloop', name: 'ภาพรวม.csv', data: b64(biz(100)) });
t('business file replaces standard numbers uploaded before it', d2.readTable_('daily').filter(r => String(r.date).startsWith('2026-11')).map(r => r.views).join() === '100,100');
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
