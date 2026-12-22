"""Providers for the web app.

* ``live``: exactly the CLI's providers, chosen by the same environment
  variables (``cooking_agent.config``): Cloudflare Workers AI or Gemini for the LLM,
  Deepgram for speech-to-text, Deepgram or pyttsx3 for speech output. Keys
  stay in the server's environment; the browser only ever talks to this server.
* ``scripted``: deterministic stand-ins so every flow can be exercised with no
  credentials, network or GPU: a rule-based LLM that understands a fixed set of
  phrasings and writes template recipes, a speech-to-text that turns each burst
  of microphone sound into the next queued phrase, and a tone "voice" whose
  length follows the text (so interrupting a reading works like real speech).
"""

from __future__ import annotations

import asyncio
import collections
import json
import logging
import os
import re
from dataclasses import dataclass, field
from typing import AsyncIterator, Callable, Optional, Type

from cooking_agent.audio import pcm_rms
from cooking_agent.providers.base import (M, AudioChunk, LLMEvent, Message, SttEvent, TextDelta, ToolCall,
                                          ToolCallEvent, ToolSpec, TurnComplete)
from cooking_agent.providers.fake import ToneTTS
from cooking_agent.recipe import Ingredient, Recipe, Step, parse_ingredient_line

from .settings import WebSettings

log = logging.getLogger(__name__)


@dataclass
class ProviderInfo:
    name: str
    available: bool
    runs: str  # local | cloud | scripted
    sends: str

    def as_dict(self) -> dict:
        return {"name": self.name, "available": self.available, "runs": self.runs, "sends": self.sends}


@dataclass
class ProviderSet:
    mode: str
    llm: object
    new_stt: Callable[[], object]
    new_tts: Callable[[], object]
    import_llm: object = None
    transcriber: object = None
    info: dict[str, ProviderInfo] = field(default_factory=dict)
    # scripted mode: phrases the next bursts of sound are heard as, per user
    voice_scripts: dict[int, collections.deque] = field(default_factory=dict)
    stt_cache: object = None  # live mode: the shared speech recognizer (see new_stt)

    def config(self) -> dict:
        return {"mode": self.mode, **{k: v.as_dict() for k, v in self.info.items()},
                "import_media": bool(self.transcriber) or (self.mode == "live" and bool(os.environ.get("GEMINI_API_KEY")))}


class _UnavailableLLM:
    """Keep saved-recipe cooking available while an AI provider is being configured."""

    def __init__(self, name: str):
        self.name = name

    async def stream(self, system: str, history: list[Message], tools: list[ToolSpec]) -> AsyncIterator[LLMEvent]:
        text = "The AI model isn't configured yet. You can still cook from your recipe book and set timers."
        yield TextDelta(text)
        yield TurnComplete(Message("assistant", text))

    async def generate_structured(self, prompt: str, schema: Type[M], media=None) -> M:
        raise RuntimeError("The AI model isn't configured yet.")


# ======================================================================= scripted
_UNHEARD = "\x00unheard"


class ScriptedVoiceSTT:
    """Hears each burst of sound (energy above a floor, then 600 ms of quiet) as
    the next phrase queued for this user; with nothing queued, says it heard
    something it can't understand. Lets browser voice flows be tested end to
    end with a fake microphone."""

    name = "scripted-stt"

    def __init__(self, phrases: collections.deque, threshold_dbfs: float = -45.0, min_speech_ms: int = 160,
                 end_silence_ms: int = 600):
        self.phrases = phrases
        self.threshold = 10 ** (threshold_dbfs / 20)
        self.min_speech_ms = min_speech_ms
        self.end_silence_ms = end_silence_ms

    async def stream(self, audio: AsyncIterator[bytes]) -> AsyncIterator[SttEvent]:
        speech_ms = silence_ms = 0
        in_speech = False
        async for frame in audio:
            ms = len(frame) // 32  # 16 kHz PCM16: 32 bytes per ms
            if pcm_rms(frame) > self.threshold:
                speech_ms += ms
                silence_ms = 0
                if not in_speech and speech_ms >= self.min_speech_ms:
                    in_speech = True
                    yield SttEvent("speech_started")
            else:
                silence_ms += ms
                if in_speech and silence_ms >= self.end_silence_ms:
                    in_speech = False
                    speech_ms = 0
                    text = self.phrases.popleft() if self.phrases else _UNHEARD
                    if text != _UNHEARD:
                        yield SttEvent("partial", text)
                    yield SttEvent("final", text)
                elif not in_speech and silence_ms > 300:
                    speech_ms = 0


