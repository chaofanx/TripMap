import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

test('form dropdowns use shared Glass controls instead of native menus', () => {
  const src = new URL('../src/', import.meta.url);
  const violations = readdirSync(src, { recursive: true })
    .filter((path) => /\.tsx$/.test(path))
    .filter((path) => /<(select|datalist)\b/.test(readFileSync(new URL(path.replaceAll('\\', '/'), src), 'utf8')));
  assert.deepEqual(violations, [], 'Use GlassSelect or GlassAutocomplete in ' + violations.join(', '));
});
