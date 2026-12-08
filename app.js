'use strict';

const initial = new URLSearchParams(location.search);
const displayMode = initial.get('display') === 'did';
if (displayMode) document.body.dataset.display = 'did';

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('ko-KR');
const weightedNumber = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
const categories = { all: '전체', voice: '시민 목소리', notice: '시정·기관 소식', cityNotice: '고시·공고', social: '공식 SNS', press: '지역 보도' };
const matchesType = (item, type = filter) => {
  if (type === 'all') return true;
  if (type === 'cityNotice') return item.feed === type;
  return item.type === type && (type !== 'notice' || item.feed !== 'cityNotice');
};
const formatTemperature = score => (score > 0 ? '+' : score < 0 ? '−' : '') + Math.abs(score) + '°C';
const tones = { positive: '긍정', negative: '부정', neutral: '중립' };
const channels = { instagram: '인스타그램', blog: '블로그', facebook: '페이스북', newsletter: '지역 뉴스레터', community: '지역단체 활동 소식', cafe: '맘카페·지역 카페', daangn: '당근 공개 커뮤니티', cityVoice: '시청 자유게시판', councilVoice: '시의회 자유게시판', councilPetition: '의회에 바란다 · 공개 글' };
const states = { registered: '채널 등록', unconfigured: '공개 피드 미등록', unavailable: '시스템 오류', error: '시스템 오류', restricted: '접근 제한', empty: '검색 결과 없음',
  below_threshold: '수집 성공', checked: '수집 성공', reachable: '수집 성공' };
const failed = state => ['unavailable', 'error', 'restricted', 'unconfigured', 'registered'].includes(state);
const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' });
const calendarDay = value => new Date(value + 9 * 3600_000).toISOString().slice(0, 10);
const WINDOW = 30 * 24 * 3600_000;
let windowEnd = Date.now();
const firstDay = () => calendarDay(windowEnd - WINDOW + 86400_000);
const firstTime = () => Date.parse(firstDay() + 'T00:00:00+09:00');
const insideWindow = item => item.publishedAt
  ? Date.parse(item.publishedAt) >= firstTime() && Date.parse(item.publishedAt) <= windowEnd
  : item.date >= firstDay() && item.date <= calendarDay(windowEnd);
const fmtTime = value => {
  const date = value == null ? new Date(NaN) : new Date(value);
  return Number.isFinite(date.getTime()) ? kst.format(date) : '—';
};
const periodLabel = date => date.replaceAll('-', '.');
let seed, live, checking = false;
let recentRecords = [];
let spatialView;
let data, map, bounds, districts, records, issues;
let mapFitsCity = true;
const boundaryLayers = new Map();
let requestedIssue = '', previousIssueScope;
let area = 'all', filter = 'all', activeKeyword = '', heatVisible = true, recordLimit = 45;
const markers = new Map();
const halos = new Map();

function element(tag, className, value) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (value !== undefined) result.textContent = value;
  return result;
}

function link(label, url, className) {
  const result = element('a', className, label);
  result.href = url;
  if (url.startsWith('https://')) {
    result.target = '_blank';
    result.rel = 'noopener noreferrer';
  }
  return result;
}

function sentiment(t) {
  const total = t.positive + t.negative + t.neutral;
  if (!total) return { color: '#778398', label: '감성 자료 없음', total };
  const score = Math.max(-100, Math.min(100, Math.round(t.scoreTotal / total)));
  const direction = Math.abs(score) < 15 ? 0 : score;
  return {
    color: direction < 0 ? `hsl(217 78% ${45 - 14 * Math.abs(score) / 100}%)` :
      direction > 0 ? `hsl(354 71% ${47 - 12 * score / 100}%)` : '#596579',
    label: direction < 0 ? '부정 우세' : direction > 0 ? '긍정 우세' : '중립·혼합',
    score,
    opacity: 0.28 + 0.44 * Math.abs(score) / 100,
    total,
  };
}

function initMap() {
  if (!window.L) {
    $('tile-status').hidden = false;
    $('heat').disabled = true;
    return;
  }
  map = L.map('map', { zoomControl: false, minZoom: 10, maxZoom: 19, zoomSnap: .25, scrollWheelZoom: false });
  L.control.zoom({ position: 'bottomright', zoomInTitle: '지도 확대', zoomOutTitle: '지도 축소' }).addTo(map);
  loadBaseMap();
  map.createPane('heat');
  map.getPane('heat').style.zIndex = 450;
  map.getPane('heat').style.pointerEvents = 'none';
  bounds = L.latLngBounds(data.districts.map(d => [d.lat, d.lon]));
  fitMap();
  const placeholder = L.divIcon({ className: 'pending-marker' });
  for (const d of data.districts) {
    const position = [d.lat, d.lon];
    const marker = L.marker(position, { title: d.name, alt: d.name, riseOnHover: true, icon: placeholder }).addTo(map);
    marker.on('click', () => selectArea(d.id, false));
    markers.set(d.id, marker);
    const halo = L.marker(position, { pane: 'heat', interactive: false, keyboard: false, opacity: 0, icon: placeholder }).addTo(map);
    halos.set(d.id, halo);
  }
  loadBoundaries();
  map.on('dragstart zoomstart', () => { mapFitsCity = false; });
  new ResizeObserver(() => {
    map.invalidateSize({ pan: false, debounceMoveend: true });
    if (mapFitsCity) fitMap();
  }).observe($('map'));
}