def _scripted_tts() -> ToneTTS:
    # ~45 ms of tone per character, about a speaking pace, quiet and low
    return ToneTTS(ms_per_char=45.0, amplitude=0.02, chunk_ms=100)


# -- a template recipe writer ------------------------------------------------------
_TEMPLATES: list[tuple[tuple[str, ...], dict]] = [
    (("rice", "pulao", "biryani"), {
        "ingredients": ["1 cup basmati rice", "2 cups water", "1 tablespoon ghee", "1 teaspoon cumin seeds",
                        "1 onion, thinly sliced", "1/2 teaspoon salt"],
        "prep": ["Rinse the rice until the water runs clear, then soak it for 20 minutes.", "Slice the onion."],
        "steps": ["Heat the ghee in a pot over medium heat.", "Add the cumin seeds and let them sizzle for 30 seconds.",
                  "Add the onion and fry for 5 minutes until golden.", "Add the drained rice, water and salt and bring to a boil.",
                  "Cover and simmer on low for 12 minutes.", "Rest for 5 minutes, then fluff with a fork."]}),
    (("dal", "lentil", "sambar"), {
        "ingredients": ["1 cup toor dal", "3 cups water", "1/2 teaspoon turmeric", "1 tomato, chopped",
                        "1 tablespoon ghee", "1 teaspoon cumin seeds", "2 cloves garlic, sliced", "1 teaspoon salt"],
        "prep": ["Rinse the dal twice.", "Chop the tomato and slice the garlic."],
        "steps": ["Pressure cook the dal with the water and turmeric for 15 minutes.", "Mash the dal lightly and add the tomato and salt.",
                  "Simmer for 10 minutes.", "Heat the ghee, fry the cumin seeds and garlic for 1 minute.",
                  "Pour the tempering over the dal and stir."]}),
    (("pasta", "spaghetti", "noodle"), {
        "ingredients": ["200 g spaghetti", "2 tablespoons olive oil", "3 cloves garlic, sliced", "1 can chopped tomatoes",
                        "1 teaspoon salt", "1 handful basil leaves"],
        "prep": ["Slice the garlic.", "Put a large pot of water on to boil."],
        "steps": ["Cook the spaghetti in salted boiling water for 10 minutes.", "Warm the olive oil and fry the garlic for 1 minute.",
                  "Add the tomatoes and simmer for 8 minutes.", "Toss the drained pasta with the sauce and basil."]}),
    (("curry", "masala", "korma", "paneer", "chicken"), {
        "ingredients": ["2 tablespoons oil", "1 onion, finely chopped", "1 tablespoon ginger garlic paste",
                        "2 tomatoes, pureed", "1 teaspoon garam masala", "1/2 teaspoon chilli powder",
                        "250 g paneer, cubed", "1/2 cup cream", "1 teaspoon salt"],
        "prep": ["Finely chop the onion.", "Puree the tomatoes.", "Cube the paneer."],
        "steps": ["Heat the oil and fry the onion for 8 minutes until golden.", "Add the ginger garlic paste and fry for 1 minute.",
                  "Add the tomato puree, chilli powder and salt and cook for 10 minutes.", "Stir in the paneer and garam masala.",
                  "Add the cream and simmer for 3 minutes."]}),
    (("kheer", "pudding", "dessert"), {
        "ingredients": ["1 litre milk", "1/4 cup rice, washed", "1/3 cup sugar", "4 cardamom pods, crushed",
                        "10 cashews, chopped"],
        "prep": ["Wash the rice.", "Crush the cardamom and chop the cashews."],
        "steps": ["Bring the milk to a boil in a heavy pot.", "Add the rice and simmer for 40 minutes, stirring often.",
                  "Stir in the sugar and cardamom and cook for 5 minutes.", "Scatter the cashews over and serve warm or chilled."]}),
]
_GENERIC = {
    "ingredients": ["2 tablespoons oil", "1 onion, chopped", "2 cloves garlic, minced", "2 cups mixed vegetables, chopped",
                    "1 teaspoon salt", "1/2 teaspoon black pepper"],
    "prep": ["Chop the onion and vegetables.", "Mince the garlic."],
    "steps": ["Heat the oil in a pan over medium heat.", "Fry the onion and garlic for 4 minutes.",
              "Add the vegetables and cook for 10 minutes, stirring now and then.", "Season with salt and pepper and serve."],
}
_DEMO_ALTERNATIVES = {"milk": "water", "cream": "water", "ghee": "vegetable oil", "butter": "vegetable oil",
                      "paneer": "tofu"}


