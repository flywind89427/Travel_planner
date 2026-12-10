import { decodePolyline } from './polyline'

/**
 * 任意兩點之間的實際步行路徑（Tier 1.5）。
 *
 * 與 transitTime 的分工：
 *   transitTime  大眾運輸，有班表與轉乘，只在使用者按「查詢」時發請求，
 *                回應裡本來就附每一段 leg 的幾何（Tier 1）。
 *   walkingRoute 任意兩點的步行路徑，沒有班表概念，由使用者點選某一段動線
 *                才查（Tier 1.5）。
 *
 * 資料來源：FOSSGIS 營運的公開 Valhalla 實例（OpenStreetMap 社群資源）。
 * 不需要金鑰，所以前端可以直接呼叫，不必為了藏金鑰架後端。
 *
 * 為什麼不用 OSRM 的公開 demo：實測 router.project-osrm.org 的
 * foot / walking / cycling / driving 四個 profile 回傳完全相同的結果
 *（4.51km 走 7 分鐘 = 時速 38km），也就是它只跑汽車 profile，URL 裡的
 * profile 名稱被忽略，拿不到真正的步行路徑。
 *
 * 查詢結果是臨時資料：不進 trip、不寫 LocalStorage。
 * 這是社群的免費資源，所以刻意「按需查詢」——由使用者點選才發請求，
 * 請求量跟使用者的意圖成正比，而不是跟地圖渲染次數成正比。
 */

const API_URL = 'https://valhalla1.openstreetmap.de/route'
const REQUEST_TIMEOUT_MS = 15000

/**
 * Valhalla 的 shape 固定是 precision 6，而且**回應裡不會告訴你**——
 * 這跟 MOTIS 不同（它的 legGeometry 有 precision 欄位，所以那邊是讀來的）。
 * 所以這裡只能寫成常數，但要標清楚它是「這個服務的規格」而不是通用預設值。
 * 參考：Transitous/MOTIS 是 7、Valhalla 是 6、OSRM 是 5。
 */
const VALHALLA_PRECISION = 6

/** 最多快取幾段路線；超過就淘汰最舊的 */
const CACHE_LIMIT = 60

export const WALKING_ERROR_KIND = {
  INVALID_PLACE: 'invalid_place',
  TIMEOUT: 'timeout',
  NETWORK: 'network',
  HTTP: 'http',
  PARSE: 'parse',
  NO_ROUTE: 'no_route',
}

const ERROR_MESSAGE = {
  [WALKING_ERROR_KIND.INVALID_PLACE]: '地點沒有座標，無法查詢步行路線',
  [WALKING_ERROR_KIND.TIMEOUT]: '查詢逾時，請稍後再試',
  [WALKING_ERROR_KIND.NETWORK]: '無法連線到步行路線服務',
  [WALKING_ERROR_KIND.HTTP]: '步行路線服務目前無法回應',
  [WALKING_ERROR_KIND.PARSE]: '步行路線服務的回應無法解析',
  [WALKING_ERROR_KIND.NO_ROUTE]: '這兩點之間查不到步行路線',
}

export const WALKING_SOURCE = {
  name: 'Valhalla (FOSSGIS)',
  url: 'https://valhalla1.openstreetmap.de/',
}

const toError = (kind) => ({ kind, message: ERROR_MESSAGE[kind] })

const hasPosition = (place) =>
  Array.isArray(place?.position) &&
  Number.isFinite(Number(place.position[0])) &&
  Number.isFinite(Number(place.position[1]))

/** 快取鍵取到小數 5 位（約 1 公尺），避免浮點雜訊讓同一段路重複查 */
const cacheKey = (from, to) =>
  [from.position[0], from.position[1], to.position[0], to.position[1]]
    .map((value) => Number(value).toFixed(5))
    .join('|')

const cache = new Map()

/** 給測試與「換日清狀態」用 */
export function clearWalkingRouteCache() {
  cache.clear()
}

/**
 * 把 Valhalla 的回應整理成畫面要用的形狀，與它的 schema 脫鉤。
 *
 * @returns { geometry, distanceMeters, durationMinutes } 或 null
 */
export function normalizeWalkingResponse(payload) {
  const legs = payload?.trip?.legs
  if (!Array.isArray(legs) || legs.length === 0) return null

  // 送兩個點通常只回一段，但多段也要能接：把所有段的幾何接起來
  const geometry = legs.flatMap((leg, index) => {
    const points = decodePolyline(leg?.shape, VALHALLA_PRECISION)
    // 相鄰兩段的接點重複，去掉後面那一段的第一個點
    return index === 0 ? points : points.slice(1)
  })

  if (geometry.length < 2) return null

  const summary = payload.trip.summary ?? {}
  // units 要的是公里，轉成公尺讓呼叫端不必知道單位設定
  const km = Number(summary.length)
  const seconds = Number(summary.time)

  return {
    geometry,
    distanceMeters: Number.isFinite(km) ? Math.round(km * 1000) : null,
    durationMinutes: Number.isFinite(seconds) ? Math.max(1, Math.round(seconds / 60)) : null,
  }
}

const buildBody = (from, to) =>
  JSON.stringify({
    locations: [
      { lat: Number(from.position[0]), lon: Number(from.position[1]) },
      { lat: Number(to.position[0]), lon: Number(to.position[1]) },
    ],
    costing: 'pedestrian',
    directions_options: { units: 'kilometers' },
  })

/**
 * 查詢兩點之間的步行路徑。
 *
 * 一定 resolve，不會 reject：失敗時 error 欄位有值，呼叫端據此顯示錯誤狀態
 *（與 fetchTransitTime 的約定一致）。
 */
export async function fetchWalkingRoute({ from, to, fetchImpl = fetch }) {
  if (!hasPosition(from) || !hasPosition(to)) {
    return { route: null, error: toError(WALKING_ERROR_KIND.INVALID_PLACE) }
  }

  const key = cacheKey(from, to)
  if (cache.has(key)) return cache.get(key)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  let response
  try {
    response = await fetchImpl(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: buildBody(from, to),
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(timer)
    const kind =
      error?.name === 'AbortError' ? WALKING_ERROR_KIND.TIMEOUT : WALKING_ERROR_KIND.NETWORK
    return { route: null, error: toError(kind) }
  }
  clearTimeout(timer)

  if (!response?.ok) {
    return { route: null, error: toError(WALKING_ERROR_KIND.HTTP) }
  }

  let payload
  try {
    payload = await response.json()
  } catch {
    return { route: null, error: toError(WALKING_ERROR_KIND.PARSE) }
  }

  const route = normalizeWalkingResponse(payload)
  if (!route) {
    return { route: null, error: toError(WALKING_ERROR_KIND.NO_ROUTE) }
  }

  const result = { route, error: null }

  // 只快取成功的結果：失敗多半是暫時性的，不該讓使用者重試時直接拿到舊錯誤
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value)
  cache.set(key, result)

  return result
}
