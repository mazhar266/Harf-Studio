"""CLI entry point. Each subcommand module exposes `register(subparsers)`.

`register` adds its parser(s) and calls `set_defaults(run=fn)`, where
`fn(args) -> int` is the exit code. stdout carries only the documented
JSON output; logs go to stderr.
"""

import argparse
import importlib

SUBCOMMAND_MODULES = ("sources", "corpus", "audit", "shape")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="harf-font")
    subparsers = parser.add_subparsers(dest="command", required=True)
    for name in SUBCOMMAND_MODULES:
        importlib.import_module(f"harf_font.{name}").register(subparsers)
    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    raise SystemExit(main())
