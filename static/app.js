"use strict";

const TILES = {
  kr: ["kr_base_rate", "kr_usdkrw", "kr_ktb10", "kr_fx_reserves", "kr_mortgage",
       "kr_mortgage_spread", "m1_yoy", "m2_yoy_new", "m1m2_new"],
  us: ["us_fed_upper", "us_ust10"],
};
const SHORT = {
  m1_yoy: "M1 증가율(전년동월비)",
  m2_yoy_new: "신 M2 증가율(전년동월비)",
  m1m2_new: "M1/신 M2 비율",
  kr_mortgage: "주담대 금리(신규)",
};
// 장기 M1/M2 차트에 표시할 주요 사건 ["YYYY-MM", "이름"]. 자유롭게 추가·삭제하세요.
const EVENTS = [
  ["1988-09", "서울올림픽"],
  ["1997-11", "IMF 외환위기"],
  ["2001-09", "닷컴버블"],
  ["2003-03", "카드사태"],
  ["2008-09", "금융위기"],
  ["2011-08", "저축은행·유럽재정위기"],
  ["2020-03", "코로나19"],
  ["2022-07", "빅스텝 금리인상"],
];
const DELTA_LABEL = { D: "전일 대비", M: "전월 대비", Q: "전분기 대비" };

const state = {
  data: null,
  bondYears: 0, fxYears: 0,   // 0 = 전체(2020~)
  basis: "new", moneyKind: "yoy", longBasis: "old", longAvg: "all", longHouse: true, group: "total", mortYears: 0,
};
const charts = {};
const $ = (s) => document.querySelector(s);

