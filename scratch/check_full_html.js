const fs = require('fs');
const html = fs.readFileSync('index.html', 'utf8');
const lines = html.split('\n');
const regex = /<div(?:\s[\s\S]*?)?>|<\/div>/g;
const stack = [];
let m;
while ((m = regex.exec(html)) !== null) {
  const lineNo = html.slice(0, m.index).split('\n').length;
  if (m[0].startsWith('</')) {
    if (stack.length === 0) console.log('EXTRA </div> at line', lineNo);
    else stack.pop();
  } else {
    stack.push({ line: lineNo, tag: m[0].replace(/\s+/g, ' ').slice(0, 70) });
  }
}
console.log('Remaining unclosed divs in entire file:', stack);
