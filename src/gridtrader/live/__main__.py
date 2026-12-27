"""python -m gridtrader.live forecast|score|verify"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date

from gridtrader.live import forecast, ledger, score
from gridtrader.paths import LIVE


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m gridtrader.live")
    commands = parser.add_subparsers(dest="command", required=True)
    make = commands.add_parser("forecast", help="write a record before the gate")
    make.add_argument("--day", default="auto", help="auto or YYYY-MM-DD (CET delivery day)")
    make.add_argument("--baselines-only", action="store_true", help="skip LightGBM")
    commands.add_parser("score", help="score records whose prices are out")
    commands.add_parser("verify", help="check hashes and the chain")
    args = parser.parse_args(argv)

    if args.command == "verify":
        problems = ledger.verify(LIVE)
        print("\n".join(problems) or f"ok: {len(ledger.entries(LIVE))} record(s), chain intact")
        return 1 if problems else 0
    if args.command == "score":
        print("\n".join(score.run()) or "no records yet")
        return 0
    try:
        day = None if args.day == "auto" else date.fromisoformat(args.day)
        print(json.dumps(forecast.run(day, use_lgbm=not args.baselines_only), indent=1))
    except forecast.Refused as refusal:
        print(f"refused: {refusal}. Nothing was written.", file=sys.stderr)
        return refusal.code
    return 0


if __name__ == "__main__":
    sys.exit(main())
