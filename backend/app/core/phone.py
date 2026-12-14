"""Phone numbers are stored in E.164 (+2189XXXXXXXX) so the same farmer can type 09…, 2189…, 002189… or +2189…."""
import re

_E164 = re.compile(r"^\+[1-9]\d{7,14}$")


def normalize_phone(raw: str | None) -> str | None:
    """Returns the E.164 form, or None when it is not a plausible phone number. Libyan local numbers (0 + 9 digits) get +218."""
    if not raw:
        return None
    s = re.sub(r"[\s\-().]", "", raw.strip()).translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))
    if s.startswith("00"):
        s = "+" + s[2:]
    elif s.startswith("0") and len(s) == 10:
        s = "+218" + s[1:]
    elif s.startswith("218") and len(s) == 12:
        s = "+" + s
    elif re.fullmatch(r"9\d{8}", s):  # 9XXXXXXXX without the leading 0
        s = "+218" + s
    return s if _E164.match(s) else None
