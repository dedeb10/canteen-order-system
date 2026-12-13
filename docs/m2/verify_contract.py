# /// script
# requires-python = ">=3.10"
# dependencies = ["openapi-spec-validator==0.9.0", "openapi-schema-validator==0.9.0"]
# ///
"""只读检查发布契约和冻结引用。运行 uv run --no-project docs/m2/verify_contract.py。"""

import hashlib
import json
import re
import subprocess
from pathlib import Path

from openapi_schema_validator import OAS30Validator, oas30_format_checker
from openapi_spec_validator import validate

ROOT = Path(__file__).resolve().parents[2]
API = ROOT / "docs/api"
M1 = "6fc60af29a4b1d5edb069eb3e502f843b3df3a3b"
M1_DIGEST = "15f1e0e571b3f60e226d06373187bd17f95d4b29910505bc73d84ec466588536"
METHODS = {"get", "put", "post", "delete", "patch", "options", "trace", "head"}
ADDED = {
    "slotOffers", "createOrder", "getMyOrder", "myOrders", "cancelMyOrder",
    "startBatch", "listManagedSlots", "createSlots", "updateSlots",
    "listManagedShifts", "createShifts", "updateShifts",
}
KEYED = {"createOrder", "cancelMyOrder", "startBatch"}


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("JSON contains duplicate keys")
    return obj


def walk(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child)


def operations(doc):
    return {(path, method): op for path, entry in doc["paths"].items()
            for method, op in entry.items() if method in METHODS}


def resolve(doc, pointer):
    assert pointer.startswith("#/components/"), pointer
    for key in pointer[2:].split("/"):
        doc = doc[key.replace("~1", "/").replace("~0", "~")]
    return doc


