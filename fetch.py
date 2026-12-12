"""配信元の見出しを集めて site/data/*.json にする。画像は保存せず、小さい版の場所だけを書く。"""
import json
import os
import re
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "site", "data")
SITE_URL = os.environ.get("SITE_URL", "")     # 公開中の前回分(画像の場所の引き継ぎと、失敗時の代わり)
IMAGE_BUDGET = 240                            # 記事の画像を調べる時間の上限(秒)。残りは次の回
KEEP_DAYS, KEEP_ITEMS = 7, 300                # 前回までの見出しもためて出す(1分野の上限)
PREFS = ("北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 "
         "石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 "
         "岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県").split()


def google(query, days):
    return "https://news.google.com/rss/search?" + urllib.parse.urlencode(
        {"q": f"{query} when:{days}d", "hl": "ja", "gl": "JP", "ceid": "JP:ja"})


def google_top(topic=""):
    path = f"/headlines/section/topic/{topic}" if topic else ""
    return f"https://news.google.com/rss{path}?hl=ja&gl=JP&ceid=JP:ja"


def bing(query):
    return "https://www.bing.com/news/search?" + urllib.parse.urlencode(
        {"q": query, "format": "rss", "setlang": "ja", "mkt": "ja-JP", "cc": "JP"})


def get(url, limit=None):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; feed-reader)"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return r.read(limit)


def small_image(url):
    """配信元ごとの小さい版にする。https でないものは使わない。"""
    if url.startswith("http://www.bing.com/"):
        url = "https://" + url[7:]
    if not url.startswith("https://"):
        return ""
    if url.startswith("https://www.bing.com/th?"):
        return url + "&w=160&h=160&c=14"
    if url.startswith("https://imgu.web.nhk/"):
        return re.sub(r"_l\.jpg$", "_s.jpg", url)
    if "itmedia.co.jp/" in url and "/ogp/" in url:
        return re.sub(r"/2048$", "/300", url)
    return url


def local(tag):
    return tag.rsplit("}", 1)[-1].lower()


def parse(data, default_source):
    items = []
    for node in ET.fromstring(data).iter():
        if local(node.tag) not in ("item", "entry"):
            continue
        v = {}
        for c in node:
            k = local(c.tag)
            v[k] = (c.text or "").strip() or (c.get("href", "") if k == "link" else "")
        title, link = v.get("title", ""), v.get("link", "")
        source = v.get("source") or default_source
        if title.endswith(" - " + source):
            title = title[: -len(source) - 3]
        if "bing.com/news/apiclick" in link:            # 中継をやめて元記事の場所にする
            link = urllib.parse.parse_qs(urllib.parse.urlsplit(link).query).get("url", [link])[0]
        if not title or not link.startswith(("http://", "https://")):
            continue
        raw = v.get("pubdate") or v.get("date") or v.get("updated") or ""
        try:
            when = parsedate_to_datetime(raw)
        except (ValueError, TypeError):
            try:
                when = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            except ValueError:
                when = None
        if when and not when.tzinfo:
            when = when.replace(tzinfo=timezone.utc)
        item = {"t": title, "u": link, "s": source, "d": when.astimezone(timezone.utc).isoformat() if when else ""}
        if v.get("image"):
            item["i"] = small_image(v["image"])
        items.append(item)
    return items


def previous(name):
    try:
        data = json.loads(get(SITE_URL.rstrip("/") + f"/data/{name}.json"))
        return data if data.get("items") else None
    except Exception:
        return None


def collect(feed):
    """1分野分。配信元のどれかが取れれば成功。"""
    name, sources = feed
    items, seen = [], set()
    for url, source in sources:
        began = time.monotonic()
        try:
            try:
                data = get(url)
            except Exception:
                time.sleep(2)
                data = get(url)
            found = parse(data, source)
        except Exception as e:
            print(f"{name} {source}: 失敗 {type(e).__name__} {time.monotonic() - began:.0f}秒", flush=True)
            continue
        for it in found:
            if it["t"] not in seen:
                seen.add(it["t"])
                items.append(it)
    old = previous(name)
    return name, merge(items, old), old


