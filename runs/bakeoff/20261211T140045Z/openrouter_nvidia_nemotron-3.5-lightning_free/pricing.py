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
    # Get token counts, defaulting missing keys to 0
    input_tokens = usage.get("input", 0)
    cache_read_tokens = usage.get("cacheRead", 0)
    output_tokens = usage.get("output", 0)

    # Validate token counts - no negative values
    if input_tokens < 0 or cache_read_tokens < 0 or output_tokens < 0:
        raise ValueError("Token counts must be non-negative")

    # Get prices - input and output are always present
    input_price = price["input"]
    output_price = price["output"]

    # cacheRead price: if missing in price dict, use input price
    cache_read_price = price.get("cacheRead", input_price)

    # Validate prices - no negative or zero values
    if input_price < 0 or cache_read_price < 0 or output_price < 0:
        raise ValueError("Prices must be non-negative")

    # Calculate cost
    cost = (
        input_tokens * input_price
        + cache_read_tokens * cache_read_price
        + output_tokens * output_price
    ) / 1_000_000

    return round(cost, 6)


def price_gap(a: dict, b: dict) -> tuple:
    """How many times dearer the more expensive of two models is, on input and on output separately.

    a, b: price dicts as in reference_cost.
    Returns (input_ratio, output_ratio), each = larger price / smaller price, so each is >= 1.0,
    whichever of a and b is the dearer one. Round each ratio to 2 decimal places.
    Raises ValueError if any of the four input/output prices is zero or negative.
    """
    # Validate all four prices - must be positive (not zero or negative)
    prices = [a["input"], a["output"], b["input"], b["output"]]
    for p in prices:
        if p <= 0:
            raise ValueError("All input/output prices must be positive")

    # Calculate input ratio: larger / smaller
    input_ratio = max(a["input"], b["input"]) / min(a["input"], b["input"])
    input_ratio = round(input_ratio, 2)

    # Calculate output ratio: larger / smaller
    output_ratio = max(a["output"], b["output"]) / min(a["output"], b["output"])
    output_ratio = round(output_ratio, 2)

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
    num_calls = len(calls)

    # Sum up tokens across all calls
    total_input = sum(c.get("input", 0) for c in calls)
    total_cache_read = sum(c.get("cacheRead", 0) for c in calls)
    total_output = sum(c.get("output", 0) for c in calls)

    # Calculate cache_hit_rate
    prompt_total = total_input + total_cache_read
    if prompt_total == 0:
        cache_hit_rate = None
    else:
        cache_hit_rate = round(total_cache_read / prompt_total, 4)

    # Calculate total reference cost
    total_reference_usd = sum(reference_cost(c, price) for c in calls)
    total_reference_usd = round(total_reference_usd, 6)

    return {
        "calls": num_calls,
        "input": total_input,
        "cacheRead": total_cache_read,
        "output": total_output,
        "cache_hit_rate": cache_hit_rate,
        "reference_usd": total_reference_usd,
        "billed_usd": 0.0,
    }