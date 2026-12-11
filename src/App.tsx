import React, { useState, useEffect, useRef } from "react";

// 👑 辰妍國際專屬 API 金鑰（相冊校稿 Apps Script）
const API_URL = "https://script.google.com/macros/s/AKfycbwvYeDb8KyJid5pxPqEn1S-8TtTnZRMPbrxxqzw4jaryUGd0HRuiRpjX_nxUcWfKv6gHw/exec";

// ==========================================
// ⚙️ 系統設定（V2.20）
// ==========================================
const APP_VERSION = "V2.28";
const RATIO_TOLERANCE = 0.015; // V2.21：版面比例與實際圖片差超過 1.5% 就以實際圖片為準
// 🏷️ V2.22：多品牌 — 每條校稿連結帶 b=品牌代碼，送出時開啟該品牌的 LINE 官方帳號
//   新增品牌只要在這裡加一行；舊連結（沒有 b=）一律視為小詩琦
const BRANDS = {
  tinyck: { label: "小詩琦", lineId: "@tinycktw", display: "辰妍國際" },
  cappi:  { label: "Cappi 寵物", lineId: "@cappi",    display: "Cappi" },
} as const;
type BrandKey = keyof typeof BRANDS;
const DEFAULT_BRAND: BrandKey = "tinyck";
const toBrand = (v: string | null): BrandKey => (v && v in BRANDS ? (v as BrandKey) : DEFAULT_BRAND);
const DRAFT_PREFIX = "album-proof-draft-";
const SEEN_SUFFIX = "_seen_id";                // V2.20：已看紀錄改以照片 ID 記錄
const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 草稿保留 30 天
const BACKUP_WAIT_MS = 8000;                   // 送出時等待雲端同步的上限
const LINE_SUMMARY_LIMIT = 500;                // LINE 預填摘要字數上限（避免網址過長開不了）
const USE_FAST_CDN = true;                     // 圖片優先走 Google lh3 CDN，失敗自動退回原網址
// V2.4：裁切線位置 true = 畫在作品外圍（不遮擋畫面）；false = 依比例內縮（原版）
const CROP_LINE_OUTSIDE = true;        // 周邊商品：外圍
const ALBUM_CROP_LINE_OUTSIDE = false; // 相冊：虛線維持原版內縮 4mm（標籤固定在框外）
const CROP_OUT = "-7px";

// ==========================================
// 🖼️ V2.7 周邊商品顯示規則（依《框類內縮尺寸表》，單位 mm）
// 給客人的檔案＝給廠商的印刷檔；外圈是包邊用，顯示時往內裁掉（trim），
// 讓客人看到「掛上牆後的樣子」；裁切虛線再從顯示範圍往內 crop mm。
// 檔名含「蠶絲膜／蠶絲」→ 照原樣顯示（不裁），裁切虛線在圖檔邊緣往內 4mm（不套下表）。
// 由上往下比對，先符合者優先。
// 比對前檔名會統一：去空白、轉小寫、× ＊ * → x
// V2.20：A4 類（A4框直／A4框橫／A4框／A4無框畫）裁切線往外推 1mm → 3mm（依實際比對結果）
// ==========================================
const MERCH_DPI = 300; // 印刷檔解析度（mm → 像素換算用）
const MERCH_SILK = /蠶絲/;
const MERCH_SWAP_FRAME = /換照框/;
const SWAP_FRAME_CROP_MM = 2; // V2.14：換照框＝左右兩框，各自內縮 2mm
const SILK_CROP_MM = 4; // V2.11：蠶絲膜（含「蠶絲」簡寫）不論尺寸，照原樣顯示，裁切線＝圖檔邊緣往內 4mm
const A4_CROP_MM = 3;   // V2.20：A4 類裁切線（原 4mm，往外推 1mm）— 目前只剩 A4 直式使用
// 📐 V2.28：A4 橫式改成跟 PS 一樣 — 依實際印刷檔量測（2026-11-11 品御優 A4框9267）：
//   白邊 48mm（照片從 48mm 開始），包邊線（PS 水藍色參考線）在 52.5mm。
//   → 顯示範圍＝整張照片（只裁掉 48mm 白邊），虛線畫在包邊線上（照片邊往內 4.5mm）
const A4L_PHOTO_MM = 48;
const A4L_WRAP_MM = 52.5;
// 📏 V2.24：相冊裁切線改以 mm 計算（原本用百分比，只有 10 吋剛好約 4mm，8x6 會偏外）
//   依相冊檔名／案號比對，由上往下先符合者優先；比對前同樣去空白、轉小寫、X→x
const ALBUM_CROP_DEFAULT_MM = 4;
const ALBUM_CROP_RULES: { name: string; match: RegExp; mm: number }[] = [
  { name: "8x6／8吋相冊", match: /(^|[^\d])8x6|6x8(?!\d)|(^|[^\d])8(吋|寸)/, mm: 5 },
];
const albumCropMmFor = (text: string) => {
  const n = normalizeMerchName(text);
  return (ALBUM_CROP_RULES.find(r => r.match.test(n)) || { mm: ALBUM_CROP_DEFAULT_MM }).mm;
};
type Mm4 = { top: number; bottom: number; left: number; right: number };
const mmAll = (n: number): Mm4 => ({ top: n, bottom: n, left: n, right: n });
const MERCH_TRIM_RULES: { name: string; match: RegExp; orient?: 'portrait' | 'landscape'; trimMm: Mm4; cropMm: number }[] = [
  // ——— 尺寸表（品名 → 上下左右內縮／裁切線）———
  { name: "40x60(四宮格)",            match: /40x60.*四宮格|四宮格/,              trimMm: mmAll(40), cropMm: 10 },
  { name: "40x60橫式",                match: /40x60橫式/,                        trimMm: mmAll(50), cropMm: 4 },
  { name: "40x60直 16x24-51x71cm",    match: /40x60直|16x24.*直|51x71.*直/,        trimMm: { top: 40, bottom: 40, left: 42, right: 42 }, cropMm: 10 },
  { name: "40x60橫 16x24-51x71cm",    match: /40x60橫|16x24.*橫|51x71.*橫/,        trimMm: { top: 42, bottom: 42, left: 40, right: 40 }, cropMm: 10 },
  { name: "55x55cm-65x65cm",          match: /55x55|65x65/,                      trimMm: mmAll(40), cropMm: 9 },
  { name: "60x90cm-70x100cm",         match: /60x90|70x100/,                     trimMm: mmAll(45), cropMm: 10 },
  { name: "30框",                     match: /(^|[^\d])30框/,                    trimMm: mmAll(50), cropMm: 4 },
  { name: "55框",                     match: /(^|[^\d])55框/,                    trimMm: mmAll(50), cropMm: 4 },
  { name: "A4框直",                   match: /a4框直|a4直框/,                    trimMm: mmAll(48), cropMm: A4_CROP_MM },
  { name: "A4框橫（V2.28 同 PS）",     match: /a4框橫|a4橫框/,                    trimMm: mmAll(A4L_PHOTO_MM), cropMm: A4L_WRAP_MM - A4L_PHOTO_MM },
  { name: "4x6（不裁，裁切線內縮 4mm）",  match: /(^|[^\d])4x6(?!\d)/,               trimMm: mmAll(0),  cropMm: 4 },
  // ——— 檔名沒寫直／橫時，依照片方向自動判斷 ———
  { name: "16x24（未標直橫）→ 直",     match: /16x24|51x71/, orient: 'portrait',  trimMm: { top: 40, bottom: 40, left: 42, right: 42 }, cropMm: 10 },
  { name: "16x24（未標直橫）→ 橫",     match: /16x24|51x71/, orient: 'landscape', trimMm: { top: 42, bottom: 42, left: 40, right: 40 }, cropMm: 10 },
  // V2.8：只寫「40x60」「40x60框」（標準款）→ 套 40x60橫式 版型
  { name: "40x60（標準款）",          match: /40x60/,                            trimMm: mmAll(50), cropMm: 4 },
  { name: "A4框（未標直橫）→ 直",      match: /a4框/, orient: 'portrait',  trimMm: mmAll(48), cropMm: A4_CROP_MM },
  { name: "A4框（未標直橫）→ 橫（V2.28 同 PS）", match: /a4框/, orient: 'landscape', trimMm: mmAll(A4L_PHOTO_MM), cropMm: A4L_WRAP_MM - A4L_PHOTO_MM },
  // V2.20：A4無框畫 → 包邊維持 48mm，裁切線往外推 1mm（4mm → 3mm）
  { name: "A4無框畫 → 橫（V2.28 同 PS）", match: /a4.*無框|無框.*a4/, orient: 'landscape', trimMm: mmAll(A4L_PHOTO_MM), cropMm: A4L_WRAP_MM - A4L_PHOTO_MM },
  { name: "A4無框畫 → 直（裁切線 3mm）", match: /a4.*無框|無框.*a4/,                trimMm: mmAll(48), cropMm: A4_CROP_MM },
  // ——— 備援：表外的無框畫／數字框，沿用 48mm＋裁切線 4mm ———
  { name: "其他無框畫／數字框（備援）", match: /無框畫|\d+框|a\d框/,              trimMm: mmAll(48), cropMm: 4 },
];
const normalizeMerchName = (name: string) =>
  (name || "").replace(/\s+/g, "").replace(/[×＊*Ｘ]/g, "x").toLowerCase();
// dims 未知時（只想知道「是否可能套用規則」）方向條件視為符合
const getMerchTrimRule = (name: string, dims?: { w: number; h: number }) => {
  const n = normalizeMerchName(name);
  const orient = dims ? (dims.w >= dims.h ? 'landscape' : 'portrait') : null;
  return MERCH_TRIM_RULES.find(r => r.match.test(n) && (!r.orient || !orient || r.orient === orient)) || null;
};

