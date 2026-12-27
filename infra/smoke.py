"""End-to-end check of a running stack: file a real photo and wait for the model's answer.

    python infra/smoke.py http://localhost:8080
"""

import json
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

BASE = sys.argv[1].rstrip("/") + "/api/v1"
PHOTO = sorted((Path(__file__).parent.parent / "apps/api/seed").glob("pothole-*.jpg"))[0]


def call(method, path, token=None, body=None, form=None, raw=False):
    headers, data = {}, None
    if token:
        headers["authorization"] = f"Bearer {token}"
    if body is not None:
        headers["content-type"], data = "application/json", json.dumps(body).encode()
    if form is not None:
        boundary = uuid.uuid4().hex
        headers["content-type"] = f"multipart/form-data; boundary={boundary}"
        parts = [f'--{boundary}\r\ncontent-disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in form.items()]
        parts.append(f'--{boundary}\r\ncontent-disposition: form-data; name="photo"; filename="p.jpg"\r\ncontent-type: image/jpeg\r\n\r\n'.encode() + PHOTO.read_bytes() + b"\r\n")
        data = b"".join(parts) + f"--{boundary}--\r\n".encode()
    req = urllib.request.Request(BASE + path, data, headers, method=method)
    with urllib.request.urlopen(req, timeout=30) as res:
        payload = res.read()
    return payload if raw else json.loads(payload) if payload else None


def check(name, ok):
    print(("ok    " if ok else "FAIL  ") + name)
    if not ok:
        sys.exit(1)


demo = {a["label"]: a for a in call("GET", "/config")["demoAccounts"]}
sign_in = lambda who: call("POST", "/auth/login", body={k: demo[who][k] for k in ("email", "password")})["accessToken"]
citizen, admin = sign_in("Citizen"), sign_in("District admin")
spot = {"lat": 13.0101, "lng": 80.2533}

assist = call("POST", "/issues/assist", citizen, form=spot)
check("model suggests a category for a real photo", assist["available"] and assist["suggestion"] is not None)
issue = call("POST", "/issues", citizen, form={
    "title": "Smoke test pothole", "description": "Filed by the smoke test", "category": "pothole",
    "severity": "medium", "clientRequestId": str(uuid.uuid4()), **spot})
check("report filed with its photo held back", issue["photoUrl"] is None)
started = time.time()
while time.time() - started < 45 and issue["aiStatus"] != "done":
    time.sleep(0.5)
    issue = call("GET", f"/issues/{issue['id']}", citizen)
check(f"worker finished in {time.time() - started:.1f} s", issue["aiStatus"] == "done")
check("blurred photo is public", call("GET", issue["photoUrl"].removeprefix("/api/v1"), raw=True)[8:12] == b"WEBP")
again = call("POST", "/issues/assist", admin, form=spot)
check("same photo at the same place is flagged as a duplicate", issue["id"] in [d["id"] for d in again["duplicates"]])
moved = call("PATCH", f"/issues/{issue['id']}/status", admin, body={"status": "rejected", "version": issue["version"]})
check("admin can move it on", moved["status"] == "rejected")
check("search answers", call("GET", "/issues?q=garbage")["total"] > 0)
call("GET", "/admin/hotspots", admin)
check("hotspots answer", True)
