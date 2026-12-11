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
    raise NotImplementedError


def price_gap(a: dict, b: dict) -> tuple:
    """How many times dearer the more expensive of two models is, on input and on output separately.

    a, b: price dicts as in reference_cost.
    Returns (input_ratio, output_ratio), each = larger price / smaller price, so each is >= 1.0,
    whichever of a and b is the dearer one. Round each ratio to 2 decimal places.
    Raises ValueError if any of the four input/output prices is zero or negative.
    """
    raise NotImplementedError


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
    raise NotImplementedError
