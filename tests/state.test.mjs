import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TRIP_ACTIONS, tripReducer } from '../src/state/tripReducer'
import { HISTORY_ACTIONS, initHistory, withUndo } from '../src/state/undoable'
import { toPlaceItem } from '../src/utils/dayItems'
import { validateScheduleTimes } from '../src/utils/scheduleValidation'

const place = (id, extra = {}) => ({
  id,
  name: id,
  time: '09:00',
  category: 'sightseeing',
  position: [35.6, 139.7],
  ...extra,
})

const makeTrip = (items = []) => ({
  id: 't',
  title: 'x',
  subtitle: '',
  timezone: 'Asia/Tokyo',
  days: [{ id: 'd1', dayNumber: 1, date: '2026-12-16', description: '', items }],
})

/* -------------------------------------------------------------------------- */
/* 可復原                                                                     */
/* -------------------------------------------------------------------------- */

test('undo 把刪掉的行程救回來', () => {
  const reducer = withUndo(tripReducer)
  let state = initHistory(makeTrip([toPlaceItem(place('p1', { name: '保留' }))]))

  state = reducer(state, { type: TRIP_ACTIONS.DELETE_SCHEDULE, dayId: 'd1', id: 'p1' })
  assert.equal(state.present.days[0].items.length, 0)

  state = reducer(state, { type: HISTORY_ACTIONS.UNDO })
  assert.equal(state.present.days[0].items[0].place.name, '保留')
  assert.equal(state.past.length, 0, '歷史用完了')
})

test('沒有歷史時 undo 不做任何事', () => {
  const reducer = withUndo(tripReducer)
  const state = initHistory(makeTrip())
  assert.equal(reducer(state, { type: HISTORY_ACTIONS.UNDO }), state, '回傳同一個 reference')
})

test('沒有造成改變的 action 不佔用一步歷史', () => {
  // 例如拖曳放回原位、或找不到那個 day。reducer 回傳同一個 reference 就代表沒改
  const reducer = withUndo(tripReducer)
  const state = initHistory(makeTrip([toPlaceItem(place('p1'))]))

  const sameTarget = reducer(state, { type: TRIP_ACTIONS.REORDER_SCHEDULES, dayId: 'd1', activeId: 'p1', overId: 'p1' })
  assert.equal(sameTarget.past.length, 0)

  const missingDay = reducer(state, { type: TRIP_ACTIONS.DELETE_SCHEDULE, dayId: '不存在', id: 'p1' })
  assert.equal(missingDay.past.length, 0, '找不到 day 時也不該留歷史')

  const missingPlace = reducer(state, { type: TRIP_ACTIONS.DELETE_SCHEDULE, dayId: 'd1', id: '不存在' })
  assert.equal(missingPlace.past.length, 0, '找不到 place 時也不該留歷史')

  const updateMissing = reducer(state, {
    type: TRIP_ACTIONS.UPDATE_SCHEDULE,
    dayId: 'd1',
    id: '不存在',
    values: { time: '10:00', name: 'x', lat: 35.6, lng: 139.7 },
  })
  assert.equal(updateMissing.past.length, 0, '更新不存在的 place 同樣不該留歷史')
})

test('無效操作連 trip 物件都不該換新的（避免多一次 localStorage 寫入）', () => {
  // useTrip 的自動儲存是 useEffect([trip])，trip 換了新 reference 就會寫一次
  const trip = makeTrip([toPlaceItem(place('p1'))])

  assert.equal(
    tripReducer(trip, { type: TRIP_ACTIONS.DELETE_SCHEDULE, dayId: '不存在', id: 'p1' }),
    trip,
  )
  assert.equal(
    tripReducer(trip, { type: TRIP_ACTIONS.DELETE_SCHEDULE, dayId: 'd1', id: '不存在' }),
    trip,
  )
})

test('有效操作當然要產生新的 trip', () => {
  const trip = makeTrip([toPlaceItem(place('p1'))])
  const next = tripReducer(trip, { type: TRIP_ACTIONS.DELETE_SCHEDULE, dayId: 'd1', id: 'p1' })

  assert.notEqual(next, trip)
  assert.equal(next.days[0].items.length, 0)
})

test('重設行程也在歷史裡，誤按救得回來', () => {
  const reducer = withUndo(tripReducer)
  const original = makeTrip([toPlaceItem(place('p1', { name: '我的行程' }))])
  let state = initHistory(original)

  state = reducer(state, { type: TRIP_ACTIONS.RESET_TRIP, trip: makeTrip() })
  assert.equal(state.present.days[0].items.length, 0)

  state = reducer(state, { type: HISTORY_ACTIONS.UNDO })
  assert.equal(state.present.days[0].items[0].place.name, '我的行程')
})