// ==========================================
// 🛠️ 核心樣式（與 V1 完全相同）
// ==========================================
const GLOBAL_STYLES = `
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; }

  body, html {
    background-color: #F4F7F6;
    color: #333333;
    width: 100%;
    min-height: 100%;
    overflow-y: auto;
    overflow-x: hidden;
    user-select: none;
  }

  .admin-viewport { position: fixed; inset: 0; display: flex; justify-content: center; align-items: flex-start; background: #F4F7F6; z-index: 1000; padding: 20px; overflow-y: auto; -webkit-overflow-scrolling: touch; }
  .admin-box { margin: auto; width: 100%; max-width: 500px; padding: 50px 40px; background-color: #ffffff; border-radius: 12px; box-shadow: 0 15px 35px rgba(0,0,0,0.06); text-align: center; border: 1px solid #E5E9EA; }
  .brand-logo-text { font-family: "Montserrat", sans-serif; font-weight: 600; font-size: 2.2rem; letter-spacing: 5px; color: #187880; margin-bottom: 8px; }
  .brand-subtitle { font-size: 0.75rem; letter-spacing: 3px; color: #888; margin-bottom: 25px; text-transform: uppercase; }

  .input-group { margin-bottom: 20px; text-align: left; }
  .input-label { display: block; color: #555; font-size: 0.85rem; margin-bottom: 8px; font-weight: 600; letter-spacing: 1px; }
  .drive-input { width: 100%; padding: 14px 15px; background: #FAFAFA; border: 1px solid #DDDDDD; color: #333333; border-radius: 6px; outline: none; font-size: 0.95rem; transition: all 0.2s ease; }
  .drive-input::placeholder { color: #aaa; }
  .drive-input:focus { background: #ffffff; border-color: #187880; box-shadow: 0 0 0 3px rgba(24, 120, 128, 0.1); }

  .btn-generate { width: 100%; padding: 14px; background: #187880; color: #ffffff; border: none; border-radius: 6px; font-weight: 600; cursor: pointer; transition: 0.2s; font-size: 1rem; letter-spacing: 1px; }
  .btn-generate:hover:not(:disabled) { background: #136066; transform: translateY(-1px); box-shadow: 0 4px 12px rgba(24, 120, 128, 0.2); }
  .btn-generate:disabled { background: #e0e0e0; color: #999; cursor: not-allowed; }
  .btn-reset { padding: 14px; background: transparent; color: #666; border: 1px solid #ccc; border-radius: 6px; font-weight: 600; cursor: pointer; transition: 0.2s; font-size: 0.95rem; letter-spacing: 1px; white-space: nowrap; }
  .btn-reset:hover { color: #187880; border-color: #187880; background: rgba(24, 120, 128, 0.05); }
  .btn-reset:disabled { opacity: 0.4; cursor: not-allowed; }
  .link-help { margin-top: 10px; background: #F4F7F6; border-left: 3px solid #187880; border-radius: 4px; padding: 10px 12px; font-size: 0.85rem; color: #555; line-height: 1.6; text-align: left; }
  .link-help-target { color: #fff; background: #187880; padding: 1px 8px; border-radius: 10px; font-weight: 700; }
  .link-help code { background: #fff; border: 1px solid #ddd; border-radius: 3px; padding: 0 4px; font-size: 0.78rem; }
  /* V2.24：完成畫面 */
  .done-box { max-width: 460px; }
  .once-warn { background: #fff8e6; border: 1px solid #f0d48a; color: #8a5a00; border-radius: 6px; padding: 8px 12px; font-size: 0.85rem; text-align: center; margin-bottom: 6px; }
  .done-icon { font-size: 3rem; margin: 10px 0 6px; }
  .done-title { color: #187880; font-size: 1.3rem; margin-bottom: 8px; }
  .done-ref { color: #555; font-weight: 600; margin-bottom: 12px; }
  .done-desc { color: #555; font-size: 0.92rem; line-height: 1.7; }
  .done-note { margin-top: 14px; color: #888; font-size: 0.8rem; line-height: 1.6; background: #F4F7F6; border-radius: 6px; padding: 8px 10px; }
  /* V2.26：後台在小螢幕縮小留白，內容較長時可捲動 */
  @media (max-width: 768px), (max-height: 820px) { .admin-box { padding: 30px 22px; } .admin-viewport { padding: 12px; } }
  .check-prev { opacity: 0.55; margin-top: 2px; }
  /* V2.23：傳給客人前的資料夾檢查 */
  .check-box { margin-bottom: 15px; padding: 10px 12px; border-radius: 6px; font-size: 0.85rem; line-height: 1.7; text-align: left; background: #F4F7F6; color: #555; border: 1px solid #E5E9EA; }
  .check-box.ok { background: #eef8f2; border-color: #b9e2c8; color: #1e6b3a; }
  .check-box.warn { background: #fff8e6; border-color: #f0d48a; color: #8a5a00; }
  .check-again { margin-top: 6px; padding: 4px 12px; background: #fff; border: 1px solid currentColor; color: inherit; border-radius: 14px; font-size: 0.8rem; cursor: pointer; }
  /* V2.22：品牌選擇 */
  .brand-pick { display: flex; gap: 10px; }
  .brand-pick-btn { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 12px 8px; background: #FAFAFA; border: 2px solid #DDD; border-radius: 8px; cursor: pointer; color: #555; transition: 0.2s; }
  .brand-pick-btn b { font-size: 1rem; }
  .brand-pick-btn span { font-size: 0.75rem; color: #999; }
  .brand-pick-btn:hover { border-color: #187880; }
  .brand-pick-btn.on { border-color: #187880; background: rgba(24,120,128,0.08); color: #187880; }
  .brand-pick-btn.on span { color: #187880; }
  .link-error { margin-top: 8px; color: #c0392b; font-size: 0.85rem; font-weight: 600; text-align: left; }

  .result-box { margin-top: 25px; padding: 20px; background: #F9FAFB; border: 1px solid #E5E9EA; border-left: 4px solid #187880; border-radius: 6px; animation: fadeIn 0.4s ease-out; }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(-10px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
  .client-link-text { word-break: break-all; color: #187880; font-size: 0.95rem; font-weight: 500; background: #ffffff; padding: 12px; border-radius: 4px; margin-bottom: 15px; user-select: all; letter-spacing: 0.5px; border: 1px solid #E5E9EA; }
  .btn-copy { flex: 1; padding: 12px; background: #187880; color: white; border: none; border-radius: 4px; font-weight: 500; cursor: pointer; transition: 0.2s; }
  .btn-copy:hover { background: #136066; }
  .btn-preview { flex: 1; padding: 12px; background: transparent; color: #187880; border: 1px solid #187880; border-radius: 4px; font-weight: 500; cursor: pointer; transition: 0.2s; display: inline-flex; justify-content: center; align-items: center; text-decoration: none;}
  .btn-preview:hover { background: rgba(24, 120, 128, 0.05); }

  .app-grid-shell {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-height: 100vh;
    background: #F4F7F6;
  }

  .header-bar {
    position: sticky;
    top: 0;
    z-index: 500;
    padding: 10px 30px;
    background: #ffffff;
    border-bottom: 1px solid #E5E9EA;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 20px;
    box-shadow: 0 2px 10px rgba(0,0,0,0.02);
  }
  .brand-logo-text-small { font-family: "Montserrat", sans-serif; font-weight: 700; font-size: 1.2rem; letter-spacing: 2px; color: #187880; white-space: nowrap; }

  .view-tabs { display: flex; gap: 10px; overflow-x: auto; flex: 1; justify-content: center; padding: 8px 8px 2px; }
  .view-tabs::-webkit-scrollbar { height: 0px; }
  .tab-btn { background: #ffffff; border: 1px solid #ddd; color: #666; padding: 8px 20px; border-radius: 20px; font-size: 0.85rem; font-weight: 600; cursor: pointer; transition: all 0.2s; white-space: nowrap; }
  .tab-btn:hover { border-color: #187880; color: #187880; }
  .tab-btn.active { background: rgba(24, 120, 128, 0.08); border-color: #187880; color: #187880; }
  /* V2.8：相冊中央翻折線 */
  .fold-line { position: absolute; top: 0; bottom: 0; left: 50%; width: 0; border-left: 2px dashed rgba(24, 120, 128, 0.85); transform: translateX(-1px); z-index: 460; pointer-events: none; }
  .fold-label { position: absolute; left: 50%; top: calc(100% + 8px); bottom: auto; transform: translateX(-50%); line-height: 1.4; background: rgba(24, 120, 128, 0.9); color: #fff; font-size: 0.62rem; padding: 2px 7px; border-radius: 10px; white-space: nowrap; letter-spacing: 0.5px; z-index: 461; pointer-events: none; }

  /* V2.16：頁面總覽 */
  .overview-btn { margin-right: 10px; padding: 8px 18px; background: #fff; color: #187880; border: 1px solid #187880; border-radius: 20px; cursor: pointer; font-size: 0.9rem; font-weight: 600; }
  .overview-btn:hover { background: rgba(24,120,128,0.08); }
  .header-actions { display: flex; align-items: center; gap: 8px; }
  .overview-head-btn { padding: 6px 14px; margin-left: 4px; }
  .header-bar .view-tabs { flex: 0 1 auto; margin-right: auto; }
  .overview-box { position: relative; background: #fff; border-top: 5px solid #187880; border-radius: 12px; width: 100%; max-width: 1040px; max-height: 88vh; display: flex; flex-direction: column; padding: 20px 22px; box-shadow: 0 25px 60px rgba(0,0,0,0.25); }
  .ov-head { display: flex; justify-content: space-between; align-items: center; }
  .ov-tip { color: #888; font-size: 0.8rem; margin: 4px 0 10px; }
  .ov-filters { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
  .ov-scroll { overflow-y: auto; flex: 1; min-height: 0; padding-right: 4px; }
  .ov-group-title { color: #187880; font-weight: 700; font-size: 0.95rem; margin: 10px 0 8px; }
  .ov-grid { display: grid; gap: 12px; }
  .ov-album { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }
  .ov-merch { grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); }
  .ov-card { min-width: 0; background: #fff; border: 2px solid transparent; border-radius: 8px; padding: 4px; cursor: pointer; text-align: center; transition: 0.15s; }
  .ov-card:hover { border-color: rgba(24,120,128,0.4); }
  .ov-card.current { border-color: #187880; background: rgba(24,120,128,0.06); }
  .ov-thumb { position: relative; width: 100%; background: #f1f3f3; border-radius: 4px; overflow: hidden; }
  .ov-merch .ov-thumb { aspect-ratio: 1; }
  .ov-thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .ov-badge { position: absolute; font-size: 0.65rem; font-weight: 700; padding: 2px 6px; border-radius: 8px; color: #fff; }
  .ov-badge.fb { top: 4px; left: 4px; background: #e74c3c; }
  .ov-badge.unseen { top: 4px; right: 4px; background: rgba(0,0,0,0.55); }
  .ov-badge.cur { bottom: 4px; left: 4px; background: #187880; }
  .ov-label { font-size: 0.78rem; color: #555; margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ov-empty { text-align: center; color: #888; padding: 40px 0; }
  @media (max-width: 768px) {
    .overview-box { padding: 16px 12px; max-height: 92vh; }
    .ov-album { grid-template-columns: repeat(2, 1fr); gap: 8px; }
    .ov-merch { grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .overview-btn { padding: 8px 12px; font-size: 0.82rem; margin-right: 6px; }
    .overview-head-btn { display: none; }
  }

  .load-spinner { width: 42px; height: 42px; margin: 18px auto 0; border: 3px solid rgba(24,120,128,0.12); border-top-color: #187880; border-radius: 50%; animation: spin 0.9s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }

  /* V2.18：畫筆標註 */
  .draw-layer { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 470; pointer-events: none; }
  .draw-layer.active { pointer-events: auto; cursor: crosshair; touch-action: none; }
  .crop-toggle-btn-inline.draw-btn.on { background: #187880; color: #fff; }
  .crop-toggle-btn-inline.icon-btn { padding: 8px 12px; }
  .crop-toggle-btn-inline:disabled { opacity: 0.35; cursor: not-allowed; }
  .toast-msg { position: fixed; top: 72px; left: 50%; transform: translateX(-50%); background: #e74c3c; color: #fff; padding: 11px 20px; border-radius: 22px; font-size: 0.9rem; font-weight: 600; z-index: 9000; box-shadow: 0 8px 25px rgba(231,76,60,0.35); width: max-content; max-width: 90vw; text-align: center; line-height: 1.4; animation: fadeIn 0.25s ease-out; }

  /* V2.17：全部頁面提示（V2.20：電腦版改放在按鈕左側，不再蓋到輸入框；手機版點輸入框即隱藏） */
  .ov-btn-wrap { position: relative; }
  .ov-tip-bubble { position: absolute; top: 50%; right: calc(100% + 14px); transform: translateY(-50%); width: 260px; background: #187880; color: #fff; font-size: 0.8rem; line-height: 1.5; padding: 10px 28px 10px 12px; border-radius: 8px; box-shadow: 0 6px 18px rgba(0,0,0,0.18); cursor: pointer; z-index: 120; animation: fadeOnly 0.4s ease-out; text-align: left; }
  .ov-tip-bubble::after { content: ''; position: absolute; top: 50%; left: 100%; transform: translateY(-50%); border: 7px solid transparent; border-left-color: #187880; }
  .ov-tip-close { position: absolute; top: 4px; right: 6px; background: transparent; border: none; color: #fff; font-size: 0.85rem; cursor: pointer; opacity: 0.8; }
  .overview-btn.pulse { animation: ovPulse 1.6s ease-in-out infinite; }
  @keyframes ovPulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(24,120,128,0.45); } 50% { box-shadow: 0 0 0 8px rgba(24,120,128,0); } }
  @media (max-width: 768px) {
    .ov-tip-bubble { top: auto; bottom: calc(100% + 12px); right: -60px; transform: none; width: 220px; }
    .ov-tip-bubble::after { top: 100%; left: auto; right: 100px; transform: none; border-left-color: transparent; border-top-color: #187880; }
  }

  /* V2.15：全螢幕看圖 */
  .merch-tool-row { padding-top: 0; }
  .app-grid-shell.fs-mode .header-bar, .app-grid-shell.fs-mode .merch-hint, .app-grid-shell.fs-mode .footer-controls-area, .app-grid-shell.fs-mode .album-tool-row { display: none !important; }
  .app-grid-shell.fs-mode .stage-center-area { position: fixed; inset: 0; z-index: 2500; background: #111; padding: 52px 64px 76px; }
  .app-grid-shell.fs-mode .stage-top-indicator { color: #fff; top: 16px; }
  .app-grid-shell.fs-mode .merch-image-box { background: transparent; box-shadow: none; border: none; padding: 0; }
  .app-grid-shell.fs-mode .merch-layout-wrapper { max-width: 94vw; align-items: center; }
  .app-grid-shell.fs-mode .merch-img-wrapper, .app-grid-shell.fs-mode .merch-img-wrapper img { max-height: 80vh; }
  .app-grid-shell.fs-mode .nav-btn-floating { background: rgba(255,255,255,0.88); }
  .fs-close { position: fixed; top: 10px; left: 12px; z-index: 2600; width: 40px; height: 40px; border-radius: 50%; border: none; background: rgba(255,255,255,0.15); color: #fff; font-size: 1.2rem; cursor: pointer; transition: opacity 0.3s; }
  .fs-bottom { position: fixed; left: 50%; bottom: max(14px, env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 2600; display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; width: max-content; max-width: 96vw; transition: opacity 0.3s; }
  .fs-chip { background: rgba(255,255,255,0.15); color: #fff; border: 1px solid rgba(255,255,255,0.35); border-radius: 20px; padding: 8px 16px; font-size: 0.85rem; font-weight: 600; cursor: pointer; white-space: nowrap; }
  .fs-chip:hover { background: rgba(255,255,255,0.28); }
  .app-grid-shell.fs-ui-hidden .fs-close, .app-grid-shell.fs-ui-hidden .fs-bottom { opacity: 0; pointer-events: none; }
  @media (max-width: 768px) {
    .app-grid-shell.fs-mode .stage-center-area { padding: 48px 8px 70px; }
    .fs-chip { padding: 7px 12px; font-size: 0.78rem; }
  }

  /* V2.6：周邊商品提醒 */
  .tab-btn { position: relative; }
  .tab-btn .more-badge { top: -7px; right: -7px; }
  .tab-btn.tab-attention { border-color: #e74c3c; color: #e74c3c; animation: tabPulse 1.6s ease-in-out infinite; }
  @keyframes tabPulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(231,76,60,0.35); } 50% { box-shadow: 0 0 0 7px rgba(231,76,60,0); } }
  .merch-hint { background: #fffbe6; color: #8a6d1d; border-bottom: 1px solid #f0e6b8; text-align: center; font-size: 0.85rem; font-weight: 600; padding: 8px 15px; cursor: pointer; }
  .merch-hint:hover { background: #fff6cc; }

  .stage-center-area {
    flex: 1;
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    width: 100%;
    padding: 44px 20px 12px 20px;
    perspective: 2500px;
  }

  .stage-top-indicator {
    position: absolute;
    top: 15px;
    left: 0;
    width: 100%;
    text-align: center;
    color: #187880;
    font-weight: 700;
    font-size: 1.05rem;
    letter-spacing: 1px;
    z-index: 100;
    padding: 0 60px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .nav-btn-floating { position: absolute; top: 50%; transform: translateY(-50%); background: rgba(255, 255, 255, 0.9); backdrop-filter: blur(4px); color: #187880; border: 1px solid #187880; width: 44px; height: 44px; border-radius: 50%; display: flex; justify-content: center; align-items: center; font-size: 1.2rem; font-weight: 300; cursor: pointer; transition: all 0.2s ease; z-index: 150; box-shadow: 0 4px 10px rgba(0,0,0,0.05);}
  .nav-btn-floating:hover:not(:disabled) { background: #187880; color: #fff; transform: translateY(-50%) scale(1.05); box-shadow: 0 6px 15px rgba(24, 120, 128, 0.2);}
  .nav-btn-floating:disabled { opacity: 0; pointer-events: none; }
  .nav-left { left: 40px; }
  .nav-right { right: 40px; }

  .album-layout-wrapper { position: relative; display: flex; flex-direction: column; align-items: flex-end; width: 86vw; transition: transform 0.8s cubic-bezier(0.645,0.045,0.355,1); }
  .album-book-container { position: relative; display: flex; width: 100%; box-shadow: 0 15px 40px rgba(0,0,0,0.12); background: #fff; border-radius: 2px; transition: background 0.3s, box-shadow 0.3s; }
  .album-page-base { position: absolute; top: 0; bottom: 0; width: 50%; overflow: hidden; display: flex; justify-content: center; align-items: center; transition: opacity 0.3s; }
  .base-left { left: 0; border-radius: 3px 0 0 3px; }
  .base-right { right: 0; border-radius: 0 3px 3px 0; }

  .album-book-container.is-front-cover { background: transparent; box-shadow: none; }
  .album-book-container.is-front-cover .base-left { opacity: 0; pointer-events: none; }
  .album-book-container.is-front-cover .base-right { background: #fff; box-shadow: 0 15px 40px rgba(0,0,0,0.12); border-radius: 4px; }

  .album-book-container.is-back-cover { background: transparent; box-shadow: none; }
  .album-book-container.is-back-cover .base-right { opacity: 0; pointer-events: none; }
  .album-book-container.is-back-cover .base-left { background: #fff; box-shadow: 0 15px 40px rgba(0,0,0,0.12); border-radius: 4px; }

  .merch-layout-wrapper { position: relative; display: flex; flex-direction: column; align-items: flex-end; width: 86vw; max-width: 800px; transition: transform 0.4s ease; }
  .merch-image-box { position: relative; width: 100%; background: #ffffff; padding: 22px; display: flex; justify-content: center; align-items: center; border-radius: 8px; box-shadow: 0 15px 40px rgba(0,0,0,0.08); border: 1px solid #eee; }
  .merch-img-wrapper { position: relative; display: inline-block; max-width: 100%; max-height: 50vh; }
  .merch-img-wrapper img { display: block; max-width: 100%; max-height: 50vh; object-fit: contain; border-radius: 2px; box-shadow: 0 8px 25px rgba(0,0,0,0.15); }

  .crop-toggle-btn-inline { margin-top: 6px; background: #ffffff; color: #187880; border: 1px solid #187880; padding: 8px 18px; border-radius: 20px; font-size: 0.85rem; font-weight: 600; cursor: pointer; transition: 0.2s; display: flex; align-items: center; gap: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); }
  .crop-toggle-btn-inline:hover { background: rgba(24, 120, 128, 0.05); }
  .crop-toggle-btn-inline.active { background: #ff4d4f; color: #fff; border-color: #ff4d4f; }

  /* V2.1 旋轉相冊 */
  .album-tool-row { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; padding-top: 22px; } /* V2.13：預留翻折線標示空間（標示完全在相冊外） */
  .album-rotate-stage { position: relative; width: 100%; touch-action: pinch-zoom; }
  .album-book-container.is-rotated { position: absolute; top: 50%; left: 50%; perspective: 2500px; }
  .nav-btn-floating.nav-up { left: auto; right: 40px; top: calc(50% - 28px); }
  .nav-btn-floating.nav-down { left: auto; right: 40px; top: calc(50% + 28px); }

  .crop-line-overlay {
    position: absolute;
    border: 2px dashed rgba(255, 77, 79, 0.9);
    z-index: 500;
    pointer-events: none;
    display: flex;
    align-items: flex-start;
    justify-content: flex-end;
    padding: 6px;
    transition: opacity 0.3s;
    transform: translateZ(0);
  }

  .crop-warning-text { background: rgba(255, 77, 79, 0.95); color: #fff; font-size: 0.65rem; padding: 2px 5px; border-radius: 3px; font-weight: 500; letter-spacing: 1px; pointer-events: auto; box-shadow: 0 2px 5px rgba(0,0,0,0.1); }
  /* V2.2：裁切線畫在作品外圍，標籤移到框外，不遮擋畫面 */
  .crop-line-overlay.outside { padding: 0; }
  .crop-line-overlay.outside .crop-warning-text { position: absolute; top: -22px; right: -2px; white-space: nowrap; }

  /* V2.2：剩餘頁數提醒（同精修校稿） */
  .nav-btn-floating.has-more { animation: nudge 1.6s ease-in-out infinite; }
  @keyframes nudge {
    0%, 100% { box-shadow: 0 4px 10px rgba(0,0,0,0.05), 0 0 0 0 rgba(24,120,128,0.45); }
    50% { box-shadow: 0 4px 10px rgba(0,0,0,0.05), 0 0 0 10px rgba(24,120,128,0); }
  }
  .more-badge { position: absolute; top: -6px; right: -6px; background: #e74c3c; color: #fff; font-size: 0.68rem; font-weight: 700; min-width: 20px; height: 20px; border-radius: 10px; padding: 0 5px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 6px rgba(231,76,60,0.4); }
  .page-remaining { margin-right: auto; font-size: 0.85rem; color: #e74c3c; font-weight: 600; background: none; border: none; padding: 0 10px 0 0; text-align: left; min-width: 0; max-width: 55%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
  button.page-remaining:hover { text-decoration: underline; }
  .page-remaining.last { color: #187880; }

  .album-flipper { position: absolute; top: 0; bottom: 0; width: 50%; transform-style: preserve-3d; z-index: 30; transition: transform 0.8s cubic-bezier(0.645,0.045,0.355,1); }
  .flipping-next { right: 0; transform-origin: left center; }
  .flipping-prev { left: 0; transform-origin: right center; }
  .flipping-next.active { transform: rotateY(-180deg); }
  .flipping-prev.active { transform: rotateY(180deg); }
  .flipper-face { position: absolute; inset: 0; backface-visibility: hidden; background: #fff; overflow: hidden; display: flex; justify-content: center; align-items: center; }
  .flipping-next .flipper-front { border-radius: 0 3px 3px 0; }
  .flipping-next .flipper-back { transform: rotateY(180deg); border-radius: 3px 0 0 3px; }
  .flipping-prev .flipper-front { border-radius: 3px 0 0 3px; }
  .flipping-prev .flipper-back { transform: rotateY(-180deg); border-radius: 0 3px 3px 0; }
  .blank-page { width: 100%; height: 100%; display: flex; justify-content: center; align-items: center; color: #999; font-style: italic; background: #f9f9f9; }
  .cover-spine { position: absolute; left: 0; top: 0; bottom: 0; width: 20px; background: linear-gradient(to right, rgba(255,255,255,0.5), rgba(0,0,0,0.04) 35%, rgba(0,0,0,0.08) 100%); z-index: 10; pointer-events: none; }
  .shadow-left-edge { position: absolute; left: 0; top: 0; bottom: 0; width: 35px; background: linear-gradient(to right, rgba(0,0,0,0.12), transparent); z-index: 10; pointer-events: none; }
  .shadow-right-edge { position: absolute; right: 0; top: 0; bottom: 0; width: 35px; background: linear-gradient(to left, rgba(0,0,0,0.12), transparent); z-index: 10; pointer-events: none; }

  .footer-controls-area { padding: 0; background: #ffffff; border-top: 1px solid #E5E9EA; display: flex; flex-direction: column; z-index: 100; box-shadow: 0 -5px 20px rgba(0,0,0,0.03); }
  .feedback-section { padding: 10px 30px; display: flex; gap: 16px; align-items: center; background: #F4F7F6; border-bottom: 1px solid #E5E9EA; justify-content: center; }
  .feedback-info { position: relative; display: flex; flex-direction: column; align-items: flex-end; justify-content: center; flex-shrink: 0; }
  .feedback-info h3 { color: #187880; font-size: 1.2rem; margin: 0; font-weight: 700; white-space: nowrap; }
  .feedback-info p { color: #666; font-size: 0.75rem; line-height: 1.4; }

  .feedback-input-container { flex: 1; max-width: 800px; display: flex; flex-direction: column; }
  .page-feedback-textarea { width: 100%; background: #ffffff; border: 1px solid #ddd; color: #333333; border-radius: 6px; padding: 12px; font-size: 0.95rem; line-height: 1.5; resize: none; outline: none; transition: 0.2s; height: 64px; box-shadow: inset 0 2px 4px rgba(0,0,0,0.02);}
  .page-feedback-textarea::placeholder { color: #aaa; }
  .page-feedback-textarea:focus { border-color: #187880; box-shadow: inset 0 2px 4px rgba(0,0,0,0.02), 0 0 0 3px rgba(24, 120, 128, 0.1); }

  .shadow-disclaimer-text { color: #888; font-size: 0.75rem; margin-top: 6px; letter-spacing: 0.5px; text-align: center;}
  .save-status { position: absolute; top: 100%; right: 0; white-space: nowrap; font-size: 0.7rem; color: #187880; opacity: 0; transition: opacity 0.3s; margin-top: 2px; font-weight: 600;}
  .page-feedback-textarea.needs-text { border-color: #e74c3c; background: #fff8f7; box-shadow: 0 0 0 3px rgba(231,76,60,0.12); }
  .page-feedback-textarea.needs-text::placeholder { color: #e74c3c; }
  .save-status.visible { opacity: 1; }

  .navigation-bar { display: flex; justify-content: flex-end; align-items: center; padding: 8px 30px; }
  .finish-btn { padding: 8px 25px; background: transparent; color: #187880; border: 1px solid #187880; border-radius: 20px; cursor: pointer; font-size: 0.9rem; font-weight: 600; transition: 0.2s; min-width: 120px; }
  .finish-btn:hover { background: rgba(24, 120, 128, 0.1); }

  .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.6); backdrop-filter: blur(4px); display: flex; justify-content: center; align-items: center; z-index: 9999; padding: 15px; }
  .final-modal-box { position: relative; display: flex; flex-direction: column; background: #ffffff; border-top: 5px solid #187880; padding: 30px; border-radius: 12px; width: 100%; max-width: 680px; max-height: 85vh; box-shadow: 0 25px 60px rgba(0,0,0,0.2); }
  .brand-title { flex-shrink: 0; color: #187880; font-size: 1.6rem; text-align: center; }

  .legal-content-wrapper { flex: 1; min-height: 0; overflow-y: auto; margin: 15px 0; display: flex; flex-direction: column; gap: 12px; padding-right: 5px; }
  .legal-content-wrapper::-webkit-scrollbar { width: 5px; }
  .legal-content-wrapper::-webkit-scrollbar-thumb { background: #ccc; border-radius: 5px; }

  .legal-item { display: flex; align-items: flex-start; gap: 12px; text-align: left; background: #F4F7F6; padding: 15px; border-radius: 6px; border-left: 4px solid #187880; }
  .legal-icon { font-size: 1.2rem; }
  .legal-text { font-size: 0.85rem; color: #555; line-height: 1.6; }

  .btn-agree { flex-shrink: 0; width: 100%; padding: 14px; background: #187880; color: #fff; border: none; border-radius: 6px; font-weight: 600; font-size: 1.05rem; cursor: pointer; transition: 0.2s; letter-spacing: 1px; }
  .btn-agree:hover { background: #136066; box-shadow: 0 4px 12px rgba(24, 120, 128, 0.2); }

  .close-modal-btn { position: absolute; top: 15px; right: 20px; background: transparent; border: none; color: #999; font-size: 22px; cursor: pointer; transition: 0.2s; }
  .close-modal-btn:hover { color: #333; transform: scale(1.1); }

  .action-cards-container { display: flex; gap: 20px; margin-top: 10px; overflow-y: auto; max-height: 60vh; padding-right: 5px;}
  .action-card { flex: 1; background: #ffffff; border: 1px solid #E5E9EA; padding: 25px; border-radius: 8px; text-align: left; display: flex; flex-direction: column; box-shadow: 0 4px 15px rgba(0,0,0,0.03); }
  .card-title { margin-bottom: 8px; font-size: 1.05rem; font-weight: 600; }
  .card-desc { color: #666; font-size: 0.85rem; line-height: 1.5; margin-bottom: 20px; flex: 1; }
  .final-feedback-summary { background: #F4F7F6; color: #333; border: 1px solid #ddd; padding: 15px; border-radius: 6px; margin-bottom: 15px; max-height: 150px; overflow-y: auto; font-size: 0.85rem; white-space: pre-wrap; line-height: 1.5;}

  .modal-copy-btn { width: 100%; padding: 12px; background: #00B900; color: #fff; border: none; border-radius: 6px; font-weight: 600; cursor: pointer; transition: 0.2s; display: flex; justify-content: center; align-items: center; gap: 8px; font-size: 0.95rem; }
  .modal-copy-btn:hover { background: #009900; color: #fff; }
  .modal-copy-btn.outline { background: transparent; color: #00B900; border: 1px solid #00B900; }
  .modal-copy-btn.outline:hover { background: rgba(0, 185, 0, 0.08); color: #00B900; }

  @media (max-width: 768px) {
    .header-bar { padding: 12px 15px; flex-wrap: wrap; gap: 8px; }
    .brand-logo-text-small { font-size: 1.1rem; }
    .header-actions { margin-left: auto; }
    .view-tabs { flex: 1 1 100% !important; width: 100%; order: 3; justify-content: stretch; overflow: visible; padding: 6px 2px 2px; gap: 8px; margin-right: 0 !important; }
    .view-tabs .tab-btn { flex: 1; padding: 8px 6px; font-size: 0.85rem; text-align: center; }

    .stage-center-area { padding: 45px 10px 30px 10px; }
    .stage-top-indicator { top: 12px; font-size: 0.9rem; padding: 0 45px; }

    .nav-btn-floating { width: 38px; height: 38px; font-size: 1rem; }
    .nav-left { left: 5px; }
    .nav-right { right: 5px; }

    .album-layout-wrapper, .merch-layout-wrapper { width: 92vw !important; align-items: center; justify-content: center; }
    .crop-toggle-btn-inline { margin-top: 6px; padding: 6px 14px; font-size: 0.8rem; }
    .album-tool-row { justify-content: center; }
    .nav-btn-floating.nav-up, .nav-btn-floating.nav-down { right: 5px; }
    .nav-btn-floating.nav-up { top: calc(50% - 24px); }
    .nav-btn-floating.nav-down { top: calc(50% + 24px); }
    .merch-img-wrapper img { max-height: 50vh; }

    .footer-controls-area { border-top: 1px solid #ddd; padding-bottom: max(20px, env(safe-area-inset-bottom)); }
    .feedback-section { flex-direction: column; align-items: stretch; gap: 6px; padding: 10px 12px; }
    .feedback-info { width: 100%; flex-direction: row; justify-content: space-between; align-items: center; }
    .feedback-info h3 { font-size: 1rem; margin: 0; }
    .save-status { position: static; margin: 0; font-size: 0.72rem; }
    .page-feedback-textarea { height: 60px; padding: 8px; font-size: 0.85rem; }
    .shadow-disclaimer-text { font-size: 0.65rem; margin-top: 4px; }

    .navigation-bar { padding: 15px; justify-content: flex-end; }
    .finish-btn { padding: 10px 18px; font-size: 0.9rem; min-width: 90px; }

    .final-modal-box { padding: 25px 20px; max-height: 75vh; }
    .brand-title { font-size: 1.3rem !important; }
    .legal-content-wrapper { margin: 15px 0; gap: 8px; }
    .legal-item { flex-direction: column; gap: 6px; padding: 12px; }
    .legal-icon { font-size: 1.1rem; }
    .legal-text { font-size: 0.8rem; }
    .btn-agree { padding: 12px; font-size: 1rem; margin-top: 10px;}
    .action-cards-container { flex-direction: column; gap: 15px; }
    .action-card { padding: 18px; }
  }
`;

