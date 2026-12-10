import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ROUTE_LINE_COLOR,
  buildMapPlaces,
  buildRouteSegments,
  flattenPlaces,
  getItemMinutes,
  getItemPlace,
  getScheduleNumbers,
  sortItemsByTime,
  toPlaceItem,
} from '../src/utils/dayItems'
import { CATEGORIES } from '../src/data/categories'

const place = (id, lat, lng, extra = {}) => ({
  id,
  name: id,
  time: '09:00',
  category: 'sightseeing',
  position: [lat, lng],
  ...extra,
})
const sub = (id, places, category = 'shopping') => ({
  type: 'subItinerary',
  id,
  name: id,
  category,
  places,
})

/* -------------------------------------------------------------------------- */
/* 排序                                                                       */
/* -------------------------------------------------------------------------- */

test('sortItemsByTime 把翌日的項目排到最後，不是最前面', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1, { time: '19:00', name: '晚餐' })),
    toPlaceItem(place('c', 35.3, 139.3, { time: '01:30', dayOffset: 1, name: '回飯店' })),
    toPlaceItem(place('b', 35.2, 139.2, { time: '23:00', name: '居酒屋' })),
  ]

  assert.deepEqual(
    sortItemsByTime(items).map((item) => item.place.name),
    ['晚餐', '居酒屋', '回飯店'],
  )
})

test('沒有時間的項目排到最後，同時間維持原順序', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1, { time: '' })),
    toPlaceItem(place('b', 35.2, 139.2, { time: '09:00' })),
    toPlaceItem(place('c', 35.3, 139.3, { time: '09:00' })),
  ]

  assert.deepEqual(sortItemsByTime(items).map((item) => item.place.id), ['b', 'c', 'a'])
})

test('子行程以第一個 child 的時間為代表', () => {
  const group = sub('s1', [place('p1', 35.1, 139.1, { time: '14:00' })])
  assert.equal(getItemPlace(group).id, 'p1')
  assert.equal(getItemMinutes(group), 14 * 60)

  const empty = sub('s2', [])
  assert.equal(getItemPlace(empty), null)
  assert.equal(getItemMinutes(empty), null)
})

/* -------------------------------------------------------------------------- */
/* 編號與攤平                                                                 */
/* -------------------------------------------------------------------------- */

test('編號只給正式行程，子行程與子地點都不佔編號', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1)),
    sub('s1', [place('s1p1', 35.15, 139.15), place('s1p2', 35.16, 139.16)]),
    toPlaceItem(place('b', 35.2, 139.2)),
  ]

  const numbers = getScheduleNumbers(items)
  assert.equal(numbers.size, 2)
  assert.equal(numbers.get('a'), 1)
  assert.equal(numbers.get('b'), 2)
  assert.equal(numbers.get('s1p1'), undefined)
})

test('flattenPlaces 的順序就是畫面順序，含子地點', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1)),
    sub('s1', [place('s1p1', 35.15, 139.15)]),
    toPlaceItem(place('b', 35.2, 139.2)),
  ]
  assert.deepEqual(flattenPlaces(items).map((p) => p.id), ['a', 's1p1', 'b'])
})

/* -------------------------------------------------------------------------- */
/* 動線線段（Tier 0）                                                          */
/* -------------------------------------------------------------------------- */

const shapeOf = (items) =>
  buildRouteSegments(buildMapPlaces(items)).map((s) => `${s.id}:${s.kind}:${s.color}`)

test('兩端都是正式行程 → 主幹，用中性色', () => {
  // 一段連線的兩端常是不同分類（住宿→美食），挑其中一邊的顏色
  // 會讓線看起來「屬於」那個地點，所以主幹一律中性色
  const items = [
    toPlaceItem(place('a', 35.1, 139.1, { category: 'hotel' })),
    toPlaceItem(place('b', 35.2, 139.2, { category: 'food' })),
    toPlaceItem(place('c', 35.3, 139.3)),
  ]

  assert.deepEqual(shapeOf(items), [
    `a->b:backbone:${ROUTE_LINE_COLOR}`,
    `b->c:backbone:${ROUTE_LINE_COLOR}`,
  ])
})

