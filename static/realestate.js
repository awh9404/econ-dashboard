"use strict";
/* 부동산 탭: KB부동산 월간 시계열 — 왼쪽에서 기간·지역 선택, 위에서 데이터 선택, 큰 그래프 하나.
   app.js의 도우미(css, alpha, baseOptions, line, fmtDate, EVENTS, eventLines, endLabels)를 함께 쓴다. */

// 버튼 순서와 색. 데이터 키는 kb.py의 SERIES와 같다.
const RE_SERIES = [
  ["sale", "매매", "#2f6fd0"],
  ["jeonse", "전세", "#d63a3a"],
  ["ratio", "전세가율", "#8a56c9"],
  ["buyer", "매수우위", "#e0458f"],
  ["supply", "전세수급", "#e8892b"],
  ["deal_trade", "매매거래량", "#1d5fb8"],     // 국토교통부 실거래가 (계약일 기준 건수)
  ["deal_jeonse", "전세거래량", "#c8423a"],
  ["deal_wolse", "월세거래량", "#6b7a8c"],
  ["unsold", "미분양", "#3aa45c"],          // 국토교통부 (KOSIS, 없으면 ECOS)
  ["unsold_done", "준공후미분양", "#8a6d1f"],
];
const RE_DEALS = { deal_trade: "trade", deal_jeonse: "jeonse", deal_wolse: "wolse" };
// 기준선: 이 값보다 위/아래로 시장 분위기를 읽는다 (사용자가 정한 값)
const RE_REF = { buyer: 50, supply: 150 };
// 위쪽(최상위) 지역 보여줄 순서
// 지역 목록에서 숨길 묶음 지역 (사용자 요청)
const RE_HIDE = new Set(["전국", "수도권", "6개광역시", "5개광역시", "기타지방"]);
const RE_TOP_ORDER = ["서울특별시", "경기도", "인천광역시", "세종특별자치시", "대전광역시", "부산광역시",
  "대구광역시", "울산광역시", "광주광역시", "강원특별자치도", "충청북도", "충청남도",
  "전북특별자치도", "전라남도", "경상북도", "경상남도", "제주특별자치도"];

const re = {
  data: null, loading: false,
  region: "서울특별시",
  on: new Set(["sale", "jeonse", "buyer"]),
  y0: 2000, m0: 1, y1: null, m1: null,
  rebase: null,          // 매매·전세 기준점 'YYYY-MM-01' (null이면 KB 원래 기준)
  open: new Set(["서울특별시"]),
};

// KB 자료(외부)에서 온 글자와 검색어를 HTML에 넣기 전에 특수문자를 바꿔 둔다
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const reMonth = (n) => { const b = 1986 * 12 + n; return `${Math.floor(b / 12)}-${String(b % 12 + 1).padStart(2, "0")}-01`; };
const rePoints = (sid, key) => {
  const s = re.data.series[sid]?.data?.[key];
  if (!s) return [];
  const [start, vals] = s;
  const out = [];
  vals.forEach((v, i) => { if (v != null) out.push([reMonth(start + i), v]); });
  return out;
};
const reRegion = (key) => re.data.regions.find((r) => r.key === key);
// 이 지역에 자료가 없으면 상위 지역(예: 수성구 → 대구광역시)에서 찾는다. 없으면 null
const reSource = (sid, key) => {
  for (let k = key; k; k = reRegion(k)?.parent) if (re.data.series[sid]?.data[k]) return k;
  return null;
};
const reTitle = (key) => key.split("/").filter((p, i, a) => i === a.length - 1 || !/개구$/.test(p)).join(" ");

