'use strict';

window.CivicCharts = (() => {
  const types = { notice: '시정·기관', press: '지역 보도', social: '공식 SNS' };
  const policies = [
    { label: '교통·이동', match: /교통|도로|주차|버스|철도|지하철|경전철|정체|민락IC|퇴근길/u, question: '정체 시간대와 대중교통 보완 필요 구간을 확인합니다.' },
    { label: '교육·돌봄', match: /통학|학교|교육|돌봄|보육|청소년/u, question: '통학 안전과 돌봄 지원이 필요한 지역을 확인합니다.' },
    { label: '안전·생활환경', match: /환경|안전|소음|악취|보행|산책|공원|녹지|민락천/u, question: '보행로·공원 정비와 생활환경 점검 대상을 살핍니다.' },
    { label: '문화·지역경제', match: /문화|축제|행사|상권|소상공인|시장|체육/u, question: '행사 운영 시기와 상권 연계 사업을 살핍니다.' },
    { label: '복지·생활 편의', match: /복지|어르신|노인|생활 편의|경로당|장애인|보건|건강/u, question: '복지서비스와 생활시설 이용 여건을 확인합니다.' },
  ];

  function el(tag, value, name) {
    const item = document.createElement(tag);
    if (value !== undefined) item.textContent = value;
    if (name) item.className = name;
    return item;
  }

  function bars(root, rows) {
    const max = Math.max(1, ...rows.map(row => row.count));
    root.replaceChildren(...rows.map(row => {
      const item = el('div', undefined, 'chart-row');
      const track = el('div', undefined, 'chart-track');
      track.setAttribute('aria-hidden', 'true');
      for (const segment of row.parts || [{ key: 'general', count: row.count }]) {
        const fill = el('span', undefined, 'fill-' + segment.key);
        fill.style.width = (100 * segment.count / max) + '%';
        track.append(fill);
      }
      item.append(el('span', row.label, 'chart-label'), track, el('strong', row.note || row.count + '건', 'chart-value'));
      if (row.detail) item.append(el('small', row.detail, 'chart-detail'));
      return item;
    }));
    if (!rows.length) root.append(el('p', '해당 기간에 표시할 자료가 없습니다.', 'no-data'));
  }

  function months(from, to) {
    const start = new Date(from + 'T00:00:00Z');
    start.setUTCDate(1);
    const rows = [];
    while (start.toISOString().slice(0, 7) <= to.slice(0, 7)) {
      rows.push(start.toISOString().slice(0, 7));
      start.setUTCMonth(start.getUTCMonth() + 1);
    }
    return rows;
  }

  function monthlyPublic(root, records, monthKeys) {
    bars(root, monthKeys.map(month => {
      const items = records.filter(item => item.date.startsWith(month));
      const parts = Object.keys(types).map(key => ({ key, count: items.filter(item => item.type === key).length }));
      return { label: month, count: items.length, parts,
        detail: items.length ? parts.map(part => types[part.key] + ' ' + part.count + '건').join(' · ') : '확인 자료 없음' };
    }));
  }

  function byPolicy(records, issueList) {
    return policies.map(policy => {
      const items = records.filter(item => policy.match.test(item.keywords.join(' ')));
      const issueIds = new Set(items.flatMap(item => item.issues));
      return { ...policy, count: items.length, issues: issueList.filter(issue => issueIds.has(issue.id)) };
    }).sort((left, right) => right.count - left.count);
  }

  function drawPolicy(root, records, issues, mapLink) {
    const rows = byPolicy(records, issues);
    bars(root, rows.map(row => ({ ...row, detail: mapLink ? row.question : undefined })));
    if (!mapLink) return;
    [...root.children].forEach((line, index) => {
      const sources = rows[index].issues;
      if (!sources.length) return;
      const links = el('div', undefined, 'policy-links');
      for (const issue of sources) {
        const anchor = el('a', issue.title, 'issue-chip');
        const target = new URL(mapLink);
        target.searchParams.set('issue', issue.id);
        target.hash = 'business-evidence';
        anchor.href = target.href;
        links.append(anchor);
      }
      line.append(links);
    });
  }

  function forKeyword(sample, keyword) {
    if (!keyword || !sample) return sample;
    const entry = sample.tags?.find(([tag]) => tag === keyword);
    if (!entry) return null;
    const [, count, breakdown, score] = entry;
    const tones = breakdown || { positive: 0, negative: 0, neutral: count };
    return { count, tags: [entry], tones,
      scoreTotal: Number.isFinite(score) ? score : 100 * (tones.positive - tones.negative) };
  }

  function sourceName(url) {
    const publishers = {
      'uijeongbusim.com': '의정부 생활 가이드',
      'platform-refine.tistory.com': '의정붜 시민 블로그',
      'maily.so': '의정부사람들 공개 뉴스레터',
      'ujbywca.or.kr': '의정부YWCA',
      'ujbpost.com': '의정부포스트',
      'hbnews.kr': '한북신문',
      'goeujb.kr': '경기도의정부교육지원청',
      'ui4u.go.kr': '의정부시청',
      'ujbcl.go.kr': '의정부시의회',
      'news.google.com': '공개 뉴스 RSS',
    };
    try {
      const host = new URL(url).hostname.replace(/^www\./, '');
      return publishers[host] || host;
    } catch {
      return '';
    }
  }

  function toneText(item, label) {
    if (!Number.isFinite(item.score)) return label;
    return label + ' ' + (item.score > 0 ? '+' : item.score < 0 ? '−' : '') + Math.abs(item.score) + '점';
  }

  function spatial(districts, records, social, keyword) {
    const areas = new Map(districts.map(district => [district.id, {
      population: district.population, direct: 0, multiple: 0, city: 0, count: 0, displayCount: 0,
      positive: 0, negative: 0, neutral: 0, scoreTotal: 0,
    }]));
    const totals = { direct: 0, multiple: 0, city: 0, count: 0 };
    const population = districts.reduce((sum, district) => sum + district.population, 0);
    function add(sample, ids, level) {
      const targets = [...new Set(ids)].filter(id => areas.has(id));
      const applied = targets.length ? level : 'city';
      totals[applied] += sample.count;
      totals.count += sample.count;
      const recipients = targets.length ? targets : [...areas.keys()];
      for (const id of recipients) {
        const area = areas.get(id);
        const weight = targets.length ? 1 / targets.length : population ? area.population / population : 1 / areas.size;
        const part = sample.count * weight;
        area[applied] += part;
        area.count += part;
        for (const tone of ['positive', 'negative', 'neutral']) area[tone] += (sample.tones[tone] || 0) * weight;
        area.scoreTotal += (sample.scoreTotal ?? 60 * (sample.tones.positive - sample.tones.negative)) * weight;
      }
    }
    for (const item of records) {
      const direct = item.districts?.length === 1;
      const ids = item.districts?.length ? item.districts : item.candidates || [];
      const tone = item.tone || 'neutral';
      const value = Number.isFinite(item.score) ? item.score : (tone === 'positive' ? 60 : tone === 'negative' ? -60 : 0);
      add({ count: 1, tones: { [tone]: 1 }, scoreTotal: value }, ids, direct ? 'direct' : 'multiple');
    }
    for (const group of social) {
      const sample = keyword ? (Array.isArray(group.tags) ? forKeyword(group, keyword) : group.tags?.[keyword]) : group;
      if (sample) add(sample, group.districts || [], group.level || 'city');
    }
    // Allocate display rounding without changing the citywide total.
    const units = [...areas.values()].map(area => {
      const exact = area.count * 10;
      const base = Math.floor(exact + 1e-8);
      return { area, base, remainder: exact - base };
    }).sort((a, b) => b.remainder - a.remainder);
    const extra = Math.round(totals.count * 10) - units.reduce((sum, value) => sum + value.base, 0);
    units.forEach(({ area, base }, index) => { area.displayCount = (base + Number(index < extra)) / 10; });
    return { areas, totals };
  }

  function dailyPublic(root, records, from, to) {
    const groups = new Map();
    for (const item of records) groups.set(item.date, (groups.get(item.date) || 0) + 1);
    const rows = [];
    for (let date = Date.parse(from); date <= Date.parse(to); date += 86400_000) {
      const key = new Date(date).toISOString().slice(0, 10);
      rows.push({ label: key.slice(5).replace('-', '/'), count: groups.get(key) || 0 });
    }
    bars(root, rows);
  }

  const socialSources = [
    ['newsletter', '지역 뉴스레터', '의정부사람들과 운영자가 집계를 허용한 공개 피드', [['approved', '공개 RSS·Atom']]],
    ['community', '지역단체 활동 소식', '의정부YWCA 공개 게시판과 지역단체 제공 피드', [['crawl', '공개 게시판'], ['approved', '공개 RSS·Atom']]],
    ['instagram', '인스타그램', '의정부 지역명·해시태그로 찾은 공개 게시물·릴스', [['web', '공개 검색']]],
    ['facebook', '페이스북', '교통·주차·돌봄·공원 등 의정부 생활 관련 공개 게시물', [['web', '공개 검색']]],
  ];
  const surveyClock = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' });
  const surveyCount = new Intl.NumberFormat('ko-KR');
  const methodLabels = {
    collected: '수집 자료 확인', no_results: '확인된 게시물 없음', no_eligible_results: '집계에 해당하는 게시물 없음',
    public_index_pending: '검증된 검색 자료 대기', public_index_unavailable: '공개 원문 또는 게시일 확인 제한', approved_access_required: '승인 연동 필요',
    authentication_failed: '인증 오류', access_denied: '접근 제한', rate_limited: '요청 제한', cooldown: '재시도 대기',
  };

  function renderSocialSources(snapshot) {
    const root = document.getElementById('social-source-grid');
    if (!root) return;
    root.replaceChildren(...socialSources.map(([kind, label, scope, routes]) => {
      const source = snapshot?.statuses?.[kind];
      const sample = snapshot?.social?.all?.[kind];
      const card = el('article', undefined, 'social-source-card');
      const header = el('div', undefined, 'social-source-card-head');
      const state = {
        checked: ['수집 확인', 'success'], below_threshold: ['표본 부족', 'empty'],
        empty: ['확인된 표본 없음', 'empty'], restricted: ['접근 제한', 'restricted'],
        error: ['수집 오류', 'error'], unavailable: ['수집 오류', 'error'],
      }[source?.state] || ['점검 대기', 'waiting'];
      header.append(el('h3', label), el('span', state[0], 'source-status ' + state[1]));
      card.append(header, el('p', scope, 'social-source-scope'));
      const methods = el('dl', undefined, 'social-source-methods');
      for (const [mode, name] of routes) {
        const attempts = (source?.attempts || []).filter(attempt => attempt.mode === mode);
        const attempt = attempts.find(item => item.reason === 'collected') ||
          attempts.find(item => ['no_results', 'no_eligible_results'].includes(item.reason)) || attempts[0];
        const outcome = attempt ? methodLabels[attempt.reason] || '응답 확인 필요' : '이번 점검에 기록 없음';
        methods.append(el('dt', name), el('dd', outcome));
      }
      card.append(methods);
      if (sample?.count >= 3 && sample.tones) {
        const { positive, neutral, negative } = sample.tones;
        const score = Math.max(-100, Math.min(100, Math.round((sample.scoreTotal ?? 100 * (positive - negative)) / sample.count)));
        const value = (score > 0 ? '+' : '') + score + '점';
        card.append(el('strong', surveyCount.format(sample.count) + '건 · 평균 감성 ' + value, 'social-source-count'));
        const scale = el('div', undefined, 'sentiment-range');
        scale.setAttribute('aria-hidden', 'true');
        const marker = el('i');
        marker.style.left = (score + 100) / 2 + '%';
        scale.append(marker);
        const ticks = el('div', undefined, 'sentiment-labels');
        ticks.append(el('span', '부정 −100'), el('span', '중립 0'), el('span', '긍정 +100'));
        const tones = el('div', undefined, 'tone-split');
        for (const [kind, name, count] of [['positive', '긍정', positive], ['neutral', '중립', neutral], ['negative', '부정', negative]]) {
          tones.append(el('span', name + ' ' + surveyCount.format(count) + '건', 'badge ' + kind));
        }
        card.append(scale, ticks, tones);
        if (sample.tags?.length) {
          const tags = el('div', undefined, 'social-tags');
          for (const [tag, count] of sample.tags.slice(0, 3)) {
            tags.append(el('span', tag + ' ' + surveyCount.format(count) + '건', 'badge'));
          }
          card.append(tags);
        }
      } else {
        card.append(el('strong', '공개 집계 없음', 'social-source-count'));
      }
      const time = Date.parse(source?.checkedAt);
      if (Number.isFinite(time)) card.append(el('small', '마지막 점검 ' + surveyClock.format(time) + ' KST', 'source-note'));
      return card;
    }));
  }

  return { bars, months, drawPolicy, monthlyPublic, dailyPublic, forKeyword, sourceName, toneText, spatial, renderSocialSources };
})();
