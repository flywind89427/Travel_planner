import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WALKING_ERROR_KIND,
  clearWalkingRouteCache,
  fetchWalkingRoute,
  normalizeWalkingResponse,
} from '../src/utils/walkingRoute'
import { decodePolyline } from '../src/utils/polyline'

/**
 * Valhalla 的 shape 是 precision 6，而且回應裡不會告訴你（MOTIS 會）。
 * 這裡用 Google polyline 官方文件的參考字串當幾何：它的內容本身無所謂，
 * 重點是「用 6 解出來的值要剛好是官方 precision 5 答案的 1/10」，
 * 這樣才能證明 walkingRoute 真的用了 6 而不是別的值。
 */
const SHAPE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@'
const EXPECTED_P6 = decodePolyline(SHAPE, 6)

const okResponse = (payload) => ({
  ok: true,
  json: async () => payload,
})

const validPayload = {
  trip: {
    summary: { length: 4.23, time: 3240 },
    legs: [{ shape: SHAPE }],
  },
}

const A = { id: 'a', position: [35.6896, 139.7006] }
const B = { id: 'b', position: [35.658, 139.7016] }

beforeEach(() => clearWalkingRouteCache())

/* -------------------------------------------------------------------------- */
/* 回應正規化                                                                 */
/* -------------------------------------------------------------------------- */

test('用 precision 6 解 shape（Valhalla 的規格，不是回應給的）', () => {
  const route = normalizeWalkingResponse(validPayload)

  assert.deepEqual(route.geometry, EXPECTED_P6)
  // 若誤用 precision 5，數值會變成 10 倍
  assert.notDeepEqual(route.geometry, decodePolyline(SHAPE, 5))
})

test('距離換成公尺、時間換成分鐘', () => {
  const route = normalizeWalkingResponse(validPayload)
  assert.equal(route.distanceMeters, 4230, 'summary.length 是公里')
  assert.equal(route.durationMinutes, 54, 'summary.time 是秒')
})

test('極短的路徑至少算 1 分鐘，不顯示 0', () => {
  const route = normalizeWalkingResponse({
    trip: { summary: { length: 0.02, time: 18 }, legs: [{ shape: SHAPE }] },
  })
  assert.equal(route.durationMinutes, 1)
})

test('多段 legs 的幾何接起來，並去掉重複的接點', () => {
  const route = normalizeWalkingResponse({
    trip: { summary: { length: 1, time: 600 }, legs: [{ shape: SHAPE }, { shape: SHAPE }] },
  })

  // 兩段各 3 點，接起來應該是 3 + (3 - 1) = 5
  assert.equal(route.geometry.length, EXPECTED_P6.length * 2 - 1)
})

test('summary 缺值時幾何仍然可用，距離時間回 null', () => {
  const route = normalizeWalkingResponse({ trip: { legs: [{ shape: SHAPE }] } })
  assert.ok(route.geometry.length >= 2)
  assert.equal(route.distanceMeters, null)
  assert.equal(route.durationMinutes, null)
})

test('沒有可用幾何時回 null', () => {
  assert.equal(normalizeWalkingResponse(null), null)
  assert.equal(normalizeWalkingResponse({}), null)
  assert.equal(normalizeWalkingResponse({ trip: { legs: [] } }), null)
  assert.equal(normalizeWalkingResponse({ trip: { legs: [{ shape: '' }] } }), null)
  assert.equal(normalizeWalkingResponse({ trip: { legs: [{}] } }), null)
  // 只有一個點連不成線
  assert.equal(normalizeWalkingResponse({ trip: { legs: [{ shape: '_p~iF~ps|U' }] } }), null)
})

/* -------------------------------------------------------------------------- */
/* 查詢流程                                                                   */
/* -------------------------------------------------------------------------- */

test('成功查詢回傳正規化的路線', async () => {
  const result = await fetchWalkingRoute({ from: A, to: B, fetchImpl: async () => okResponse(validPayload) })

  assert.equal(result.error, null)
  assert.equal(result.route.distanceMeters, 4230)
  assert.deepEqual(result.route.geometry, EXPECTED_P6)
})

