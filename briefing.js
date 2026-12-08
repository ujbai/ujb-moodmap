import { generateVisitQuestions } from './visit-questions.js';

const ISSUE_GUIDANCE = {
  'complex-parking': {
    areas: ['gosan'],
    ask: '주차장 진출입 동선과 주변 보행 안전 대책은 어떻게 마련하고 있나요?',
  },
  'east-road': {
    areas: ['gosan', 'songsan2', 'songsan3'],
    ask: '연결도로 일정은 어디까지 확정됐으며, 지연 시 먼저 시행할 수 있는 교통 대책은 무엇인가요?',
  },
  'west-bus': {
    areas: ['heungseon', 'ganeung', 'nogyang'],
    ask: '1108번 개통 이후 혼잡 시간대와 환승 불편을 점검했으며, 배차 조정이 필요한가요?',
  },
  'school-bus': {
    areas: ['howon1', 'howon2', 'jangam', 'uijeongbu2', 'ganeung', 'nogyang'],
    ask: '신설 통학 노선의 실제 이용과 안전을 점검했으며, 조정이 필요한 정류장이 있나요?',
  },
  'river-walk': {
    areas: ['songsan2', 'songsan3'],
    ask: '준공 이후 조명, 연결 구간과 편의시설은 누가 언제 점검하나요?',
  },
  festival: {
    areas: ['songsan3'],
    ask: '상인 참여와 교통 대책 결과를 다음 행사 계획에 어떻게 반영할까요?',
  },
  'gosan-culture': {
    areas: ['gosan'],
    ask: '행사 참여 결과를 바탕으로 정기적으로 열 수 있는 생활문화 프로그램이 있나요?',
  },
  'singok-care': {
    areas: ['singok1'],
    ask: '도움이 필요한 어르신을 추가로 찾아 정기적인 활동과 연결할 계획이 있나요?',
  },
};

const dayMs = 86400000;
const korea = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' });
const day = (time = Date.now()) => new Date(time + 9 * 3600000).toISOString().slice(0, 10);
const number = new Intl.NumberFormat('ko-KR');
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 });
const RECENT_PRIORITY_DAYS = 7;
const personalNotice = /공시\s*송달|무연고[\s·]*(?:사망|시신|유골)|합격자\s*(?:명단|공고|발표)|체납자\s*(?:명단|공고)|위촉\s*대상자/u;
const byId = id => document.getElementById(id);
const visitSelect = byId('visit-area');
let data;
let recent = [];
let lastDataCheck;
let checkingPublicData = false;
let renderedVisit = '';

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function list(children, ordered = false) {
  const out = node(ordered ? 'ol' : 'ul');
  for (const child of children) {
    const item = node('li');
    item.append(child);
    out.append(item);
  }
  return out;
}

function sourceLink(info, label = info.title) {
  try {
    const url = new URL(info.url);
    if (url.protocol !== 'https:') return node('span', label);
    const link = node('a', label);
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  } catch {
    return node('span', label);
  }
}

function paragraphValue(id, value, error = false) {
  const el = byId(id);
  el.textContent = value;
  el.classList.toggle('brief-error', error);
}

const district = id => data.districts.find(item => item.id === id);
const districtNames = ids => ids.map(id => district(id)?.name).filter(Boolean).join(' · ');
const displayDate = value => value ? value.replaceAll('-', '.') : '—';

function uniqueSources(items, sourceOf = item => item) {
  const urls = new Set();
  const titles = new Set();
  return items.filter(record => {
    const item = sourceOf(record);
    if (!item?.url || !item?.title) return false;
    const title = item.title.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
    const key = item.notice?.boardOnly ? record.id : item.url;
    const titleKey = record.notice ? record.notice.number + ' ' + record.date : record.date + ' ' + title;
    if (urls.has(key) || titles.has(titleKey)) return false;
    urls.add(key);
    titles.add(titleKey);
    return true;
  });
}

const issueGuidance = id => ISSUE_GUIDANCE[id] || { areas: [] };
const relatedAreas = item => item.districts?.length ? item.districts : item.candidates?.length
  ? item.candidates : [...new Set((item.issues || []).flatMap(id => issueGuidance(id).areas))];
