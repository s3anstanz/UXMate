import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { codeProblems, findCode, withCode } from '../skills/uxmate/scripts/lib/code.mjs';
import { boardData, describeItem, fixRequest } from '../skills/uxmate/scripts/lib/review.mjs';
import { workflowHash } from '../skills/uxmate/scripts/lib/state.mjs';
import { flow, projectWith, step, tempDir } from './helpers.mjs';

const SOURCE = 'export function save(form) {\r\n  const deal = {\r\n    value: parseInt(form.value),\r\n  };\r\n  return deal;\r\n}\r\n';
const code = (more = {}) => ({ file: 'src/deals.js', snippet: 'const deal = {\n  value: parseInt(form.value),', why: 'parseInt stops at the comma', sure: true, ...more });
const problem = (more = {}) => ({ problem: 'The amount is wrong', why: '12,500 becomes 12', severity: 'high', code: code(), ...more });
function project() {
  const dir = projectWith([flow('a', { steps: [step('one', [], { friction: [problem()] })] })]);
  mkdirSync(join(dir, 'src')); writeFileSync(join(dir, 'src/deals.js'), SOURCE);
  return dir;
}

test('the line number and the lines come from the file, whatever the spacing of the quote', () => {
  assert.deepEqual(findCode(project(), code()), { file: 'src/deals.js', line: 2, snippet: 'const deal = {\n  value: parseInt(form.value),' });
});

test('code that is not in the file is never shown, and the agent hears why', () => {
  const dir = project(), item = problem({ code: code({ snippet: 'value: Number(form.value)' }) });
  assert.equal(withCode(dir, item).code, undefined);
  assert.match(codeProblems(dir, [flow('a', { steps: [step('one', [], { friction: [item] })] })])[0], /The amount is wrong.*not in "src\/deals\.js"/);
});

test('lines that repeat need the line they start on', () => {
  const dir = project(); writeFileSync(join(dir, 'src/twice.js'), 'go();\nstop();\ngo();\n');
  const twice = { file: 'src/twice.js', snippet: 'go();' };
  assert.match(findCode(dir, twice).wrong, /2 times/);
  assert.equal(findCode(dir, { ...twice, line: 3 }).line, 3);
  assert.match(findCode(dir, { ...twice, line: 2 }).wrong, /2 times/);
});

test('files outside the project, secrets and audit files are refused', () => {
  const dir = project(), other = tempDir();
  writeFileSync(join(other, 'secret.js'), 'key'); writeFileSync(join(dir, '.env.local'), 'key'); symlinkSync(join(other, 'secret.js'), join(dir, 'src/link.js'));
  for (const file of [join(other, 'secret.js'), 'src/link.js', '.env.local', '.uxmate/workflows.json', 'src', 'src/none.js']) assert.ok(findCode(dir, { file, snippet: 'key' }).wrong, file);
});

test('a file that holds secrets, or a line with a key in it, is refused', () => {
  const dir = project(); mkdirSync(join(dir, 'config'));
  for (const file of ['.npmrc', 'prod.env', 'config/master.key', 'config/secrets.yml', 'credentials.json', 'id_rsa', '.dev.vars', 'server.pem']) { writeFileSync(join(dir, file), 'token=abc'); assert.match(findCode(dir, { file, snippet: 'token=abc' }).wrong, /can hold secrets/, file); }
  const line = `const key = "${'sk'}_live_1234567890";`; writeFileSync(join(dir, 'src/pay.js'), `${line}\n`);
  assert.match(findCode(dir, { file: 'src/pay.js', snippet: line }).wrong, /hold a key/);
});

test('finding the code does not undo an approval, and fixing it takes it off the board', () => {
  const dir = project(), w = flow('a', { steps: [step('one', [], { friction: [problem()] })] }), bare = structuredClone(w); delete bare.steps[0].friction[0].code;
  assert.equal(workflowHash([w]), workflowHash([bare]));
  assert.equal(boardData(dir).workflows[0].steps[0].friction[0].code.line, 2);
  writeFileSync(join(dir, 'src/deals.js'), 'fixed\n');
  assert.equal(boardData(dir).workflows[0].steps[0].friction[0].code, undefined);
});

test('a fix request says where the code is and how sure that is', () => {
  const w = flow('a'), s = step('one'), ask = c => JSON.parse(fixRequest('App', w, s, problem({ code: { ...code(c), line: 2 } })).match(/\{[\s\S]*\n\}/)[0]).code;
  assert.deepEqual(ask(), { file: 'src/deals.js', line: 2, why: 'parseInt stops at the comma', certainty: 'confirmed' });
  assert.match(ask({ sure: false }).certainty, /^likely/);
});

test('code that was added to a finding reaches the agent with the fix', () => {
  const dir = project(), finding = { id: 'f1', title: 'A comma is lost', state: 'confirmed', severity: 'high', steps: ['Type 12,500'], expected: '12,500', actual: '12', phone: false, code: { ...code(), line: 9 } };
  describeItem(dir, { id: 'a', test: true, steps: ['Step one'], notes: '', skipped: [], fixes: [{ stepId: 'found-f1', problem: finding.title, finding }] });
  assert.match(readFileSync(join(dir, '.uxmate/fixes.md'), 'utf8'), /"file": "src\/deals\.js",\s+"line": 2,/);
});
