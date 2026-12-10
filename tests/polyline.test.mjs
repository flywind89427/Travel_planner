import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodePolyline } from '../src/utils/polyline'

/**
 * 測試向量刻意全部自包含、不打網路，而且不是用自己寫的編碼器產生的
 *（那會變成拿自己驗自己）：
 *
 *  GOOGLE_REFERENCE  Google 官方 polyline 文件的範例字串與答案，獨立來源
 *  MOTIS_PREFIX      從 Transitous 真實回應取下的前綴（東京新宿一帶，precision 7）
 */
const GOOGLE_REFERENCE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@'
const GOOGLE_EXPECTED = [
  [38.5, -120.2],
  [40.7, -120.95],
  [43.252, -126.453],
]

const MOTIS_PREFIX = 'coevgT_mnqgrAaz@dC??iq@`C??m_AtDqfAjC??e~AvHmx@bC??{AlU??gvA'

test('precision 5：與 Google 官方文件的參考答案完全一致', () => {
  assert.deepEqual(decodePolyline(GOOGLE_REFERENCE, 5), GOOGLE_EXPECTED)
})

test('precision 只影響縮放：同一個字串用 6 解，數值剛好是 1/10', () => {
  const decoded = decodePolyline(GOOGLE_REFERENCE, 6)
  decoded.forEach(([lat, lng], index) => {
    assert.ok(Math.abs(lat - GOOGLE_EXPECTED[index][0] / 10) < 1e-9)
    assert.ok(Math.abs(lng - GOOGLE_EXPECTED[index][1] / 10) < 1e-9)
  })
})

/**
 * 這一則是整支解碼器最重要的測試。
 *
 * precision 7 的經度編碼整數會超過 2^31（139.7006 → 1397006000，zigzag 後近 2.8e9）。
 * 第一版解碼器用 `result |= byte << shift` 累加，而 JS 的位元運算一律轉成
 * 32 位元有號整數，於是經度溢位成負數——緯度剛好夠小所以看起來正常，
 * 只有經度壞掉，是最難用肉眼發現的那種錯。
 */
test('precision 7：超過 2^31 的經度不會因 32 位元溢位而變成負數', () => {
  const [first] = decodePolyline(MOTIS_PREFIX, 7)

  assert.ok(Math.abs(first[0] - 35.6896) < 1e-4, `緯度應約 35.6896，得到 ${first[0]}`)
  assert.ok(Math.abs(first[1] - 139.7006) < 1e-4, `經度應約 139.7006，得到 ${first[1]}`)
  // 溢位時實測會解出 -75.04
  assert.ok(first[1] > 0, '經度必須是正值（東京在東經）')
})

test('precision 7 的資料用錯的 precision 解，會差一到兩個數量級', () => {
  const [wrongFirst] = decodePolyline(MOTIS_PREFIX, 5)
  const [rightFirst] = decodePolyline(MOTIS_PREFIX, 7)

  assert.ok(wrongFirst[0] > 3000, '用 5 解會放大 100 倍，落在合法緯度範圍外')
  assert.ok(Math.abs(rightFirst[0]) <= 90, '用對的 7 才在合法緯度範圍內')
  assert.ok(Math.abs(rightFirst[1]) <= 180, '經度同理')
})

test('解出的點數與座標順序：回傳 [lat, lng]', () => {
  const points = decodePolyline(MOTIS_PREFIX, 7)
  assert.ok(points.length > 1)
  points.forEach(([lat, lng]) => {
    assert.ok(lat > 35 && lat < 36, '緯度在東京範圍')
    assert.ok(lng > 139 && lng < 140, '經度在東京範圍')
  })
})

test('壞掉的輸入一律回空陣列，不 throw', () => {
  assert.deepEqual(decodePolyline('', 7), [])
  assert.deepEqual(decodePolyline(null, 7), [])
  assert.deepEqual(decodePolyline(undefined, 7), [])
  assert.deepEqual(decodePolyline(123, 7), [])
  assert.deepEqual(decodePolyline({}, 7), [])
  assert.deepEqual(decodePolyline('!!!', 7), [])
})

test('precision 不合法一律回空陣列', () => {
  for (const precision of [0, -1, 11, 7.5, null, undefined, '7']) {
    assert.deepEqual(decodePolyline(GOOGLE_REFERENCE, precision), [], `precision=${precision}`)
  }
})

test('截斷的字串只回傳解得出來的部分，不 throw', () => {
  const full = decodePolyline(MOTIS_PREFIX, 7)
  const truncated = decodePolyline(MOTIS_PREFIX.slice(0, 9), 7)
  assert.ok(truncated.length <= full.length)
  assert.ok(Array.isArray(truncated))
})

test('負數差值（zigzag 的奇數分支）解得正確', () => {
  // Google 參考向量本身就含負經度與遞減的差值
  const [, second] = decodePolyline(GOOGLE_REFERENCE, 5)
  assert.equal(second[1], -120.95)
})
