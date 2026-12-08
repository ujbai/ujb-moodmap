#!/usr/bin/env python3
"""Collect public Uijeongbu sources and publish the map's JSON files."""
import argparse
import hashlib
import json
import re
import socket
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen
from urllib.robotparser import RobotFileParser
from xml.etree import ElementTree

KST = timezone(timedelta(hours=9))
BOT = "UijeongbuMoodmap"
CITY = "https://www.ui4u.go.kr"
RSS = CITY + "/portal/rssservice/RssServiceDetail.do?rssId=1000000000000000000"
NOTICE = CITY + "/portal/saeol/gosiList.do?mId=0301040000&seCode=01"
COUNCIL = "https://www.ujbcl.go.kr"
REGION = re.compile(r"의정부|민락|장암동|신곡[12]?동|가능동|녹양동|호원[12]?동|고산동|자금동|송산[123]?동|흥선동")
PRIVATE = re.compile(r"공시\s*송달|주민\s*등록|민방위.*과태료|체납|행정처분|합격자|선발\s*결과|위촉\s*대상|개인정보|(?:01[016789])[- .]?\d{3,4}[- .]?\d{4}|\d{6}[- ]?[1-4]\d{6}")
TOPICS = {
    "교통 정체": r"정체|혼잡|출퇴근|교통체증",
    "버스": r"버스|노선|배차|정류장",
    "도로": r"도로|차로|굴착|교차로",
    "주차": r"주차|민락TG",
    "공원·산책": r"공원|산책|민락천|쉼터",
    "복지": r"복지|돌봄|어르신|경로당",
    "교육": r"학교|학생|교육|통학|도서관",
    "지역 상권": r"상권|상인|소상공인|전통시장",
    "축제·문화": r"축제|문화|공연|전시",
    "환경": r"환경|쓰레기|미세먼지|소음|악취",
    "안전": r"안전|위험|재난|침수|화재",
    "생활 편의": r"민원|편의|청소|시설",
    "지역 공동체": r"자원봉사|주민자치|통장|마을",
}
ISSUES = {
    "east-road": r"민락.{0,12}고산|민락\s*TG",
    "west-bus": r"1108번|서울\s*106번",
    "school-bus": r"통학\s*버스",
    "river-walk": r"민락천",
    "festival": r"민락\s*맥주\s*축제",
    "gosan-culture": r"고산.{0,10}(?:문화|어울림|주민자치)",
    "singok-care": r"신곡1동.{0,12}(?:어르신|경로당|돌봄)",
    "complex-parking": r"복합문화융합단지.{0,22}주차장",
}
VOICE = {
    "instagram": "인스타그램", "blog": "블로그", "facebook": "페이스북",
    "newsletter": "지역 뉴스레터", "community": "지역단체 활동 소식",
    "cafe": "맘카페·지역 카페", "daangn": "당근 공개 커뮤니티",
    "cityVoice": "시청 자유게시판", "councilVoice": "시의회 자유게시판",
    "councilPetition": "의회에 바란다 · 공개 글",
}
NAMES = {
    "official": "의정부시 공지·보도", "cityNotice": "의정부시청 고시·공고",
    "council": "의정부시의회 소식", "agency": "경기도·교육기관 소식",
    "youtube": "시 공식 유튜브", "cityBlog": "시 공식 블로그", "press": "지역 언론",
    **VOICE,
}
PAGES = {
    "homepage": CITY + "/portal/main.do",
    "population": CITY + "/portal/bbs/list.do?mId=0108040200&ptIdx=1626",
    "councilHome": "https://www.ujbcl.go.kr/",
}


def news(query):
    return "https://news.google.com/rss/search?" + urlencode(
        {"q": query + " when:30d", "hl": "ko", "gl": "KR", "ceid": "KR:ko"}
    )


