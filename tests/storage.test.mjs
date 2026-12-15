import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { clearTrip, isValidTrip, loadTrip, saveTrip } from '../src/utils/storage'
import { defaultTrip } from '../src/data/defaultTrip'
import { flattenPlaces } from '../src/utils/dayItems'
import { validateScheduleTimes } from '../src/utils/scheduleValidation'

/**
 * storage 只在呼叫時讀 window.localStorage（不是 module 載入時），
 * 所以在這裡補一個最小的替身就夠了，不需要 jsdom。
 */
const store = new Map()
globalThis.window = {
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  },
}

const KEY = 'travel-planner:trip'
const put = (payload) => store.set(KEY, JSON.stringify(payload))
const stored = () => JSON.parse(store.get(KEY))

// 修復過程會 console.warn，測試輸出不需要那些雜訊
const silence = () => {
  const warn = console.warn
  const error = console.error
  console.warn = () => {}
  console.error = () => {}
  return () => {
    console.warn = warn
    console.error = error
  }
}

beforeEach(() => store.clear())

/* -------------------------------------------------------------------------- */
/* 版本遷移                                                                   */
/* -------------------------------------------------------------------------- */

test('v1 的 day.places 升級成 day.items', () => {
  put({
    version: 1,
    trip: {
      id: 't',
      title: 'v1',
      days: [{
        id: 'd1',
        dayNumber: 1,
        title: '舊的描述欄位',
        places: [{ id: 'p1', name: '東京車站', time: '09:00', duration: 30, category: 'transport', position: [35.68, 139.76] }],
      }],
    },
  })

  const trip = loadTrip()
  assert.deepEqual(trip.days[0].items.map((item) => item.type), ['place'])
  assert.equal(trip.days[0].items[0].place.name, '東京車站')
  assert.equal(trip.days[0].description, '舊的描述欄位', '舊的 title 欄位要轉成 description')
})

/**
 * v3 → v4 是第一個真正需要版本資訊的遷移：v3 資料沒有時區欄位，
 * 但它的時間一直都是東京當地時間（當時 transitTime 把 'Asia/Tokyo' 寫死在常數裡），
 * 所以補這個值是忠實還原既有語意，不是猜一個預設值。coerce 做不到——
 * 它看不出資料是哪一版寫的。
 */
test('v3 → v4 補上 trip.timezone', () => {
  put({
    version: 3,
    trip: {
      id: 't', title: 'v3', subtitle: '東京',
      days: [{ id: 'd1', dayNumber: 1, date: '2026-12-16', description: '', items: [] }],
    },
  })

  assert.equal(loadTrip().timezone, 'Asia/Tokyo')
})

test('v4 資料裡使用者自己選的時區不會被遷移覆蓋', () => {
  put({
    version: 4,
    trip: {
      id: 't', title: 'Seoul', subtitle: '', timezone: 'Asia/Seoul',
      days: [{ id: 'd1', dayNumber: 1, date: '2026-12-16', description: '', items: [] }],
    },
  })

  assert.equal(loadTrip().timezone, 'Asia/Seoul')
})

test('v2 的欄位一路升到 v4：補 dayOffset、丟掉已廢除的欄位', () => {
  put({
    version: 2,
    trip: {
      id: 't', title: 'v2', subtitle: '東京',
      startDate: '2026-12-16', endDate: '2026-12-22', cover: 'x.jpg',
      days: [{
        id: 'd1', dayNumber: 99, date: '2026-12-16', description: '抵達',
        items: [
          { type: 'place', place: { id: 'p1', name: '羽田', time: '21:00', duration: 60, category: 'transport', position: [35.55, 139.78] } },
          { type: 'subItinerary', id: 's1', name: '澀谷逛街', color: '#ff0000', category: 'shopping', duration: 120, note: '', places: [{ id: 'p2', name: '109', time: '22:30', duration: 60, category: 'shopping', position: [35.66, 139.69] }] },
        ],
      }],
    },
  })

  const trip = loadTrip()
  assert.ok(!('startDate' in trip), 'startDate 不再保存，日期區間由 days 推導')
  assert.ok(!('endDate' in trip))
  assert.ok(!('cover' in trip), 'cover 從來沒有人用')
  assert.equal(trip.subtitle, '東京', 'subtitle 要保留')
  assert.equal(trip.days[0].items[0].place.dayOffset, 0, '補上 dayOffset')
  assert.equal(trip.days[0].items[1].places[0].dayOffset, 0, '子行程內的 place 也要補')
  assert.ok(!('color' in trip.days[0].items[1]), '幽靈 color 欄位要被丟掉')
  assert.equal(trip.days[0].dayNumber, 1, 'dayNumber 由順序推導，不信任存檔裡的 99')
})

