"""Matndagi [teg]lar: emotsiya, ijro uslubi, tovushlar va pauzalar.

OmniVoice modeli emotsiyani matndan emas, namuna (reference) yozuvdan oladi. Shuning uchun:
- emotsiya / ijro teglari matnni bo'laklarga ajratadi; har bo'lak o'z kayfiyati bilan alohida yaratiladi
  (ovozning shu kayfiyatdagi yozuvi bo'lsa — haqiqiy emotsiya, bo'lmasa — tezlik/ohang/balandlik bilan taqlid);
- tovush teglari modelning o'zi biladigan maxsus tokenlarga aylantiriladi ([laughter], [sigh] ...);
- pauza teglari haqiqiy jimlik qo'shadi;
- noma'lum teglar matndan olib tashlanadi (model ularni ovoz chiqarib o'qib yubormasin).
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

# Modelning o'zi taniydigan tovush tokenlari (omnivoice._NONVERBAL_PATTERN)
NATIVE = {
    "laughter", "sigh", "confirmation-en", "question-en", "question-ah", "question-oh", "question-ei",
    "question-yi", "surprise-ah", "surprise-oh", "surprise-wa", "surprise-yo", "dissatisfaction-hnn",
}

# Kayfiyatlar: (tezlik koeffitsienti, ohang yarim tonlarda, balandlik, "kuch" — yengil siqish/drayv)
MOODS: dict[str, tuple[float, float, float, float]] = {
    "neutral": (1.00, 0.0, 1.00, 0.0),
    "happy": (1.07, 1.6, 1.06, 0.0),
    "excited": (1.14, 2.6, 1.14, 0.25),
    "playful": (1.08, 2.0, 1.04, 0.0),
    "sad": (0.86, -1.6, 0.84, 0.0),
    "angry": (1.06, 0.8, 1.22, 0.55),
    "serious": (0.95, -0.8, 1.00, 0.0),
    "calm": (0.91, -0.6, 0.90, 0.0),
    "tired": (0.83, -1.4, 0.80, 0.0),
    "weak": (0.88, -0.4, 0.70, 0.0),
    "whisper": (0.95, 0.0, 0.55, 0.0),
    "story": (0.94, 0.4, 1.00, 0.0),
}

# Katalog: (kanonik nom, o'zbekcha yorliq, turi, qiymat, sinonimlar)
#   turi: mood | delivery | sound | pause
#   delivery qiymati: (tezlik koeff., balandlik koeff.)
CATALOG: list[dict] = []


def _add(cat: str, key: str, label: str, kind: str, value, aliases=()):
    CATALOG.append({"category": cat, "key": key, "label": label, "kind": kind, "value": value,
                    "aliases": list(aliases)})


# --- Emotsiya
_add("emotion", "quvnoq", "Quvnoq", "mood", "happy", ["happy", "cheerful", "warm", "xursand"])
_add("emotion", "hayajonli", "Hayajonli", "mood", "excited", ["excited", "energetic", "hayajon"])
_add("emotion", "o'ynoqi", "O'ynoqi", "mood", "playful", ["playful", "curious", "oynoqi"])
_add("emotion", "jahldor", "Jahldor", "mood", "angry", ["angry", "furious", "menacing", "jahl", "g'azab"])
_add("emotion", "g'amgin", "G'amgin", "mood", "sad", ["sad", "upset", "gamgin", "xafa"])
_add("emotion", "jiddiy", "Jiddiy", "mood", "serious", ["serious", "firm"])
_add("emotion", "xotirjam", "Xotirjam", "mood", "calm", ["calm", "clear, calm", "relaxed", "tinch"])
_add("emotion", "charchagan", "Charchagan", "mood", "tired", ["tired", "bored", "sleepy", "drowsy", "zerikkan"])
_add("emotion", "holsiz", "Holsiz", "mood", "weak", ["weak", "kuchsiz"])
_add("emotion", "hikoyachi", "Hikoyachi", "mood", "story", ["narrator", "story", "hikoya"])
_add("emotion", "oddiy", "Oddiy", "mood", "neutral", ["neutral", "normal"])

# --- Ijro
_add("delivery", "shivirlab", "Shivirlab", "mood", "whisper", ["whisper", "whispering", "shivir"])
_add("delivery", "sekin", "Sekin", "delivery", (0.84, 1.0), ["slowly", "slow"])
_add("delivery", "tez", "Tez", "delivery", (1.18, 1.0), ["quickly", "fast", "rushed"])
_add("delivery", "baland", "Baland ovozda", "delivery", (1.02, 1.3), ["loudly", "loud", "shouting", "baqirib"])
_add("delivery", "past", "Past ovozda", "delivery", (0.97, 0.7), ["softly", "quietly", "soft"])

# --- Tovushlar (modelning o'z tokenlari)
_add("sound", "kuladi", "Kuladi", "sound", "laughter", ["laughs", "laughing", "laugh", "chuckling", "chuckles",
                                                       "giggles", "kulgi", "kulib"])
_add("sound", "xo'rsinadi", "Xo'rsinadi", "sound", "sigh", ["sighs", "sighing", "sigh", "xorsinadi", "exhales",
                                                           "sharp exhale"])
_add("sound", "hayron", "Hayron (ah!)", "sound", "surprise-ah", ["gasps", "gasping", "surprised", "surprise"])
_add("sound", "voy", "Voy!", "sound", "surprise-wa", ["wow"])
_add("sound", "oho", "Oho!", "sound", "surprise-oh", ["oh"])
_add("sound", "norozi", "Norozi (hmm)", "sound", "dissatisfaction-hnn", ["scoffs", "scoffing", "hmm", "hmph"])
_add("sound", "savol", "Savol ohangi", "sound", "question-ah", ["question", "asking"])
_add("sound", "tasdiq", "Tasdiq (aha)", "sound", "confirmation-en", ["confirming", "aha"])

# --- Pauzalar
_add("pause", "pauza", "Pauza", "pause", 0.6, ["pause"])
_add("pause", "qisqa pauza", "Qisqa pauza", "pause", 0.3, ["short pause", "beat"])
_add("pause", "uzun pauza", "Uzun pauza", "pause", 1.2, ["long pause"])

CATEGORIES = [
    ("emotion", "Emotsiya"),
    ("delivery", "Ijro"),
    ("sound", "Tovushlar"),
    ("pause", "Pauza"),
]


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.strip().lower().replace("ʻ", "'").replace("ʼ", "'").replace("`", "'").replace("’", "'"))


_INDEX: dict[str, dict] = {}
for _t in CATALOG:
    for _n in [_t["key"], *_t["aliases"]]:
        _INDEX[_norm(_n)] = _t
for _n in NATIVE:
    _INDEX.setdefault(_n, {"category": "sound", "key": _n, "label": _n, "kind": "sound", "value": _n,
                           "aliases": []})

TAG_RE = re.compile(r"\[([^\[\]\n]{1,40})\]")
MAX_SEGMENTS = 60


def lookup(name: str) -> dict | None:
    """Teg nomini katalogdan topadi. "[clear, calm]" kabi vergulli teglarda birinchi tanilgan qism olinadi."""
    n = _norm(name)
    if n in _INDEX:
        return _INDEX[n]
    for part in n.split(","):
        part = part.strip()
        if part in _INDEX:
            return _INDEX[part]
    return None


@dataclass
class Segment:
    text: str = ""
    mood: str = "neutral"
    speed_k: float = 1.0
    gain_k: float = 1.0
    pause_s: float = 0.0  # >0 — bu bo'lak jimlik
    tags: list = field(default_factory=list)


def has_tags(text: str) -> bool:
    return bool(TAG_RE.search(text))


def spoken_text(text: str) -> str:
    """Token hisoblash uchun: teglarsiz matn."""
    return re.sub(r"\s{2,}", " ", TAG_RE.sub(" ", text)).strip()


def parse(text: str, base_mood: str = "neutral") -> list[Segment]:
    """Matnni bo'laklarga ajratadi. Emotsiya teglari keyingi emotsiya tegigacha amal qiladi; ijro teglari
    (sekin/tez/baland/past) keyingi ijro yoki emotsiya tegigacha."""
    segs: list[Segment] = []
    mood = base_mood or "neutral"
    speed_k, gain_k = 1.0, 1.0
    cur = Segment(mood=mood)

    def flush():
        nonlocal cur
        t = re.sub(r"\s{2,}", " ", cur.text).strip()
        if t and re.search(r"\w", t):
            cur.text = t
            segs.append(cur)
        cur = Segment(mood=mood, speed_k=speed_k, gain_k=gain_k)

    pos = 0
    for m in TAG_RE.finditer(text):
        cur.text += text[pos:m.start()]
        pos = m.end()
        tag = lookup(m.group(1))
        if tag is None:
            continue  # noma'lum teg — o'qilmaydi
        kind = tag["kind"]
        if kind == "sound":
            cur.text += f" [{tag['value']}] "
        elif kind == "pause":
            flush()
            segs.append(Segment(pause_s=float(tag["value"])))
        elif kind == "mood":
            flush()
            mood = tag["value"]
            speed_k, gain_k = 1.0, 1.0
            cur = Segment(mood=mood)
        elif kind == "delivery":
            flush()
            speed_k, gain_k = tag["value"]
            cur = Segment(mood=mood, speed_k=speed_k, gain_k=gain_k)
    cur.text += text[pos:]
    flush()

    # Ketma-ket bir xil sozlamali bo'laklarni birlashtiramiz (kamroq generatsiya — tezroq)
    merged: list[Segment] = []
    for s in segs:
        if (merged and not s.pause_s and not merged[-1].pause_s and merged[-1].mood == s.mood
                and merged[-1].speed_k == s.speed_k and merged[-1].gain_k == s.gain_k):
            merged[-1].text += " " + s.text
        else:
            merged.append(s)
    # Boshidagi/oxiridagi pauzalar keraksiz
    while merged and merged[0].pause_s:
        merged.pop(0)
    while merged and merged[-1].pause_s:
        merged.pop()
    if len(merged) > MAX_SEGMENTS:
        raise ValueError(f"Teglar juda ko'p: {len(merged)} bo'lak (eng ko'pi {MAX_SEGMENTS})")
    return merged


NATIVE_RE = re.compile(r"\[(" + "|".join(re.escape(n) for n in sorted(NATIVE)) + r")\]")


def catalog() -> dict:
    """UI uchun: bo'limlar va teglar."""
    return {
        "categories": [{"id": c, "label": lbl, "tags": [
            {"tag": f"[{t['key']}]", "label": t["label"], "kind": t["kind"], "aliases": t["aliases"],
             "mood": t["value"] if t["kind"] == "mood" else None}
            for t in CATALOG if t["category"] == c]} for c, lbl in CATEGORIES],
        "moods": list(MOODS),
        "native": sorted(NATIVE),
    }
