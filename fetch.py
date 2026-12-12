"""ブラウザから直接読めない配信元の見出しを集めて site/data/*.json にする。"""
import json
import os
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "site", "data")
SITE_URL = os.environ.get("SITE_URL", "")     # 失敗した分は公開中の前回分を引き継ぐ
PREFS = ("北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 "
         "石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 "
         "岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県").split()


def google(query):
    return "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": query, "hl": "ja", "gl": "JP", "ceid": "JP:ja"})


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; feed-reader)"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return r.read()


def local(tag):
    return tag.rsplit("}", 1)[-1]


def parse(data, default_source):
    items, seen = [], set()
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
        if not title or not link.startswith(("http://", "https://")) or title in seen:
            continue
        seen.add(title)
        raw = v.get("pubDate") or v.get("date") or v.get("updated") or ""
        try:
            when = parsedate_to_datetime(raw)
        except (ValueError, TypeError):
            try:
                when = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            except ValueError:
                when = None
        if when and not when.tzinfo:
            when = when.replace(tzinfo=timezone.utc)
        items.append({"t": title, "u": link, "s": source, "d": when.astimezone(timezone.utc).isoformat() if when else ""})
    items.sort(key=lambda x: x["d"], reverse=True)
    return items[:80]


def main():
    os.makedirs(OUT, exist_ok=True)
    feeds = [("it", "https://rss.itmedia.co.jp/rss/2.0/itmedia_all.xml", "ITmedia"),
             ("ai", google("生成AI OR 人工知能 OR ChatGPT when:3d"), "Googleニュース")]
    feeds += [(f"area{i}", google(f"{p} when:7d"), "Googleニュース") for i, p in enumerate(PREFS, 1)]
    nhk = "https://news.web.nhk/n-data/conf/na/rss/cat{}.xml"
    feeds += [(k, nhk.format(n), "NHK") for k, n in
              (("main", 0), ("society", 1), ("life", 2), ("science", 3), ("politics", 4), ("economy", 5), ("world", 6))]
    def one(feed):
        name, url, source = feed
        began = time.monotonic()
        try:
            try:
                data = get(url)
            except Exception:
                time.sleep(2)
                data = get(url)
            items = parse(data, source)
            if not items:
                raise ValueError("0件")
            body = json.dumps({"updated": datetime.now(timezone.utc).isoformat(), "items": items}, ensure_ascii=False).encode("utf-8")
            state = "ok"
        except Exception as e:
            print(f"{name}: 失敗 {type(e).__name__} {time.monotonic() - began:.0f}秒", flush=True)
            try:
                body = get(SITE_URL.rstrip("/") + f"/data/{name}.json")
                json.loads(body)
                state = "kept"
            except Exception:
                return "failed"
        with open(os.path.join(OUT, name + ".json"), "wb") as f:
            f.write(body)
        return state

    with ThreadPoolExecutor(max_workers=6) as pool:
        states = list(pool.map(one, feeds))
    ok, kept, failed = (states.count(s) for s in ("ok", "kept", "failed"))

    print(f"取得{ok} 前回分{kept} なし{failed}")
    if ok == 0:
        raise SystemExit("すべて失敗")


if __name__ == "__main__":
    main()