/* ── 서식 ───────────────────────────────────────────── */
function fmt(v, unit) {
  if (v == null || Number.isNaN(v)) return "–";
  const n = (d) => v.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
  switch (unit) {
    case "%": return n(2) + "%";
    case "%p": return n(2) + "%p";
    case "원": return n(1) + "원";
    case "억달러": return n(0) + "억달러";
    case "호": return n(0) + "호";
    case "건": return n(0) + "건";
    case "지수": return n(0);
    default: return n(2) + (unit ? " " + unit : "");
  }
}
function fmtDelta(d, unit) {
  const u = unit === "%" || unit === "%p" ? "%p" : unit === "지수" ? "" : unit;
  const digits = u === "%p" ? 2 : unit === "억달러" ? 0 : unit === "지수" ? 0 : 1;
  const s = Math.abs(d).toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return s + (u ? (u === "%p" ? "%p" : u) : "");
}
function fmtDate(d, freq) {
  const [y, m, day] = d.split("-");
  if (freq === "D") return `${y}.${m}.${day}`;
  if (freq === "Q") return `${y}년 ${Math.floor((+m - 1) / 3) + 1}분기`;
  return `${y}.${m}`;
}
function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function alpha(color, a) {
  const c = color.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${a})`;
}

/* ── 데이터 도우미 ─────────────────────────────────── */
const S = (id) => state.data.series[id];
function lastYears(points, years) {
  if (!points.length || !years) return points;
  const end = new Date(points[points.length - 1][0]);
  const cut = new Date(end); cut.setFullYear(end.getFullYear() - years);
  const c = cut.toISOString().slice(0, 10);
  return points.filter((p) => p[0] >= c);
}
const xy = (points) => points.map(([x, y]) => ({ x, y }));
function movingAvg(points, n) {
  const out = [];
  for (let i = n - 1; i < points.length; i++) {
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += points[j][1];
    out.push([points[i][0], s / n]);
  }
  return out;
}

/* ── 차트 공통 ─────────────────────────────────────── */
/* 마우스 위치에서 '선마다 가장 가까운 점'을 고른다.
   일별·월별 선이 섞여 있어도 각 선의 그 시점 값을 한꺼번에 보여주기 위해. */
function setupHover() {
  Chart.Interaction.modes.nearestEach = (chart, e) => {
    const pos = Chart.helpers.getRelativePosition(e, chart);
    const items = [];
    chart.data.datasets.forEach((ds, di) => {
      const meta = chart.getDatasetMeta(di);
      if (meta.hidden || ds.noHover || !meta.data.length) return;
      // x 좌표로 이진 탐색
      let lo = 0, hi = meta.data.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; (meta.data[mid].x < pos.x ? (lo = mid) : (hi = mid)); }
      const idx = Math.abs(meta.data[lo].x - pos.x) <= Math.abs(meta.data[hi].x - pos.x) ? lo : hi;
      const el = meta.data[idx];
      if (ds.sameMonth) {
        // 이 선은 마우스가 가리키는 달에 값이 있을 때만 보여준다 (예: 아직 발표 안 된 분기에 지난 분기 값이 뜨지 않게)
        const d = new Date(chart.scales.x.getValueForPixel(pos.x) + 15 * 864e5);   // 가장 가까운 달 1일로 반올림
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
        if (ds.data[idx]?.x !== key) return;
      }
      if (Math.abs(el.x - pos.x) <= 30) items.push({ element: el, datasetIndex: di, index: idx });
    });
    return items;
  };
  // 세로 기준선
  Chart.register({
    id: "crosshair",
    afterDatasetsDraw(chart) {
      const act = chart.tooltip?.getActiveElements?.() || [];
      if (!act.length) return;
      const { ctx, chartArea: a } = chart;
      const x = act[0].element.x;
      ctx.save();
      ctx.strokeStyle = alpha(css("--muted"), 0.55);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, a.top); ctx.lineTo(x, a.bottom); ctx.stroke();
      ctx.restore();
    },
  });
}

function baseOptions({ freq = "M", y1 = false, yUnit = "", y1Unit = "" } = {}) {
  const ink = css("--ink"), muted = css("--muted"), rule = css("--rule");
  const tickFmt = (unit) => (v) => unit === "%" || unit === "%p" ? v + (unit === "%p" ? "%p" : "%") : v.toLocaleString("ko-KR");
  const o = {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: "nearestEach", intersect: false },
    hover: { mode: "nearestEach", intersect: false },
    plugins: {
      legend: { labels: { color: ink, usePointStyle: true, pointStyle: "circle", boxWidth: 8, boxHeight: 8, padding: 16,
                          font: { family: "Pretendard Variable, sans-serif", size: 12 },
                          filter: (item, data) => !data.datasets[item.datasetIndex].hideLegend } },
      tooltip: { cornerRadius: 10, padding: 10, usePointStyle: true, boxPadding: 4,
        callbacks: {
          title: (items) => items.length ? fmtDate(items[0].raw.x, freq) : "",
          // labelNote: 값 뒤에 붙일 설명 (예: 분기 자료의 "(2026년 1분기)")
          // valueFmt: 선마다 값 표시 방식을 바꿀 때 (예: 월세거래비율은 소수점 없이)
          label: (it) => `${it.dataset.label}: ${it.dataset.valueFmt ? it.dataset.valueFmt(it.parsed.y) : fmt(it.parsed.y, it.dataset.unit)}${it.dataset.labelNote ? it.dataset.labelNote(it.raw.x) : ""}`,
        },
      },
    },
    scales: {
      x: { type: "time", ticks: { color: muted, maxRotation: 0, autoSkipPadding: 18 }, grid: { display: false },
           time: { tooltipFormat: "yyyy-MM-dd", displayFormats: { year: "yyyy", month: "yy.MM", quarter: "yy.MM", day: "MM.dd" } } },
      y: { position: "left", ticks: { color: muted, callback: tickFmt(yUnit) }, grid: { color: rule }, border: { display: false } },
    },
  };
  if (y1) o.scales.y1 = { position: "right", ticks: { color: muted, callback: tickFmt(y1Unit) }, grid: { display: false } };
  return o;
}
function line(label, points, color, extra = {}) {
  return { type: "line", label, data: xy(points), borderColor: color, backgroundColor: color,
           borderWidth: 2, pointRadius: 0, pointHitRadius: 0,
           // 마우스를 올렸을 때 그 지점을 또렷한 동그라미로 (흰 테두리)
           pointHoverRadius: 5, pointHoverBorderWidth: 2, pointHoverBackgroundColor: color, pointHoverBorderColor: css("--surface"),
           // 둥근 선: 값이 꼭짓점을 넘어 튀지 않는 monotone 곡선 (계단형 선은 그대로 계단)
           cubicInterpolationMode: "monotone", borderCapStyle: "round", borderJoinStyle: "round", ...extra };
}
function draw(id, config) {
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart(document.getElementById(id), { type: "line", ...config });
}

/* ── 히어로 ───────────────────────────────────────── */
function renderHero() {
  const kr = S("kr_base_rate"), up = S("us_fed_upper"), lo = S("us_fed_lower");
  const k = kr.points.at(-1)[1], u = up.points.at(-1)[1], l = lo.points.at(-1)[1];
  $("#hero-kr").textContent = fmt(k, "%");
  $("#hero-us").textContent = `${l.toFixed(2)}~${fmt(u, "%")}`;
  // 한미 금리차는 관례대로 미국 목표범위 상단과 비교
  $("#hero-gap").textContent = (k - u >= 0 ? "+" : "−") + fmtDelta(k - u, "%");
  const kc = css("--kr"), uc = css("--us");
  draw("chart-hero", {
    data: { datasets: [
      line("한국 기준금리", kr.points, kc,
           { unit: "%", stepped: true, fill: { target: 1, above: alpha(kc, 0.16), below: alpha(uc, 0.14) } }),
      line("미국 기준금리(상단)", up.points, uc, { unit: "%", stepped: true }),
    ] },
    options: baseOptions({ freq: "D", yUnit: "%" }),
  });
}

/* ── 타일 ─────────────────────────────────────────── */
function spark(points, color) {
  const pts = lastYears(points, 1);
  if (pts.length < 2) return "";
  const ys = pts.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const d = pts.map((p, i) => `${(i / (pts.length - 1) * 72).toFixed(1)},${(28 - (p[1] - lo) / span * 26).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 72 30" aria-hidden="true"><polyline points="${d}" fill="none" stroke="${color}" stroke-width="1.5"/></svg>`;
}
function renderTiles() {
  for (const [country, ids] of Object.entries(TILES)) {
    const row = $(`#tiles-${country}`);
    row.innerHTML = "";
    const color = css(country === "kr" ? "--kr" : "--us");
    for (const id of ids) {
      const s = S(id);
      if (!s || !s.points.length) continue;
      const [d, v] = s.points.at(-1);
      const prev = s.points.at(-2);
      let delta = "";
      if (prev) {
        const diff = v - prev[1];
        const cls = diff > 0 ? "up" : diff < 0 ? "down" : "";
        const arrow = diff > 0 ? "▲" : diff < 0 ? "▼" : "";
        delta = `${DELTA_LABEL[s.freq]} <span class="${cls}">${arrow} ${diff === 0 ? "변동 없음" : fmtDelta(diff, s.unit)}</span>`;
      }
      const b = document.createElement("div");
      b.className = `tile ${country}`;
      const unitSplit = fmt(v, s.unit).match(/^([−\-\d,.]+)(.*)$/);
      b.innerHTML = `
        <span class="tile-name">${SHORT[id] || s.name}${s.sample && state.data.mode === "mixed" ? ' <span class="sample">(샘플)</span>' : ""}</span>
        <span class="tile-value">${unitSplit ? `${unitSplit[1]}<small>${unitSplit[2]}</small>` : fmt(v, s.unit)}</span>
        <span class="tile-delta">${fmtDate(d, s.freq)} ${delta}</span>
        ${spark(s.points, color)}`;
      row.appendChild(b);
    }
  }
}

