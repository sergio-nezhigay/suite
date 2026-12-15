// Tests for extensions/shared/phone.ts. Same cases as ../automations-wrangler/test/phone.test.ts. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalisePhone } from '../../extensions/shared/phone.ts';

test('normalisePhone: shapes seen in real orders → 380XXXXXXXXX', () => {
  for (const raw of [
    '+380671234567',
    '380671234567',
    '0671234567',
    '671234567', // leading 0 dropped (what the supplier sheet used to show)
    '80671234567',
    '+380 67 123 45 67',
    '(067) 123-45-67',
    '+38 (067) 123 45 67',
  ])
    assert.equal(normalisePhone(raw), '380671234567', raw);
});

test('normalisePhone: leaves the rest alone', () => {
  for (const raw of [null, undefined, '', '67123', '067123456', '+48 512 345 678', '+1 202 555 0143', '3800671234567'])
    assert.equal(normalisePhone(raw), null, String(raw));
});

