# Travel Planner · 旅遊行程規劃器

純前端的行程規劃工具。沒有後端，所有行程資料只存在瀏覽器的 LocalStorage。

## 開發

```bash
npm install
npm run dev     # http://localhost:5173/（只綁 127.0.0.1，不對區域網路開放）
npm run dev -- --host   # 臨時對同網段開放，要用手機／平板測時才用
npm run build
npm test                # 跑全部測試
npm test polyline       # 只跑檔名含 polyline 的
```

## 測試

資料層與純函式的測試在 `tests/`，用 Node 內建的 `node:test`，**沒有引入測試框架**。

`scripts/test.mjs` 先用 esbuild（vite 的既有相依）把每支測試連同它 import 的 `src`
模組打包，再交給 `node --test`。需要這一層是因為 `src` 裡的 import 沒有副檔名
（`from './placeFields'`），那是 bundler 的慣例、不是合法 ESM，node 無法直接解析。

不用 vitest 的理由：要測的全是純函式，框架唯一多給的是「模組解析」與「報表」，
而報表 `node:test` 本來就有、模組解析 esbuild 就能解決。換成框架要付的代價是
新的相依樹與多出來的 `npm audit` 項目，對一個主打「沒有後端、相依極少」的專案
不划算。

測試完全離線，不打任何外部 API：路線幾何用的是 Google polyline 官方文件的參考
向量，以及一段從 Transitous 真實回應取下的前綴（precision 7，專門釘住解碼器
曾經出現的 32 位元溢位）。

## 外部服務與資料來源

這個專案依賴四個外部服務。**除了地圖圖磚以外，其餘都只在使用者主動操作時才會呼叫。**

### 1. OpenStreetMap 圖磚

地圖底圖來自 `tile.openstreetmap.org`，attribution 由 Leaflet 顯示在地圖右下角，
另外也標示在行程面板的 footer。

- 授權：<https://www.openstreetmap.org/copyright>

### 2. Nominatim（地點搜尋）

新增／編輯地點時的搜尋。只在使用者輸入時觸發，已做 debounce。

- 使用政策：<https://operations.osmfoundation.org/policies/nominatim/>

### 3. Transitous（大眾運輸交通時間）

Route Mode 的「查詢」按鈕會呼叫 <https://api.transitous.org/>，
底層是 [MOTIS](https://github.com/motis-project/motis) 路由引擎與各交通業者公開的 GTFS。

- 不需要 API 金鑰
- **只在使用者按下「查詢」時才發送請求**，同一組（起點、終點、出發時間）會快取
- 查詢結果是臨時資料：不寫入 trip、不寫入 LocalStorage

Transitous 的使用政策要求（<https://transitous.org/api/>）：

- 專案必須是開源
- 非商業用途
- 輕量使用
- **使用 routing 這類較耗資源的端點前，需先聯絡維護者說明預期用量**

> ⚠️ 公開部署前必須完成：向 Transitous 維護者說明本專案的用途與預期用量。
> 這項尚未完成。

如果 Transitous 無法使用，Route Mode 仍可運作：會顯示錯誤或「暫時查不到路線」，
並保留「在 Google Maps 開啟」的導外連結。

查詢成功時，回應裡每一段 leg 的 `legGeometry` 會畫成地圖上的實線
（電車段用業者提供的 `routeColor`）。那份幾何本來就在同一次回應裡，不額外發請求。

### 4. Valhalla（任意兩點的步行路徑）

點選地圖上的動線線段時，向 FOSSGIS 營運的公開 Valhalla 實例查該段的實際步行路徑。

- 來源：<https://valhalla1.openstreetmap.de/>（OpenStreetMap 社群資源）
- 不需要 API 金鑰
- **只在使用者點選某一段時才發請求**，成功的結果會快取在記憶體裡
- 查詢結果是臨時資料：不寫入 trip、不寫入 LocalStorage

刻意「按需查詢」而不是一進畫面就把整天都查一遍：一天最多 15 段、七天共 32 段，
自動查的話光是切換日期就會對社群服務打出幾十個請求。由使用者點選，
請求量就跟使用者的意圖成正比，而不是跟地圖渲染次數成正比。

> 為什麼不用 OSRM 的公開 demo：實測 `router.project-osrm.org` 的
> `foot` / `walking` / `cycling` / `driving` 四個 profile 回傳**完全相同**的結果
>（4.51 km 走 7 分鐘 = 時速 38 km），也就是它只跑汽車 profile、URL 裡的
> profile 名稱被忽略，拿不到真正的步行路徑。

### Google Maps 連結

Route Result 的「在 Google Maps 開啟」只是依
[Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)
格式組出的深層連結，不呼叫任何 Google API、不需要金鑰。

## 資料

- 行程資料只存在瀏覽器 LocalStorage（key: `travel-planner:trip`，格式 v4，可讀 v1～v4 並自動升級）
- 沒有後端、沒有帳號、沒有任何資料上傳
- 查詢類的外部請求只送出座標與時間，不送出行程內容
