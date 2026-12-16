import os
import threading
import time

_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_LOCK = threading.Lock()
_LAST_MS = 0
_LAST_RAND = bytearray(10)


def _encode_base32(data: bytes, length: int) -> str:
    value = int.from_bytes(data, "big")
    chars = []
    for _ in range(length):
        chars.append(_CROCKFORD[value & 0x1F])
        value >>= 5
    return "".join(reversed(chars))


def generate_id() -> str:
    """Generate a monotonic 26-character ULID string."""
    global _LAST_MS, _LAST_RAND
    with _LOCK:
        now_ms = int(time.time() * 1000)
        if now_ms == _LAST_MS:
            # Increment 80-bit random component for monotonicity
            carry = 1
            for i in range(9, -1, -1):
                val = _LAST_RAND[i] + carry
                _LAST_RAND[i] = val & 0xFF
                carry = val >> 8
                if carry == 0:
                    break
        else:
            _LAST_MS = now_ms
            _LAST_RAND = bytearray(os.urandom(10))

        ts_bytes = now_ms.to_bytes(6, "big")
        return _encode_base32(ts_bytes, 10) + _encode_base32(bytes(_LAST_RAND), 16)
