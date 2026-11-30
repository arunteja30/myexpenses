const fs = require('fs');
const html = fs.readFileSync('index.html', 'utf8');
const startIdx = html.indexOf('<section id="view-dashboard"');
const endIdx = html.indexOf('</section>', startIdx);
const dash = html.slice(startIdx, endIdx);

const regex = /<div(?:\s[\s\S]*?)?>|<\/div>/g;
const stack = [];
let m;
while ((m = regex.exec(dash)) !== null) {
  const lineNo = html.slice(0, startIdx + m.index).split('\n').length;
  if (m[0].startsWith('</')) {
    if (stack.length === 0) console.log('Extra close at line', lineNo);
    else stack.pop();
  } else {
    stack.push({ line: lineNo, tag: m[0].replace(/\s+/g, ' ').slice(0, 80) });
  }
}
console.log('Unclosed:', stack);
