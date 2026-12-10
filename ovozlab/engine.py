"""OmniVoice (TTS) va Whisper (ASR) modellarini yuklash va ishlatish."""

from __future__ import annotations

import gc
import io
import logging
import os
import threading
import time
from typing import Optional

import numpy as np

from ovozlab import config

logger = logging.getLogger("ovozlab.engine")


def _patch_xpu(torch) -> None:
    """Windows'dagi Intel Arc drayverlari ``torch.xpu.mem_get_info()`` ni qo'llamaydi, transformers esa
    model yuklashda uni chaqiradi. ``total - reserved`` bilan almashtiramiz."""
    xpu = getattr(torch, "xpu", None)
    if xpu is None or not hasattr(xpu, "mem_get_info") or getattr(xpu, "_ovozlab_patched", False):
        return
    original = xpu.mem_get_info

    def mem_get_info(device=None):
        try:
            return original(device)
        except RuntimeError:
            idx = torch.xpu.current_device() if device is None else (torch.device(device).index or 0)
            total = int(torch.xpu.get_device_properties(idx).total_memory)
            return max(total - int(torch.xpu.memory_reserved(idx)), 0), total

    xpu.mem_get_info = mem_get_info
    xpu._ovozlab_patched = True


def pick_device(torch) -> str:
    want = config.DEVICE_OVERRIDE or config.settings.get("backend")
    if want == "xpu" and hasattr(torch, "xpu") and torch.xpu.is_available():
        return "xpu"
    if want == "cuda" and torch.cuda.is_available():
        return "cuda"
    if want == "cpu":
        return "cpu"
    # tanlangan qurilma topilmasa — eng yaxshisini avtomatik
    if torch.cuda.is_available():
        return "cuda"
    if hasattr(torch, "xpu") and torch.xpu.is_available():
        return "xpu"
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def _empty_cache(torch, device: Optional[str]) -> None:
    gc.collect()
    if device == "xpu":
        torch.xpu.empty_cache()
    elif device == "cuda":
        torch.cuda.empty_cache()


def _prefetch_weights(stop: threading.Event) -> None:
    """Model fayllarini OS keshiga oldindan o'qiydi (torch import bo'layotgan paytda disk bo'sh turmasin)."""
    hub = config.models_dir() / "hub"
    files = []
    for repo in (config.TTS_MODEL, config.AUDIO_TOKENIZER_MODEL):
        snaps = hub / f"models--{repo.replace('/', '--')}" / "snapshots"
        if snaps.is_dir():
            files += sorted(snaps.rglob("*.safetensors"))
    for f in files:
        try:
            with open(f, "rb") as fh:
                while not stop.is_set() and fh.read(16 * 1024 * 1024):
                    pass
        except OSError:
            pass


# Ovoz uslubi uchun "ko'prik" jumla. OmniVoice ovoz dizaynini (keksa, bola, shivir...) asosan ingliz/xitoy
# tilida o'rgangan: o'zbekcha matnda bu buyruqlar deyarli sezilmaydi (o'lchovda keksa ayol F0 = 250 Hz,
# yosh ayol bilan bir xil). Shuning uchun uslub avval inglizcha jumlada yaratiladi (keksa ayol: ~175 Hz),
# keyin o'sha ovoz klon sifatida o'zbekcha matnga qo'llanadi. Natija keshlanadi — uslub har safar bir xil.
ANCHOR_TEXT = ("Assalomu alaykum. Bugun sizga qisqa bir voqeani aytib bermoqchiman, "
               "shuning uchun diqqat bilan tinglang.")
STYLE_BRIDGE_TEXT = ("My dear friends, today I would like to tell you a short story "
                     "about a quiet little village by the river.")
