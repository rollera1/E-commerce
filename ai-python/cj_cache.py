"""Windows 本机工作进程共用的 CJ 令牌与请求时间，按当前用户加密。"""
import ctypes
import hashlib
import json
import os
import time
from contextlib import contextmanager
from pathlib import Path


class Blob(ctypes.Structure):
    _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.c_void_p)]


def protect(data, decrypt=False):
    buffer = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.addressof(buffer))
    result = Blob()
    api = ctypes.windll.crypt32
    operation = api.CryptUnprotectData if decrypt else api.CryptProtectData
    if not operation(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
        raise OSError("DPAPI")
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(result.data))


class Cache:
    def __init__(self, key, root=None):
        root = root or Path(__file__).resolve().parents[1] / ".runtime"
        root.mkdir(exist_ok=True)
        self.path = root / ("cj-" + hashlib.sha256(key.encode()).hexdigest()[:24] + ".bin")

    @contextmanager
    def locked(self):
        import msvcrt
        with self.path.with_suffix(".lock").open("a+b") as lock:
            lock.seek(0)
            deadline = time.monotonic() + 25
            while True:
                try:
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError()
                    time.sleep(0.1)
            yield

    def load(self):
        if not self.path.exists():
            return "", 0, 0
        return json.loads(protect(self.path.read_bytes(), True))

    def save(self, token, expiry, earliest):
        temp = self.path.with_suffix(".tmp")
        temp.write_bytes(protect(json.dumps([token, expiry, earliest]).encode()))
        os.replace(temp, self.path)