/* ── 지역 목록 ──────────────────────────────────── */
function reTree() {
  const box = document.getElementById("re-tree");
  const q = document.getElementById("re-search").value.trim().replace(/\s/g, "");
  const kids = {};
  for (const r of re.data.regions) if (!RE_HIDE.has(r.key)) (kids[r.parent || ""] ||= []).push(r);
  const tops = (kids[""] || []).slice().sort((a, b) => {
    const ia = RE_TOP_ORDER.indexOf(a.name), ib = RE_TOP_ORDER.indexOf(b.name);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const node = (r, depth) => {
    const has = (kids[r.key] || []).length > 0, open = re.open.has(r.key);
    const id = "re-r-" + r.key.replace(/[^\w가-힣]/g, "_");
    let h = `<div class="re-node${r.agg ? " agg" : ""}">` +
      `<button type="button" class="tw${has ? "" : " leaf"}" data-tw="${esc(r.key)}" aria-label="${esc(r.name)} ${open ? "접기" : "펼치기"}" aria-expanded="${open}">${open ? "−" : "+"}</button>` +
      `<label for="${id}"><input type="radio" name="re-region" id="${id}" value="${esc(r.key)}"${r.key === re.region ? " checked" : ""}><span>${esc(r.name)}</span></label></div>`;
    if (has && open) h += `<div class="re-kids">${kids[r.key].map((k) => node(k, depth + 1)).join("")}</div>`;
    return h;
  };
  if (q) {
    // 검색: 이름에 검색어가 들어간 지역을 '상위 지역' 표시와 함께 평평하게
    const hits = re.data.regions.filter((r) => !RE_HIDE.has(r.key) && r.name.replace(/\s/g, "").includes(q)).slice(0, 80);
    box.innerHTML = hits.length ? hits.map((r) => {
      const id = "re-r-" + r.key.replace(/[^\w가-힣]/g, "_");
      const path = r.parent ? reTitle(r.parent) : "";
      return `<div class="re-node"><button type="button" class="tw leaf" tabindex="-1" aria-hidden="true"></button>` +
        `<label for="${id}"><input type="radio" name="re-region" id="${id}" value="${esc(r.key)}"${r.key === re.region ? " checked" : ""}>` +
        `<span>${esc(r.name)}</span><span class="re-path">${esc(path)}</span></label></div>`;
    }).join("") : `<p class="note">'${esc(q)}'에 맞는 지역이 없습니다.</p>`;
  } else {
    box.innerHTML = tops.map((r) => node(r, 0)).join("");
  }
}

/* ── 데이터 선택 버튼 ───────────────────────────── */
function reChips() {
  const box = document.getElementById("re-chips");
  box.innerHTML = RE_SERIES.filter(([sid]) => re.data.series[sid]).map(([sid, name, color]) => {
    const src = reSource(sid, re.region), has = !!src;
    const on = has && re.on.has(sid);
    return `<button type="button" class="re-chip" data-sid="${sid}" style="--c:${color}" aria-pressed="${on}"` +
      `${has ? (src !== re.region ? ` title="${esc(reTitle(src))} 값"` : "") : ` disabled title="${esc(reTitle(re.region))}은(는) 이 자료가 없습니다"`}>` +
      `${esc(name)}${has && src !== re.region ? `<small style="opacity:.7">(${esc(src.split("/").pop())})</small>` : ""}</button>`;
  }).join("");
}

/* ── 기간 선택 ──────────────────────────────────── */
function rePeriod() {
  const last = Math.max(...Object.values(re.data.series.sale.data).map(([s, v]) => s + v.length - 1));
  const lastDate = reMonth(last);
  const ly = +lastDate.slice(0, 4), lm = +lastDate.slice(5, 7);
  if (re.y1 == null) { re.y1 = ly; re.m1 = lm; }
  const years = []; for (let y = 1986; y <= ly; y++) years.push(y);
  const fill = (id, arr, v) => {
    const el = document.getElementById(id);
    el.innerHTML = arr.map((x) => `<option value="${x}"${x === v ? " selected" : ""}>${typeof x === "number" && x < 13 && id.includes("m") ? String(x).padStart(2, "0") : x}</option>`).join("");
  };
  const months = [...Array(12)].map((_, i) => i + 1);
  fill("re-y0", years, re.y0); fill("re-m0", months, re.m0);
  fill("re-y1", years, re.y1); fill("re-m1", months, re.m1);
}

/* ── 그래프 ─────────────────────────────────────── */
// 매매·전세 기준점 세로선
const reBaseLine = {
  id: "reBaseLine",
  afterDatasetsDraw(chart, _a, opts) {
    if (!opts.date) return;
    const { ctx, chartArea: a, scales: { x } } = chart;
    const px = x.getPixelForValue(new Date(opts.date).getTime());
    if (px < a.left || px > a.right) return;
    ctx.save();
    ctx.strokeStyle = alpha("#e0525e", 0.55); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
    ctx.restore();
  },
};

function reRender() {
  const key = re.region;
  const from = `${re.y0}-${String(re.m0).padStart(2, "0")}-01`, to = `${re.y1}-${String(re.m1).padStart(2, "0")}-01`;
  const inRange = (p) => p.filter(([d]) => d >= from && d <= to);
  const sets = [];
  const scales = {};
  for (const [sid, name, color] of RE_SERIES) {
    const src = reSource(sid, key);
    if (!re.on.has(sid) || !src) continue;
    let pts = rePoints(sid, src);
    const price = sid === "sale" || sid === "jeonse";
    if (price && re.rebase) {
      // 기준점 = 100 으로 다시 계산 (매매·전세를 같은 출발점에서 비교)
      const b = pts.find(([d]) => d === re.rebase);
      if (b) pts = pts.map(([d, v]) => [d, +(v / b[1] * 100).toFixed(2)]);
    }
    pts = inRange(pts);
    if (!pts.length) continue;
    // 매매·전세는 같은 눈금, 미분양·준공후미분양도 같은 눈금(양을 비교), 나머지는 선마다 자기 눈금
    const deal = sid in RE_DEALS;
    const axis = price ? "y_price" : (sid === "unsold" || sid === "unsold_done") ? "y_unsold" : deal ? "y_deals" : `y_${sid}`;
    scales[axis] = { display: false, grace: "4%" };
    const unit = re.data.series[sid].meta.unit === "%" ? "%" : "";
    const lab = src !== key ? `${name}(${src.split("/").pop()})` : name;   // 상위 지역 값이면 이름 옆에 표시
    if (sid === "unsold" || sid === "unsold_done") {
      // 미분양은 선 그래프 (0부터 눈금), 끝 이름표는 '호' 단위 정수로.
      // 2000~2006년은 매년 12월 값만 있어서 그 구간은 점선으로 구분
      const annualTs = re.data.series[sid].annual_until ? new Date(re.data.series[sid].annual_until).getTime() : -Infinity;
      scales[axis] = { display: false, beginAtZero: true, grace: "4%" };
      sets.push(line(lab, pts, color, { unit: "호", yAxisID: axis, borderWidth: 2, short: lab,
        segment: { borderDash: (c) => (c.p0.parsed.x < annualTs ? [4, 4] : undefined) },
        endText: `${lab} ${pts.at(-1)[1].toLocaleString("ko-KR")}호` }));
      continue;
    }
    if (deal) {
      // 매매·전세·월세 거래량은 같은 눈금(0부터)으로 양을 비교. 지난달은 아직 신고 중이라 점선
      const provTs = new Date(`${re.molit.provisional_from}-01`).getTime();
      scales[axis] = { display: false, beginAtZero: true, grace: "4%" };
      sets.push(line(lab, pts, color, { unit: "건", yAxisID: axis, borderWidth: 2, short: lab,
        segment: { borderDash: (c) => (c.p1.parsed.x >= provTs ? [4, 4] : undefined) },
        endText: `${lab} ${pts.at(-1)[1].toLocaleString("ko-KR")}건` }));
      continue;
    }
    sets.push(line(lab, pts, color, { unit, yAxisID: axis, borderWidth: price ? 3 : 2, short: lab }));
    if (RE_REF[sid] != null) {
      // 같은 눈금 위에 가로 점선 (기간 전체 폭)
      const ref = RE_REF[sid];
      sets.push(line(`${name} 기준`, [[pts[0][0], ref], [pts.at(-1)[0], ref]], alpha(color, 0.75), {
        unit, yAxisID: axis, borderWidth: 1.5, borderDash: [6, 5], noHover: true, endText: `${name} 기준 ${ref}`,
      }));
    }
  }
  const opts = baseOptions({ freq: "M" });
  delete opts.scales.y;
  Object.assign(opts.scales, scales);
  opts.layout = { padding: { top: 34, right: 160 } };  // 선 끝 이름표 자리 (예: "전세수급(경상북도) 172.85")
  opts.plugins.legend.display = false;   // 선 끝에 이름이 붙으므로
  opts.plugins.eventLines = { events: EVENTS, rule: css("--muted"), muted: css("--muted"), ink: css("--ink") };
  opts.plugins.reBaseLine = { date: re.rebase };
  opts.onClick = (evt, _els, chart) => {
    // 클릭한 달을 매매·전세 기준점(=100)으로. 같은 달을 다시 누르면 해제
    const t = chart.scales.x.getValueForPixel(evt.x);
    const d = new Date(t); const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    re.rebase = re.rebase === m ? null : m;
    setTimeout(reRender, 0);  // 클릭 처리 중인 그래프를 바로 지우면 Chart.js 오류가 나므로 한 박자 뒤에
  };
  if (charts["chart-re"]) charts["chart-re"].destroy();
  charts["chart-re"] = new Chart(document.getElementById("chart-re"),
    { type: "line", data: { datasets: sets }, options: opts, plugins: [eventLines, endLabels, reBaseLine] });

  document.getElementById("re-title").textContent = reTitle(key);
  const base = re.rebase ? `${fmtDate(re.rebase, "M")} = 100` : "2022.01 = 100 (KB 원래 기준)";
  document.getElementById("re-sub").textContent =
    `매매·전세 기준점 ${base} · 그래프를 클릭하면 그 달이 기준점이 됩니다` + (re.rebase ? " (같은 달을 다시 누르면 해제)" : "");
  const missing = RE_SERIES.filter(([sid]) => re.data.series[sid] && !reSource(sid, key)).map(([, n]) => n);
  // 상위 지역 값으로 대신 보여주는 것들: {상위지역: [지표들]}
  const borrowed = {};
  for (const [sid, n] of RE_SERIES) {
    const src = re.data.series[sid] && reSource(sid, key);
    if (src && src !== key && re.on.has(sid)) (borrowed[reTitle(src)] ||= []).push(n);
  }
  document.getElementById("re-note").textContent =
    `출처: KB부동산 월간 주택 시계열(${re.data.source_file}, 아파트 기준). 선마다 자기 눈금으로 그려서 모양을 비교하며, 정확한 값은 마우스를 올리면 나옵니다.` +
    Object.entries(borrowed).map(([p, ns]) => ` ${ns.join("·")}은(는) 이 지역 자료가 없어 ${p} 값을 보여줍니다.`).join("") +
    (missing.length ? ` 이 지역은 ${missing.join("·")} 자료가 없습니다.` : "") +
    (re.data.joined?.[key] ? ` ${Object.entries(re.data.joined[key].since).length ? Object.values(re.data.joined[key].since)[0] : ""}부터는 ` +
      `${re.data.joined[key].from}(광주+전남) 값으로 이어 붙였습니다(지역 범위가 넓어져 값이 튈 수 있음).` : "") +
    (re.data.error ? ` ⚠ 최신 KB 자료를 받지 못해 이전 자료를 보여줍니다 (${re.data.error}).` : "") +
    unsoldNote(key) + dealNote();
}

// 거래량 안내 (출처, 신고 중인 달, 과거 자료 채우는 진행 상황)
function dealNote() {
  if (!re.molit || !Object.keys(RE_DEALS).some((s) => re.on.has(s) && re.data.series[s])) return "";
  const ym = (s) => `${s.slice(0, 4)}.${s.slice(4)}`;
  const g = re.molit.progress || {};
  const prog = [["trade", "매매"], ["rent", "전월세"]].filter(([k]) => g[k])
    .map(([k, n]) => `${n} ${ym(g[k].oldest)}~ (${ym(g[k].start)}부터 채우는 중 ${g[k].pct}%)`).join(", ");
  return ` 거래량: 국토교통부 아파트 실거래가, 계약일 기준 건수(매매는 해제된 거래 제외). 전세=월세 0원, 월세=월세 있는 계약이며,` +
    ` 같은 단지·같은 층·같은 날 계약은 한 건으로 치고 보증금 500만 원 미만 월세는 뺐습니다(다른 거래량 사이트와 비슷하게 맞춤).` +
    ` 이번 달은 빼고, 지난달은 신고 기한(계약 후 30일)이 남아 점선으로 그립니다.` +
    (prog ? ` 과거 자료는 매일 조금씩 받아 채웁니다: ${prog}.` : "");
}

// 국토부 지역 경로('경기도/수원시/장안구')를 KB 지역 키에 맞춘다. '강남11개구' 같은 묶음은 아래 구를 더한다
function reDeals(m) {
  const sumPacked = (list) => {
    const lo = Math.min(...list.map(([s]) => s)), hi = Math.max(...list.map(([s, v]) => s + v.length - 1));
    const vals = [];
    for (let i = lo; i <= hi; i++) {
      const xs = list.map(([s, v]) => v[i - s]).filter((x) => x != null);
      vals.push(xs.length ? xs.reduce((a, b) => a + b, 0) : null);
    }
    return [lo, vals];
  };
  // 이번 달(아직 끝나지 않음)은 뺀다
  const [py, pm] = m.provisional_from.split("-").map(Number);
  const cut = (py - 1986) * 12 + pm;   // 이번 달 번호
  for (const [sid, k] of Object.entries(RE_DEALS)) {
    const src = m.series?.[k];
    if (!src || !Object.keys(src).length) continue;
    const data = {};
    for (const r of re.data.regions) {
      if (/개구$/.test(r.name)) continue;
      const parts = r.key.split("/").filter((p) => !/개구$/.test(p));
      const last = parts.pop(), base = parts.length ? parts.join("/") + "/" : "";
      const hit = [last, last + "시", last.replace(/시$/, "")].map((x) => base + x).find((c) => src[c]);
      if (hit) data[r.key] = src[hit];
    }
    for (const r of re.data.regions) {
      if (!/개구$/.test(r.name)) continue;
      const kids = re.data.regions.filter((c) => c.parent === r.key && data[c.key]).map((c) => data[c.key]);
      if (kids.length) data[r.key] = sumPacked(kids);
    }
    for (const [rk, [s, v]] of Object.entries(data)) {
      const vv = v.slice(0, Math.max(0, cut - s));
      if (vv.length) data[rk] = [s, vv]; else delete data[rk];
    }
    re.data.series[sid] = { meta: { unit: "건", source: "국토교통부 실거래가" }, data };
  }
  re.molit = m;
}

// 미분양 안내 (출처, 광주 이어 붙임, 전남 중단)
function unsoldNote(key) {
  const u = re.data.series.unsold;
  if (!u || !(re.on.has("unsold") || re.on.has("unsold_done"))) return "";
  const src = reSource("unsold", key);
  let t = ` 미분양: ${u.meta.source}, 단위 호.`;
  if (u.annual_until) t += " 2000~2006년은 시·도별 매년 12월 값만 있어 점선으로, 시·군·구 값과 준공후미분양은 2007년부터 있습니다.";
  if (src && u.joined?.[src]) t += ` ${reTitle(src)} 미분양은 ${u.joined[src].since.replace("-", ".")}부터 ${u.joined[src].from} 값입니다.`;
  if (src && u.ended?.[src]) t += ` ${u.ended[src]}`;
  return t;
}

/* ── 처음 열 때 불러오기 + 이벤트 ───────────────── */
async function reInit() {
  if (re.data || re.loading) return;
  re.loading = true;
  try {
    const r = await fetch(window.STATIC_KB_URL ? `${window.STATIC_KB_URL}?t=${Date.now()}` : "/api/kb");
    const d = await r.json();
    if (!d.regions) throw new Error(d.error || "KB 자료가 없습니다");
    re.data = d;
    try {
      const e = await fetch(window.STATIC_DATA_URL ? `${window.STATIC_DATA_URL}?t=${Date.now()}` : "/api/data").then((x) => x.json());
      // 미분양 지역 키('대구광역시/수성구')를 KB 지역 키('서울특별시/강남11개구/강남구' 등)에 맞춘다
      for (const sid of ["unsold", "unsold_done"]) {
        const u = e.realestate?.[sid];
        if (!u || !Object.keys(u.data).length) continue;
        const data = {};
        for (const r of re.data.regions) {
          const top = r.key.split("/")[0];
          const cands = r.level === 0 ? [top] : [`${top}/${r.name}`, `${top}/${r.name}시`, `${top}/${r.name.replace(/시$/, "")}`];
          const hit = cands.find((c) => u.data[c]);
          if (hit) data[r.key] = u.data[hit];
        }
        re.data.series[sid] = { ...u, data };
      }
    } catch { /* 미분양을 못 받아도 KB 그래프는 그대로 */ }
    try {
      const m = await fetch(window.STATIC_MOLIT_URL ? `${window.STATIC_MOLIT_URL}?t=${Date.now()}` : "/api/molit").then((x) => x.json());
      if (m.provisional_from) reDeals(m);
    } catch { /* 거래량을 못 받아도 나머지는 그대로 */ }
  } catch (e) {
    document.getElementById("re-title").textContent = "KB부동산 자료를 불러오지 못했습니다";
    document.getElementById("re-note").textContent = String(e.message || e);
    re.loading = false;
    return;
  }
  rePeriod(); reTree(); reChips(); reRender();

  document.getElementById("re-tree").addEventListener("click", (e) => {
    const tw = e.target.closest("[data-tw]");
    if (tw && !tw.classList.contains("leaf")) {
      const k = tw.dataset.tw; re.open.has(k) ? re.open.delete(k) : re.open.add(k); reTree();
    }
  });
  document.getElementById("re-tree").addEventListener("change", (e) => {
    if (e.target.name !== "re-region") return;
    re.region = e.target.value;
    // 선택한 지역의 상위들을 펼쳐 둠
    let p = reRegion(re.region)?.parent; while (p) { re.open.add(p); p = reRegion(p)?.parent; }
    reChips(); reRender();
  });
  document.getElementById("re-search").addEventListener("input", reTree);
  document.getElementById("re-chips").addEventListener("click", (e) => {
    const b = e.target.closest(".re-chip"); if (!b || b.disabled) return;
    const sid = b.dataset.sid; re.on.has(sid) ? re.on.delete(sid) : re.on.add(sid);
    reChips(); reRender();
  });
  for (const id of ["re-y0", "re-m0", "re-y1", "re-m1"]) {
    document.getElementById(id).addEventListener("change", (e) => {
      const k = id.slice(3); re[k] = +e.target.value;
      // 시작이 끝보다 늦으면 맞바꾼다
      if (re.y0 * 12 + re.m0 > re.y1 * 12 + re.m1) { [re.y0, re.y1] = [re.y1, re.y0]; [re.m0, re.m1] = [re.m1, re.m0]; rePeriod(); }
      reRender();
    });
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => re.data && reRender());
}
window.reInit = reInit;