# Seed'lar solishtirilganda 11 eng aniq farq berdi: keksa ayol 175 Hz / yosh ayol 211 Hz, keksa erkak 104 Hz.
STYLE_DEFAULT_SEED = 11
STYLE_SPEED = {"elderly": 0.93}  # keksalar sekinroq gapiradi
# Uslub prompti inglizcha ko'prik jumladan olinadi, shuning uchun model o'zbekcha gap davomiyligini ~17% qisqa
# hisoblaydi va so'zlar tushib qoladi (ayniqsa kayfiyat tezlatganda). Shu farqni qoplaymiz.
STYLE_BASE_SPEED = float(os.environ.get("OVOZLAB_STYLE_SPEED", "0.85"))

# Taxminiy kayfiyat: (tezlik, ohang yarim tonlarda, balandlik, drayv) — ovozning o'sha kayfiyatdagi yozuvi
# bo'lmaganda ishlatiladi. Haqiqiy kayfiyat kayfiyatli reference yozuvdan keladi (voices.find_mood_sibling).
from .tags import MOODS  # noqa: E402


class Engine:
    def __init__(self) -> None:
        self.model = None
        self.device: Optional[str] = None
        self.device_name: Optional[str] = None
        self.dtype: Optional[str] = None
        self.state = "not_loaded"  # not_loaded | loading | ready | error
        self.error: Optional[str] = None
        self.load_seconds: Optional[float] = None
        self.load_stage: Optional[str] = None
        self.load_started: Optional[float] = None
        self._load_lock = threading.Lock()
        self._gen_lock = threading.RLock()  # bitta GPU — bir vaqtda bitta generatsiya
        self._asr = None
        self._asr_lock = threading.Lock()
        self._word_ts_ok: Optional[bool] = None  # Whisper so'z vaqtlarini bera oladimi (birinchi urinishda aniqlanadi)
        self._styles: dict = {}
        self._style_lock = threading.Lock()

    # ------------------------------------------------------------------ load
    def load_progress(self) -> Optional[dict]:
        """Yuklanish holati: bosqich, foiz (oldingi yuklanish vaqtiga qarab taxminiy) va qolgan vaqt."""
        if self.state != "loading" or not self.load_started:
            return None
        expected = float(config.settings.get("last_load_s") or 40.0)
        elapsed = time.time() - self.load_started
        pct = min(97.0, 100.0 * elapsed / max(expected, 1.0))
        return {"stage": self.load_stage, "percent": round(pct, 1),
                "elapsed_s": round(elapsed, 1), "eta_s": round(max(expected - elapsed, 0), 0)}

    def load(self) -> None:
        with self._load_lock:
            if self.state == "ready":
                return
            self.state, self.error = "loading", None
            self.load_started = t0 = time.time()
            stop = threading.Event()
            try:
                config.apply_model_env()
                threading.Thread(target=_prefetch_weights, args=(stop,), daemon=True).start()
                self.load_stage = "Dvigatel ishga tushmoqda"
                import torch

                _patch_xpu(torch)
                from omnivoice import OmniVoice
                from omnivoice.utils.dtype import tts_dtype_name

                device = pick_device(torch)
                dtype_name = tts_dtype_name(device)
                self.load_stage = "Model xotiraga yuklanmoqda"
                logger.info("Model yuklanmoqda: %s (device=%s, dtype=%s)", config.TTS_MODEL, device, dtype_name)
                self.model = OmniVoice.from_pretrained(
                    config.TTS_MODEL, device_map=device, dtype=getattr(torch, dtype_name)
                )
                self.device, self.dtype = device, dtype_name
                self.device_name = _device_name(torch, device)
                # Birinchi generatsiya GPU yadrolarini kompilyatsiya qiladi (~10 s). Uni hozir qilib qo'ysak,
                # foydalanuvchining birinchi so'rovi ham tez bo'ladi.
                self.load_stage = "Birinchi ishga tayyorlanmoqda"
                try:
                    with self._gen_lock:
                        self.model.generate(text="Salom, OvozLab.", language="uz", num_step=8)
                except Exception as exc:
                    logger.warning("Isitish o'tkazib yuborildi: %s", exc)
                self.load_seconds = round(time.time() - t0, 1)
                config.settings.update(last_load_s=self.load_seconds)
                self.state, self.load_stage = "ready", None
                logger.info("Model tayyor (%.1fs) — %s", self.load_seconds, self.device_name)
            except Exception as exc:
                logger.exception("Modelni yuklab bo'lmadi")
                self.state, self.error = "error", f"{type(exc).__name__}: {exc}"
                raise
            finally:
                stop.set()

    def ensure_loaded(self):
        if self.state != "ready":
            self.load()
        return self.model

    @property
    def sample_rate(self) -> int:
        return int(self.model.sampling_rate) if self.model is not None else 24000

    # ------------------------------------------------------------------- asr
    def transcribe(self, samples: np.ndarray, sample_rate: int) -> str:
        """Qisqa audioni (≤30 s) o'zbekcha matnga o'giradi (Whisper)."""
        return self.transcribe_segments(samples, sample_rate)["text"]

    def transcribe_segments(self, samples: np.ndarray, sample_rate: int, progress=None) -> dict:
        """Istalgan uzunlikdagi audioni matnga o'giradi.

        Whisper bir vaqtda ≤30 s eshitadi, shuning uchun audio jimlik joylaridan ~25 s lik bo'laklarga
        bo'linadi. Natija: {"text", "segments": [{"start", "end", "text"}]}.
        """
        if not config.settings.get("asr_enabled"):
            raise RuntimeError("Nutqni matnga o'girish o'chirilgan (Sozlamalar)")
        self.ensure_loaded()
        import torch
        from transformers import pipeline

        from ovozlab.audio import cyr_to_lat, split_on_pauses

        with self._asr_lock:
            if self._asr is None:
                dtype = torch.float32 if self.device in ("cpu", "mps") else torch.float16
                logger.info("Whisper yuklanmoqda: %s (%s)", config.ASR_MODEL, self.device)
                self._asr = pipeline(
                    "automatic-speech-recognition", model=config.ASR_MODEL, dtype=dtype, device_map=self.device
                )
            segments, words = [], []
            try:
                chunks = split_on_pauses(samples.astype(np.float32), sample_rate)
                for i, (a, b) in enumerate(chunks):
                    t0, t1 = a / sample_rate, b / sample_rate
                    out = self._asr_chunk(samples[a:b], sample_rate)
                    t = cyr_to_lat(out["text"].strip())
                    if t:
                        t = t[:1].upper() + t[1:]
                        segments.append({"start": round(t0, 2), "end": round(t1, 2), "text": t})
                        words.extend(self._chunk_words(out, t, t0, t1))
                    if progress:
                        progress(i + 1, len(chunks))
            finally:
                if not config.ASR_KEEP_LOADED:
                    self._asr = None
                    _empty_cache(torch, self.device)
        from ovozlab.subtitles import build_cues

        return {"text": " ".join(s["text"] for s in segments), "segments": segments, "words": words,
                "cues": build_cues(words), "word_timestamps": self._word_ts_ok is not False}

    def _asr_chunk(self, chunk: np.ndarray, sample_rate: int) -> dict:
        """Bitta <=30 s bo'lak. So'z vaqtlarini so'raymiz; model qo'llamasa, oddiy rejimga o'tamiz."""
        inp = {"array": chunk.astype(np.float32), "sampling_rate": sample_rate}
        kw = {"generate_kwargs": {"language": "uzbek", "task": "transcribe"}}
        if self._word_ts_ok is not False:
            try:
                with self._gen_lock:
                    out = self._asr(dict(inp), return_timestamps="word", **kw)
                self._word_ts_ok = True
                return out
            except Exception as exc:  # fine-tune modelda alignment_heads bo'lmasligi mumkin
                logger.warning("So'z vaqtlari olinmadi, taxminiy vaqt ishlatiladi: %s", exc)
                self._word_ts_ok = False
        with self._gen_lock:
            return self._asr(dict(inp), **kw)

    @staticmethod
    def _chunk_words(out: dict, text: str, t0: float, t1: float) -> list[dict]:
        from ovozlab.audio import cyr_to_lat
        from ovozlab.subtitles import estimate_words

        raw = out.get("chunks") or []
        words = []
        for c in raw:
            w = cyr_to_lat((c.get("text") or "").strip())
            s, e = (c.get("timestamp") or (None, None))[:2]
            if not w or s is None:
                continue
            e = s + 0.3 if e is None else e
            words.append({"word": w, "start": round(t0 + float(s), 3), "end": round(min(t0 + float(e), t1), 3)})
        if not words:
            return estimate_words(text, t0, t1)
        words[0]["word"] = words[0]["word"][:1].upper() + words[0]["word"][1:]
        return words

    # ----------------------------------------------------------------- clone
    def create_voice_prompt(self, ref_audio_path: str, ref_text: str):
        model = self.ensure_loaded()
        with self._gen_lock:
            return model.create_voice_clone_prompt(ref_audio=ref_audio_path, ref_text=ref_text)

    # ------------------------------------------------------------------- tts
    def synthesize(
        self,
        text: str,
        language: str,
        voice_prompt=None,
        ref_audio_path: Optional[str] = None,
        ref_text: Optional[str] = None,
        speed: Optional[float] = None,
        num_step: Optional[int] = None,
        seed: Optional[int] = None,
        instruct: Optional[str] = None,
        mood: Optional[str] = None,
        gain_k: float = 1.0,
    ) -> np.ndarray:
        """Matndan audio. ``instruct`` (ovoz uslubi) faqat voice_prompt/ref_audio bo'lmaganda ishlatiladi;
        ``mood`` — taxminiy kayfiyat (tezlik + ohang); haqiqiy kayfiyatli profilni server o'zi tanlaydi."""
        model = self.ensure_loaded()
        steps = num_step or int(config.settings.get("default_num_step") or 32)
        if instruct and voice_prompt is None and ref_audio_path is None:
            voice_prompt = self.style_prompt(instruct, seed if seed is not None else STYLE_DEFAULT_SEED)
            speed = (speed or 1.0) * STYLE_BASE_SPEED
            for item, k in STYLE_SPEED.items():
                if item in instruct.lower():
                    speed = (speed or 1.0) * k
        speed_k, semitones, gain, drive = MOODS.get(mood or "neutral", MOODS["neutral"])
        gain *= gain_k
        if speed_k != 1.0:
            speed = (speed or 1.0) * speed_k
        with self._gen_lock:
            audios = model.generate(
                text=text,
                language=language,
                voice_clone_prompt=voice_prompt,
                ref_audio=ref_audio_path if voice_prompt is None else None,
                ref_text=ref_text if voice_prompt is None else None,
                speed=speed,
                seed=seed,
                num_step=steps,
            )
        wav = audios[0].detach().to("cpu").float()
        if semitones:
            import torchaudio.functional as AF

            wav = AF.pitch_shift(wav.reshape(1, -1), self.sample_rate, semitones)
        arr = wav.numpy().squeeze()
        if drive:
            # Jahl/hayajon: yengil siqish — ovoz "zichroq" va kuchliroq eshitiladi
            k = 1.0 + 3.0 * drive
            peak = float(np.max(np.abs(arr))) or 1.0
            arr = np.tanh(arr / peak * k) / np.tanh(k) * peak
        return np.clip(arr * gain, -1.0, 1.0)

    def anchor_prompt(self, seed: int):
        """Avtomatik ovoz uchun bitta "langar" ovoz: teglar bilan bo'laklab yaratilganda har bo'lak boshqa
        odam ovozida chiqmasligi uchun. Seed bo'yicha keshlanadi."""
        key = f"anchor|{seed}"
        with self._style_lock:
            if key in self._styles:
                return self._styles[key]
            model = self.ensure_loaded()
            with self._gen_lock:
                ref = model.generate(text=ANCHOR_TEXT, language="uz", seed=seed, num_step=32)
                p = model.create_voice_clone_prompt(
                    ref_audio=(ref[0].detach().float().cpu(), self.sample_rate), ref_text=ANCHOR_TEXT)
            self._styles[key] = p
            return p

    def join(self, parts: list, gap_s: float = 0.12) -> np.ndarray:
        """Bo'laklarni bitta audioga: balandlikni tenglab, orasiga qisqa jimlik va silliq o'tish qo'yadi.
        ``parts``: (audio, balandlik_koeff) yoki jimlik soniyasi (float)."""
        sr = self.sample_rate
        fade = int(sr * 0.012)
        out, target = [], 0.075  # o'rtacha RMS
        for i, p in enumerate(parts):
            if isinstance(p, (int, float)):
                out.append(np.zeros(int(sr * p), dtype=np.float32))
                continue
            a, g = p
            a = np.asarray(a, dtype=np.float32)
            rms = float(np.sqrt(np.mean(a ** 2))) if a.size else 0.0
            if rms > 1e-4:
                a = a * min(target / rms, 4.0) * g
            if a.size > 2 * fade:
                ramp = np.linspace(0, 1, fade, dtype=np.float32)
                a[:fade] *= ramp
                a[-fade:] *= ramp[::-1]
            if out and not isinstance(parts[i - 1], (int, float)):
                out.append(np.zeros(int(sr * gap_s), dtype=np.float32))
            out.append(np.clip(a, -1.0, 1.0))
        return np.concatenate(out) if out else np.zeros(1, dtype=np.float32)

    # ---------------------------------------------------------------- styles
    def style_prompt(self, instruct: str, seed: int):
        """Ovoz uslubi uchun klon prompt: inglizcha ko'prik jumlada yaratiladi va keshlanadi (xotira + disk)."""
        import hashlib

        from omnivoice.models.omnivoice import VoiceClonePrompt, _resolve_instruct

        norm = _resolve_instruct(instruct) or ""
        key = hashlib.sha1(f"{config.TTS_MODEL}|{norm}|{seed}|v1".encode()).hexdigest()[:16]
        with self._style_lock:
            if key in self._styles:
                return self._styles[key]
            path = config.DATA_DIR / "styles" / f"{key}.pt"
            if path.is_file():
                try:
                    p = VoiceClonePrompt.load(str(path))
                    self._styles[key] = p
                    return p
                except Exception:
                    path.unlink(missing_ok=True)
            logger.info("Ovoz uslubi yaratilmoqda: %s (seed=%s)", norm, seed)
            with self._gen_lock:
                ref = self.model.generate(text=STYLE_BRIDGE_TEXT, language="en", instruct=norm, seed=seed, num_step=32)
                p = self.model.create_voice_clone_prompt(
                    ref_audio=(ref[0].detach().float().cpu(), self.sample_rate), ref_text=STYLE_BRIDGE_TEXT)
            path.parent.mkdir(parents=True, exist_ok=True)
            p.save(str(path))
            self._styles[key] = p
            return p


def _device_name(torch, device: str) -> str:
    try:
        if device == "xpu":
            return torch.xpu.get_device_name(0)
        if device == "cuda":
            return torch.cuda.get_device_name(0)
    except Exception:
        pass
    return {"cpu": "CPU", "mps": "Apple GPU"}.get(device, device)


engine = Engine()


# ---------------------------------------------------------------- encoding
def encode_audio(samples: np.ndarray, sample_rate: int, fmt: str) -> bytes:
    """numpy float32 to'lqinni WAV (PCM16) yoki MP3 baytlarga aylantirish."""
    import soundfile as sf

    buf = io.BytesIO()
    if fmt == "wav":
        sf.write(buf, samples, sample_rate, format="WAV", subtype="PCM_16")
    elif fmt == "mp3":
        sf.write(buf, samples, sample_rate, format="MP3")  # libsndfile >= 1.1
    else:
        raise ValueError("format faqat 'wav' yoki 'mp3' bo'lishi mumkin")
    return buf.getvalue()
