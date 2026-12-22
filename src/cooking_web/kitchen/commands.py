"""Instant commands the web app adds on top of the CLI's (``cooking_agent.commands``):
the prep flow, reading aloud, "save as my recipe", fillers that resume an
interrupted reading, and recipe-builder dictation ("add two cloves of
garlic", "change that to one", "read the ingredients back", "remove the last
step"). Matched in code, so they work the same with or without a model.
"""

from __future__ import annotations

import re
from typing import Optional

from cooking_agent.commands import CommandMatch, _minutes, _normalise, words_to_digits
from cooking_agent.providers.base import ToolCall
from cooking_agent.state import Awaiting, CookingPhase

from .session import WebCookingSession, WebDraft


def _call(tool: str, **args) -> CommandMatch:
    return CommandMatch([ToolCall(tool, args)])


def _p(pattern: str) -> re.Pattern:
    return re.compile(pattern)


FILLER = _p(r"(?:hmm+|hm+|um+|uh+|wait|sorry|go on|carry on|continue|keep going|go ahead|what|pardon|"
            r"sorry what was that|keep reading|continue reading|go on reading|ok go on|okay go on|okay|ok)")
DROP = _p(r"(?:stop|stop reading|skip|skip it|that's enough|thats enough|enough|never ?mind|cancel|quiet|shush)")
_YES = _p(r"(?:(?:yes|yeah|yep|yup|sure|ok|okay|alright|please|go ahead|do it|sounds good|of course)\s*)+")
_NO = _p(r"(?:(?:no|nope|nah|no thanks|no thank you|not now)\s*)+")
_HAVE_ALL = _p(r"(?:no |nope )?(?:that's everything|thats everything|i have everything|i've got everything|"
               r"i have it all|got it all|all good|nothing|nothing else|no changes|that's all|thats all|"
               r"looks good|i'm good|im good|all set)")
_READ = _p(r"(?:can you |could you |please )?(?:read|tell me|say|list|go through|what are)(?: me| us)?(?: out| through)?"
           r"(?: the| all the| all)? (?P<part>ingredients|ingredient list|prep|prep jobs|preparation|steps|method|"
           r"recipe|whole recipe|full recipe)(?: again| out| back| aloud| out loud| please| for me)*")
_WHAT_NEED = _p(r"what do i need|what do we need|what will i need|what's in it|whats in it")
_START = _p(r"(?:(?:ok|okay|alright|right) )?(?:let's |lets |let us |we can |i'm ready to |im ready to )?"
            r"(?:start|begin) (?:cooking|the cooking|the recipe|step 1|with step 1)(?: now)?|let's cook|lets cook|"
            r"let's get cooking|lets get cooking|skip (?:the )?prep|start cooking")
_PREP = _p(r"(?:please )?(?:walk me through|help me with|help me|take me through|let's do|lets do|start|do) "
           r"(?:the )?(?:prep|prepping|preparation)(?: please)?|help me prep|help|walk me through it|"
           r"talk me through it|let's prep|lets prep")
_PREPPED = _p(r"(?:yes |yeah |yep )?(?:it's|its|it is|everything's|everythings|all|i'm|im|we're|were) "
              r"(?:prepped|ready|done|all prepped)|(?:yes |yeah )?ready|(?:yes |yeah )?let's start|lets start|"
              r"(?:yes|yeah|yep)")
_NOT_YET = _p(r"not yet|give me (?:a |1 )?(?:minute|moment|second|sec)|hold on|wait|later|not now|in a minute")
_SAVE_AS_MINE = _p(r"save (?:this|it|that|the changes|my changes|this version)(?: as| to)? (?:my|a new|as my)? ?"
                   r"(?:own )?(?:recipe|copy|version|recipes|recipe book)|save as my recipe|save my version|"
                   r"save (?:this|it) for me")