test('子行程的進入／內部／離開都算 sub，顏色跟隨上方最近的正式行程', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1, { category: 'hotel' })),
    sub('s1', [place('s1p1', 35.15, 139.15), place('s1p2', 35.16, 139.16)]),
    toPlaceItem(place('b', 35.2, 139.2, { category: 'food' })),
  ]

  assert.deepEqual(shapeOf(items), [
    `a->s1p1:sub:${CATEGORIES.hotel.color}`,
    `s1p1->s1p2:sub:${CATEGORIES.hotel.color}`,
    `s1p2->b:sub:${CATEGORIES.hotel.color}`,
  ])
})

test('每個 sub 線段都帶 subItineraryId，聚焦時才能加粗那一組', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1)),
    sub('s1', [place('s1p1', 35.15, 139.15)]),
    toPlaceItem(place('b', 35.2, 139.2)),
  ]

  const segments = buildRouteSegments(buildMapPlaces(items))
  assert.deepEqual(segments.map((s) => s.subItineraryId), ['s1', 's1'])
})

test('子行程排在最前面（上方沒有正式行程）→ 退回自己的分類色', () => {
  const items = [
    sub('s1', [place('s1p1', 35.1, 139.1)]),
    toPlaceItem(place('a', 35.2, 139.2, { category: 'food' })),
  ]
  assert.deepEqual(shapeOf(items), [`s1p1->a:sub:${CATEGORIES.shopping.color}`])
})

test('空的子行程不會讓動線斷掉', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1)),
    sub('empty', []),
    toPlaceItem(place('b', 35.2, 139.2)),
  ]
  assert.deepEqual(shapeOf(items), [`a->b:backbone:${ROUTE_LINE_COLOR}`])
})

test('相鄰兩個不同子行程：連接段算「進入的那一組」', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1, { category: 'hotel' })),
    sub('s1', [place('s1p1', 35.15, 139.15)]),
    toPlaceItem(place('b', 35.2, 139.2, { category: 'nature' })),
    sub('s2', [place('s2p1', 35.25, 139.25)]),
  ]

  assert.deepEqual(
    buildRouteSegments(buildMapPlaces(items)).map((s) => `${s.id}:${s.subItineraryId}`),
    ['a->s1p1:s1', 's1p1->b:s1', 'b->s2p1:s2'],
  )
})

test('同座標的相鄰兩點不產生線段', () => {
  // defaultTrip 有多組共用的「⚠ 座標待確認」佔位座標；
  // 兩點位置相同時畫不出線，跳過可避免留下退化的零長度路徑，
  // 而且因為位置相同，動線在視覺上仍然連續
  const items = [
    toPlaceItem(place('a', 35.1, 139.1)),
    toPlaceItem(place('b', 35.1, 139.1)),
    toPlaceItem(place('c', 35.2, 139.2)),
  ]
  assert.deepEqual(shapeOf(items), [`b->c:backbone:${ROUTE_LINE_COLOR}`])
})

test('動線的邊界情況', () => {
  assert.deepEqual(buildRouteSegments(buildMapPlaces([toPlaceItem(place('a', 35.1, 139.1))])), [])
  assert.deepEqual(buildRouteSegments(buildMapPlaces([])), [])
  assert.deepEqual(buildRouteSegments(undefined), [])
  assert.deepEqual(buildRouteSegments(null), [])
})

test('線段自帶兩端的 id / name / position，查詢步行路線與 popup 都要用', () => {
  const items = [
    toPlaceItem(place('a', 35.1, 139.1)),
    toPlaceItem(place('b', 35.2, 139.2)),
  ]
  const [segment] = buildRouteSegments(buildMapPlaces(items))

  assert.deepEqual(segment.from, { id: 'a', name: 'a', position: [35.1, 139.1] })
  assert.deepEqual(segment.to, { id: 'b', name: 'b', position: [35.2, 139.2] })
  // 座標只出現一次，不另外再存一份 positions
  assert.equal(segment.positions, undefined)
})