const evidenceFor = item => ({ ...item.evidence, notice: item.notice });

function priorityWeight(date, cutoff) {
  return date >= cutoff ? 2 : 1;
}

function rankTopics(records, cutoff, issueNames) {
  const groups = new Map();
  for (const record of records) {
    const names = record.keywords?.length ? record.keywords : (record.issues || []).map(id => issueNames.get(id)).filter(Boolean);
    for (const name of new Set(names)) {
      if (!groups.has(name)) groups.set(name, { name, records: [], weight: 0 });
      const group = groups.get(name);
      group.records.push(record);
      group.weight += priorityWeight(record.date, cutoff);
    }
  }
  for (const group of groups.values()) group.records.sort(newestFirst);
  return [...groups.values()].sort((a, b) => b.weight - a.weight ||
    newestFirst(a.records[0], b.records[0]) || b.records.length - a.records.length || a.name.localeCompare(b.name, 'ko'));
}

function briefTopics(records, cutoff) {
  return rankTopics(records, cutoff, new Map(data.issues.map(({ id, title }) => [id, title])));
}

function topicCount(topic, total) {
  return number.format(topic.records.length) + '건 · ' + percent.format(topic.records.length / total);
}

function sourceLabel(record) {
  if (record.notice) return [record.notice.number, record.notice.department, record.notice.boardOnly ? (record.source === '국토교통부 토지이음' ? '토지이음 목록' : '시청 목록') : ''].filter(Boolean).join(' · ');
  return record.source || '공개 자료';
}

function evidenceLink(record, relation = '') {
  return sourceLink(record.evidence, [displayDate(record.date), sourceLabel(record), relation, record.evidence.title].filter(Boolean).join(' · '));
}

function rankedProjects(records, cutoff) {
  const matches = new Map();
  for (const record of records) {
    for (const id of new Set(record.issues || [])) {
      if (!matches.has(id)) matches.set(id, { records: [], weight: 0 });
      const match = matches.get(id);
      match.records.push(record);
      match.weight += priorityWeight(record.date, cutoff);
    }
  }
  return data.issues.map(issue => ({
    issue, guidance: issueGuidance(issue.id), ...(matches.get(issue.id) || { records: [], weight: 0 }),
  })).sort((a, b) => b.weight - a.weight ||
    publicationTime(b.records[0]) - publicationTime(a.records[0]) || a.issue.title.localeCompare(b.issue.title, 'ko'));
}

function priorityDistricts(records, cutoff) {
  const districts = new Map();
  for (const record of records) {
    for (const id of relatedAreas(record)) {
      if (district(id)) districts.set(id, (districts.get(id) || 0) + priorityWeight(record.date, cutoff));
    }
  }
  return [...districts].sort((a, b) => b[1] - a[1] || district(a[0]).name.localeCompare(district(b[0]).name, 'ko'))
    .slice(0, 3).map(([id]) => id);
}

function renderRecommendations(topics, cutoff) {
  const root = byId('recommend-cards');
  if (!topics.length) {
    root.replaceChildren(node('p', '최근 30일 공개 자료에서 주제를 확인할 수 있는 현안이 없습니다.'));
    return;
  }
  root.replaceChildren(...topics.slice(0, 3).map(topic => {
    const latest = topic.records[0];
    const card = node('article', '', 'brief-card');
    card.append(node('h3', topic.name), node('span', topicCount(topic, recent.length), 'brief-tag'),
      node('span', '최신 ' + displayDate(latest.date), 'brief-tag'),
      evidenceLink(latest));
    const districts = priorityDistricts(topic.records, cutoff);
    if (districts.length) {
      const links = node('p', '', 'brief-area-links');
      links.append(node('strong', '행정동 브리핑'));
      for (const id of districts) {
        const link = node('a', district(id).name);
        link.href = 'briefing.html?area=' + encodeURIComponent(id) + '#visit';
        links.append(link);
      }
      card.append(links);
    }
    const projects = [...new Set(topic.records.flatMap(record => record.issues || []))]
      .map(id => data.issues.find(issue => issue.id === id)).filter(Boolean);
    if (projects.length) {
      const links = node('p', '', 'brief-project-links');
      links.append(node('strong', '관련 시 사업'), ...projects.map(issue => {
        const link = node('a', issue.title);
        link.href = './?issue=' + encodeURIComponent(issue.id) + '#business-evidence';
        return link;
      }));
      card.append(links);
    }
    if (topic.records.length > 1) {
      const details = node('details', '', 'brief-evidence');
      details.append(node('summary', '이 주제의 다른 공개 자료'),
        list(topic.records.slice(1).map(record => evidenceLink(record))));
      card.append(details);
    }
    return card;
  }));
}