_NEXT_WORD = _p(r"next|next 1|next prep|next job|done|i'm done|im done|ready|continue|finished|ok done|okay done")
_TIMER_TARGET = r"(?:the |my )?(?:(?P<name>.+?) )?timer"
_PAUSE_RESUME = _p(rf"(?P<action>pause|resume) {_TIMER_TARGET}(?: please)?")
_EXTEND_TIMER = _p(rf"extend {_TIMER_TARGET} by (?P<duration>.+?)(?: please)?")
_ADD_TIMER_TIME = _p(rf"add (?P<duration>.+?) to {_TIMER_TARGET}(?: please)?")
_COMMUNITY_SEARCH = _p(r"(?:search|ask) (?:the )?community(?: recipes)? (?:for|about) (?P<query>.+)")
_LIST_PANTRY = _p(r"(?:(?:go through|look through|check|read(?: out)?|list|tell me about) (?:my |the )?"
                  r"(?:saved |usual )?pantry(?: staples| ingredients)?(?: for me| out loud| aloud)?|"
                  r"(?:(?:tell me |show me )?what(?:'s|s| is) in|what do i (?:usually )?have in) "
                  r"(?:my |the )?(?:saved |usual )?pantry)")


def _adjust_timer(text: str) -> Optional[CommandMatch]:
    if m := _PAUSE_RESUME.fullmatch(text):
        return _call("adjust_timer", action=m["action"], name=m["name"])
    if m := (_EXTEND_TIMER.fullmatch(text) or _ADD_TIMER_TIME.fullmatch(text)):
        minutes = _minutes(m["duration"])
        if minutes is not None:
            return _call("adjust_timer", action="extend", name=m["name"], seconds=minutes * 60)
    return None


def match_web_command(raw: str, s: WebCookingSession, awaiting: Optional[Awaiting], *, reading_pending: bool,
                      builder: bool) -> Optional[CommandMatch]:
    t = _normalise(raw)
    if not t:
        return None
    if timer := _adjust_timer(t):
        return timer
    if _LIST_PANTRY.fullmatch(t):
        return _call("list_pantry")
    if builder and s.draft is not None:
        return match_dictation(raw, s.draft, awaiting)
    if search := _COMMUNITY_SEARCH.fullmatch(t):
        return _call("search_community_recipes", query=search["query"])
    if reading_pending:
        if FILLER.fullmatch(t):
            return CommandMatch([], reply=None, keep_open=True)  # resumed by the agent
    if s.recipe is None:
        return None
    if _SAVE_AS_MINE.fullmatch(t):
        return _call("save_recipe")
    m = _READ.fullmatch(t)
    if m:
        part = m.group("part")
        part = ("ingredients" if part.startswith("ingredient") else "prep" if part.startswith("prep") else
                "steps" if part in ("steps", "method") else "all")
        return _call("read_recipe", part=part)
    if _WHAT_NEED.fullmatch(t):
        return _call("read_recipe", part="ingredients")
    not_started = s.phase is CookingPhase.PREVIEW
    if not_started and _START.fullmatch(t):
        return _call("start_cooking")
    if not_started and not s.prep_active and _PREP.fullmatch(t):
        return _call("start_prep")
    if awaiting is Awaiting.READ_INGREDIENTS:
        if _YES.fullmatch(t):
            return _call("read_recipe", part="ingredients")
        if _NO.fullmatch(t) or _HAVE_ALL.fullmatch(t):
            return _call("ask_prep_question")
    if awaiting is Awaiting.INGREDIENT_CHECK and (_NO.fullmatch(t) or _HAVE_ALL.fullmatch(t)):
        return _call("ask_prep_question")
    if awaiting is Awaiting.PREP_QUESTION:
        if _PREP.fullmatch(t):
            return _call("start_prep")
        if _NOT_YET.fullmatch(t):
            return CommandMatch([], reply="No problem, take your time. Say \"let's start cooking\" when you're ready.")
        if _NO.fullmatch(t):
            return CommandMatch([], reply="No problem. Say \"walk me through the prep\", or \"let's start cooking\" "
                                          "when you're ready.")
        if _PREPPED.fullmatch(t):
            return _call("start_cooking")
    if awaiting is Awaiting.NEXT_PREP and (_YES.fullmatch(t) or _NEXT_WORD.fullmatch(t)):
        return _call("next_prep")
    if s.prep_active and _NEXT_WORD.fullmatch(t):
        if s.prep_index >= len(s.prep_steps()):  # prep finished: "ready" starts cooking
            return _call("start_cooking")
        return _call("next_prep")
    if not_started and not s.prep_active and (_NEXT_WORD.fullmatch(t) or t in ("next step", "the next step")):
        # In preview a bare "next"/"ready" doesn't start cooking: it asks about prep first.
        return _call("ask_prep_question")
    return None


