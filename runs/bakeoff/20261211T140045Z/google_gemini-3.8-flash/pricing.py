"""Reference-cost helpers for a routed coding agent.

Every model in the pool runs on a free key, so the money actually billed is $0. What we report next to it is
the reference spend: the tokens used, priced at each model's published list price (USD per 1M tokens).

Implement the three functions below exactly as documented. Do not rename them or change their parameters.
Use only the Python standard library.
"""


def reference_cost(usage: dict, price: dict) -> float:
    """Reference cost in USD of one LLM call.

    usage: token counts for the call:
        {"input": prompt tokens NOT read from cache, "cacheRead": prompt tokens read from cache, "output": output tokens}
        A missing key counts as 0.
    price: list price in USD per 1,000,000 tokens: {"input": ..., "cacheRead": ..., "output": ...}
        If "cacheRead" is missing, cached tokens are charged at the "input" price.
        "input" and "output" are always present.

    Returns the cost rounded to 6 decimal places.
    Raises ValueError if any token count or any price is negative.
    """
    for k, v in usage.items():
        if v is not None and v < 0:
            raise ValueError(f"Token count for '{k}' cannot be negative: {v}")

    for k, v in price.items():
        if v is not None and v < 0:
            raise ValueError(f"Price for '{k}' cannot be negative: {v}")

    input_tokens = usage.get("input")
    if input_tokens is None:
        input_tokens = 0

    cache_tokens = usage.get("cacheRead")
    if cache_tokens is None:
        cache_tokens = 0

    output_tokens = usage.get("output")
    if output_tokens is None:
        output_tokens = 0

    if input_tokens < 0 or cache_tokens < 0 or output_tokens < 0:
        raise ValueError("Token counts cannot be negative")

    input_price = price["input"]
    output_price = price["output"]
    cache_price = price.get("cacheRead")
    if cache_price is None:
        cache_price = input_price

    if input_price < 0 or output_price < 0 or cache_price < 0:
        raise ValueError("Prices cannot be negative")

    cost = (input_tokens * input_price + cache_tokens * cache_price + output_tokens * output_price) / 1_000_000
    return round(float(cost), 6)


def price_gap(a: dict, b: dict) -> tuple:
    """How many times dearer the more expensive of two models is, on input and on output separately.

    a, b: price dicts as in reference_cost.
    Returns (input_ratio, output_ratio), each = larger price / smaller price, so each is >= 1.0,
    whichever of a and b is the dearer one. Round each ratio to 2 decimal places.
    Raises ValueError if any of the four input/output prices is zero or negative.
    """
    for p, name in ((a, "a"), (b, "b")):
        for k in ("input", "output"):
            val = p.get(k)
            if val is None or val <= 0:
                raise ValueError(f"Price '{k}' in {name} must be positive, got {val}")

    input_ratio = round(max(a["input"], b["input"]) / min(a["input"], b["input"]), 2)
    output_ratio = round(max(a["output"], b["output"]) / min(a["output"], b["output"]), 2)
    return (input_ratio, output_ratio)


def summarize(calls: list, price: dict) -> dict:
    """Totals for one task run on one model.

    calls: a list of usage dicts (as in reference_cost), one per LLM call, possibly empty.
    Returns:
        {
          "calls": number of calls,
          "input": total uncached prompt tokens,
          "cacheRead": total cached prompt tokens,
          "output": total output tokens,
          "cache_hit_rate": cacheRead / (input + cacheRead), rounded to 4 decimals; None when there are no prompt tokens,
          "reference_usd": sum of reference_cost over the calls, rounded to 6 decimals,
          "billed_usd": 0.0,
        }
    """
    for k, v in price.items():
        if v is not None and v < 0:
            raise ValueError(f"Price for '{k}' cannot be negative: {v}")

    total_input = 0
    total_cache = 0
    total_output = 0
    total_ref = 0.0

    for c in calls:
        cost = reference_cost(c, price)
        total_ref += cost

        inp = c.get("input")
        total_input += 0 if inp is None else inp

        cache = c.get("cacheRead")
        total_cache += 0 if cache is None else cache

        out = c.get("output")
        total_output += 0 if out is None else out

    prompt_tokens = total_input + total_cache
    cache_hit_rate = round(total_cache / prompt_tokens, 4) if prompt_tokens > 0 else None

    return {
        "calls": len(calls),
        "input": total_input,
        "cacheRead": total_cache,
        "output": total_output,
        "cache_hit_rate": cache_hit_rate,
        "reference_usd": round(total_ref, 6),
        "billed_usd": 0.0,
    }
