'use strict';

const dataRoot = 'https://raw.githubusercontent.com/ujbai/ujb-moodmap/civic-data/';
const $ = id => document.getElementById(id);
const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' });
const labels = { positive: '긍정', negative: '부정', neutral: '중립' };
const names = { instagram: '인스타그램', blog: '블로그', facebook: '페이스북', newsletter: '지역 뉴스레터', community: '지역단체 활동 소식', cafe: '맘카페·지역 카페', daangn: '당근 공개 커뮤니티', cityVoice: '시청 자유게시판', councilVoice: '시의회 자유게시판', councilPetition: '의회에 바란다 · 공개 글' };
const noticeBoard = 'https://www.ui4u.go.kr/portal/saeol/gosiList.do?mId=0301040000&seCode=01';
const feedNames = { official: '의정부시 공지·보도', cityNotice: '의정부시청 고시·공고', council: '의정부시의회 소식', agency: '경기도·교육기관 소식', youtube: '시 공식 유튜브', cityBlog: '시 공식 블로그', press: '지역 언론', ...names };
const pageNames = { homepage: '의정부시 대표 홈페이지', population: '주민등록 인구 게시판', councilHome: '의정부시의회 홈페이지' };
const states = { registered: '채널 등록', unconfigured: '공개 피드 미등록', unavailable: '시스템 오류', error: '시스템 오류', restricted: '접근 제한', empty: '검색 결과 없음',
  below_threshold: '수집 성공', checked: '수집 성공', reachable: '수집 성공' };
const stateStyles = { registered: 'waiting', unconfigured: 'waiting', unavailable: 'error', error: 'error', restricted: 'restricted', empty: 'empty',
  below_threshold: 'success', checked: 'success', reachable: 'success' };
const modes = { web: '공개 웹 검색', index: '공개 RSS 검색', direct: '공식 RSS·Atom', approved: '공개 RSS·Atom',
  land: '국토교통부 토지이음', ggPress: '경기도 시군 보도자료', cityPress: '시청 보도자료 게시판',
  communityPage: '당근 공개 게시판', crawl: '공개 목록 크롤링', naver: 'NAVER API HUB', meta: 'Meta 공식 API', board: '공식 공개 게시판', page: '홈페이지 점검' };
const reasons = { public_index_pending: '검증된 검색 자료 대기', public_index_unavailable: '공개 검색 접근 또는 게시일 확인 제한', public_feed_pending: '공개 RSS·Atom 확인 대기', public_feed_unconfigured: '공개 RSS·Atom 주소 미등록', collected: '응답 정상', no_results: '검색 결과 0건', no_eligible_results: '수집 대상 0건',
  authentication_failed: '인증 실패', access_denied: '권한 제한', rate_limited: '요청 제한',
  provider_terms: '이용 조건에 따른 집계 제외', approved_access_required: 'Meta 승인 연동이 없거나 접근 권한 확인 필요',
  robots_disallowed: '자동 수집 제한', robots_unavailable: '자동 수집 조건 확인 불가', cooldown: '제한 후 재시도 대기',
  response_format: '응답 형식 오류', http_error: 'HTTP 응답 오류', timeout: '응답 시간 초과', network_error: '연결 오류' };
const types = { notice: '시정·기관 소식', press: '지역 보도', social: '공식 SNS' };
const dateAt = millis => new Date(millis + 9 * 3600_000).toISOString().slice(0, 10);
const DAY = 86400_000;
const dateOnly = snapshot => dateAt(Date.parse(snapshot.checkedAt));
const cache = new Map();
const chart = window.CivicCharts;
chart.renderSocialSources();
const initial = new URLSearchParams(location.search);
let base, index, lastHealth, historyCheckedAt, historyPending = false, checkingHealth = false, citizen, collection, snapshots = [], collectedRecords = [], chosen = '', query = null, request = 0, limit = 25;

function node(tag, value, css) {
  const item = document.createElement(tag);
  if (value !== undefined) item.textContent = value;
  if (css) item.className = css;
  return item;
}