function loadBaseMap() {
  let failures = 0;
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 기여자',
    maxZoom: 19,
  }).on('tileerror', () => {
    if (++failures >= 2) $('tile-status').hidden = false;
  }).on('tileload', () => { $('tile-status').hidden = true; }).addTo(map);
}

async function loadBoundaries() {
  try {
    const response = await fetch('boundaries.geojson');
    if (!response.ok) throw new Error('No boundaries');
    const boundaries = await response.json();
    L.geoJSON(boundaries, {
      style: { color: '#465c72', weight: 1.3, fillOpacity: 0.025 },
      attribution: '행정동 경계 <a href="https://sgis.mods.go.kr/">SGIS</a> · <a href="https://github.com/vuski/admdongkor">admdongkor</a>',
      onEachFeature(feature, layer) {
        const { id, name } = feature.properties;
        boundaryLayers.set(id, layer);
        layer.bindTooltip(name, { direction: 'top' });
        layer.on('click', () => selectArea(id, false));
      },
    }).addTo(map);
    updateMarkers();
  } catch {
    $('boundary-status').hidden = false;
  }
}

function fitMap() {
  if (!map) return;
  map.fitBounds(bounds, { padding: displayMode ? [45, 52] : [35, 40], maxZoom: 13.7, animate: false });
  mapFitsCity = true;
}

function updateMarkers() {
  for (const d of data.districts) {
    const chosen = d.id === area;
    const view = spatialView.areas.get(d.id);
    const mood = sentiment(view);
    boundaryLayers.get(d.id)?.setStyle({
      color: chosen ? '#1b394e' : '#465c72',
      weight: chosen ? 2.5 : 1.3,
      fillColor: mood.color,
      fillOpacity: heatVisible && mood.total ? mood.opacity * (view.direct || view.multiple ? 0.8 : 0.45) : 0.04,
    });
    const marker = markers.get(d.id);
    if (!marker) continue;
    const symbol = element('div', 'marker-inner' + (chosen ? ' chosen' : ''));
    symbol.style.setProperty('--marker-color', heatVisible ? mood.color : '#214d91');
    const badge = element('b', 'marker-count', mood.total ? formatTemperature(mood.score) : '—');
    badge.setAttribute('aria-hidden', 'true');
    symbol.append(badge, element('span', 'marker-name', d.name));
    marker.setIcon(L.divIcon({ html: symbol, className: 'district-marker', iconSize: [58, 36], iconAnchor: [29, 18] }));
    marker.setZIndexOffset(chosen ? 1000 : 0);
    const markerElement = marker.getElement();
    const detail = d.name + ' · ' + (mood.total ? formatTemperature(mood.score) + ' ' + mood.label : '감성 자료 없음') + ' · 지도 반영 ' + weightedNumber.format(view.displayCount) + '건 · 동 직접 확인 ' +
      weightedNumber.format(view.direct) + ' · 후보 동 배분 ' + weightedNumber.format(view.multiple) +
      ' · 시 전체 공통분 ' + weightedNumber.format(view.city);
    markerElement.title = detail;
    markerElement.setAttribute('aria-label', detail);
    markerElement.setAttribute('aria-pressed', String(chosen));
    const halo = halos.get(d.id);
    const diameter = Math.min(145, 89 + 12 * Math.log2(1 + mood.total));
    const fill = element('div', 'heat-spot');
    fill.style.setProperty('--heat-color', mood.color);
    halo.setIcon(L.divIcon({ html: fill, className: 'heat-icon', iconSize: [diameter, diameter], iconAnchor: [diameter / 2, diameter / 2] }));
    halo.setOpacity(heatVisible && mood.total ? mood.opacity : 0);
  }
}

function selectArea(id, recenter) {
  area = id;
  render();
  if (id === 'all') fitMap();
  else if (map && recenter) {
    const d = districts.get(id);
    map.setView([d.lat, d.lon], Math.max(map.getZoom(), 14), { animate: false });
  }
}

function initControls() {
  for (const [id, label] of [['all', '의정부시 전체'], ...data.districts.map(d => [d.id, d.name])]) {
    const b = element('button', 'district-button');
    b.type = 'button';
    b.dataset.area = id;
    b.append(element('span', '', label), element('b', 'district-count'));
    b.addEventListener('click', () => selectArea(id, true));
    $('districts').append(b);
  }
  for (const [id, label] of Object.entries(categories)) {
    const b = element('button', 'filter', label);
    b.type = 'button';
    b.dataset.filter = id;
    b.addEventListener('click', () => { filter = id; render(); });
    $('filters').append(b);
  }
  $('fit').addEventListener('click', () => selectArea('all', true));
  $('heat').addEventListener('click', () => {
    heatVisible = !heatVisible;
    $('heat').setAttribute('aria-pressed', String(heatVisible));
    updateMarkers();
  });
}