test('送出的是 pedestrian costing 與公里單位', async () => {
  let captured = null
  await fetchWalkingRoute({
    from: A,
    to: B,
    fetchImpl: async (url, options) => {
      captured = { url, body: JSON.parse(options.body), method: options.method }
      return okResponse(validPayload)
    },
  })

  assert.equal(captured.method, 'POST')
  assert.match(captured.url, /valhalla1\.openstreetmap\.de/)
  assert.equal(captured.body.costing, 'pedestrian', '不是汽車 profile')
  assert.equal(captured.body.directions_options.units, 'kilometers')
  assert.deepEqual(captured.body.locations, [
    { lat: 35.6896, lon: 139.7006 },
    { lat: 35.658, lon: 139.7016 },
  ], 'Valhalla 要的是 lat/lon 物件')
})

test('沒有座標時不發請求', async () => {
  let called = false
  const result = await fetchWalkingRoute({
    from: { id: 'a' },
    to: B,
    fetchImpl: async () => {
      called = true
      return okResponse(validPayload)
    },
  })

  assert.equal(called, false, '連請求都不該發出去')
  assert.equal(result.route, null)
  assert.equal(result.error.kind, WALKING_ERROR_KIND.INVALID_PLACE)
})

test('一定 resolve，不會 reject', async () => {
  const cases = [
    [async () => { throw new Error('boom') }, WALKING_ERROR_KIND.NETWORK],
    [async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) }, WALKING_ERROR_KIND.TIMEOUT],
    [async () => ({ ok: false, status: 503 }), WALKING_ERROR_KIND.HTTP],
    [async () => ({ ok: true, json: async () => { throw new Error('不是 JSON') } }), WALKING_ERROR_KIND.PARSE],
    [async () => okResponse({ trip: { legs: [] } }), WALKING_ERROR_KIND.NO_ROUTE],
  ]

  for (const [fetchImpl, expected] of cases) {
    clearWalkingRouteCache()
    const result = await fetchWalkingRoute({ from: A, to: B, fetchImpl })
    assert.equal(result.route, null)
    assert.equal(result.error.kind, expected)
    assert.ok(result.error.message, '每種錯誤都要有可顯示的訊息')
  }
})

/* -------------------------------------------------------------------------- */
/* 快取：這是對社群免費服務的基本禮貌                                          */
/* -------------------------------------------------------------------------- */

test('同一段路只查一次', async () => {
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return okResponse(validPayload)
  }

  await fetchWalkingRoute({ from: A, to: B, fetchImpl })
  await fetchWalkingRoute({ from: A, to: B, fetchImpl })
  await fetchWalkingRoute({ from: A, to: B, fetchImpl })

  assert.equal(calls, 1)
})

test('座標只差在浮點雜訊時仍然命中快取', async () => {
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return okResponse(validPayload)
  }

  await fetchWalkingRoute({ from: A, to: B, fetchImpl })
  await fetchWalkingRoute({
    from: { id: 'a', position: [35.68960000001, 139.70060000001] },
    to: B,
    fetchImpl,
  })

  assert.equal(calls, 1, '快取鍵取到小數 5 位（約 1 公尺）')
})

test('不同的兩點各自查詢', async () => {
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return okResponse(validPayload)
  }

  await fetchWalkingRoute({ from: A, to: B, fetchImpl })
  await fetchWalkingRoute({ from: B, to: A, fetchImpl })

  assert.equal(calls, 2, '方向相反是不同的查詢')
})

test('失敗的結果不進快取，重試才有機會成功', async () => {
  let calls = 0
  const flaky = async () => {
    calls += 1
    if (calls === 1) throw new Error('暫時性失敗')
    return okResponse(validPayload)
  }

  const first = await fetchWalkingRoute({ from: A, to: B, fetchImpl: flaky })
  assert.equal(first.error.kind, WALKING_ERROR_KIND.NETWORK)

  const second = await fetchWalkingRoute({ from: A, to: B, fetchImpl: flaky })
  assert.equal(second.error, null, '重試應該拿到成功的結果，而不是快取的錯誤')
  assert.equal(calls, 2)
})

test('clearWalkingRouteCache 之後會重新查', async () => {
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return okResponse(validPayload)
  }

  await fetchWalkingRoute({ from: A, to: B, fetchImpl })
  clearWalkingRouteCache()
  await fetchWalkingRoute({ from: A, to: B, fetchImpl })

  assert.equal(calls, 2)
})