/* ── 한·미 10년 국채 금리 ─────────────────────────── */
function renderBond() {
  const y = state.bondYears;
  const kr = lastYears(S("kr_ktb10").points, y), us = lastYears(S("us_ust10").points, y);
  // 금리차는 두 나라 모두 값이 있는 날만 (휴일이 서로 달라서)
  const usMap = new Map(us);
  const gap = kr.filter(([d]) => usMap.has(d)).map(([d, v]) => [d, +(v - usMap.get(d)).toFixed(3)]);
  const sets = [
    line("한국 국고채 10년", kr, css("--kr"), { unit: "%", borderWidth: 1.8, yAxisID: "y", short: "한국" }),
    line("미국채 10년", us, css("--us"), { unit: "%", borderWidth: 1.8, yAxisID: "y", short: "미국" }),
    { type: "bar", label: "금리차 한국−미국 (아래 막대)", data: xy(gap), unit: "%p", yAxisID: "y1", short: "금리차",
      backgroundColor: alpha(css("--pop"), 0.75), borderColor: css("--pop"),
      barPercentage: 1, categoryPercentage: 1, grouped: false },
  ];
  const opts = baseOptions({ freq: "D", y1: true, yUnit: "%", y1Unit: "%p" });
  // 위 칸: 10년물 선, 아래 칸: 금리차 막대 (같은 왼쪽에 칸을 나눠 쌓아서 서로 겹치지 않게)
  Object.assign(opts.scales.y, { stack: "bond", stackWeight: 3, offset: true });
  Object.assign(opts.scales.y1, { position: "left", stack: "bond", stackWeight: 1.4, offset: true,
    grid: { display: true, color: (c) => (c.tick.value === 0 ? css("--ink") : css("--rule")) } });
  // 쌓는 칸은 scales에 적힌 순서의 반대로 위에서부터 놓이므로, 막대(y1)를 먼저 적어 아래로 보낸다
  opts.scales = { x: opts.scales.x, y1: opts.scales.y1, y: opts.scales.y };
  opts.layout = { padding: { right: 96 } };

  if (charts["chart-bond"]) charts["chart-bond"].destroy();
  charts["chart-bond"] = new Chart(document.getElementById("chart-bond"),
    { type: "line", data: { datasets: sets }, options: opts, plugins: [endLabels] });
  const k = kr.at(-1), u = us.at(-1), g = gap.at(-1);
  $("#bond-note").textContent =
    `최신 한국 ${fmt(k[1], "%")}(${fmtDate(k[0], "D")}), 미국 ${fmt(u[1], "%")}(${fmtDate(u[0], "D")}). ` +
    `금리차(같은 날짜 기준, ${fmtDate(g[0], "D")}) ${g[1] >= 0 ? "+" : "−"}${fmtDelta(g[1], "%")}. ` +
    "아래 분홍 막대가 0보다 아래면 미국 금리가 더 높다는 뜻입니다.";
}

