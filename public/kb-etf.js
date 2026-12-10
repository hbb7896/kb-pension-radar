(() => {
  // State
  let allEtfs = [];
  let filteredEtfs = [];
  let currentAssetTab = 'ALL';      // ALL | CORE | SAFE | RISK | SAVED
  let dedupMode = 'LEADER';         // LEADER (1번: 중복 제거 대표 대장주 80종 기본) | ALL (전체 284종)
  let currentStage = 'ALL';         // ALL | FRESH_2A | FRESH_4 | STAGE_2A | STAGE_2B | STAGE_1 | STAGE_3 | STAGE_4
  let currentManager = 'ALL';       // ALL | RISE | TIGER | KODEX | ACE | SOL | PLUS | HANARO | KOSEF | TIMEFOLIO
  let currentCategory = 'ALL';
  let currentTimeframe = 'week';    // week (기본: 와인스타인 주봉) | day | month
  let currentYears = 1;             // 1 (1년) | 2 (2년) | 3 (3년) | 4 (전체)
  let currentChartStyle = 'candle'; // candle (기본: 일반 캔들차트) | bar | area
  let candlePalette = 'global';     // 'global' (초록 #0ecb81 / 빨강 #f6465d - 레퍼런스 이미지 스타일) | 'kr' (빨강 #f6465d / 파랑 #3b82f6)
  let currentGridCols = 1;          // 1 (기본: 1x1 한화면 1종목) | 10 | 2 | 4
  let currentSort = 'weinstein';
  let searchQuery = '';
  let showAllCards = false;
  const INITIAL_VISIBLE_LIMIT = 40;

  // Compare / Portfolio Basket (persisted in localStorage)
  const STORAGE_KEY = 'kb_pension_compare_etfs_v2';
  let savedCodes = [];
  let customWeights = {}; // code -> weight %

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        savedCodes = parsed;
      }
    }
  } catch (e) {}

  function saveBasket() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(savedCodes));
    } catch (e) {}
    updateSavedCounts();
  }

  // Grid & Modal state
  let singleActiveIndex = 0;        // 1열 1행(한화면 1개 보기) 현재 선택 종목 인덱스
  let gridOffsetBars = 0;           // 0 = 최신(현재), >0 = 과거 차트 오프셋(봉 수)
  let activeModalCode = null;
  let activeModalTf = 'week';
  let activeModalYears = 1;
  let modalOffsetBars = 0;          // 상세차트 과거 오프셋(봉 수)
  let activeModalData = null;
  let modalHoverIndex = -1;
  let dayCandlesLoadPromise = null;

  // DOM Elements
  const elGrid = document.getElementById('etfChartGrid');
  const elSearchInput = document.getElementById('etfSearchInput');
  const elBtnClearSearch = document.getElementById('btnClearSearch');
  const elAssetTabs = document.getElementById('assetTabs');
  const elWeinsteinTabs = document.getElementById('weinsteinTabs');
  const elManagerRow = document.getElementById('managerChipRow');
  const elCategoryRow = document.getElementById('categoryChipRow');
  const elTimeframeGroup = document.getElementById('timeframeGroup');
  const elPeriodYearsGroup = document.getElementById('periodYearsGroup');
  const elChartStyleGroup = document.getElementById('chartStyleGroup');
  const elGridColsGroup = document.getElementById('gridColsGroup');
  const elSortSelect = document.getElementById('sortSelect');
  const elLoadMoreWrap = document.getElementById('loadMoreWrap');
  const elBtnShowAll = document.getElementById('btnShowAllEtfs');

  const REMOTE_PAGES_BASE = 'https://hbb7896.github.io/kb-pension-radar';
  let dailyCandlesSourceUrl = 'kb-etf-real-day.json';

  function ensureRealDailyCandlesLoaded(forceReload = false) {
    if (!forceReload && window.KB_REAL_CANDLES_DAY) return Promise.resolve(window.KB_REAL_CANDLES_DAY);
    if (forceReload) {
      dayCandlesLoadPromise = null;
    }
    if (!dayCandlesLoadPromise) {
      const sep = dailyCandlesSourceUrl.includes('?') ? '&' : '?';
      dayCandlesLoadPromise = fetch(`${dailyCandlesSourceUrl}${sep}_=${Date.now()}`)
        .then(r => r.ok ? r.json() : {})
        .then(json => {
          window.KB_REAL_CANDLES_DAY = json || {};
          // Clear cached day history so real daily bars are used
          allEtfs.forEach(e => {
            if (e._enrichedHistory) delete e._enrichedHistory.day;
          });
          return window.KB_REAL_CANDLES_DAY;
        })
        .catch(() => ({}));
    }
    return dayCandlesLoadPromise;
  }

  function getBarCount(tf = currentTimeframe, years = currentYears) {
    const y = Number(years) || 1;
    if (y >= 4) return 9999;            // 전체(상장 이후 최대 ~4.2년 주봉 / 900일봉)
    if (tf === 'day') return y * 240;   // 1년 240봉, 2년 480봉, 3년 720봉
    if (tf === 'month') return y * 12;  // 1년 12봉, 2년 24봉, 3년 36봉
    return y * 52;                      // 주봉: 1년 52봉, 2년 104봉, 3년 156봉
  }

  function getFullHistoryForEtf(etf, tf = currentTimeframe) {
    if (!etf._enrichedHistory) etf._enrichedHistory = {};
    if (!etf._enrichedHistory[tf] && window.KB_ETF_CATALOG) {
      const code = String(etf.code);
      const map = tf === 'day'
        ? window.KB_REAL_CANDLES_DAY
        : tf === 'month'
          ? window.KB_REAL_CANDLES_MONTH
          : window.KB_REAL_CANDLES_WEEK;
      if (map && Array.isArray(map[code]) && map[code].length > 0 && window.KB_ETF_CATALOG.enrichHistoricalCandles) {
        etf._enrichedHistory[tf] = window.KB_ETF_CATALOG.enrichHistoricalCandles(map[code], tf);
      } else if (window.KB_ETF_CATALOG.generateSyntheticCandles) {
        etf._enrichedHistory[tf] = window.KB_ETF_CATALOG.generateSyntheticCandles(etf, tf, 220, 0);
      }
    }
    return etf._enrichedHistory[tf] || [];
  }

  function getCandlesForEtf(etf, tf = currentTimeframe, years = currentYears, offsetBars = gridOffsetBars) {
    const full = getFullHistoryForEtf(etf, tf);
    const total = full.length;
    if (total === 0) return [];
    const winBars = getBarCount(tf, years);
    if (winBars >= total) return full;
    const maxOff = Math.max(0, total - Math.min(total, Math.max(12, Math.floor(winBars * 0.4))));
    const off = Math.max(0, Math.min(maxOff, Number(offsetBars) || 0));
    const endIdx = total - off;
    const startIdx = Math.max(0, endIdx - winBars);
    return full.slice(startIdx, endIdx);
  }

  function updateMaLegendText(tf = currentTimeframe) {
    const isDay = tf === 'day';
    const maLabels = isDay ? ['21', '50', '150', '200'] : ['12', '20', '30', '40'];
    const volLabel = isDay ? '50' : '10';
    const yearsLabel = currentYears >= 4 ? '전체' : `${currentYears}년`;
    const isPast = gridOffsetBars > 0;
    const pastLabel = isPast ? `과거 ${gridOffsetBars}봉 전` : '최신';
    const maColors = ['#f0b90b', '#e879f9', '#38bdf8', '#818cf8'];
    const maBar = document.getElementById('maLegendBar');
    if (maBar) {
      const maDots = maLabels.map((l, i) =>
        `<b style="color:${maColors[i]}; font-weight:700;">● ${l}</b>`
      ).join(' ');
      maBar.innerHTML = `
        <span><span style="color:#848e9c;">이평</span> ${maDots}</span>
        <span><span style="color:#848e9c;">거래량</span> <b style="color:#f0b90b; font-weight:700;">● ${volLabel}</b></span>
        <span style="color:#848e9c;">${yearsLabel} · <b style="color:${isPast ? '#38bdf8' : '#0ecb81'}; font-weight:700;">${pastLabel}</b> · 카드를 탭하면 상세 차트</span>
      `;
    }
    const btnNow = document.getElementById('btnGridNow');
    if (btnNow) {
      btnNow.textContent = gridOffsetBars > 0 ? `과거(-${gridOffsetBars}봉)` : '현재';
      btnNow.classList.toggle('active', gridOffsetBars === 0);
    }
  }

  // Formatters
  function hasNum(v) {
    return v != null && v !== '' && !isNaN(v);
  }
  function fmtFee(v) {
    return hasNum(v) ? `${Number(v).toFixed(3)}%` : '미확인';
  }
  function fmtDiv(v) {
    return hasNum(v) ? `${Number(v).toFixed(2)}%` : '미확인';
  }
  function fmtNum(n) {
    if (n == null || isNaN(n)) return '-';
    return Number(n).toLocaleString('ko-KR');
  }

  function fmtPct(n, digits = 2) {
    if (n == null || isNaN(n)) return '0.00%';
    const v = Number(n);
    const sign = v > 0 ? '+' : '';
    return `${sign}${v.toFixed(digits)}%`;
  }

  function colorClass(n) {
    const v = Number(n || 0);
    if (v > 0) return 'up-text';
    if (v < 0) return 'dn-text';
    return 'flat-text';
  }

  function badgeChgClass(n) {
    const v = Number(n || 0);
    if (v > 0) return 'up';
    if (v < 0) return 'dn';
    return 'flat';
  }

  // Client-side indicator calculator (for serverless Firebase Hosting / GitHub Pages)
  function computeClientCandleIndicators(candles, tf = 'week') {
    const closes = candles.map(c => c.close);
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const vols = candles.map(c => c.volume || 100000);

    const isDay = tf === 'day';
    const p1 = isDay ? 21 : 12;
    const p2 = isDay ? 50 : 20;
    const p3 = isDay ? 150 : 30;
    const p4 = isDay ? 200 : 40;
    const vp = isDay ? 50 : 10;

    const enriched = candles.map((c, idx) => {
      const avg = (arr, p) => {
        const s = arr.slice(Math.max(0, idx - p + 1), idx + 1);
        return Math.round(s.reduce((a, b) => a + b, 0) / s.length);
      };
      const ma1 = c.ma1 || avg(closes, p1);
      const ma2 = c.ma2 || avg(closes, p2);
      const ma3 = c.ma3 || avg(closes, p3);
      const ma4 = c.ma4 || avg(closes, p4);
      const volMa = c.volMa || avg(vols, vp);
      return {
        ...c,
        ma1,
        ma2,
        ma3,
        ma4,
        volMa,
        ma5: c.ma5 || avg(closes, 5),
        ma20: ma2,
        ma30: ma3,
        ma60: ma4
      };
    });

    const high20 = Math.max(...highs.slice(-20));
    const low20 = Math.min(...lows.slice(-20));

    let trSum = 0;
    let trCount = 0;
    for (let i = Math.max(1, closes.length - 14); i < closes.length; i++) {
      const tr = Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - closes[i - 1]),
        Math.abs(lows[i] - closes[i - 1])
      );
      trSum += tr;
      trCount++;
    }
    const atr14 = trCount > 0 ? Math.round(trSum / trCount) : Math.round((closes[closes.length - 1] || 10000) * 0.015);

    let gains = 0;
    let losses = 0;
    for (let i = Math.max(1, closes.length - 14); i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    const rs = losses === 0 ? 100 : gains / losses;
    const rsi14 = losses === 0 ? 70 : Number((100 - 100 / (1 + rs)).toFixed(1));

    return {
      candles: enriched,
      high20,
      low20,
      atr14,
      rsi14,
      ma20: enriched[enriched.length - 1]?.ma20 || closes[closes.length - 1],
      ma30: enriched[enriched.length - 1]?.ma30 || closes[closes.length - 1],
      ma60: enriched[enriched.length - 1]?.ma60 || closes[closes.length - 1]
    };
  }

  function applyCatalogData(items, source, timeframe) {
    allEtfs = (items || []).map(item => {
      const weinstein = item.weinstein || (
        window.KB_ETF_CATALOG && window.KB_ETF_CATALOG.analyzeWeinsteinStage
          ? window.KB_ETF_CATALOG.analyzeWeinsteinStage(item, item.miniCandles)
          : null
      );
      return { ...item, weinstein };
    });

    const safeCount = allEtfs.filter(x => x.assetClass === 'SAFE').length;
    const riskCount = allEtfs.filter(x => x.assetClass === 'RISK').length;

    document.getElementById('statTotalCount').textContent = `${allEtfs.length}종`;
    document.getElementById('statSafeCount').textContent = `${safeCount}종`;
    document.getElementById('statRiskCount').textContent = `${riskCount}종`;
    const headerSub = document.querySelector('.header-sub-count');
    if (headerSub) headerSub.textContent = `퇴직연금 ${allEtfs.length}종`;

    document.getElementById('cntAll').textContent = allEtfs.length;
    document.getElementById('cntCore').textContent = allEtfs.filter(x => x.kbCore).length;
    document.getElementById('cntSafe').textContent = safeCount;
    document.getElementById('cntRisk').textContent = riskCount;

    // Update Stan Weinstein 4-Stage & Weekly Fresh Signal counts
    updateStageTabCounts();

    const syncEl = document.getElementById('syncBadgeText');
    if (syncEl) {
      const tfLabel = timeframe === 'month' ? '월봉' : timeframe === 'week' ? '주봉' : '일봉';
      syncEl.textContent = source === 'live-naver'
        ? `(🟢 네이버 금융 실시간 시세 연동됨 · ${tfLabel} 기준)`
        : `(🟢 KRX/네이버 금융 실제 차트 데이터 연동 · ${tfLabel})`;
    }

    renderFilterChips();
    updateSavedCounts();
    applyFiltersAndRender();
  }

  // Parse Naver fchart XML into compact [YYYYMMDD, open, high, low, close, volume] rows
  function parseNaverFchartXml(xmlText) {
    const itemRegex = /<item\s+data="([^"]+)"\s*\/>/g;
    const rows = [];
    let match;
    while ((match = itemRegex.exec(xmlText)) !== null) {
      const parts = match[1].split('|');
      if (parts.length >= 6) {
        const rawDate = Number(parts[0]);
        const open = Number(parts[1]);
        const high = Number(parts[2]);
        const low = Number(parts[3]);
        const close = Number(parts[4]);
        const volume = Number(parts[5]);
        if (close > 0) {
          rows.push([
            rawDate,
            open > 0 ? open : close,
            high > 0 ? high : close,
            low > 0 ? low : close,
            close,
            volume >= 0 ? volume : 0
          ]);
        }
      }
    }
    return rows;
  }

  // Direct JSONP loader for Naver Finance real-time endpoints (no third-party CORS proxy needed)
  let jsonpSeq = 0;
  function loadNaverJsonp(baseUrl, timeoutMs = 6000) {
    return new Promise((resolve) => {
      const cbName = `__kbNaverJsonpCb_${Date.now()}_${++jsonpSeq}`;
      const script = document.createElement('script');
      let settled = false;

      const cleanup = () => {
        if (script.parentNode) script.parentNode.removeChild(script);
        try {
          delete window[cbName];
        } catch (e) {
          window[cbName] = undefined;
        }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(null);
      }, timeoutMs);

      window[cbName] = (data) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve(data);
      };

      script.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve(null);
      };

      const sep = baseUrl.includes('?') ? '&' : '?';
      script.charset = 'euc-kr';
      script.async = true;
      script.src = `${baseUrl}${sep}_callback=${cbName}&_=${Date.now()}`;
      (document.head || document.body || document.documentElement).appendChild(script);
    });
  }

  function kstYmdFromMs(ms) {
    const d = new Date((ms || Date.now()) + 9 * 3600 * 1000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    return y * 10000 + m * 100 + day;
  }

  function getKstWeekMondayYmd(ymd) {
    const n = Number(ymd) || 0;
    if (n < 20000101) return 0;
    const y = Math.floor(n / 10000);
    const m = Math.floor((n % 10000) / 100) - 1;
    const d = n % 100;
    const dt = new Date(Date.UTC(y, m, d));
    const dow = dt.getUTCDay(); // 0=Sun..6=Sat
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    dt.setUTCDate(dt.getUTCDate() + diffToMon);
    return dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
  }

  function formatYmdLabel(ymd) {
    const s = String(ymd || '');
    if (s.length === 8) return `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}`;
    return s;
  }

  function mergeLiveBarIntoMap(map, code, tf, tradeYmd, ov, hv, lv, nv, aq) {
    if (!map || !Array.isArray(map[code]) || map[code].length === 0) return;
    const rows = map[code];
    const lastRow = rows[rows.length - 1];
    const lastYmd = Number(lastRow[0]) || 0;
    const curYmd = Number(tradeYmd) || lastYmd;

    if (tf === 'day') {
      if (curYmd > lastYmd) {
        rows.push([curYmd, ov, hv, lv, nv, aq > 0 ? aq : 0]);
      } else {
        lastRow[1] = ov;
        lastRow[2] = hv;
        lastRow[3] = lv;
        lastRow[4] = nv;
        if (aq > 0) lastRow[5] = aq;
      }
    } else if (tf === 'week') {
      if (curYmd > lastYmd && getKstWeekMondayYmd(curYmd) > getKstWeekMondayYmd(lastYmd)) {
        rows.push([curYmd, ov, hv, lv, nv, aq > 0 ? aq : 0]);
      } else {
        if (curYmd > lastYmd) lastRow[0] = curYmd;
        lastRow[4] = nv;
        if (hv > lastRow[2]) lastRow[2] = hv;
        if (lv < lastRow[3] || lastRow[3] <= 0) lastRow[3] = lv;
      }
    } else if (tf === 'month') {
      if (curYmd > lastYmd && Math.floor(curYmd / 100) > Math.floor(lastYmd / 100)) {
        rows.push([curYmd, ov, hv, lv, nv, aq > 0 ? aq : 0]);
      } else {
        if (curYmd > lastYmd) lastRow[0] = curYmd;
        lastRow[4] = nv;
        if (hv > lastRow[2]) lastRow[2] = hv;
        if (lv < lastRow[3] || lastRow[3] <= 0) lastRow[3] = lv;
      }
    }
  }

  // Auto-sync daily complete KRX snapshot published by GitHub Actions (keeps Firebase & GitHub Pages 100% up-to-date every day)
  async function syncLatestDailySnapshotFromRemote() {
    try {
      const localMeta = window.KB_REAL_SYNC_META || {};
      const localDate = Number(localMeta.lastCandleDate || 0);
      const localSyncedMs = localMeta.syncedAt ? Date.parse(localMeta.syncedAt) : 0;

      const metaRes = await fetch(`${REMOTE_PAGES_BASE}/kb-etf-sync-meta.json?_=${Date.now()}`, { cache: 'no-store' });
      if (!metaRes.ok) return false;
      const remoteMeta = await metaRes.json();
      const remoteDate = Number(remoteMeta?.lastCandleDate || 0);
      const remoteSyncedMs = remoteMeta?.syncedAt ? Date.parse(remoteMeta.syncedAt) : 0;

      if (remoteDate > localDate || (remoteSyncedMs > localSyncedMs + 60000)) {
        const snapRes = await fetch(`${REMOTE_PAGES_BASE}/kb-etf-real-week.json?_=${Date.now()}`, { cache: 'no-store' });
        if (!snapRes.ok) return false;
        const snap = await snapRes.json();
        if (snap && snap.week && snap.month) {
          window.KB_REAL_SYNC_META = snap.meta || remoteMeta;
          window.KB_REAL_CANDLES_WEEK = snap.week;
          window.KB_REAL_CANDLES_MONTH = snap.month;
          dailyCandlesSourceUrl = `${REMOTE_PAGES_BASE}/kb-etf-real-day.json`;
          if (window.KB_REAL_CANDLES_DAY) {
            ensureRealDailyCandlesLoaded(true);
          }

          if (Array.isArray(snap.etfs) && snap.etfs.length > 0) {
            const byCode = new Map(snap.etfs.map(e => [String(e.code), e]));
            allEtfs.forEach(etf => {
              const fresh = byCode.get(String(etf.code));
              if (fresh) {
                Object.assign(etf, fresh);
              }
              etf._enrichedHistory = {};
              const weekHistory = getFullHistoryForEtf(etf, 'week');
              etf.miniCandles = weekHistory.slice(-52);
              if (window.KB_ETF_CATALOG && window.KB_ETF_CATALOG.analyzeWeinsteinStage) {
                etf.weinstein = window.KB_ETF_CATALOG.analyzeWeinsteinStage(etf, weekHistory);
              }
            });
            updateStageTabCounts();
            applyFiltersAndRender();
          }
          return true;
        }
      }
    } catch (e) {}
    return false;
  }

  function getKstClock(ms = Date.now()) {
    const d = new Date(ms + 9 * 3600 * 1000);
    const dow = d.getUTCDay(); // 0=Sun..6=Sat
    const hour = d.getUTCHours();
    const min = d.getUTCMinutes();
    const mins = hour * 60 + min;
    const ymd = d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
    return { dow, hour, min, mins, ymd };
  }

  // 평일 09:00 ~ 15:34 KST = 장중 (장중에는 전일 확정 종가 유지)
  function isKrxMarketOpenNow(ms = Date.now()) {
    const { dow, mins } = getKstClock(ms);
    return dow >= 1 && dow <= 5 && mins >= 9 * 60 && mins < 15 * 60 + 35;
  }

  // 평일 15:35 이후 = 당일 정규장 마감 완료 (당일 확정 종가 반영 가능)
  function isWeekdayAfterCloseNow(ms = Date.now()) {
    const { dow, mins } = getKstClock(ms);
    return dow >= 1 && dow <= 5 && mins >= 15 * 60 + 35;
  }

  function formatShortMd(ymd) {
    const s = String(ymd || '');
    if (s.length === 8) return `${s.slice(4, 6)}/${s.slice(6, 8)}`;
    return '';
  }

  // Fetch finalized closing quote for a single ETF when opening detail modal (only after market close)
  async function fetchLiveFchartForCode(code, tf = 'week', count = 900) {
    if (isKrxMarketOpenNow() || !isWeekdayAfterCloseNow()) return null;
    try {
      const pollData = await loadNaverJsonp(
        `https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:${encodeURIComponent(code)}`,
        3500
      );
      const areas = pollData?.result?.areas || [];
      const datas = areas[0]?.datas || [];
      const d = datas[0];
      const serverTime = pollData?.result?.time || Date.now();
      const tradeYmd = kstYmdFromMs(serverTime);
      if (d && Number(d.nv) > 0 && d.ms === 'CLOSE') {
        const etf = allEtfs.find(x => String(x.code) === String(code));
        if (etf) {
          applyRealtimePollItemToEtf(etf, d, tradeYmd);
          return true;
        }
      }
    } catch (e) {}
    return null;
  }

  function applyRealtimePollItemToEtf(etf, d, tradeYmd = 0) {
    const nv = Number(d.nv || 0);
    if (nv <= 0) return false;
    const ov = Number(d.ov) > 0 ? Number(d.ov) : nv;
    const hv = Number(d.hv) > 0 ? Math.max(Number(d.hv), nv) : nv;
    const lv = Number(d.lv) > 0 ? Math.min(Number(d.lv), nv) : nv;
    const aq = Number(d.aq) >= 0 ? Number(d.aq) : etf.volume;
    const sv = Number(d.sv || 0);

    etf.price = nv;
    if (sv > 0) {
      etf.changePct = Number((((nv - sv) / sv) * 100).toFixed(2));
    } else if (d.cr != null) {
      const sign = String(d.rf) === '4' || String(d.rf) === '5' ? -1 : 1;
      etf.changePct = Number((Math.abs(Number(d.cr)) * sign).toFixed(2));
    }
    if (aq > 0) etf.volume = aq;

    ['week', 'day', 'month'].forEach(tf => {
      const map = tf === 'day'
        ? window.KB_REAL_CANDLES_DAY
        : tf === 'month'
          ? window.KB_REAL_CANDLES_MONTH
          : window.KB_REAL_CANDLES_WEEK;
      mergeLiveBarIntoMap(map, etf.code, tf, tradeYmd, ov, hv, lv, nv, aq);
      if (etf._enrichedHistory) {
        delete etf._enrichedHistory[tf];
      }
    });
    return true;
  }

  // Closing-Price-Only ETF Sync:
  // - 장중(평일 09:00~15:34): 전일 확정 종가 유지 (장중 흔들림 미반영)
  // - 장마감 후(평일 15:35~ / 주말): 당일(최근 마감일) 확정 종가 자동 반영
  let isSyncingLive = false;
  let lastSyncedCloseDate = 0;

  async function syncRealtimeNaverData(manual = false) {
    if (isSyncingLive) return;
    isSyncingLive = true;

    const btn = document.getElementById('btnRealtimeRefresh');
    const syncEl = document.getElementById('syncBadgeText');
    if (btn && manual) {
      btn.textContent = '⏳ 종가 시세 확인 중...';
      btn.disabled = true;
    }

    let updatedCount = 0;
    const marketOpen = isKrxMarketOpenNow();
    const afterCloseWeekday = isWeekdayAfterCloseNow();

    try {
      // 1. 항상 깃허브 자동 로봇이 매일 장마감 후 저장한 최신 확정 종가 스냅샷부터 확인
      const remoteUpdated = await syncLatestDailySnapshotFromRemote();
      if (remoteUpdated) updatedCount += allEtfs.length;

      let latestTradeYmd = Number(window.KB_REAL_SYNC_META?.lastCandleDate || 0);
      const sampleWeek = window.KB_REAL_CANDLES_WEEK?.['069500'];
      if (Array.isArray(sampleWeek) && sampleWeek.length > 0) {
        latestTradeYmd = Math.max(latestTradeYmd, Number(sampleWeek[sampleWeek.length - 1][0]) || 0);
      }

      // 2. 장중(평일 09:00~15:34)에는 전일 확정 종가만 유지하고 실시간 장중 가격은 덮어쓰지 않음
      if (marketOpen) {
        const mdLabel = formatShortMd(latestTradeYmd);
        const fullLabel = formatYmdLabel(latestTradeYmd);
        if (syncEl) {
          syncEl.textContent = `(📊 전일 확정 종가 · ${fullLabel} 마감 기준 | 장중)`;
        }
        if (btn) {
          if (manual) {
            btn.textContent = `✅ 전일 종가 유지 (${mdLabel})`;
            btn.disabled = false;
            setTimeout(() => {
              btn.textContent = `전일 종가 (${mdLabel})`;
            }, 2500);
          } else {
            btn.textContent = mdLabel ? `전일 종가 (${mdLabel})` : '전일 종가 기준';
          }
        }
        return;
      }

      // 3. 장마감 후(평일 15:35 이후): 당일 확정 종가가 아직 스냅샷에 없으면 네이버 금융 확정 종가(ms === 'CLOSE') 즉시 반영
      const todayYmd = getKstClock().ymd;
      const needTodayCloseOverlay = afterCloseWeekday && (latestTradeYmd < todayYmd || manual);

      if (needTodayCloseOverlay) {
        try {
          const codes = allEtfs.map(e => String(e.code));
          const chunks = [];
          for (let i = 0; i < codes.length; i += 75) {
            chunks.push(codes.slice(i, i + 75));
          }
          const batchResults = await Promise.all(
            chunks.map(chunk =>
              loadNaverJsonp(`https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:${chunk.join(',')}`, 5000)
            )
          );
          const etfByCode = new Map(allEtfs.map(e => [String(e.code), e]));

          // 평일 공휴일(휴장일) 방어: 대표 ETF 중 실제 당일 체결 흔적이 있어야만 새 봉 반영
          const HOLIDAY_REF_CODES = ['069500', '360750', '379780'];
          const isTradedToday = d => {
            const aq = Number(d?.aq) || 0;
            const ov = Number(d?.ov) || 0;
            const hv = Number(d?.hv), lv = Number(d?.lv), nv = Number(d?.nv), sv = Number(d?.sv);
            return aq > 0 && ov > 0 && (hv !== lv || nv !== sv || aq > 1000);
          };
          const marketTradedToday = batchResults.some(res => {
            const datas = res?.result?.areas?.[0]?.datas;
            return Array.isArray(datas) && datas.some(d => HOLIDAY_REF_CODES.includes(String(d.cd)) && isTradedToday(d));
          });
          if (!marketTradedToday) {
            console.info('[sync] 대표 ETF 당일 체결 흔적 없음 → 휴장일로 간주, 새 봉 추가 생략');
            batchResults.length = 0;
          }

          batchResults.forEach(res => {
            const datas = res?.result?.areas?.[0]?.datas;
            if (!Array.isArray(datas)) return;
            const serverTime = res?.result?.time || Date.now();
            const tradeYmd = kstYmdFromMs(serverTime);

            datas.forEach(d => {
              // 정규장 마감 확정(CLOSE) 상태인 종목만 당일 종가로 반영
              if (d.ms !== 'CLOSE') return;
              const etf = etfByCode.get(String(d.cd));
              if (etf && applyRealtimePollItemToEtf(etf, d, tradeYmd)) {
                updatedCount++;
                if (tradeYmd > latestTradeYmd) latestTradeYmd = tradeYmd;
              }
            });
          });
        } catch (e) {}

        // 3M 수익률·시총 보조 갱신 (당일 종가 반영 시)
        if (updatedCount > 0) {
          try {
            const json = await loadNaverJsonp('https://finance.naver.com/api/sise/etfItemList.nhn', 5000);
            const list = json?.result?.etfItemList;
            if (Array.isArray(list) && list.length > 0) {
              const byCode = new Map(list.map(it => [String(it.itemcode), it]));
              allEtfs.forEach(etf => {
                const live = byCode.get(String(etf.code));
                if (!live) return;
                if (live.threeMonthEarnRate != null) etf.ret3M = Number(live.threeMonthEarnRate);
                if (live.marketSum != null) etf.marketCap = Number(live.marketSum);
              });
            }
          } catch (e) {}
        }
      }

      if (updatedCount > 0) {
        allEtfs.forEach(etf => {
          const weekHistory = getFullHistoryForEtf(etf, 'week');
          etf.miniCandles = weekHistory.slice(-52);
          if (window.KB_ETF_CATALOG && window.KB_ETF_CATALOG.analyzeWeinsteinStage) {
            etf.weinstein = window.KB_ETF_CATALOG.analyzeWeinsteinStage(etf, weekHistory);
          }
        });
        updateStageTabCounts();
        applyFiltersAndRender();
        if (activeModalCode && document.getElementById('detailModal')?.classList.contains('open')) {
          const modalEtf = allEtfs.find(x => String(x.code) === String(activeModalCode));
          if (modalEtf && activeModalData) {
            const visibleCandles = getCandlesForEtf(modalEtf, activeModalTf, activeModalYears, modalOffsetBars);
            const indicators = computeClientCandleIndicators(visibleCandles, activeModalTf);
            activeModalData = {
              ...activeModalData,
              etf: modalEtf,
              weinstein: modalEtf.weinstein,
              ...indicators
            };
            updateModalPastControls();
            renderDetailModalContent(activeModalData);
          }
        }
      }

      lastSyncedCloseDate = latestTradeYmd;
      const fullLabel = formatYmdLabel(latestTradeYmd);
      const mdLabel = formatShortMd(latestTradeYmd);
      const isTodayClosed = afterCloseWeekday && latestTradeYmd >= todayYmd;
      const closeTitle = isTodayClosed ? '당일 확정 종가' : '확정 종가';

      if (syncEl) {
        syncEl.textContent = `(🟢 ${closeTitle} · ${fullLabel} 마감 기준)`;
      }
      if (btn) {
        if (manual) {
          btn.textContent = `✅ ${closeTitle} (${mdLabel})`;
          btn.disabled = false;
          setTimeout(() => {
            btn.textContent = `종가 기준 (${mdLabel})`;
          }, 2500);
        } else {
          btn.textContent = mdLabel ? `종가 기준 (${mdLabel})` : '종가 시세 갱신';
        }
      }
    } finally {
      isSyncingLive = false;
    }
  }

  // 장중부터 앱을 켜둔 경우, 오후 15:36 장마감 직후 자동으로 당일 종가를 1회 반영
  function startAutoMarketSyncTimer() {
    setInterval(() => {
      if (document.hidden) return;
      const { dow, mins, ymd } = getKstClock();
      if (dow >= 1 && dow <= 5 && mins >= 15 * 60 + 36 && lastSyncedCloseDate < ymd) {
        syncRealtimeNaverData(false);
      }
    }, 3 * 60 * 1000);
  }

  // Fetch ETF List + Real KRX Candles (Works 100% Standalone on Firebase/GitHub Pages + Daily Auto-Sync + Live Real-Time Sync)
  async function loadEtfList(timeframe = currentTimeframe) {
    const syncEl = document.getElementById('syncBadgeText');
    if (syncEl) syncEl.textContent = '(KRX 실제 차트 데이터 로딩 중...)';

    updateMaLegendText(timeframe);
    if (timeframe === 'day') {
      await ensureRealDailyCandlesLoaded();
    } else {
      ensureRealDailyCandlesLoaded();
    }

    // 1. Instant client-side load from bundled real KRX candle database (kb-etf-real-week.js + kb-etf-data.js)
    if (window.KB_ETF_CATALOG && Array.isArray(window.KB_ETF_CATALOG.KB_PENSION_ETFS)) {
      const localItems = window.KB_ETF_CATALOG.KB_PENSION_ETFS.map(etf => {
        const weekHistory = getFullHistoryForEtf(etf, 'week');
        const weekCandles52 = weekHistory.slice(-52);
        const weinstein = window.KB_ETF_CATALOG.analyzeWeinsteinStage
          ? window.KB_ETF_CATALOG.analyzeWeinsteinStage(etf, weekHistory)
          : null;
        return {
          ...etf,
          miniCandles: weekCandles52,
          weinstein
        };
      });
      applyCatalogData(localItems, 'real-krx-catalog', timeframe);
    }

    // 2. If running on local Node server (localhost), use local API; otherwise always run remote daily snapshot + live Naver sync!
    const isLocalHost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (isLocalHost) {
      try {
        const res = await fetch(`/api/kb-etf/list?timeframe=${encodeURIComponent(timeframe)}`);
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.items) && data.items.length > 0) {
            applyCatalogData(data.items, data.source, timeframe);
            syncRealtimeNaverData(false);
            return;
          }
        }
      } catch (err) {}
    }

    // 3. Static hosting (Firebase Hosting / GitHub Pages): sync latest finalized closing snapshot (and today's close after 15:35)
    await syncRealtimeNaverData(false);
  }

  function updateSavedCounts() {
    const cntSaved = document.getElementById('cntSaved');
    if (cntSaved) cntSaved.textContent = savedCodes.length;
    const statCompare = document.getElementById('statCompareCount');
    if (statCompare) {
      statCompare.textContent = savedCodes.length;
    }
    renderFloatingDock();
  }

  function renderFilterChips() {
    // 1. Managers (키움증권 거래 가능 전 운용사)
    const managersOrder = [
      { key: 'ALL', label: '전체 운용사' },
      { key: 'KODEX', label: 'KODEX (삼성)' },
      { key: 'TIGER', label: 'TIGER (미래에셋)' },
      { key: 'RISE', label: 'RISE (KB)' },
      { key: 'ACE', label: 'ACE (한국투자)' },
      { key: 'SOL', label: 'SOL (신한)' },
      { key: 'PLUS', label: 'PLUS (한화)' },
      { key: 'KIWOOM', label: 'KIWOOM·KOSEF (키움)' },
      { key: 'HANARO', label: 'HANARO (NH)' },
      { key: 'TIMEFOLIO', label: 'TIMEFOLIO' },
      { key: 'WON', label: 'WON (우리)' },
      { key: '1Q', label: '1Q (하나)' },
      { key: 'KoAct', label: 'KoAct (삼성액티브)' },
      { key: 'UNICORN', label: 'UNICORN (현대차)' },
      { key: '기타운용사', label: '기타 운용사' }
    ];

    const mgrCounts = {};
    for (const item of allEtfs) {
      mgrCounts[item.manager] = (mgrCounts[item.manager] || 0) + 1;
    }

    elManagerRow.innerHTML = `<span class="chip-row-label">운용사</span>` + managersOrder.map(m => {
      const cnt = m.key === 'ALL' ? allEtfs.length : (mgrCounts[m.key] || 0);
      if (m.key !== 'ALL' && cnt === 0) return '';
      const active = currentManager === m.key ? 'active' : '';
      return `<button type="button" class="filter-chip ${active}" data-mgr="${m.key}">${m.label} (${cnt})</button>`;
    }).join('');

    elManagerRow.querySelectorAll('.filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        currentManager = btn.dataset.mgr;
        singleActiveIndex = 0;
        renderFilterChips();
        applyFiltersAndRender();
      });
    });

    // 2. Categories
    const categoriesOrder = [
      'ALL',
      '미국대표지수',
      'AI/반도체/빅테크',
      '배당/커버드콜',
      '국내대표지수',
      '국내섹터/테마',
      '국내배당/가치',
      '글로벌/테마',
      '채권형(안전자산)',
      '금리/파킹형(안전자산)',
      '채권혼합(안전자산)',
      'TDF/자산배분(안전자산)',
      '리츠/인프라',
      '레버리지/인버스'
    ];

    const catCounts = {};
    for (const item of allEtfs) {
      catCounts[item.category] = (catCounts[item.category] || 0) + 1;
    }

    elCategoryRow.innerHTML = `<span class="chip-row-label">섹터·테마</span>` + categoriesOrder.map(cat => {
      const cnt = cat === 'ALL' ? allEtfs.length : (catCounts[cat] || 0);
      if (cat !== 'ALL' && cnt === 0) return '';
      const label = cat === 'ALL' ? '전체 섹터' : cat;
      const active = currentCategory === cat ? 'active' : '';
      return `<button type="button" class="filter-chip ${active}" data-cat="${cat}">${label} (${cnt})</button>`;
    }).join('');

    elCategoryRow.querySelectorAll('.filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        currentCategory = btn.dataset.cat;
        singleActiveIndex = 0;
        renderFilterChips();
        applyFiltersAndRender();
      });
    });
  }

  function updateStageTabCounts() {
    const leaderList = allEtfs.filter(x => x.isClusterLeader);
    const setCnt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setCnt('cntLeaderMode', leaderList.length || allEtfs.length);
    setCnt('cntAllMode', allEtfs.length);

    const basePool = (dedupMode === 'LEADER' && leaderList.length > 0) ? leaderList : allEtfs;
    const stCounts = { STAGE_2A: 0, STAGE_2B: 0, STAGE_1: 0, STAGE_3: 0, STAGE_4: 0 };
    let fresh2ACount = 0;
    let fresh4Count = 0;

    basePool.forEach(x => {
      if (x.weinstein) {
        if (stCounts[x.weinstein.stage] != null) stCounts[x.weinstein.stage]++;
        if (x.weinstein.isFresh2A) fresh2ACount++;
        if (x.weinstein.isFresh4) fresh4Count++;
      }
    });

    setCnt('cntStageAll', basePool.length);
    setCnt('cntFresh2A', fresh2ACount);
    setCnt('cntFresh4', fresh4Count);
    setCnt('cntStage2A', stCounts.STAGE_2A);
    setCnt('cntStage2B', stCounts.STAGE_2B);
    setCnt('cntStage1', stCounts.STAGE_1);
    setCnt('cntStage3', stCounts.STAGE_3);
    setCnt('cntStage4', stCounts.STAGE_4);
  }

  // 4번: 동일 기초자산·테마 내 경쟁 운용사 최저 보수(수수료) & 배당률 자동 비교표 생성
  function buildPeerComparisonHtml(etf) {
    if (!etf) return '';
    let peers = allEtfs.filter(x => x.clusterKey && x.clusterKey === etf.clusterKey);
    if (peers.length <= 1) {
      peers = allEtfs
        .filter(x => x.category === etf.category)
        .sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0))
        .slice(0, 5);
    } else {
      peers = peers.slice().sort((a, b) => {
        const av = hasNum(a.fee), bv = hasNum(b.fee);
        if (av !== bv) return av ? -1 : 1;
        return (av ? Number(a.fee) - Number(b.fee) : 0) || (b.marketCap || 0) - (a.marketCap || 0);
      }).slice(0, 6);
    }
    if (peers.length <= 1) return '';

    const feeVals = peers.filter(p => hasNum(p.fee)).map(p => Number(p.fee));
    const divVals = peers.filter(p => hasNum(p.divYield)).map(p => Number(p.divYield));
    const minFee = feeVals.length ? Math.min(...feeVals) : null;
    const maxDiv = divVals.length ? Math.max(...divVals) : null;
    const maxCap = Math.max(...peers.map(p => Number(p.marketCap ?? 0)));
    const clusterTitle = etf.clusterLabel || etf.category;

    const rowsHtml = peers.map(p => {
      const isCur = p.code === etf.code;
      const isLowFee = minFee != null && hasNum(p.fee) && Number(p.fee) === minFee;
      const isHighDiv = maxDiv != null && maxDiv >= 1.2 && hasNum(p.divYield) && Number(p.divYield) === maxDiv;
      const isTopCap = maxCap > 0 && Number(p.marketCap ?? 0) === maxCap;
      return `
        <tr class="peer-row ${isCur ? 'current-peer' : ''}" data-peer-code="${p.code}" title="클릭하면 ${p.name} 차트로 즉시 전환됩니다">
          <td style="font-weight:${isCur ? '700' : '600'}; color:${isCur ? '#f0b90b' : '#eaecef'};">
            <span class="mgr-badge mgr-${p.manager}" style="font-size:9.5px; padding:1px 5px; margin-right:4px;">${p.manager}</span>
            ${p.name} <small style="color:#848e9c; font-weight:500;">${p.code}</small>
            ${isTopCap ? '<span class="peer-tag top-cap">시총 1위</span>' : ''}
          </td>
          <td style="font-weight:700; color:${isLowFee ? '#0ecb81' : hasNum(p.fee) ? '#eaecef' : '#848e9c'}; white-space:nowrap;">
            ${fmtFee(p.fee)}
            ${isLowFee ? '<span class="peer-tag low-fee">최저</span>' : ''}
          </td>
          <td style="font-weight:700; color:${isHighDiv ? '#f0b90b' : hasNum(p.divYield) ? '#eaecef' : '#848e9c'}; white-space:nowrap;">
            ${fmtDiv(p.divYield)}
            ${isHighDiv ? '<span class="peer-tag high-div">최고</span>' : ''}
          </td>
          <td class="${colorClass(p.ret3M)}" style="font-weight:700; white-space:nowrap;">
            ${fmtPct(p.ret3M, 1)}
          </td>
          <td style="color:#848e9c; white-space:nowrap; text-align:right;">
            ${fmtNum(p.marketCap || 0)}억
          </td>
        </tr>
      `;
    }).join('');

    return `
      <div class="peer-compare-box">
        <div class="peer-compare-header">
          <span class="peer-compare-title">같은 테마 ETF 비교 <b style="color:#f0b90b; font-weight:700;">${clusterTitle}</b> <span style="color:#848e9c; font-weight:500;">${peers.length}종</span></span>
          <span class="peer-compare-sub">행을 누르면 해당 ETF로 전환</span>
        </div>
        <div style="overflow-x:auto;">
          <table class="peer-table">
            <thead>
              <tr>
                <th>종목</th>
                <th>총보수 (연)</th>
                <th>분배율 (연)</th>
                <th>3개월</th>
                <th style="text-align:right;">시가총액</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function applyFiltersAndRender() {
    const q = searchQuery.trim().toUpperCase();

    filteredEtfs = allEtfs.filter(item => {
      // 1번: 중복 제거 대표 대장주 모드 (검색어가 없고 운용사 전체일 때 대표 대장주만 필터링)
      if (dedupMode === 'LEADER' && !q && currentManager === 'ALL' && item.isClusterLeader === false) {
        return false;
      }

      if (currentAssetTab === 'CORE' && !item.kbCore) return false;
      if (currentAssetTab === 'SAFE' && item.assetClass !== 'SAFE') return false;
      if (currentAssetTab === 'RISK' && item.assetClass !== 'RISK') return false;
      if (currentAssetTab === 'SAVED' && !savedCodes.includes(item.code)) return false;

      // 2번: 금주 신규 2A 돌파 / 신규 4단계 이탈 시그널 탭 및 4단계 필터
      if (currentStage === 'FRESH_2A') {
        if (!item.weinstein || !item.weinstein.isFresh2A) return false;
      } else if (currentStage === 'FRESH_4') {
        if (!item.weinstein || !item.weinstein.isFresh4) return false;
      } else if (currentStage !== 'ALL') {
        if (!item.weinstein || item.weinstein.stage !== currentStage) return false;
      }

      if (currentManager !== 'ALL' && item.manager !== currentManager) return false;
      if (currentCategory !== 'ALL' && item.category !== currentCategory) return false;

      if (q) {
        const stTxt = item.weinstein ? `${item.weinstein.stageBadge} ${item.weinstein.stageNameFull}` : '';
        const clTxt = item.clusterLabel || '';
        const hay = `${item.name} ${item.code} ${item.manager} ${item.category} ${clTxt} ${item.desc || ''} ${stTxt}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Sort
    filteredEtfs.sort((a, b) => {
      if (currentSort === 'weinstein') {
        const sa = a.weinstein?.weinsteinScore ?? 50;
        const sb = b.weinstein?.weinsteinScore ?? 50;
        if (sb !== sa) return sb - sa;
        return (b.ret1M || 0) - (a.ret1M || 0);
      }
      if (currentSort === 'mansfieldRS') {
        return (b.weinstein?.mansfieldRS ?? 0) - (a.weinstein?.mansfieldRS ?? 0);
      }
      if (currentSort === 'kbCore') {
        if (a.kbCore !== b.kbCore) return a.kbCore ? -1 : 1;
        return (b.ret3M || 0) - (a.ret3M || 0);
      }
      if (currentSort === 'ret3M') return (b.ret3M || 0) - (a.ret3M || 0);
      if (currentSort === 'ret1Y') return (b.ret1Y || 0) - (a.ret1Y || 0);
      if (currentSort === 'ret1M') return (b.ret1M || 0) - (a.ret1M || 0);
      if (currentSort === 'changePct') return (b.changePct || 0) - (a.changePct || 0);
      if (currentSort === 'divYield') {
        const av = hasNum(a.divYield), bv = hasNum(b.divYield);
        if (av !== bv) return av ? -1 : 1;
        return av ? Number(b.divYield) - Number(a.divYield) : 0;
      }
      if (currentSort === 'feeAsc') {
        const av = hasNum(a.fee), bv = hasNum(b.fee);
        if (av !== bv) return av ? -1 : 1;
        return av ? Number(a.fee) - Number(b.fee) : 0;
      }
      return 0;
    });

    document.getElementById('filteredCountText').textContent = filteredEtfs.length;

    const badgeWrap = document.getElementById('activeFilterBadges');
    if (badgeWrap) {
      let bHtml = '';
      if (currentManager !== 'ALL') {
        bHtml += `<button type="button" class="btn-card-act active" data-clear-mgr="1" style="margin-right:4px;">${currentManager} ✕</button>`;
      }
      if (currentCategory !== 'ALL') {
        bHtml += `<button type="button" class="btn-card-act active" data-clear-cat="1" style="margin-right:4px;">${currentCategory} ✕</button>`;
      }
      badgeWrap.innerHTML = bHtml;
      badgeWrap.querySelectorAll('[data-clear-mgr]').forEach(b => {
        b.addEventListener('click', () => {
          currentManager = 'ALL';
          renderFilterChips();
          applyFiltersAndRender();
        });
      });
      badgeWrap.querySelectorAll('[data-clear-cat]').forEach(b => {
        b.addEventListener('click', () => {
          currentCategory = 'ALL';
          renderFilterChips();
          applyFiltersAndRender();
        });
      });
    }

    const singleDeckBar = document.getElementById('singleDeckBar');
    const singleSelect = document.getElementById('singleSelectEtf');
    const singlePosBadge = document.getElementById('singlePosBadge');

    if (currentGridCols === 1) {
      // 1열 1행 모드: 한 화면에 딱 1개 종목만 크게 표시!
      elLoadMoreWrap.style.display = 'none';
      if (singleDeckBar) {
        singleDeckBar.style.display = filteredEtfs.length > 0 ? 'flex' : 'none';
      }
      if (singleActiveIndex >= filteredEtfs.length) singleActiveIndex = 0;
      if (singleActiveIndex < 0) singleActiveIndex = Math.max(0, filteredEtfs.length - 1);

      if (singlePosBadge) {
        singlePosBadge.textContent = filteredEtfs.length > 0
          ? `${singleActiveIndex + 1} / ${filteredEtfs.length}`
          : '0 / 0';
      }
      if (singleSelect && filteredEtfs.length > 0) {
        singleSelect.innerHTML = filteredEtfs.map((e, idx) => {
          const st = e.weinstein ? e.weinstein.stageShort : '';
          return `<option value="${idx}" ${idx === singleActiveIndex ? 'selected' : ''}>[${idx + 1}번 · ${st}] ${e.name} (${e.code}) · ${fmtNum(e.price)}원 (${fmtPct(e.changePct, 2)})</option>`;
        }).join('');
      }
      const oneList = filteredEtfs.length > 0 ? [filteredEtfs[singleActiveIndex]] : [];
      renderGridCards(oneList);
      return;
    }

    if (singleDeckBar) {
      singleDeckBar.style.display = 'none';
    }

    const visibleList = showAllCards ? filteredEtfs : filteredEtfs.slice(0, INITIAL_VISIBLE_LIMIT);
    if (!showAllCards && filteredEtfs.length > INITIAL_VISIBLE_LIMIT) {
      elLoadMoreWrap.style.display = 'block';
      elBtnShowAll.textContent = `나머지 ${filteredEtfs.length - INITIAL_VISIBLE_LIMIT}개 ETF 차트 모두 펼치기 (총 ${filteredEtfs.length}종 한눈에 보기)`;
    } else {
      elLoadMoreWrap.style.display = 'none';
    }

    renderGridCards(visibleList);
  }

  function stepSingleEtf(delta) {
    if (filteredEtfs.length === 0) return;
    singleActiveIndex = (singleActiveIndex + delta + filteredEtfs.length) % filteredEtfs.length;
    applyFiltersAndRender();
  }

  const activeResizeObservers = [];
  function renderGridCards(list) {
    // 이전 렌더의 ResizeObserver 전부 해제 (메모리 누수 방지)
    activeResizeObservers.forEach(ro => { try { ro.disconnect(); } catch (e) {} });
    activeResizeObservers.length = 0;
    if (list.length === 0) {
      elGrid.innerHTML = `
        <div class="grid-empty-state">
          <p class="ges-title">조건에 맞는 ETF가 없어요</p>
          <p class="ges-sub">검색어를 지우거나 필터를 초기화해 보세요.</p>
        </div>
      `;
      return;
    }

    const tfLabel = currentTimeframe === 'month' ? '월봉' : currentTimeframe === 'week' ? '주봉' : '일봉';
    const isDay = currentTimeframe === 'day';
    const maTitle = isDay ? '이평 21·50·150·200' : '이평 12·20·30·40';
    const volTitle = isDay ? '거래량 50' : '거래량 10';

    elGrid.innerHTML = list.map(etf => {
      const w = etf.weinstein || {
        stage: 'STAGE_2B',
        stageBadge: '📈 2단계 상승',
        distFromMa30Pct: 2.1,
        ma30SlopeLabel: '우상향 ↗',
        mansfieldRS: 3.5,
        supportPrice: Math.round((etf.price || 15000) * 0.97)
      };
      const rsColor = w.mansfieldRS >= 0 ? '#0ecb81' : '#f6465d';
      const distColor = w.distFromMa30Pct >= 0 ? '#0ecb81' : '#f6465d';
      const rsBench = w.rsBenchmark || '';
      const freshHtml = w.isFresh2A
        ? `<span class="fresh-signal-badge up">${w.fresh2ALabel || '금주 신규 2A 돌파'}</span>`
        : w.isFresh4
          ? `<span class="fresh-signal-badge dn">${w.fresh4Label || '금주 30주선 이탈 경고'}</span>`
          : '';
      const peerCompareHtml = (currentGridCols === 1 || currentGridCols === 10)
        ? buildPeerComparisonHtml(etf)
        : '';

      const inCompare = savedCodes.includes(etf.code);

      return `
        <article class="etf-card${inCompare ? ' in-compare' : ''}" data-code="${etf.code}">
          <div class="card-top-badges">
            <div class="badge-group-left">
              <span class="stage-badge stage-${w.stage}">${w.stageBadge}</span>
              ${freshHtml}
              <span class="mgr-badge mgr-${etf.manager}">${etf.manager}</span>
              ${etf.clusterLabel ? `<span class="card-cluster-label">${etf.clusterLabel}</span>` : ''}
            </div>
            <div class="card-top-right">
              <span class="etf-code">${etf.code}</span>
              <button type="button"
                class="btn-toggle-compare${inCompare ? ' active' : ''}"
                data-code="${etf.code}"
                aria-pressed="${inCompare ? 'true' : 'false'}"
                title="${inCompare ? '비교함에서 제외' : '비교함에 담기 (최대 6종목)'}">${inCompare ? '✓ 비교됨' : '+ 비교'}</button>
            </div>
          </div>

          <div class="card-title-row">
            <h3 class="etf-name" title="${etf.name}">${etf.name}</h3>
          </div>

          <div class="card-price-row">
            <span class="etf-price">${fmtNum(etf.price)}<small class="etf-price-unit">원</small></span>
            <span class="etf-chg ${badgeChgClass(etf.changePct)}">${fmtPct(etf.changePct, 2)}</span>
            <span class="card-tf-meta">${tfLabel} · ${currentYears >= 4 ? '전체' : currentYears + '년'} <i>${maTitle} · ${volTitle}</i></span>
          </div>

          <div class="mini-chart-wrap" data-code="${etf.code}">
            <canvas class="mini-chart-canvas" id="canvas-${etf.code}"></canvas>
          </div>

          <div class="card-weinstein-bar">
            <span title="30주 이동평균선 대비 이격 (${w.ma30SlopeLabel})">30주선 <b style="color:${distColor};">${fmtPct(w.distFromMa30Pct, 1)}</b><small class="ma-slope">${w.ma30SlopeLabel || ''}</small></span>
            <span title="맨스필드 상대강도${rsBench ? ` · 벤치마크 ${rsBench}` : ''}">RS <b style="color:${rsColor};">${w.mansfieldRS >= 0 ? '+' : ''}${w.mansfieldRS}</b>${rsBench ? `<small class="rs-bench">vs ${rsBench}</small>` : ''}</span>
            <span title="손절(지지) 기준가">손절 <b style="color:#eaecef;">${fmtNum(w.stopLossPrice || w.supportPrice)}</b></span>
          </div>

          <div class="card-metrics-grid">
            <div class="metric-cell">
              <span class="m-lbl">1개월</span>
              <span class="m-val ${colorClass(etf.ret1M)}">${fmtPct(etf.ret1M, 1)}</span>
            </div>
            <div class="metric-cell">
              <span class="m-lbl">3개월</span>
              <span class="m-val ${colorClass(etf.ret3M)}">${fmtPct(etf.ret3M, 1)}</span>
            </div>
            <div class="metric-cell">
              <span class="m-lbl">6개월</span>
              <span class="m-val ${colorClass(etf.ret6M)}">${fmtPct(etf.ret6M, 1)}</span>
            </div>
            <div class="metric-cell">
              <span class="m-lbl">1년</span>
              <span class="m-val ${colorClass(etf.ret1Y)}">${fmtPct(etf.ret1Y, 1)}</span>
            </div>
          </div>

          ${peerCompareHtml}

          <div class="card-footer-meta">
            <span>분배율 <b style="color:${hasNum(etf.divYield) ? '#f0b90b' : '#848e9c'};">연 ${fmtDiv(etf.divYield)}</b></span>
            <span>총보수 <b style="color:#eaecef;">연 ${fmtFee(etf.fee)}</b></span>
          </div>

          ${currentGridCols === 1 ? `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding-top:6px; border-top:1px solid #1e2329;">
            <button type="button" class="btn-single-nav btn-card-prev-etf">◀ 이전 종목</button>
            <button type="button" class="btn-card-act" style="padding:6px 12px; font-size:11.5px; font-weight:600; color:#848e9c; border-color:#262b36; background:#0b0e11;">
              차트를 탭하면 상세 분석 · <b style="color:#eaecef; font-weight:700;">${singleActiveIndex + 1}</b> / ${filteredEtfs.length}
            </button>
            <button type="button" class="btn-single-nav btn-card-next-etf">다음 종목 ▶</button>
          </div>
          ` : ''}
        </article>
      `;
    }).join('');

    // Attach click events & draw MTS canvases with ResizeObserver for 1:1 crisp aspect ratio
    const drawCardCanvas = (etf) => {
      const canvas = document.getElementById(`canvas-${etf.code}`);
      if (!canvas) return;
      const candles = getCandlesForEtf(etf, currentTimeframe, currentYears);
      drawMtsChart(canvas, candles, {
        etf,
        timeframe: currentTimeframe,
        years: currentYears,
        style: currentChartStyle,
        weinstein: etf.weinstein,
        isDetail: false
      });
    };

    requestAnimationFrame(() => {
      for (const etf of list) {
        drawCardCanvas(etf);
        const wrap = document.querySelector(`.mini-chart-wrap[data-code="${etf.code}"]`);
        if (wrap && typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => drawCardCanvas(etf));
          ro.observe(wrap);
          activeResizeObservers.push(ro);
        }
      }
    });

    elGrid.querySelectorAll('.etf-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (
          e.target.closest('.btn-toggle-compare') ||
          e.target.closest('.btn-card-prev-etf') ||
          e.target.closest('.btn-card-next-etf') ||
          e.target.closest('.peer-row')
        ) return;
        const code = card.dataset.code;
        openDetailModal(code, currentTimeframe, currentYears);
      });
    });

    // 4번: 동일 테마 비교표에서 경쟁 ETF 클릭 시 해당 ETF 차트로 바로 전환
    elGrid.querySelectorAll('.peer-row[data-peer-code]').forEach(row => {
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        const targetCode = row.dataset.peerCode;
        if (!targetCode) return;
        const targetIdxInFiltered = filteredEtfs.findIndex(x => x.code === targetCode);
        if (targetIdxInFiltered >= 0) {
          singleActiveIndex = targetIdxInFiltered;
          applyFiltersAndRender();
        } else {
          // 대표 대장주 모드여서 숨겨진 경쟁사 종목인 경우 전체 모드로 전환하거나 상세모달을 즉시 오픈
          dedupMode = 'ALL';
          document.querySelectorAll('#dedupModeGroup button').forEach(b => {
            b.classList.toggle('active', b.dataset.dedup === 'ALL');
          });
          updateStageTabCounts();
          applyFiltersAndRender();
          const newIdx = filteredEtfs.findIndex(x => x.code === targetCode);
          if (newIdx >= 0) {
            singleActiveIndex = newIdx;
            applyFiltersAndRender();
          }
        }
      });
    });

    elGrid.querySelectorAll('.btn-card-prev-etf').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        stepSingleEtf(-1);
      });
    });

    elGrid.querySelectorAll('.btn-card-next-etf').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        stepSingleEtf(1);
      });
    });

    // 카드 헤더 '+ 비교' 버튼: 카드 click(상세모달 오픈)으로 전파되지 않도록 차단
    elGrid.querySelectorAll('.btn-toggle-compare').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const code = btn.dataset.code;
        if (code) toggleSavedCode(code);
      });
    });
  }

  function fmtVolK(v) {
    const k = Math.round((Number(v) || 0) / 1000);
    return `${k.toLocaleString('ko-KR')}K`;
  }

  function shortDateLabel(dateStr, years = 1) {
    if (!dateStr) return '';
    // dateStr is YYYY-MM-DD
    const parts = String(dateStr).split('-');
    if (parts.length < 3) return dateStr;
    return years >= 2 ? `${parts[0].slice(2)}/${parts[1]}` : `${parts[1]}/${parts[2]}`;
  }

  // Pro Black Terminal Chart Renderer (Binance / TradingView Pro Style on Pure Black #06080a Background)
  function drawMtsChart(canvas, rawCandles, opts = {}) {
    if (!canvas || !rawCandles || rawCandles.length === 0) return;
    const tf = opts.timeframe || currentTimeframe;
    const style = opts.style || currentChartStyle || 'candle';
    const isDetail = Boolean(opts.isDetail);
    const hoverIdx = opts.hoverIndex != null ? opts.hoverIndex : -1;
    const isDay = tf === 'day';
    const isGlobalPalette = candlePalette === 'global';
    // Design tokens (kb-etf.css :root 와 동일) — emerald / crimson / sky / gold / neutral
    const UP_RGB = isGlobalPalette ? '14, 203, 129' : '246, 70, 93';
    const DN_RGB = isGlobalPalette ? '246, 70, 93' : '56, 189, 248';
    const upColor = `rgb(${UP_RGB})`;
    const dnColor = `rgb(${DN_RGB})`;
    const upVolColor = `rgba(${UP_RGB}, 0.34)`;
    const dnVolColor = `rgba(${DN_RGB}, 0.34)`;
    const FONT = '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const font = (weight, size) => `${weight} ${size}px ${FONT}`;
    const C_TEXT = '#eaecef';
    const C_MUTED = '#848e9c';
    const C_GOLD = '#f0b90b';
    const roundRectPath = (x, y, rw, rh, r) => {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, rw, rh, r);
      else ctx.rect(x, y, rw, rh);
    };

    // Ensure indicators ma1..ma4 and volMa exist on every candle
    const candles = (rawCandles[0] && rawCandles[0].ma1 != null && rawCandles[0].volMa != null)
      ? rawCandles
      : computeClientCandleIndicators(rawCandles, tf).candles;

    const dpr = window.devicePixelRatio || 1;
    const parent = canvas.parentElement;
    const rect = (parent || canvas).getBoundingClientRect();
    const w = Math.max(280, Math.round(rect.width || (parent && parent.clientWidth) || (isDetail ? 960 : 640)));
    const h = Math.max(240, Math.round(rect.height || (parent && parent.clientHeight) || (isDetail ? 450 : 420)));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Pure Matte Black Background (#06080a)
    ctx.fillStyle = '#06080a';
    ctx.fillRect(0, 0, w, h);

    const padLeft = isDetail ? 14 : (w < 460 ? 8 : 12);
    const padRight = isDetail ? 78 : (w < 460 ? 60 : 68);
    const headerH = isDetail ? 24 : 20;
    const dateStripH = isDetail ? 38 : 34; // Row 1: Date timestamps, Row 2: Vol & Volume MA readout
    const priceTop = headerH;
    const priceH = Math.round((h - headerH - dateStripH) * 0.72);
    const dateTop = priceTop + priceH;
    const volTop = dateTop + dateStripH;
    const volH = Math.max(30, h - volTop - 6);
    const plotW = Math.max(60, w - padLeft - padRight);

    // Compute min/max price (including MAs) & max volume
    let minP = Infinity;
    let maxP = -Infinity;
    let maxHigh = -Infinity;
    let minLow = Infinity;
    let highIdx = 0;
    let lowIdx = 0;
    let maxVol = 1;
    let minVol = Infinity;

    candles.forEach((c, idx) => {
      if (c.high > maxHigh) { maxHigh = c.high; highIdx = idx; }
      if (c.low < minLow) { minLow = c.low; lowIdx = idx; }
      if (c.high > maxP) maxP = c.high;
      if (c.low < minP) minP = c.low;
      for (const k of ['ma1', 'ma2', 'ma3', 'ma4']) {
        const mv = c[k];
        if (mv != null && mv > 0) {
          if (mv > maxP) maxP = mv;
          if (mv < minP) minP = mv;
        }
      }
      if (c.volume > maxVol) maxVol = c.volume;
      if (c.volume > 0 && c.volume < minVol) minVol = c.volume;
      if (c.volMa > maxVol) maxVol = c.volMa;
    });
    if (!isFinite(minVol)) minVol = 0;

    if (maxP <= minP) maxP = minP + 10;
    const rawRange = maxP - minP;
    const paddedMaxP = maxP + rawRange * 0.10;
    const paddedMinP = Math.max(0, minP - rawRange * 0.10);
    const pRange = Math.max(1, paddedMaxP - paddedMinP);

    const toY = (val) => priceTop + priceH - ((val - paddedMinP) / pRange) * priceH;
    const toVolY = (v) => volTop + volH - Math.min(1, Math.max(0, v / (maxVol * 1.08))) * (volH - 6);
    const stepX = plotW / candles.length;

    // Right price-axis column starts here (padRight 영역 — 좌표계는 그대로 유지)
    const axisX = w - padRight;
    const axisLabelX = axisX + 8;

    // 2. Hairline dotted horizontal grid — rgba(255,255,255,0.045)
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    const gridRows = 4;
    for (let r = 1; r <= gridRows; r++) {
      const gy = Math.round(priceTop + (priceH / (gridRows + 1)) * r) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(axisX, gy);
      ctx.stroke();
    }
    // Volume pane mid guide
    const volMidY = Math.round(volTop + volH * 0.5) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, volMidY);
    ctx.lineTo(axisX, volMidY);
    ctx.stroke();
    ctx.restore();

    // Right price-axis separator (rgba(255,255,255,0.06))
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(axisX) + 0.5, 0);
    ctx.lineTo(Math.round(axisX) + 0.5, h);
    ctx.stroke();

    // Subtle center watermark
    if (opts.etf) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.026)';
      ctx.textAlign = 'center';
      ctx.font = font(800, isDetail ? 26 : 21);
      ctx.fillText(`KB ETF · ${opts.etf.code}`, padLeft + plotW * 0.5, priceTop + priceH * 0.48);
      ctx.font = font(700, isDetail ? 14 : 12);
      ctx.fillText(opts.etf.name, padLeft + plotW * 0.5, priceTop + priceH * 0.48 + (isDetail ? 22 : 18));
      ctx.restore();
    }

    // 3. Date row & volume readout strip
    const dateSplits = plotW < 260 ? 2 : (isDetail ? 3 : 2);
    ctx.font = font(500, isDetail ? 11 : 10.5);
    ctx.fillStyle = C_MUTED;
    ctx.textAlign = 'center';

    let lastDrawnX = -999;
    for (let d = 1; d <= dateSplits; d++) {
      const idx = Math.min(candles.length - 1, Math.floor((candles.length / (dateSplits + 0.6)) * d));
      const gx = Math.round(padLeft + idx * stepX + stepX * 0.5);
      const rawDate = candles[idx]?.date || '';
      if (gx - lastDrawnX >= 95) {
        ctx.fillText(rawDate, gx, dateTop + 13);
        lastDrawnX = gx;
      }
    }

    // Hairline between date row and volume header
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, dateTop + 19.5);
    ctx.lineTo(w, dateTop + 19.5);
    ctx.stroke();

    // Volume header: "Vol 284K   MA(10) 316K"
    const lastC = candles[candles.length - 1];
    const volTargetIdx = (isDetail && hoverIdx >= 0 && hoverIdx < candles.length) ? hoverIdx : candles.length - 1;
    const vc = candles[volTargetIdx] || lastC;
    const volPeriodNum = isDay ? 50 : 10;
    ctx.font = font(600, isDetail ? 11 : 10.5);
    ctx.textAlign = 'left';
    let vx = padLeft;
    const vyText = dateTop + 33;
    ctx.fillStyle = C_MUTED;
    ctx.fillText('Vol ', vx, vyText);
    vx += ctx.measureText('Vol ').width;
    ctx.fillStyle = C_TEXT;
    const vTxt1 = `${fmtVolK(vc.volume)}    `;
    ctx.fillText(vTxt1, vx, vyText);
    vx += ctx.measureText(vTxt1).width;
    ctx.fillStyle = C_GOLD;
    ctx.fillText(`MA(${volPeriodNum}) ${fmtVolK(vc.volMa || vc.volume)}`, vx, vyText);

    // 4. Top-left MA readout (가격축 침범 시 뒤쪽 항목 생략)
    const maPeriods = isDay ? ['21', '50', '150', '200'] : ['12', '20', '30', '40'];
    const maColors = [C_GOLD, '#e879f9', '#38bdf8', '#818cf8'];
    const maKeys = ['ma1', 'ma2', 'ma3', 'ma4'];
    ctx.font = font(600, isDetail ? 11 : 10);
    ctx.textAlign = 'left';
    let lx = padLeft;
    const ly = isDetail ? 15 : 14;
    for (let idx = 0; idx < maPeriods.length; idx++) {
      const mVal = vc[maKeys[idx]];
      const label = `MA${maPeriods[idx]} ${mVal ? fmtNum(mVal) : '-'}`;
      const lw = ctx.measureText(label).width;
      if (lx + lw > axisX - 4) break;
      ctx.fillStyle = maColors[idx];
      ctx.fillText(label, lx, ly);
      lx += lw + (isDetail ? 12 : 9);
    }

    // 5. Area / Candles / OHLC bars & volume
    if (style === 'area') {
      const firstClose = candles[0].close;
      const lastClose = candles[candles.length - 1].close;
      const areaRgb = lastClose >= firstClose ? UP_RGB : DN_RGB;
      const grad = ctx.createLinearGradient(0, priceTop, 0, dateTop);
      grad.addColorStop(0, `rgba(${areaRgb}, 0.24)`);
      grad.addColorStop(1, 'rgba(6, 8, 10, 0)');

      ctx.beginPath();
      candles.forEach((c, i) => {
        const cx = padLeft + i * stepX + stepX * 0.5;
        const cy = toY(c.close);
        if (i === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.strokeStyle = `rgb(${areaRgb})`;
      ctx.lineWidth = 1.8;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.lineTo(padLeft + (candles.length - 1) * stepX + stepX * 0.5, dateTop);
      ctx.lineTo(padLeft + stepX * 0.5, dateTop);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }

    const isLarge = isDetail || currentGridCols === 1 || currentGridCols === 10;
    const barW = Math.max(2.0, Math.min(isLarge ? 11 : 7.5, stepX * 0.62));
    const tickW = Math.max(1.4, Math.min(isLarge ? 5 : 3.5, stepX * 0.42));

    // Volume first (muted), then candles on top
    candles.forEach((c, i) => {
      const cx = Math.round(padLeft + i * stepX + stepX * 0.5) + 0.5;
      const vy = toVolY(c.volume);
      const vh = Math.max(1.5, volTop + volH - vy);
      ctx.fillStyle = c.close >= c.open ? upVolColor : dnVolColor;
      ctx.fillRect(cx - barW / 2, vy, Math.max(1.2, barW), vh);
    });

    if (style !== 'area') {
      candles.forEach((c, i) => {
        const cx = Math.round(padLeft + i * stepX + stepX * 0.5) + 0.5;
        const isUp = c.close >= c.open;
        const cColor = isUp ? upColor : dnColor;
        const yO = toY(c.open);
        const yC = toY(c.close);

        if (style === 'bar') {
          ctx.strokeStyle = cColor;
          ctx.lineWidth = stepX < 2.2 ? 1 : 1.3;
          ctx.beginPath();
          ctx.moveTo(cx, toY(c.high));
          ctx.lineTo(cx, toY(c.low));
          if (stepX >= 2.2) {
            ctx.moveTo(cx - tickW, yO);
            ctx.lineTo(cx, yO);
            ctx.moveTo(cx, yC);
            ctx.lineTo(cx + tickW, yC);
          }
          ctx.stroke();
        } else {
          // Wick slightly softer than the body → crisp silhouette
          ctx.strokeStyle = `rgba(${isUp ? UP_RGB : DN_RGB}, 0.82)`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, toY(c.high));
          ctx.lineTo(cx, toY(c.low));
          ctx.stroke();

          const top = Math.min(yO, yC);
          const bh = Math.max(1.6, Math.abs(yC - yO));
          ctx.fillStyle = cColor;
          ctx.fillRect(cx - barW / 2, top, barW, bh);
        }
      });
    }

    // 6. Price moving averages (slightly translucent so candles stay primary)
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.88;
    maKeys.forEach((key, idx) => {
      ctx.beginPath();
      let started = false;
      candles.forEach((c, i) => {
        const val = c[key];
        if (val == null || val <= 0) return;
        const x = padLeft + i * stepX + stepX * 0.5;
        const y = toY(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      ctx.strokeStyle = maColors[idx];
      ctx.lineWidth = idx === 2 ? 1.8 : 1.25;
      ctx.stroke();
    });

    // 7. Volume moving average (gold)
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    candles.forEach((c, i) => {
      const vma = c.volMa || c.volume;
      const x = padLeft + i * stepX + stepX * 0.5;
      const y = toVolY(vma);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = C_GOLD;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    // 8. High / Low callouts — dot + short leader + label, clamped inside the plot
    const drawExtremeCallout = (idx, price, isHigh) => {
      const px = Math.round(padLeft + idx * stepX + stepX * 0.5);
      const rawY = toY(price);
      const py = Math.round(isHigh ? Math.max(priceTop + 10, rawY) : Math.min(dateTop - 8, rawY)) + 0.5;
      const label = fmtNum(price);
      ctx.font = font(600, isDetail ? 11.5 : 10.5);
      const tw = ctx.measureText(label).width;
      const lead = isDetail ? 16 : 12;
      let dir = px > padLeft + plotW * 0.6 ? -1 : 1;
      if (dir === 1 && px + lead + 4 + tw > axisX - 4) dir = -1;
      if (dir === -1 && px - lead - 4 - tw < 2) dir = 1;

      ctx.strokeStyle = 'rgba(132, 142, 156, 0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + dir * 3, py);
      ctx.lineTo(px + dir * lead, py);
      ctx.stroke();

      ctx.fillStyle = C_TEXT;
      ctx.beginPath();
      ctx.arc(px, py, 1.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(234, 236, 239, 0.92)';
      ctx.textAlign = dir === 1 ? 'left' : 'right';
      ctx.fillText(label, px + dir * (lead + 3), py + 3.8);
    };
    drawExtremeCallout(highIdx, maxHigh, true);
    drawExtremeCallout(lowIdx, minLow, false);

    // 9. Right price-axis labels (left-aligned inside the axis column)
    const curClose = lastC.close || 1;
    const prevClose = candles.length > 1 ? candles[candles.length - 2].close : curClose;
    const lastIsUp = curClose >= prevClose;
    const lastRgb = lastIsUp ? UP_RGB : DN_RGB;
    const lastY = Math.max(priceTop + 14, Math.min(dateTop - 14, toY(curClose)));

    ctx.fillStyle = C_MUTED;
    ctx.font = font(500, isDetail ? 11 : 10.5);
    ctx.textAlign = 'left';
    for (let r = 1; r <= gridRows; r++) {
      const ratio = r / (gridRows + 1);
      const gy = priceTop + priceH * ratio;
      const pVal = Math.round(paddedMaxP - pRange * ratio);
      if (Math.abs(gy - lastY) > 18) {
        ctx.fillText(fmtNum(pVal), axisLabelX, gy + 3.8);
      }
    }

    // Current price: full-width dotted line + rounded pill tag on the right axis
    ctx.save();
    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = `rgba(${lastRgb}, 0.55)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, Math.round(lastY) + 0.5);
    ctx.lineTo(axisX, Math.round(lastY) + 0.5);
    ctx.stroke();
    ctx.restore();

    const pillW = padRight - 8;
    const pillH = isDetail ? 20 : 18;
    const pillX = axisX + 4;
    const pillY = Math.max(priceTop + 2, Math.min(dateTop - pillH - 2, lastY - pillH / 2));
    ctx.fillStyle = `rgb(${lastRgb})`;
    roundRectPath(pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = font(700, isDetail ? 11 : 10.5);
    ctx.textAlign = 'center';
    ctx.fillText(fmtNum(curClose), pillX + pillW / 2, pillY + pillH / 2 + 3.8);

    // 10. Volume axis labels
    ctx.fillStyle = C_MUTED;
    ctx.font = font(500, isDetail ? 10.5 : 10);
    ctx.textAlign = 'left';
    ctx.fillText(fmtVolK(maxVol), axisLabelX, volTop + 12);
    ctx.fillText(fmtVolK(minVol > 0 ? minVol : maxVol * 0.1), axisLabelX, volTop + volH - 2);

    // 11. Interactive crosshair & readout (detail modal) — 좌표 계산은 기존과 100% 동일
    if (isDetail) {
      const targetIdx = hoverIdx >= 0 && hoverIdx < candles.length ? hoverIdx : candles.length - 1;
      const hc = candles[targetIdx];
      const hPrev = targetIdx > 0 ? candles[targetIdx - 1] : hc;
      const hChgNum = hPrev.close > 0 ? ((hc.close - hPrev.close) / hPrev.close) * 100 : 0;
      const hChgColor = hChgNum > 0 ? upColor : hChgNum < 0 ? dnColor : C_TEXT;

      const readoutEl = document.getElementById('hoverOhlcText');
      if (readoutEl && hc) {
        const sep = '<span style="color:#4a525d;">&nbsp;│&nbsp;</span>';
        const lbl = (t) => `<span style="color:${C_MUTED};">${t}</span>`;
        readoutEl.innerHTML = `
          <b style="color:${C_TEXT};">${hc.date}</b>${sep}
          ${lbl('시')} <b style="color:${C_TEXT};">${fmtNum(hc.open)}</b>
          ${lbl('고')} <b class="up-text">${fmtNum(hc.high)}</b>
          ${lbl('저')} <b class="dn-text">${fmtNum(hc.low)}</b>
          ${lbl('종')} <b style="color:${C_TEXT};">${fmtNum(hc.close)}</b>
          <b style="color:${hChgColor};">${hChgNum >= 0 ? '+' : ''}${hChgNum.toFixed(2)}%</b>${sep}
          ${lbl('거래량')} <b style="color:${C_TEXT};">${fmtNum(hc.volume)}</b>
        `;
      }

      if (hoverIdx >= 0 && hoverIdx < candles.length) {
        const chX = padLeft + hoverIdx * stepX + stepX * 0.5;
        const chY = toY(hc.close);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(234, 236, 239, 0.32)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(chX, priceTop);
        ctx.lineTo(chX, volTop + volH);
        ctx.moveTo(padLeft, chY);
        ctx.lineTo(w - padRight, chY);
        ctx.stroke();
        ctx.restore();

        // Crosshair price tag on the axis
        const tagH = 20;
        const tagW = padRight - 8;
        const tagY = Math.max(priceTop, Math.min(dateTop - tagH, chY - tagH / 2));
        ctx.fillStyle = '#2b3139';
        roundRectPath(axisX + 4, tagY, tagW, tagH, 4);
        ctx.fill();
        ctx.fillStyle = C_TEXT;
        ctx.font = font(700, 11);
        ctx.textAlign = 'center';
        ctx.fillText(fmtNum(hc.close), axisX + 4 + tagW / 2, tagY + tagH / 2 + 3.8);

        // Crosshair date tag in the date strip
        ctx.font = font(600, 10.5);
        const dLabel = hc.date || '';
        const dW = ctx.measureText(dLabel).width + 14;
        const dX = Math.max(padLeft, Math.min(axisX - dW - 2, chX - dW / 2));
        ctx.fillStyle = '#2b3139';
        roundRectPath(dX, dateTop + 2, dW, 16, 4);
        ctx.fill();
        ctx.fillStyle = C_TEXT;
        ctx.fillText(dLabel, dX + dW / 2, dateTop + 13.5);

        ctx.fillStyle = C_GOLD;
        ctx.beginPath();
        ctx.arc(chX, chY, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#06080a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }

  // Toggle ETF in Compare/Portfolio Basket
  function toggleSavedCode(code) {
    const idx = savedCodes.indexOf(code);
    if (idx >= 0) {
      savedCodes.splice(idx, 1);
      delete customWeights[code];
    } else {
      if (savedCodes.length >= 6) {
        alert('수익률 비교 및 포트폴리오 시뮬레이션은 최대 6종목까지 선택할 수 있습니다.');
        return;
      }
      savedCodes.push(code);
    }
    saveBasket();
    applyFiltersAndRender();
    if (activeModalCode === code) {
      updateModalCompareButton(code);
    }
  }

  function renderFloatingDock() {
    const dock = document.getElementById('floatingDock');
    const dockCount = document.getElementById('dockCount');
    const dockItems = document.getElementById('dockItems');
    if (!dock) return;

    if (savedCodes.length === 0) {
      dock.style.display = 'none';
      return;
    }

    dock.style.display = 'flex';
    dockCount.textContent = savedCodes.length;
    dockItems.innerHTML = savedCodes.map(code => {
      const etf = allEtfs.find(x => x.code === code);
      const name = etf ? etf.name : code;
      const badgeColor = etf?.assetClass === 'SAFE' ? '#34d399' : '#fb923c';
      return `
        <span class="dock-chip">
          <b style="color:${badgeColor};">●</b>
          <span>${name}</span>
          <button type="button" data-rm="${code}" title="제외">✕</button>
        </span>
      `;
    }).join('');

    dockItems.querySelectorAll('button[data-rm]').forEach(btn => {
      btn.addEventListener('click', () => {
        toggleSavedCode(btn.dataset.rm);
      });
    });
  }

  // ==================== DETAIL INTERACTIVE CHART MODAL ====================
  function updateModalPastControls() {
    if (!activeModalData || !activeModalData.etf) return;
    const tf = activeModalData.timeframe || activeModalTf;
    const full = getFullHistoryForEtf(activeModalData.etf, tf);
    const total = full.length;
    const winBars = getBarCount(tf, activeModalYears);
    const maxOffset = winBars >= total ? 0 : Math.max(0, total - Math.max(12, Math.min(total, winBars)));
    modalOffsetBars = Math.max(0, Math.min(maxOffset, modalOffsetBars));

    const endIdx = total - modalOffsetBars;
    const startIdx = winBars >= total ? 0 : Math.max(0, endIdx - winBars);
    const visibleCandles = full.slice(startIdx, endIdx);
    activeModalData.candles = visibleCandles;

    const slider = document.getElementById('modalPastSlider');
    if (slider) {
      slider.max = String(maxOffset);
      slider.value = String(Math.max(0, maxOffset - modalOffsetBars));
      slider.disabled = maxOffset === 0;
    }

    const rangeEl = document.getElementById('modalWindowDateRange');
    if (rangeEl && visibleCandles.length > 0) {
      const dStart = (visibleCandles[0].date || '').replace(/-/g, '/');
      const dEnd = (visibleCandles[visibleCandles.length - 1].date || '').replace(/-/g, '/');
      rangeEl.textContent = modalOffsetBars === 0
        ? `${dStart} ~ ${dEnd} (최신 실시간)`
        : `${dStart} ~ ${dEnd} (과거 -${modalOffsetBars}봉)`;
    }
  }

  function setModalOffset(nextOffset) {
    if (!activeModalData || !activeModalData.etf) return;
    modalOffsetBars = Math.max(0, Math.round(nextOffset));
    modalHoverIndex = -1;
    updateModalPastControls();
    drawDetailInteractiveChart();
  }

  async function openDetailModal(code, tf = activeModalTf, years = activeModalYears, offsetBars = 0) {
    activeModalCode = code;
    activeModalTf = tf;
    activeModalYears = Number(years) || 1;
    modalOffsetBars = Math.max(0, Number(offsetBars) || 0);
    modalHoverIndex = -1;

    const modal = document.getElementById('detailModal');
    modal.classList.add('open');

    document.querySelectorAll('#modalTfGroup button').forEach(b => {
      b.classList.toggle('active', b.dataset.tf === tf);
    });
    document.querySelectorAll('#modalYearsGroup button').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.years) === activeModalYears);
    });

    const isDay = tf === 'day';
    if (isDay) {
      await ensureRealDailyCandlesLoaded();
    }

    const maLabels = isDay ? ['21', '50', '150', '200'] : ['12', '20', '30', '40'];
    const volLabel = isDay ? '50' : '10';
    const modalMaLegend = document.getElementById('modalMaLegend');
    if (modalMaLegend) {
      modalMaLegend.innerHTML = `
        <b>종가 단순</b>
        <span style="color:#f0b90b; font-weight:800;">${maLabels[0]}</span>
        <span style="color:#e879f9; font-weight:800;">${maLabels[1]}</span>
        <span style="color:#38bdf8; font-weight:800;">${maLabels[2]}</span>
        <span style="color:#818cf8; font-weight:800;">${maLabels[3]}</span>
        &nbsp;|&nbsp;
        <b>거래량 단순</b> <span style="color:#f0b90b; font-weight:800;">${volLabel}</span>
      `;
    }

    const foundEtf = allEtfs.find(x => x.code === code) || {
      code,
      name: `ETF (${code})`,
      manager: 'OTHER',
      category: '기타',
      assetClass: 'RISK',
      fee: 0.25,
      divYield: 1.5,
      price: 15000,
      changePct: 0.5,
      ret1M: 2.0,
      ret3M: 6.0,
      ret6M: 12.0,
      ret1Y: 20.0,
      desc: 'KB국민은행 퇴직연금 ETF'
    };

    // 1. Instant real KRX chart rendering from full history
    const fullHistory = getFullHistoryForEtf(foundEtf, tf);
    const visibleCandles = getCandlesForEtf(foundEtf, tf, activeModalYears, modalOffsetBars);
    const indicators = computeClientCandleIndicators(visibleCandles, tf);
    const weinstein = foundEtf.weinstein || (
      window.KB_ETF_CATALOG && window.KB_ETF_CATALOG.analyzeWeinsteinStage
        ? window.KB_ETF_CATALOG.analyzeWeinsteinStage(foundEtf, fullHistory)
        : null
    );
    activeModalData = {
      source: 'live-naver',
      timeframe: tf,
      years: activeModalYears,
      etf: foundEtf,
      weinstein,
      ...indicators
    };
    updateModalPastControls();
    renderDetailModalContent(activeModalData);

    // 2. Live real-time Naver JSONP refresh for the opened ETF
    try {
      const updated = await fetchLiveFchartForCode(code, tf, 900);
      if (updated && activeModalCode === code && activeModalTf === tf) {
        const refreshedFull = getFullHistoryForEtf(foundEtf, tf);
        const refreshedVisible = getCandlesForEtf(foundEtf, tf, activeModalYears, modalOffsetBars);
        const refreshedInd = computeClientCandleIndicators(refreshedVisible, tf);
        if (window.KB_ETF_CATALOG && window.KB_ETF_CATALOG.analyzeWeinsteinStage && tf === 'week') {
          foundEtf.weinstein = window.KB_ETF_CATALOG.analyzeWeinsteinStage(foundEtf, refreshedFull);
        }
        activeModalData = {
          ...activeModalData,
          source: 'live-naver',
          weinstein: foundEtf.weinstein,
          ...refreshedInd
        };
        updateModalPastControls();
        renderDetailModalContent(activeModalData);
      }
    } catch (err) {}
  }

  function updateModalCompareButton(code) {
    const btn = document.getElementById('btnModalToggleCompare');
    if (!btn) return;
    const inSaved = savedCodes.includes(code);
    btn.textContent = inSaved ? '✓ 비교/포트폴리오 담김 (제외하기)' : '+ 비교/포트폴리오에 추가';
  }

  function renderDetailModalContent(data) {
    const { etf, candles, high20, low20, atr14, rsi14, ma20, ma30, ma60, source } = data;
    const w = data.weinstein || etf.weinstein || (
      window.KB_ETF_CATALOG && window.KB_ETF_CATALOG.analyzeWeinsteinStage
        ? window.KB_ETF_CATALOG.analyzeWeinsteinStage(etf, candles)
        : null
    );
    const assetLabel = etf.assetClass === 'SAFE'
      ? '안전자산 · 100% 편입 가능'
      : '위험자산 · 최대 70% 한도';

    document.getElementById('modalBadges').innerHTML = `
      ${w ? `<span class="stage-badge stage-${w.stage}" style="font-size:11.5px; padding:3px 8px;">${w.stageBadge}</span>` : ''}
      <span class="mgr-badge mgr-${etf.manager}">${etf.manager}</span>
      <span class="asset-badge ${etf.assetClass}">${assetLabel}</span>
      <span class="mgr-badge mgr-OTHER">${etf.category}</span>
      <span class="live-source-tag"><i></i>KRX · 네이버 실시세</span>
    `;

    document.getElementById('modalEtfTitle').innerHTML = `
      ${etf.name} <span style="font-size:15px; color:#848e9c; font-weight:500; margin-left:4px;">${etf.code}</span>
      <span style="margin-left:12px; color:#eaecef; font-variant-numeric:tabular-nums;">${fmtNum(etf.price)}<small style="font-size:0.6em; color:#848e9c; font-weight:500; margin-left:2px;">원</small></span>
      <span class="etf-chg ${badgeChgClass(etf.changePct)}" style="font-size:14px; margin-left:6px;">${fmtPct(etf.changePct)}</span>
    `;
    document.getElementById('modalEtfDesc').textContent = etf.desc || '';
    document.getElementById('modalCodeTip').textContent = etf.code;

    document.getElementById('linkNaverFinance').href = `https://finance.naver.com/item/main.naver?code=${etf.code}`;
    document.getElementById('linkDaumFinance').href = `https://finance.daum.net/quotes/A${etf.code}`;
    updateModalCompareButton(etf.code);

    // Populate Stan Weinstein 4-Stage Precision Diagnosis Box
    const wBox = document.getElementById('modalWeinsteinBox');
    if (wBox && w) {
      const rsUp = w.mansfieldRS >= 0;
      const rsColor = rsUp ? '#0ecb81' : '#f6465d';
      const distColor = w.distFromMa30Pct >= 0 ? '#0ecb81' : '#f6465d';
      const volHot = w.volSurgeRatio >= 140;
      const rsBench = w.rsBenchmark || '';
      const scoreColor = w.weinsteinScore >= 80 ? '#0ecb81' : w.weinsteinScore >= 60 ? '#f0b90b' : w.weinsteinScore >= 40 ? '#848e9c' : '#f6465d';
      wBox.innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; border-bottom:1px solid rgba(255,255,255,0.07); padding-bottom:8px;">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span class="stage-badge stage-${w.stage}" style="font-size:12px; padding:3px 9px;">${w.stageBadge}</span>
            <strong style="font-size:14.5px; color:#eaecef; font-weight:700;">${w.stageNameFull}</strong>
          </div>
          <div style="display:flex; align-items:center; gap:10px;">
            <span style="font-size:12px; color:#848e9c;">와인스타인 점수 <b style="color:${scoreColor}; font-size:15px; font-weight:800; font-variant-numeric:tabular-nums;">${w.weinsteinScore}</b><span style="color:#4a525d;"> / 100</span></span>
            <span class="w-action-chip">${w.actionSignal}</span>
          </div>
        </div>

        <div class="weinstein-check-grid">
          <div class="w-check-item">
            <div class="w-lbl">30주 이동평균선</div>
            <div class="w-val">
              <span style="color:#eaecef;">${fmtNum(w.ma30)}원</span>
              <small style="color:${distColor}; margin-left:4px; font-weight:600;">${fmtPct(w.distFromMa30Pct, 1)}</small>
              <small style="color:#848e9c; margin-left:4px; font-weight:500;">${w.ma30SlopeLabel}</small>
            </div>
          </div>
          <div class="w-check-item">
            <div class="w-lbl">저항선 / 손절선</div>
            <div class="w-val">
              <span style="color:#0ecb81;">${fmtNum(w.resistancePrice)}</span>
              <span style="color:#4a525d;"> / </span>
              <span style="color:#f6465d;">${fmtNum(w.stopLossPrice)}원</span>
            </div>
          </div>
          <div class="w-check-item">
            <div class="w-lbl">맨스필드 상대강도 (RS)${rsBench ? ` <span class="rs-bench">vs ${rsBench}</span>` : ''}</div>
            <div class="w-val" style="color:${rsColor};">
              ${rsUp ? '+' : ''}${w.mansfieldRS}
              <small style="color:#848e9c; font-weight:500; margin-left:4px;">${rsBench ? `${rsBench} 대비 ` : '시장 대비 '}${rsUp ? '강세' : '약세'}</small>
            </div>
          </div>
          <div class="w-check-item">
            <div class="w-lbl">거래량 (평균 대비)</div>
            <div class="w-val" style="color:${volHot ? '#f0b90b' : '#eaecef'};">
              ${w.volSurgeRatio}%
              <small style="color:#848e9c; font-weight:500; margin-left:4px;">${volHot ? '수급 집중' : '평이'}</small>
            </div>
          </div>
        </div>

        <div class="w-guide-note">
          <b>퇴직연금 실전 가이드</b>
          <span>${w.pensionAction}</span>
        </div>
      `;
    }

    const modalCompareBox = document.getElementById('modalClusterCompareBox');
    if (modalCompareBox) {
      modalCompareBox.innerHTML = buildPeerComparisonHtml(etf);
      modalCompareBox.querySelectorAll('.peer-row[data-peer-code]').forEach(row => {
        row.addEventListener('click', () => {
          const targetCode = row.dataset.peerCode;
          if (targetCode && targetCode !== etf.code) {
            openDetailModal(targetCode, activeModalTf, activeModalYears, 0);
          }
        });
      });
    }

    const isDay = (data.timeframe || activeModalTf) === 'day';
    const lastC = candles && candles.length ? candles[candles.length - 1] : {};

    document.getElementById('modalStatsGrid').innerHTML = `
      <div class="detail-stat-card">
        <div class="d-lbl">1개월 / 3개월 수익률</div>
        <div class="d-val">
          <span class="${colorClass(etf.ret1M)}">${fmtPct(etf.ret1M, 1)}</span> /
          <span class="${colorClass(etf.ret3M)}">${fmtPct(etf.ret3M, 1)}</span>
        </div>
      </div>
      <div class="detail-stat-card">
        <div class="d-lbl">6개월 / 1년 수익률</div>
        <div class="d-val">
          <span class="${colorClass(etf.ret6M)}">${fmtPct(etf.ret6M, 1)}</span> /
          <span class="${colorClass(etf.ret1Y)}">${fmtPct(etf.ret1Y, 1)}</span>
        </div>
      </div>
      <div class="detail-stat-card">
        <div class="d-lbl">분배율 / 총보수 (연)</div>
        <div class="d-val">
          <span style="color:${hasNum(etf.divYield) ? '#f0b90b' : '#848e9c'};">${fmtDiv(etf.divYield)}</span>
          <span style="color:#4a525d;"> / </span>
          <span style="color:#eaecef;">${fmtFee(etf.fee)}</span>
        </div>
      </div>
      <div class="detail-stat-card">
        <div class="d-lbl">20봉 고가 / 저가</div>
        <div class="d-val">
          <span class="up-text">${fmtNum(high20)}</span> / <span class="dn-text">${fmtNum(low20)}</span>
        </div>
      </div>
      <div class="detail-stat-card">
        <div class="d-lbl">${isDay ? '일봉 이평 (21 / 50 / 150 / 200)' : '주봉 이평 (12 / 20 / 30 / 40)'}</div>
        <div class="d-val" style="font-size:12.5px;">
          <span style="color:#f0b90b;">${fmtNum(lastC.ma1)}</span> ·
          <span style="color:#e879f9;">${fmtNum(lastC.ma2 || ma20)}</span> ·
          <span style="color:#38bdf8;">${fmtNum(lastC.ma3 || ma30)}</span> ·
          <span style="color:#818cf8;">${fmtNum(lastC.ma4 || ma60)}</span>
        </div>
      </div>
      <div class="detail-stat-card">
        <div class="d-lbl">ATR(14) / RSI(14)</div>
        <div class="d-val">
          <span style="color:#eaecef;">${fmtNum(atr14)}원</span>
          <span style="color:#4a525d;"> / </span>
          <span style="color:${rsi14 >= 70 ? '#f6465d' : rsi14 <= 30 ? '#38bdf8' : '#0ecb81'};">${rsi14}</span>
          <small style="color:#848e9c; font-weight:500; font-size:11px; margin-left:2px;">${rsi14 >= 70 ? '과매수' : rsi14 <= 30 ? '과매도' : '중립'}</small>
        </div>
      </div>
    `;

    drawDetailInteractiveChart();
  }

  function drawDetailInteractiveChart() {
    if (!activeModalData || !activeModalData.candles) return;
    const canvas = document.getElementById('detailChartCanvas');
    const candles = activeModalData.candles;
    if (!canvas || candles.length === 0) return;

    drawMtsChart(canvas, candles, {
      etf: activeModalData.etf,
      timeframe: activeModalData.timeframe || activeModalTf,
      years: activeModalData.years || activeModalYears,
      style: currentChartStyle,
      weinstein: activeModalData.weinstein,
      isDetail: true,
      hoverIndex: modalHoverIndex
    });
  }

  // ==================== COMPARE & 70:30 PENSION PORTFOLIO SIMULATOR ====================
  function openCompareModal() {
    const modal = document.getElementById('compareModal');
    modal.classList.add('open');
    renderCompareModal();
  }

  function renderCompareModal() {
    const selectedEtfs = savedCodes
      .map(code => allEtfs.find(x => x.code === code))
      .filter(Boolean);

    const canvas = document.getElementById('compareChartCanvas');
    const verdictEl = document.getElementById('pensionRuleVerdict');
    const tableWrap = document.getElementById('compareTableWrap');

    if (selectedEtfs.length === 0) {
      verdictEl.textContent = '비교함에 담긴 ETF가 없습니다. 각 ETF 카드 우측 상단의 [+ 비교] 버튼을 눌러 추가해 주세요.';
      tableWrap.innerHTML = '';
      return;
    }

    // Initialize default equal weights if not set
    const eqWeight = Math.round(100 / selectedEtfs.length);
    selectedEtfs.forEach((etf, idx) => {
      if (customWeights[etf.code] == null) {
        customWeights[etf.code] = idx === selectedEtfs.length - 1
          ? Math.max(0, 100 - eqWeight * (selectedEtfs.length - 1))
          : eqWeight;
      }
    });

    let totalWeight = selectedEtfs.reduce((acc, e) => acc + Number(customWeights[e.code] || 0), 0);
    if (totalWeight <= 0) totalWeight = 100;

    let riskWeight = 0;
    let safeWeight = 0;
    let weightedRet3M = 0;
    let weightedRet1Y = 0;
    let weightedDiv = 0;
    let weightedFee = 0;

    selectedEtfs.forEach(e => {
      const w = (Number(customWeights[e.code] || 0) / totalWeight) * 100;
      if (e.assetClass === 'SAFE') safeWeight += w;
      else riskWeight += w;
      weightedRet3M += (e.ret3M || 0) * (w / 100);
      weightedRet1Y += (e.ret1Y || 0) * (w / 100);
      weightedDiv += (e.divYield || 0) * (w / 100);
      weightedFee += (e.fee || 0) * (w / 100);
    });

    const riskPctRound = Math.round(riskWeight * 10) / 10;
    const safePctRound = Math.round(safeWeight * 10) / 10;

    document.getElementById('simRiskPct').textContent = `${riskPctRound}%`;
    document.getElementById('simSafePct').textContent = `${safePctRound}%`;

    const riskBar = document.getElementById('simRiskBar');
    const safeBar = document.getElementById('simSafeBar');
    riskBar.style.width = `${riskPctRound}%`;
    riskBar.textContent = riskPctRound >= 12 ? `위험자산 ${riskPctRound}%` : '';
    safeBar.style.width = `${safePctRound}%`;
    safeBar.textContent = safePctRound >= 12 ? `안전자산 ${safePctRound}%` : '';

    if (riskPctRound <= 70.0) {
      verdictEl.innerHTML = `<b style="color:#34d399;">✅ 적합 (퇴직연금 매수 가능):</b> 위험자산 비중이 <b>${riskPctRound}%</b>로 법정 한도(70%) 이내이며, 안전자산이 <b>${safePctRound}%</b> 확보되었습니다. (예상 1년 수익률 <b>${fmtPct(weightedRet1Y, 1)}</b> · 연배당률 <b>${weightedDiv.toFixed(2)}%</b> · 평균 보수 <b>${weightedFee.toFixed(3)}%</b>)`;
    } else {
      const needSafe = (riskPctRound - 70).toFixed(1);
      verdictEl.innerHTML = `<b style="color:#f87171;">⚠️ 한도 초과 주의:</b> 현재 위험자산 비중이 <b>${riskPctRound}%</b>로 퇴직연금(DC/IRP) 위험자산 한도(70%)를 <b>${needSafe}%p 초과</b>했습니다! 채권형·채권혼합(예: 엔비디아채권혼합/S&P500채권혼합)·TDF·CD금리 등 <b>🟢 안전자산 ETF</b>를 최소 30% 이상 편입해 주세요.`;
    }

    const palette = ['#ffbc00', '#38bdf8', '#f43f5e', '#34d399', '#a855f7', '#fb923c'];

    // Render interactive weight table
    tableWrap.innerHTML = `
      <table style="width:100%; border-collapse:collapse; font-size:13px;">
        <thead>
          <tr style="border-bottom:1px solid #26334d; color:#94a3b8; text-align:left;">
            <th style="padding:8px;">종목명 (코드)</th>
            <th style="padding:8px;">자산군 분류</th>
            <th style="padding:8px;">비중 설정(%)</th>
            <th style="padding:8px;">현재가 (등락)</th>
            <th style="padding:8px;">3개월 / 1년 수익률</th>
            <th style="padding:8px;">연분배율 / 총보수</th>
            <th style="padding:8px;">관리</th>
          </tr>
        </thead>
        <tbody>
          ${selectedEtfs.map((e, idx) => {
            const color = palette[idx % palette.length];
            const wVal = customWeights[e.code] ?? 0;
            return `
              <tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
                <td style="padding:8px; font-weight:700;">
                  <span style="display:inline-block; width:10px; height:10px; border-radius:50%; background:${color}; margin-right:6px;"></span>
                  ${e.name} <small style="color:#64748b;">(${e.code})</small>
                </td>
                <td style="padding:8px;">
                  <span class="asset-badge ${e.assetClass}">${e.assetClass === 'SAFE' ? '🟢 안전자산(100%)' : '🟠 위험자산(70%)'}</span>
                </td>
                <td style="padding:8px;">
                  <input type="number" class="weight-input" data-code="${e.code}" min="0" max="100" step="5" value="${wVal}"
                    style="width:68px; background:#090d16; border:1px solid #334155; color:#ffbc00; font-weight:800; padding:4px 8px; border-radius:6px;" /> %
                </td>
                <td style="padding:8px;">
                  ${fmtNum(e.price)}원 <span class="${colorClass(e.changePct)}">(${fmtPct(e.changePct)})</span>
                </td>
                <td style="padding:8px;">
                  <b class="${colorClass(e.ret3M)}">${fmtPct(e.ret3M, 1)}</b> / <b class="${colorClass(e.ret1Y)}">${fmtPct(e.ret1Y, 1)}</b>
                </td>
                <td style="padding:8px;">
                  연 ${fmtDiv(e.divYield)} / ${fmtFee(e.fee)}
                </td>
                <td style="padding:8px;">
                  <button type="button" class="btn-card-act btn-rm-cmp" data-code="${e.code}">제외</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;

    tableWrap.querySelectorAll('.weight-input').forEach(inp => {
      inp.addEventListener('input', () => {
        customWeights[inp.dataset.code] = Math.max(0, Number(inp.value) || 0);
        renderCompareModal();
      });
    });

    tableWrap.querySelectorAll('.btn-rm-cmp').forEach(btn => {
      btn.addEventListener('click', () => {
        toggleSavedCode(btn.dataset.code);
        renderCompareModal();
      });
    });

    // Draw Multi-ETF Normalized Return Chart on compareChartCanvas
    requestAnimationFrame(() => {
      drawCompareOverlayChart(canvas, selectedEtfs, palette);
    });
  }

  function drawCompareOverlayChart(canvas, etfs, palette) {
    if (!canvas || etfs.length === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = rect.width || 980;
    const h = rect.height || 340;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const padLeft = 18;
    const padRight = 68;
    const padTop = 36;
    const padBot = 26;
    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBot;

    // Build normalized % series for each ETF from its miniCandles
    const seriesList = etfs.map((e, idx) => {
      const candles = e.miniCandles || [];
      const base = candles[0]?.close || 1;
      const pctPoints = candles.map(c => ((c.close - base) / base) * 100);
      return {
        etf: e,
        color: palette[idx % palette.length],
        points: pctPoints,
        dates: candles.map(c => c.date)
      };
    });

    let minPct = -2;
    let maxPct = 5;
    seriesList.forEach(s => {
      s.points.forEach(p => {
        if (p < minPct) minPct = p;
        if (p > maxPct) maxPct = p;
      });
    });
    const range = Math.max(1, maxPct - minPct);
    const toY = (val) => padTop + plotH - ((val - minPct) / range) * plotH;

    // Grid & Zero Line
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    ctx.font = '11px monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';

    for (let i = 0; i <= 4; i++) {
      const ratio = i / 4;
      const gy = padTop + plotH * ratio;
      const val = maxPct - range * ratio;
      ctx.beginPath();
      ctx.moveTo(padLeft, gy);
      ctx.lineTo(w - padRight, gy);
      ctx.stroke();
      ctx.fillText(`${val >= 0 ? '+' : ''}${val.toFixed(1)}%`, w - padRight + 6, gy + 4);
    }

    // Draw each ETF line
    seriesList.forEach((s, idx) => {
      const len = s.points.length;
      if (len < 2) return;
      const stepX = plotW / (len - 1);

      ctx.beginPath();
      s.points.forEach((p, i) => {
        const x = padLeft + i * stepX;
        const y = toY(p);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Legend item at top
      const lx = padLeft + idx * 165;
      const lastPct = s.points[len - 1] || 0;
      ctx.fillStyle = s.color;
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`● ${s.etf.name.slice(0, 11)} (${fmtPct(lastPct, 1)})`, lx, 20);
    });
  }

  // ==================== EVENT LISTENERS ====================
  const btnToggleCandlePalette = document.getElementById('btnToggleCandlePalette');
  if (btnToggleCandlePalette) {
    btnToggleCandlePalette.addEventListener('click', () => {
      candlePalette = candlePalette === 'global' ? 'kr' : 'global';
      btnToggleCandlePalette.textContent = candlePalette === 'global'
        ? '캔들: 초록/빨강'
        : '캔들: 빨강/파랑';
      applyFiltersAndRender();
      if (document.getElementById('detailModal')?.classList.contains('open')) {
        drawDetailInteractiveChart();
      }
    });
  }

  const elDedupModeGroup = document.getElementById('dedupModeGroup');
  if (elDedupModeGroup) {
    elDedupModeGroup.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => {
        elDedupModeGroup.querySelectorAll('button').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        dedupMode = btn.dataset.dedup || 'LEADER';
        singleActiveIndex = 0;
        showAllCards = false;
        updateStageTabCounts();
        applyFiltersAndRender();
      });
    });
  }

  elSearchInput.addEventListener('input', () => {
    searchQuery = elSearchInput.value;
    elBtnClearSearch.style.display = searchQuery ? 'block' : 'none';
    showAllCards = false;
    singleActiveIndex = 0;
    applyFiltersAndRender();
  });

  elBtnClearSearch.addEventListener('click', () => {
    elSearchInput.value = '';
    searchQuery = '';
    elBtnClearSearch.style.display = 'none';
    singleActiveIndex = 0;
    applyFiltersAndRender();
  });

  if (elAssetTabs) {
    elAssetTabs.querySelectorAll('.asset-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        elAssetTabs.querySelectorAll('.asset-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        currentAssetTab = tab.dataset.asset;
        showAllCards = false;
        singleActiveIndex = 0;
        applyFiltersAndRender();
      });
    });
  }

  if (elWeinsteinTabs) {
    elWeinsteinTabs.querySelectorAll('.stage-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        elWeinsteinTabs.querySelectorAll('.stage-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        currentStage = tab.dataset.stage;
        showAllCards = false;
        singleActiveIndex = 0;
        applyFiltersAndRender();
      });
    });
  }

  // Stan Weinstein 4-Stage Guide Modal
  const btnOpenWeinsteinGuide = document.getElementById('btnOpenWeinsteinGuide');
  const btnCloseWeinsteinGuide = document.getElementById('btnCloseWeinsteinGuide');
  if (btnOpenWeinsteinGuide) {
    btnOpenWeinsteinGuide.addEventListener('click', () => {
      const m = document.getElementById('weinsteinGuideModal');
      if (m) m.classList.add('open');
    });
  }
  if (btnCloseWeinsteinGuide) {
    btnCloseWeinsteinGuide.addEventListener('click', () => {
      const m = document.getElementById('weinsteinGuideModal');
      if (m) m.classList.remove('open');
    });
  }

  const btnRealtimeRefresh = document.getElementById('btnRealtimeRefresh');
  if (btnRealtimeRefresh) {
    btnRealtimeRefresh.addEventListener('click', () => {
      syncRealtimeNaverData(true);
    });
  }

  elTimeframeGroup.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      elTimeframeGroup.querySelectorAll('button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentTimeframe = btn.dataset.tf;
      gridOffsetBars = 0;
      if (currentTimeframe === 'day') {
        await ensureRealDailyCandlesLoaded();
      }
      updateMaLegendText(currentTimeframe);
      applyFiltersAndRender();
    });
  });

  if (elPeriodYearsGroup) {
    elPeriodYearsGroup.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => {
        elPeriodYearsGroup.querySelectorAll('button').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentYears = Number(btn.dataset.years) || 1;
        updateMaLegendText(currentTimeframe);
        applyFiltersAndRender();
      });
    });
  }

  // Main Grid Past Chart Navigation Buttons (◀ 과거 / 현재 / 최근 ▶)
  const btnGridPast = document.getElementById('btnGridPast');
  const btnGridNow = document.getElementById('btnGridNow');
  const btnGridFuture = document.getElementById('btnGridFuture');

  function getGridStepBars() {
    return currentTimeframe === 'day' ? 60 : currentTimeframe === 'week' ? 13 : 6;
  }

  if (btnGridPast) {
    btnGridPast.addEventListener('click', () => {
      gridOffsetBars += getGridStepBars();
      updateMaLegendText(currentTimeframe);
      applyFiltersAndRender();
    });
  }
  if (btnGridNow) {
    btnGridNow.addEventListener('click', () => {
      gridOffsetBars = 0;
      updateMaLegendText(currentTimeframe);
      applyFiltersAndRender();
    });
  }
  if (btnGridFuture) {
    btnGridFuture.addEventListener('click', () => {
      gridOffsetBars = Math.max(0, gridOffsetBars - getGridStepBars());
      updateMaLegendText(currentTimeframe);
      applyFiltersAndRender();
    });
  }

  elChartStyleGroup.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      elChartStyleGroup.querySelectorAll('button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentChartStyle = btn.dataset.style;
      applyFiltersAndRender();
    });
  });

  elGridColsGroup.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      elGridColsGroup.querySelectorAll('button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentGridCols = Number(btn.dataset.cols);
      elGrid.classList.remove('cols-1', 'cols-10', 'cols-2', 'cols-3', 'cols-4', 'cols-6');
      elGrid.classList.add(`cols-${currentGridCols}`);
      applyFiltersAndRender();
    });
  });

  // 1열 1행 (한 화면에 1개 보기) 이전/다음/드롭다운/키보드 이벤트
  const btnSinglePrev = document.getElementById('btnSinglePrev');
  const btnSingleNext = document.getElementById('btnSingleNext');
  const singleSelectEtf = document.getElementById('singleSelectEtf');

  if (btnSinglePrev) {
    btnSinglePrev.addEventListener('click', () => stepSingleEtf(-1));
  }
  if (btnSingleNext) {
    btnSingleNext.addEventListener('click', () => stepSingleEtf(1));
  }
  if (singleSelectEtf) {
    singleSelectEtf.addEventListener('change', () => {
      singleActiveIndex = Number(singleSelectEtf.value) || 0;
      applyFiltersAndRender();
    });
  }

  window.addEventListener('keydown', (e) => {
    if (document.activeElement === elSearchInput) return;
    if (document.getElementById('detailModal')?.classList.contains('open')) return;
    if (currentGridCols === 1) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepSingleEtf(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepSingleEtf(1);
      }
    }
  });

  // Collapsible Filter Drawer Toggle
  const elFilterDrawer = document.getElementById('filterDrawer');
  const elBtnToggleDrawer = document.getElementById('btnToggleFilterDrawer');
  const elFilterArrow = document.getElementById('filterToggleArrow');
  const elBtnCollapseBottom = document.getElementById('btnCollapseDrawerBottom');

  function setDrawerOpen(isOpen) {
    if (!elFilterDrawer || !elBtnToggleDrawer) return;
    elFilterDrawer.classList.toggle('open', isOpen);
    elBtnToggleDrawer.classList.toggle('open', isOpen);
    if (elFilterArrow) elFilterArrow.textContent = isOpen ? '▴' : '▾';
  }

  if (elBtnToggleDrawer) {
    elBtnToggleDrawer.addEventListener('click', () => {
      const next = !elFilterDrawer.classList.contains('open');
      setDrawerOpen(next);
    });
  }

  if (elBtnCollapseBottom) {
    elBtnCollapseBottom.addEventListener('click', () => {
      setDrawerOpen(false);
    });
  }

  elSortSelect.addEventListener('change', () => {
    currentSort = elSortSelect.value;
    applyFiltersAndRender();
  });

  elBtnShowAll.addEventListener('click', () => {
    showAllCards = true;
    applyFiltersAndRender();
  });

  // Detail Modal Events
  document.getElementById('btnCloseDetailModal').addEventListener('click', () => {
    document.getElementById('detailModal').classList.remove('open');
  });

  document.querySelectorAll('#modalTfGroup button').forEach(btn => {
    btn.addEventListener('click', () => {
      if (activeModalCode) {
        openDetailModal(activeModalCode, btn.dataset.tf, activeModalYears, 0);
      }
    });
  });

  document.querySelectorAll('#modalYearsGroup button').forEach(btn => {
    btn.addEventListener('click', () => {
      if (activeModalCode) {
        openDetailModal(activeModalCode, activeModalTf, Number(btn.dataset.years) || 1, modalOffsetBars);
      }
    });
  });

  // Detail Modal Past Navigation Buttons & Slider
  function getModalStep3M() {
    return activeModalTf === 'day' ? 60 : activeModalTf === 'week' ? 13 : 3;
  }
  function getModalStep1Y() {
    return activeModalTf === 'day' ? 240 : activeModalTf === 'week' ? 52 : 12;
  }

  const btnModalOldest = document.getElementById('btnModalOldest');
  const btnModalBack1Y = document.getElementById('btnModalBack1Y');
  const btnModalBack3M = document.getElementById('btnModalBack3M');
  const btnModalFwd3M = document.getElementById('btnModalFwd3M');
  const btnModalLatest = document.getElementById('btnModalLatest');
  const modalPastSlider = document.getElementById('modalPastSlider');

  if (btnModalOldest) {
    btnModalOldest.addEventListener('click', () => setModalOffset(99999));
  }
  if (btnModalBack1Y) {
    btnModalBack1Y.addEventListener('click', () => setModalOffset(modalOffsetBars + getModalStep1Y()));
  }
  if (btnModalBack3M) {
    btnModalBack3M.addEventListener('click', () => setModalOffset(modalOffsetBars + getModalStep3M()));
  }
  if (btnModalFwd3M) {
    btnModalFwd3M.addEventListener('click', () => setModalOffset(modalOffsetBars - getModalStep3M()));
  }
  if (btnModalLatest) {
    btnModalLatest.addEventListener('click', () => setModalOffset(0));
  }
  if (modalPastSlider) {
    modalPastSlider.addEventListener('input', () => {
      const maxOff = Number(modalPastSlider.max) || 0;
      const val = Number(modalPastSlider.value) || 0;
      setModalOffset(maxOff - val);
    });
  }

  document.getElementById('btnModalToggleCompare').addEventListener('click', () => {
    if (activeModalCode) {
      toggleSavedCode(activeModalCode);
    }
  });

  const detailCanvas = document.getElementById('detailChartCanvas');
  let isDraggingModalChart = false;
  let dragStartX = 0;
  let dragStartOffset = 0;

  // drawMtsChart(isDetail: true)의 padLeft / padRight 값과 정확히 일치해야 크로스헤어가 봉 중앙에 맞음
  const DETAIL_PAD_LEFT = 14;
  const DETAIL_PAD_RIGHT = 78;

  // clamp=true: 손가락이 가격축/좌측 여백으로 벗어나도 첫/마지막 봉에 크로스헤어 고정 (터치 크로스헤어 모드)
  function handleDetailPointer(clientX, clamp = false) {
    if (!activeModalData || !activeModalData.candles) return;
    const len = activeModalData.candles.length;
    if (len === 0) return;
    const rect = detailCanvas.getBoundingClientRect();
    if (!rect.width) return;
    // drawMtsChart는 부모 박스 폭(최소 280px) 기준 논리 좌표로 그리므로, CSS px → 캔버스 논리 px 스케일 보정
    const dpr = window.devicePixelRatio || 1;
    const logicalW = detailCanvas.width ? detailCanvas.width / dpr : rect.width;
    const scale = logicalW / rect.width;
    const plotW = Math.max(60, logicalW - DETAIL_PAD_LEFT - DETAIL_PAD_RIGHT);

    if (isDraggingModalChart) {
      const dx = (clientX - dragStartX) * scale;
      const deltaBars = Math.round(dx * (len / plotW));
      const nextOffset = Math.max(0, dragStartOffset + deltaBars);
      if (nextOffset !== modalOffsetBars) setModalOffset(nextOffset);
      return;
    }

    const x = (clientX - rect.left) * scale;
    let idx = Math.floor(((x - DETAIL_PAD_LEFT) / plotW) * len);
    if (clamp) idx = Math.max(0, Math.min(len - 1, idx));
    if (idx >= 0 && idx < len && idx !== modalHoverIndex) {
      modalHoverIndex = idx;
      drawDetailInteractiveChart();
    }
  }

  detailCanvas.addEventListener('mousedown', (e) => {
    isDraggingModalChart = true;
    dragStartX = e.clientX;
    dragStartOffset = modalOffsetBars;
    detailCanvas.style.cursor = 'grabbing';
  });
  window.addEventListener('mouseup', () => {
    if (isDraggingModalChart) {
      isDraggingModalChart = false;
      detailCanvas.style.cursor = 'crosshair';
    }
  });

  detailCanvas.addEventListener('wheel', (e) => {
    if (!activeModalData || !activeModalData.candles) return;
    e.preventDefault();
    const step = Math.max(2, Math.round(activeModalData.candles.length * 0.08));
    if (e.deltaY < 0 || e.deltaX < 0) {
      setModalOffset(modalOffsetBars + step); // 과거로 이동
    } else {
      setModalOffset(modalOffsetBars - step); // 현재로 이동
    }
  }, { passive: false });

  detailCanvas.addEventListener('mousemove', (e) => handleDetailPointer(e.clientX));

  // ── 모바일 터치 제스처 분리 ──
  //  pending   : 손가락을 댄 직후 (아직 의도 판별 전, 기본 동작 방해 안 함)
  //  crosshair : 짧은 탭 or 220ms 길게 누름 → 해당 봉 시·고·저·종 확인, 누른 채 좌우 이동 시 크로스헤어 추적
  //  drag      : 바로 가로로 10px 이상(|dx|>|dy|) 밀기 → 과거/최근 차트 이동
  //  scroll    : 세로로 밀기 → 페이지 기본 스크롤에 양보 (preventDefault 하지 않음)
  const TOUCH_LONG_PRESS_MS = 220;
  const TOUCH_SLOP_PX = 10;
  let touchMode = 'idle';
  let touchStartX = 0;
  let touchStartY = 0;
  let touchLastX = 0;
  let touchLongPressTimer = null;

  function clearTouchLongPress() {
    if (touchLongPressTimer) {
      clearTimeout(touchLongPressTimer);
      touchLongPressTimer = null;
    }
  }

  function resetDetailTouch() {
    clearTouchLongPress();
    touchMode = 'idle';
    isDraggingModalChart = false;
  }

  function enterTouchCrosshair() {
    clearTouchLongPress();
    touchMode = 'crosshair';
    isDraggingModalChart = false;
    handleDetailPointer(touchLastX, true);
  }

  detailCanvas.addEventListener('touchstart', (e) => {
    // 두 손가락 이상은 제스처 해석 안 함
    if (!e.touches || e.touches.length !== 1) {
      resetDetailTouch();
      return;
    }
    const t = e.touches[0];
    clearTouchLongPress();
    touchMode = 'pending';
    touchStartX = touchLastX = t.clientX;
    touchStartY = t.clientY;
    isDraggingModalChart = false;
    touchLongPressTimer = setTimeout(() => {
      touchLongPressTimer = null;
      if (touchMode === 'pending') enterTouchCrosshair();
    }, TOUCH_LONG_PRESS_MS);
  }, { passive: true });

  detailCanvas.addEventListener('touchmove', (e) => {
    if (touchMode === 'idle' || touchMode === 'scroll') return; // 세로 스크롤: 브라우저 기본 동작 그대로
    if (!e.touches || e.touches.length !== 1) {
      resetDetailTouch();
      return;
    }
    const t = e.touches[0];
    touchLastX = t.clientX;

    if (touchMode === 'pending') {
      const dx = t.clientX - touchStartX;
      const dy = t.clientY - touchStartY;
      const adx = Math.abs(dx);
      const ady = Math.abs(dy);
      if (adx < TOUCH_SLOP_PX && ady < TOUCH_SLOP_PX) return; // 아직 의도 판별 전
      clearTouchLongPress();
      if (adx > ady && adx >= TOUCH_SLOP_PX) {
        touchMode = 'drag';
        isDraggingModalChart = true;
        dragStartX = touchStartX;
        dragStartOffset = modalOffsetBars;
      } else {
        touchMode = 'scroll';
        return;
      }
    }

    if (touchMode === 'drag') {
      if (e.cancelable) e.preventDefault();
      handleDetailPointer(t.clientX);
    } else if (touchMode === 'crosshair') {
      if (e.cancelable) e.preventDefault();
      handleDetailPointer(t.clientX, true);
    }
  }, { passive: false });

  detailCanvas.addEventListener('touchend', () => {
    // 짧은 탭(220ms 이전, 이동 10px 미만) → 탭한 봉에 크로스헤어 표시 (손을 떼도 OHLC 리드아웃 유지)
    if (touchMode === 'pending') enterTouchCrosshair();
    resetDetailTouch();
  });
  detailCanvas.addEventListener('touchcancel', resetDetailTouch);

  detailCanvas.addEventListener('mouseleave', () => {
    isDraggingModalChart = false;
    modalHoverIndex = -1;
    drawDetailInteractiveChart();
  });

  // Compare Modal Events
  const btnOpenCompareModal = document.getElementById('btnOpenCompareModal');
  if (btnOpenCompareModal) {
    btnOpenCompareModal.addEventListener('click', openCompareModal);
  }
  const btnDockCompare = document.getElementById('btnDockCompare');
  if (btnDockCompare) {
    btnDockCompare.addEventListener('click', openCompareModal);
  }
  const btnCloseCompareModal = document.getElementById('btnCloseCompareModal');
  if (btnCloseCompareModal) {
    btnCloseCompareModal.addEventListener('click', () => {
      document.getElementById('compareModal').classList.remove('open');
    });
  }
  const btnDockClear = document.getElementById('btnDockClear');
  if (btnDockClear) {
    btnDockClear.addEventListener('click', () => {
      savedCodes = [];
      customWeights = {};
      saveBasket();
      applyFiltersAndRender();
    });
  }

  // Mobile QR Code & PWA Install Modal
  let deferredInstallPrompt = null;
  const btnPwaInstall = document.getElementById('btnPwaInstallPrompt');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (btnPwaInstall) btnPwaInstall.style.display = 'block';
  });

  if (btnPwaInstall) {
    btnPwaInstall.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      btnPwaInstall.style.display = 'none';
    });
  }

  async function openMobileQrModal() {
    const modal = document.getElementById('mobileQrModal');
    if (!modal) return;
    modal.classList.add('open');

    let targetUrl = window.location.href;
    // If running on localhost, check if /api/netinfo returns a LAN IP for Wi-Fi mobile access
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      try {
        const res = await fetch('/api/netinfo');
        if (res.ok) {
          const info = await res.json();
          if (info && info.ip && info.ip !== 'localhost') {
            targetUrl = `http://${info.ip}:${window.location.port || info.port || 3000}/kb-etf.html`;
          }
        }
      } catch (e) {}
    }

    const urlInput = document.getElementById('mobileAccessUrlInput');
    const qrImg = document.getElementById('qrCodeImg');
    if (urlInput) urlInput.value = targetUrl;
    if (qrImg) {
      qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=6&data=${encodeURIComponent(targetUrl)}`;
    }
  }

  const btnOpenMobileQr = document.getElementById('btnOpenMobileQrModal');
  if (btnOpenMobileQr) {
    btnOpenMobileQr.addEventListener('click', openMobileQrModal);
  }

  const btnCloseMobileQr = document.getElementById('btnCloseMobileQrModal');
  if (btnCloseMobileQr) {
    btnCloseMobileQr.addEventListener('click', () => {
      document.getElementById('mobileQrModal').classList.remove('open');
    });
  }

  const btnCopyUrl = document.getElementById('btnCopyMobileUrl');
  if (btnCopyUrl) {
    btnCopyUrl.addEventListener('click', () => {
      const inp = document.getElementById('mobileAccessUrlInput');
      if (!inp) return;
      navigator.clipboard.writeText(inp.value).then(() => {
        btnCopyUrl.textContent = '복사됨 ✓';
        setTimeout(() => { btnCopyUrl.textContent = '복사'; }, 1800);
      });
    });
  }

  // Register dedicated /kb-etf Service Worker & clean up legacy root SW so /1r and /kb-etf are 2 independent apps
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((reg) => {
        if (reg.scope === location.origin + '/') {
          reg.unregister();
        }
      });
    }).catch(() => {});
    const isGhPagesSubpath = location.pathname.startsWith('/kb-pension-radar');
    navigator.serviceWorker.register(
      isGhPagesSubpath ? '/kb-pension-radar/sw-kb.js' : '/sw-kb.js',
      { scope: isGhPagesSubpath ? '/kb-pension-radar/' : '/kb-etf' }
    ).catch(() => {});
  }

  // Close modals on backdrop click
  document.querySelectorAll('.modal-backdrop').forEach(bd => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) bd.classList.remove('open');
    });
  });

  window.addEventListener('resize', () => {
    if (document.getElementById('detailModal').classList.contains('open')) {
      drawDetailInteractiveChart();
    }
  });

  // Init
  loadEtfList('week');
  startAutoMarketSyncTimer();
})();
