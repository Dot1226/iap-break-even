"""A 12-month acquisition cohort. Run locally with Python 3, standard library only."""
from decimal import Decimal as D
import argparse


def balances(churn_pct, views=180, cpi="1.50"):
    """Return dollars after acquisition. Enter churn in percentage points."""
    churn, cpi, views = (D(str(x)) for x in (churn_pct, cpi, views))
    if any(not x.is_finite() for x in (churn, cpi, views)) or not 0 <= churn <= 100 or min(views, cpi) < 0:
        raise ValueError("Check churn (0 to 100), ad views and cost per install (nonnegative).")
    spend = 1000 * cpi
    keep = D("0.85")
    subscribers = D(60)
    receipts = D(0)
    for _ in range(12):
        receipts += 5 * subscribers * keep
        subscribers *= 1 - churn / 100
    return receipts - spend, 70 * 29 * keep - spend, views * 8 - spend


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--churn", nargs="+", default=["10", "12"])
    parser.add_argument("--cpi", default="1.50")
    parser.add_argument("--views", default="180")
    args = parser.parse_args()
    print("monthly_churn_pct,subscription_usd,unlock_usd,ads_usd")
    for rate in args.churn:
        sub, buy, ads = balances(rate, args.views, args.cpi)
        print(f"{D(rate)},{sub:.2f},{buy:.2f},{ads:.2f}")