/* ── 원/달러 환율과 외환보유액 (1986~) ───────────── */
const FX_REF = 1300;  // 환율 기준선(원). 바꾸고 싶으면 이 숫자만 고치면 됨
function renderFx() {
  const y = state.fxYears;
  const fx = lastYears(S("kr_usdkrw_m_long").points, y), res = lastYears(S("kr_fx_reserves_long").points, y);
  const amber = css("--accent3");
  const sets = [
    line("원/달러 환율 (종가 월말, 왼쪽)", fx, css("--up"), { unit: "원", borderWidth: 2, yAxisID: "y" }),
    line("외환보유액 중 외환 (오른쪽)", res, amber, { unit: "억달러", borderWidth: 1.6, yAxisID: "y1",
      fill: { target: "origin" }, backgroundColor: alpha(amber, 0.18) }),
  ];
  // 1,300원 기준선 (그래프 전체 폭)
  const span = [fx[0][0], res[0][0]].sort()[0], end = [fx.at(-1)[0], res.at(-1)[0]].sort().at(-1);
  sets.push(line("기준 1,300원", [[span, FX_REF], [end, FX_REF]], css("--ink"),
                 { unit: "원", borderWidth: 1.2, borderDash: [6, 4], noHover: true, yAxisID: "y" }));
  const opts = baseOptions({ freq: "M", y1: true, yUnit: "원", y1Unit: "억달러" });
  opts.scales.y.ticks.callback = (v) => v.toLocaleString("ko-KR") + "원";
  opts.scales.y1.ticks.callback = (v) => v.toLocaleString("ko-KR") + "억$";
  opts.scales.y1.beginAtZero = true;
  opts.layout = { padding: { top: 34 } };
  opts.plugins.legend.position = "bottom";
  opts.plugins.eventLines = { events: EVENTS, rule: css("--muted"), muted: css("--muted"), ink: css("--ink") };
  if (charts["chart-fx"]) charts["chart-fx"].destroy();
  charts["chart-fx"] = new Chart(document.getElementById("chart-fx"),
    { type: "line", data: { datasets: sets }, options: opts, plugins: [eventLines] });
  const f = fx.at(-1), r = res.at(-1);
  const peak = fx.reduce((m, p) => (p[1] > m[1] ? p : m));
  $("#fx-note").textContent =
    `최신 환율 ${fmt(f[1], "원")}(${fmtDate(f[0], "M")} 말 종가), 외환보유액 중 외환 ${fmt(r[1], "억달러")}(${fmtDate(r[0], "M")} 말). ` +
    `이 기간 환율 최고치 ${fmt(peak[1], "원")}(${fmtDate(peak[0], "M")} 말). ` +
    "환율은 원/달러 종가(15:30)의 월말 값으로 1990.03부터 있습니다. 외환보유액은 금·SDR·IMF포지션을 뺀 외환(유가증권·예치금) 항목입니다. 한국은행 ECOS.";
}