test('歷史有上限，不會無限累積', () => {
  const reducer = withUndo(tripReducer, { limit: 3 })
  let state = initHistory(makeTrip())

  for (let i = 0; i < 10; i += 1) {
    state = reducer(state, { type: TRIP_ACTIONS.UPDATE_DAY, dayId: 'd1', values: { date: `2026-12-${10 + i}`, description: `${i}` } })
  }

  assert.equal(state.past.length, 3)
})

/* -------------------------------------------------------------------------- */
/* trip 層欄位                                                                */
/* -------------------------------------------------------------------------- */

test('UPDATE_TRIP 可以改時區', () => {
  const next = tripReducer(makeTrip(), { type: TRIP_ACTIONS.UPDATE_TRIP, values: { timezone: 'Asia/Seoul' } })
  assert.equal(next.timezone, 'Asia/Seoul')
})

/**
 * 白名單而不是把 values 整包展開：否則呼叫端能塞進任何欄位，
 * 而 storage 的白名單會默默把它們丟掉，變成「改了卻沒存到」的靜默失敗。
 */
test('UPDATE_TRIP 忽略白名單外的欄位', () => {
  const base = makeTrip([toPlaceItem(place('p1'))])
  const next = tripReducer(base, {
    type: TRIP_ACTIONS.UPDATE_TRIP,
    values: { timezone: 'Asia/Seoul', days: [], id: 'hijacked', evil: 1 },
  })

  assert.equal(next.timezone, 'Asia/Seoul')
  assert.equal(next.days.length, 1, 'days 不可被覆寫')
  assert.equal(next.id, 't', 'id 不可被覆寫')
  assert.equal(next.evil, undefined)
})

test('UPDATE_TRIP 擋掉型別不對的值', () => {
  const next = tripReducer(makeTrip(), { type: TRIP_ACTIONS.UPDATE_TRIP, values: { timezone: 123 } })
  assert.equal(next.timezone, 'Asia/Tokyo', '非字串不寫入')
})

/* -------------------------------------------------------------------------- */
/* 天數管理                                                                   */
/* -------------------------------------------------------------------------- */

test('REPLACE_DAYS 依順序重新編號，date 跟著那一天搬移', () => {
  const trip = {
    ...makeTrip(),
    days: [
      { id: 'd1', dayNumber: 1, date: '2026-12-16', description: 'A', items: [] },
      { id: 'd2', dayNumber: 2, date: '2026-12-17', description: 'B', items: [] },
    ],
  }

  const next = tripReducer(trip, { type: TRIP_ACTIONS.REPLACE_DAYS, days: [trip.days[1], trip.days[0]] })

  assert.deepEqual(next.days.map((d) => [d.dayNumber, d.description, d.date]), [
    [1, 'B', '2026-12-17'],
    [2, 'A', '2026-12-16'],
  ])
})

test('REPLACE_DAYS 不接受空陣列', () => {
  const trip = makeTrip()
  assert.equal(tripReducer(trip, { type: TRIP_ACTIONS.REPLACE_DAYS, days: [] }), trip)
  assert.equal(tripReducer(trip, { type: TRIP_ACTIONS.REPLACE_DAYS, days: null }), trip)
})

/* -------------------------------------------------------------------------- */
/* 時間檢查                                                                   */
/* -------------------------------------------------------------------------- */

test('跨午夜的深夜行程不會被誤判成時間順序異常', () => {
  const result = validateScheduleTimes([
    { id: 'a', name: '晚餐', time: '19:00' },
    { id: 'b', name: '居酒屋', time: '23:00' },
    { id: 'c', name: '回飯店', time: '01:30', dayOffset: 1 },
  ])

  assert.equal(result.hasError, false)
  assert.deepEqual(result.errorIds, [])
})

test('沒標 dayOffset 的凌晨時間仍然會被抓出來', () => {
  // 這才是真的排錯：使用者把凌晨的行程當成當天 01:30
  const result = validateScheduleTimes([
    { id: 'a', name: '晚餐', time: '19:00' },
    { id: 'b', name: '居酒屋', time: '23:00' },
    { id: 'c', name: '回飯店', time: '01:30', dayOffset: 0 },
  ])

  assert.ok(result.hasError)
  assert.deepEqual(result.errorIds.sort(), ['b', 'c'])
})

test('沒有時間的項目只給提示，不參與順序比較', () => {
  const result = validateScheduleTimes([
    { id: 'a', name: 'x', time: '' },
    { id: 'b', name: 'y', time: '09:00' },
  ])

  assert.equal(result.hasError, false)
  assert.ok(result.warningIds.includes('a'))
})

test('相同時間給警告而不是錯誤', () => {
  const result = validateScheduleTimes([
    { id: 'a', name: 'x', time: '09:00' },
    { id: 'b', name: 'y', time: '09:00' },
  ])

  assert.equal(result.hasError, false)
  assert.deepEqual(result.warningIds.sort(), ['a', 'b'])
})

test('空輸入不會 throw', () => {
  assert.equal(validateScheduleTimes([]).hasError, false)
  assert.equal(validateScheduleTimes(null).hasError, false)
})
