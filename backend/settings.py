"""Per-user appearance preferences, independent of workspace migrations."""
import json
import os
from pathlib import Path
import re
import tempfile
from threading import RLock

from .autostart import Autostart
from .service import Failure, _check_regular_not_reparse


DEFAULTS = dict(theme="deep_space", accent=None, stardust_density=50, soft_motion=True)


def valid_appearance(value):
    if type(value) is not dict or value.keys() != DEFAULTS.keys():
        return False
    accent = value["accent"]
    density = value["stardust_density"]
    return (value["theme"] in ("deep_space", "aurora", "nebula", "amber")
            and (accent is None or (isinstance(accent, str)
                                    and re.fullmatch(r"#[a-fA-F0-9]{6}", accent) is not None))
            and type(density) is int and 0 <= density <= 100
            and type(value["soft_motion"]) is bool)


class Settings:
    def __init__(self, data_dir, startup=None):
        self.data_dir = data_dir
        self.startup = startup if startup is not None else Autostart()
        self.lock = RLock()

    @property
    def path(self):
        return Path(self.data_dir) / "appearance.json"

    def _read(self):
        try:
            _check_regular_not_reparse(self.path)
            value = json.loads(self.path.read_text(encoding="utf-8"))
            if valid_appearance(value):
                return value
        except (FileNotFoundError, ValueError, RecursionError):
            pass
        return DEFAULTS.copy()

    def get(self):
        with self.lock:
            return dict(appearance=self._read(), autostart=self.startup.status())

    def save(self, appearance):
        if not valid_appearance(appearance):
            raise Failure("INVALID_ARGUMENT")
        with self.lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            try:
                _check_regular_not_reparse(self.path)
            except FileNotFoundError:
                pass
            fd, temp = tempfile.mkstemp(dir=self.path.parent, suffix=".tmp")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as stream:
                    json.dump(appearance, stream)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temp, self.path)
            finally:
                Path(temp).unlink(missing_ok=True)
            return self.get()

    def reset(self):
        return self.save(DEFAULTS)

    def set_autostart(self, enabled):
        if type(enabled) is not bool:
            raise Failure("INVALID_ARGUMENT")
        with self.lock:
            appearance = self._read()
            self.startup.set(enabled)
            status = self.startup.status()
            if status["enabled"] != enabled or status["conflict"] or not status["supported"]:
                raise Failure("IO_ERROR")
            return dict(appearance=appearance, autostart=status)
