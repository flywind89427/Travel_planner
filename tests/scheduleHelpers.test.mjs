import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import {
  createDayId,
  createScheduleId,
  createSubItineraryId,
  formatDuration,
  formatPlaceEnd,
  formatPlaceTime,
  getPlaceEnd,
  normalizeSchedule,
  validateSchedule,
} from '../src/utils/scheduleHelpers'

test('getPlaceEnd 跨午夜時回傳 dayOffset，而不是只回時鐘時間', () => {
  // 只回 '01:00' 的話呼叫端無從得知那是隔天
  assert.deepEqual(getPlaceEnd({ time: '23:30', duration: 90 }), { time: '01:00', dayOffset: 1 })
  assert.deepEqual(getPlaceEnd({ time: '22:00', duration: 300 }), { time: '03:00', dayOffset: 1 })
  assert.deepEqual(getPlaceEnd({ time: '09:00', duration: 60 }), { time: '10:00', dayOffset: 0 })
})

test('getPlaceEnd 從翌日的開始時間繼續算', () => {
  assert.deepEqual(
    getPlaceEnd({ time: '01:30', dayOffset: 1, duration: 60 }),
    { time: '02:30', dayOffset: 1 },
  )
})

test('getPlaceEnd 沒有有效開始時間時回 null', () => {
  assert.equal(getPlaceEnd({ time: '', duration: 60 }), null)
  assert.equal(getPlaceEnd({ time: '99:99' }), null)
  assert.equal(getPlaceEnd(null), null)
})

test('getPlaceEnd 的 duration 容錯', () => {
  assert.deepEqual(getPlaceEnd({ time: '09:00' }), { time: '09:00', dayOffset: 0 })
  assert.deepEqual(getPlaceEnd({ time: '09:00', duration: 'abc' }), { time: '09:00', dayOffset: 0 })
})

test('formatPlaceTime / formatPlaceEnd 加上「翌日」前綴', () => {
  assert.equal(formatPlaceTime({ time: '09:00' }), '09:00')
  assert.equal(formatPlaceTime({ time: '01:30', dayOffset: 1 }), '翌日 01:30')
  assert.equal(formatPlaceTime({ time: '' }), '')
  assert.equal(formatPlaceTime(null), '')

  assert.equal(formatPlaceEnd({ time: '23:30', duration: 90 }), '翌日 01:00')
  assert.equal(formatPlaceEnd({ time: '09:00', duration: 60 }), '10:00')
  assert.equal(formatPlaceEnd({ time: '' }), '')
})

test('formatDuration', () => {
  assert.equal(formatDuration(90), '1h 30m')
  assert.equal(formatDuration(60), '1h')
  assert.equal(formatDuration(45), '45m')
  assert.equal(formatDuration(0), null)
  assert.equal(formatDuration(-5), null)
  assert.equal(formatDuration('abc'), null)
})

/**
 * id 改用 UUID 而不是「時間戳 + module 流水號」：流水號在重新載入後會歸零，
 * 所以兩份源自同一份範本的行程必定撞 id——做匯入／同步時就會踩到。
 */
test('id 大量產生不重複', () => {
  const ids = new Set(Array.from({ length: 5000 }, createScheduleId))
  assert.equal(ids.size, 5000)
})

test('三種 id 各有前綴，方便除錯時分辨', () => {
  assert.match(createScheduleId(), /^sch-/)
  assert.match(createDayId(), /^day-/)
  assert.match(createSubItineraryId(), /^sub-/)
})

/**
 * randomUUID 需要 secure context。localhost 算，但 `npm run dev -- --host`
 * 之後用內網 IP 連進來就不算，那時 randomUUID 是 undefined——所以要有回退路徑。
 * 這裡把三條分支都跑過，確認每一條都產生唯一值。
 */