/* ── 통화량 ───────────────────────────────────────── */
function bases() { return state.basis === "both" ? ["new", "old"] : [state.basis]; }
const BASIS_LABEL = { new: "신", old: "구" };
function coverage(id) {
  const p = S(id).points;
  return p.length ? `${fmtDate(p[0][0], "M")} ~ ${fmtDate(p.at(-1)[0], "M")}` : "없음";
}
function renderMoney() {
  const kind = state.moneyKind, c1 = css("--kr"), c2 = css("--accent3");
  const sets = [];
  // 전월비는 들쭉날쭉해서: 월별 값은 흐린 가는 선, 3개월 이동평균은 진한 선
  const add = (label, points, color, dash) => {
    if (kind === "mom") {
      sets.push(line(`${label} 월별`, points, alpha(color, 0.16), { unit: "%", borderWidth: 1, borderDash: dash, hideLegend: true }));
      sets.push(line(`${label} 3개월 평균`, movingAvg(points, 3), color, { unit: "%", borderWidth: 2, borderDash: dash }));
    } else {
      sets.push(line(label, points, color, { unit: "%", borderWidth: 1.6, borderDash: dash }));
    }
  };
  add("M1", S(`m1_${kind}`).points, c1);  // M1은 개편 대상이 아니라 하나뿐
  for (const b of bases()) {
    add(`${BASIS_LABEL[b]} M2`, S(`m2_${kind}_${b}`).points, c2,
        b === "old" && state.basis === "both" ? [5, 4] : undefined);
  }
  const opts = baseOptions({ freq: "M", yUnit: "%" });
  if (kind === "mom") {
    const ink = css("--ink"), rule = css("--rule");
    opts.scales.y.grid.color = (ctx) => (ctx.tick.value === 0 ? ink : rule);
  }
  draw("chart-money", { data: { datasets: sets }, options: opts });
  $("#money-note").textContent = `${coverage(`m1_${kind}`)}. ` +
    (kind === "yoy" ? "원계열 기준." : "계절조정계열 기준. 진한 선은 3개월 이동평균, 흐린 선은 월별 값.") +
    " 신 M2는 2026.1 개편으로 수익증권을 뺀 값, 구 M2는 수익증권을 포함한 기존 기준.";
}

