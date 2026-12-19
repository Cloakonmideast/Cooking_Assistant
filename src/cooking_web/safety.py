"""Dietary checks run in code against the cook's profile, independent of
anything a model says (the same ``find_conflicts`` the CLI uses)."""

from __future__ import annotations

from cooking_agent.dietary import DIETS, find_conflicts, requested_words
from cooking_agent.preferences import diets_in, prefer_eggetarian


def conflicts(profile: dict, names: list[str], request: str = "") -> list:
    wanted = prefer_eggetarian(diets_in(" ".join(profile.get("diet", []))) | diets_in(request))
    diets = sorted(d for d in wanted if d in DIETS)
    if not (profile.get("allergy") or profile.get("condition") or diets):
        return []
    return find_conflicts(names, allergies=profile.get("allergy", []), conditions=profile.get("condition", []),
                          diets=diets, diet_allowed=requested_words(request, diets))


def warnings(profile: dict, names: list[str], request: str = "") -> list[str]:
    """'contains paneer (conflicts with lactose intolerance)', one per conflicting ingredient."""
    return [f"contains {c.message()}" for c in conflicts(profile, names, request)]