function recordCard(item) {
  const card = element('article', 'record keyword-record');
  const meta = element('div', 'record-meta');
  const tone = item.tone || 'neutral';
  meta.append(element('span', 'badge ' + item.type, item.channel || categories[item.type]),
    element('span', 'badge ' + tone, window.CivicCharts.toneText(item, tones[tone])));
  if (item.date) {
    const date = element('time', '', item.date.replaceAll('-', '.'));
    date.dateTime = item.date;
    meta.append(date);
  }
  const tags = element('div', 'social-tags');
  for (const tag of item.keywords) tags.append(element('span', 'badge', tag));
  if (!item.keywords.length) tags.append(element('span', 'no-data', '분류된 정책 키워드 없음'));
  card.append(meta);
  if (item.notice) card.append(element('small', 'source-note', [item.notice.number, item.notice.department].filter(Boolean).join(' · ')));
  if (item.evidence?.title && item.evidence.url?.startsWith('https://')) {
    const heading = element('h4', 'evidence-heading');
    heading.append(link(item.evidence.title, item.evidence.url));
    card.append(heading);
  }
  card.append(tags);
  if (item.evidence?.url?.startsWith('https://')) {
    card.append(element('small', 'source-note', window.CivicCharts.sourceName(item.evidence.url)));
    card.append(link(item.notice?.boardOnly ? '시청 목록에서 공고번호로 찾기' : item.evidence.url.startsWith('https://news.google.com/') ? '공개 검색 경유 원문' : '원문 근거 보기', item.evidence.url, 'original-link'));
  } else card.append(element('small', 'source-note', '보관 자료 · 원문 근거 없음'));
  return card;
}