/* 사건 세로선 + 통계 기준 변경선을 그리는 Chart.js 플러그인 */
const eventLines = {
  id: "eventLines",
  afterDatasetsDraw(chart, _args, opts) {
    const { ctx, chartArea: a, scales: { x } } = chart;
    ctx.save();
    ctx.font = "11px Pretendard Variable, sans-serif";
    ctx.textAlign = "center";
    (opts.events || []).forEach(([d, name], i) => {
      const px = x.getPixelForValue(new Date(d + "-01").getTime());
      if (px < a.left || px > a.right) return;
      ctx.strokeStyle = alpha(opts.rule, 0.45); ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
      const y = a.top - (i % 2 ? 4 : 20);  // 가까운 사건끼리 겹치지 않게 두 줄로 번갈아
      ctx.fillStyle = opts.muted;
      // 좁은 화면(휴대폰 등)에서는 글자가 겹치므로 연도만
      ctx.fillText(a.right - a.left < 700 ? d.slice(0, 4) : `${d.slice(0, 4)} ${name}`, px, y);
    });
    if (opts.breakAt) {
      const px = x.getPixelForValue(new Date(opts.breakAt).getTime());
      if (px >= a.left && px <= a.right) {
        ctx.strokeStyle = opts.ink; ctx.setLineDash([]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
        ctx.fillStyle = opts.ink; ctx.textAlign = "left";
        ctx.fillText("◀ 과거 통계 | 현재 통계 ▶", px - 74, a.bottom - 8);
      }
    }
    ctx.restore();
  },
};

function renderLong() {
  const s = S(state.longBasis === "old" ? "m1m2_long" : "m1m2_long_new"), pts = s.points;
  const red = css("--up"), ink = css("--ink");
  const win = state.longAvg === "all" ? pts : lastYears(pts, 10);
  const avg = win.reduce((t, p) => t + p[1], 0) / win.length;
  const label = state.longBasis === "old" ? "M1/구 M2" : "M1/신 M2";
  const sets = [
    line(label, pts, red, { unit: "%", borderWidth: 2, yAxisID: "y" }),
    line(`M1/M2 ${state.longAvg === "all" ? "전체" : "최근 10년"} 평균`, [[win[0][0], avg], [pts.at(-1)[0], avg]],
         alpha(red, 0.6), { unit: "%", borderWidth: 1.2, borderDash: [6, 4], noHover: true, yAxisID: "y" }),
  ];
  if (state.longHouse) {
    const h = S("kr_house_seoul_apt").points.filter((p) => p[0] >= pts[0][0]);
    sets.push(line("서울 아파트 매매지수 (오른쪽)", h, ink, { unit: "", borderWidth: 2, yAxisID: "y1" }));
  }
  const opts = baseOptions({ freq: "M", y1: state.longHouse, yUnit: "%", y1Unit: "" });
  opts.layout = { padding: { top: 34 } };
  opts.plugins.legend.position = "bottom";  // 위쪽은 사건 이름 자리
  opts.plugins.eventLines = { events: EVENTS, breakAt: s.break_at, rule: css("--muted"), muted: css("--muted"), ink };
  if (charts["chart-long"]) charts["chart-long"].destroy();
  charts["chart-long"] = new Chart(document.getElementById("chart-long"),
    { type: "line", data: { datasets: sets }, options: opts, plugins: [eventLines] });

  const last = pts.at(-1);
  $("#long-note").textContent =
    `${fmtDate(win[0][0], "M")}~${fmtDate(last[0], "M")} 평균 ${fmt(avg, "%")}, 최신 ${fmtDate(last[0], "M")} ${fmt(last[1], "%")} ` +
    `(평균 대비 ${last[1] >= avg ? "+" : "−"}${fmtDelta(last[1] - avg, "%")}). 평잔 원계열 기준.` +
    (s.break_at ? ` ${fmtDate(s.break_at, "M")}부터는 현재 통계(${label}), 그 전은 과거 통계로 보정 없이 이었습니다. ` +
                  `과거 통계의 M1은 정의가 달라 기준 변경선에서 수준이 끊깁니다.` : "") +
    (state.longBasis === "new" ? " 신 M2는 2026년 개편 기준(수익증권 제외)으로 2003.10까지 소급 공표된 값입니다." : "") +
    (s.patched ? ` ${fmtDate(s.patched[0], "M")}~${fmtDate(s.patched[1], "M")}은 예전 기준 M1(MMF 일부 포함) 자료가 한국은행 ECOS에 없어 ` +
                 "참고 그래프에서 읽은 근사값(오차 약 ±0.3%p)입니다." : "") +
    (state.longHouse ? " 서울 아파트 매매지수는 KB국민은행(2026.01=100)." : "");
}

/* ── 대출행태서베이 ───────────────────────────────── */
function renderSurvey() {
  const g = state.group;
  const items = [["demand", "대출수요", css("--kr")], ["attitude", "대출태도", css("--us")], ["risk", "신용위험", css("--up")]];
  const sets = items.map(([k, label, color]) => {
    const s = S(`svy_${k}_${g}`);
    const fc = s.forecast_from ? new Date(s.forecast_from).getTime() : Infinity;
    return line(label, s.points, color, {
      unit: "지수", pointRadius: 1.5,
      segment: { borderDash: (ctx) => (ctx.p1.parsed.x >= fc ? [5, 4] : undefined) },
    });
  });
  const opts = baseOptions({ freq: "Q" });
  const ink = css("--ink"), rule = css("--rule");
  opts.scales.y.grid.color = (ctx) => (ctx.tick.value === 0 ? ink : rule);
  draw("chart-survey", { data: { datasets: sets }, options: opts });
}

/* ── 주담대 ───────────────────────────────────────── */
function renderMortgage() {
  const y = state.mortYears;
  const sets = [
    line("주담대 금리(신규)", lastYears(S("kr_mortgage").points, y), css("--kr"), { unit: "%", yAxisID: "y" }),
    line("기준금리(월평균)", lastYears(S("kr_base_rate_m").points, y), css("--muted"), { unit: "%", yAxisID: "y", stepped: true }),
    line("가산금리 (오른쪽)", lastYears(S("kr_mortgage_spread").points, y), css("--pop"),
         { unit: "%p", yAxisID: "y1", borderWidth: 2.4 }),
  ];
  const opts = baseOptions({ freq: "M", y1: true, yUnit: "%", y1Unit: "%p" });
  draw("chart-mortgage", { data: { datasets: sets }, options: opts });
}

/* ── 선 끝 꼬리표 ─────────────────────────────────── */
/* 각 선의 끝에 "이름 값" 꼬리표를 붙이는 플러그인 (겹치면 위아래로 밀어냄) */
const endLabels = {
  id: "endLabels",
  afterDatasetsDraw(chart) {
    const { ctx, chartArea: a } = chart;
    const items = chart.data.datasets.map((ds, i) => {
      const meta = chart.getDatasetMeta(i);
      const pt = meta.data.at(-1);
      if (!pt || meta.hidden) return null;
      return { y: pt.y, x: pt.x, color: ds.borderColor, text: ds.endText ?? `${ds.short || ds.label} ${ds.data.at(-1).y.toFixed(2)}` };
    }).filter(Boolean).sort((p, q) => p.y - q.y);
    for (let i = 1; i < items.length; i++) items[i].y = Math.max(items[i].y, items[i - 1].y + 15);
    ctx.save();
    ctx.font = "600 12px Pretendard Variable, sans-serif";
    ctx.textBaseline = "middle";
    // 모든 축 눈금 바깥에 붙인다
    const lx = Math.max(a.right, ...Object.values(chart.scales).map((sc) => sc.right)) + 8;
    for (const it of items) { ctx.fillStyle = it.color; ctx.fillText(it.text, lx, it.y); }
    ctx.restore();
  },
};

/* ── 상태 / 불러오기 ──────────────────────────────── */
function renderStatus() {
  const d = state.data;
  $("#updated").textContent = `마지막 갱신 ${d.updated_at}`;
  const badge = $("#badge");
  badge.hidden = d.mode === "live";
  badge.textContent = d.mode === "sample" ? "샘플 데이터" : "일부 샘플 데이터";
  badge.title = "API 키를 config.json에 넣으면 실제 데이터로 바뀝니다.";
  const box = $("#errors");
  if (d.errors.length) {
    box.hidden = false;
    box.innerHTML = "<strong>받아오지 못한 지표</strong> (이전 값 또는 샘플을 표시 중)<ul>" +
      d.errors.map((e) => `<li>${e.name}: ${e.message.replace(/</g, "&lt;")}</li>`).join("") + "</ul>";
  } else box.hidden = true;
}
function renderAll() {
  renderStatus(); renderHero(); renderTiles(); renderBond(); renderFx();
  renderLong(); renderMoney(); renderSurvey(); renderMortgage();
}

async function load(force = false) {
  const btn = $("#refresh");
  btn.disabled = true; btn.textContent = "받아오는 중…";
  try {
    // 정적 사이트(GitHub Pages)에서는 매일 만들어 둔 data.json을, 내 PC 서버에서는 /api/data를 읽는다
    const url = window.STATIC_DATA_URL ? `${window.STATIC_DATA_URL}?t=${Date.now()}`
                                       : "/api/data" + (force ? "?refresh=1" : "");
    const r = await fetch(url);
    const body = await r.json();
    if (!r.ok) throw new Error(body.error || r.statusText);
    state.data = body;
    renderAll();
  } catch (e) {
    $("#updated").textContent = `데이터를 불러오지 못했습니다: ${e.message}. 서버 창이 켜져 있는지 확인하세요.`;
  } finally {
    btn.disabled = false; btn.textContent = "지금 새로고침";
  }
}

function seg(sel, key, attr, render, parse = (v) => v) {
  $(sel).addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    $(sel).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    state[key] = parse(b.dataset[attr]);
    if (state.data) render();
  });
}

