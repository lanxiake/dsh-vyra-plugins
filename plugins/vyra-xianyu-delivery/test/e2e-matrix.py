# 用「个人版 vs 鱼小铺版」两种编辑载荷，分别打同一个商品，看是不是商品级限制。
# 一次跑完，避免反复等限流。
import json
import time

from goofish_cli.core import Session
from goofish_cli.core.mtop import call
from goofish_cli.core.write_operation import write_operation

SELLER_EXTRA_PARAMS = {"idle_site_biz_code": "COMMONPRO"}
SELLER_HEADERS = {
    "Origin": "https://seller.goofish.com",
    "Referer": "https://seller.goofish.com/?site=COMMONPRO",
    "idle_site_biz_code": "COMMONPRO",
    "idle_user_group_member_id": "",
}
SCENE_BACKEND = {"sourceId": "pcBackendPublish", "publishScene": "pcBackendPublish", "bizcode": "pcMainPublish"}
SCENE_PC = {"sourceId": "pcMainPublish", "publishScene": "pcMainPublish", "bizcode": "pcMainPublish"}


def specs_from_skus(detail):
    skus = detail.get("itemSkuList") or []
    vals, order, vorder = {}, {}, {}
    for sku in skus:
        for p in sku.get("propertyList") or []:
            n = str(p.get("propertyText") or "").strip()
            v = str(p.get("valueText") or "").strip()
            if not n or not v:
                continue
            vals.setdefault(n, [])
            order.setdefault(n, int(p.get("propertySortOrder") or 0))
            vorder.setdefault((n, v), int(p.get("valueSortOrder") or 0))
            if v not in vals[n]:
                vals[n].append(v)
    names = sorted(vals, key=lambda n: order.get(n, 0))
    return [{"propertyName": n, "supportImage": False,
             "propertyValues": [{"propertyValue": v} for v in sorted(vals[n], key=lambda x: vorder.get((n, x), 0))]}
            for n in names]


def run(item_id, label):
    session = Session.load()
    d = call(session, api="mtop.idle.pc.backend.idleitem.editdetail", data={"itemId": item_id},
             version="1.0", spm_cnt="a21107h.42826273.0.0",
             extra_params=dict(SELLER_EXTRA_PARAMS), headers=dict(SELLER_HEADERS)).get("data") or {}
    props = specs_from_skus(d)
    d["itemProperties"] = props
    base = json.loads(json.dumps(d))

    results = []
    for scene_name, scene in (("backend", SCENE_BACKEND), ("pcMain", SCENE_PC)):
        payload = json.loads(json.dumps(base))
        payload.update(scene)
        payload["itemId"] = str(item_id)
        body = {"inputJson": json.dumps(payload, ensure_ascii=False, separators=(",", ":"))}
        try:
            with write_operation(session, "item.write"):
                raw = call(session, api="mtop.idle.pc.backend.idleitem.edit", data=body, version="1.0",
                           spm_cnt="a21107h.42826273.0.0",
                           extra_params=dict(SELLER_EXTRA_PARAMS), headers=dict(SELLER_HEADERS))
            results.append((scene_name, "OK", " | ".join(raw.get("ret") or [])))
        except Exception as e:  # noqa: BLE001
            results.append((scene_name, "FAIL", str(e)[:140]))
        time.sleep(63)

    print(f"[{label}] {item_id}  规格={len(d.get('itemSkuList') or [])}  itemProperties={len(props)}")
    for r in results:
        print("   ", r[0], "->", r[1], r[2])


run("1103927654788", "带SKU-线索宝贝")