interface Photo { id: string; name: string; url: string; low?: string; mimeType?: string; w?: number; h?: number; t?: number; }

// ==========================================
// ✍️ V2.18 畫筆標註（同精修校稿）：座標以 0–1 比例儲存，不受畫面大小影響
// ==========================================
type Pt = { x: number; y: number };
type Stroke = { points: Pt[] };
const PEN_COLOR = "#FF3B30";
const penWidth = (w: number) => Math.max(2, w * 0.005);

function DrawLayer({ strokes, active, onAdd }: { strokes: Stroke[]; active: boolean; onAdd: (s: Stroke) => void }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const cur = React.useRef<Stroke | null>(null);
  const redraw = React.useCallback(() => {
    const c = ref.current; if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const ctx = c.getContext("2d"); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const all = cur.current ? [...strokes, cur.current] : strokes;
    ctx.strokeStyle = PEN_COLOR; ctx.lineWidth = penWidth(w); ctx.lineCap = "round"; ctx.lineJoin = "round";
    all.forEach(st => {
      ctx.beginPath();
      st.points.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
      ctx.stroke();
    });
  }, [strokes]);
  React.useEffect(() => {
    redraw();
    const c = ref.current; if (!c || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => redraw());
    ro.observe(c);
    return () => ro.disconnect();
  }, [redraw]);
  const pos = (e: React.PointerEvent): Pt => {
    const r = ref.current!.getBoundingClientRect();
    const r4 = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
    return { x: r4((e.clientX - r.left) / r.width), y: r4((e.clientY - r.top) / r.height) };
  };
  return (
    <canvas
      ref={ref}
      className={`draw-layer ${active ? 'active' : ''}`}
      onPointerDown={e => { if (!active) return; e.preventDefault(); e.stopPropagation(); try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ } cur.current = { points: [pos(e)] }; }}
      onPointerMove={e => { if (!active || !cur.current) return; e.preventDefault(); cur.current.points.push(pos(e)); redraw(); }}
      onPointerUp={e => { if (!cur.current) return; e.stopPropagation(); const st = cur.current; cur.current = null; if (st.points.length > 1) onAdd(st); else redraw(); }}
      onPointerCancel={() => { cur.current = null; redraw(); }}
      onClick={e => { if (active) e.stopPropagation(); }}
    />
  );
}

// 載入可讀取像素的圖片（給雲端需求單合成標註用）
const loadCorsImage = (url: string) => new Promise<HTMLImageElement | null>(resolve => {
  const img = new Image();
  img.crossOrigin = "anonymous";
  const t = setTimeout(() => resolve(null), 5000); // V2.20：8 秒 → 5 秒，縮短送出等待
  img.onload = () => { clearTimeout(t); resolve(img); };
  img.onerror = () => { clearTimeout(t); resolve(null); };
  img.src = url;
});

// ==========================================
// 🧰 工具函式（V2 新增）
// ==========================================
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|tiff?)$/i;
const isImageFile = (f: Photo) =>
  f.mimeType ? f.mimeType.indexOf("image/") === 0 : IMAGE_EXT.test(f.name || "");

const naturalCompare = (a = "", b = "") =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

// ⚡ V2.19 載入加速：依螢幕大小決定圖片解析度（手機約 1400px、電腦約 2200px），不再一律 2400px
const DPR = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
const SCREEN_LONG = typeof window !== "undefined" ? Math.max(window.innerWidth, window.innerHeight) : 1600;
const VIEW_SZ = Math.min(2400, Math.max(1000, Math.ceil((SCREEN_LONG * DPR) / 200) * 200));
const LOW_SZ = 480;   // 先顯示的低解析預覽（約 30KB，秒開）
const fastUrl = (id: string, sz = VIEW_SZ) => `https://lh3.googleusercontent.com/d/${id}=s${sz}`;
const thumbUrl = (id: string, sz = VIEW_SZ) => `https://drive.google.com/thumbnail?id=${id}&sz=s${sz}`;
const LIST_CACHE_PREFIX = "album-list-v1-";
const HEDGE_MS = 2500;          // V2.27：2.5 秒沒回應就並行補送一個請求（實測正常 1.5–3.5 秒）
const FETCH_TIMEOUT_MS = 30 * 1000; // V2.25：向雲端讀取的等待上限（Apps Script 冷啟動＋大資料夾通常 5–20 秒）
const SUBMITTED_PREFIX = "album-submitted-"; // V2.24：本機記錄「已送出」（重新整理也不會再出現送出按鈕）

// ==========================================
// 📂 V2.23：清單分類（相冊／框畫）＋上傳狀態檢查（後台檢查與客人端共用）
// ==========================================
const UNSTABLE_MS = 10 * 60 * 1000; // 最新檔案 10 分鐘內上傳 → 視為「可能還在上傳中」
const RECHECK_MS = 30 * 1000;       // 客人端：上傳中時每 30 秒自動補頁
const RECHECK_MAX = 12;             // 最多自動補 12 次（約 6 分鐘）
const albumWeight = (filename = "") => {
  const n = filename.toLowerCase();
  if (n.includes("封面") || n.startsWith("000")) return -999999;
  if (n.includes("封底")) return 999999;
  const match = filename.match(/_(\d+)/);
  return (match && match[1]) ? parseInt(match[1], 10) : 0;
};
const classifyPhotos = (data: Photo[]) => {
  const rawData: Photo[] = (Array.isArray(data) ? data : []).filter(isImageFile);
  const filteredAlbum: Photo[] = [];
  const filteredMerch: Photo[] = [];
  rawData.forEach(file => {
    const n = normalizeMerchName(file.name);
    // V2.9：相冊公版檔名一律含「相冊」，封面／封底含「封面」「封底」→ 歸相冊；其餘符合條件者歸框畫
    const albumGuard = /相冊|相本|跨頁|封面|封底/.test(n);
    const isMerch = !albumGuard && (/框|畫|卡|海報|桌曆|周邊|簽名|小物|相紙|蠶絲|\d+x\d+/.test(n) || !!getMerchTrimRule(n));
    const isAlbumCover = (n.includes("封面") || n.includes("封底")) && !isMerch;
    if (isMerch && !isAlbumCover) filteredMerch.push(file); else filteredAlbum.push(file);
  });
  const sortedAlbum = filteredAlbum.sort((a, b) => (albumWeight(a.name) - albumWeight(b.name)) || naturalCompare(a.name, b.name));
  const sortedMerch = filteredMerch.sort((a, b) => naturalCompare(a.name, b.name));
  return { rawData, sortedAlbum, sortedMerch };
};
// 上傳中判斷：剛上傳的檔案，或 Google 還沒處理完（沒有寬高）的圖片
// V2.27：缺寬高只在「剛上傳 30 分鐘內」才算處理中（避免舊檔案永遠被當成上傳中）
const isPending = (f: Photo) => (!!f.t && Date.now() - f.t < UNSTABLE_MS) || (!f.w && /^image\/(jpe?g|png|webp)$/i.test(f.mimeType || "") && (!f.t || Date.now() - f.t < 3 * UNSTABLE_MS));
const isListUnstable = (data: any) => Array.isArray(data) && data.filter(isImageFile).some(isPending);
// 跨頁編號缺號（例如有 _01～_08 但沒有 _05）
const findPageGaps = (album: Photo[]) => {
  const nums = album.map(p => albumWeight(p.name)).filter(n => n > 0 && n < 999999);
  if (!nums.length) return [] as number[];
  const set = new Set(nums), max = Math.max(...nums), gaps: number[] = [];
  for (let i = 1; i <= max; i++) if (!set.has(i)) gaps.push(i);
  return gaps;
};
// 提前和 Google 伺服器建立連線（省下約 0.3–1 秒）
if (typeof document !== "undefined") {
  ["https://lh3.googleusercontent.com", "https://script.google.com", "https://script.googleusercontent.com", "https://drive.google.com"].forEach(h => {
    try {
      if (document.querySelector(`link[rel="preconnect"][href="${h}"]`)) return;
      const l = document.createElement("link"); l.rel = "preconnect"; l.href = h; l.crossOrigin = "anonymous";
      document.head.appendChild(l);
    } catch { /* ignore */ }
  });
}

// 載入圖片並回傳比例；失敗或逾時回傳 null（不再默默當成 2:1）
const loadImage = (url: string, timeoutMs = 8000): Promise<number | null> =>
  new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => { clearTimeout(timer); resolve(img.naturalWidth / img.naturalHeight); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = url;
  });

// 需求單編號（台北時間 yyyyMMdd-HHmmss），與雲端檔名一致
const makeRef = () => {
  const iso = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
  return iso.slice(0, 10).replace(/-/g, "") + "-" + iso.slice(11, 19).replace(/:/g, "");
};

// 剪貼簿容錯：新 API 失敗（LINE 內建瀏覽器常見）改用舊方法
const copyText = async (text: string) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fallback */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
};

const safeStorage = {
  get(key: string) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, val: string) { try { localStorage.setItem(key, val); } catch { /* ignore */ } },
  remove(key: string) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

// ==========================================
// 📊 V2.20 數據追蹤：送出時一併記錄到後台總表（客人端不需填寫任何欄位）
// ==========================================
const nowMs = () => Math.round(typeof performance !== "undefined" && performance.now ? performance.now() : 0);
const detectEnv = () => {
  const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  const touchMac = /Macintosh/.test(ua) && ((typeof navigator !== "undefined" && navigator.maxTouchPoints) || 0) > 1;
  const device = /iPhone|iPod/.test(ua) ? "手機(iOS)"
    : (/iPad/.test(ua) || touchMac) ? "平板(iPad)"
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? "手機(Android)" : "平板(Android)")
    : "電腦";
  const browser = /\bLine\//i.test(ua) ? "LINE內建"
    : /FBAN|FBAV|Instagram/i.test(ua) ? "FB/IG內建"
    : /Edg\//.test(ua) ? "Edge"
    : /Firefox|FxiOS/.test(ua) ? "Firefox"
    : /CriOS|Chrome\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari" : "其他";
  // 網路類型：只有部分瀏覽器（主要是 Android Chrome）提供；iPhone 會是「未知」
  const c: any = typeof navigator !== "undefined" ? (navigator as any).connection : null;
  let network = "未知";
  if (c) {
    const kind = c.type === "wifi" ? "Wi-Fi" : c.type === "cellular" ? "行動網路" : "";
    const speed = c.effectiveType ? String(c.effectiveType).toUpperCase() : "";
    network = [kind, speed].filter(Boolean).join(" ") || "未知";
  }
  const screenSize = typeof window !== "undefined" && window.screen ? `${window.screen.width}x${window.screen.height}` : "";
  return { device, browser, network, screen: screenSize };
};

