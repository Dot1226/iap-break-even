"""Run with Python 3 and Node from the extracted skill."""
import json
from pathlib import Path
import subprocess

def forecast(price, conversion):
    args = [500, 2, conversion, price, 10, 15, 1, 200, 2000, 1]
    cmd = ["node", str(Path(__file__).with_name("iap.mjs")), "quick", *map(str, args)]
    return json.loads(subprocess.check_output(cmd))

if __name__ == "__main__":
    for price, rate in [(9.99, 6), (12.99, 5), (12.99, 4.5), (12.99, 4)]:
        report = forecast(price, rate)
        print(price, rate, report["cashMonth"], round(report["endingCashUSD"]))