def expand(doc, node):
    # 本版只含非循环的本地引用。先由规范校验器检查整个文件。
    if isinstance(node, list):
        return [expand(doc, x) for x in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        return expand(doc, resolve(doc, node["$ref"]))
    return {k: expand(doc, v) for k, v in node.items()}


def check_surface(doc, frozen, proposal):
    assert doc["openapi"] == "3.0.3" and doc["info"]["version"] == "0.4.0-m2"
    for key in ("servers", "security"):
        assert frozen[key] == doc[key], key
    for path, entry in frozen["paths"].items():
        assert doc["paths"][path] == entry, path
    for group, values in frozen["components"].items():
        for name, value in values.items():
            assert doc["components"][group][name] == value, name
    ops = operations(doc)
    added = ops.keys() - operations(frozen).keys()
    assert (len(doc["paths"]), len(ops)) == (30, 39)
    assert len({op["operationId"] for op in ops.values()}) == len(ops)
    assert {ops[k]["operationId"] for k in added} == ADDED
    legacy = operations(proposal)
    for k in sorted(added):
        path, method = k
        op = ops[k]
        name = op["operationId"]
        for field in ("operationId", "x-roles"):
            assert op[field] == legacy[k][field], (k, field)
        assert op["security"] == [{"session": []}], name
        headers = {p["name"] for p in op["parameters"] if p["in"] == "header" and p["required"]}
        assert ("X-CSRF-Token" in headers) == (method != "get"), name
        assert ("Idempotency-Key" in headers) == (name in KEYED), name
        expected = {"200", "400", "401", "403"}
        if name != "myOrders":
            expected.add("404")
        if method != "get":
            assert op["requestBody"]["required"], name
            expected.add("409")
            if name != "slotOffers":
                expected.add("503")
        assert set(op["responses"]) == expected, (name, expected)
        assert set(re.findall(r"\{(\w+)\}", path)) == {
            p["name"] for p in op["parameters"] if p["in"] == "path" and p["required"]
        }


def check_examples(doc):
    count = 0
    refs = []
    for node in walk(doc):
        if "$ref" in node:
            refs.append(node["$ref"])
            resolve(doc, node["$ref"])
        values = [e["value"] for e in node.get("examples", {}).values()]
        if "example" in node:
            values.append(node["example"])
        if values:
            schema = expand(doc, node.get("schema", node))
            validator = OAS30Validator(schema, format_checker=oas30_format_checker)
            for value in values:
                validator.validate(value)
                count += 1
    targets = {f"#/components/{kind}/{name}" for kind, group in doc["components"].items()
               if kind != "securitySchemes" for name in group}
    assert targets == set(refs), targets.symmetric_difference(refs)
    print(f"refs={len(refs)} targets={len(targets)} examples={count}")


def check_boundaries(doc):
    schemas = doc["components"]["schemas"]
    rejected = 0

    def reject(name, value):
        nonlocal rejected
        validator = OAS30Validator(expand(doc, schemas[name]), format_checker=oas30_format_checker)
        assert not validator.is_valid(value), (name, value)
        rejected += 1

    for op in operations(doc).values():
        if op["operationId"] not in ADDED or "requestBody" not in op:
            continue
        body = op["requestBody"]["content"]["application/json"]
        name = body["schema"]["$ref"].split("/")[-1]
        sample = body["example"]
        for field in sample:
            reject(name, {k: v for k, v in sample.items() if k != field})
        reject(name, dict(sample, studentId="5"))
        if "version" in sample:
            for version in (-1, "1", None, True, 0.5):
                reject(name, dict(sample, version=version))
        if name in {"Cart", "CreateOrder"}:
            item = sample["items"][0]
            invalid = [
                {k: v for k, v in item.items() if k != "expectedUnitPriceFen"},
                *(dict(item, quantity=x) for x in (0, 1.2, 2147483648, "1")),
                *(dict(item, menuItemId=x) for x in (81, "081", None)),
                *(dict(item, expectedUnitPriceFen=x) for x in (-1, 1.2, "1200", 9007199254740992)),
            ]
            for row in invalid:
                reject(name, dict(sample, items=[row]))
            for rows in ([], [item, item], [None]):
                reject(name, dict(sample, items=rows))
        if name in {"ShiftCreate", "SlotCreate"}:
            for time in ("2027-04-08T12:00:30+08:00", "2027-04-08T12:00:00Z",
                         "2027-04-08T12:00:00", "2027-02-30T12:10:00+08:00"):
                reject(name, dict(sample, startAt=time))
            reject(name, dict(sample, serviceDate="2027-02-30"))

    order = schemas["Order"]["example"]
    end = order["holdUntil"]
    for row in (
        dict(order, state="CANCELLED"), dict(order, state="PREPARING"),
        dict(order, cancelReason="USER"), dict(order, startedAt=order["createdAt"]),
        dict(order, state="READY"), dict(order, state="CANCELLED", cancelReason="USER"),
        dict(order, state="CANCELLED", cancelledAt=end, cancelReason="EXPIRED", startedAt=end),
        dict(order, state="PREPARING", startedAt=end, cancelReason="USER"),
        {k: v for k, v in order.items() if k != "holdUntil"}, dict(order, version=-1),
    ):
        reject("Order", row)
    order_validator = OAS30Validator(expand(doc, schemas["Order"]), format_checker=oas30_format_checker)
    for row in (
        dict(order, state="PENDING_PREP"), dict(order, state="PREPARING", startedAt=end),
        dict(order, state="CANCELLED", cancelledAt=end, cancelReason="EXPIRED"),
    ):
        order_validator.validate(row)

    slot = schemas["Slot"]["example"]
    reject("SlotOffer", dict(slot=slot, canBook=False))
    reject("SlotOffer", dict(slot=slot, canBook=True, reasonCode="SLOT_FULL"))
    reject("SlotOffer", dict(slot=slot, canBook=False, reasonCode="PRICE_CHANGED"))
    reject("NoPlanError", dict(code=0, msg="x", data=dict(reason="NO_PLAN")))
    reject("PriceChangedError", dict(code=0, msg="x", data=dict(reason="PRICE_CHANGED")))
    reject("VersionCommand", dict(version=0, role="STAFF"))
    print(f"negative cases rejected={rejected} extra valid order states=3")


def main():
    if not __debug__:
        raise RuntimeError("Run without -O so contract assertions are enabled")
    frozen = subprocess.check_output(
        ["git", "show", f"{M1}:docs/api/openapi-m1-release.json"], cwd=ROOT
    )
    assert hashlib.sha256(frozen).hexdigest() == M1_DIGEST
    proposal = json.loads((API / "openapi-v0.2.0.json").read_bytes())
    raw = (API / "openapi-m2-release.json").read_bytes().replace(b"\r\n", b"\n")
    doc = json.loads(raw, object_pairs_hook=unique)
    validate(doc)
    check_surface(doc, json.loads(frozen), proposal)
    check_examples(doc)
    check_boundaries(doc)
    digest = hashlib.sha256(raw).hexdigest()
    for owner in ("backend", "frontend"):
        task = ROOT / f"docs/m2/{owner}-task.md"
        assert digest in task.read_text(encoding="utf-8"), owner
    print(f"PASS OpenAPI 3.0.3 M1 unchanged + {len(ADDED)} operations, SHA-256 (LF) {digest}")


if __name__ == "__main__":
    main()
