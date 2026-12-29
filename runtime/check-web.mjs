// Headless check of a web app: is every page whole, does every script parse, does every local file exist?
//   node <runtime>/check-web.mjs [folder]
// Prints "CHECK OK" or the problems, exit code 1 on failure. It does not run the app.
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(process.argv[2] || '.');
const problems = [];
const modules = new Set(), classics = new Set(); // script files the pages load
const tmp = mkdtempSync(join(tmpdir(), 'workshop-check-'));

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (['voice', 'real', 'node_modules'].includes(e.name) ? [] : files(join(dir, e.name))) : [join(dir, e.name)]);
}
const short = (s) => String(s).split('\n').filter((l) => l.trim() && !/^\s+at /.test(l) && !/^Node\.js v/.test(l)).slice(0, 5).join('\n');

function checkClassic(code, name, line = 0) {
  try { new vm.Script(code, { filename: name, lineOffset: line }); } catch (e) { problems.push(`script error in ${short(e.stack)}`); }
}
function checkModule(code, name, line = 0) {
  const f = join(tmp, 'm.mjs');
  writeFileSync(f, '\n'.repeat(line) + code); // blank lines keep the page's line numbers
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe', windowsHide: true }); }
  catch (e) { problems.push(`script error in ${short(String(e.stderr)).replace(/^\S*m\.mjs/, name)}`); }
}
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3]).trim() : null;
};
// a file of the app itself, or null for web addresses, data: and the like
function local(url, page) {
  if (!url || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url) || url.startsWith('/runtime/')) return null;
  let path = url.replace(/[?#].*$/, '');
  try { path = decodeURIComponent(path); } catch { /* keep as written */ }
  return path && (path.startsWith('/') ? join(root, path) : resolve(dirname(page), path));
}

function checkPage(page) {
  const name = relative(root, page).replaceAll('\\', '/');
  const html = readFileSync(page, 'utf8');
  const need = (url) => {
    const f = local(url, page);
    if (f && !existsSync(f)) problems.push(`${name} uses "${url}", but that file does not exist`);
    return f;
  };
  // take out comments, scripts and styles that are properly closed; an opening tag left over was cut off
  const rest = html.replace(/<!--[\s\S]*?-->|<(script|style)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/\1\s*>/gi, (all, tag, attrs, code, at) => {
    if (!tag || tag.toLowerCase() === 'style') return '';
    const type = (attr(attrs, 'type') || '').toLowerCase(), src = attr(attrs, 'src');
    const js = !type || /^(text|application)\/(x-)?(java|ecma)script$/.test(type);
    if (src !== null) {
      const f = need(src);
      if (f && existsSync(f)) { if (type === 'module') modules.add(f); else if (js) classics.add(f); }
      return '';
    }
    const line = html.slice(0, at + all.indexOf('>', attrs.length)).split('\n').length - 1;
    if (type === 'module') checkModule(code, name, line);
    else if (js) checkClassic(code, name, line);
    else if (type === 'importmap') try { JSON.parse(code); } catch (e) { problems.push(`${name}: the import map is not valid JSON: ${e.message}`); }
    return '';
  });
  const cut = rest.match(/<!--|<(script|style)\b/i);
  if (cut) problems.push(`${name} is cut off: ${cut[1] ? `its <${cut[1].toLowerCase()}> is never closed` : 'a comment is never closed'}. Write the complete file.`);
  else if (/<html\b/i.test(rest) && !/<\/html\s*>/i.test(rest)) problems.push(`${name} is cut off: there is no </html>. Write the complete file.`);
  for (const [tag] of rest.matchAll(/<link\b[^>]*>/gi)) if (/stylesheet/i.test(attr(tag, 'rel') || '')) need(attr(tag, 'href'));
}

try {
  const all = files(root);
  if (!existsSync(join(root, 'index.html'))) problems.push('There is no index.html. Output every file with the === FILE: name === format, including index.html.');
  all.filter((f) => /\.html?$/i.test(f)).forEach(checkPage);
  for (const f of all.filter((f) => /\.m?js$/i.test(f))) {
    const code = readFileSync(f, 'utf8'), name = relative(root, f).replaceAll('\\', '/');
    // files no page loads directly are imported by modules, or are workers
    const mod = modules.has(f) || f.endsWith('.mjs') || (!classics.has(f) && /^\s*(import|export)\b/m.test(code));
    (mod ? checkModule : checkClassic)(code, name);
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }

if (problems.length) {
  console.log('CHECK FAILED\n' + problems.map((p) => `- ${p}`).join('\n'));
  process.exitCode = 1;
} else console.log('CHECK OK');
