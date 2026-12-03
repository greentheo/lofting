// Stamp the build version onto every asset URL in index.html.
//
// The app is a folder of ES modules with no build step, which is most of why it
// is pleasant to work on - and the one thing it costs is cache busting. A
// browser caches every module URL independently, so bumping the entry point
// does nothing for the twenty modules it imports: a fix ships and the user
// keeps running the old code, with no error to explain why.
//
// An import map fixes it without a bundler. Every module is mapped to itself
// with ?v=BUILD attached, so one version bump changes every URL at once and the
// relative imports inside the modules resolve through the map unchanged.
//
//   node tools/stamp.mjs           rewrite index.html for the current BUILD
//   node tools/stamp.mjs --check   fail if it is out of date (used by the tests)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = join(root, 'index.html');

export function buildVersion() {
  const app = readFileSync(join(root, 'js', 'app.js'), 'utf8');
  const m = app.match(/export const BUILD = '([^']+)'/);
  if (!m) throw new Error('js/app.js does not declare a BUILD');
  return m[1];
}

/**
 * The cache-busting token: the build version, plus a hash of what is actually
 * in the files.
 *
 * The version alone fails open. Change a module, forget to bump BUILD, re-stamp
 * — every URL comes out identical and the browser serves the old code, with no
 * error to say so. Which is precisely what it is supposed to prevent, and
 * exactly what happened. Hashing the contents means the token cannot be right
 * while the code is different.
 */
export function stampToken() {
  const modules = readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js')).sort();
  const h = createHash('sha1');
  h.update(buildVersion());
  for (const f of modules) { h.update(f); h.update(readFileSync(join(root, 'js', f))); }
  h.update(readFileSync(join(root, 'css', 'app.css')));
  // The vendored libraries are pinned, but pinned is a promise about intent,
  // not about the bytes: an upgrade dropped into vendor/ is a different file at
  // the same URL, and a cached copy of the old one would be served without a
  // word. Hashed like everything else, it cannot be.
  for (const f of vendorFiles()) { h.update(f); h.update(readFileSync(join(root, 'vendor', f))); }
  return `${buildVersion()}.${h.digest('hex').slice(0, 8)}`;
}

/** Third-party modules kept in the repo, so the app still works offline. */
export function vendorFiles() {
  try {
    return readdirSync(join(root, 'vendor')).filter((f) => f.endsWith('.js')).sort();
  } catch { return []; }
}

// Bare specifiers the vendored code imports by name. OrbitControls says
// `from 'three'`, as every three.js addon does, so the map must answer it.
const VENDOR_NAMES = { 'three.module.js': 'three', 'OrbitControls.js': 'three/addons/OrbitControls.js' };

export function stampedHtml() {
  const v = stampToken();
  const modules = readdirSync(join(root, 'js'))
    .filter((f) => f.endsWith('.js')).sort();
  const map = { imports: Object.fromEntries(
    [...modules.map((f) => [`./js/${f}`, `./js/${f}?v=${v}`]),
     ...vendorFiles().filter((f) => VENDOR_NAMES[f])
       .map((f) => [VENDOR_NAMES[f], `./vendor/${f}?v=${v}`])]) };

  let out = readFileSync(html, 'utf8');
  out = out.replace(/<link rel="stylesheet" href="css\/app\.css[^"]*">/,
                    `<link rel="stylesheet" href="css/app.css?v=${v}">`);
  out = out.replace(/\n?<script type="importmap">[\s\S]*?<\/script>/, '');
  out = out.replace(/<script type="module" src="js\/app\.js[^"]*"><\/script>/,
                    `<script type="importmap">\n${JSON.stringify(map, null, 2)}\n</script>\n`
                    + `<script type="module" src="js/app.js?v=${v}"></script>`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const want = stampedHtml();
  if (process.argv.includes('--check')) {
    if (readFileSync(html, 'utf8') !== want) {
      console.error(`index.html is stale — run: node tools/stamp.mjs`);
      process.exit(1);
    }
    console.log(`index.html is stamped for ${stampToken()}`);
  } else {
    writeFileSync(html, want);
    console.log(`stamped index.html for ${stampToken()}`);
  }
}
