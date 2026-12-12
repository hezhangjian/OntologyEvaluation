#!/usr/bin/env python3
"""Minimal Push API runner example (no local port exposure required).

Usage:
  python3 examples/push_api_runner.py --server http://127.0.0.1:15052 --evaluation-id eval_xxxx
"""

import argparse
import json
import urllib.request


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--server", default="http://127.0.0.1:15052")
    parser.add_argument("--evaluation-id", required=True)
    args = parser.parse_args()

    server = args.server.rstrip("/")
    pkg_url = f"{server}/api/v1/evaluations/{args.evaluation_id}/packages"
    with urllib.request.urlopen(pkg_url) as resp:
        pkg = json.loads(resp.read().decode("utf-8"))

    files = pkg.get("files", [])
    questions = pkg.get("questions", [])
    print(f"Pulled {len(files)} file(s) and {len(questions)} question(s).")

    # Replace the two lines below with calls to your own baseline and ontology QA logic.
    answers = [
        {
            "questionId": q["id"],
            "beforeAnswer": "",
            "afterAnswer": "",
        }
        for q in questions
    ]

    submit_url = f"{server}/api/v1/evaluations/{args.evaluation_id}/submissions"
    req = urllib.request.Request(
        submit_url,
        data=json.dumps(
            {
                "modelingSummary": "Submitted from push_api_runner.py",
                "answers": answers,
            }
        ).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req) as resp:
        result = json.loads(resp.read().decode("utf-8"))

    print(
        f"Completed! Report ID: {result.get('reportId')} | "
        f"Before: {result.get('beforeAccuracy')} -> After: {result.get('afterAccuracy')}"
    )


if __name__ == "__main__":
    main()
