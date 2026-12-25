import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkDesign, contrast, hardToRead } from '../skills/uxmate/scripts/lib/design.mjs';
import { describeStyles, inventory, saveStyles } from '../skills/uxmate/scripts/lib/styles.mjs';
import { validate, writeState } from '../skills/uxmate/scripts/lib/state.mjs';
import { tempProject } from './helpers.mjs';

const VALUES = { fill: ['#1f6b52', '#ffffff', '#fdebd9', '#dff0e6'], text: ['#1f6b52', '#17211d'], line: ['#e4e8e4', '#eef1ed'], size: ['15px', '14.5px'] };
const button = { kind: 'button', code: 'a.btn', look: { fill: '#1f6b52', text: '#ffffff', size: '15px', weight: '600' } };
const label = (code, fill, text) => ({ kind: 'label', code, look: { fill, text, size: '12px', weight: '600' } });

/** A project whose crawl saw a few styles. */
function project() {
  const dir = tempProject();
  saveStyles(dir, 'crawl', [{ screen: '/', on: 'desktop',
    values: [...Object.entries(VALUES).flatMap(([kind, list]) => list.map(value => ({ kind, value, n: 1 }))), { kind: 'fill', value: '#7657c9', n: 1, inline: 1 }],
    components: [button, label('i.late', '#fdebd9', '#d0783a'), label('i.paid', '#dff0e6', '#1f6b52')].map(c => ({ ...c, n: 1 })) }]);
  return dir;
}
const color = (id, value, jobs, merge) => ({ id, name: id, value, jobs, ...(merge ? { merge } : {}) });
const good = () => ({
  colors: [color('brand', '#1f6b52', ['fill', 'text']), color('card', '#ffffff', ['fill']), color('late', '#fdebd9', ['fill']), color('paid', '#dff0e6', ['fill']), color('words', '#17211d', ['text']), color('divider', '#e4e8e4', ['line'], ['#eef1ed'])],
  sizes: [{ id: 'body', name: 'Body', value: '15px', merge: ['14.5px'] }], weights: [], fonts: [], corners: [], spaces: [], shadows: [],
  components: [{ id: 'button', name: 'Button', kind: 'button', seen: ['a.btn'] }, { id: 'label', name: 'Label', kind: 'label', seen: ['i.late', 'i.paid'] }],
});
const check = change => { const design = good(); change?.(design); assert.deepEqual(validate('design', design), []); return checkDesign(design, inventory(project())); };

test('a design system made of what was seen passes, and colors that come with the content need no name', () => assert.deepEqual(check(), { wrong: [], doubts: [] }));

