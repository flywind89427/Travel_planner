import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// GitHub Pages 會把網站放在 https://<user>.github.io/<repo>/，
// 所以 build 出來的資源路徑必須帶這個前綴。
// 只在 build 時套用：dev server 維持在 /，本機測試與 e2e 都不受影響。
const GITHUB_PAGES_BASE = '/Travel_planner/'

export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'build' ? GITHUB_PAGES_BASE : '/',
  server: {
    port: 5173,
    // 只綁 127.0.0.1，不對區域網路開放。
    //
    // host: true 會綁 0.0.0.0，同網段的任何裝置都連得進來——方便拿手機測，
    // 但在共用網路（公司、咖啡廳、共用 VM）等於把 dev server 跟整份行程資料
    // 攤開給同網段的人。預設關掉。
    //
    // 真的要用手機測時不必改這個檔案，用 CLI 旗標臨時開啟就好：
    //   npm run dev -- --host
    // 那時 Vite 會印出可用的內網位址。
    host: false,
  },
}))