const visitSections = {
  'visit-issues': '주요 현안',
  'visit-questions': '주민에게 물어볼 질문',
  'visit-projects': '관련 시 사업',
  'visit-neighbors': '인접 동 현안',
};

function visitIndex() {
  const index = node('nav', '', 'visit-index no-print');
  index.setAttribute('aria-label', '브리핑 목차');
  index.append(node('p', '목차', 'visit-index-label'));
  index.append(list(Object.entries(visitSections).map(([id, label], i) => {
    const link = node('a');
    link.href = '#' + id;
    const marker = node('span', String(i + 1).padStart(2, '0'), 'visit-section-number');
    marker.setAttribute('aria-hidden', 'true');
    link.append(marker, node('span', label));
    if (location.hash === '#' + id) link.setAttribute('aria-current', 'location');
    return link;
  }), true));
  return index;
}

function updateVisitIndex() {
  for (const link of document.querySelectorAll('.visit-index a')) {
    if (link.hash === location.hash) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}

function reportSection(id, items, empty, ordered = false) {
  const section = node('section', '', 'visit-section');
  section.id = id;
  const heading = node('h4', visitSections[id]);
  heading.id = id + '-title';
  heading.tabIndex = -1;
  section.setAttribute('aria-labelledby', heading.id);
  const body = items.length ? list(items, ordered) : node('p', empty, 'visit-empty');
  if (items.length) body.className = ordered ? 'visit-items visit-items-ranked' : 'visit-items';
  section.append(heading, body);
  return section;
}

function visitMetric(label, value, detail) {
  const item = node('div', '', 'visit-metric');
  const total = node('dd', value, 'visit-metric-value');
  if (detail) total.append(node('span', detail, 'visit-metric-detail'));
  item.append(node('dt', label), total);
  return item;
}

function visitEvidence(record, relation = '') {
  const item = node('div', '', 'visit-evidence');
  item.append(sourceLink(record.evidence, record.evidence.title));
  item.append(node('span', [displayDate(record.date), sourceLabel(record), relation].filter(Boolean).join(' · '),
    'visit-evidence-meta'));
  return item;
}

function visitQuestions(localRecords) {
  const byQuestion = new Map();
  generateVisitQuestions(localRecords).forEach(({ question, evidence }, index) => {
    if (!byQuestion.has(question)) byQuestion.set(question, []);
    const label = '현안 ' + (index + 1) + ' 원문';
    const link = sourceLink(evidence, label);
    link.setAttribute('aria-label', label + ': ' + evidence.title);
    byQuestion.get(question).push(link);
  });
  return Array.from(byQuestion, ([question, links]) => {
    const item = node('div');
    const sources = node('div', '', 'brief-question-sources');
    sources.append(...links);
    item.append(node('span', question), sources);
    return item;
  });
}

function renderVisit(cutoff = day(Date.now() - (RECENT_PRIORITY_DAYS - 1) * dayMs)) {
  const selected = district(visitSelect.value);
  if (!selected) return;
  const near = selected.neighbors || [];
  const local = recent.filter(item => relatedAreas(item).includes(selected.id));
  const neighbors = recent.filter(item => !relatedAreas(item).includes(selected.id) &&
    relatedAreas(item).some(id => near.includes(id)));
  const signature = JSON.stringify([selected.id, cutoff, local, neighbors]);
  if (renderedVisit === signature) return;
  renderedVisit = signature;
  const localTopics = briefTopics(local, cutoff).slice(0, 3);
  const neighborTopics = briefTopics(neighbors, cutoff).slice(0, 2);
  const localProjects = rankedProjects(local, cutoff).filter(({ guidance, records }) =>
    records.length || guidance.areas.includes(selected.id)).slice(0, 3);
  const localEvidence = item => visitEvidence(item, item.districts?.includes(selected.id) ? ''
    : item.candidates?.includes(selected.id) ? '후보 동' : '관련 사업');
  const questionRecords = new Map();
  for (const topic of localTopics) {
    const record = topic.records.find(item => item.districts?.includes(selected.id) && !questionRecords.has(item.id));
    if (record) questionRecords.set(record.id, record);
  }
  for (const item of local) {
    if (questionRecords.size >= 3) break;
    if (item.districts?.includes(selected.id)) questionRecords.set(item.id, item);
  }
  const topicSummary = localTopics.map(topic => {
    const entry = node('div');
    const title = node('div', '', 'visit-item-head');
    title.append(node('strong', topic.name), node('span', topicCount(topic, local.length), 'visit-item-stat'));
    const sources = list(topic.records.slice(0, 2).map(localEvidence));
    sources.className = 'visit-evidence-list';
    entry.append(title, sources);
    return entry;
  });
  const neighborSummary = neighborTopics.map(topic => {
    const item = topic.records[0];
    const entry = node('div');
    entry.append(node('strong', topic.name, 'visit-neighbor-topic'),
      visitEvidence(item, districtNames(relatedAreas(item).filter(id => near.includes(id)))));
    return entry;
  });

  const report = byId('visit-report');
  const active = document.activeElement;
  const focusedLink = active?.closest('.visit-index a')?.hash;
  const focusedHeading = report.contains(active) && active.matches('.visit-section h4') ? active.id : '';
  const overview = node('header', '', 'visit-overview');
  const title = node('h3', selected.name + ' 1장 브리핑');
  const metrics = node('dl', '', 'visit-metrics');
  metrics.append(
    visitMetric('주민등록 인구', number.format(selected.population) + '명', data.month.replace('-', '년 ') + '월 기준'),
    visitMetric('최근 30일 공개 자료', number.format(local.length) + '건'),
  );
  overview.append(title, metrics);

  const layout = node('div', '', 'visit-layout');
  const sections = node('div', '', 'brief-visit-grid');
  sections.append(
    reportSection('visit-issues', topicSummary.length ? topicSummary : local.slice(0, 4).map(localEvidence),
      '해당 동과 연결된 최근 공개 자료가 없습니다.', true),
    reportSection('visit-questions', visitQuestions([...questionRecords.values()]), '질문을 연결할 최근 지역 현안이 없습니다.'),
    reportSection('visit-projects', localProjects.map(({ issue, guidance, records }) => {
      const entry = node('div');
      const latest = records[0];
      const title = sourceLink(latest?.evidence || issue.links[0], issue.title);
      entry.append(title, node('span', [issue.status, latest ? '최근 30일 ' + records.length + '건' : '등록 근거'].join(' · '),
        'visit-evidence-meta'));
      if (guidance.ask) entry.append(node('p', guidance.ask, 'visit-project-question'));
      return entry;
    }), '현재 연결된 시 사업 근거가 없습니다.'),
    reportSection('visit-neighbors', neighborSummary.length ? neighborSummary :
      neighbors.slice(0, 2).map(item => visitEvidence(item, districtNames(relatedAreas(item).filter(id => near.includes(id))))),
    '현재 연결된 인접 동 자료가 없습니다.'),
  );
  layout.append(visitIndex(), sections);
  report.replaceChildren(overview, layout);
  if (focusedHeading) byId(focusedHeading)?.focus({ preventScroll: true });
  if (focusedLink) [...report.querySelectorAll('.visit-index a')].find(link => link.hash === focusedLink)?.focus({ preventScroll: true });
}

function renderViews() {
  if (!data) return;
  const cutoff = day(Date.now() - (RECENT_PRIORITY_DAYS - 1) * dayMs);
  renderRecommendations(briefTopics(recent, cutoff), cutoff);
  renderVisit(cutoff);
}

const publicationTime = item => item ? Date.parse(item.publishedAt || item.date + 'T00:00:00+09:00') : 0;
const newestFirst = (a, b) => publicationTime(b) - publicationTime(a);

function inRecentWindow(item) {
  const now = Date.now();
  return item.date >= day(now - 29 * dayMs) && item.date <= day(now) && publicationTime(item) <= now;
}

function mergeRecords(items) {
  const eligible = items.filter(item => item.evidence?.title && inRecentWindow(item) &&
    !(item.notice && personalNotice.test(item.evidence.title)));
  const latest = [...new Map(eligible.map(item => [item.id, item])).values()];
  return uniqueSources(latest.sort(newestFirst), evidenceFor);
}

function showPeriod() {
  const now = Date.now();
  byId('brief-period').textContent = displayDate(day(now - 29 * dayMs)) + ' ~ ' + displayDate(day(now));
}

async function updatePublicData() {
  if (checkingPublicData) return false;
  checkingPublicData = true;
  try {
    const response = await fetch('https://raw.githubusercontent.com/ujbai/ujb-moodmap/civic-data/live.json', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Snapshot unavailable');
    const snapshot = await response.json();
    if (!snapshot.checkedAt || !Array.isArray(snapshot.news) ||
        (lastDataCheck && snapshot.checkedAt < lastDataCheck)) throw new Error('Invalid snapshot');
    lastDataCheck = snapshot.checkedAt;
    recent = mergeRecords([...data.records, ...snapshot.news]);
    paragraphValue('brief-data-status', '마지막 점검 ' + korea.format(new Date(lastDataCheck)) + ' KST');
    showPeriod();
    renderViews();
    return true;
  } catch {
    paragraphValue('brief-data-status', lastDataCheck
      ? '연결 지연 · 직전 점검 ' + korea.format(new Date(lastDataCheck)) + ' KST'
      : '공개 자료 첫 점검 대기 · 등록 근거 표시 중');
    return false;
  } finally {
    checkingPublicData = false;
  }
}

async function start() {
  showPeriod();
  try {
    const response = await fetch('data.json');
    if (!response.ok) throw new Error('No site data');
    data = await response.json();
  } catch {
    paragraphValue('brief-data-status', '기초 자료를 불러오지 못했습니다.', true);
    byId('recommend-cards').replaceChildren(node('p', '현안을 불러오지 못했습니다. 페이지를 다시 열어 주세요.'));
    byId('visit-report').replaceChildren(node('p', '행정동 자료를 불러오지 못했습니다.'));
    return;
  }
  for (const item of data.districts) {
    visitSelect.add(new Option(item.name, item.id));
  }
  const requested = new URLSearchParams(location.search).get('area');
  visitSelect.value = district(requested) ? requested : 'gosan';
  visitSelect.disabled = false;
  function syncNav() {
    for (const id of ['map-link', 'dashboard-link', 'display-link', 'briefing-link']) {
      const link = byId(id);
      const url = new URL(link.href);
      url.searchParams.set('area', visitSelect.value);
      link.href = url.href;
    }
  }
  syncNav();
  visitSelect.addEventListener('change', () => {
    const url = new URL(location.href);
    url.searchParams.set('area', visitSelect.value);
    history.replaceState(null, '', url);
    syncNav();
    renderVisit();
  });
  window.addEventListener('hashchange', () => {
    updateVisitIndex();
    const id = location.hash.slice(1);
    if (Object.hasOwn(visitSections, id)) byId(id + '-title')?.focus({ preventScroll: true });
  });
  byId('print-visit').disabled = false;
  byId('print-visit').addEventListener('click', () => window.print());
  recent = mergeRecords(data.records);
  renderViews();
  const initialSection = location.hash.slice(1);
  if (initialSection === 'visit' || Object.hasOwn(visitSections, initialSection)) {
    byId(initialSection)?.scrollIntoView();
  }
  if (!await updatePublicData()) setTimeout(updatePublicData, 12000);
  setInterval(updatePublicData, 60_000);
}

void start();
