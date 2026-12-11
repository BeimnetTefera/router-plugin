"""Reference solution (the "oracle") for the bake-off task. Proves the hidden tests can be passed;
never shown to the model. Check: bash scripts/bakeoff.sh --oracle"""


def _nonneg(*xs):
    for x in xs:
        if x < 0:
            raise ValueError(f"negative value: {x}")


def reference_cost(usage: dict, price: dict) -> float:
    i, c, o = usage.get("input", 0), usage.get("cacheRead", 0), usage.get("output", 0)
    pi, po = price["input"], price["output"]
    pc = price.get("cacheRead", pi)
    _nonneg(i, c, o, pi, po, pc)
    return round((i * pi + c * pc + o * po) / 1_000_000, 6)


def price_gap(a: dict, b: dict) -> tuple:
    def ratio(x, y):
        if x <= 0 or y <= 0:
            raise ValueError("prices must be positive")
        return round(max(x, y) / min(x, y), 2)
    return ratio(a["input"], b["input"]), ratio(a["output"], b["output"])


def summarize(calls: list, price: dict) -> dict:
    i = sum(u.get("input", 0) for u in calls)
    c = sum(u.get("cacheRead", 0) for u in calls)
    o = sum(u.get("output", 0) for u in calls)
    return {
        "calls": len(calls), "input": i, "cacheRead": c, "output": o,
        "cache_hit_rate": round(c / (i + c), 4) if i + c else None,
        "reference_usd": round(sum(reference_cost(u, price) for u in calls), 6),
        "billed_usd": 0.0,
    }