# ------------------------------------------------------------------ dictation
_ADD_STEP = _p(r"(?:add (?:a |another |the )?(?:step|instruction)|(?:the )?next step is|then|step|new step)[:, ]+(?P<x>.+)")
_ADD_PREP = _p(r"(?:add (?:a |another )?prep(?: job| step)?|prep(?: job)?)[:, ]+(?P<x>.+)")
_ADD_ING = _p(r"(?:add|plus|and|also|ingredient)[:, ]+(?P<x>.+)")
_TITLE = _p(r"(?:call it|name it|the (?:title|name) is|title|rename it(?: to)?|it's called|its called)[:, ]+(?P<x>.+)")
_SERVES = _p(r"(?:it )?(?:serves|feeds|makes|for) (?P<n>\d+)(?: people| servings| portions| persons)?")
_CHANGE = _p(r"(?:change|make|correct|fix) (?:that|it|the last (?:one|1|ingredient|step)|this)(?: to| into)? (?P<x>.+)")
_REMOVE_LAST = _p(r"(?:remove|delete|drop|scrap|undo) (?:the )?last (?P<what>step|ingredient|prep(?: job| step)?|one|1|thing)")
_REMOVE_N = _p(r"(?:remove|delete|drop) (?P<what>step|ingredient|prep(?: job| step)?) (?:number )?(?P<n>\d+)")
_REMOVE_NAME = _p(r"(?:remove|delete|drop|take out) (?:the )?(?P<x>[a-z ]+)")
_READ_BACK = _p(r"(?:read|tell me|say|go through)(?: me)?(?: back)? (?:the |all the |it |everything)?(?P<part>ingredients|steps|prep|recipe|"
                r"whole thing|everything|it|all)?(?: back)?(?: to me| please| again)*|read it back|read back")
_SAVE_DRAFT = _p(r"(?:that's it |thats it |that's all |thats all |done |i'm done |im done |ok |okay )*(?:save it|save the recipe|"
                 r"save this|save my recipe|save)(?: please| now)?")


def match_dictation(raw: str, d: WebDraft, awaiting: Optional[Awaiting]) -> Optional[CommandMatch]:
    t = " ".join(words_to_digits(raw.lower().replace("’", "'").strip(" .!?")).split())
    tn = _normalise(raw)
    if awaiting is Awaiting.DRAFT_SAVE or d.pending_save:
        if _YES.fullmatch(tn) or tn in ("save it", "yes save it"):
            return _call("save_dictated_recipe", confirm=True)
        if _NO.fullmatch(tn):
            return _call("draft_cancel_save")
    if _SAVE_DRAFT.fullmatch(tn):
        return _call("save_dictated_recipe")
    if m := _READ_BACK.fullmatch(tn):
        part = m.group("part") or "all"
        part = part if part in ("ingredients", "steps", "prep") else "all"
        return _call("draft_read", part=part)
    if m := _REMOVE_LAST.fullmatch(tn):
        what = m.group("what")
        what = "last" if what in ("one", "1", "thing") else what.split()[0]
        return _call("draft_remove", what=what, number=None)
    if m := _REMOVE_N.fullmatch(tn):
        return _call("draft_remove", what=m.group("what").split()[0], number=int(m.group("n")))
    if m := _TITLE.fullmatch(t):
        return _call("draft_set", title=m.group("x").strip().title())
    if m := _SERVES.fullmatch(tn):
        return _call("draft_set", servings=int(m.group("n")))
    if m := _CHANGE.fullmatch(t):
        return _call("draft_change_last", text=m.group("x"))
    if m := _ADD_PREP.fullmatch(t):
        return _call("draft_add", prep=[_sentence(m.group("x"))])
    if m := _ADD_STEP.fullmatch(t):
        return _call("draft_add", steps=[_sentence(m.group("x"))])
    if m := _ADD_ING.fullmatch(t):
        return _call("draft_add", ingredients=[m.group("x").strip()])
    if m := _REMOVE_NAME.fullmatch(tn):
        return _call("draft_remove", what="name", name=m.group("x").strip())
    return None


def _sentence(text: str) -> str:
    text = text.strip()
    if not text:
        return text
    text = text[0].upper() + text[1:]
    return text if text.endswith((".", "!", "?")) else text + "."