/* -------------------------------------------------------------------------- */
/* 欄位修復                                                                   */
/* -------------------------------------------------------------------------- */

test('欄位值不合法時修復而不是丟掉整份行程', () => {
  const restore = silence()
  put({
    version: 4,
    trip: {
      id: 't', title: 'broken', subtitle: '', timezone: 'Asia/Tokyo',
      days: [{
        id: 'd1', dayNumber: 1, date: '2026-12-16', description: '',
        items: [
          { type: 'place', place: { id: 'p1', name: '時間壞掉', time: '99:99', duration: 'abc', category: '不存在的分類', position: [35.6, 139.7], dayOffset: 7 } },
          { type: 'place', place: { id: 'p2', name: '正常', time: '11:00', duration: 30, category: 'food', position: [35.61, 139.71] } },
        ],
      }],
    },
  })

  const trip = loadTrip()
  restore()

  assert.equal(trip.days[0].items.length, 2, '兩筆都要留下')
  const broken = trip.days[0].items[0].place
  assert.equal(broken.time, '', '99:99 清空')
  assert.equal(broken.duration, 0, "'abc' → 0")
  assert.equal(broken.category, 'sightseeing', '未知分類回退')
  assert.equal(broken.dayOffset, 0, '超範圍的 dayOffset 收斂')
})

test('座標不合法是唯一會讓該筆地點被移除的情況', () => {
  const restore = silence()
  put({
    version: 4,
    trip: {
      id: 't', title: 'x', subtitle: '', timezone: 'Asia/Tokyo',
      days: [{
        id: 'd1', dayNumber: 1, date: '', description: '',
        items: [
          { type: 'place', place: { id: 'p1', name: '座標壞掉', time: '10:00', category: 'food', position: [999, -999] } },
          { type: 'place', place: { id: 'p2', name: '正常', time: '11:00', category: 'food', position: [35.6, 139.7] } },
        ],
      }],
    },
  })

  const trip = loadTrip()
  restore()

  assert.deepEqual(trip.days[0].items.map((i) => i.place.name), ['正常'])
})

test('無效的時區會被修復成預設值', () => {
  put({
    version: 4,
    trip: {
      id: 't', title: 'x', subtitle: '', timezone: 'Mars/Olympus',
      days: [{ id: 'd1', dayNumber: 1, date: '', description: '', items: [] }],
    },
  })
  assert.equal(loadTrip().timezone, 'Asia/Tokyo')
})

/* -------------------------------------------------------------------------- */
/* 結構檢查：只有無法修復的結構問題才整份退回                                  */
/* -------------------------------------------------------------------------- */

test('結構壞掉就整份退回 null', () => {
  const restore = silence()

  put({ version: 4, trip: { id: 't', title: 'x', days: [] } })
  assert.equal(loadTrip(), null, 'days 不能是空的')

  put({ version: 999, trip: { id: 't', title: 'x', days: [{ id: 'd', dayNumber: 1, items: [] }] } })
  assert.equal(loadTrip(), null, '不支援的版本')

  store.set(KEY, '{壞掉的 JSON')
  assert.equal(loadTrip(), null, '不是合法 JSON')

  put({ version: 4, trip: { id: '', title: 'x', days: [{ id: 'd', dayNumber: 1, items: [] }] } })
  assert.equal(loadTrip(), null, 'trip.id 不能是空字串')

  restore()
})

test('沒有資料時回 null，不是丟錯', () => {
  assert.equal(loadTrip(), null)
})