def merge(new, old):
    """今回の分に前回までの分を足す。調べ済みの画像は引き継ぎ、古すぎる分は落とす。"""
    images = {o["u"]: o["i"] for o in old["items"] if o.get("i")} if old else {}
    limit = (datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)).isoformat()
    out, titles, links = [], set(), set()
    past = [o for o in (old["items"] if old else []) if o.get("d")]
    for it in new + past:
        if it.get("d") and it["d"] < limit:          # 検索の結果には何か月も前の記事が混じる
            continue
        if it["t"] in titles or it["u"] in links:
            continue
        titles.add(it["t"])
        links.add(it["u"])
        if not it.get("i") and it["u"] in images:
            it["i"] = images[it["u"]]
        out.append(it)
    out.sort(key=lambda x: x["d"], reverse=True)
    return out[:KEEP_ITEMS] if new else []


def add_images(results):
    """画像が配信の中に無いNHKとITmediaは、記事の og:image を調べる。前回調べた分は引き継ぐ。"""
    targets = {}
    for items in results.values():
        for it in items:
            if it["s"] in ("NHK", "ITmedia") and not it.get("i"):
                targets.setdefault(it["u"], []).append(it)
    deadline = time.monotonic() + IMAGE_BUDGET

    def one(url):
        if time.monotonic() > deadline:
            return
        try:
            html = get(url, 200_000).decode("utf-8", "ignore")
            m = re.search(r'<meta[^>]+property="og:image"[^>]+content="([^"]+)"', html)
        except Exception:
            return
        if m:
            image = small_image(m.group(1).replace("&amp;", "&"))
            for it in targets[url]:
                it["i"] = image

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(one, list(targets)))
    print(f"画像を調べた記事 {len(targets)}", flush=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    nhk = "https://news.web.nhk/n-data/conf/na/rss/cat{}.xml"
    feeds = [(k, [(nhk.format(n), "NHK")]) for k, n in
             (("main", 0), ("society", 1), ("life", 2), ("science", 3), ("politics", 4), ("economy", 5), ("world", 6))]
    feeds.append(("it", [("https://rss.itmedia.co.jp/rss/2.0/itmedia_all.xml", "ITmedia")]))
    feeds.append(("ai", [("https://rss.itmedia.co.jp/rss/2.0/aiplus.xml", "ITmedia"),
                         (bing("生成AI"), "Bingニュース"), (bing("人工知能"), "Bingニュース"), (bing("ChatGPT"), "Bingニュース")]))
    feeds += [(f"area{i}", [(bing(p), "Bingニュース"), (google(p, 7), "Googleニュース")]) for i, p in enumerate(PREFS, 1)]

    more = {                                     # 件数を増やすための追加の配信元
        "main": [(google_top(), "Googleニュース"), ("https://news.yahoo.co.jp/rss/topics/top-picks.xml", "Yahoo!ニュース"),
                 (bing("速報"), "Bingニュース")],
        "society": [(google_top("NATION"), "Googleニュース"), (bing("事件 事故"), "Bingニュース")],
        "politics": [(google("政治 OR 国会 OR 政府", 3), "Googleニュース"), (bing("政治"), "Bingニュース")],
        "economy": [(google_top("BUSINESS"), "Googleニュース"), (bing("経済"), "Bingニュース")],
        "world": [(google_top("WORLD"), "Googleニュース"), (bing("国際"), "Bingニュース")],
        "it": [(google_top("TECHNOLOGY"), "Googleニュース"), (bing("IT テクノロジー"), "Bingニュース")],
        "science": [(google_top("SCIENCE"), "Googleニュース"), (bing("科学 研究"), "Bingニュース")],
        "life": [(google_top("HEALTH"), "Googleニュース"), (bing("暮らし 生活"), "Bingニュース")],
        "ai": [(google("生成AI OR 人工知能", 3), "Googleニュース")],
    }
    feeds = [(name, sources + more.get(name, [])) for name, sources in feeds]

    with ThreadPoolExecutor(max_workers=6) as pool:
        collected = list(pool.map(collect, feeds))
    results = {name: items for name, items, _ in collected}
    olds = {name: old for name, _, old in collected}
    add_images(results)

    ok = kept = failed = 0
    now = datetime.now(timezone.utc).isoformat()
    for name, items in results.items():
        if items:
            body = {"updated": now, "items": items}
            ok += 1
        else:
            body = olds[name]
            if not body:
                failed += 1
                continue
            kept += 1
        with open(os.path.join(OUT, name + ".json"), "w", encoding="utf-8") as f:
            json.dump(body, f, ensure_ascii=False)
    with_image = sum(1 for items in results.values() for it in items if it.get("i"))
    print(f"取得{ok} 前回分{kept} なし{failed} 画像あり{with_image}/{sum(map(len, results.values()))}")
    if ok == 0:
        raise SystemExit("すべて失敗")


if __name__ == "__main__":
    main()
