import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import js from '@eslint/js';
import globals from 'globals';

// The board's scripts are pieces of one module that index.html stitches together with /* @include name */,
// so each piece uses names the others define. Lint them as the page puts them together, and point each
// problem back at the piece and line it came from.
const pieces = new Map();
const board = {
  preprocess(text, file) {
    const module = text.match(/<script type="module">\n([\s\S]*?)<\/script>/)[1];
    const from = []; // for each line of the stitched module, the piece and line it came from
    const code = module.split(/(\/\* @include \S+ \*\/)/).map(part => {
      const name = part.match(/^\/\* @include (\S+) \*\/$/)?.[1];
      // The server adds a few helpers that it shares with the board. Declared here so the board's uses are checked.
      const body = name === 'shared' ? 'const editSteps = () => {}, fixRequest = () => {}, foundStep = () => {}, isVerified = () => {}, isTested = () => {}, isSettled = () => {}, failingSteps = () => [], isAbout = () => {}, isOnBoard = () => false, placeOf = () => {}, standing = () => {}, sharedOut = () => [], asked = () => {}, choicesOf = () => {}, renamed = () => {}, tidied = () => {};'
        : name ? readFileSync(join(dirname(file), name), 'utf8') : part;
      body.split('\n').forEach((_, i) => from.push(name && name !== 'shared' ? [name, i + 1] : null));
      from.pop(); // the last line of each part continues on the next part's first line
      return body;
    }).join('');
    from.push(null);
    pieces.set(file, from);
    return [{ text: code, filename: 'board.js' }];
  },
  postprocess([messages], file) {
    const from = pieces.get(file);
    return messages.map(m => from[m.line - 1] ? { ...m, message: `${from[m.line - 1].join(':')}: ${m.message}` } : m);
  },
};

export default [
  { ignores: ['node_modules/', 'skills/uxmate/scripts/assets/board/*.js', '!skills/uxmate/scripts/assets/board/layout.js'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }], // catch {} where a failure is fine, such as storage being off
      'no-redeclare': ['error', { builtinGlobals: false }], // a page may name its own `status` or `stop`
    },
  },
  // Code that Playwright runs inside the page, from page.evaluate(), sees the browser's globals.
  {
    files: ['test/**', 'skills/uxmate/scripts/lib/drivers/web.mjs', 'skills/uxmate/scripts/lib/drivers/page-styles.mjs', 'skills/uxmate/scripts/lib/pictures.mjs', 'skills/uxmate/scripts/lib/signin.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  { files: ['skills/uxmate/scripts/assets/**/*.js'], languageOptions: { sourceType: 'script', globals: globals.browser } },
  { files: ['skills/uxmate/scripts/assets/board/index.html'], plugins: { board: { processors: { board } } }, processor: 'board/board' },
  {
    files: ['**/*board.js'],
    languageOptions: { sourceType: 'module', globals: { ...globals.browser, Layout: 'readonly' } },
  },
];
