"""Turns demo-export.json (from ../export-demo.sh) into src/demo-data.json for the public demo.

Usage: python3 make-demo-data.py demo-export.json [--replace old=new ...]
Removes approval tokens and webhook keys, drops runs of throwaway "App test" workflows
unless --keep-tests is given, and replaces any text passed with --replace
(for example personal email addresses) everywhere in the data.
"""
import json, re, sys

args = sys.argv[1:]
src = args.pop(0)
keep_tests = "--keep-tests" in args
pairs = [a.split("=", 1) for a in args if "=" in a and not a.startswith("--")]

data = json.load(open(src))
for w in data["workflows"]:
    w.pop("webhook_key", None)
    w["active"] = False
for r in data["runs"]:
    for s in r.get("steps", []):
        s["approval_token"] = None
if not keep_tests:
    data["workflows"] = [w for w in data["workflows"] if not w["name"].startswith("App test:")]
names = {w["name"] for w in data["workflows"]}
data["runs"] = [r for r in data["runs"] if r["name"] in names]

text = json.dumps(data, ensure_ascii=False)
for old, new in pairs:
    text = text.replace(old, new)
# Anything that still looks like a secret stops the build.
leaks = re.findall(r"(sk-ant-[\w-]+|xox[bp]-[\w-]+|[rs]k_(?:test|live)_\w+|GOCSPX-[\w-]+|1//0[\w-]+)", text)
if leaks:
    sys.exit("refusing to write: found what looks like a secret (" + leaks[0][:8] + "...)")
open("src/demo-data.json", "w").write(text)
d = json.loads(text)
print(f"src/demo-data.json: {len(d['workflows'])} workflows, {len(d['runs'])} runs, {len(d.get('generated', []))} generated")
