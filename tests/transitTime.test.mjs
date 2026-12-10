import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEPARTURE_MODE,
  buildDepartureTime,
  buildPlanUrl,
  normalizePlanResponse,
} from '../src/utils/transitTime'

/**
 * legGeometry 的 points 取自 Transitous 真實回應的前綴（東京新宿一帶，precision 7）。
 * 刻意用真實字串而不是自己編一段：precision 7 的經度會超過 2^31，
 * 那正是解碼器出過 32 位元溢位 bug 的地方，用假資料就測不到。
 */
const REAL_GEOMETRY = {
  points: 'coevgT_mnqgrAaz@dC??iq@`C??m_AtDqfAjC??e~AvHmx@bC??{AlU??gvA',
  precision: 7,
  length: 13,
}

const planResponse = (legs) => ({
  itineraries: [{ duration: 1800, startTime: '2026-12-16T09:05:00Z', endTime: '2026-12-16T09:35:00Z', transfers: 0, legs }],
  direct: [],
})

const PLACE = { id: 'p', time: '23:30', position: [35.6896, 139.7006] }

/* -------------------------------------------------------------------------- */
/* 出發時刻與時區                                                             */
/* -------------------------------------------------------------------------- */

test('出發時刻帶上行程時區推算出的 UTC 偏移', () => {
  assert.equal(
    buildDepartureTime({ dayDate: '2026-12-16', fromPlace: PLACE, timeZone: 'Asia/Tokyo' }).iso,
    '2026-12-16T23:30:00+09:00',
  )
})

test('同一筆資料換時區，送出的絕對時刻就不同', () => {
  // 時區寫死在常數裡的時候，不管行程在哪都當東京算
  assert.equal(
    buildDepartureTime({ dayDate: '2026-12-16', fromPlace: PLACE, timeZone: 'Asia/Taipei' }).iso,
    '2026-12-16T23:30:00+08:00',
  )
})

test('有日光節約的地區用當天的偏移，不是固定值', () => {
  assert.equal(
    buildDepartureTime({ dayDate: '2026-07-16', fromPlace: PLACE, timeZone: 'America/New_York' }).iso,
    '2026-07-16T23:30:00-04:00',
  )
  assert.equal(
    buildDepartureTime({ dayDate: '2026-12-16', fromPlace: PLACE, timeZone: 'America/New_York' }).iso,
    '2026-12-16T23:30:00-05:00',
  )
})

test('沒給時區時沿用 v3 以前的既有語意（東京）', () => {
  assert.equal(
    buildDepartureTime({ dayDate: '2026-12-16', fromPlace: PLACE }).iso,
    '2026-12-16T23:30:00+09:00',
  )
})

test('起點沒有時間時退回固定的 09:00，不用使用者當下的時間', () => {
  const departure = buildDepartureTime({
    dayDate: '2026-12-16',
    fromPlace: { id: 'x', position: [35.6, 139.7] },
    timeZone: 'Asia/Tokyo',
  })

  assert.equal(departure.iso, '2026-12-16T09:00:00+09:00')
  assert.ok(departure.fallbackUsed)
})

test('依現在時間查詢時，日期與行程當天不同會被標示出來', () => {
  const departure = buildDepartureTime({
    dayDate: '2026-12-16',
    fromPlace: PLACE,
    timeZone: 'Asia/Tokyo',
    mode: DEPARTURE_MODE.NOW,
    now: new Date('2026-12-20T01:00:00Z'),
  })

  assert.equal(departure.mode, DEPARTURE_MODE.NOW)
  assert.equal(departure.matchesTripDate, false, '班表可能不同，UI 要能提醒')
  assert.equal(departure.date, '2026-12-20', '用的是行程當地的日期，不是裝置時區的')
})

test('buildPlanUrl 沒有座標時回 null', () => {
  assert.equal(buildPlanUrl({ id: 'a' }, { id: 'b', position: [35.6, 139.7] }, 'x'), null)
  assert.ok(buildPlanUrl({ position: [35.6, 139.7] }, { position: [35.7, 139.8] }, 'x'))
})

/* -------------------------------------------------------------------------- */
/* 回應正規化                                                                 */
/* -------------------------------------------------------------------------- */