function currentRecords(view) {
  const published = view.ids.map(id => records.get(id));
  if (filter === 'all' || filter === 'voice') {
    for (const item of live?.citizenEvidence || []) {
      if (insideWindow(item) && (area === 'all' || item.districts.includes(area))) {
        published.push({ ...item, type: 'voice', channel: channels[item.feed] });
      }
    }
    for (const [kind, sample] of Object.entries(live?.social?.[area] || {})) {
      published.push(...(sample.items || []).map(item => ({ ...item, type: 'voice', channel: channels[kind] })));
    }
  }
  const tone = $('record-tone').value;
  const seen = new Set();
  return published.filter(item => (!activeKeyword || item.keywords.includes(activeKeyword)) &&
    (!tone || (item.tone || 'neutral') === tone)).sort(newestFirst).filter(item => {
    const key = item.notice ? item.id : item.evidence?.url || item.id;
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const emptyTones = () => ({ positive: 0, negative: 0, neutral: 0 });
function addKeyword(keywords, tag, breakdown) {
  const totals = keywords.get(tag) || emptyTones();
  for (const key of Object.keys(tones)) totals[key] += breakdown[key] || 0;
  keywords.set(tag, totals);
}

function layoutCloud(cloud) {
  const buttons = [...cloud.querySelectorAll('.term')];
  if (!buttons.length || !cloud.clientWidth) return;
  const radius = Math.min(cloud.clientWidth, 430) / 2;
  const centerX = cloud.clientWidth / 2;
  const centerY = cloud.clientHeight / 2;
  const sizes = buttons.map(button => [button.offsetWidth / 2 + 3, button.offsetHeight / 2 + 2]);
  const boxes = [];
  for (const [halfWidth, halfHeight] of sizes) {
    let fit;
    for (let step = 0; step <= radius * 7; step++) {
      const distance = step / 7;
      const angle = step * 0.23;
      const x = Math.cos(angle) * distance;
      const y = Math.sin(angle) * distance;
      if (Math.hypot(Math.abs(x) + halfWidth, Math.abs(y) + halfHeight) > radius) continue;
      if (boxes.some(box => Math.abs(x - box.x) < halfWidth + box.halfWidth &&
        Math.abs(y - box.y) < halfHeight + box.halfHeight)) continue;
      fit = { x, y, halfWidth, halfHeight };
      break;
    }
    if (!fit) {
      cloud.classList.remove('packed');
      return;
    }
    boxes.push(fit);
  }
  cloud.classList.add('packed');
  buttons.forEach((button, index) => {
    const { x, y } = boxes[index];
    button.style.left = centerX + x + 'px';
    button.style.top = centerY + y + 'px';
  });
}

function renderCloud(tags) {
  const cloud = $('cloud');
  const list = $('important-keywords');
  const max = tags[0]?.count || 1;
  cloud.replaceChildren(...tags.map(({ tag, count, breakdown }) => {
    const ranked = Object.entries(breakdown).sort((a, b) => b[1] - a[1]);
    const tone = ranked[0][1] > ranked[1][1] ? ranked[0][0] : 'neutral';
    const button = element('button', 'term term-' + tone, tag);
    button.type = 'button';
    button.style.setProperty('--term-size', 0.95 + 0.8 * (count - 1) / Math.max(1, max - 1));
    const description = tag + ' ' + count + '건, ' + Object.entries(tones)
      .map(([key, label]) => label + ' ' + breakdown[key] + '건').join(', ');
    button.title = description;
    button.setAttribute('aria-label', description);
    button.setAttribute('aria-pressed', String(tag === activeKeyword));
    button.addEventListener('click', () => {
      activeKeyword = activeKeyword === tag ? '' : tag;
      render();
      [...$('cloud').children].find(item => item.textContent === tag)?.focus();
    });
    return button;
  }));
  list.replaceChildren(...tags.slice(0, 5).map(({ tag, count, breakdown }) => {
    const row = element('li', 'keyword-ranking');
    row.append(element('strong', '', tag), element('span', '', count + '건'));
    for (const [key, label] of Object.entries(tones)) row.append(element('span', 'badge ' + key, label + ' ' + breakdown[key]));
    return row;
  }));
  layoutCloud(cloud);
  $('display-keyword-empty').hidden = Boolean(tags.length);
  if (!tags.length) cloud.append(element('p', 'no-data', '표시할 키워드가 없습니다.'));
  $('keyword-selection').textContent = activeKeyword ? '선택 키워드 · ' + activeKeyword : '';
}

function issueCard(issue, posts) {
  const card = element('article', 'issue');
  card.id = 'issue-' + issue.id;
  const top = element('div', 'issue-top');
  top.append(element('h3', '', issue.title), element('span', 'badge notice', issue.status));
  card.append(top, element('p', '', issue.summary));
  if (issue.links.length) {
    const sources = element('div', 'issue-links');
    sources.append(element('h4', '', '등록된 사업 근거'));
    for (const item of issue.links) {
      const row = element('div', 'issue-link');
      row.append(element('span', 'badge', item.kind), link(item.title || '사업 근거 보기', item.url));
      if (item.date) row.append(element('time', 'evidence-date', item.date));
      sources.append(row);
    }
    card.append(sources);
  }
  const officialNotices = posts.filter(post => post.notice);
  if (officialNotices.length) {
    const updates = element('div', 'issue-updates');
    updates.append(element('h4', '', '연계 고시·공고'), ...officialNotices.slice(0, 4).map(recordCard));
    card.append(updates);
  }
  const otherPosts = posts.filter(post => !post.notice);
  if (otherPosts.length) {
    const updates = element('div', 'issue-updates');
    updates.append(element('h4', '', '최근 연계 게시 자료'), ...otherPosts.slice(0, 4).map(recordCard));
    card.append(updates);
  }
  return card;
}

function renderRelatedIssues() {
  const scope = JSON.stringify([area, filter, activeKeyword]);
  if (previousIssueScope && previousIssueScope !== scope) requestedIssue = '';
  previousIssueScope = scope;
  const localPosts = recentRecords.filter(item =>
    (area === 'all' || item.districts.includes(area)) &&
    (filter === 'voice' || matchesType(item)) &&
    (!activeKeyword || item.keywords.includes(activeKeyword)))
    .sort((a, b) => (b.publishedAt || b.date).localeCompare(a.publishedAt || a.date));
  const byIssue = new Map();
  const byKeyword = new Map();
  for (const post of localPosts) {
    for (const id of new Set(post.issues)) {
      if (!issues.has(id)) continue;
      if (!byIssue.has(id)) byIssue.set(id, []);
      byIssue.get(id).push(post);
    }
    for (const word of new Set(post.keywords)) {
      if (!byKeyword.has(word)) byKeyword.set(word, []);
      byKeyword.get(word).push(post);
    }
  }

  const select = $('issue');
  const selected = select.value || (requestedIssue ? 'issue:' + requestedIssue : '');
  const compare = (label, posts) => (a, b) =>
    posts.get(b).length - posts.get(a).length || label(a).localeCompare(label(b), 'ko');
  const issueTitle = id => issues.get(id).title;
  const related = [...byIssue.keys()].sort(compare(issueTitle, byIssue));
  function addOptions(label, ids, name, posts, prefix) {
    if (!ids.length) return;
    const group = element('optgroup');
    group.label = label;
    for (const id of ids) group.append(new Option(name(id) + ' · ' + number.format(posts.get(id).length) + '건', prefix + id));
    select.append(group);
  }
  select.replaceChildren(new Option('전체 연계 사업', ''));
  addOptions('연계 사업 이슈', related, issueTitle, byIssue, 'issue:');
  addOptions('수집된 공공·언론 키워드', [...byKeyword.keys()].sort(compare(word => word, byKeyword)), word => word, byKeyword, 'keyword:');
  if (requestedIssue && !byIssue.has(requestedIssue)) {
    select.add(new Option(issueTitle(requestedIssue) + ' · 등록 근거', 'issue:' + requestedIssue));
  }
  select.value = [...select.options].some(option => option.value === selected) ? selected : '';
  select.disabled = select.options.length === 1;
  $('issue-scope').textContent = (districts.get(area)?.name || '의정부시 전체') +
    ' · 최근 30일 공공·언론 ' + number.format(localPosts.length) + '건' +
    (activeKeyword ? ' · 지도 키워드 ' + activeKeyword : '');

  const content = $('issues');
  const option = select.value;
  if (option.startsWith('keyword:')) {
    const word = option.slice('keyword:'.length);
    const posts = byKeyword.get(word);
    const relatedIds = new Set(posts.flatMap(post => post.issues));
    const matches = related.filter(id => relatedIds.has(id));
    content.replaceChildren(...matches.map(id => issueCard(issues.get(id), byIssue.get(id) || [])));
    if (!matches.length) content.append(element('p', 'no-data', '이 키워드에 등록된 시 사업 근거가 없습니다.'));
    const updates = element('section', 'issue-updates');
    updates.append(element('h3', '', word + ' · 최근 수집 게시 자료'), ...posts.map(recordCard));
    content.append(updates);
    return;
  }
  const ids = option ? [option.slice('issue:'.length)] : related;
  content.replaceChildren(...ids.map(id => issueCard(issues.get(id), byIssue.get(id) || [])));
  if (!ids.length) content.append(element('p', 'no-data', '선택 조건의 자료와 연결된 사업·공고가 없습니다.'));
}

const publicationTime = item => Date.parse(item.publishedAt || item.date + 'T00:00:00+09:00');
const newestFirst = (a, b) => publicationTime(b) - publicationTime(a);

function render() {
  recentRecords = [...records.values()].filter(insideWindow);
  const mapRecords = recentRecords.filter(item => matchesType(item) &&
    (!activeKeyword || item.keywords.includes(activeKeyword)));
  const includeSocial = filter === 'all' || filter === 'voice';
  const social = includeSocial ? (live?.spatialSocial || Object.values(live?.social?.all || {})) : [];
  spatialView = window.CivicCharts.spatial(data.districts, mapRecords, social, activeKeyword);
  const { totals } = spatialView;
  $('map-coverage').textContent = '지도 반영 ' + number.format(totals.count) + '건 · 동 직접 확인 ' + number.format(totals.direct) +
    '건 · 후보 동 배분 ' + number.format(totals.multiple) + '건 · 시 전체 공통분 ' + number.format(totals.city) + '건';
  const scoped = recentRecords.filter(item => (area === 'all' || item.districts.includes(area)) &&
    (!activeKeyword || item.keywords.includes(activeKeyword)));
  const voice = getView(area, 'voice');
  $('total-public').textContent = number.format(scoped.length) + '건';
  $('total-voice').textContent = voice.count ? number.format(voice.count) + '건' : '공개 집계 없음';
  $('total-issues').textContent = number.format(new Set(scoped.flatMap(item => item.issues)).size) + '건';
  $('display-period').textContent = periodLabel(firstDay()) + ' ~ ' + periodLabel(calendarDay(windowEnd));
  const d = districts.get(area);
  const view = getView(area, filter);
  const tone = getView(area, 'voice').tones;
  const local = spatialView.areas.get(area);
  const heatTone = local || [...spatialView.areas.values()].reduce((total, item) => ({
    positive: total.positive + item.positive, negative: total.negative + item.negative,
    neutral: total.neutral + item.neutral, scoreTotal: total.scoreTotal + item.scoreTotal,
  }), { positive: 0, negative: 0, neutral: 0, scoreTotal: 0 });
  $('area-name').textContent = d?.name || '의정부시 전체';
  $('population').textContent = number.format(d?.population ?? data.population) + '명';
  const [year, month] = data.month.split('-');
  $('month').textContent = year + '년 ' + Number(month) + '월 기준';
  $('month').href = data.populationUrl;
  $('count').textContent = number.format(view.count) + '건';
  $('tone-count').textContent = tone.positive + tone.negative + tone.neutral ? '시민 의견 긍정 ' + tone.positive + ' · 부정 ' + tone.negative + ' · 중립 ' + tone.neutral : '공개된 시민 의견 집계 없음';
  $('map-area-count').textContent = local
    ? '지도 ' + weightedNumber.format(local.displayCount) + '건 · 시 전체 공통분 ' + weightedNumber.format(local.city) + '건 포함' : '';
  const mood = sentiment(heatTone);
  $('temperature').textContent = mood.total ? formatTemperature(mood.score) : '자료 부족';
  $('temperature').dataset.tone = mood.total ? (mood.score < -14 ? 'negative' : mood.score > 14 ? 'positive' : 'neutral') : '';
  $('record-count').textContent = view.count + '건';
  for (const button of $('districts').children) {
    const id = button.dataset.area;
    button.setAttribute('aria-pressed', String(area === id));
    button.lastElementChild.textContent = weightedNumber.format(id === 'all' ? totals.count : spatialView.areas.get(id).displayCount);
  }
  for (const button of $('filters').children) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  }
  const noticeStatus = $('city-notice-status');
  const noticeSource = live?.statuses?.cityNotice;
  noticeStatus.hidden = filter !== 'cityNotice' || !noticeSource;
  noticeStatus.textContent = !noticeSource ? '' : failed(noticeSource.state)
    ? '공식 목록 갱신 지연 · 확인된 고시·공고 표시 중'
    : noticeSource.updatedAt ? '공식 목록 최근 확인 ' + fmtTime(noticeSource.updatedAt) + ' KST' : '';
  $('status').hidden = Boolean(view.count) || filter === 'voice';
  renderSocial();
  $('status').textContent = filter === 'all' ? '이 지역에 등록된 자료가 없습니다.' : '이 지역에 등록된 ' + categories[filter] + ' 자료가 없습니다.';
  const oldScroll = $('records').scrollTop;
  const visible = currentRecords(view);
  $('records').replaceChildren(...visible.slice(0, recordLimit).map(recordCard));
  $('record-count').textContent = '목록 ' + visible.length + '건';
  $('records-more').hidden = visible.length <= recordLimit;
  if ((activeKeyword || $('record-tone').value) && !visible.length) $('records').append(element('p', 'no-data', '선택한 지역·자료 유형에 공개된 키워드 자료가 없습니다.'));
  $('records').scrollTop = render.previousArea === area && render.previousFilter === filter ? oldScroll : 0;
  render.previousArea = area;
  render.previousFilter = filter;
  renderCloud(getView(area, filter, '').tags);
  for (const [id, target] of [['map-link', './'], ['dashboard-link', 'statistics.html'],
    ['briefing-link', 'briefing.html'], ['display-link', './?display=did']]) {
    const url = new URL(target, location.href);
    if (area !== 'all') url.searchParams.set('area', area);
    if (activeKeyword && id !== 'briefing-link') url.searchParams.set('keyword', activeKeyword);
    $(id).href = url.href;
  }
  const visit = new URL('briefing.html#visit', location.href);
  if (area !== 'all') visit.searchParams.set('area', area);
  $('visit-brief-link').href = visit.href;
  $('keyword-clear').hidden = !activeKeyword;
  renderRelatedIssues();
  updateMarkers();
  renderAlerts();
}

async function start() {
  try {
    const response = await fetch('data.json');
    if (!response.ok) throw new Error('Data status ' + response.status);
    data = await response.json();
    seed = data;
    if (data.districts.some(item => item.id === initial.get('area'))) area = initial.get('area');
    activeKeyword = (initial.get('keyword') || '').slice(0, 32);
    $('record-tone').addEventListener('change', () => { recordLimit = 45; render(); });
    $('records-more').addEventListener('click', () => { recordLimit += 45; render(); });
    $('keyword-clear').addEventListener('click', () => { activeKeyword = ''; render(); });
    districts = new Map(data.districts.map(d => [d.id, d]));
    records = new Map(data.records.map(r => [r.id, r]));
    issues = new Map(data.issues.map(i => [i.id, i]));
    const linkedIssue = initial.get('issue') || (location.hash.startsWith('#issue-') ? location.hash.slice(7) : '');
    if (issues.has(linkedIssue)) requestedIssue = linkedIssue;
    if (requestedIssue || location.hash === '#business-evidence') $('business-evidence').open = true;
    if (location.hash === '#city-notices') filter = 'cityNotice';
    if (!displayMode) {
      new ResizeObserver(() => layoutCloud($('cloud'))).observe($('cloud'));
      document.fonts?.ready.then(() => layoutCloud($('cloud')));
    }
    $('issue').addEventListener('change', () => {
      if ($('issue').value !== 'issue:' + requestedIssue) requestedIssue = '';
      renderRelatedIssues();
    });
    initControls();
    initMap();
    render();
    if (location.hash === '#city-notices') $('detail').scrollIntoView();
    updateLive();
    window.setInterval(updateLive, 60_000);
    $('source-links').append(link('의정부시 월별 인구 현황', data.populationUrl),
      link('의정부시 행정구역 안내', data.locationUrl), link('행정동 경계 가공·이용 조건', 'https://github.com/vuski/admdongkor/blob/master/LICENSE-DATA'),
      link('OpenStreetMap 저작권', 'https://www.openstreetmap.org/copyright'));
  } catch (error) {
    $('status').textContent = '자료를 불러오지 못했습니다. 페이지를 새로고침해 주세요.';
    console.error(error);
  }
}
function getView(id, type, keyword = activeKeyword) {
  const keywords = new Map();
  const mood = { positive: 0, negative: 0, neutral: 0, scoreTotal: 0 };
  const ids = [];
  for (const item of recentRecords) {
    if ((id !== 'all' && !item.districts.includes(id)) || !matchesType(item, type)) continue;
    if (keyword && !item.keywords.includes(keyword)) continue;
    ids.push(item.id);
    for (const tag of new Set(item.keywords)) addKeyword(keywords, tag, { [item.tone || 'neutral']: 1 });
  }
  let socialCount = 0;
  if (type === 'all' || type === 'voice') {
    const evidenceByChannel = new Map();
    for (const item of live?.citizenEvidence || []) {
      if (id !== 'all' && !item.districts.includes(id)) continue;
      if (!evidenceByChannel.has(item.feed)) evidenceByChannel.set(item.feed, []);
      evidenceByChannel.get(item.feed).push(item);
    }
    for (const [kind, items] of evidenceByChannel) {
      if (kind === 'cityVoice' || kind === 'councilVoice') continue;
      const known = new Set((live.social?.[id]?.[kind]?.tags || []).map(([tag]) => tag));
      for (const item of items) {
        if (keyword && !item.keywords.includes(keyword)) continue;
        for (const tag of item.keywords) {
          if (!known.has(tag)) addKeyword(keywords, tag, { [item.tone]: 1 });
        }
      }
    }
    for (const [kind, channel] of Object.entries(live?.social?.[id] || {})) {
      if (!live.citizenCoverage && failed(live.statuses[kind]?.state)) continue;
      const sample = window.CivicCharts.forKeyword(channel, keyword);
      if (!sample) continue;
      socialCount += sample.count;
      for (const [tag, count, breakdown] of sample.tags) addKeyword(keywords, tag, breakdown || { neutral: count });
      for (const key of Object.keys(tones)) mood[key] += sample.tones[key];
      mood.scoreTotal += sample.scoreTotal ?? 100 * (sample.tones.positive - sample.tones.negative);
    }
  }
  return {
    ids: ids.sort((a, b) => records.get(b).date.localeCompare(records.get(a).date)),
    count: ids.length + socialCount,
    tags: [...keywords].map(([tag, breakdown]) => ({ tag, breakdown,
      count: Object.values(breakdown).reduce((total, count) => total + count, 0) }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ko')).slice(0, 18),
    tones: mood,
  };
}

function renderSocial() {
  const container = $('social-keywords');
  container.hidden = filter !== 'all' && filter !== 'voice';
  if (container.hidden) return;
  container.replaceChildren(element('h4', '', '시민 목소리 · 최근 30일'));
  const coverage = live?.citizenCoverage;
  const dateSpan = coverage?.from ? ' · 확보된 표본 ' + coverage.from + ' ~ ' + coverage.to : '';
  container.append(element('p', 'social-caption', '채널·지역별 3건 이상 공개 집계' + dateSpan));
  for (const [kind, label] of Object.entries(channels)) {
    const row = element('div', 'social-channel');
    const status = live?.statuses[kind];
    const channel = !live?.citizenCoverage && failed(status?.state) ? null : live?.social?.[area]?.[kind];
    const sample = window.CivicCharts.forKeyword(channel, activeKeyword);
    const head = element('div', 'social-head');
    head.append(element('strong', '', label));
    if (sample) {
      const mood = sentiment({ ...sample.tones, scoreTotal: sample.scoreTotal ?? 100 * (sample.tones.positive - sample.tones.negative) });
      const range = element('div', 'sentiment-range');
      range.setAttribute('role', 'img');
      range.setAttribute('aria-label', label + ' 평균 감성 ' + mood.score + '점, 부정 100점부터 긍정 100점까지');
      const marker = element('i');
      marker.style.left = (mood.score + 100) / 2 + '%';
      range.append(marker);
      const scale = element('div', 'sentiment-labels');
      scale.append(element('span', '', '부정 −100'), element('strong', '', '평균 ' + (mood.score > 0 ? '+' : '') + mood.score), element('span', '', '긍정 +100'));
      head.append(element('strong', '', number.format(sample.count) + '건'));
      row.append(head);
      if (failed(status?.state)) row.append(element('small', 'source-note', '최근 점검 실패 · 누적 자료 표시'));
      const split = element('div', 'tone-split');
      for (const [key, title] of Object.entries(tones)) {
        const count = sample.tones[key];
        split.append(element('span', 'badge ' + key, title + ' ' + count + '건 · ' +
          (100 * count / sample.count).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '%'));
      }
      const tags = element('div', 'social-tags');
      for (const [tag, count, breakdown] of sample.tags) {
        const detail = breakdown ? ' (긍정 ' + breakdown.positive + ' · 부정 ' + breakdown.negative + ' · 중립 ' + breakdown.neutral + ')' : '';
        const chip = element('span', 'badge', tag + ' · ' + count + '건' + detail);
        if (breakdown) chip.setAttribute('aria-label', tag + ' ' + count + '건, 긍정 ' + breakdown.positive + '건, 부정 ' + breakdown.negative + '건, 중립 ' + breakdown.neutral + '건');
        tags.append(chip);
      }
      row.append(range, scale, split, tags);
    } else {
      const label = status?.state === 'registered' ? '채널 등록 · 공개 피드 확인 대기'
        : activeKeyword && channel ? '선택 키워드 공개 집계 없음'
        : status?.state === 'below_threshold' || (status?.state === 'checked' && area !== 'all')
        ? '집계 공개 기준 미달' : states[status?.state] || '첫 점검 대기';
      row.append(head, element('p', '', label));
    }
    container.append(row);
  }
}

function renderAlerts() {
  const root = $('alert-list');
  const alerts = (live?.alerts || []).filter(item => (area === 'all' || item.id === area) && (!activeKeyword || item.topic === activeKeyword));
  root.replaceChildren();
  if (!alerts.length) {
    root.append(element('p', 'no-data', (live?.citizenCoverage?.successfulDays || 0) < 6
      ? '최근 7일과 직전 7일을 비교할 만큼 수집일이 확보되지 않았습니다.'
      : '선택 지역에서 급증 기준을 충족한 이슈가 없습니다.'));
    return;
  }
  for (const alert of alerts) {
    const item = element('article', 'record signal-card');
    item.append(element('h3', '', districts.get(alert.id).name + ' · ' + alert.topic),
      element('p', 'badge negative', '최근 7일 부정 ' + alert.current + '건 · 직전 7일 ' +
        (alert.previous === null ? '공개 기준 미달' : alert.previous + '건')),
      element('p', '', '현장 확인 · ' + alert.check),
      element('p', '', '조정 제안 · ' + alert.coordinate),
      element('p', '', '안내문 초안 · ' + alert.notice),
      element('small', '', alert.draftOrigin === 'ai' ? 'AI 작성 · 담당자 검토용' : '주제별 자동 작성 · 담당자 검토용'));
    root.append(item);
  }
}

async function getSnapshot() {
  for (const url of ['https://uijeongbu-sentiment-public.uijeongbu-ci-2581.chatgpt.site/api/live', 'live.json']) {
    try {
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
      if (!response.ok) continue;
      const result = await response.json();
      if (result.checkedAt && result.statuses && Array.isArray(result.news)) return result;
    } catch {
      // Sites serves the API. GitHub Pages serves the generated JSON.
    }
  }
  throw new Error('No snapshot');
}

async function updateLive() {
  if (checking) return;
  checking = true;
  const status = $('updated');
  status.hidden = false;
  try {
    const fresh = await getSnapshot();
    const sourceCount = Object.keys(fresh.statuses).length + Object.keys(fresh.pages || {}).length;
    const answered = [...Object.values(fresh.statuses), ...Object.values(fresh.pages || {})].filter(s => !failed(s.state)).length;
    const interval = fresh.intervalMinutes || 60;
    const checkedAt = Date.parse(fresh.checkedAt);
    const stale = Date.now() - checkedAt > (interval + 15) * 60_000;
    status.textContent = (stale ? '시간별 수집 지연 · ' : '') + '마지막 점검 ' + fmtTime(fresh.checkedAt) +
      ' KST' +
      (fresh.dataChangedAt ? ' · 최근 자료 변경 ' + fmtTime(fresh.dataChangedAt) : '') +
      ' · 출처 ' + answered + '/' + sourceCount + '개 정상 응답' +
      (fresh.changes ? ' · 신규 공공·언론 ' + fresh.changes.newPublicRecords + '건' : '');
    const end = stale || !Number.isFinite(checkedAt) ? Date.now() : checkedAt;
    if (fresh.checkedAt === live?.checkedAt && calendarDay(windowEnd) === calendarDay(end) &&
        JSON.stringify(fresh.alerts) === JSON.stringify(live.alerts)) return;
    live = fresh;
    windowEnd = end;
    records = new Map([...seed.records, ...fresh.news.filter(item => item.type !== 'voice')].map(item => [item.id, item]));
    render();
  } catch {
    status.textContent = live ? '연결 지연 · 직전 점검 ' + fmtTime(live.checkedAt) + ' KST' : '첫 자동 점검 대기 · 확인된 등록 자료 표시';
  } finally {
    checking = false;
  }
}
if (displayMode) {
  $('map-link').removeAttribute('aria-current');
  $('display-link').setAttribute('aria-current', 'page');
  const fullscreen = $('display-fullscreen');
  const message = $('display-fullscreen-message');
  fullscreen.hidden = false;
  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    fullscreen.setAttribute('aria-pressed', String(active));
    fullscreen.textContent = active ? '전체 화면 종료' : '전체 화면';
    message.textContent = '';
  });
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await document.documentElement.requestFullscreen();
      else throw new Error('Fullscreen unavailable');
    } catch {
      message.textContent = '브라우저 메뉴에서 전체 화면을 선택하세요.';
    }
  });
}
start();

