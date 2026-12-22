"""Hindi and Hinglish aliases for Chef's existing app and kitchen commands."""

import re
import unicodedata

CHEF_WAKE = re.compile(r"^\s*(?:hey|हे|है|ए)[\s,]+(?:chef|शेफ(?:़)?)(?=$|[\s,.:;!?।-])[\s,.:;!?।-]*", re.I)
DEVANAGARI = re.compile(r"[\u0900-\u097f]")

_ALIASES = {
    "yes": ("हाँ", "हां", "जी हाँ", "जी हां", "haan", "han", "हाँ लगा दो", "हां लगा दो", "haan laga do"),
    "no": ("नहीं", "नही", "जी नहीं", "nahin", "nahi"),
    "not yet": ("अभी नहीं", "abhi nahi", "abhi nahin"),
    "start cooking": ("खाना बनाना शुरू करो", "पकाना शुरू करो", "कुकिंग शुरू करो", "कुकिंग स्टार्ट करो", "cooking शुरू करो",
                      "cooking start karo", "khana banana shuru karo"),
    "next step": ("अगला स्टेप", "अगला कदम", "अगला स्टेप बताओ", "अगला step", "अगला step बताओ", "नेक्स्ट स्टेप", "agla step", "agla step batao",
                  "next step बताओ", "next step batao"),
    "previous step": ("पिछला स्टेप", "पिछला step", "पिछला कदम", "एक स्टेप पीछे", "pichla step", "previous step batao"),
    "repeat the step": ("फिर से बताओ", "दोबारा बताओ", "स्टेप दोहराओ", "phir se batao", "dobara batao", "step repeat karo"),
    "read ingredients": ("सामग्री बताओ", "सामग्री पढ़ो", "सामग्री की लिस्ट बताओ", "इंग्रीडिएंट्स बताओ",
                         "ingredients बताओ", "ingredients batao", "samagri batao"),
    "read my pantry": ("मेरी पैंट्री में क्या है", "मेरी पेंट्री में क्या है", "मेरे पास क्या है", "मेरी pantry में क्या है",
                       "pantry में क्या है", "meri pantry mein kya hai", "pantry me kya hai", "pantry mein kya hai"),
    "open pantry": ("पैंट्री खोलो", "पेंट्री खोलो", "pantry खोलो", "pantry kholo"),
    "open shopping list": ("शॉपिंग लिस्ट खोलो", "shopping list खोलो", "shopping list kholo"),
    "open recipes": ("मेरी रेसिपी खोलो", "रेसिपी खोलो", "recipes kholo"),
    "start the timer": ("हाँ टाइमर लगा दो", "हां टाइमर लगा दो", "हाँ timer लगा दो", "हां timer लगा दो",
                        "टाइमर लगा दो", "timer लगा दो", "timer laga do"),
    "pause timer": ("टाइमर रोक दो", "टाइमर पॉज़ करो", "timer रोक दो", "timer pause karo", "timer rok do"),
    "resume timer": ("टाइमर फिर शुरू करो", "टाइमर चालू करो", "timer resume karo", "timer chalu karo"),
    "cancel timer": ("टाइमर बंद करो", "टाइमर कैंसिल करो", "timer बंद करो", "timer band karo", "timer cancel karo"),
    "time left": ("कितना समय बचा है", "कितना टाइम बाकी है", "कितना टाइम बचा है", "kitna time bacha hai"),
}
_COMMANDS = {phrase: command for command, phrases in _ALIASES.items() for phrase in phrases}
_NUMBERS = {phrase: index for index, group in enumerate((
    (), ("एक", "ek"), ("दो", "do"), ("तीन", "teen", "tin"), ("चार", "chaar", "char"),
    ("पाँच", "पांच", "paanch", "panch"), ("छह", "छः", "chhe", "che"), ("सात", "saat", "sat"),
    ("आठ", "aath", "ath"), ("नौ", "nau"), ("दस", "das", "dus"),
    ("ग्यारह", "gyarah"), ("बारह", "barah"), ("तेरह", "terah"), ("चौदह", "chaudah"),
    ("पंद्रह", "पन्द्रह", "pandrah"), (), (), (), (), ("बीस", "bees", "bis"),
),) for phrase in group}
_NUMBERS.update({"पच्चीस": 25, "pachis": 25, "तीस": 30, "tees": 30, "पैंतालीस": 45, "साठ": 60})
_UNITS = {unit: name for name, units in {
    "seconds": ("सेकंड", "सेकण्ड", "second", "seconds", "sec", "secs"),
    "minutes": ("मिनट", "मिनिट", "minute", "minutes", "min", "mins"),
    "hours": ("घंटा", "घंटे", "घण्टे", "ghanta", "ghante", "hour", "hours"),
}.items() for unit in units}
_DURATION = rf"(?P<number>\d+(?:\.\d+)?|{'|'.join(_NUMBERS)})\s*(?P<unit>{'|'.join(_UNITS)})"
_TIMER_WORD = r"(?:timer|टाइमर|टाईमर)"
_START = r"(?:लगाओ|लगाना|लगा (?:दो|दीजिए)|सेट करो|शुरू करो|स्टार्ट करो|lagao|laga do|set karo|start karo|shuru karo)"
_LINK = r"(?:\s+(?:का|के लिए|ka|ke liye))?"
_TIMERS = [
    re.compile(rf"{_DURATION}{_LINK}\s+{_TIMER_WORD}\s+{_START}"),
    re.compile(rf"{_TIMER_WORD}\s+{_DURATION}{_LINK}\s+{_START}"),
    re.compile(rf"{_TIMER_WORD}\s+{_START}\s+{_DURATION}{_LINK}"),
]


def canonical_command(text: str) -> str:
    """Map whole recognized commands and preserve all other utterances verbatim."""
    normalized = unicodedata.normalize("NFC", text).casefold().strip(" \t\r\n,.!?।:;")
    normalized = re.sub(r"[,।]", " ", normalized)
    normalized = " ".join(normalized.split())
    if normalized in _COMMANDS:
        return _COMMANDS[normalized]
    for pattern in _TIMERS:
        if match := pattern.fullmatch(normalized):
            amount = match["number"]
            if amount in _NUMBERS:
                amount = str(_NUMBERS[amount])
            else:
                amount = "".join(str(unicodedata.decimal(char)) if char.isdecimal() else char for char in amount)
            return f"set a timer for {amount} {_UNITS[match['unit']]}"
    return text
