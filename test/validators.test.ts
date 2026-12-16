import test from 'node:test'
import assert from 'node:assert/strict'

import { isDeveloper, isValidId } from '../src/utils/validators.ts'

test('isValidId accepts Discord snowflake lengths', () => {
  assert.equal(isValidId('123456789012345678'), true)
  assert.equal(isValidId('12345678901234567'), true)
  assert.equal(isValidId('1234567890123456789'), true)
})

test('isValidId rejects non-snowflakes', () => {
  assert.equal(isValidId('1234567890123456'), false)
  assert.equal(isValidId('12345678901234567890'), false)
  assert.equal(isValidId('12345678901234567a'), false)
  assert.equal(isValidId(' 123456789012345678'), false)
  assert.equal(isValidId(''), false)
})

test('isDeveloper requires an exact user id match', () => {
  assert.equal(isDeveloper('42', '42'), true)
  assert.equal(isDeveloper('42', '43'), false)
  assert.equal(isDeveloper('42', '420'), false)
  assert.equal(isDeveloper('', ''), true)
})
