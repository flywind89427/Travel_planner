import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_TIME_ZONE,
  MAX_DAY_OFFSET,
  coerceCategory,
  coerceDayOffset,
  coerceDuration,
  coerceTime,
  coerceTimezone,
  getPlaceMinutes,
  getUtcOffset,
  isValidPosition,
  isValidTimezone,
  toMinutes,
  toTimeString,
} from '../src/utils/placeFields'

test('toMinutes 擋掉不合法的時間', () => {
  assert.equal(toMinutes('09:30'), 570)
  assert.equal(toMinutes('00:00'), 0)
  assert.equal(toMinutes('23:59'), 1439)
  assert.equal(toMinutes('99:99'), null)
  assert.equal(toMinutes('24:00'), null)
  assert.equal(toMinutes('9:5'), null)
  assert.equal(toMinutes(''), null)
  assert.equal(toMinutes(null), null)
})

test('toTimeString 只回時鐘時間，跨日的部分由 dayOffset 表達', () => {
  assert.equal(toTimeString(0), '00:00')
  assert.equal(toTimeString(570), '09:30')
  assert.equal(toTimeString(1440), '00:00')
  assert.equal(toTimeString(1530), '01:30')
  assert.equal(toTimeString(-30), '23:30')
})

test('getPlaceMinutes 把 dayOffset 算進絕對分鐘數', () => {
  assert.equal(getPlaceMinutes({ time: '09:00' }), 540)
  assert.equal(getPlaceMinutes({ time: '01:30', dayOffset: 1 }), 1530)
  assert.equal(getPlaceMinutes({ time: '23:00', dayOffset: 0 }), 1380)
  // 翌日凌晨必須大於當天深夜，否則排序會把它排到最前面
  assert.ok(
    getPlaceMinutes({ time: '01:30', dayOffset: 1 }) > getPlaceMinutes({ time: '23:00' }),
  )
  assert.equal(getPlaceMinutes({ time: '99:99' }), null)
  assert.equal(getPlaceMinutes(null), null)
})

test('isValidPosition：座標是唯一無法修復的欄位，範圍要嚴格', () => {
  assert.ok(isValidPosition([35.6, 139.7]))
  assert.ok(isValidPosition([-90, -180]))
  assert.ok(isValidPosition([90, 180]))
  assert.ok(!isValidPosition([999, -999]))
  assert.ok(!isValidPosition([91, 0]))
  assert.ok(!isValidPosition([0, 181]))
  assert.ok(!isValidPosition([35.6]))
  assert.ok(!isValidPosition('35.6,139.7'))
  assert.ok(!isValidPosition(null))
  assert.ok(!isValidPosition([NaN, 0]))
})

test('coerce 系列把不合法的值收斂成安全值', () => {
  assert.equal(coerceTime('09:00'), '09:00')
  assert.equal(coerceTime('99:99'), '')
  assert.equal(coerceTime(undefined), '')
  assert.equal(coerceTime(''), '', '空字串代表「還沒設定」，是合法的')

  assert.equal(coerceDuration(90), 90)
  assert.equal(coerceDuration('90'), 90)
  assert.equal(coerceDuration('abc'), 0)
  assert.equal(coerceDuration(-5), 0)

  assert.equal(coerceDayOffset(1), 1)
  assert.equal(coerceDayOffset(0), 0)
  assert.equal(coerceDayOffset(7), 0, `超過 MAX_DAY_OFFSET=${MAX_DAY_OFFSET} 要收斂`)
  assert.equal(coerceDayOffset(undefined), 0)

  assert.equal(coerceCategory('food'), 'food')
  assert.equal(coerceCategory('不存在的分類'), 'sightseeing')
  assert.equal(coerceCategory(undefined), 'sightseeing')
})

test('isValidTimezone 用 Intl 驗證，擋掉亂填', () => {
  assert.ok(isValidTimezone('Asia/Tokyo'))
  assert.ok(isValidTimezone('America/New_York'))
  assert.ok(isValidTimezone('UTC'))
  assert.ok(!isValidTimezone('Mars/Olympus'))
  assert.ok(!isValidTimezone(''))
  assert.ok(!isValidTimezone(null))
  assert.ok(!isValidTimezone('Asia/Tokyo '))
})

test('coerceTimezone 不回退成空字串', () => {
  // 少了時區，所有 'HH:mm' 就失去明確語意，外部查詢也無從換算
  assert.equal(coerceTimezone('Asia/Seoul'), 'Asia/Seoul')
  assert.equal(coerceTimezone('Mars/Olympus'), DEFAULT_TIME_ZONE)
  assert.equal(coerceTimezone(undefined), DEFAULT_TIME_ZONE)
})

test('getUtcOffset 從時區名稱推算偏移', () => {
  const winter = new Date('2026-12-16T12:00:00Z')
  assert.equal(getUtcOffset('Asia/Tokyo', winter), '+09:00')
  assert.equal(getUtcOffset('Asia/Taipei', winter), '+08:00')
  assert.equal(getUtcOffset('UTC', winter), '+00:00')
})

/**
 * 偏移不另存欄位、一律從時區推算的理由就在這裡：
 * 有日光節約的地區，同一個時區在不同日期的偏移不同，
 * 存一個固定值會在半年裡錯一小時。
 */
test('getUtcOffset 會跟著日光節約改變', () => {
  const winter = new Date('2026-12-16T12:00:00Z')
  const summer = new Date('2026-07-16T12:00:00Z')

  assert.equal(getUtcOffset('America/New_York', winter), '-05:00')
  assert.equal(getUtcOffset('America/New_York', summer), '-04:00')
  assert.equal(getUtcOffset('Europe/London', winter), '+00:00')
  assert.equal(getUtcOffset('Europe/London', summer), '+01:00')
})

test('getUtcOffset 對壞輸入回 +00:00，不 throw', () => {
  assert.equal(getUtcOffset('Mars/Olympus', new Date()), '+00:00')
  assert.equal(getUtcOffset('Asia/Tokyo', new Date('不是日期')), '+00:00')
  assert.equal(getUtcOffset(null, new Date()), '+00:00')
})
