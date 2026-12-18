#!/usr/bin/env python3
"""Print sections compactly. show.py <book> <n>[,<n>...] | show.py <book> --list <chapter>[:<part>]"""
import json, re, sys
book = sys.argv[1]
d = json.load(open(f"public/data/{book}.json"))
if sys.argv[2] == "--list":
    ch, _, pt = sys.argv[3].partition(":")
    for s in d["sections"]:
        if s["chapter"] == ch and (not pt or s["part"] == pt):
            print(f"{s['n']:>5}  {s['heading']}")
    sys.exit()
S = {s["n"]: s for s in d["sections"]}
for s in d["schedules"]:
    S[s["id"]] = s
for n in sys.argv[2].split(","):
    s = S[n]
    print(f"===== {book} {n}: {s.get('heading', s.get('title'))} (p.{s['page']})")
    print(re.sub(r"[ \t]{2,}", " ", s["text"]))
    if "--notes" in sys.argv:
        for x in s["notes"]:
            print("  [note]", re.sub(r"\s+", " ", x)[:300])
