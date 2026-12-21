"""Provision or update only the Virage 3D service. Run after account owner approval."""

import argparse
import base64
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path

import boto3
import requests
from botocore.config import Config

NAME = "virage-3d"
HOME = Path.home() / ".config" / NAME
API = "https://containers.api.cloud.ru/v2/containers"
IMAGE = "localhost/virage-3d:cloud"


def push(registry, key, secret):
    meta = json.loads(subprocess.check_output(["podman", "image", "inspect", IMAGE]))[0]
    assert meta["Architecture"] == "amd64" and meta["Config"]["User"] == "1000:1000"
    name = registry + "/virage-3d"
    image = name + ":" + meta["Id"].removeprefix("sha256:")[:16]
    with tempfile.TemporaryDirectory() as d:
        auth, digest = Path(d) / "auth.json", Path(d) / "digest"
        value = base64.b64encode((key + ":" + secret).encode()).decode()
        auth.write_text(json.dumps({"auths": {registry: {"auth": value}}}))
        subprocess.run(
            [
                "podman",
                "push",
                "--format",
                "v2s2",
                "--authfile",
                auth,
                "--digestfile",
                digest,
                IMAGE,
                image,
            ],
            check=True,
        )
        sha = digest.read_text().strip()
    if not re.fullmatch("sha256:[a-f0-9]{64}", sha):
        raise ValueError("Expected a verified manifest digest")
    return image, name + "@" + sha


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--publish", choices=["probe", "production"])
    parser.add_argument("--timeout", type=int, default=3600)
    args = parser.parse_args()
    config = json.loads((HOME / "cloud.json").read_text())
    credentials = Path(config["credentials"]).expanduser()
    if credentials.stat().st_mode & 0o077:
        raise PermissionError("Expected private credentials")
    env = dict(
        line.split("=", 1)
        for line in credentials.read_text().splitlines()
        if line.startswith("CLOUDRU_")
    )
    key, secret = env["CLOUDRU_KEY_ID"], env["CLOUDRU_SECRET"]
    project = config["project"]
    registry = config["registry"]
    bucket = NAME + "-" + project[:8]
    if not re.fullmatch("[a-z0-9-]+", registry):
        raise ValueError("Invalid registry")
    token = requests.post(
        "https://iam.api.cloud.ru/api/v1/auth/token",
        json={"keyId": key, "secret": secret},
        timeout=30,
        allow_redirects=False,
    )
    token.raise_for_status()
    headers = {"Authorization": "Bearer " + token.json()["access_token"]}

    def call(url=API + "/" + NAME, method="GET", body=None):
        params = {"projectId": project}
        r = requests.request(
            method,
            url,
            params=params,
            headers=headers,
            allow_redirects=False,
            json={**params, **body} if body else None,
            timeout=40,
        )
        if r.status_code == 404 and method == "GET" and url == API + "/" + NAME:
            return None
        if r.status_code >= 400:
            print("HTTP", r.status_code, r.text[:450])
            r.raise_for_status()
        return r.json()

    def validate(s):
        t = s["template"]
        (volume,) = t["volumes"]
        (container,) = t["containers"]
        if (
            s["projectId"] != project
            or s["name"] != NAME
            or s["configuration"].get("autoDeployments", {}).get("enabled")
            or t["scaling"]["minInstanceCount"] != 0
            or t["scaling"]["maxInstanceCount"] != 1
            or not container["image"].startswith(
                registry + ".cr.cloud.ru/" + NAME + "@"
            )
            or volume["volumeAttributes"]["bucketName"] != bucket
        ):
            raise RuntimeError("Unexpected target")
        print(
            s["status"],
            s["configuration"]["ingress"]["publicUri"],
            container["image"],
            t["timeout"],
            t["idleTimeout"],
        )
        return container

    current = call()
    if current:
        existing = validate(current)
    else:
        print("Service absent")
    if not args.publish:
        return
    if current and (
        current["status"] != "running"
        or (
            args.publish == "probe"
            and not any(
                e.get("value") == "/vault/probe" for e in existing.get("env", [])
            )
        )
    ):
        raise RuntimeError(
            "Refusing update during transition or production to probe switch"
        )
    regs = call("https://ar.api.cloud.ru/v1/registries")["registries"]
    if not any(
        r["name"] == registry
        and not r["isPublic"]
        and r["registryType"] == "DOCKER"
        and r["tariff"] == "BASIC"
        for r in regs
    ):
        raise RuntimeError("Missing existing private BASIC registry")
    s3 = boto3.client(
        "s3",
        endpoint_url="https://s3.cloud.ru",
        region_name="ru-central-1",
        aws_access_key_id=config["tenant"] + ":" + key,
        aws_secret_access_key=secret,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )
    if bucket not in [b["Name"] for b in s3.list_buckets()["Buckets"]]:
        if current:
            raise RuntimeError("Existing service lost its bucket")
        s3.create_bucket(Bucket=bucket)
    acl = s3.get_bucket_acl(Bucket=bucket)
    if any(g["Grantee"].get("ID") != acl["Owner"]["ID"] for g in acl["Grants"]):
        raise RuntimeError("Unexpected records ACL")
    if args.publish == "probe":
        s3.put_object(Bucket=bucket, Key="probe/ready", Body=b"isolated test scores")
    print("Private bucket confirmed")
    tag, pinned = push(registry + ".cr.cloud.ru", key, secret)
    print("Uploaded", pinned)
    template = {
        "timeout": str(args.timeout) + "s",
        "idleTimeout": "30s",
        "protocol": "http_1",
        "scaling": {
            "minInstanceCount": 0,
            "maxInstanceCount": 1,
            "rule": {"type": "concurrency", "value": {"soft": 100, "hard": 0}},
        },
        "containers": [
            {
                "name": "virage-relay",
                "image": tag,
                "containerPort": 8080,
                "env": [
                    {
                        "name": "RECORDS_DIR",
                        "value": "/vault/probe"
                        if args.publish == "probe"
                        else "/vault",
                    }
                ],
                "resources": {"cpu": "0.5", "memory": "512Mi"},
                "volumeMounts": [
                    {"name": "scores", "mountPath": "/vault", "readOnly": False}
                ],
            }
        ],
        "volumes": [
            {
                "name": "scores",
                "type": "s3",
                "volumeAttributes": {
                    "bucketName": bucket,
                    "tenantId": config["tenant"],
                },
            }
        ],
    }
    if not current:
        call(
            API,
            "POST",
            {
                "name": NAME,
                "configuration": {
                    "ingress": {
                        "publiclyAccessible": True,
                        "accessSettings": {"enableAuth": False},
                    },
                    "autoDeployments": {"enabled": False},
                },
                "template": template,
            },
        )
    else:
        if call()["updatedAt"] != current["updatedAt"]:
            raise RuntimeError("Concurrent deployment")
        call(API + "/" + NAME, "PATCH", {"template": template})
    prev = None
    for _ in range(85):
        time.sleep(7)
        s = call()
        if not s:
            continue
        if s["status"] != prev:
            prev = s["status"]
            print(prev, flush=True)
        if prev in ["rejected", "error", "suspended_product"]:
            raise RuntimeError("Check revision")
        if prev == "running":
            c = validate(s)
            if (
                c["image"] == pinned
                and c["env"][0]["value"] == template["containers"][0]["env"][0]["value"]
                and s["template"]["timeout"] == template["timeout"]
            ):
                return
    raise TimeoutError("Check active revision")


if __name__ == "__main__":
    main()
