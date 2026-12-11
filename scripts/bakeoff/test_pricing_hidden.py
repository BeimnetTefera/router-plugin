# Hidden tests for the coding bake-off (scripts/bakeoff.sh). The model never sees this file: it is copied
# into the work folder only after Pi has finished, like SWE-rebench's graded tests.
import pytest

from pricing import price_gap, reference_cost, summarize

FLASH = {"input": 0.75, "cacheRead": 0.075, "output": 3.75}
LIGHTNING = {"input": 0.05, "cacheRead": 0.01, "output": 0.16}


def test_cost_basic():
    assert reference_cost({"input": 1_000_000, "output": 0}, FLASH) == 0.75


def test_cost_all_parts():
    u = {"input": 20_000, "cacheRead": 60_000, "output": 500}
    assert reference_cost(u, FLASH) == round((20_000 * 0.75 + 60_000 * 0.075 + 500 * 3.75) / 1e6, 6)


def test_cost_missing_keys_count_as_zero():
    assert reference_cost({}, FLASH) == 0.0
    assert reference_cost({"output": 1000}, FLASH) == 0.00375


def test_cost_cache_price_missing_uses_input_price():
    p = {"input": 2.0, "output": 10.0}
    assert reference_cost({"cacheRead": 500_000}, p) == 1.0


def test_cost_rounds_to_6_places():
    assert reference_cost({"input": 1}, {"input": 0.15, "output": 0.47}) == 0.0


def test_cost_negative_raises():
    with pytest.raises(ValueError):
        reference_cost({"input": -1}, FLASH)
    with pytest.raises(ValueError):
        reference_cost({"input": 1}, {"input": -0.1, "output": 1})


def test_gap_either_order():
    assert price_gap(FLASH, LIGHTNING) == (15.0, 23.44)
    assert price_gap(LIGHTNING, FLASH) == (15.0, 23.44)


def test_gap_equal_prices():
    assert price_gap(FLASH, dict(FLASH)) == (1.0, 1.0)


def test_gap_zero_price_raises():
    with pytest.raises(ValueError):
        price_gap({"input": 0, "output": 1}, FLASH)


def test_summarize_totals():
    calls = [{"input": 30_000, "output": 200}, {"input": 1_000, "cacheRead": 30_000, "output": 100}]
    s = summarize(calls, FLASH)
    assert s["calls"] == 2
    assert (s["input"], s["cacheRead"], s["output"]) == (31_000, 30_000, 300)
    assert s["cache_hit_rate"] == round(30_000 / 61_000, 4)
    assert s["reference_usd"] == round(reference_cost(calls[0], FLASH) + reference_cost(calls[1], FLASH), 6)
    assert s["billed_usd"] == 0.0


def test_summarize_empty():
    s = summarize([], FLASH)
    assert s["calls"] == 0 and s["reference_usd"] == 0.0 and s["cache_hit_rate"] is None
