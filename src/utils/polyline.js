/**
 * Google encoded polyline 解碼。
 *
 * precision 一定要由呼叫端傳入，不要寫死——常見的路由服務各用不同的值：
 *   Transitous / MOTIS  7（回應的 legGeometry.precision 有寫，直接讀它）
 *   Valhalla            6
 *   OSRM                5
 * 用錯會讓座標差一到兩個數量級：precision 當成 5 去解 7 的資料，
 * 35.69 會變成 356.9；反過來會縮成 3.56。線不是跑到地圖外就是縮成一個點。
 *
 * 純函式，不碰 React、不碰網路。壞掉的輸入一律回傳已經解出來的部分，
 * 不 throw——幾何只是裝飾，不該因為一段壞掉的字串就讓查詢結果整個失敗。
 */

/**
 * 解一個 varint 群組；回傳 [差值, 下一個索引]，讀到結尾或遇到非法字元回傳 null。
 *
 * 這裡刻意用乘除法而不是位移與 | & ~ —— JS 的位元運算一律轉成 **32 位元有號整數**，
 * 而 precision 7 的經度編碼值會超過 2^31：139.7006 → 1397006000，zigzag 後接近
 * 2.8e9，用 `result |= byte << shift` 累加會溢位成負數
 *（實測解出 -75.04 而不是 139.70，緯度剛好夠小所以看起來正常，只有經度壞掉）。
 * 改用 2 ** shift 相乘，值留在 double 裡；最大約 3.6e9，遠小於 2^53，精確無誤。
 */
function readValue(encoded, start) {
  let index = start
  let shift = 0
  let result = 0
  let byte = 0

  do {
    if (index >= encoded.length) return null
    byte = encoded.charCodeAt(index) - 63
    if (byte < 0) return null
    index += 1
    result += (byte % 32) * 2 ** shift
    shift += 5
  } while (byte >= 32)

  // 最低位是符號位（zigzag 編碼）：奇數代表負數
  return [result % 2 ? -(result + 1) / 2 : result / 2, index]
}

/**
 * @param encoded   編碼字串
 * @param precision 小數位數
 * @returns [[lat, lng], ...]（Leaflet 要的順序）
 */
export function decodePolyline(encoded, precision) {
  if (typeof encoded !== 'string' || encoded.length === 0) return []
  if (!Number.isInteger(precision) || precision < 1 || precision > 10) return []

  const factor = 10 ** precision
  const coordinates = []
  let index = 0
  let lat = 0
  let lng = 0

  while (index < encoded.length) {
    const latStep = readValue(encoded, index)
    if (!latStep) break
    const lngStep = readValue(encoded, latStep[1])
    if (!lngStep) break

    lat += latStep[0]
    lng += lngStep[0]
    index = lngStep[1]

    coordinates.push([lat / factor, lng / factor])
  }

  return coordinates
}

export default decodePolyline