function sourceLink(label, source) {
  const link = node('a', label);
  if (typeof source === 'string' && source.startsWith('https://')) {
    link.href = source;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  return link;
}

async function read(path) {
  const res = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(path);
  return res.json();
}

function showArchive(archive) {
  index = (archive?.dates || []).sort();
  $('coverage').textContent = index.length
    ? '수집 기록 보관 기간 ' + index[0] + ' ~ ' + index.at(-1) + ' · 한국시간'
    : archive ? '저장된 수집 기록이 아직 없습니다.' : '수집 기록 목록에 연결하지 못했습니다.';
}

const failed = state => ['unavailable', 'error', 'restricted', 'unconfigured', 'registered'].includes(state);

function fmtTime(value) {
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? kst.format(millis) : '—';
}

function renderHealth(live) {
  const all = [...Object.entries(pageNames), ...Object.entries(feedNames)];
  $('health-rows').replaceChildren(...all.map(([key, label]) => {
    const row = node('tr');
    const page = Object.hasOwn(pageNames, key);
    const source = page ? live?.pages?.[key] : live?.statuses?.[key];
    const attempts = source?.attempts || [];
    const method = page ? modes.page : (source?.attemptedModes || []).map(mode => modes[mode]).filter(Boolean).join(' · ') || (key === 'cityNotice' ? modes.board : '—');
    const outcome = node('td');
    outcome.append(node('span', states[source?.state] || '첫 점검 대기', 'source-status ' + (stateStyles[source?.state] || 'waiting')));
    if (source?.registration) {
      const registered = node('small', undefined, 'source-note');
      registered.append(sourceLink(source.registration.name, source.registration.url));
      registered.append(document.createTextNode(attempts.some(attempt => attempt.mode === 'web' || attempt.mode === 'meta') ? '' : source.registration.hasFeed ? ' · 피드 등록' :
        key === 'instagram' ? ' · 인스타그램 원문 피드 확인 대기' : ' · 공개 피드 확인 대기'));
      outcome.append(registered);
      if (source.registration.companion) {
        const newsletter = node('small', undefined, 'source-note');
        newsletter.append(sourceLink(source.registration.companionLabel || '같은 운영자의 공개 자료', source.registration.companion));
        outcome.append(newsletter);
      }
    }
    if (source?.state === 'below_threshold') outcome.append(node('small', '집계 공개 기준 미달', 'source-note'));
    if (failed(source?.state) && source.updatedAt) outcome.append(node('small', '최근 정상 응답 ' + fmtTime(source.updatedAt), 'source-note'));
    if (source?.publishedMonth) outcome.append(node('small', '공표 ' + source.publishedMonth + (source.publishedMonth > base.month ? ' · 통계 반영 대기' : ''), 'source-note'));
    const diagnostics = node('td', undefined, 'source-diagnostics');
    for (const attempt of attempts) {
      const id = attempt.id.match(/-(\d+)$/)?.[1];
      diagnostics.append(node('div', (modes[attempt.mode] || '출처') + (id ? ' ' + id : '') + ' · ' +
        (reasons[attempt.reason] || '확인 중') + (attempt.httpStatus ? ' · HTTP ' + attempt.httpStatus : '') +
        (attempt.retryAt && attempt.retryAt > live.checkedAt ? ' · ' + fmtTime(attempt.retryAt) + ' 이후' : '')));
    }
    if (!attempts.length) diagnostics.textContent = '—';
    const name = node('th', label);
    name.scope = 'row';
    if (key === 'cityNotice') name.replaceChildren(sourceLink(label, noticeBoard));
    row.append(name, node('td', method), outcome, diagnostics, node('td', fmtTime(source?.checkedAt)));
    return row;
  }));
}

async function updateHealth() {
  if (checkingHealth) return;
  checkingHealth = true;
  const status = $('health-status');
  try {
    const snapshot = await read(dataRoot + 'live.json');
    if (!snapshot.checkedAt || !snapshot.statuses || !Array.isArray(snapshot.news)) throw new Error('Source health unavailable');
    if (snapshot.checkedAt !== lastHealth?.checkedAt) {
      if (lastHealth) cache.delete(dateOnly(lastHealth));
      cache.delete(dateOnly(snapshot));
      const archive = await read(dataRoot + 'history/index.json').catch(() => null);
      if (archive) showArchive(archive);
      renderHealth(snapshot);
      chart.renderSocialSources(snapshot);
    }
    lastHealth = snapshot;
    const interval = snapshot.intervalMinutes || 60;
    const stale = Date.now() - Date.parse(snapshot.checkedAt) > (interval + 15) * 60_000;
    status.textContent = (stale ? '시간별 수집 지연 · ' : '') + '마지막 점검 ' + fmtTime(snapshot.checkedAt) + ' · 한국시간' +
      (snapshot.changes ? ' · 신규 공공·언론 ' + snapshot.changes.newPublicRecords + '건' : '') +
      (snapshot.dataChangedAt ? ' · 최근 자료 변경 ' + fmtTime(snapshot.dataChangedAt) : '') +
      (snapshot.indexCheckedAt ? ' · 마지막 공개 검색 점검 ' + fmtTime(snapshot.indexCheckedAt) : '');
    if (query && !historyPending && historyCheckedAt !== snapshot.checkedAt &&
        query.from === $('from').value && query.to === $('to').value && query.area === $('area').value) {
      await applyFilters(null, snapshot.checkedAt);
    }
  } catch {
    status.textContent = lastHealth
      ? '최신 결과 연결 지연 · 직전 점검 ' + fmtTime(lastHealth.checkedAt)
      : '아직 확인할 수 있는 점검 결과가 없습니다.';
  } finally {
    checkingHealth = false;
  }
}

async function getDay(date) {
  if (!cache.has(date)) cache.set(date, read(dataRoot + 'history/' + date + '.json').catch(error => {
    cache.delete(date);
    throw error;
  }));
  return cache.get(date);
}

function selection(snapshot) {
  const groups = snapshot.social?.[query.area] || {};
  const channel = $('channel').value;
  return Object.entries(names).filter(([kind]) => channel === 'all' || channel === kind)
    .map(([kind, name]) => ({ kind, name, sample: chart.forKeyword(groups[kind], $('history-keyword').value), state: snapshot.statuses?.[kind]?.state }));
}

function counts(snapshot) {
  const total = { positive: 0, negative: 0, neutral: 0 };
  for (const { sample } of selection(snapshot)) {
    if (sample) for (const key of Object.keys(total)) total[key] += sample.tones[key];
  }
  return total;
}

const sum = counts => Object.values(counts).reduce((a, b) => a + b, 0);

function renderTrend() {
  if (citizen) {
    $('trend-method').textContent = '게시일 기준으로 같은 글을 한 번만 셉니다. 게시일·채널·지역별 3건 이상 공개 집계만 표시하며, 수집 공백은 0건과 구분합니다.';
    renderCitizens();
    return;
  }
  $('trend-method').textContent = '이전 수집 기록은 당시 최근 30일 표본입니다. 월별은 월의 마지막 저장 기록을 표시합니다.';
  renderLegacyTrend();
}

function renderCitizens() {
  const root = $('trend');
  const monthly = $('granularity').value === 'month';
  const published = new Map((monthly ? citizen.monthly : citizen.daily).map(entry => [entry.period, entry.channels]));
  const observed = new Set(citizen.observed.map(date => monthly ? date.slice(0, 7) : date));
  const periods = monthly ? chart.months(query.from, query.to) : [...new Set([...published.keys(), ...observed])].sort();
  const channel = $('channel').value;
  const entries = periods.map(period => {
    const channels = Object.entries(published.get(period) || {}).flatMap(([name, sample]) => {
      if (channel !== 'all' && channel !== name) return [];
      const selected = chart.forKeyword(sample, $('history-keyword').value);
      return selected ? [[name, selected]] : [];
    });
    const tones = Object.fromEntries(Object.keys(labels).map(key => [key, channels.reduce((count, [, entry]) => count + entry.tones[key], 0)]));
    return { period, channels, tones };
  });
  if (!entries.some(entry => entry.period === chosen && entry.channels.length)) {
    chosen = entries.findLast(entry => entry.channels.length)?.period || '';
  }
  const max = Math.max(1, ...entries.map(entry => sum(entry.tones)));
  const detail = $('day-detail');
  const show = entry => {
    detail.replaceChildren();
    detail.hidden = !entry;
    if (!entry) return;
    detail.append(node('h3', entry.period + ' 게시 자료'));
    for (const [name, sample] of entry.channels) {
      const line = node('div', undefined, 'history-channel');
      const split = Object.entries(labels).map(([key, label]) => label + ' ' + sample.tones[key] + '건').join(' · ');
      line.append(node('strong', names[name]), node('p', '총 ' + sample.count + '건 · ' + split + ' · 행정 온도 ' + Math.round(sample.scoreTotal / sample.count) + '점'));
      const tags = node('div', undefined, 'social-tags');
      for (const [keyword, count] of sample.tags) tags.append(node('span', keyword + ' ' + count + '건', 'badge'));
      line.append(tags);
      detail.append(line);
    }
  };
  root.replaceChildren(...entries.map(entry => {
    const button = node('button', undefined, 'trend-row');
    button.type = 'button';
    button.disabled = !entry.channels.length;
    button.setAttribute('aria-pressed', String(entry.period === chosen));
    const bar = node('span', undefined, 'trend-bar');
    for (const key of Object.keys(labels)) {
      const segment = node('i', undefined, key);
      segment.style.width = 100 * entry.tones[key] / max + '%';
      bar.append(segment);
    }
    const text = entry.channels.length
      ? Object.entries(labels).map(([key, label]) => label + ' ' + entry.tones[key] + '건').join(' · ')
      : observed.has(entry.period) || published.has(entry.period) ? '선택 조건 공개 집계 없음' : '수집 기록 없음';
    button.append(node('time', entry.period), bar, node('span', text, 'trend-numbers'));
    button.addEventListener('click', () => {
      root.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
      chosen = entry.period;
      show(entry);
    });
    return button;
  }));
  if (!entries.length) root.append(node('p', '선택 기간에 게시일 기준 수집 기록이 없습니다.'));
  show(entries.find(entry => entry.period === chosen));
}

function renderLegacyTrend() {
  const root = $('trend');
  const monthly = $('granularity').value === 'month';
  const byMonth = new Map(snapshots.map(snapshot => [dateOnly(snapshot).slice(0, 7), snapshot]));
  const periods = monthly ? chart.months(query.from, query.to).map(month => [month, byMonth.get(month)])
    : snapshots.map(snapshot => [dateOnly(snapshot), snapshot]);
  const entries = periods.map(([period, snapshot]) => ({ period, snapshot, counts: snapshot ? counts(snapshot) : {} }));
  if (entries.every(entry => !entry.snapshot || dateOnly(entry.snapshot) !== chosen)) {
    chosen = entries.findLast(entry => entry.snapshot)?.snapshot?.checkedAt;
    chosen = chosen ? dateAt(Date.parse(chosen)) : '';
  }
  const max = Math.max(1, ...entries.map(entry => sum(entry.counts)));
  root.replaceChildren(...entries.map(({ period, snapshot, counts }) => {
    const button = node('button', undefined, 'trend-row');
    button.type = 'button';
    const date = snapshot ? dateOnly(snapshot) : '';
    button.disabled = !snapshot;
    button.setAttribute('aria-pressed', String(Boolean(snapshot) && date === chosen));
    const bar = node('span', undefined, 'trend-bar');
    for (const key of Object.keys(labels)) {
      const segment = node('i', undefined, key);
      segment.style.width = (100 * (counts[key] || 0) / max) + '%';
      bar.append(segment);
    }
    const total = sum(counts);
    const label = total ? Object.entries(labels).map(([key, value]) => value + ' ' + counts[key] + '건').join(' · ') : snapshot ? '공개 집계 없음' : '보관 기록 없음';
    button.append(node('time', period), bar, node('span', label, 'trend-numbers'));
    button.addEventListener('click', () => {
      const prior = root.querySelector('[aria-pressed="true"]');
      if (prior) prior.setAttribute('aria-pressed', 'false');
      chosen = date;
      button.setAttribute('aria-pressed', 'true');
      renderDay();
    });
    return button;
  }));
  if (!entries.length) root.append(node('p', '선택 기간에 저장된 시민 목소리 집계가 없습니다.'));
  renderDay();
}

function renderDay() {
  const root = $('day-detail');
  const snapshot = snapshots.find(item => dateOnly(item) === chosen);
  root.hidden = !snapshot;
  root.replaceChildren();
  if (!snapshot) return;
  root.append(node('h3', kst.format(new Date(snapshot.checkedAt)) + ' 수집 결과'));
  if (!snapshot.version) root.append(node('p', '이전 수집 기준으로 작성된 기록입니다.'));
  for (const { name, sample, state } of selection(snapshot)) {
    const line = node('div', undefined, 'history-channel');
    line.append(node('strong', name));
    if (sample) {
      const tones = Object.entries(labels).map(([key, label]) => label + ' ' + sample.tones[key] + '건').join(' · ');
      line.append(node('p', '총 ' + sample.count + '건 · ' + tones));
      const tags = node('div', undefined, 'social-tags');
      for (const [keyword, count] of sample.tags) tags.append(node('span', keyword + ' ' + count + '건', 'badge'));
      line.append(tags);
    } else {
      const message = { registered: '채널 등록 · 피드 확인 대기', unconfigured: '공개 피드 미등록', unavailable: '이전 점검 실패', restricted: '접근 제한', error: '시스템 오류', empty: '검색 결과 없음', below_threshold: '수집 성공 · 공개 기준 미달' };
      line.append(node('p', message[state] || '이 지역의 공개 집계 없음'));
    }
    root.append(line);
  }
}

function selectedRecords(keyword = $('history-keyword').value, area = query.area) {
  const unique = new Map();
  for (const item of [...base.records, ...collectedRecords]) {
    if (!types[item.type] || item.date < query.from || item.date > query.to) continue;
    if (area !== 'all' && !item.districts.includes(area)) continue;
    if (keyword && !item.keywords.includes(keyword)) continue;
    unique.set(item.id, item);
  }
  return [...unique.values()];
}

function renderPolicy() {
  const map = new URL('./', location.href);
  if (query.area !== 'all') map.searchParams.set('area', query.area);
  const keyword = $('history-keyword').value;
  if (keyword) map.searchParams.set('keyword', keyword);
  $('map-link').href = map.href;
  const display = new URL(map);
  display.searchParams.set('display', 'did');
  $('display-link').href = display.href;
  const briefing = new URL('briefing.html', location.href);
  if (query.area !== 'all') briefing.searchParams.set('area', query.area);
  $('briefing-link').href = briefing.href;
  const records = selectedRecords();
  chart.dailyPublic($('monthly-public'), records, query.from, query.to);
  chart.drawPolicy($('policy-mix'), records, base.issues, map);
  const districts = base.districts.filter(district => query.area === 'all' || query.area === district.id);
  const weighted = chart.spatial(base.districts, selectedRecords(keyword, 'all'), [], '');
  chart.bars($('area-mix'), districts.map(district => ({
    label: district.name, count: weighted.areas.get(district.id).displayCount,
  })).sort((a, b) => b.count - a.count));
  const latest = collection && dateOnly(collection) >= query.from && dateOnly(collection) <= query.to ? collection : snapshots.at(-1);
  const groups = [
    { label: '수집 성공', key: 'success', states: ['checked', 'below_threshold'] },
    { label: '검색 결과 없음', key: 'empty', states: ['empty'] },
    { label: '접근 제한', key: 'restricted', states: ['restricted'] },
    { label: '시스템 오류', key: 'error', states: ['error', 'unavailable'] },
    { label: '채널 등록 · 피드 확인 대기', key: 'empty', states: ['registered'] },
    { label: '공개 피드 미등록', key: 'empty', states: ['unconfigured'] },
  ];
  chart.bars($('source-mix'), latest ? groups.map(group => {
    const count = Object.entries(latest.statuses || {}).filter(([kind, status]) => Object.hasOwn(feedNames, kind) && group.states.includes(status.state)).length;
    return { label: group.label, count, parts: [{ key: group.key, count }], note: count + '개' };
  }) : []);
}

function renderRecords() {
  const type = $('record-type').value;
  const keyword = $('history-keyword').value;
  const channel = $('channel').value;
  const voice = (citizen?.evidence || []).filter(item => (!keyword || item.keywords.includes(keyword)) &&
    (channel === 'all' || item.feed === channel)).map(item => ({ ...item, type: 'voice', channel: names[item.feed] }));
  const sorted = [...selectedRecords(), ...voice].filter(item => type === 'all' || item.feed === type || item.type === type).sort((a, b) => b.date.localeCompare(a.date));
  $('public-count').textContent = sorted.length ? '확인 자료 ' + sorted.length + '건 · 게시일 기준' : '선택 조건에 해당하는 게시 자료가 없습니다.';
  $('past-records').replaceChildren(...sorted.slice(0, limit).map(item => {
    const row = node('article', undefined, 'record history-record');
    const tone = item.tone || 'neutral';
    row.append(node('span', item.date + ' · ' + (item.channel || types[item.type]), 'badge'),
      node('span', chart.toneText(item, labels[tone]), 'badge ' + tone));
    if (item.notice) row.append(node('small', [item.notice.number, item.notice.department].filter(Boolean).join(' · '), 'source-note'));
    if (item.evidence?.title) {
      const heading = node('h3', undefined, 'evidence-heading');
      heading.append(sourceLink(item.evidence.title, item.evidence.url));
      row.append(heading);
    }
    const tags = node('div', undefined, 'social-tags');
    for (const tag of item.keywords) tags.append(node('span', tag, 'badge'));
    if (!item.keywords.length) tags.append(node('p', '분류된 정책 키워드 없음', 'no-data'));
    row.append(tags);
    if (item.evidence?.url) {
      row.append(node('small', chart.sourceName(item.evidence.url), 'source-note'));
      row.append(sourceLink(item.notice?.boardOnly ? (item.source === '국토교통부 토지이음' ? '토지이음 목록에서 고시번호로 찾기' : '시청 목록에서 공고번호로 찾기') : item.evidence.url.startsWith('https://news.google.com/') ? '공개 검색 경유 원문' : '원문 근거 보기', item.evidence.url));
    } else row.append(node('small', '보관 자료 · 원문 근거 없음', 'source-note'));
    return row;
  }));
  $('more-records').hidden = sorted.length <= limit;
}

function publishedVoice(frames, from, to, area) {
  const days = {};
  const observed = [];
  for (const frame of frames) {
    const checked = dateOnly(frame);
    if (checked >= from && checked <= to && frame.observedVoice?.length) observed.push(checked);
    for (const [day, regions] of Object.entries(frame.dailySocial || {})) {
      if (day >= from && day <= to && regions[area]) Object.assign(days[day] ??= {}, regions[area]);
    }
  }
  const entries = Object.entries(days).sort(([a], [b]) => a.localeCompare(b));
  const daily = entries.map(([period, channels]) => ({ period, channels }));
  if (!daily.length) return null;
  const monthMap = new Map();
  const addTones = (target, source) => {
    for (const tone of Object.keys(labels)) target[tone] = (target[tone] || 0) + (source[tone] || 0);
  };
  for (const [day, channels] of entries) {
    const month = day.slice(0, 7);
    if (!monthMap.has(month)) monthMap.set(month, {});
    for (const [key, sample] of Object.entries(channels)) {
      const bucket = monthMap.get(month);
      const total = bucket[key] ??= { count: 0, tones: {}, scoreTotal: 0, tags: [] };
      total.count += sample.count;
      total.scoreTotal += sample.scoreTotal;
      addTones(total.tones, sample.tones);
      for (const [word, count, tones, score] of sample.tags) {
        let tag = total.tags.find(entry => entry[0] === word);
        if (!tag) {
          tag = [word, 0, {}, 0];
          total.tags.push(tag);
        }
        tag[1] += count;
        addTones(tag[2], tones);
        tag[3] += Number.isFinite(score) ? score : 100 * ((tones.positive || 0) - (tones.negative || 0));
      }
    }
  }
  return {
    daily, monthly: Array.from(monthMap, ([period, channels]) => ({ period, channels })),
    observed: [...new Set(observed)], from: daily[0]?.period, to: daily.at(-1)?.period,
  };
}

async function applyFilters(event, refreshAt) {
  event?.preventDefault();
  const from = $('from').value;
  const to = $('to').value;
  const area = $('area').value;
  if (!from || !to || from > to || Date.parse(to) - Date.parse(from) > 29 * DAY || from < $('from').min || to > $('to').max) {
    $('history-status').textContent = '시작일과 종료일을 확인해 주세요. 오늘을 포함한 최근 30일 안에서 조회할 수 있습니다.';
    return;
  }
  const version = ++request;
  historyPending = true;
  if (!refreshAt) $('history-status').textContent = '선택 기간의 자료를 불러오는 중입니다.';
  const summary = lastHealth;
  const publicationSearchEnd = new Date(Date.parse(to) + 29 * DAY).toISOString().slice(0, 10);
  const dates = index.filter(date => date >= from && date <= publicationSearchEnd);
  const loaded = [];
  let failed = 0;
  // Limit simultaneous requests for both static hosting and the archive API.
  for (let i = 0; i < dates.length; i += 12) {
    const batch = await Promise.allSettled(dates.slice(i, i + 12).map(getDay));
    if (version !== request) return;
    for (const result of batch) {
      if (result.status === 'fulfilled') loaded.push(result.value);
      else failed++;
    }
  }
  const records = [...loaded, ...(summary ? [summary] : [])];
  const voice = publishedVoice(records, from, to, area);
  historyPending = false;
  historyCheckedAt = summary?.checkedAt || refreshAt || lastHealth?.checkedAt;
  query = { from, to, area };
  citizen = voice;
  collection = summary;
  snapshots = loaded.filter(item => dateOnly(item) <= to);
  collectedRecords = [...loaded.flatMap(item => item.news), ...(summary?.news || [])];
  const select = $('history-keyword');
  const requested = select.value || (!select.dataset.ready ? initial.get('keyword') : '');
  const keywords = new Set([...selectedRecords(''), ...(voice?.evidence || [])].flatMap(item => item.keywords));
  for (const period of [...(voice?.monthly || []), ...(voice?.daily || [])]) {
    for (const group of Object.values(period.channels)) for (const [word] of group.tags) keywords.add(word);
  }
  for (const frame of snapshots) {
    for (const group of Object.values(frame.social?.[area] || {})) for (const [word] of group.tags) keywords.add(word);
  }
  if (requested) keywords.add(requested.slice(0, 32));
  select.replaceChildren(new Option('전체 키워드', ''), ...[...keywords].sort((a, b) => a.localeCompare(b, 'ko')).map(word => new Option(word)));
  select.value = requested?.slice(0, 32) || '';
  select.dataset.ready = 'yes';
  if (!refreshAt) {
    chosen = snapshots.length ? dateOnly(snapshots.at(-1)) : '';
    limit = 25;
  }
  if (voice) {
    $('coverage').textContent = voice.from
      ? '전체 시민 게시 자료 확보 범위 ' + voice.from + ' ~ ' + voice.to + ' · 한국시간' + (voice.truncated ? ' · 보관 한도 이후 최신 표본 표시' : '')
      : '게시일을 확인한 시민 공개 표본이 아직 없습니다.';
  }
  $('history-status').textContent = voice
    ? '선택 기간 시민 출처 응답 ' + voice.observed.length + '일 · 공공·언론 자료 ' + selectedRecords().length + '건' +
      (summary ? '' : ' · 최신 수집 파일 연결 지연')
    : '선택 기간의 저장된 수집 기록 ' + snapshots.length + '일' +
    (failed ? ' · 읽기 실패 ' + failed + '일' : '') + (snapshots.length ? '' : ' · 등록된 공식 자료는 아래에서 조회할 수 있습니다.');
  renderTrend();
  renderPolicy();
  renderRecords();
}

function setRecentPeriod() {
  const now = Date.now();
  const today = dateAt(now);
  const floor = dateAt(now - 29 * DAY);
  for (const field of [$('from'), $('to')]) {
    field.min = floor;
    field.max = today;
  }
  $('from').value = floor;
  $('to').value = today;
}

async function start() {
  try {
    const issue = initial.get('issue');
    if (issue) {
      const target = new URL('./', location.href);
      target.search = location.search;
      target.hash = 'business-evidence';
      location.replace(target.href);
      return;
    }
    const [data, archive] = await Promise.all([read('data.json'), read(dataRoot + 'history/index.json').catch(() => null)]);
    base = data;
    setRecentPeriod();
    showArchive(archive);
    for (const district of base.districts) $('area').add(new Option(district.name, district.id));
    const area = initial.get('area');
    if (base.districts.some(item => item.id === area)) $('area').value = area;
    $('reset-period').addEventListener('click', () => { setRecentPeriod(); applyFilters(); });
    $('history-keyword').addEventListener('change', () => {
      if (!query) return;
      limit = 25;
      renderTrend();
      renderPolicy();
      renderRecords();
    });
    $('granularity').addEventListener('change', () => { if (query) renderTrend(); });
    $('channel').addEventListener('change', () => { if (query) { renderTrend(); limit = 25; renderRecords(); } });
    if (initial.get('type') === 'cityNotice') $('record-type').value = 'cityNotice';
    $('record-type').addEventListener('change', () => { if (query) { limit = 25; renderRecords(); } });
    $('more-records').addEventListener('click', () => { limit += 25; renderRecords(); });
    $('history-form').addEventListener('submit', applyFilters);
    await updateHealth();
    await applyFilters();
    window.setInterval(updateHealth, 60_000);
  } catch {
    $('history-status').textContent = '통계 자료를 불러오지 못했습니다. 페이지를 새로고침해 주세요.';
  }
}

start();
