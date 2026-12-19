/**
 * 纯语法检查：把 ES module 源码用 Function 构造器只做解析检查，
 * 剥离 import/export 语句避免依赖解析。
 */
const fs = require('fs');
const vm = require('vm');

const files = process.argv.slice(2);
let bad = 0;
for (const f of files) {
  let src = fs.readFileSync(f, 'utf8');
  // 剥离 import / export 关键字，保留语法结构
  src = src
    .replace(/^\s*import\s+[^;]*?;\s*$/gm, '')
    .replace(/^\s*import\s*\{[^}]*\}\s*from\s*['"][^'"]*['"];?\s*$/gm, '')
    .replace(/^\s*export\s+(default\s+)?/gm, '')
    .replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, '');
  try {
    new vm.Script(`(async function(){${src}\n})`, { filename: f });
    console.log('OK   ' + f);
  } catch (e) {
    bad++;
    console.log('FAIL ' + f + '  -> ' + e.message);
    const m = /(\d+)/.exec(e.stack || '');
    if (m) {
      const lines = src.split('\n');
      const ln = parseInt(m[1]);
      for (let i = Math.max(0, ln - 4); i < Math.min(lines.length, ln + 2); i++) {
        console.log('   ' + (i + 1) + (i + 1 === ln ? ' >> ' : ' |  ') + lines[i]);
      }
    }
  }
}
process.exit(bad ? 1 : 0);
