"""Disposable display cache. Only live directory entries supply paths for operations."""
from collections import Counter, defaultdict
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile


def _id(value):
    return isinstance(value, str) and re.fullmatch("[a-f0-9]{64}", value)


def binding(source, path_id, stamp):
    # Persist the last known path digest for disambiguating hard links.
    return [source, path_id, *stamp[:3], stamp[-1]]


def validate_bindings(values):
    if not isinstance(values, dict):
        raise ValueError
    for key, row in values.items():
        if not (_id(key) and (row is None or (isinstance(row, list) and len(row) == 6
                and row[0] in ("user", "public") and _id(row[1])
                and all(type(n) is int for n in row[2:5]) and type(row[5]) is bool))):
            raise ValueError
    return values


@dataclass(frozen=True)
class Record:
    source: str
    path_id: str
    name: str
    stamp: tuple
    icon: str | None
    link: tuple | None
    classification: tuple
    dependencies: tuple
    retry: bool = False

    def binding(self):
        return binding(self.source, self.path_id, self.stamp)


def _decode(rows):
    records = {}
    for key, row in rows.items():
        source, path_id, name, stamp, icon, link, classification, dependencies, retry = row
        if not (_id(key) and source in ("user", "public", "external")
                and _id(path_id) and isinstance(name, str)
                and isinstance(stamp, list) and len(stamp) == 7
                and all(type(n) is int for n in stamp[:-1]) and type(stamp[-1]) is bool
                and isinstance(dependencies, list) and all(type(n) is int for n in dependencies)
                and type(retry) is bool and (icon is None or isinstance(icon, str))
                and isinstance(classification, list) and len(classification) == 4
                and classification[0] in ("file", "folder", "shortcut")
                and classification[1] in ("file", "folder", "app", "other")
                and (classification[2] is None or isinstance(classification[2], str))
                and type(classification[3]) is bool
                and (link is None or (isinstance(link, list) and len(link) in (4, 5)
                     and (link[0] is None or isinstance(link[0], str))
                     and all(type(b) is bool for b in link[1:4])
                     and (len(link) == 4 or link[4] is None or isinstance(link[4], str))))):
            raise ValueError
        records[key] = Record(source, path_id, name, tuple(stamp), icon,
                              tuple(link) if link else None, tuple(classification), tuple(dependencies), retry)
    return records


class ScanIndex:
    def __init__(self, data):
        self.file = data / "cache" / "desktop-v1.json"
        self.records = None
        self.roots = {}
        self.dirty = False

    def children(self, root):
        # Always reconcile once after process start. There is no durable watch journal.
        info = root.stat()
        token = info.st_dev, info.st_ino, info.st_mtime_ns
        old = self.roots.get(root)
        if old and old[0] == token:
            return old[1]
        paths = list(root.iterdir())
        self.roots[root] = token, paths
        return paths

    def invalidate(self, event):
        # Duplicate notifications can arrive after an earlier read already saw the change.
        for raw, present in ((event.src_path, event.event_type == "created"),
                             (getattr(event, "dest_path", None), True)):
            if raw:
                path = Path(raw)
                old = self.roots.get(path.parent)
                if old and (any(p.name == path.name for p in old[1]) != present):
                    self.roots.pop(path.parent, None)

    def _safe_parent(self):
        if self.file.parent.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise OSError

    def load(self):
        if self.records is None:
            try:
                self._safe_parent()
                info = self.file.lstat()
                if (info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT
                        or not stat.S_ISREG(info.st_mode) or info.st_size > 64 << 20):
                    raise ValueError
                checksum, rows = json.loads(self.file.read_bytes())
                body = json.dumps(rows, separators=(",", ":")).encode()
                if hashlib.sha256(body).hexdigest() != checksum:
                    raise ValueError
                self.records = _decode(rows)
            except (OSError, ValueError, TypeError, AttributeError, RecursionError):
                self.records = {}
                self.dirty = True
        return self.records

    def publish(self, records):
        if not self.dirty and self.records == records:
            return
        self.dirty = True
        self.records = records
        try:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            self._safe_parent()
            rows = {k: (r.source, r.path_id, r.name, r.stamp, r.icon, r.link, r.classification, r.dependencies, r.retry)
                    for k, r in records.items()}
            body = json.dumps(rows, separators=(",", ":")).encode()
            payload = b'["' + hashlib.sha256(body).hexdigest().encode() + b'",' + body + b']'
            if len(payload) > 64 << 20:
                return
            fd, tmp = tempfile.mkstemp(dir=self.file.parent)
            try:
                with os.fdopen(fd, "wb") as stream:
                    stream.write(payload)
                os.replace(tmp, self.file)
                self.dirty = False
            finally:
                Path(tmp).unlink(missing_ok=True)
        except OSError:
            pass  # A read-only or locked cache must not prevent a live scan.


def _physical(row):
    return row[0], *row[2:]


def match_ids(live, cached, bindings, reserved):
    """Map live path digests to IDs, preferring authoritative workspace bindings."""
    absent = {k for k, row in bindings.items() if row is None}
    previous = {k: r.binding() for k, r in cached.items()
                if r.source != "external" and k not in reserved and k not in absent}
    previous.update((k, row) for k, row in bindings.items() if row is not None)
    candidates = defaultdict(list)
    for key, row in previous.items():
        candidates[_physical(row)].append((key, row[1]))
    counts = Counter(_physical(row) for row in live.values())
    result = {}
    for path_id, row in live.items():
        physical = _physical(row)
        matches = candidates[physical]
        exact = [key for key, old_path in matches if old_path == path_id]
        if exact:
            result[path_id] = next((k for k in exact if k in bindings), exact[0])
        elif row[3] and len(matches) == counts[physical] == 1:
            result[path_id] = matches[0][0]
    used = set(previous) | set(result.values()) | {row[1] for row in previous.values()} | absent
    for path_id, row in live.items():
        if path_id in result:
            continue
        key = path_id  # Includes unbound, legacy path-based assignments.
        if key in used:
            # Also reserve historic paths when the corresponding ID already changed.
            key = hashlib.sha256(json.dumps(row).encode()).hexdigest()
            while key in used:
                key = hashlib.sha256(key.encode()).hexdigest()
        result[path_id] = key
        used.add(key)
    return result