def template_recipe(dish: str, servings: int, avoid: list[str], pantry: list[str]) -> Recipe:
    d = dish.lower()
    tpl = next((t for keys, t in _TEMPLATES if any(k in d for k in keys)), _GENERIC)
    ings = [parse_ingredient_line(line) for line in tpl["ingredients"]]
    for p in pantry[:3]:  # cook with what they have
        if not any(p.lower() in i.name.lower() for i in ings):
            ings.append(Ingredient(name=p.lower(), quantity=None, unit=None, note="from your pantry"))
    prep, steps = list(tpl["prep"]), list(tpl["steps"])
    if avoid:
        adjusted = []
        for item in ings:
            name = item.name.casefold()
            if name not in avoid:
                adjusted.append(item)
                continue
            replacement = _DEMO_ALTERNATIVES.get(name)
            if replacement in avoid:
                replacement = None
            match = re.compile(rf"\b{re.escape(name)}\b", re.I)
            if replacement:
                adjusted.append(item.model_copy(update={"name": replacement}))
                prep = [match.sub(replacement, line) for line in prep]
                steps = [match.sub(replacement, line) for line in steps]
            else:
                prep = [line for line in prep if not match.search(line)]
                steps = [line for line in steps if not match.search(line)]
        if adjusted and steps:
            ings = adjusted
        else:
            # Let the regular dietary warnings stand if the demo template cannot be adapted.
            prep, steps = tpl["prep"], tpl["steps"]
    ings = [i.model_copy(update={"original": None}) for i in ings]
    return Recipe(title=dish.strip().title() or "Simple Supper", servings=servings, ingredients=ings,
                  prep=[Step(instruction=s) for s in prep], steps=[Step(instruction=s) for s in steps])


_SWAPS = {"ghee": "butter", "butter": "ghee", "cream": "milk", "paneer": "tofu", "cashews": "almonds",
          "onion": "shallot", "milk": "oat milk", "yogurt": "buttermilk", "lemon": "lime"}


def _strip_note(text: str) -> str:
    return re.sub(r"^\[[^\]]*\]\s*", "", text).strip()


