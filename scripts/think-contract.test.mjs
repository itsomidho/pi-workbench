import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('think entry points disclose fallback and keep advisor routing separate', () => {
  for (const file of ['skills/think/SKILL.md', 'workflows/think.md']) {
    const text = read(file);
    assert.match(text, /Advisor unavailable; coordinator-only analysis/, file);
    assert.match(text, /verified read-only or tool-less execution boundary/, file);
    assert.match(text, /delegated runtime/, file);
    assert.match(text, /Pi commands, not shell commands/, file);
    assert.match(text, /response metadata/, file);
    assert.match(text, /unknown/, file);
    for (const tool of ['router_set_role', 'router_status', 'think_advisor']) assert.ok(text.includes(tool), `${file}: ${tool}`);
    assert.match(text, /next user request/, file);
    assert.match(text, /same physical model/, file);
    assert.match(text, /cancelled/, file);
    assert.match(text, /The following analysis is by the coordinator; no independent Advisor review completed/, file);
    assert.match(text, /sanitized provider error/, file);
    assert.match(text, /underlying cause is unknown/, file);
  }
});

test('think skill preserves approval and does not require unavailable harness tools', () => {
  const text = read('skills/think/SKILL.md');
  assert.match(text, /Hand off \(only after the user says go\)/);
  assert.match(text, /local note after approval/);
  assert.match(text, /main-session work or unsupported domains/);
  assert.doesNotMatch(text, /AskUserQuestion|TodoWrite|TaskCreate|clawd-tasks|invoke it with the Skill tool/);
});

test('advisor instructions distinguish reasoning guidance from permission enforcement', () => {
  const text = read('skills/think-advisor/SKILL.md');
  assert.match(text, /do not enforce permissions/);
  assert.match(text, /tool-less run must use the supplied brief/);
  assert.match(text, /Do not edit files, create notes, install packages, invoke skills, delegate/);
});