function AppInner() {
  const [appMode, setAppMode] = useState<'admin' | 'viewer'>('admin');
  const [folderLink, setFolderLink] = useState("");
  const [linkError, setLinkError] = useState("");
  const [generatedLink, setGeneratedLink] = useState("");
  const [isCopied, setIsCopied] = useState(false);
  // V2.22：後台必須先選品牌；客人端由網址 b= 決定
  const [adminBrand, setAdminBrand] = useState<BrandKey | null>(null);
  const [brand, setBrand] = useState<BrandKey>(DEFAULT_BRAND);
  const BR = BRANDS[brand];
  const [currentView, setCurrentView] = useState<'album' | 'merch'>('album');
  const [albumName, setAlbumName] = useState("");
  const [folderId, setFolderId] = useState("");
  const [albumPhotos, setAlbumPhotos] = useState<Photo[]>([]);
  const [merchPhotos, setMerchPhotos] = useState<Photo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [gatePassed, setGatePassed] = useState(false);
  const [dynamicAspectRatio, setDynamicAspectRatio] = useState<number | null>(null);
  const [albumSpreadIndex, setAlbumSpreadIndex] = useState(0);
  const [merchIndex, setMerchIndex] = useState(0);
  const [flipState, setFlipState] = useState<{ direction: "next" | "prev"; from: number; to: number; active: boolean; } | null>(null);
  const [showAlbumCropLines, setShowAlbumCropLines] = useState(true);
  const [showMerchCropLines, setShowMerchCropLines] = useState(true);
  // V2：相冊回饋改以「照片 ID」為 key（原本用頁碼，檔案增減時會錯位）
  const [allFeedbacks, setAllFeedbacks] = useState<Record<string, Record<string, string>>>({});
  const [saveIndicator, setSaveIndicator] = useState(false);
  const [showFinalUI, setShowFinalUI] = useState(false);
  const [sendingStatus, setSendingStatus] = useState<"approve" | "feedback" | null>(null);
  // V2.24：只有一次校稿機會 — 送出後顯示完成畫面
  const [done, setDone] = useState<null | { ref: string; locked: boolean; text: string }>(null);
  // V2.1：整本旋轉 90°（手機直拿時跨頁可放大，改為上下翻閱）
  const [isAlbumRotated, setIsAlbumRotated] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const urlModeRef = useRef<'lh3' | 'thumb' | 'orig'>(USE_FAST_CDN ? 'lh3' : 'thumb');
  // V2.18：畫筆標註
  const [drawings, setDrawings] = useState<Record<string, Stroke[]>>({});
  const [drawMode, setDrawMode] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 3200);
  };
  // V2.15：全螢幕看圖（同精修校稿）
  const [fs, setFs] = useState(false);
  // V2.16：頁面總覽＋已看紀錄（不必一頁頁翻）
  const [showOverview, setShowOverview] = useState(false);
  const [overviewFilter, setOverviewFilter] = useState<'all' | 'unseen'>('all');
  // V2.17：「全部頁面」新手提示（點過一次就不再出現）
  const [ovTipDone, setOvTipDone] = useState(() => { try { return localStorage.getItem('album-ov-tip-done') === '1'; } catch { return false; } });
  // V2.20：客人開始輸入修改建議時，先把提示泡泡收起來（避免蓋到輸入框）
  const [ovTipHidden, setOvTipHidden] = useState(false);
  const openOverview = () => {
    setShowOverview(true);
    if (!ovTipDone) { setOvTipDone(true); safeStorage.set('album-ov-tip-done', '1'); }
  };
  // V2.20：已看紀錄改以「照片 ID」為 key（原本用頁序，同資料夾增刪檔時會算錯）
  const [visited, setVisited] = useState<Record<string, boolean>>({});
  const [fsUi, setFsUi] = useState(true);
  const fsNativeRef = useRef(false);
  // V2.3：周邊原始尺寸備援（Apps Script 未回傳 w/h 時，以載入後的圖片尺寸估算）
  const [merchDims, setMerchDims] = useState<Record<string, { w: number; h: number }>>({});
  const submitRefRef = useRef<{ type: string; ref: string } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  // V2.20：數據追蹤（時間皆為「開啟網頁後的毫秒數」）
  const metricsRef = useRef<{ listMs?: number; firstImgMs?: number; gateMs?: number; cacheHit?: boolean; opens?: number; firstOpenAt?: number; ratioFixed?: boolean }>({});
  // V2.21：決定版面比例的那一頁（第一張跨頁）
  const probeRef = useRef<{ id: string; raw: string; isSpread: boolean } | null>(null);
  // V2.23：上傳中自動補頁
  const listUnstableRef = useRef(false);
  const recheckCountRef = useRef(0);
  const lastListStrRef = useRef("");
  const countRef = useRef(0);
  // V2.23：後台「傳給客人前」檢查
  const [check, setCheck] = useState<null | { loading: boolean; startedAt?: number; tookSec?: number; error?: string; name?: string; album?: number; merch?: number; gaps?: number[]; pending?: number; newestMin?: number; locked?: boolean }>(null);

  const albumRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftReadyRef = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const nameFromUrl = params.get("name") || params.get("album");
    const idFromUrl = params.get("id");

    if (idFromUrl) {
      setAppMode('viewer');
      setBrand(toBrand(params.get("b")));
      setAlbumName(nameFromUrl || "校稿預覽");
      setFolderId(idFromUrl);
      // V2.20：記錄開啟次數與第一次開啟時間（用來計算「從收到連結到送出」花多久）
      const opens = (parseInt(safeStorage.get('album-opens-' + idFromUrl) || '0', 10) || 0) + 1;
      safeStorage.set('album-opens-' + idFromUrl, String(opens));
      let firstOpenAt = parseInt(safeStorage.get('album-first-' + idFromUrl) || '', 10);
      if (!firstOpenAt) { firstOpenAt = Date.now(); safeStorage.set('album-first-' + idFromUrl, String(firstOpenAt)); }
      metricsRef.current.opens = opens;
      metricsRef.current.firstOpenAt = firstOpenAt;
      // V2.24：這台裝置已送出過 → 直接顯示完成畫面（雲端若已被同仁重新開放，fetchPhotos 會自動清除）
      try { const sub = JSON.parse(safeStorage.get(SUBMITTED_PREFIX + idFromUrl) || 'null'); if (sub && sub.ref) setDone({ ref: sub.ref, locked: true, text: '' }); } catch { /* ignore */ }
      fetchPhotos(idFromUrl);
      // V2.8：新連結不帶案號 → 以雲端資料夾名稱為案號（舊連結仍沿用網址上的 name）
      if (!nameFromUrl) {
        fetchWithRetry(`${API_URL}?info=${encodeURIComponent(idFromUrl)}`, 3, 15000)
          .then(j => { if (j && j.name) setAlbumName(j.name); })
          .catch(() => { /* 取不到就維持「校稿預覽」 */ });
      }
    } else {
      setAppMode('admin');
      // V2.26：後台一打開就先喚醒雲端（Apps Script 冷啟動約 3–8 秒），之後的檢查會快很多
      fetch(`${API_URL}?ping=${Date.now().toString(36)}`).catch(() => { /* ignore */ });
    }
  }, []);

  // 💾 草稿自動存檔（依資料夾 ID，保留 30 天）→ 重整、誤關、從 LINE 返回都不遺失
  useEffect(() => {
    if (!folderId || !draftReadyRef.current) return;
    safeStorage.set(DRAFT_PREFIX + folderId, JSON.stringify({ savedAt: Date.now(), feedbacks: allFeedbacks, drawings }));
  }, [allFeedbacks, drawings, folderId]);


  // V2.15：全螢幕 — 返回鍵／Esc／系統退出全螢幕時同步關閉；按鈕 3 秒沒操作自動隱藏
  useEffect(() => {
    if (!fs) return;
    const onPop = () => closeFs();
    const onFsChange = () => {
      if (!document.fullscreenElement && fsNativeRef.current) exitFs();
      fsNativeRef.current = !!document.fullscreenElement;
    };
    window.addEventListener('popstate', onPop);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => { window.removeEventListener('popstate', onPop); document.removeEventListener('fullscreenchange', onFsChange); };
  }, [fs]);
  useEffect(() => {
    if (!fs || !fsUi) return;
    const t = setTimeout(() => setFsUi(false), 3000);
    return () => clearTimeout(t);
  }, [fs, fsUi, albumSpreadIndex, merchIndex, currentView]);

  // 🛡️ V2.6：關閉瀏覽器自動翻譯。Chrome 翻譯會改寫畫面文字（週邊／相簿／裁線），
  //    並在切換按鈕文字時造成 React 當掉（畫面全黑），旋轉時特別容易發生。
  useEffect(() => {
    try {
      const html = document.documentElement;
      html.lang = 'zh-Hant-TW';
      html.setAttribute('translate', 'no');
      html.classList.add('notranslate');
      if (!document.querySelector('meta[name="google"][content="notranslate"]')) {
        const m = document.createElement('meta');
        m.name = 'google'; m.content = 'notranslate';
        document.head.appendChild(m);
      }
    } catch { /* ignore */ }
  }, []);

  // 🚀 預載前後兩個跨頁，翻頁時不再出現白頁閃爍
  useEffect(() => {
    if (currentView === 'album') {
      [1, -1, 2].forEach(d => { const p = albumPhotos[albumSpreadIndex + d]; if (p) { const i = new Image(); i.src = p.url; } });
    } else {
      [1, -1].forEach(d => { const p = merchPhotos[merchIndex + d]; if (p) { const i = new Image(); i.src = p.url; } });
    }
  }, [albumSpreadIndex, merchIndex, currentView, albumPhotos, merchPhotos]);

  const extractIdFromLink = (link: string) => {
    const folderMatch = link.match(/folders\/([a-zA-Z0-9_-]+)/);
    if (folderMatch) return folderMatch[1];
    const idMatch = link.match(/id=([a-zA-Z0-9_-]+)/);
    if (idMatch) return idMatch[1];
    return link.trim();
  };

  const handleGenerateLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderLink.trim()) return;
    setLinkError("");
    if (!adminBrand) { setLinkError("請先選擇品牌（決定客人送出後開啟哪個 LINE 官方帳號）。"); setGeneratedLink(""); return; }
    // V2.8：防呆 — 貼到單一照片連結時提醒改貼資料夾
    if (/\/file\/d\//.test(folderLink)) {
      setLinkError("這是「單一照片」的連結，請改貼「資料夾」的網址（網址中會有 /folders/）。");
      setGeneratedLink("");
      return;
    }
    const targetId = extractIdFromLink(folderLink);
    if (!/^[A-Za-z0-9_-]{10,}$/.test(targetId)) {
      setLinkError("看起來不是 Google 雲端硬碟資料夾的網址，請重新複製後貼上。");
      setGeneratedLink("");
      return;
    }
    // 案號自動使用雲端資料夾名稱；openExternalBrowser=1 讓 LINE 點開時改用手機預設瀏覽器
    const directLink = `${window.location.origin}${window.location.pathname}?id=${targetId}&b=${adminBrand}&openExternalBrowser=1`;
    setGeneratedLink(directLink);
    setIsCopied(false);
    runCheck(targetId);
  };

  // 🔍 V2.23：產生連結後自動檢查資料夾（頁數、缺號、是否還在上傳），確認無誤再傳給客人
  const resultRef = useRef<HTMLDivElement>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!check || !check.loading) return;
    const t = setInterval(() => setTick(x => x + 1), 1000);
    return () => clearInterval(t);
  }, [check?.loading]);
  const checkSeqRef = useRef(0); // V2.25：只採用「最後一次」檢查的結果，避免較慢的舊請求蓋掉新結果
  const runCheck = async (targetId: string) => {
    const seq = ++checkSeqRef.current;
    // V2.26：重新檢查時保留上次結果（淡色顯示），並顯示已等待秒數
    setCheck(prev => ({ ...(prev && !prev.error ? prev : {}), loading: true, startedAt: Date.now(), error: undefined }));
    setTimeout(() => { try { resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch { /* ignore */ } }, 50);
    try {
      // V2.27：案號不擋住檢查結果 — 先用記住的案號，沒有才另外查，查到再補上
      const nameKey = 'album-casename-' + targetId;
      let info: { name?: string } | null = safeStorage.get(nameKey) ? { name: safeStorage.get(nameKey) || '' } : null;
      if (!info) {
        fetchWithRetry(`${API_URL}?info=${encodeURIComponent(targetId)}`, 3, 15000)
          .then(j => {
            if (!j || !j.name) return;
            safeStorage.set(nameKey, j.name);
            if (seq === checkSeqRef.current) setCheck(prev => (prev ? { ...prev, name: j.name } : prev));
          })
          .catch(() => { /* 查不到案號不影響檢查 */ });
      }
      const data = await fetchWithRetry(`${API_URL}?folderId=${targetId}&fresh=1`, 3);
      if (seq !== checkSeqRef.current) return;
      if (data && !Array.isArray(data) && data.locked) { setCheck(prev => ({ loading: false, locked: true, name: info?.name || prev?.name })); return; }
      const { rawData, sortedAlbum, sortedMerch } = classifyPhotos(data);
      const newest = rawData.reduce((m, f) => Math.max(m, f.t || 0), 0);
      setCheck(prev => ({
        loading: false, tookSec: prev?.startedAt ? Math.round((Date.now() - prev.startedAt) / 100) / 10 : undefined,
        name: info?.name || prev?.name, album: sortedAlbum.length, merch: sortedMerch.length,
        gaps: findPageGaps(sortedAlbum), pending: rawData.filter(isPending).length,
        newestMin: newest ? Math.max(0, Math.round((Date.now() - newest) / 60000)) : undefined,
      }));
    } catch (err: any) {
      if (seq !== checkSeqRef.current) return;
      setCheck({ loading: false, error: `${err?.message || "讀取資料夾失敗"}。請確認：① 貼的是「04 設計部」資料夾連結 ② 資料夾共用權限 ③ Apps Script 已部署新版本；再按「重新檢查」` });
    }
  };

  const handleResetForm = () => {
    setLinkError("");
    setCheck(null);
    setAdminBrand(null);
    setFolderLink("");
    setGeneratedLink("");
    setIsCopied(false);
  };

  const copyGeneratedLink = () => {
    copyText(generatedLink).then(ok => {
      if (!ok) return;
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 3000);
    });
  };

  const checkIsSinglePage = (photo: Photo | null, pageIdx: number, totalLen: number) => {
    if (!photo) return false;
    const n = (photo.name || "");
    if (pageIdx === 0 && n.includes("封面") && !n.includes("封底")) return true;
    if (pageIdx === totalLen - 1 && n.includes("封底") && !n.includes("封面")) return true;
    return false;
  };

  // V2.27：「並行補送」— 雲端偶爾會有單一請求卡住 10 秒以上（實測正常只要 1.5–3.5 秒）。
  //   第一個請求 HEDGE_MS 內沒回應就再送一個，最多 retries 個同時進行，採用最先回來的結果；
  //   每個請求網址都加唯一參數，避免瀏覽器把相同網址排在卡住的請求後面。
  const fetchWithRetry = (url: string, retries = 3, timeoutMs = FETCH_TIMEOUT_MS): Promise<any> => new Promise((resolve, reject) => {
    let settled = false, launched = 0, failed = 0, lastErr: any = null;
    const ctrls: AbortController[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      ctrls.forEach(c => { try { c.abort(); } catch { /* ignore */ } });
      timers.forEach(clearTimeout);
      fn();
    };
    const launch = () => {
      if (settled || launched >= retries) return;
      launched++;
      const c = new AbortController(); ctrls.push(c);
      const u = url + (url.includes('?') ? '&' : '?') + '_r=' + Date.now().toString(36) + launched;
      fetch(u, { signal: c.signal })
        .then(r => r.text())
        .then(text => {
          if (settled) return;
          if (text.startsWith('<!DOCTYPE') || text.includes('<html')) throw new Error("Google 伺服器短暫異常，請重新整理頁面。");
          const json = JSON.parse(text);
          if (json && json.error) { finish(() => reject(new Error(json.error))); return; } // 權限／ID 錯誤不必重試
          finish(() => resolve(json));
        })
        .catch(err => {
          if (settled) return;
          lastErr = err; failed++;
          if (failed >= retries) { finish(() => reject(lastErr)); return; }
          if (failed >= launched) launch(); // 進行中的都失敗了 → 立刻補送
        });
      if (launched < retries) timers.push(setTimeout(launch, HEDGE_MS));
    };
    timers.push(setTimeout(() => finish(() => reject(lastErr || new Error(`雲端超過 ${Math.round(timeoutMs / 1000)} 秒沒有回應`))), timeoutMs));
    launch();
  });

  // ⚡ V2.19：把清單整理成相冊／框畫並顯示（快取或最新資料共用）
  const applyList = async (data: Photo[], id: string, opts: { restoreDraft: boolean }) => {
    const { rawData, sortedAlbum, sortedMerch } = classifyPhotos(data);

    // 版面比例：先用 Apps Script 回傳的寬高快速顯示；之後一律以「瀏覽器實際載入的圖片」校正（V2.21）
    const probe = sortedAlbum.find((p, idx) => !checkIsSinglePage(p, idx, sortedAlbum.length)) || sortedAlbum[0] || null;
    if (probe) {
      let ratio: number | null = probe.w && probe.h ? probe.w / probe.h : null;
      if (ratio === null) ratio = (await loadImage(fastUrl(probe.id, LOW_SZ), 5000)) ?? (await loadImage(thumbUrl(probe.id, LOW_SZ), 5000));
      const isSpread = !checkIsSinglePage(probe, sortedAlbum.indexOf(probe), sortedAlbum.length);
      probeRef.current = { id: probe.id, raw: probe.url, isSpread };
      setDynamicAspectRatio(isSpread ? (ratio ?? 2) : (ratio ?? 1) * 2);
    } else {
      probeRef.current = null;
      setDynamicAspectRatio(2);
    }

    const mode = urlModeRef.current;
    const mapUrl = (p: Photo): Photo => mode === 'orig'
      ? { ...p, low: undefined }
      : mode === 'thumb'
        ? { ...p, url: thumbUrl(p.id), low: thumbUrl(p.id, LOW_SZ) }
        : { ...p, url: fastUrl(p.id), low: fastUrl(p.id, LOW_SZ) };
    setAlbumPhotos(sortedAlbum.map(mapUrl));
    setMerchPhotos(sortedMerch.map(mapUrl));

    if (opts.restoreDraft) {
      // V2.20：記錄「清單就緒」與「第一頁圖片顯示」的時間
      const m = metricsRef.current;
      if (m.listMs === undefined) m.listMs = nowMs();
      const first = sortedMerch[0] || sortedAlbum[0];
      if (first && m.firstImgMs === undefined) {
        const fm = mapUrl(first);
        loadImage(fm.low || fm.url, 20000).then(r => { if (r !== null && metricsRef.current.firstImgMs === undefined) metricsRef.current.firstImgMs = nowMs(); });
      }
      setAlbumSpreadIndex(0);
      setMerchIndex(0);
      let restored: Record<string, Record<string, string>> = {};
      const raw = safeStorage.get(DRAFT_PREFIX + id);
      if (raw) {
        try {
          const d = JSON.parse(raw);
          if (d && Date.now() - d.savedAt < DRAFT_TTL_MS) { restored = d.feedbacks || {}; if (d.drawings) setDrawings(d.drawings); }
          else safeStorage.remove(DRAFT_PREFIX + id);
        } catch { /* ignore */ }
      }
      setAllFeedbacks(restored);
      draftReadyRef.current = true;
      // V2.24：框畫商品在前、相冊在後
      setCurrentView(sortedMerch.length > 0 ? 'merch' : 'album');
    } else {
      // 背景更新：頁數有變時，避免停在不存在的頁
      setAlbumSpreadIndex(i => Math.min(i, Math.max(0, sortedAlbum.length - 1)));
      setMerchIndex(i => Math.min(i, Math.max(0, sortedMerch.length - 1)));
    }

    if (sortedAlbum.length === 0 && sortedMerch.length === 0) {
      setError("此資料夾內目前沒有可校稿的圖片，請與我們聯繫。");
    }
    return { target: probe || sortedMerch[0] || null, raw: rawData };
  };

  // 背景確認圖片來源可用（用 64px 小圖測，幾乎不耗流量）；lh3 不通改用 Drive 縮圖
  const verifyImageSource = async ({ target, raw }: { target: Photo | null; raw: Photo[] }) => {
    if (!target || urlModeRef.current !== 'lh3') return;
    if ((await loadImage(fastUrl(target.id, 64), 6000)) !== null) return;
    if ((await loadImage(thumbUrl(target.id, 64), 6000)) !== null) {
      urlModeRef.current = 'thumb';
      const remap = (p: Photo): Photo => ({ ...p, url: thumbUrl(p.id), low: thumbUrl(p.id, LOW_SZ) });
      setAlbumPhotos(list => list.map(remap));
      setMerchPhotos(list => list.map(remap));
      return;
    }
    // 最後備援：原始網址（較慢，但至少看得到）
    if (target.url && (await loadImage(target.url, 8000)) !== null) {
      urlModeRef.current = 'orig';
      const origById: Record<string, string> = {};
      raw.forEach(f => { origById[f.id] = f.url; });
      const remap = (p: Photo): Photo => ({ ...p, url: origById[p.id] || p.url, low: undefined });
      setAlbumPhotos(list => list.map(remap));
      setMerchPhotos(list => list.map(remap));
      return;
    }
    setError("照片無法顯示：請將校稿資料夾的共用設定改為「知道連結的任何人 → 檢視者」後重新整理。");
  };

  // 📐 V2.21：以「瀏覽器實際顯示的圖片」量比例，校正整本相冊版面。
  //   雲端記錄的寬高可能不準（例如 Photoshop 沿用原始照片的 EXIF 尺寸／方向、Google 尚未處理完大檔），
  //   瀏覽器實際載入的圖片＝客人看到的畫面，以它為準最可靠。
  const refineAlbumRatio = async () => {
    const pr = probeRef.current;
    if (!pr) return;
    const mode = urlModeRef.current;
    const url = mode === 'orig' ? pr.raw : mode === 'thumb' ? thumbUrl(pr.id, LOW_SZ) : fastUrl(pr.id, LOW_SZ);
    const r = await loadImage(url, 15000);
    if (r === null || !probeRef.current || probeRef.current.id !== pr.id) return;
    const actual = pr.isSpread ? r : r * 2;
    setDynamicAspectRatio(cur => {
      if (cur && Math.abs(cur - actual) / actual < RATIO_TOLERANCE) return cur;
      console.warn(`[相冊比例校正] 雲端記錄 ${cur?.toFixed(3)} → 實際 ${actual.toFixed(3)}`);
      metricsRef.current.ratioFixed = true;
      return actual;
    });
  };
  const verifyAndRefine = async (t: { target: Photo | null; raw: Photo[] }) => {
    await verifyImageSource(t);
    refineAlbumRatio();
  };

  // 🔄 V2.23：重新向雲端讀最新清單（略過快取）；有新檔案就補上，不影響已填的修改建議
  const refreshList = async (id: string) => {
    try {
      const data = await fetchWithRetry(`${API_URL}?folderId=${id}&fresh=1`, 2);
      if (!Array.isArray(data)) return null;
      const str = JSON.stringify(data);
      const before = countRef.current;
      if (str !== lastListStrRef.current) {
        lastListStrRef.current = str;
        safeStorage.set(LIST_CACHE_PREFIX + id, JSON.stringify({ t: Date.now(), data }));
        const { sortedAlbum, sortedMerch } = classifyPhotos(data);
        await applyList(data, id, { restoreDraft: false });
        refineAlbumRatio();
        const added = sortedAlbum.length + sortedMerch.length - before;
        if (added > 0) showToast(`📥 已補上 ${added} 頁剛上傳完成的內容`);
        return { data, added };
      }
      return { data, added: 0 };
    } catch { return null; }
  };
  const scheduleRecheck = (id: string, data: any) => {
    listUnstableRef.current = isListUnstable(data);
    if (!listUnstableRef.current || recheckCountRef.current >= RECHECK_MAX) return;
    recheckCountRef.current++;
    setTimeout(async () => {
      const r = await refreshList(id);
      scheduleRecheck(id, r ? r.data : data);
    }, RECHECK_MS);
  };

  const fetchPhotos = async (id: string) => {
    setLoading(true); setError("");
    // ⚡ 第二次開啟：先用上次的清單秒開，背景再向雲端確認是否有更新
    let cachedStr = "";
    let usedCache = false;
    const cachedRaw = safeStorage.get(LIST_CACHE_PREFIX + id);
    if (cachedRaw) {
      try {
        const c = JSON.parse(cachedRaw);
        if (c && Array.isArray(c.data) && Date.now() - c.t < 7 * 86400000) {
          cachedStr = JSON.stringify(c.data);
          metricsRef.current.cacheHit = true;
          const target = await applyList(c.data, id, { restoreDraft: true });
          usedCache = true;
          setLoading(false);
          verifyAndRefine(target);
        }
      } catch { /* ignore */ }
    }
    try {
      const data = await fetchWithRetry(`${API_URL}?folderId=${id}`);

      // 🔒 已送出鎖定
      if (data && !Array.isArray(data) && data.locked) {
        safeStorage.remove(DRAFT_PREFIX + id);
        safeStorage.remove(DRAFT_PREFIX + id + SEEN_SUFFIX);
        safeStorage.remove(LIST_CACHE_PREFIX + id);
        setError("此校稿已完成送出 ✅ 如需再次調整，請透過 LINE 與我們聯繫，謝謝您！");
        return;
      }
      // V2.24：雲端沒有鎖定（同仁已刪除🔒檔重新開放）→ 清除本機「已送出」紀錄
      if (safeStorage.get(SUBMITTED_PREFIX + id)) { safeStorage.remove(SUBMITTED_PREFIX + id); setDone(null); }
      const str = JSON.stringify(data);
      lastListStrRef.current = str;
      safeStorage.set(LIST_CACHE_PREFIX + id, JSON.stringify({ t: Date.now(), data }));
      scheduleRecheck(id, data); // V2.23：還在上傳中 → 背景自動補頁
      if (!usedCache) {
        const target = await applyList(data, id, { restoreDraft: true });
        verifyAndRefine(target);
      } else if (str !== cachedStr) {
        await applyList(data, id, { restoreDraft: false });
        refineAlbumRatio();
      }
    } catch (err: any) {
      if (!usedCache) setError(err?.message || "無法載入圖片。請確認您貼上的「資料夾網址」是否正確，且該資料夾已開放檢視權限。");
    } finally {
      setLoading(false);
    }
  };

  const maxSpreads = Math.max(0, albumPhotos.length - 1);
  countRef.current = albumPhotos.length + merchPhotos.length;

  const handlePageChange = (newIndex: number) => {
    if (currentView !== 'album' || newIndex === albumSpreadIndex || flipState) return;
    const direction = newIndex > albumSpreadIndex ? "next" : "prev";
    setFlipState({ direction, from: albumSpreadIndex, to: newIndex, active: false });

    requestAnimationFrame(() => {
      requestAnimationFrame(() => setFlipState(prev => prev ? { ...prev, active: true } : null));
    });
    setTimeout(() => { setAlbumSpreadIndex(newIndex); setFlipState(null); }, 800);
  };

  // 👑 V2.2：整份校稿（相冊 → 周邊）視為一條順序，看到最後一頁才可送出
  const totalItems = albumPhotos.length + merchPhotos.length;
  // V2.24：順序改為「框畫 → 相冊」
  const currentPos = currentView === 'merch' ? merchIndex : merchPhotos.length + albumSpreadIndex;
  // V2.16：改為「還沒看過的頁數」— 可從總覽直接跳頁，但每頁都要看過才能送出
  // V2.20：以照片 ID 判斷是否看過（不受檔案增刪、排序改變影響）
  const allKeys = [...merchPhotos.map(p => p.id), ...albumPhotos.map(p => p.id)];
  const unseenMerch = merchPhotos.filter(p => !visited[p.id]).length;
  const unseenAlbum = albumPhotos.filter(p => !visited[p.id]).length;
  const unseenKeys = allKeys.filter(k => !visited[k]);
  const remainingItems = unseenKeys.length;
  const jumpTo = (view: 'album' | 'merch', idx: number) => {
    if (flipState) return;
    setCurrentView(view);
    if (view === 'album') setAlbumSpreadIndex(idx); else setMerchIndex(idx);
    setShowOverview(false);
  };
  const jumpToFirstUnseen = (only?: 'album' | 'merch') => {
    const mi = merchPhotos.findIndex(p => !visited[p.id]);
    if (mi !== -1 && only !== 'album') { jumpTo('merch', mi); return; }
    const ai = albumPhotos.findIndex(p => !visited[p.id]);
    if (ai !== -1 && only !== 'merch') jumpTo('album', ai);
  };
  // V2.24：未看清單（顯示給客人看還有哪些沒看）
  const shortAlbumLabel = (i: number) => {
    const p = albumPhotos[i]; if (!p) return '';
    if (i === 0 && /封面/.test(p.name)) return '封面';
    if (i === albumPhotos.length - 1 && /封底/.test(p.name)) return '封底';
    const m = p.name.match(/_(\d+)/);
    return m ? `跨頁${parseInt(m[1], 10)}` : `跨頁${i}`;
  };
  const unseenLabels = [
    ...merchPhotos.filter(p => !visited[p.id]).map(p => p.name.replace(/\.[^.]+$/, '')),
    ...albumPhotos.map((p, i) => (visited[p.id] ? '' : shortAlbumLabel(i))).filter(Boolean),
  ];
  // V2.18：畫筆必附文字（同精修）
  const fbText = (id: string) => ((allFeedbacks['album'] || {})[id] || (allFeedbacks['merch'] || {})[id] || '').trim();
  const needsText = (id: string) => !!(drawings[id] && drawings[id].length) && !fbText(id);
  const NEEDS_TEXT_MSG = "✍️ 這頁有畫筆標註，請在下方「修改建議」說明要修改的內容";
  const currentId = () => currentView === 'album' ? albumPhotos[albumSpreadIndex]?.id : merchPhotos[merchIndex]?.id;
  const goNextGlobal = () => {
    const cid = currentId();
    if (cid && needsText(cid)) { showToast(NEEDS_TEXT_MSG); return; }
    // V2.24：框畫最後一張 → 進入相冊第一頁
    if (currentView === 'merch') {
      if (merchIndex < merchPhotos.length - 1) setMerchIndex(merchIndex + 1);
      else if (albumPhotos.length > 0) { setCurrentView('album'); setAlbumSpreadIndex(0); }
    } else if (albumSpreadIndex < maxSpreads) {
      handlePageChange(albumSpreadIndex + 1);
    }
  };
  // V2.24：相冊第一頁再往前 → 回到框畫最後一張
  const goPrevAlbum = () => {
    if (flipState) return;
    if (albumSpreadIndex > 0) handlePageChange(albumSpreadIndex - 1);
    else if (merchPhotos.length > 0) { setCurrentView('merch'); setMerchIndex(merchPhotos.length - 1); }
  };
  useEffect(() => { setDrawMode(false); }, [currentView, albumSpreadIndex, merchIndex]);
  // 目前這頁標記為已看（以照片 ID 記在本機，重新整理不會重算）
  useEffect(() => {
    if (!gatePassed || totalItems === 0) return;
    const p = currentView === 'album' ? albumPhotos[albumSpreadIndex] : merchPhotos[merchIndex];
    if (!p) return;
    setVisited(v => (v[p.id] ? v : { ...v, [p.id]: true }));
  }, [gatePassed, currentView, albumSpreadIndex, merchIndex, totalItems, albumPhotos, merchPhotos]);
  useEffect(() => {
    if (!folderId) return;
    safeStorage.remove(DRAFT_PREFIX + folderId + '_seen'); // 清掉 V2.19 以前以頁序記錄的舊資料
    try { const raw = localStorage.getItem(DRAFT_PREFIX + folderId + SEEN_SUFFIX); if (raw) setVisited(JSON.parse(raw) || {}); } catch { /* ignore */ }
  }, [folderId]);
  useEffect(() => {
    if (!folderId || !Object.keys(visited).length) return;
    safeStorage.set(DRAFT_PREFIX + folderId + SEEN_SUFFIX, JSON.stringify(visited));
  }, [visited, folderId]);

  const goPrevMerch = () => {
    if (merchIndex > 0) setMerchIndex(merchIndex - 1);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (appMode === 'admin' || showFinalUI || !gatePassed || showOverview) return;
      if (document.activeElement?.tagName === "TEXTAREA") return;

      if (currentView === 'album' && albumPhotos.length > 0) {
        if (e.code === "ArrowRight") goNextGlobal();
        if (e.code === "ArrowLeft") goPrevAlbum();
        if (isAlbumRotated && e.code === "ArrowDown") { e.preventDefault(); goNextGlobal(); }
        if (isAlbumRotated && e.code === "ArrowUp") { e.preventDefault(); goPrevAlbum(); }
      } else if (currentView === 'merch' && merchPhotos.length > 0) {
        if (e.code === "ArrowRight") goNextGlobal();
        if (e.code === "ArrowLeft") goPrevMerch();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [appMode, currentView, albumSpreadIndex, maxSpreads, flipState, albumPhotos.length, merchPhotos.length, showFinalUI, gatePassed, isAlbumRotated, merchIndex, showOverview]);

  // 📱 手勢翻頁：一般模式左右滑、旋轉模式上下滑（向上滑 = 下一頁）
  const handleAlbumTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) { touchStartRef.current = null; return; }
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  // V2.15：周邊也可左右滑動換張；全螢幕往下滑離開
  const handleMerchTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || !gatePassed || drawMode) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (fs && dy > 90 && dy > Math.abs(dx) * 1.5) { exitFs(); return; }
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy)) return;
    if (dx < 0) goNextGlobal(); else goPrevMerch();
  };
  const handleAlbumTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || !gatePassed || flipState || drawMode) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (fs && !isAlbumRotated && dy > 90 && dy > Math.abs(dx) * 1.5) { exitFs(); return; }
    const main = isAlbumRotated ? dy : dx;
    const cross = isAlbumRotated ? dx : dy;
    if (Math.abs(main) < 50 || Math.abs(main) < Math.abs(cross)) return;
    if (main < 0) goNextGlobal();
    else goPrevAlbum();
  };

  const handleFeedbackChange = (key: string, value: string) => {
    setAllFeedbacks(prev => ({
      ...prev,
      [currentView]: {
        ...(prev[currentView] || {}),
        [key]: value
      }
    }));
  };

  const triggerSaveIndicator = () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSaveIndicator(true);
    saveTimerRef.current = setTimeout(() => setSaveIndicator(false), 2000);
  };

  const getAlbumIndicatorLabel = (index = albumSpreadIndex) => {
    const p = albumPhotos[index];
    if (!p) return "";
    const n = p.name || "";
    if (index === 0) return checkIsSinglePage(p, 0, albumPhotos.length) ? "Cover 封面" : "Cover 封面與封底";
    if (index === albumPhotos.length - 1 && n.includes("封底")) return "Back Cover 封底";
    const match = n.match(/_(\d+)/);
    return match ? `Spread ${match[1]} 跨頁` : `Spread ${index} 跨頁`;
  };

  const getStageTitle = () => {
    if (currentView === 'album') return getAlbumIndicatorLabel();
    return `📦 ${merchPhotos[merchIndex]?.name.split('.')[0]} (${merchIndex + 1} / ${merchPhotos.length})`;
  };

  // 結構化回饋（依實際頁序），供摘要與雲端備份共用
  const collectFeedbackItems = () => {
    const albumFb = allFeedbacks['album'] || {};
    const merchFb = allFeedbacks['merch'] || {};
    const album = albumPhotos
      .map((p, idx) => ({ type: 'album', id: p.id, name: p.name, label: getAlbumIndicatorLabel(idx), feedback: (albumFb[p.id] || '').trim(), strokes: drawings[p.id] || [], idx }))
      .filter(it => it.feedback || it.strokes.length);
    const merch = merchPhotos
      .map((p, idx) => ({ type: 'merch', id: p.id, name: p.name, label: p.name.split('.')[0], feedback: (merchFb[p.id] || '').trim(), strokes: drawings[p.id] || [], idx }))
      .filter(it => it.feedback || it.strokes.length);
    return { album, merch };
  };

  const generateFeedbackSummary = () => {
    const { album, merch } = collectFeedbackItems();
    let summary = "";
    const mark = (it: { strokes: Stroke[] }) => (it.strokes.length ? '（含畫面標註）' : '');
    if (merch.length) summary += `\n🖼️ 【框畫校稿】：\n` + merch.map(it => `📍 [框畫 - ${it.label}]${mark(it)}：\n   ${it.feedback}\n`).join("");
    if (album.length) summary += `\n📖 【相冊校稿】：\n` + album.map(it => `📍 [相冊 - ${it.label}]${mark(it)}：\n   ${it.feedback}\n`).join("");
    return summary.trim();
  };

  // V2.18：把「照片＋紅筆」合成一張 JPG，放進雲端 PDF 需求單
  const renderAnnotated = async (it: { type: string; id: string; idx: number; strokes: Stroke[] }) => {
    if (!it.strokes.length) return null;
    const p = it.type === 'album' ? albumPhotos[it.idx] : merchPhotos[it.idx];
    if (!p) return null;
    const img = await loadCorsImage(`https://lh3.googleusercontent.com/d/${p.id}=w1600`);
    if (!img || !img.naturalWidth) return null;
    const W = 1600;
    let H: number, draw: (ctx: CanvasRenderingContext2D) => void;
    if (it.type === 'album') {
      const ratio = dynamicAspectRatio || 2;
      H = Math.round(W / ratio);
      const single = checkIsSinglePage(p, it.idx, albumPhotos.length);
      draw = ctx => {
        if (!single) ctx.drawImage(img, 0, 0, W, H);
        else if (it.idx === 0) ctx.drawImage(img, W / 2, 0, W / 2, H);
        else ctx.drawImage(img, 0, 0, W / 2, H);
      };
    } else {
      const tr = getMerchTrim(p);
      const box = tr && !tr.silk ? tr.box : { sx: 0, sy: 0, sw: 1, sh: 1 };
      const iw = img.naturalWidth, ih = img.naturalHeight;
      H = Math.round(W * (ih * box.sh) / (iw * box.sw));
      draw = ctx => ctx.drawImage(img, iw * box.sx, ih * box.sy, iw * box.sw, ih * box.sh, 0, 0, W, H);
    }
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d'); if (!ctx) return null;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    draw(ctx);
    ctx.strokeStyle = PEN_COLOR; ctx.lineWidth = penWidth(W); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    it.strokes.forEach(st => { ctx.beginPath(); st.points.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x * W, pt.y * H) : ctx.lineTo(pt.x * W, pt.y * H))); ctx.stroke(); });
    try { return { image: c.toDataURL('image/jpeg', 0.82), w: W, h: H }; } catch { return null; }
  };

  // 📊 V2.20：送出時附上的追蹤數據
  const buildMetrics = (annotFail: number) => {
    const m = metricsRef.current;
    const waitMs = m.gateMs !== undefined && m.firstImgMs !== undefined ? Math.max(0, m.firstImgMs - m.gateMs) : undefined;
    return {
      ...detectEnv(),
      listMs: m.listMs, firstImgMs: m.firstImgMs, gateMs: m.gateMs, waitMs,
      sessionMs: nowMs(),
      sinceFirstMs: m.firstOpenAt ? Date.now() - m.firstOpenAt : undefined,
      opens: m.opens, cacheHit: !!m.cacheHit, annotFail, ratioFixed: !!m.ratioFixed,
    };
  };

  // ☁️ V2.20：第二段 — 通知雲端在背景產生 PDF 需求單（客人已經跳去 LINE 也會繼續完成）
  const requestPdf = (ref: string, status: string) => {
    const body = JSON.stringify({ action: 'pdf', folderId, ref, status });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(API_URL, new Blob([body], { type: 'text/plain;charset=utf-8' }))) return;
    } catch { /* fallback */ }
    try { fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, keepalive: true }).catch(() => { /* ignore */ }); } catch { /* ignore */ }
  };

  // ☁️ 雲端備份：存到該案資料夾內「校稿回覆」（JSON＋TXT＋標註圖）、寫總表並自動鎖定連結；PDF 改背景產生
  const backupToCloud = async (type: "approve" | "feedback", ref: string, summary: string, beacon = false) => {
    const fb = collectFeedbackItems();
    let annotFail = 0;
    const withImg = async (list: typeof fb.album) => Promise.all(list.map(async it => {
      const a = beacon ? null : await renderAnnotated(it);
      if (!beacon && it.strokes.length && !a) annotFail++;
      const { idx, ...rest } = it;
      return { ...rest, strokeCount: it.strokes.length, ...(a || {}) };
    }));
    const album = await withImg(fb.album), merch = await withImg(fb.merch);
    const status = type === 'approve' ? 'approved' : 'feedback';
    const payload = {
      action: 'submit',
      asyncPdf: true,          // V2.20：PDF 改由第二段背景產生（舊版 Apps Script 會忽略此欄、照舊當場產生）
      appVersion: APP_VERSION,
      brand: BR.label,
      folderId,
      caseName: albumName,
      ref,
      status,
      submittedAt: new Date().toISOString(),
      totalAlbum: albumPhotos.length,
      totalMerch: merchPhotos.length,
      items: [...merch, ...album],
      summary,
      metrics: buildMetrics(annotFail),
      userAgent: navigator.userAgent,
    };
    // 無修改：用 sendBeacon 背景送出（不等待，立即開 LINE）
    // V2.24：一律等雲端回覆（最多 8 秒），才能得知「是否已經送出過」→ 確保只有一次校稿機會
    void beacon;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), BACKUP_WAIT_MS);
    let ok = false, locked = false;
    try {
      // text/plain 可避免 CORS 預檢，Apps Script 照常收到 JSON
      const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload), signal: ctrl.signal });
      const json = JSON.parse(await res.text());
      ok = !!json.ok;
      locked = !!json.locked;
    } catch (err) {
      console.warn("Cloud backup failed", err);
    } finally {
      clearTimeout(timer);
    }
    // 有修改項目 → 不論第一段是否在 8 秒內回應，都請雲端產生 PDF（雲端會等第一段寫完才做）
    if (payload.items.length && !locked) requestPdf(ref, status);
    return { ok, locked };
  };

  // 👑 LINE 串接：先複製 → 同步雲端（最多等 8 秒）→ 跳轉 LINE
  // V2.18：送出前檢查「有畫筆、沒文字」的頁面
  const handleFinishClick = async () => {
    // V2.23：清單可能還在上傳中 → 送出前再向雲端確認一次，有新頁就先讓客人看完
    if (listUnstableRef.current && folderId) {
      const r = await refreshList(folderId);
      if (r) listUnstableRef.current = isListUnstable(r.data);
      if (r && r.added > 0) return;
    }
    const mi = merchPhotos.findIndex(p => needsText(p.id));
    if (mi !== -1) { jumpTo('merch', mi); showToast(`「${merchPhotos[mi].name.split('.')[0]}」有畫筆標註，請補上文字說明後再送出`); return; }
    const ai = albumPhotos.findIndex(p => needsText(p.id));
    if (ai !== -1) { jumpTo('album', ai); showToast(`「${getAlbumIndicatorLabel(ai)}」有畫筆標註，請補上文字說明後再送出`); return; }
    // V2.24：保險 — 還有沒看的頁就不能送出
    if (remainingItems > 0) { jumpToFirstUnseen(); showToast(`還有 ${remainingItems} 頁未看：${unseenLabels.slice(0, 4).join('、')}${unseenLabels.length > 4 ? ' 等' : ''}`); return; }
    setShowFinalUI(true);
  };

  const handleSendToLine = async (type: "approve" | "feedback") => {
    if (sendingStatus || done) return; // 防止重複點擊；V2.24：送出過就不能再送

    // V2.2：同一次送出重按時沿用同一編號，雲端端會自動略過重複資料
    const prev = submitRefRef.current;
    const ref = prev && prev.type === type ? prev.ref : makeRef();
    submitRefRef.current = { type, ref };
    const summary = generateFeedbackSummary();
    let textToSend = "";
    if (type === "approve") {
      textToSend = `【${BR.display} 校稿確認】\n案號：${albumName}\n需求單編號：${ref}\n狀態：✅ 所有項目皆確認無誤，請安排印務製作，謝謝！`;
    } else {
      if (!summary) { alert("您尚未填寫任何修改需求喔！"); return; }
      textToSend = `【${BR.display} 校稿調整需求】\n案號：${albumName}\n需求單編號：${ref}\n狀態：⚠️ 希望微調內容\n\n📌 調整說明：\n${summary}`;
    }

    setSendingStatus(type);

    // 第一重：複製完整內容（必須在任何 await 網路請求之前，iOS 才允許）
    await copyText(textToSend);

    // 第二重：雲端備份並鎖定（V2.24：有無修改都等雲端回覆，確認是第一次送出）
    setIsSyncing(true);
    const { ok: synced, locked } = await backupToCloud(type, ref, summary, false);
    setIsSyncing(false);
    if (locked) {
      // 這個校稿先前已經送出過（例如另一台裝置）→ 不再開 LINE，避免重複訊息
      setShowFinalUI(false);
      setDone({ ref: '', locked: true, text: textToSend });
      return;
    }
    if (synced) safeStorage.remove(DRAFT_PREFIX + folderId);
    safeStorage.set(SUBMITTED_PREFIX + folderId, JSON.stringify({ ref, at: Date.now() }));

    // 第三重：LINE 預填文字過長時截斷，避免網址過長無法開啟
    let lineText = textToSend;
    if (type === "feedback" && summary.length > LINE_SUMMARY_LIMIT) {
      lineText = textToSend.slice(0, textToSend.length - summary.length) + summary.slice(0, LINE_SUMMARY_LIMIT) +
        `…\n\n（內容較長，完整需求已${synced ? "同步至雲端並" : ""}複製，請直接貼上）`;
    }
    const lineUrl = `https://line.me/R/oaMessage/${encodeURIComponent(BR.lineId)}/?${encodeURIComponent(lineText)}`;
    // V2.24：送出後立刻換成「已完成」畫面，不再出現送出按鈕（避免客人重按造成 LINE 兩則訊息）
    setShowFinalUI(false);
    setDone({ ref, locked: false, text: textToSend });
    window.location.href = lineUrl;
  };

  if (appMode === 'admin') {
    return (
      <React.Fragment>
        <style>{GLOBAL_STYLES}</style>
        <div className="admin-viewport">
          <div className="admin-box">
            <h1 className="brand-logo-text">辰妍國際</h1>
            <p className="brand-subtitle">ALBUM PROOFING SYSTEM</p>

            <form onSubmit={handleGenerateLink}>
              {/* V2.22：品牌選擇（決定客人送出後開啟哪個 LINE 官方帳號） */}
              <div className="input-group">
                <label className="input-label">① 選擇品牌：</label>
                <div className="brand-pick">
                  {(Object.keys(BRANDS) as BrandKey[]).map(k => (
                    <button key={k} type="button" className={`brand-pick-btn ${adminBrand === k ? 'on' : ''}`}
                      onClick={() => { setAdminBrand(k); setGeneratedLink(""); setLinkError(""); }}>
                      <b>{BRANDS[k].label}</b><span>LINE {BRANDS[k].lineId}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="input-group">
                <label className="input-label">② 貼上「04 設計部」資料夾的連結：</label>
                <input
                  className="drive-input"
                  value={folderLink}
                  onChange={e => { setFolderLink(e.target.value); setLinkError(""); }}
                  placeholder="https://drive.google.com/drive/folders/..."
                />
                <div className="link-help">
                  📁 客戶名稱 › <b className="link-help-target">04 設計部</b>　← 複製這個資料夾的網址
                </div>
                {linkError && <div className="link-error">⚠️ {linkError}</div>}
              </div>

              <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                <button className="btn-generate" type="submit" disabled={!folderLink.trim() || !adminBrand} style={{ margin: 0, flex: 3 }}>
                  產生專屬校稿連結
                </button>
                <button className="btn-reset" type="button" onClick={handleResetForm} disabled={!folderLink && !generatedLink && !adminBrand} style={{ flex: 1 }}>
                  🧹 清除
                </button>
              </div>
            </form>

            {generatedLink && (
              <div className="result-box" ref={resultRef}>
                <p style={{ color: '#888', fontSize: '0.85rem', marginBottom: '10px' }}>給客人的專屬直連網址（{adminBrand ? `${BRANDS[adminBrand].label}・送出後開啟 LINE ${BRANDS[adminBrand].lineId}` : ''}）：</p>
                <div className="client-link-text">{generatedLink}</div>
                {/* V2.23：傳給客人前的資料夾檢查 */}
                {check && (() => {
                  const warn = !check.loading && !check.error && !check.locked && ((check.gaps && check.gaps.length > 0) || (check.pending || 0) > 0 || (check.album || 0) + (check.merch || 0) === 0);
                  return (
                    <div className={`check-box ${check.loading ? '' : (check.error || check.locked || warn) ? 'warn' : 'ok'}`}>
                      {check.loading ? (
                        <>
                          <div>🔍 正在檢查資料夾內容…（已等待 {Math.max(0, Math.round((Date.now() - (check.startedAt || Date.now())) / 1000))} 秒，通常 2–6 秒）</div>
                          {check.album !== undefined && <div className="check-prev">上次結果：相冊 {check.album} 頁、框畫 {check.merch} 件</div>}
                        </>
                      ) : check.error ? `⚠️ ${check.error}` : check.locked ? '🔒 此案已被客人送出並鎖定；需重新校稿請先刪除資料夾內的🔒檔案' : (
                        <>
                          <div><b>{check.name || '（讀取案號中）'}</b>：相冊 {check.album} 頁、框畫 {check.merch} 件</div>
                          {check.gaps && check.gaps.length > 0 && <div>⚠️ 跨頁缺號：第 {check.gaps.join('、')} 頁</div>}
                          {(check.pending || 0) > 0 && <div>⏳ 有 {check.pending} 個檔案剛上傳或 Google 還在處理{check.newestMin !== undefined ? `（最新一張 ${check.newestMin} 分鐘前）` : ''}，建議 2–3 分鐘後按「重新檢查」</div>}
                          {(check.album || 0) + (check.merch || 0) === 0 && <div>⚠️ 資料夾內沒有可校稿的圖片</div>}
                          {!warn && <div>✅ 頁數完整、上傳完成，可以傳給客人</div>}
                          {check.tookSec !== undefined && <div className="check-prev">（檢查耗時 {check.tookSec} 秒）</div>}
                        </>
                      )}
                      {!check.loading && <button type="button" className="check-again" onClick={() => runCheck(extractIdFromLink(folderLink))}>🔄 重新檢查</button>}
                    </div>
                  );
                })()}
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button className="btn-copy" onClick={copyGeneratedLink}>
                    {isCopied ? "✓ 已複製連結" : "📋 複製給客人"}
                  </button>
                  <a href={generatedLink} target="_blank" rel="noopener noreferrer" className="btn-preview">
                    👁️ 預覽畫面
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </React.Fragment>
    );
  }

  // ⚡ V2.19：須知視窗在載入期間就先顯示（客人閱讀的同時，背景載入相冊）
  const renderGate = () => (
        <div className="modal-overlay">
          <div className="final-modal-box">
            <h2 className="brand-title">Copyright Notice<br/>著作權聲明</h2>

            <div className="legal-content-wrapper">
              <div className="legal-item">
                <span className="legal-icon">📌</span>
                <span className="legal-text">本系統顯示之畫面即為定稿印刷排版，請仔細確認照片位置與裁切範圍。</span>
              </div>
              <div className="legal-item">
                <span className="legal-icon">🖨️</span>
                <span className="legal-text">確認無誤並定稿後，將由印務工坊直接進入實體輸出製作，無法再行修改。</span>
              </div>
              <div className="legal-item">
                <span className="legal-icon">📖</span>
                <span className="legal-text">相冊畫面中央之深色陰影為模擬實體相冊翻閱之 3D 視覺效果，實際印刷成品為全景無縫平翻，不會產生此陰影，請您安心校稿。</span>
              </div>
              <div className="legal-item">
                <span className="legal-icon">🔒</span>
                <span className="legal-text">此為專屬機密校稿連結，為保障您的隱私，請妥善保管，勿將網址發布或分享至公開社群平台。</span>
              </div>
              <div className="legal-item">
                <span className="legal-icon">🧭</span>
                <span className="legal-text"><strong>【校稿順序】</strong>若有框畫商品，會先顯示框畫，再顯示相冊。框畫與相冊每一頁都看過後，才能完成送出；畫面下方會列出尚未看過的頁面。</span>
              </div>
              <div className="legal-item">
                <span className="legal-icon">📑</span>
                <span className="legal-text"><strong>【快速翻頁】</strong>點選畫面下方「全部頁面」，可一次看到所有頁面縮圖，點一下即可跳到該頁，不必一頁一頁翻。</span>
              </div>
              <div className="legal-item">
                <span className="legal-icon">💻</span>
                <span className="legal-text"><strong>【最佳瀏覽建議】</strong>為確保您的審稿權益與成品準確性，建議您使用桌上型電腦、筆記型電腦或平板開啟此連結。手機等微型螢幕可能因畫面縮放導致排版壓縮、細節顯示不全，進而影響您的校稿判斷。</span>
              </div>
            </div>

            <button className="btn-agree" onClick={() => { if (metricsRef.current.gateMs === undefined) metricsRef.current.gateMs = nowMs(); setGatePassed(true); }}>I Agree / 我同意並開始校稿</button>
          </div>
        </div>
  );

  // ✅ V2.24：完成畫面（送出後／已送出過），不再提供任何送出按鈕
  if (done) {
    return (
      <React.Fragment>
        <style>{GLOBAL_STYLES}</style>
        <div className="admin-viewport">
          <div className="admin-box done-box">
            <h1 className="brand-logo-text" style={{ fontSize: '2rem' }}>{BR.display}</h1>
            <div className="done-icon">✅</div>
            <h2 className="done-title">{done.locked && !done.text ? '此校稿已完成送出' : done.locked ? '此校稿先前已送出過' : '校稿已送出，謝謝您！'}</h2>
            {done.ref && <p className="done-ref">需求單編號：{done.ref}</p>}
            <p className="done-desc">
              {done.locked
                ? '每份校稿只能送出一次，此連結已關閉。如需再次調整，請透過 LINE 與我們聯繫。'
                : `正在為您開啟 LINE（${BR.lineId}）。若 LINE 沒有自動開啟，訊息已為您複製，請直接到 LINE 官方帳號貼上傳送。`}
            </p>
            {!done.locked && <p className="done-note">此連結已關閉，無法再次送出；如需再次調整，請透過 LINE 與我們聯繫。</p>}
          </div>
        </div>
      </React.Fragment>
    );
  }

  if (loading || error || dynamicAspectRatio === null || (albumPhotos.length === 0 && merchPhotos.length === 0)) {
    return (
      <React.Fragment>
        <style>{GLOBAL_STYLES}</style>
        <div className="admin-viewport">
          <div className="admin-box" style={{ padding: '60px', boxShadow: 'none', border: 'none', background: 'transparent' }}>
            <h1 className="brand-logo-text" style={{ fontSize: '2rem' }}>{BR.display}</h1>
            {!error && <div className="load-spinner" />}
            <p style={{ color: '#888', marginTop: '20px' }}>{error ? error : "正在為您精準載入相冊，請稍候..."}</p>
          </div>
        </div>
        {!error && !gatePassed && renderGate()}
      </React.Fragment>
    );
  }

  let baseLeftIndex = albumSpreadIndex;
  let baseRightIndex = albumSpreadIndex;
  if (flipState) {
    baseLeftIndex = flipState.direction === "next" ? flipState.from : flipState.to;
    baseRightIndex = flipState.direction === "next" ? flipState.to : flipState.from;
  }

  // V2.24：裁切線以 mm 換算（300 DPI）；取不到可靠尺寸時退回舊版百分比（依 mm 等比例放大）
  const albumCropMm = albumCropMmFor(albumPhotos.map(p => p.name).join("|") + "|" + albumName);
  let ALBUM_CROP_Y = `${1.5 * albumCropMm / ALBUM_CROP_DEFAULT_MM}%`;
  let ALBUM_CROP_X = `${0.75 * albumCropMm / ALBUM_CROP_DEFAULT_MM}%`;
  {
    const pr = probeRef.current;
    const pp = pr ? albumPhotos.find(p => p.id === pr.id) : undefined;
    if (pp && pp.h && !metricsRef.current.ratioFixed) {
      const hMm = (pp.h / MERCH_DPI) * 25.4;          // 跨頁（或單頁）實際高度 mm
      const fy = albumCropMm / hMm;                   // 佔高度比例
      const fx = fy / (dynamicAspectRatio || 2);      // 佔整個書本寬度比例
      if (fy > 0.003 && fy < 0.08) { ALBUM_CROP_Y = `${fy * 100}%`; ALBUM_CROP_X = `${fx * 100}%`; }
    }
  }
  const MERCH_CROP_PERCENT = "1.5%";

  const isCurrentViewSingle = checkIsSinglePage(albumPhotos[albumSpreadIndex], albumSpreadIndex, albumPhotos.length);
  const albumCropLineStyleInside = isCurrentViewSingle
    ? (albumSpreadIndex === 0
        ? { top: ALBUM_CROP_Y, bottom: ALBUM_CROP_Y, left: `calc(50% + ${ALBUM_CROP_X})`, right: ALBUM_CROP_X }
        : { top: ALBUM_CROP_Y, bottom: ALBUM_CROP_Y, left: ALBUM_CROP_X, right: `calc(50% + ${ALBUM_CROP_X})` })
    : { top: ALBUM_CROP_Y, bottom: ALBUM_CROP_Y, left: ALBUM_CROP_X, right: ALBUM_CROP_X };
  // V2.2：外圍模式 → 虛線貼在作品外 CROP_OUT 處，不覆蓋畫面
  const albumCropLineStyleOutside = isCurrentViewSingle
    ? (albumSpreadIndex === 0
        ? { top: CROP_OUT, bottom: CROP_OUT, left: `calc(50% + ${CROP_OUT})`, right: CROP_OUT }
        : { top: CROP_OUT, bottom: CROP_OUT, left: CROP_OUT, right: `calc(50% + ${CROP_OUT})` })
    : { top: CROP_OUT, bottom: CROP_OUT, left: CROP_OUT, right: CROP_OUT };
  const albumCropLineStyle = ALBUM_CROP_LINE_OUTSIDE ? albumCropLineStyleOutside : albumCropLineStyleInside;

  let containerTransform = "translateX(0%)";
  if (currentView === 'album') {
    if (albumSpreadIndex === 0 && checkIsSinglePage(albumPhotos[0], 0, albumPhotos.length)) {
      containerTransform = "translateX(-25%)";
    } else if (albumSpreadIndex === maxSpreads && checkIsSinglePage(albumPhotos[maxSpreads], maxSpreads, albumPhotos.length)) {
      containerTransform = "translateX(25%)";
    }
  }

  const isCoverView = albumSpreadIndex === 0 && isCurrentViewSingle && !flipState;
  const isBackCoverView = albumSpreadIndex === maxSpreads && isCurrentViewSingle && !flipState;
  const containerClasses = `album-book-container ${isCoverView ? 'is-front-cover' : ''} ${isBackCoverView ? 'is-back-cover' : ''}`;

  const renderPageInner = (photo: Photo | null, pageIdx: number, side: "left" | "right") => {
    if (!photo) return <div className="blank-page">Blank Page 留白</div>;
    const isSingle = checkIsSinglePage(photo, pageIdx, albumPhotos.length);

    if (isSingle) {
      if (pageIdx === 0) {
        if (side === "left") return null;
        return (
          <>
            <div style={{
              width: "100%", height: "100%", backgroundColor: "#fff",
              backgroundImage: photo.low ? `url("${photo.url}"), url("${photo.low}")` : `url("${photo.url}")`,
              backgroundSize: "contain", // V2.21：單頁封面／封底保持自己的比例，不拉伸
              backgroundPosition: "center",
              backgroundRepeat: "no-repeat"
            }} />
          </>
        );
      } else {
        if (side === "right") return null;
        return (
          <>
            <div className="shadow-right-edge" />
            <div style={{
              width: "100%", height: "100%", backgroundColor: "#fff",
              backgroundImage: photo.low ? `url("${photo.url}"), url("${photo.low}")` : `url("${photo.url}")`,
              backgroundSize: "contain", // V2.21：單頁封面／封底保持自己的比例，不拉伸
              backgroundPosition: "center",
              backgroundRepeat: "no-repeat"
            }} />
          </>
        );
      }
    }

    return (
      <>
        {pageIdx !== 0 && side === "left" && <div className="shadow-right-edge" />}
        {pageIdx !== 0 && side === "right" && <div className="shadow-left-edge" />}
        <div style={{ width: "100%", height: "100%", backgroundColor: "#fff", backgroundImage: photo.low ? `url("${photo.url}"), url("${photo.low}")` : `url("${photo.url}")`, backgroundSize: "200% 100%", backgroundPosition: side === "left" ? "left center" : "right center", backgroundRepeat: "no-repeat" }} />
      </>
    );
  };

  // ⛶ 全螢幕：Android／電腦用瀏覽器全螢幕；iPhone 不支援則以滿版黑底呈現（效果相同）
  const closeFs = () => {
    setFs(false);
    try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {}); } catch { /* ignore */ }
  };
  const enterFs = () => {
    setDrawMode(false);
    setFs(true);
    setFsUi(true);
    try { const el: any = document.documentElement; if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); } catch { /* ignore */ }
    // 手機「返回」→ 只關閉全螢幕，不會離開網頁
    try { window.history.pushState({ afs: 1 }, ''); } catch { /* ignore */ }
  };
  const exitFs = () => {
    try { if (window.history.state && window.history.state.afs) { window.history.back(); return; } } catch { /* ignore */ }
    closeFs();
  };
  const fsButton = (
    <button className="crop-toggle-btn-inline" onClick={enterFs} title="全螢幕看作品">⛶ 全螢幕</button>
  );

  // ✍️ 畫筆工具列（相冊、框畫共用）
  const addStroke = (id: string) => (st: Stroke) => setDrawings(d => ({ ...d, [id]: [...(d[id] || []), st] }));
  const renderDrawTools = (id?: string) => {
    if (!id) return null;
    const has = !!(drawings[id] && drawings[id].length);
    return (
      <>
        <button
          className={`crop-toggle-btn-inline draw-btn ${drawMode ? 'on' : ''}`}
          onClick={() => { if (!drawMode) { setIsAlbumRotated(false); showToast("✍️ 直接在畫面上圈出要修改的地方，畫完請在下方寫說明"); } setDrawMode(m => !m); }}
          title="在畫面上用紅筆圈出要修改的位置"
        >
          {drawMode ? '✋ 完成標註' : '✍️ 畫筆標註'}
        </button>
        {(drawMode || has) && (
          <>
            <button className="crop-toggle-btn-inline icon-btn" disabled={!has} onClick={() => setDrawings(d => ({ ...d, [id]: (d[id] || []).slice(0, -1) }))} title="復原上一筆">↩️</button>
            <button className="crop-toggle-btn-inline icon-btn" disabled={!has} onClick={() => setDrawings(d => ({ ...d, [id]: [] }))} title="清除這頁標註">🗑️</button>
          </>
        )}
      </>
    );
  };

  const renderAlbumTools = () => gatePassed ? (
    <div className="album-tool-row">
      {renderDrawTools(albumPhotos[albumSpreadIndex]?.id)}
      {fsButton}
      <button
        className="crop-toggle-btn-inline"
        style={isAlbumRotated ? { background: '#187880', color: '#fff' } : undefined}
        onClick={() => { setDrawMode(false); setIsAlbumRotated(r => !r); }}
        title="手機直拿時可旋轉放大跨頁，改為上下滑動翻頁"
      >
        {isAlbumRotated ? '↩️ 恢復原方向' : '🔄 旋轉相冊'}
      </button>
      <button
        className={`crop-toggle-btn-inline ${showAlbumCropLines ? 'active' : ''}`}
        onClick={() => setShowAlbumCropLines(!showAlbumCropLines)}
        title="同時顯示／隱藏裁切線與中央翻折線"
      >
        {showAlbumCropLines ? '👁️ 隱藏裁切線' : '✂️ 顯示裁切線'}
      </button>
    </div>
  ) : null;

  // V2.3：計算周邊商品的內縮顯示（回傳 null = 照原樣顯示）
  const getMerchTrim = (p: Photo) => {
    const dims = p.w && p.h ? { w: p.w, h: p.h } : merchDims[p.id];
    if (!dims) return null;
    const px = (mm: number) => (mm / 25.4) * MERCH_DPI;
    const pct = (v: number) => `${v * 100}%`;
    // V2.14：換照框 → 整張照原樣顯示，左右兩半各一個裁切框，各自往內 SWAP_FRAME_CROP_MM
    if (MERCH_SWAP_FRAME.test(normalizeMerchName(p.name || ""))) {
      const cx = px(SWAP_FRAME_CROP_MM) / dims.w, cy = px(SWAP_FRAME_CROP_MM) / dims.h;
      if (cx >= 0.2 || cy >= 0.4) return null;
      return {
        ruleName: "換照框", silk: true as const,
        crops: [
          { top: pct(cy), bottom: pct(cy), left: pct(cx), right: pct(0.5 + cx) },   // 左框
          { top: pct(cy), bottom: pct(cy), left: pct(0.5 + cx), right: pct(cx) },   // 右框
        ],
      };
    }
    // V2.11：蠶絲膜（任何尺寸）→ 整張照原樣顯示，裁切虛線一律在圖檔邊緣往內 SILK_CROP_MM
    if (MERCH_SILK.test(normalizeMerchName(p.name || ""))) {
      const cx = px(SILK_CROP_MM) / dims.w, cy = px(SILK_CROP_MM) / dims.h;
      if (cx >= 0.4 || cy >= 0.4) return null;
      return { ruleName: "蠶絲膜", silk: true as const, crops: [{ top: pct(cy), bottom: pct(cy), left: pct(cx), right: pct(cx) }] };
    }
    const rule = getMerchTrimRule(p.name || "", dims);
    if (!rule) return null;
    const t = rule.trimMm, c = rule.cropMm;
    const fl = px(t.left) / dims.w, fr = px(t.right) / dims.w;
    const ft = px(t.top) / dims.h, fb = px(t.bottom) / dims.h;
    const keepW = 1 - fl - fr, keepH = 1 - ft - fb;
    if (keepW <= 0.2 || keepH <= 0.2) return null; // 尺寸異常時不裁，避免畫面錯亂
    const shownW = dims.w * keepW, shownH = dims.h * keepH;
    return {
      ruleName: rule.name,
      silk: false as const,
      box: { sx: fl, sy: ft, sw: keepW, sh: keepH },
      ratio: shownW / shownH,
      bgSize: `${100 / keepW}% ${100 / keepH}%`,
      bgPos: `${fl + fr > 0 ? (fl / (fl + fr)) * 100 : 50}% ${ft + fb > 0 ? (ft / (ft + fb)) * 100 : 50}%`,
      // 裁切虛線：在顯示範圍內再往內 cropMm
      crop: { top: pct(px(c) / shownH), bottom: pct(px(c) / shownH), left: pct(px(c) / shownW), right: pct(px(c) / shownW) },
    };
  };

  const currentAlbumPhoto = albumPhotos[albumSpreadIndex];

  return (
    <React.Fragment>
      <style>{GLOBAL_STYLES}</style>
      <div className={`app-grid-shell ${fs ? 'fs-mode' : ''} ${fs && !fsUi ? 'fs-ui-hidden' : ''}`} ref={albumRef} tabIndex={0} style={{ outline: 'none' }}
        onClick={(e) => { if (fs && !(e.target as HTMLElement).closest('button')) setFsUi(v => !v); }}>
        {fs && (
          <>
            <button className="fs-close" onClick={exitFs} aria-label="結束全螢幕">✕</button>
            <div className="fs-bottom">
              {currentView === 'album' && (
                <button className="fs-chip" onClick={() => setIsAlbumRotated(r => !r)}>{isAlbumRotated ? '↩️ 恢復原方向' : '🔄 旋轉相冊'}</button>
              )}
              <button className="fs-chip" onClick={() => currentView === 'album' ? setShowAlbumCropLines(v => !v) : setShowMerchCropLines(v => !v)}>
                {(currentView === 'album' ? showAlbumCropLines : showMerchCropLines) ? '👁️ 隱藏裁切線' : '✂️ 顯示裁切線'}
              </button>
              <button className="fs-chip" onClick={openOverview}>📑 全部頁面</button>
              <button className="fs-chip" onClick={exitFs}>✕ 結束全螢幕</button>
            </div>
          </>
        )}

        <header className="header-bar">
          <div className="brand-logo-text-small">{BR.display}</div>
          {/* V2.18：電腦版「全部頁面」移到左上、分頁前 */}
          <button className="tab-btn overview-head-btn" onClick={openOverview}>📑 全部頁面</button>

          {merchPhotos.length > 0 && albumPhotos.length > 0 && (
            <div className="view-tabs">
              {/* V2.24：框畫在前；紅點＝該分頁還沒看的數量 */}
              <button
                className={`tab-btn ${currentView === 'merch' ? 'active' : ''} ${currentView !== 'merch' && unseenMerch > 0 ? 'tab-attention' : ''}`}
                onClick={() => setCurrentView('merch')}
              >
                <span>① 🖼️ 框畫校稿</span>
                {unseenMerch > 0 && <span className="more-badge">{unseenMerch}</span>}
              </button>
              <button
                className={`tab-btn ${currentView === 'album' ? 'active' : ''} ${currentView !== 'album' && unseenAlbum > 0 ? 'tab-attention' : ''}`}
                onClick={() => setCurrentView('album')}
              >
                <span>② 📖 相冊校稿</span>
                {unseenAlbum > 0 && <span className="more-badge">{unseenAlbum}</span>}
              </button>
            </div>
          )}

          <div className="header-actions">
            {/* V2：離開後不清除網址（客人重整即可回來，草稿仍在），也不會卡在「載入中」 */}
            <button className="logout-btn" onClick={() => { setAlbumPhotos([]); setMerchPhotos([]); setGatePassed(false); setShowFinalUI(false); setError("您已離開校稿頁面，填寫內容已暫存於此裝置，重新整理即可繼續。"); }}>離開</button>
          </div>
        </header>

        {/* V2.24：提醒另一區還有沒看的內容（點一下直接前往） */}
        {gatePassed && albumPhotos.length > 0 && merchPhotos.length > 0 && currentView === 'merch' && unseenAlbum > 0 && (
          <div className="merch-hint" onClick={() => jumpToFirstUnseen('album')}>
            <span>📖 框畫看完後，請繼續校稿相冊（還有 {unseenAlbum} 頁未看）›</span>
          </div>
        )}
        {gatePassed && albumPhotos.length > 0 && merchPhotos.length > 0 && currentView === 'album' && unseenMerch > 0 && (
          <div className="merch-hint" onClick={() => jumpToFirstUnseen('merch')}>
            <span>🖼️ 還有 {unseenMerch} 件框畫商品未看，點此前往 ›</span>
          </div>
        )}

        {currentView === 'album' && albumPhotos.length > 0 && (() => {
          // V2.1：旋轉時書本寬度 W 變成螢幕上的高度
          const ratio = dynamicAspectRatio || 2;
          const rotatedW = fs ? `min(84vh, ${(94 * ratio).toFixed(2)}vw)` : `min(66vh, ${(88 * ratio).toFixed(2)}vw)`;
          const goPrev = goPrevAlbum;
          const goNext = goNextGlobal;
          const bookInner = (
            <>
                <div className={`album-page-base base-left ${baseLeftIndex === 0 ? "is-cover" : ""}`} style={{ visibility: albumPhotos[baseLeftIndex] ? "visible" : "hidden" }}>
                  {renderPageInner(albumPhotos[baseLeftIndex], baseLeftIndex, "left")}
                </div>

                <div className={`album-page-base base-right ${baseRightIndex === 0 ? "is-cover" : ""}`} style={{ visibility: albumPhotos[baseRightIndex] ? "visible" : "hidden" }}>
                  {renderPageInner(albumPhotos[baseRightIndex], baseRightIndex, "right")}
                </div>

                {flipState && (
                  <div className={`album-flipper flipping-${flipState.direction} ${flipState.active ? "active" : ""}`}>
                    <div className={`flipper-face flipper-front ${(flipState.direction === "next" ? flipState.from : flipState.to) === 0 ? "is-cover" : ""}`}>
                      {renderPageInner(albumPhotos[flipState.from], flipState.from, flipState.direction === "next" ? "right" : "left")}
                    </div>
                    <div className={`flipper-face flipper-back ${(flipState.direction === "prev" ? flipState.from : flipState.to) === 0 ? "is-cover" : ""}`}>
                      {renderPageInner(albumPhotos[flipState.to], flipState.to, flipState.direction === "next" ? "left" : "right")}
                    </div>
                  </div>
                )}

                {!flipState && gatePassed && albumPhotos[albumSpreadIndex] && (
                  <DrawLayer
                    key={albumPhotos[albumSpreadIndex].id}
                    strokes={drawings[albumPhotos[albumSpreadIndex].id] || []}
                    active={drawMode && !isAlbumRotated}
                    onAdd={addStroke(albumPhotos[albumSpreadIndex].id)}
                  />
                )}
                {/* V2.8：中央翻折線（僅提示翻折位置，印刷不會出現） */}
                {gatePassed && showAlbumCropLines && !flipState && !isCurrentViewSingle && (
                  <>
                    <div className="fold-line" />
                    <div className="fold-label">翻折中線及陰影印刷不會出現</div>
                  </>
                )}
                {gatePassed && showAlbumCropLines && (
                  <>
                    {/* V2.5：虛線維持原版內縮位置；標籤改新版「✂️ 裁切線」並放在作品外，不遮擋畫面 */}
                    <div className="crop-line-overlay outside" style={albumCropLineStyle} />
                    <div style={{ position: 'absolute', top: '-22px', right: isCurrentViewSingle && albumSpreadIndex !== 0 ? '50%' : '0', zIndex: 500, pointerEvents: 'none' }}>
                      <span className="crop-warning-text">✂️ 裁切線</span>
                    </div>
                  </>
                )}
            </>
          );
          return (
          <main className="stage-center-area">
            <div className="stage-top-indicator" title={getStageTitle()}>
              {getStageTitle()}
            </div>

            <button
              className={`nav-btn-floating ${isAlbumRotated ? 'nav-up' : 'nav-left'}`}
              onClick={goPrev}
              disabled={(albumSpreadIndex === 0 && merchPhotos.length === 0) || !!flipState}
            >
              {isAlbumRotated ? <span style={{ display: 'inline-block', transform: 'rotate(90deg)' }}>&#10094;</span> : <>&#10094;</>}
            </button>

            {isAlbumRotated ? (
              <div className="album-layout-wrapper" style={{ width: `calc(${rotatedW} / ${ratio})`, maxWidth: 'none', alignItems: 'center' }}>
                <div className="album-rotate-stage" style={{ height: rotatedW }} onTouchStart={handleAlbumTouchStart} onTouchEnd={handleAlbumTouchEnd}>
                  <div
                    className={`${containerClasses} is-rotated`}
                    style={{ width: rotatedW, aspectRatio: ratio, transform: `translate(-50%, -50%) rotate(90deg) ${containerTransform}` }}
                  >
                    {bookInner}
                  </div>
                </div>
                {renderAlbumTools()}
              </div>
            ) : (
              <div className="album-layout-wrapper" style={{ maxWidth: `calc(${fs ? 78 : 50}vh * ${dynamicAspectRatio})`, ...(fs ? { width: '94vw' } : {}) }} onTouchStart={handleAlbumTouchStart} onTouchEnd={handleAlbumTouchEnd}>
                <div
                  className={containerClasses}
                  style={{ aspectRatio: dynamicAspectRatio, transform: containerTransform }}
                >
                  {bookInner}
                </div>
                {renderAlbumTools()}
              </div>
            )}

            <button
              className={`nav-btn-floating ${isAlbumRotated ? 'nav-down' : 'nav-right'} ${remainingItems > 0 ? 'has-more' : ''}`}
              onClick={goNext}
              disabled={albumSpreadIndex === maxSpreads || !!flipState}
              title={remainingItems > 0 ? `還有 ${remainingItems} 頁待確認` : ''}
            >
              {isAlbumRotated ? <span style={{ display: 'inline-block', transform: 'rotate(90deg)' }}>&#10095;</span> : <>&#10095;</>}
              {remainingItems > 0 && <span className="more-badge">{remainingItems}</span>}
            </button>
          </main>
          );
        })()}

        {currentView === 'merch' && merchPhotos.length > 0 && (
          <main className="stage-center-area">
             <div className="stage-top-indicator" title={getStageTitle()}>
              {getStageTitle()}
            </div>

            <button
              className="nav-btn-floating nav-left"
              onClick={goPrevMerch}
              disabled={merchIndex === 0}
            >
              &#10094;
            </button>

            <div className="merch-layout-wrapper" onTouchStart={handleAlbumTouchStart} onTouchEnd={handleMerchTouchEnd}>
              <div className="merch-image-box">
                {(() => {
                  const mp = merchPhotos[merchIndex];
                  const trim = getMerchTrim(mp);
                  if (trim && !trim.silk) {
                    const maxH = fs ? 80 : 50;
                    return (
                      <div
                        className="merch-img-wrapper"
                        role="img"
                        aria-label={mp.name}
                        style={{
                          width: `min(100%, calc(${maxH}vh * ${trim.ratio}))`, aspectRatio: trim.ratio, maxHeight: 'none',
                          backgroundImage: mp.low ? `url("${mp.url}"), url("${mp.low}")` : `url("${mp.url}")`, backgroundSize: `${trim.bgSize}, ${trim.bgSize}`, backgroundPosition: `${trim.bgPos}, ${trim.bgPos}`, backgroundRepeat: 'no-repeat',
                          borderRadius: 2, boxShadow: '0 8px 25px rgba(0,0,0,0.15)',
                        }}
                      >
                        {gatePassed && <DrawLayer key={mp.id} strokes={drawings[mp.id] || []} active={drawMode} onAdd={addStroke(mp.id)} />}
                        {gatePassed && showMerchCropLines && (
                          <>
                            <div className="crop-line-overlay outside" style={trim.crop} />
                            <div style={{ position: 'absolute', top: '-22px', right: 0, zIndex: 500, pointerEvents: 'none' }}>
                              <span className="crop-warning-text">✂️ 裁切線</span>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div className="merch-img-wrapper">
                      {gatePassed && <DrawLayer key={mp.id} strokes={drawings[mp.id] || []} active={drawMode} onAdd={addStroke(mp.id)} />}
                      <img
                        src={mp.url}
                        style={mp.low ? { background: `url("${mp.low}") center / 100% 100% no-repeat` } : undefined}
                        alt={mp.name}
                        draggable="false"
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          // lh3 寬度上限 2400：剛好 2400 代表可能被縮圖，無法得知原尺寸 → 不裁（寧可多顯示）
                          if (!mp.w && (getMerchTrimRule(mp.name || "") || MERCH_SILK.test(normalizeMerchName(mp.name || "")) || MERCH_SWAP_FRAME.test(normalizeMerchName(mp.name || ""))) && !merchDims[mp.id] && img.naturalWidth && img.naturalWidth !== 2400) {
                            setMerchDims(d => ({ ...d, [mp.id]: { w: img.naturalWidth, h: img.naturalHeight } }));
                          }
                        }}
                      />
                      {gatePassed && showMerchCropLines && (trim && trim.silk ? (
                        <>
                          {trim.crops.map((c, i) => <div key={i} className="crop-line-overlay outside" style={c} />)}
                          <div style={{ position: 'absolute', top: '-22px', right: 0, zIndex: 500, pointerEvents: 'none' }}>
                            <span className="crop-warning-text">✂️ 裁切線</span>
                          </div>
                        </>
                      ) : (
                        <div className={`crop-line-overlay ${CROP_LINE_OUTSIDE ? 'outside' : ''}`} style={CROP_LINE_OUTSIDE ? { top: CROP_OUT, bottom: CROP_OUT, left: CROP_OUT, right: CROP_OUT } : { top: MERCH_CROP_PERCENT, bottom: MERCH_CROP_PERCENT, left: MERCH_CROP_PERCENT, right: MERCH_CROP_PERCENT }}>
                          <span className="crop-warning-text">✂️ 裁切線</span>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>

              {gatePassed && (
                <div className="album-tool-row merch-tool-row">
                  {renderDrawTools(merchPhotos[merchIndex]?.id)}
                  {fsButton}
                  <button
                    className={`crop-toggle-btn-inline ${showMerchCropLines ? 'active' : ''}`}
                    onClick={() => setShowMerchCropLines(!showMerchCropLines)}
                    title="模擬印刷廠的安全裁切範圍"
                  >
                    {showMerchCropLines ? '👁️ 隱藏裁切線' : '✂️ 顯示裁切線'}
                  </button>
                </div>
              )}
            </div>

            <button
              className={`nav-btn-floating nav-right ${remainingItems > 0 ? 'has-more' : ''}`}
              onClick={goNextGlobal}
              disabled={merchIndex === merchPhotos.length - 1 && albumPhotos.length === 0}
              title={remainingItems > 0 ? `還有 ${remainingItems} 頁待確認` : ''}
            >
              &#10095;
              {remainingItems > 0 && <span className="more-badge">{remainingItems}</span>}
            </button>

          </main>
        )}

        <footer className="footer-controls-area">

          {((currentView === 'album' && albumPhotos.length > 0) || (currentView === 'merch' && merchPhotos.length > 0)) && (() => {
            const fid = currentView === 'album' ? currentAlbumPhoto?.id : merchPhotos[merchIndex]?.id;
            return (
              <div className="feedback-section">
                <div className="feedback-info">
                  <h3>📝 修改建議</h3>
                  <div className={`save-status ${saveIndicator ? 'visible' : ''}`}>✓ 已自動暫存</div>
                </div>
                <div className="feedback-input-container">
                  <textarea
                    className={`page-feedback-textarea ${fid && needsText(fid) ? 'needs-text' : ''}`}
                    placeholder={fid && needsText(fid) ? '⚠️ 您已在畫面上標註，請說明要修改的內容（必填）' : '請輸入修改建議...（若無須修改請留白，換頁會自動存檔）'}
                    value={(allFeedbacks[currentView] || {})[fid || ''] || ''}
                    onChange={(e) => fid && handleFeedbackChange(fid, e.target.value)}
                    onFocus={() => { setDrawMode(false); setOvTipHidden(true); }}
                    onBlur={triggerSaveIndicator}
                  />
                </div>
              </div>
            );
          })()}

          <div className="navigation-bar">
             {remainingItems > 0 ? (
               <button type="button" className="page-remaining" title={unseenLabels.join('、')}
                 onClick={() => { setOverviewFilter('unseen'); openOverview(); }}>
                 還有 {remainingItems} 頁未看：{unseenLabels.slice(0, 4).join('、')}{unseenLabels.length > 4 ? ' 等' : ''} ›
               </button>
             ) : (
               <div className="page-remaining last">✓ 已看完全部內容</div>
             )}
             <div className="ov-btn-wrap">
               {gatePassed && !ovTipDone && !ovTipHidden && totalItems > 3 && (
                 <div className="ov-tip-bubble" onClick={openOverview}>
                   💡 頁數多？點「全部頁面」可看所有縮圖，直接跳到想看的頁
                   <button className="ov-tip-close" onClick={(e) => { e.stopPropagation(); setOvTipDone(true); safeStorage.set('album-ov-tip-done', '1'); }} aria-label="知道了">✕</button>
                 </div>
               )}
               <button className={`overview-btn ${gatePassed && !ovTipDone && totalItems > 3 ? 'pulse' : ''}`} onClick={openOverview}>📑 全部頁面</button>
             </div>
             {remainingItems > 0 ? (
               currentPos < totalItems - 1
                 ? <button className="finish-btn" onClick={goNextGlobal} disabled={!!flipState}>下一頁 ›</button>
                 : <button className="finish-btn" onClick={() => jumpToFirstUnseen()}>前往未看頁 ›</button>
             ) : (
               <button className="finish-btn" onClick={handleFinishClick}>完成並送出</button>
             )}
          </div>
        </footer>

      </div>

      {!gatePassed && renderGate()}

      {toast && <div className="toast-msg">{toast}</div>}

      {/* V2.16：頁面總覽 — 點縮圖直接跳到該頁 */}
      {showOverview && (() => {
        const fbA = allFeedbacks['album'] || {}, fbM = allFeedbacks['merch'] || {};
        const thumbOf = (p: Photo) => {
          const u = p.url || '';
          if (p.low) return p.low;
          if (u.includes('lh3.googleusercontent.com')) return u.replace(/=[ws]\d+$/, '=s480');
          if (u.includes('drive.google.com/thumbnail')) return u.replace(/sz=[ws]\d+/, 'sz=s480');
          return u;
        };
        const items = [
          ...albumPhotos.map((p, i) => ({ view: 'album' as const, i, p, label: getAlbumIndicatorLabel(i), hasFb: !!(fbA[p.id] || '').trim() || !!(drawings[p.id] || []).length })),
          ...merchPhotos.map((p, i) => ({ view: 'merch' as const, i, p, label: p.name.replace(/\.[^.]+$/, ''), hasFb: !!(fbM[p.id] || '').trim() || !!(drawings[p.id] || []).length })),
        ].filter(it => overviewFilter === 'all' ? true : !visited[it.p.id]);
        const renderGroup = (view: 'album' | 'merch', title: string) => {
          const list = items.filter(it => it.view === view);
          if (!list.length) return null;
          return (
            <>
              <div className="ov-group-title">{title}</div>
              <div className={`ov-grid ${view === 'album' ? 'ov-album' : 'ov-merch'}`}>
                {list.map(it => {
                  const isCur = currentView === it.view && (it.view === 'album' ? albumSpreadIndex : merchIndex) === it.i;
                  const seen = !!visited[it.p.id];
                  return (
                    <button key={it.view + it.i} className={`ov-card ${isCur ? 'current' : ''}`} onClick={() => jumpTo(it.view, it.i)}>
                      <div className="ov-thumb" style={view === 'album' ? { aspectRatio: dynamicAspectRatio || 2 } : undefined}>
                        <img src={thumbOf(it.p)} alt="" loading="lazy" draggable={false} onError={(e) => { const el = e.currentTarget; if (el.src !== it.p.url) el.src = it.p.url; }} />
                        {it.hasFb && <span className="ov-badge fb">✏️ 有修改</span>}
                        {!seen && <span className="ov-badge unseen">未看</span>}
                        {isCur && <span className="ov-badge cur">目前</span>}
                      </div>
                      <div className="ov-label">{it.label}</div>
                    </button>
                  );
                })}
              </div>
            </>
          );
        };
        return (
          <div className="modal-overlay" onClick={() => setShowOverview(false)}>
            <div className="overview-box" onClick={e => e.stopPropagation()}>
              <div className="ov-head">
                <h2 className="brand-title" style={{ fontSize: '1.3rem' }}>📑 全部頁面</h2>
                <button className="close-modal-btn" style={{ position: 'static' }} onClick={() => setShowOverview(false)}>✕</button>
              </div>
              <p className="ov-tip">點選縮圖即可直接跳到該頁；框畫與相冊每一頁都看過後才能送出。</p>
              <div className="ov-filters">
                <button className={`tab-btn ${overviewFilter === 'all' ? 'active' : ''}`} onClick={() => setOverviewFilter('all')}>全部（{totalItems}）</button>
                <button className={`tab-btn ${overviewFilter === 'unseen' ? 'active' : ''}`} onClick={() => setOverviewFilter('unseen')}>未看（{remainingItems}）</button>
              </div>
              <div className="ov-scroll">
                {renderGroup('merch', `① 🖼️ 框畫商品（${merchPhotos.length} 件）`)}
                {renderGroup('album', `② 📖 相冊（${albumPhotos.length} 頁）`)}
                {!items.length && <div className="ov-empty">✓ 全部頁面都看過了</div>}
              </div>
            </div>
          </div>
        );
      })()}

      {showFinalUI && (
        <div className="modal-overlay">
          <div className="final-modal-box">
            <button className="close-modal-btn" onClick={() => setShowFinalUI(false)}>✕</button>
            <h2 className="brand-title" style={{ fontSize: '1.4rem' }}>Layout Proofing 校稿結果</h2>
            <p style={{ color: '#aaa', fontSize: '0.85rem', marginBottom: '10px', textAlign: 'center' }}>請點擊按鈕，系統將為您跳轉至 LINE。</p>
            <p className="once-warn">⚠️ 每份校稿只能送出一次，送出後連結即關閉，請確認內容無誤再送出。</p>

            {(() => {
              const summary = generateFeedbackSummary();
              const hasFeedback = !!summary;
              const busyText = isSyncing ? "☁️ 正在送出，請稍候…" : "✅ 已複製！正在開啟 LINE...";
              return (
                <div className="action-cards-container">
                  <div className="action-card">
                    {hasFeedback ? (
                      <>
                        <h3 className="card-title" style={{ color: '#ff4d4f' }}>⚠️ 您有填寫修改需求</h3>
                        <p className="card-desc" style={{ marginBottom: '5px' }}>送出後將同步給我們，並開啟 LINE 自動帶入以下內容：</p>
                        <div className="final-feedback-summary">{summary}</div>
                      </>
                    ) : (
                      <>
                        <h3 className="card-title" style={{ color: '#187880' }}>✅ 所有項目確認無誤</h3>
                        <p className="card-desc">您沒有填寫任何修改需求，送出後將通知印務團隊照此定稿版本進行製作。</p>
                      </>
                    )}
                    <button className="modal-copy-btn" onClick={() => handleSendToLine(hasFeedback ? "feedback" : "approve")} disabled={!!sendingStatus}>
                      {sendingStatus ? busyText : (hasFeedback ? "💬 送出修改需求至 LINE" : "💬 傳送確認訊息至 LINE")}
                    </button>
                  </div>
                </div>
              );
            })()}

            <p style={{fontSize: '0.75rem', color: '#888', marginTop: '15px', textAlign: 'center'}}>
              💡 提示：若您的電腦無法自動開啟 LINE，訊息已為您複製完成，請直接前往 LINE 手動貼上。
            </p>
          </div>
        </div>
      )}
    </React.Fragment>
  );
}

// 🛡️ V2.6：防當機保護 — 萬一畫面出錯（例如瀏覽器翻譯干擾），顯示提示而不是一片黑
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(err: unknown) { console.error("App crashed", err); }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div translate="no" className="notranslate" style={{ position: 'fixed', inset: 0, background: '#F4F7F6', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif' }}>
        <div style={{ background: '#fff', borderRadius: 12, padding: '36px 28px', maxWidth: 420, textAlign: 'center', boxShadow: '0 15px 35px rgba(0,0,0,0.06)', border: '1px solid #E5E9EA' }}>
          <div style={{ fontSize: '2.4rem', marginBottom: 10 }}>🔄</div>
          <h2 style={{ color: '#187880', fontSize: '1.2rem', marginBottom: 10 }}>畫面需要重新整理</h2>
          <p style={{ color: '#555', fontSize: '0.9rem', lineHeight: 1.7, marginBottom: 20 }}>
            您填寫的修改建議已自動暫存，重新整理後即可繼續。<br />
            若瀏覽器有開啟「翻譯此網頁」，請先關閉翻譯。
          </p>
          <button onClick={() => window.location.reload()} style={{ width: '100%', padding: 14, background: '#187880', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, fontSize: '1rem', cursor: 'pointer' }}>
            重新整理
          </button>
        </div>
      </div>
    );
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppInner />
    </ErrorBoundary>
  );
}