SOURCES = {
    "official": [("direct", RSS + i) for i in ("1", "3", "4")],
    "cityNotice": [("board", NOTICE)],
    "press": [("direct", RSS + "5"), ("direct", "https://ujbpost.com/feed/"),
              ("index", news("의정부시 OR 민락동 OR 고산동"))],
    "council": [("board", COUNCIL + "/svc/bbs/BoardList.do?bbsMnuCd=MNU002300000409")],
    "councilVoice": [("board", COUNCIL + "/svc/ctz/FreeBbsList.do?bbsMnuCd=MNU001300000482")],
    "councilPetition": [("board", COUNCIL + "/svc/ctz/MinwonList.do?bbsMnuCd=MNU001300000483")],
    "blog": [("approved", "https://platform-refine.tistory.com/rss")],
    "newsletter": [("approved", "https://maily.so/hiujb/feed")],
    "agency": [("index", news("의정부 경기도 OR 의정부교육지원청"))],
    "youtube": [("direct", "https://www.youtube.com/feeds/videos.xml?channel_id=UCKnSSd_nGpDKDV3VAabDXlg")],
}


class SourceError(Exception):
    def __init__(self, reason):
        self.reason = reason


def load(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else default


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    temporary.replace(path)


def get(url, maximum=2000000):
    req = Request(url, headers={"User-Agent": BOT, "Accept": "*/*"})
    with urlopen(req, timeout=12) as response:
        if urlsplit(response.url).scheme != "https":
            raise SourceError("access_denied")
        data = response.read(maximum + 1)
        if len(data) > maximum:
            raise SourceError("response_format")
        return data


def permission(url):
    parsed = urlsplit(url)
    robots_url = urlunsplit((parsed.scheme, parsed.netloc, "/robots.txt", "", ""))
    parser = RobotFileParser()
    try:
        parser.parse(get(robots_url, 200000).decode("utf-8", "replace").splitlines())
    except HTTPError as error:
        if error.code in (404, 410):
            return
        raise SourceError("robots_unavailable") from error
    except (URLError, OSError) as error:
        raise SourceError("robots_unavailable") from error
    if not parser.can_fetch(BOT, url):
        raise SourceError("robots_disallowed")


def clean(text):
    return " ".join(re.sub(r"<[^>]+>", "", unescape(text or "")).split())


def parse_time(text):
    try:
        result = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        try:
            result = parsedate_to_datetime(text)
        except (ValueError, TypeError):
            return None
    return result if result.tzinfo else result.replace(tzinfo=KST)


def xml_rows(data):
    root = ElementTree.fromstring(data)
    tag = lambda element: element.tag.rsplit("}", 1)[-1].lower()
    if tag(root) not in {"rss", "feed", "rdf"}:
        raise SourceError("response_format")
    for entry in root.iter():
        if tag(entry) not in {"item", "entry"}:
            continue
        values = {tag(child): clean("".join(child.itertext())) for child in entry}
        links = [child.get("href") or (child.text or "").strip()
                 for child in entry if tag(child) == "link" and child.get("rel", "alternate") == "alternate"]
        stamp = parse_time(values.get("pubdate") or values.get("published") or values.get("date") or "")
        if stamp and links:
            yield values.get("title", ""), links[0], stamp, values.get("source", ""), None


class Table(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.row = None
        self.cell = None
        self.links = {}
        self.metadata = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "tr":
            self.row = []
            self.links = {}
            self.locked = False
        if tag == "td" and self.row is not None:
            self.cell = []
        if self.cell is not None and tag == "a":
            self.links[len(self.row)] = attributes.get("href", "")
        if self.cell is not None and ({"lock", "secret"} & set(attributes.get("class", "").split())
                                      or "비공개" in attributes.get("alt", "")):
            self.locked = True

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag == "td" and self.cell is not None and self.row is not None:
            self.row.append(clean(" ".join(self.cell)))
            self.cell = None
        if tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.metadata.append((self.links, self.locked))
            self.row = None
            self.cell = None


def notice_rows(data):
    parser = Table()
    parser.feed(data.decode("utf-8", "replace"))
    found = []
    for row in parser.rows:
        if len(row) >= 5 and re.fullmatch(r"\d{4}[-.]\d{2}[-.]\d{2}", row[4]):
            stamp = parse_time(row[4].replace(".", "-"))
            if stamp and "제" in row[1]:
                number = re.sub(r"제\s*(\d{4})\s*-\s*(\d+)\s*호", r"제\1-\2호", row[1])
                found.append((row[2].removesuffix(" 새글"), NOTICE, stamp, NAMES["cityNotice"],
                              {"number": number, "department": row[3], "boardOnly": True}))
    if not found:
        raise SourceError("response_format")
    return found


def council_rows(data, url):
    parser = Table()
    content = data.decode("utf-8", "replace")
    parser.feed(content)
    recognized = False
    records = []
    for row, (links, locked) in zip(parser.rows, parser.metadata):
        if len(row) < 4 or not re.fullmatch(r"\d{4}[-.]\d{2}[-.]\d{2}", row[3]):
            continue
        recognized = True
        path = links.get(1, "")
        if locked or not path.startswith("/svc/") or "비공개" in row[1]:
            continue
        stamp = parse_time(row[3].replace(".", "-"))
        if stamp:
            records.append((row[1], urljoin(url, path), stamp, "", None))
    if not recognized and not re.search(r"등록된 게시물[이이가]|게시물이 없습니다|등록된 글이 없습니다", content):
        raise SourceError("response_format")
    return records


def evaluate_title(title):
    positive = {
        50: r"매우\s*만족|크게\s*개선|적극\s*추천",
        30: r"만족|호응|편리|감사|친절",
        20: r"해결|해소|개선\s*완료|불편\s*없",
    }
    negative = {
        50: r"심각|피해|위험|분노",
        30: r"혼잡|정체|불편|부족|불친절|만족하지\s*않",
        20: r"항의|(?:시정|개선)\s*요청",
    }
    pos_text = re.sub(r"불친절|만족하지\s*않", "", title)
    neg_text = re.sub(r"(?:혼잡|정체|불편)(?:이|은|을)?\s*(?:없|해소|해결)", "", title)
    def points(text, terms):
        result = 0
        for weight, pattern in terms.items():
            if re.search(pattern, text):
                result += weight
                text = re.sub(pattern, "", text)
        return result

    score = max(-100, min(100, points(pos_text, positive) - points(neg_text, negative)))
    return score if abs(score) >= 15 else 0


def normalize(row, feed, mode, context):
    now, earliest, districts = context
    title, url, stamp, source, notice = row
    title = clean(title)
    url = url.replace("http://", "https://", 1) if url.startswith("http://") else url
    parsed = urlsplit(url)
    if (not title or PRIVATE.search(title) or not earliest <= stamp.astimezone(KST).date() <= now.date()
            or stamp > now or parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password):
        return None
    if feed in ("agency", "blog") and not REGION.search(title):
        return None
    if mode == "index" and source and title.endswith(" - " + source):
        title = title.removesuffix(" - " + source)
    day = stamp.astimezone(KST).date().isoformat()
    if notice:
        key = "notice:" + day + ":" + re.sub(r"\s+", "", notice["number"])
    else:
        identity = re.sub(r"[^\w]", "", title).casefold()
        key = hashlib.sha256((feed + ":" + day + ":" + identity).encode()).hexdigest()[:20]
    score = evaluate_title(title) if feed in VOICE or feed == "press" else 0
    tone = "positive" if score > 0 else "negative" if score < 0 else "neutral"
    record = {
        "id": key, "feed": feed, "date": day, "publishedAt": stamp.isoformat(),
        "type": "voice" if feed in VOICE else "press" if feed == "press" else "social" if feed in ("youtube", "cityBlog") else "notice",
        "districts": [d["id"] for d in districts if d["name"] in title],
        "keywords": [word for word, pattern in TOPICS.items() if re.search(pattern, title)],
        "issues": [key for key, pattern in ISSUES.items() if re.search(pattern, title)],
        "tone": tone, "score": score,
        "source": source or NAMES[feed], "channel": NAMES[feed],
        "evidence": {"title": title, "url": url},
    }
    if notice:
        record["notice"] = notice
    return record


def collect(task, context):
    key, index, mode, url = task
    attempt = {"id": key + "-" + str(index), "mode": mode}
    records = []
    try:
        if mode in ("board", "direct", "approved", "index"):
            permission(url)
        data = get(url)
        if mode != "page":
            if mode == "board":
                rows = notice_rows(data) if key == "cityNotice" else council_rows(data, url)
            else:
                rows = xml_rows(data)
            records = [record for row in rows if (record := normalize(row, key, mode, context))]
        attempt.update(state="reachable" if mode == "page" else "checked" if records else "empty",
                       reason="collected" if records or mode == "page" else "no_eligible_results")
    except HTTPError as error:
        reason = {401: "access_denied", 403: "access_denied", 429: "rate_limited"}.get(error.code, "http_error")
        attempt.update(state="restricted" if error.code in (401, 403, 429) else "error",
                       reason=reason, httpStatus=error.code)
    except SourceError as error:
        attempt.update(state="restricted" if error.reason in ("robots_disallowed", "access_denied") else "error",
                       reason=error.reason)
    except (TimeoutError, socket.timeout):
        attempt.update(state="error", reason="timeout")
    except (URLError, OSError):
        attempt.update(state="error", reason="network_error")
    except (ElementTree.ParseError, ValueError):
        attempt.update(state="error", reason="response_format")
    return key, attempt, records


def sample(items):
    counters = defaultdict(Counter)
    scores = Counter()
    tones = {"positive": 0, "negative": 0, "neutral": 0}
    for item in items:
        tones[item["tone"]] += 1
        for word in item["keywords"]:
            counters[word][item["tone"]] += 1
            scores[word] += item["score"]
    breakdown = lambda counter: {tone: counter[tone] for tone in tones}
    tags = sorted(([word, counter.total(), breakdown(counter), scores[word]] for word, counter in counters.items()
                   if counter.total() >= 3), key=lambda tag: (-tag[1], tag[0]))
    return {"count": len(items), "tones": tones, "scoreTotal": sum(i["score"] for i in items),
            "tags": tags}


def social_groups(records, districts):
    groups = defaultdict(list)
    for record in records:
        for area in ["all", *record["districts"]]:
            groups[(area, record["feed"])].append(record)
    result = {area: {} for area in ["all", *(d["id"] for d in districts)]}
    for (area, feed), items in groups.items():
        if len(items) >= 3:
            result[area][feed] = sample(items)
    return result


def alert_groups(items, observed, today):
    recent, previous = Counter(), Counter()
    eligible = set()
    for feed, days in observed.items():
        week = {(today - date.fromisoformat(day)).days for day in days}
        if sum(0 <= n <= 6 for n in week) >= 3 and sum(7 <= n <= 13 for n in week) >= 3:
            eligible.add(feed)
    for item in items:
        age = (today - date.fromisoformat(item["date"])).days
        if item["feed"] in eligible and item["tone"] == "negative" and 0 <= age <= 13:
            counter = recent if age <= 6 else previous
            counter.update((area, topic) for area in item["districts"] for topic in item["keywords"])
    alerts = []
    for (area, topic), count in recent.most_common():
        before = previous[area, topic]
        if count >= 3 and count - before >= 2 and count >= 2 * before:
            alerts.append({"id": area, "topic": topic, "current": count, "previous": before if before >= 3 else None,
                           "check": f"{topic} 관련 현장과 공개 민원 동향을 확인합니다.",
                           "coordinate": "소관 부서와 발생 원인 및 조치 일정을 확인합니다.",
                           "notice": "접수된 의견을 검토하고 확인된 조치 내용을 안내하겠습니다."})
    success = max((min(3, sum(0 <= (today - date.fromisoformat(day)).days <= 6 for day in days))
                   + min(3, sum(7 <= (today - date.fromisoformat(day)).days <= 13 for day in days))
                   for days in observed.values()), default=0)
    return alerts, success


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("--source-config", type=Path, default=Path(__file__).with_name("civic-feeds.json"))
    args = cli.parse_args()
    now = datetime.now(KST).replace(microsecond=0)
    today = now.date()
    day = today.isoformat()
    earliest = today - timedelta(days=29)
    data = load(Path(__file__).resolve().parents[1] / "data.json", {})
    old = load(args.output / "live.json", {})
    index = load(args.output / "history/index.json", {"dates": []})
    districts = data["districts"]
    extra = load(args.source_config, {})
    tasks = []
    sources = {}
    for key in NAMES:
        approved = [("approved", url) for url in extra.get(key, []) if urlsplit(url).scheme == "https"]
        sources[key] = [*SOURCES.get(key, []), *approved]
        tasks.extend((key, i, mode, url) for i, (mode, url) in enumerate(sources[key], 1))
    tasks.extend((key, 1, "page", url) for key, url in PAGES.items())
    results = defaultdict(list)
    with ThreadPoolExecutor(max_workers=6) as executor:
        for key, attempt, records in executor.map(lambda task: collect(task, (now, earliest, districts)), tasks):
            results[key].append((attempt, records))
    checked_at = now.isoformat()
    statuses, pages = {}, {}
    previous_public = {record["id"]: record for record in old.get("news", []) if record["date"] >= earliest.isoformat()}
    public = previous_public.copy()
    initial_ids = {r["id"] for r in data["records"]}
    voice_new = {}
    observations = {}
    for key in [*NAMES, *PAGES]:
        entries = results[key]
        attempts = [attempt for attempt, _ in entries]
        records = {r["id"]: r for _, rows in entries for r in rows}
        states = {a["state"] for a in attempts}
        state = next((s for s in ("reachable", "checked", "empty", "restricted", "error") if s in states), "unconfigured")
        if key in VOICE:
            voice_new.update(records)
            if state in ("checked", "empty"):
                observations[key] = True
            if state == "checked" and len(records) < 3:
                state = "below_threshold"
        if key in NAMES and key not in VOICE:
            public.update(records)
        prior = old.get("pages" if key in PAGES else "statuses", {}).get(key, {})
        status = {"state": state, "checkedAt": checked_at if entries else None,
                  "updatedAt": checked_at if state in ("reachable", "checked", "empty", "below_threshold") else prior.get("updatedAt"),
                  "attemptedModes": list(dict.fromkeys(a["mode"] for a in attempts)), "attempts": attempts}
        (pages if key in PAGES else statuses)[key] = status

    # Keep only channel/day/topic histograms from citizen feeds
    # with no post IDs, URLs, titles, authors, or text in the public branch.
    daily_social = {}
    observations_by_feed = defaultdict(set)
    for old_day in index["dates"]:
        if old_day >= earliest.isoformat():
            frame = load(args.output / "history" / (old_day + ".json"), {})
            for key in frame.get("observedVoice", []):
                observations_by_feed[key].add(old_day)
            for date_key, group in frame.get("dailySocial", {}).items():
                if date_key >= earliest.isoformat():
                    daily_social[date_key] = group
    for key in observations:
        observations_by_feed[key].add(day)
    by_day = defaultdict(list)
    for item in voice_new.values():
        by_day[item["date"]].append(item)
    for date_key, items in by_day.items():
        for area, channels in social_groups(items, districts).items():
            if channels:
                daily_social.setdefault(date_key, {}).setdefault(area, {}).update(channels)
    socials = social_groups(list(voice_new.values()), districts)
    spatial = defaultdict(list)
    for item in voice_new.values():
        spatial[(item["feed"], tuple(item["districts"]))].append(item)
    spatial_samples = []
    for (_, areas), items in spatial.items():
        if len(items) >= 3:
            spatial_samples.append({**sample(items), "districts": list(areas),
                                    "level": "direct" if len(areas) == 1 else "multiple" if areas else "city"})
    alerts, success = alert_groups(list(voice_new.values()), observations_by_feed, today)
    new = len(public.keys() - previous_public.keys() - initial_ids)
    snapshot = {
        "version": 1, "checkedAt": checked_at, "intervalMinutes": 60,
        "dataChangedAt": checked_at if new else old.get("dataChangedAt"),
        "statuses": statuses, "pages": pages,
        "news": sorted(public.values(), key=lambda r: (r["date"], r["id"]), reverse=True),
        "social": socials, "spatialSocial": spatial_samples, "dailySocial": daily_social, "alerts": alerts,
        "observedVoice": sorted(observations), "citizenCoverage": {"successfulDays": success},
        "changes": {"newPublicRecords": new},
    }
    dates = sorted(set(index["dates"]) | {day})
    save(args.output / "history" / (day + ".json"), snapshot)
    save(args.output / "history/index.json", {"dates": dates})
    save(args.output / "live.json", snapshot)


if __name__ == "__main__":
    main()
