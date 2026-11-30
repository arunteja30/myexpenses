const fs = require('fs');
const html = fs.readFileSync('index.html', 'utf8');
const views = ['landing', 'auth', 'dashboard', 'add-expense', 'expenses', 'reports', 'ai', 'settings'];
for (const v of views) {
  const m = html.match(new RegExp('<section id="view-' + v + '"[\\s\\S]*?<\\/section>'));
  if (!m) { console.log(v, 'NOT FOUND'); continue; }
  const s = m[0];
  const o = (s.match(/<div(\s|>)/g) || []).length;
  const c = (s.match(/<\/div>/g) || []).length;
  console.log(v.padEnd(14), 'open:', o, 'close:', c, o === c ? 'OK' : 'MISMATCH!');
}
const totalO = (html.match(/<div(\s|>)/g) || []).length;
const totalC = (html.match(/<\/div>/g) || []).length;
console.log('TOTAL'.padEnd(14), 'open:', totalO, 'close:', totalC, totalO === totalC ? 'OK' : 'MISMATCH!');