test('每一段 leg 的實際路線幾何都被解出來', () => {
  const result = normalizePlanResponse(planResponse([
    { mode: 'WALK', duration: 300, distance: 250, from: { name: 'START' }, to: { name: '新宿' }, legGeometry: REAL_GEOMETRY },
    { mode: 'REGIONAL_RAIL', duration: 600, routeShortName: 'JS', routeColor: 'fa2d18', from: { name: '新宿' }, to: { name: '渋谷' }, legGeometry: REAL_GEOMETRY },
  ]))

  assert.equal(result.resultType, 'transit')
  assert.deepEqual(result.legs.map((leg) => leg.kind), ['walk', 'transit'])
  result.legs.forEach((leg) => {
    assert.ok(Array.isArray(leg.geometry), '幾何要被解出來')
    assert.ok(leg.geometry.length >= 2)
    leg.geometry.forEach(([lat, lng]) => {
      assert.ok(lat > 35 && lat < 36, `緯度應在東京範圍，得到 ${lat}`)
      assert.ok(lng > 139 && lng < 140, `經度應在東京範圍，得到 ${lng}`)
    })
  })
})

test('routeColor 補上 # 並擋掉雜訊', () => {
  const colorOf = (routeColor) =>
    normalizePlanResponse(planResponse([
      { mode: 'BUS', duration: 60, routeColor, from: {}, to: {}, legGeometry: REAL_GEOMETRY },
    ])).legs[0].routeColor

  assert.equal(colorOf('fa2d18'), '#fa2d18')
  assert.equal(colorOf('#abcdef'), '#abcdef', '已經帶 # 的也接受')
  assert.equal(colorOf('ABCDEF'), '#ABCDEF')
  assert.equal(colorOf(''), null)
  assert.equal(colorOf('abc'), null, '長度不對')
  assert.equal(colorOf('zzzzzz'), null, '非十六進位')
  assert.equal(colorOf(undefined), null)
})

test('步行段沒有 routeColor', () => {
  const result = normalizePlanResponse(planResponse([
    { mode: 'WALK', duration: 60, routeColor: 'fa2d18', from: {}, to: {}, legGeometry: REAL_GEOMETRY },
  ]))
  assert.equal(result.legs[0].routeColor, null)
})

test('零長度幾何視為沒有幾何', () => {
  // 起終點是同一個站時，MOTIS 會回一段所有點都疊在一起的步行段
  const result = normalizePlanResponse(planResponse([
    { mode: 'WALK', duration: 0, from: {}, to: {}, legGeometry: { points: '_ibE_seK??', precision: 5, length: 2 } },
  ]))
  assert.equal(result.legs[0].geometry, null)
})

test('缺少或壞掉的 legGeometry 不會讓整筆結果失敗', () => {
  const result = normalizePlanResponse(planResponse([
    { mode: 'WALK', duration: 60, from: {}, to: {} },
    { mode: 'WALK', duration: 60, from: {}, to: {}, legGeometry: { points: 123, precision: 7 } },
    { mode: 'WALK', duration: 60, from: {}, to: {}, legGeometry: { points: 'abc' } },
  ]))

  assert.deepEqual(result.legs.map((leg) => leg.geometry), [null, null, null])
  assert.equal(result.resultType, 'transit', '幾何只是裝飾，結果本身仍然有效')
})

test('itineraries 空但 direct 有值 → 純步行結果', () => {
  const result = normalizePlanResponse({
    itineraries: [],
    direct: [{ duration: 900, legs: [{ mode: 'WALK', duration: 900, distance: 1200, from: {}, to: {}, legGeometry: REAL_GEOMETRY }] }],
  })
  assert.equal(result.resultType, 'walking')
  assert.ok(result.legs[0].geometry)
})

test('兩者都空 → none，而且不是錯誤', () => {
  const result = normalizePlanResponse({ itineraries: [], direct: [] })
  assert.equal(result.resultType, 'none')
  assert.equal(result.durationMinutes, null)
  assert.deepEqual(result.legs, [])
  assert.deepEqual(result.routes, [])
})

test('空的回應不會 throw', () => {
  for (const payload of [null, undefined, {}, { itineraries: null }]) {
    assert.equal(normalizePlanResponse(payload).resultType, 'none')
  }
})

test('依總時間排序，頂層摘要取最快那條', () => {
  const result = normalizePlanResponse({
    itineraries: [
      { duration: 3600, legs: [{ mode: 'WALK', duration: 3600, from: {}, to: {} }] },
      { duration: 900, legs: [{ mode: 'WALK', duration: 900, from: {}, to: {} }] },
    ],
    direct: [],
  })

  assert.equal(result.durationMinutes, 15, '15 分鐘那條才是最快的')
  assert.equal(result.routes[0].durationMinutes, 15)
})