test('三條 id 產生分支都唯一，且優先用 randomUUID', () => {
  // 注意：Node 18 的 ESM 模組裡 globalThis.crypto 是 undefined
  //（要到 Node 20+ 才是全域），所以這裡從 node:crypto 取 webcrypto 來模擬瀏覽器
  const original = globalThis.crypto

  try {
    // 分支 1：secure context（瀏覽器 https / localhost）
    globalThis.crypto = webcrypto
    const viaUuid = Array.from({ length: 2000 }, createScheduleId)
    assert.equal(new Set(viaUuid).size, 2000, 'randomUUID 分支')
    assert.match(viaUuid[0], /^sch-[0-9a-f]{8}-[0-9a-f]{4}-/, '應該是 UUID 格式')

    // 分支 2：非 secure context —— randomUUID 不存在，但 getRandomValues 可用
    globalThis.crypto = { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) }
    const viaRandomValues = Array.from({ length: 2000 }, createScheduleId)
    assert.equal(new Set(viaRandomValues).size, 2000, 'getRandomValues 分支')
    assert.match(viaRandomValues[0], /^sch-[0-9a-f]{32}$/, '應該是 32 字元 hex')

    // 分支 3：連 crypto 都沒有
    globalThis.crypto = undefined
    assert.equal(new Set(Array.from({ length: 2000 }, createScheduleId)).size, 2000, '最終回退分支')
  } finally {
    globalThis.crypto = original
  }
})

test('normalizeSchedule 整理表單輸入並轉正確型別', () => {
  const result = normalizeSchedule({
    time: '23:30',
    dayOffset: true,
    name: '  居酒屋  ',
    nameLocal: '',
    duration: '90',
    note: '  好吃  ',
    lat: '35.6',
    lng: '139.7',
    category: '',
    googleMapsUrl: '  ',
  })

  assert.equal(result.dayOffset, 1, 'checkbox 的 true 要轉成 1')
  assert.equal(result.name, '居酒屋', '前後空白要去掉')
  assert.equal(result.duration, 90, '字串要轉數字')
  assert.equal(result.category, 'sightseeing', '空值回退預設分類')
  assert.deepEqual(result.position, [35.6, 139.7])
  assert.equal(result.googleMapsUrl, '')
  assert.equal(result.note, '好吃')
})

test('normalizeSchedule 的 dayOffset 只有 0 / 1', () => {
  assert.equal(normalizeSchedule({ dayOffset: false, name: 'x', lat: 0, lng: 0 }).dayOffset, 0)
  assert.equal(normalizeSchedule({ dayOffset: 1, name: 'x', lat: 0, lng: 0 }).dayOffset, 1)
  assert.equal(normalizeSchedule({ name: 'x', lat: 0, lng: 0 }).dayOffset, 0)
})

test('validateSchedule 合法輸入沒有錯誤', () => {
  const errors = validateSchedule({ time: '23:30', name: '居酒屋', duration: 90, lat: 35.6, lng: 139.7 })
  assert.deepEqual(errors, {})
})

test('validateSchedule 擋掉各種不合法輸入', () => {
  const base = { time: '09:00', name: 'x', duration: 60, lat: 35.6, lng: 139.7 }

  assert.ok(validateSchedule({ ...base, time: '99:99' }).time, '不合法時間')
  assert.ok(validateSchedule({ ...base, time: '' }).time, '表單要求必填時間')
  assert.ok(validateSchedule({ ...base, name: '   ' }).name, '只有空白的名稱')
  assert.ok(validateSchedule({ ...base, duration: -1 }).duration, '負的停留時間')
  assert.ok(validateSchedule({ ...base, duration: 'abc' }).duration, '非數字')
  assert.ok(validateSchedule({ ...base, lat: '', lng: '' }).location, '沒有座標')
  assert.ok(validateSchedule({ ...base, lat: 999 }).location, '超範圍的緯度')
  assert.ok(validateSchedule({ ...base, googleMapsUrl: 'https://example.com' }).googleMapsUrl)
})

test('validateSchedule 的 googleMapsUrl 可留空', () => {
  const base = { time: '09:00', name: 'x', duration: 60, lat: 35.6, lng: 139.7 }
  assert.equal(validateSchedule({ ...base, googleMapsUrl: '' }).googleMapsUrl, undefined)
  assert.equal(validateSchedule(base).googleMapsUrl, undefined)
})
