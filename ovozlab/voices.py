"""Ovoz profillarini diskda saqlash.

Har bir profil: ``data/voices/<id>/``
  - ``meta.json``      — nom, reference matni, til, yaratilgan vaqt
  - ``reference.wav``  — yuklangan reference audio (24 kHz mono)
  - ``prompt.pt``      — OmniVoice VoiceClonePrompt (qayta ishlatish uchun tayyor tokenlar)
"""

from __future__ import annotations

import json
import re
import shutil
import threading
import time
import uuid
from pathlib import Path

from ovozlab import config

_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_cache: dict = {}
_cache_lock = threading.Lock()


def _dir(voice_id: str) -> Path:
    if not _ID_RE.match(voice_id or ""):
        raise KeyError(voice_id)
    return config.VOICES_DIR / voice_id


def new_id(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:32] or "voice"
    return f"{slug}-{uuid.uuid4().hex[:6]}"


# Kayfiyat nomlari: ovoz nomidagi qo'shimcha ("Ali — quvnoq") yoki meta.json dagi "mood" maydoni.
MOOD_SUFFIX = {"quvnoq": "happy", "g'amgin": "sad", "gamgin": "sad", "jiddiy": "serious",
               "hikoya": "story", "hikoyachi": "story", "oddiy": "neutral", "hayajonli": "excited",
               "jahldor": "angry", "xotirjam": "calm", "charchagan": "tired", "shivir": "whisper",
               "shivirlab": "whisper", "o'ynoqi": "playful", "oynoqi": "playful", "holsiz": "weak"}


def _suffix(word: str) -> str:
    return word.strip().lower().replace("ʻ", "'").replace("ʼ", "'").replace("’", "'").replace("`", "'")
_SUFFIX_RE = re.compile(r"\s+[—–-]\s+([^—–-]+)$")


def group_of(meta: dict) -> str:
    """Bir odamning turli kayfiyatdagi profillarini birlashtiruvchi kalit: "Ali — quvnoq" -> "ali"."""
    name = meta.get("name", "")
    m = _SUFFIX_RE.search(name)
    if m and _suffix(m.group(1)) in MOOD_SUFFIX:
        name = name[:m.start()]
    return name.strip().lower()


def mood_of(meta: dict) -> str:
    if meta.get("mood"):
        return meta["mood"]
    m = _SUFFIX_RE.search(meta.get("name", ""))
    return MOOD_SUFFIX.get(_suffix(m.group(1)), "neutral") if m else "neutral"


def siblings(voice_id: str) -> list[dict]:
    """Shu odamning (bir egadagi, bir nomdagi) barcha kayfiyat profillari, o'zi ham."""
    meta = get_meta(voice_id)
    g = group_of(meta)
    return [o for o in list_all() if o.get("owner") == meta.get("owner") and group_of(o) == g]


def find_mood_sibling(voice_id: str, mood: str, public_only: bool = False):
    """Shu odamning so'ralgan kayfiyatdagi profili (bo'lsa) — haqiqiy kayfiyat shundan olinadi.
    ``public_only`` — boshqa foydalanuvchi studiya ovozini ishlatganda faqat ochiq profillar."""
    meta = get_meta(voice_id)
    if mood_of(meta) == mood:
        return meta
    for other in siblings(voice_id):
        if other["id"] != voice_id and mood_of(other) == mood and (not public_only or other.get("public")):
            return other
    return None


def set_public(voice_id: str, public: bool) -> list[dict]:
    """Studiya ovozi: butun guruh (barcha kayfiyatlari) birga ochiladi yoki yopiladi."""
    return [update_meta(o["id"], public=bool(public)) for o in siblings(voice_id)]


def save(voice_id: str, name: str, ref_text: str, language: str, prompt, ref_wav: Path, duration_s: float,
         mood: str | None = None, owner: int | None = None) -> dict:
    d = _dir(voice_id)
    d.mkdir(parents=True, exist_ok=True)
    prompt.save(str(d / "prompt.pt"))
    if ref_wav.resolve() != (d / "reference.wav").resolve():
        shutil.move(str(ref_wav), d / "reference.wav")
    meta = {
        "id": voice_id,
        "name": name,
        "ref_text": ref_text,
        "language": language,
        "duration_s": round(duration_s, 2),
        "created_at": int(time.time()),
    }
    if mood:
        meta["mood"] = mood
    if owner is not None:
        meta["owner"] = owner  # Telegram ID — sayt va botda bitta hisob
    # Guruh studiya ovozi bo'lsa, unga qo'shilgan yangi kayfiyat ham ochiq bo'ladi
    g = group_of(meta)
    if any(o.get("public") and o.get("owner") == owner and group_of(o) == g for o in list_all()):
        meta["public"] = True
    (d / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    with _cache_lock:
        _cache[voice_id] = prompt
    return meta


def get_meta(voice_id: str) -> dict:
    p = _dir(voice_id) / "meta.json"
    if not p.is_file():
        raise KeyError(voice_id)
    return json.loads(p.read_text(encoding="utf-8"))


def list_all() -> list[dict]:
    if not config.VOICES_DIR.is_dir():
        return []
    out = []
    for d in config.VOICES_DIR.iterdir():
        try:
            meta = get_meta(d.name)
            out.append({**meta, "mood": mood_of(meta), "group": group_of(meta)})
        except (KeyError, ValueError, OSError):
            continue
    return sorted(out, key=lambda m: m.get("created_at", 0), reverse=True)


def load_prompt(voice_id: str):
    with _cache_lock:
        if voice_id in _cache:
            return _cache[voice_id]
    p = _dir(voice_id) / "prompt.pt"
    if not p.is_file():
        raise KeyError(voice_id)
    from omnivoice.models.omnivoice import VoiceClonePrompt

    prompt = VoiceClonePrompt.load(str(p))
    with _cache_lock:
        _cache[voice_id] = prompt
    return prompt


def rename(voice_id: str, name: str) -> dict:
    return update_meta(voice_id, name=name)


def update_meta(voice_id: str, **values) -> dict:
    meta = get_meta(voice_id)
    meta.update(values)
    (_dir(voice_id) / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


def reference_path(voice_id: str) -> Path:
    p = _dir(voice_id) / "reference.wav"
    if not p.is_file():
        raise KeyError(voice_id)
    return p


def delete(voice_id: str) -> None:
    d = _dir(voice_id)
    if not d.is_dir():
        raise KeyError(voice_id)
    shutil.rmtree(d)
    with _cache_lock:
        _cache.pop(voice_id, None)