test('nothing that was never on screen gets in', () => {
  const wrong = change => check(change).wrong.join('\n');
  assert.equal(check(d => { d.colors[1].value = '#fefefe'; }).wrong.length, 1, 'one mistake is said once');
  assert.match(wrong(d => { d.colors[1].value = '#fefefe'; }), /uses #fefefe, which was never seen as a background color/);
  assert.match(wrong(d => { d.colors[5].merge.push('#cccccc'); }), /"divider" uses #cccccc, which was never seen as a line color/);
  assert.match(wrong(d => { d.colors[5].merge.push('#ffffff'); }), /#ffffff, which was never seen as a line color/, 'a color that does another job is not the same style');
  assert.match(wrong(d => { d.colors[4].jobs.push('line'); }), /"words" is never used as a line color/);
  assert.match(wrong(d => { d.sizes[0].merge.push('16px'); }), /uses 16px/);
  assert.match(wrong(d => { d.components[0].seen.push('a.ghost'); }), /points to the button <a.ghost>/);
  assert.match(wrong(d => { d.left = [{ kind: 'fill', value: '#123123', why: 'x' }]; }), /"left" names the background color #123123/);
});

test('buttons that share their code and look different can have their own names', () => {
  const found = inventory(project()), red = { ...button, look: { ...button.look, fill: '#c2501f' }, uses: 1, screens: 1 }, design = good();
  red.codes = [red.code];
  found.components.push(red, { ...red, look: { ...red.look, padding: '1px 1px' } });
  assert.match(checkDesign(design, found).doubts[0], /<a.btn> comes in 2 sets of colors, and only "Button" covers it/);
  design.components.push({ ...design.components[0], id: 'danger', name: 'Danger' });
  assert.deepEqual(checkDesign(design, found), { wrong: [], doubts: [] });
  for (const c of found.components) if (c.code === 'a.btn') c.look = { ...c.look, fill: '#1f6b52' };
  assert.deepEqual(checkDesign(design, found), { wrong: [], doubts: [] }, 'another size or padding is enough of a difference');
  design.components[2].name = 'Button';
  assert.deepEqual(checkDesign(design, found).doubts, ['the name "Button" is used twice']);
});

test('the same button with only an icon is not another set of colors', () => {
  const found = inventory(project()), { text, ...icon } = button.look, add = look => found.components.push({ ...button, look, codes: [button.code], uses: 1, screens: 1 });
  add({ ...icon, padding: '1px 1px' });
  assert.deepEqual(checkDesign(good(), found), { wrong: [], doubts: [] });
  add({ ...icon, fill: '#c2501f' });
  assert.match(checkDesign(good(), found).doubts[0], /<a.btn> comes in 2 sets of colors/, text);
});

test('walking another workflow does not take back what a design already named', () => {
  const dir = project(), design = good();
  saveStyles(dir, 'a-first', [{ screen: '/b', on: 'desktop', values: [], components: [{ ...button, code: 'button.twin', n: 1 }] }]);
  assert.deepEqual(checkDesign(design, inventory(dir)), { wrong: [], doubts: [] });
  assert.match(describeStyles(inventory(dir)), /button <a.btn> or <button.twin>, 2 uses on 2 screens/);
});

test('says when a color would take on a job that only the values it replaces had', () => {
  assert.match(check(d => { d.colors[1].jobs = ['fill', 'line']; d.colors[1].merge = ['#eef1ed']; d.colors[5].merge = []; }).doubts[0], /"card" would make #ffffff a line color/);
});

test('a job listed twice is still one job, and a component can be left out', () => {
  assert.deepEqual(check(d => { d.colors[1].jobs = ['fill', 'fill']; d.components.pop(); d.left = ['i.late', 'i.paid'].map(value => ({ kind: 'label', value, why: 'x' })); }), { wrong: [], doubts: [] });
});

test('one style has one name', () => {
  assert.match(check(d => { d.colors[4].merge = ['#1f6b52']; }).wrong[0], /text color #1f6b52 is in both "brand" and "words"/);
  assert.match(check(d => { d.left = [{ kind: 'size', value: '14.5px', why: 'x' }]; }).wrong[0], /14.5px is in both "Body" and "left"/);
  assert.match(check(d => { d.components[0].kind = 'label'; d.components[0].seen = ['i.late']; }).wrong[0], /<i.late> is in both "Button" and "Label"/);
});

test('points out what has no name, and labels that may mean different things', () => {
  const { wrong, doubts } = check(d => { d.colors[2].merge = ['#dff0e6']; d.colors.splice(3, 1); d.sizes[0].merge = []; d.components.pop(); });
  assert.deepEqual(wrong, []);
  assert.match(doubts[0], /"late" joins #fdebd9 and #dff0e6.*may mean different things/);
  assert.match(doubts[1], /no name yet for the text size 14.5px/);
  assert.match(doubts[2], /label <i.late>, label <i.paid>/);
});

test('says which words are hard to read on their background', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21);
  const look = more => hardToRead({ components: [{ kind: 'button', code: 'b', look: { text: '#949494', fill: '#ffffff', size: '15px', weight: '400', ...more } }] });
  assert.deepEqual(look(), [{ kind: 'button', code: 'b', text: '#949494', fill: '#ffffff', has: 3.03, needs: 4.5 }]);
  const twice = padding => ({ kind: 'button', code: 'b', look: { text: '#949494', fill: '#ffffff', size: '15px', weight: '400', padding } });
  assert.equal(hardToRead({ components: [twice('1px'), twice('2px')] }).length, 1);
  assert.deepEqual(look({ size: '24px' }), [], 'large words need less');
  assert.equal(look({ size: '19px' }).length, 1);
  assert.deepEqual(look({ size: '19px', weight: '700' }), []);
  assert.deepEqual(look({ fill: '#ffffff80' }), [], 'what is behind a see-through color is not known');
});

test('the file format catches a repeated id, a color with no job and a component that points to nothing', () => {
  const design = good();
  design.colors[1].id = 'brand'; design.colors[2].jobs = []; design.components[0].seen = [];
  assert.deepEqual(validate('design', design), ['colors id "brand" is repeated', 'color "late" needs a job: text, fill or line', 'component "button" needs what it was seen as']);
});

test('uxmate validate design refuses what was made up, and lists the rest', () => {
  const dir = project(), design = good();
  const run = () => spawnSync(process.execPath, [join(import.meta.dirname, '..', 'skills', 'uxmate', 'scripts', 'uxmate.mjs'), 'validate', 'design'], { cwd: dir, encoding: 'utf8' });
  design.sizes[0].merge = [];
  design.components[0].file = 'src/Nope.jsx';
  writeState(dir, 'design', design);
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /is valid\n {2}check again: no name yet for the text size 14.5px[^\n]*\n {2}check again: "Button": there is no file "src\/Nope.jsx" in the project\n {2}hard to read: label <i.late>/);
  mkdirSync(join(dir, 'src'));
  for (const file of ['.', 'src']) {
    design.components[0].file = file;
    writeState(dir, 'design', design);
    assert.match(run().stdout, /check again: "Button": /, `the folder ${file} is not a component's file`);
  }
  design.sizes[0].value = '16px';
  writeState(dir, 'design', design);
  const bad = run();
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /does not match what was on screen:\n- "Body" uses 16px/);
});
