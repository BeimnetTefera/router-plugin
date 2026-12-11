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
    input_tokens = usage.get("input", 0)
    cache_tokens = usage.get("cacheRead", 0)
    output_tokens = usage.get("output", 0)

    if input_tokens < 0 or cache_tokens < 0 or output_tokens < 0:
        raise ValueError("token counts must not be negative")

    p_input = price["input"]
    p_output = price["output"]
    if p_input < 0 or p_output < 0:
        raise ValueError("prices must not be negative")

    p_cache = price.get("cacheRead", p_input)
    if p_cache < 0:
        raise ValueError("prices must not be negative")

    cost = (
        input_tokens * p_input
        + cache_tokens * p_cache
        + output_tokens * p_output
    ) / 1_000_000
    return round(cost, 6)


def price_gap(a: dict, b: dict) -> tuple:
    """How many times dearer the more expensive of two models is, on input and on output separately.

    a, b: price dicts as in reference_cost.
    Returns (input_ratio, output_ratio), each = larger price / smaller price, so each is >= 1.0,
    whichever of a and b is the dearer one. Round each ratio to 2 decimal places.
    Raises ValueError if any of the four input/output prices is zero or negative.
    """
    p_a_input = a["input"]
    p_a_output = a["output"]
    p_b_input = b["input"]
    p_b_output = b["output"]

    for p in (p_a_input, p_a_output, p_b_input, p_b_output):
        if p <= 0:
            raise ValueError("input/output prices must be positive")

    input_ratio = round(max(p_a_input, p_b_input) / min(p_a_input, p_b_input), 2)
    output_ratio = round(max(p_a_output, p_b_output) / min(p_a_output, p_b_output), 2)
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
    total_input = 0
    total_cache = 0
    total_output = 0

    for call in calls:
        total_input += call.get("input", 0)
        total_cache += call.get("cacheRead", 0)
        total_output += call.get("output", 0)

    prompt_tokens = total_input + total_cache
    if prompt_tokens == 0:
        cache_hit_rate = None
    else:
        cache_hit_rate = round(total_cache / prompt_tokens, 4)

    reference_usd = round(sum(reference_cost(call, price) for call in calls), 6)

    return {
        "calls": len(calls),
        "input": total_input,
        "cacheRead": total_cache,
        "output": total_output,
        "cache_hit_rate": cache_hit_rate,
        "reference_usd": reference_usd,
        "billed_usd": 0.0,
    }
