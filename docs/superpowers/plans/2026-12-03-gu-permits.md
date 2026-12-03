# 구 단위 아파트 인허가 (세움터) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 공급물량 탭에서 구·시·군을 고르면 그 지역의 세움터 아파트 인허가(연도별 세대 수)를 막대로 보여준다.

**Architecture:** `permits.py`가 건축HUB 두 API를 동 단위로 받아 걸러 둔 단지 목록을 상태 파일에 쌓는다(molit.py와 같은 구조).
GitHub Actions(`permits.yml`)가 1시간마다 돌려 `permits-data` 브랜치에 저장하고, build.py·server.py가 화면용 `permits.json`을 낸다.
supply.js가 구를 고르면 연도별 차트를 그 자료로 그린다.

**Tech Stack:** Python 3.13 표준 라이브러리, unittest, Chart.js, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-03-gu-permits-design.md`

## Global Constraints
- API 키는 출력·커밋하지 않는다. 키: 환경변수 `DATAGOKR_TRADE_KEY` → 없으면 config.json `datagokr_trade_key`.
- 화면 연도는 2013년부터 (`SUP_FROM_YEAR`).
- 세는 규칙은 spec의 "세는 규칙" 그대로 (30세대 이상, 공동주택, 신축, 중복 제거).
- 시·도·전국 선택 화면은 지금과 같아야 한다.

## Review Focus
- 같은 날 같은 동에서 블록이 다른 두 단지(택지지구) → 두 단지로 센다 (test_block_kept_apart).
- 한도 초과 응답(XML, 코드 22) → 그 실행을 멈추고 받은 것은 저장 (test_limit_stops).
- 일부 동만 받은 시군구 → 화면용 출력에서 빠진다 (test_incomplete_sgg_hidden).
- 빈 응답·JSON 아님(일시 오류) → 그 동만 다음에 다시 (test_transient_skip).
- 경기 수원시처럼 구 위의 시 → 아래 구 합계 (test_city_sum).

---

### Task 1: permits.py 수집·집계 + 법정동 목록
**Files:** Create `permits.py`, `data/lawd_bjdong.csv`, `tests/test_permits.py`
**Interfaces (Produces):**
- `pick_hs(items) -> list[[day, bjd, block, hhld]]`, `pick_ap(items) -> list[[day, plat, bjd, hhld]]`
- `yearly(recs: {"h": [...], "a": [...]}) -> {year: hhld}` (중복 제거 규칙 포함)
- `update(key, state, max_calls, deadline_s, today) -> state`; `output(state) -> {"series": {path: [y0, [v...]]}, "progress": {...}, "updated_at"}`
- `mirror()`, `load_cache()`, `save_cache()`, `refresh_in_background(cfg, hours)` (molit.py와 같은 뜻)
- [ ] 테스트: 대구 중구 실제 응답 조각으로 yearly 값, 블록 구분, 한도 초과, 미완료 시군구 숨김, 시 합계
- [ ] 구현 후 `python -m unittest discover -s tests` 통과

### Task 2: 자동 수집과 사이트 연결
**Files:** Create `.github/workflows/permits.yml`; Modify `build.py`, `server.py`
- [ ] permits.yml: molit.yml과 같고 매시 43분, 브랜치 `permits-data`, 파일 `permits_state.json`, 비밀값 `DATAGOKR_TRADE_KEY`
- [ ] build.py: `site/permits.json` + `window.STATIC_PERMITS_URL`; server.py: `/api/permits`

### Task 3: 화면
**Files:** Modify `static/realestate.js`(불러오기·지역 키 맞추기), `static/supply.js`(구 모드)
- [ ] 구 선택 + 자료 있음 → 막대만, 제목 "[지역] 인허가물량", 버튼 숨김, 아래 패널 제목에 시·도 이름
- [ ] 로컬에서 대구 중구·수성구만 받아 브라우저로 확인 (참고 차트와 비교)
