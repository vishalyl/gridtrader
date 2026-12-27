"""Champion and challenger. A challenger replaces the champion only on clear recent evidence:
over the latest 28 scored days its mean pinball loss is at least 2% lower, the bootstrap
probability of being better is at least 0.9, and its 80% coverage is within 72% to 88%.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

WINDOW = 28
MIN_GAIN = 0.02
MIN_PROBABILITY = 0.9
COVERAGE_BAND = (0.72, 0.88)


@dataclass(frozen=True)
class Decision:
    switched: bool
    reason: str


def decide(champion_loss: np.ndarray, challenger_loss: np.ndarray, challenger_coverage: float,
           draws: int = 2000, seed: int = 0) -> Decision:
    """`*_loss` are daily mean pinball losses, newest last."""
    a, b = champion_loss[-WINDOW:], challenger_loss[-WINDOW:]
    if len(a) < WINDOW:
        return Decision(False, f"only {len(a)} scored days, {WINDOW} needed")
    gain = 1 - b.mean() / a.mean()
    index = np.random.default_rng(seed).integers(0, len(a), (draws, len(a)))
    probability = float(np.mean(b[index].mean(axis=1) < a[index].mean(axis=1)))
    facts = f"gain {gain:+.1%}, P(better) {probability:.2f}, coverage {challenger_coverage:.0%}"
    ok = (gain >= MIN_GAIN and probability >= MIN_PROBABILITY
          and COVERAGE_BAND[0] <= challenger_coverage <= COVERAGE_BAND[1])
    return Decision(bool(ok), facts)