class ScriptedLLM:
    """Rule-based stand-in for the conversation model (scripted mode)."""

    name = "scripted-llm"
    tool_history = False

    async def stream(self, system: str, history: list[Message], tools: list[ToolSpec]) -> AsyncIterator[LLMEvent]:
        names = {t.name for t in tools}
        last = history[-1]
        items: list = []
        if last.role == "tool":
            items = [self._describe(r.name, r.result) for r in last.tool_results]
        elif last.role == "user":
            items = self._understand(_strip_note(last.text), names, system)
        text_out, calls = [], []
        for item in items:
            if isinstance(item, ToolCall):
                calls.append(item)
                yield ToolCallEvent(item)
            else:
                for word in item.split(" "):
                    text_out.append(word + " ")
                    yield TextDelta(word + " ")
                    await asyncio.sleep(0)
        yield TurnComplete(Message("assistant", "".join(text_out).strip(), calls))

    def _understand(self, said: str, tools: set[str], system: str) -> list:
        t = said.lower().strip(" .!?")

        def call(name: str, **args) -> list:
            return [ToolCall(name, args)] if name in tools else ["I can't do that right now."]

        if m := re.match(r"^(?:please\s+)?(?:find|make|cook|give)\s+(?:me\s+)?(?:a\s+)?(?:recipe\s+for\s+)?(.+?)"
                         r"(?:\s+for\s+(\d+|two|three|four|five|six)(?:\s+people)?)?$", t):
            n = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6}.get(m.group(2) or "", None)
            if n is None and m.group(2):
                n = int(m.group(2))
            dish = re.sub(r"^(?:some|an?)\s+", "", m.group(1))
            return ["Sure, let me find a recipe for that.", *call("get_recipe", dish=dish, **({"servings": n} if n else {}))]
        if re.search(r"\bsave (?:this|it)\b.*\b(?:my|own) recipe\b|\bsave this recipe\b", t):
            return call("save_recipe")
        if m := re.match(r"^(?:use|swap in)\s+(.+?)\s+instead of\s+(?:the\s+)?(.+)$", t):
            return call("substitute_ingredient", ingredient=m.group(2), replacement=m.group(1))
        if m := re.match(r"^(?:swap|replace)\s+(?:the\s+)?(.+?)\s+(?:for|with)\s+(.+)$", t):
            return call("substitute_ingredient", ingredient=m.group(1), replacement=m.group(2))
        if m := re.match(r"^i (?:don'?t|do not) have (?:any\s+)?(.+)$", t):
            x = m.group(1).strip()
            return call("substitute_ingredient", ingredient=x, replacement=_SWAPS.get(x, "oil"))
        if m := re.match(r"^(?:leave out|skip|remove|take out|no)\s+(?:the\s+)?(.+?)(?:\s+please)?$", t):
            return call("change_recipe", action="remove_ingredient", ingredient=m.group(1))
        if m := re.match(r"^(double|halve|half)\s+(?:the\s+)?(.+)$", t):
            return call("change_recipe", action="change_amount", ingredient=m.group(2),
                        amount="double" if m.group(1) == "double" else "half")
        if m := re.match(r"^(?:use\s+)?(more|less)\s+(.+)$", t):
            return call("change_recipe", action="change_amount", ingredient=m.group(2), amount=m.group(1))
        if m := re.match(r"^add\s+(.+)$", t):
            return call("change_recipe", action="add_ingredient", ingredient=m.group(1))
        if m := re.match(r"^change step (\d+) to (.+)$", t):
            return call("change_recipe", action="change_step", step_number=int(m.group(1)), text=m.group(2))
        if m := re.match(r"^i'?m allergic to (.+)$", t):
            return call("remember_preference", category="allergy", value=m.group(1))
        if m := re.match(r"^(?:do i have|search|find in) (?:a |any )?(?:my )?recipes? (?:for|with|about) (.+)$", t):
            return call("search_my_recipes", query=m.group(1))
        if re.match(r"^(how|what|why|when|which|can|should|is|do|does|will|could)\b", t) or said.endswith("?"):
            return [self._answer(t, system)]
        return ["Sorry, I didn't catch that. In demo mode try 'make jeera rice', 'next', "
                "'use butter instead of ghee' or 'read the ingredients'."]

    @staticmethod
    def _answer(question: str, system: str) -> str:
        m = re.search(r'"recipe_text": "((?:[^"\\]|\\.)*)"', system)
        if not m:
            return "Ask me for a recipe first, then I can answer questions about it."
        text = m.group(1).encode().decode("unicode_escape", errors="ignore")
        words = {w for w in re.findall(r"[a-z]{4,}", question)} - {"what", "should", "does", "this", "that", "with",
                                                                   "long", "much", "many", "when", "know"}
        for line in text.split("\n"):
            if re.match(r"^\d+\.", line) and words & set(re.findall(r"[a-z]{4,}", line.lower())):
                step = re.sub(r"^\d+\.\s*(\[current step\]\s*)?", "", line)
                return f"The recipe says: {step}"
        return "The recipe doesn't say; go by look and taste."

    @staticmethod
    def _describe(name: str, result: dict) -> str:
        if "error" in result:
            return str(result["error"])
        if name == "get_recipe":
            warn = f"Heads up: this recipe {'; '.join(result['warnings'])}. " if result.get("warnings") else ""
            where = "from your recipe book" if result.get("source") == "your recipe book" else "written just now"
            return f"{warn}Here's {result['title']} for {result['servings']}, {where}."
        if name == "substitute_ingredient":
            warn = f" Heads up: it {'; '.join(result['warnings'])}." if result.get("warnings") else ""
            return f"Okay, {result['replacement']} instead of {result['original']}.{warn}"
        if name == "change_recipe":
            if result.get("not_changed"):
                return "You could. Shall I make that change?"
            if "removed" in result:
                return f"Okay, I've taken out the {result['ingredient']}."
            if "added" in result:
                return f"Added {result['added']}."
            if "instruction" in result:
                return f"Step {result['step_number']} now says: {result['instruction']}"
            return f"Okay, now {result.get('line', 'changed')}."
        if name == "save_recipe":
            return f"Saved {result.get('title') or result.get('saved')} to your recipe book."
        if name == "remember_preference":
            return f"Got it, I'll remember {result['remembered']}."
        if name == "search_my_recipes":
            hits = result.get("results") or []
            if not hits:
                return "I couldn't find that in your recipes."
            h = hits[0]
            where = f", step {h['number']}" if h.get("number") else ""
            return f"In {h['title']}{where}: {h['snippet']}"
        if name in ("set_timer", "start_step_timer"):
            return f"Okay, {result.get('name', 'the')} timer started."
        if name == "end_session":
            return "Goodbye, happy cooking!"
        return "Done."

    async def generate_structured(self, prompt: str, schema: Type[M], media=None) -> M:
        name = schema.__name__
        if name == "Recipe":
            dish = re.search(r"recipe for: (.+?)\.\n", prompt)
            servings = re.search(r"Servings: (\d+)", prompt)
            conflict_line = prompt.partition("\nYour previous version included ")[2]
            avoid = [x.strip().casefold() for x in re.findall(r"([^;.(]+) \(conflicts", conflict_line)]
            pantry = re.search(r"cook has on hand[^:]*: ([^.\n]+)", prompt)
            return schema.model_validate(template_recipe(
                dish.group(1) if dish else "Simple supper", int(servings.group(1)) if servings else 4, avoid,
                [p.strip() for p in pantry.group(1).split(",")] if pantry else []).model_dump())
        if name == "BetterOptions":
            return schema.model_validate({"use_instead": "coconut milk", "similar_dish": "vegetable korma",
                                          "pick": "use_instead"})
        if name == "SetupValues":
            from .kitchen.setup import split_values

            answer = json.loads(prompt.rsplit("\n", 1)[-1])["answer"]
            return schema.model_validate({"values": split_values(answer)[:60]})
        if name == "ExtractedRecipe":
            src = prompt.rsplit("\n\n", 1)[-1]
            lines = [x.strip(" -•*\t") for x in src.splitlines() if x.strip(" -•*\t")]
            ings = [x for x in lines if re.match(r"^\d", x)][:30]
            steps = [x for x in lines if x not in ings and len(x.split()) > 3][:30]
            return schema.model_validate({"found": bool(ings and steps), "title": lines[0] if lines else "",
                                          "servings": None, "ingredients": ings, "steps": steps})
        raise RuntimeError(f"the scripted model can't write {name}")


