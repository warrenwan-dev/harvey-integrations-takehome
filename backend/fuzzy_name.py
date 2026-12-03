"""Subsequence scoring for a file name search.

Query characters must appear in order. Consecutive letters, the start of the
name, and word boundaries score higher than the same letters spread apart.
"""

from __future__ import annotations

from typing import Callable, Optional, Sequence, TypeVar

T = TypeVar("T")

_NEG = -1_000_000_000


def fuzzy_name_score(query: str, name: str) -> Optional[int]:
    needle = query.strip().casefold()
    if not needle:
        return 0

    folded = name.casefold()
    best = [_NEG] * (len(needle) + 1)
    last = [-1] * (len(needle) + 1)
    best[0] = 0

    for index, character in enumerate(folded):
        for length in range(len(needle), 0, -1):
            if character != needle[length - 1] or best[length - 1] == _NEG:
                continue
            points = 8
            if index == 0:
                points += 12
            elif _is_name_boundary(name, index):
                points += 10
            previous = last[length - 1]
            if length > 1 and previous == index - 1:
                points += 10
            elif previous >= 0:
                points -= min(index - previous - 1, 8)
            elif index > 0:
                points -= min(index, 8)
            score = best[length - 1] + points
            if score > best[length]:
                best[length] = score
                last[length] = index

    if best[len(needle)] == _NEG:
        return None
    return best[len(needle)]


def _is_name_boundary(name: str, index: int) -> bool:
    previous = name[index - 1]
    if previous in " .-_/":
        return True
    current = name[index]
    previous_is_lower = previous == previous.lower() and previous != previous.upper()
    current_is_upper = current == current.upper() and current != current.lower()
    return previous_is_lower and current_is_upper


def rank_by_fuzzy_name(
    items: Sequence[T],
    query: str,
    *,
    name_of: Callable[[T], str],
    tie_key: Callable[[T], tuple],
) -> list[T]:
    """Highest scores first. `tie_key` breaks equal scores, then original order."""
    trimmed = query.strip()
    if not trimmed:
        return list(items)

    scored: list[tuple[T, int, int]] = []
    for index, item in enumerate(items):
        score = fuzzy_name_score(trimmed, name_of(item))
        if score is not None:
            scored.append((item, score, index))
    scored.sort(key=lambda row: (-row[1], tie_key(row[0]), row[2]))
    return [row[0] for row in scored]