/* ── 위쪽 탭 (주소 끝 #economy / #realestate 로 기억) ─ */
function showTab() {
  const name = location.hash === "#realestate" ? "realestate" : "economy";
  for (const t of ["economy", "realestate"]) {
    $(`#tab-${t}`).hidden = t !== name;
    $(`#tab-btn-${t}`).setAttribute("aria-selected", String(t === name));
  }
  if (name === "realestate" && window.reInit) window.reInit();  // 부동산 자료는 처음 열 때 불러옴
}

document.addEventListener("DOMContentLoaded", () => {
  setupHover();
  showTab();
  window.addEventListener("hashchange", () => { showTab(); window.scrollTo(0, 0); });
  seg("#bond-range", "bondYears", "y", renderBond, Number);
  seg("#fx-range", "fxYears", "y", renderFx, Number);
  seg("#basis", "basis", "b", renderMoney);
  seg("#money-kind", "moneyKind", "k", renderMoney);
  seg("#long-basis", "longBasis", "b", renderLong);
  seg("#long-avg", "longAvg", "a", renderLong);
  $("#long-house").addEventListener("change", (e) => { state.longHouse = e.target.checked; if (state.data) renderLong(); });
  seg("#svy-group", "group", "g", renderSurvey);
  seg("#mort-range", "mortYears", "y", renderMortgage, Number);
  if (window.STATIC_DATA_URL) $("#refresh").hidden = true;  // 정적 사이트는 매일 자동으로 새로 만들어짐
  $("#refresh").addEventListener("click", () => load(true));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => state.data && renderAll());
  load();
  setInterval(() => load(), 60 * 60 * 1000); // 1시간마다 (서버 캐시가 오래됐을 때만 실제로 새로 받음)
});