# ======================================================================= construction
def build_providers(settings: WebSettings) -> ProviderSet:
    if settings.mode == "scripted":
        scripts: dict[int, collections.deque] = {}
        llm = ScriptedLLM()
        ps = ProviderSet(
            mode="scripted", llm=llm, new_stt=lambda: None, new_tts=_scripted_tts, import_llm=llm,
            transcriber=None, voice_scripts=scripts,
            info={"llm": ProviderInfo("scripted", True, "scripted", "nothing: replies come from fixed rules on this server"),
                  "stt": ProviderInfo("scripted", True, "scripted",
                                      "nothing: demo mode hears each burst of sound as a queued phrase, it can't understand speech"),
                  "tts": ProviderInfo("scripted", True, "scripted", "nothing: demo mode plays a tone instead of a voice")})
        return ps

    from cooking_agent.config import make_import_llm, make_llm, make_stt, make_tts
    from cooking_agent.media_import import make_transcriber

    s = settings.agent
    cloudflare_ready = bool(os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
                            and os.environ.get("CLOUDFLARE_API_TOKEN", "").strip())
    llm_available = s.llm != "cloudflare" or cloudflare_ready
    llm = make_llm(s) if llm_available else _UnavailableLLM(s.llm)
    import_llm = make_import_llm(s)
    deepgram = bool(os.environ.get("DEEPGRAM_API_KEY"))
    tts_name = s.tts if s.tts != "auto" else ("deepgram" if deepgram else "pyttsx3")
    vendor = "Cloudflare" if s.llm == "cloudflare" else "Google"
    details = f"what you say or type, the recipe and the relevant parts of your profile, to {vendor}" if llm_available else ""
    llm_info = ProviderInfo(s.llm, llm_available, "cloud", details)
    stt_info = ProviderInfo("deepgram", deepgram, "cloud", "your microphone audio while the mic is on, to Deepgram")
    tts_info = (ProviderInfo("deepgram", deepgram, "cloud", "the assistant's replies as text, to Deepgram")
                if tts_name == "deepgram" else
                ProviderInfo("pyttsx3", True, "local", "nothing: this computer's own voice reads the replies"))
    return ProviderSet(mode="live", llm=llm, new_stt=lambda: make_stt(s) if deepgram else None, new_tts=lambda: make_tts(s),
                       import_llm=import_llm, transcriber=make_transcriber(import_llm),
                       info={"llm": llm_info, "stt": stt_info, "tts": tts_info})


def new_stt(ps: ProviderSet, user_id: int):
    """Reuse the Deepgram provider, which opens a connection for each live microphone stream."""
    if ps.mode == "scripted":
        return ScriptedVoiceSTT(ps.voice_scripts.setdefault(user_id, collections.deque()))
    if ps.stt_cache is None:
        ps.stt_cache = ps.new_stt()
    return ps.stt_cache


UNHEARD = _UNHEARD
