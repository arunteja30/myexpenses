const fs = require('fs');
const html = fs.readFileSync('index.html', 'utf8');
const js = fs.readFileSync('static/js/app.js', 'utf8');

const regex = /document\.getElementById\(['"]([^'"]+)['"]\)\s*\./g;
let m;
const missing = [];
while ((m = regex.exec(js)) !== null) {
  const id = m[1];
  if (!html.includes(`id="${id}"`)) {
    const lineNo = js.slice(0, m.index).split('\n').length;
    missing.push({ line: lineNo, id });
  }
}
console.log('Unchecked getElementById(...).prop with missing HTML ID:', missing);