test('localStorage 整個不可用時不會 throw', () => {
  const original = globalThis.window
  const restore = silence()
  try {
    globalThis.window = {
      get localStorage() {
        throw new Error('無痕模式')
      },
    }
    assert.equal(loadTrip(), null)
    assert.equal(saveTrip({ id: 't' }), false)
    assert.equal(clearTrip(), false)
  } finally {
    globalThis.window = original
    restore()
  }
})

/* -------------------------------------------------------------------------- */
/* 存檔 ↔ 讀取                                                                */
/* -------------------------------------------------------------------------- */

test('存檔寫出目前的版本號，讀回來完全一致', () => {
  const trip = {
    id: 'trip-1', title: 'RT', subtitle: '', timezone: 'Asia/Tokyo',
    days: [{
      id: 'd1', dayNumber: 1, date: '2026-12-16', description: '',
      items: [
        { type: 'place', place: { id: 'p1', time: '23:30', dayOffset: 0, name: '居酒屋', nameLocal: '', category: 'food', duration: 90, note: '', position: [35.6, 139.7], googleMapsUrl: '' } },
        { type: 'place', place: { id: 'p2', time: '01:30', dayOffset: 1, name: '回飯店', nameLocal: '', category: 'hotel', duration: 0, note: '', position: [35.7, 139.7], googleMapsUrl: '' } },
      ],
    }],
  }

  assert.ok(saveTrip(trip))
  assert.equal(stored().version, 4)
  assert.deepEqual(loadTrip(), trip, '讀回來要跟寫進去的一模一樣（幂等）')
})

test('clearTrip 清掉資料', () => {
  saveTrip({ id: 't', title: 'x', subtitle: '', timezone: 'Asia/Tokyo', days: [{ id: 'd1', dayNumber: 1, date: '', description: '', items: [] }] })
  assert.ok(store.has(KEY))
  assert.ok(clearTrip())
  assert.equal(loadTrip(), null)
})

/* -------------------------------------------------------------------------- */
/* 真實的 defaultTrip                                                          */
/* -------------------------------------------------------------------------- */

test('defaultTrip 通過結構檢查，且 round-trip 不掉資料也不觸發修復', () => {
  assert.ok(isValidTrip(defaultTrip))

  const placeCount = defaultTrip.days.flatMap((day) => flattenPlaces(day.items)).length

  // 任何 console.warn 都代表有欄位被修復——預設資料不該有這種情況
  const warnings = []
  const warn = console.warn
  console.warn = (...args) => warnings.push(args)

  saveTrip(defaultTrip)
  const loaded = loadTrip()

  console.warn = warn

  assert.deepEqual(warnings, [], '預設資料不該觸發任何修復警告')
  assert.equal(loaded.days.flatMap((day) => flattenPlaces(day.items)).length, placeCount)
  assert.equal(loaded.timezone, 'Asia/Tokyo')
  assert.ok(loaded.days.every((day, index) => day.dayNumber === index + 1), 'dayNumber 連續')
  // 不要斷言「全部都是 0」——那是舊資料的偶然性質，不是不變量。
  // 真正的不變量是：每筆都有 dayOffset，而且落在允許的範圍內
  const places = loaded.days.flatMap((day) => flattenPlaces(day.items))
  assert.ok(
    places.every((p) => p.dayOffset === 0 || p.dayOffset === 1),
    '每個地點都有合法的 dayOffset',
  )
})

test('預設行程含跨午夜的項目，而且不會被時間檢查誤判', () => {
  // 抵達時刻在 00:55，是 dayOffset 存在的理由本身
  const overnight = defaultTrip.days.flatMap((day) => flattenPlaces(day.items))
    .filter((place) => place.dayOffset === 1)

  assert.ok(overnight.length > 0, '預設行程應該有標記為翌日的項目')

  for (const day of defaultTrip.days) {
    const result = validateScheduleTimes(flattenPlaces(day.items))
    assert.equal(result.hasError, false, `Day ${day.dayNumber} 不該有時間順序錯誤`)
  }
})

test('isValidTrip 對自己輸出的格式成立（可當匯入的信任邊界）', () => {
  saveTrip(defaultTrip)
  assert.ok(isValidTrip(loadTrip()))
})
