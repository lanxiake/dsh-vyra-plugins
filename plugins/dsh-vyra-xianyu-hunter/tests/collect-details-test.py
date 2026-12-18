"""collect.py 的 --details 参数与详情字段解析。

fixture 是 2026-12-18 实抓的 goofish item get 输出（商品 1104106996350），
只保留了解析要用的字段，并去掉了买家账号信息。
"""
import json
import os
import sys
import tempfile
from pathlib import Path

# Windows 管道默认 GBK，✓/✗ 会编码失败；统一用 UTF-8 输出
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

HERE = Path(__file__).resolve().parent
# collect.py 导入时会创建数据目录，指到临时目录，避免在仓库里留下 data/
os.environ["XIANYU_DATA_DIR"] = tempfile.mkdtemp(prefix="xh-details-test-")
sys.path.insert(0, str(HERE.parent / "collector"))

from collect import _int, parse_detail, parse_ids  # noqa: E402

fails = 0
passes = 0


def check(label, ok, detail=""):
    """打印一条检查结果并计数。"""
    global fails, passes
    if ok:
        passes += 1
        print(f"✓ {label}" + (f" — {detail}" if detail else ""))
    else:
        fails += 1
        print(f"✗ {label}" + (f" — {detail}" if detail else ""))


# --details 参数
check("逗号分隔", parse_ids("111,222") == ["111", "222"])
check("中文逗号与空格也认", parse_ids("111，222 333") == ["111", "222", "333"])
check("去重保序、丢掉非数字", parse_ids("222,abc,111,222,") == ["222", "111"])
check("空串得空列表", parse_ids("") == [])

# 宽松整数
check("「20+」取下界", _int("20+") == 20)
check("「1.2万+」换算", _int("1.2万+") == 12000)
check("None 与布尔不算数", _int(None) is None and _int(True) is None)

# 真实详情 JSON
raw = json.loads((HERE / "fixtures" / "item-detail-1104106996350.json").read_text(encoding="utf-8"))
d = parse_detail(raw)
check("商品 ID", d["itemId"] == "1104106996350")
check("发布时间转成 ISO", d["publishedAt"] == "2026-11-25T19:51:22", d["publishedAt"])
check("浏览 / 想要 / 收藏", (d["browse"], d["want"], d["collect"]) == (712, 45, 25))
check("服务已售原样 + 下界数字", d["sold"] == "20+" and d["soldNum"] == 20)
check("好评与评价数", d["rating"] == "100%" and d["reviews"] == 2)
check("卖家在售与累计卖出", d["sellerItemCount"] == 1112 and d["sellerSoldTotal"] == 19791)
check("卖家注册日期", d["sellerRegisterAt"] == "2020-03-26", d["sellerRegisterAt"])
check("卖家好评 / 差评", d["sellerGood"] == 494 and d["sellerBad"] == 8)
check("分类与技能名", d["category"] == "软件/网站开发" and d["skillName"] == "软件开发")
check("正文去掉重复标题", d["description"].startswith("咸鱼自动发货软件"), d["description"][:12])

# 顶层缺字段时退回 raw.data
slim = {"item_id": "9", "raw": {"data": {"itemDO": {"browseCnt": 10, "wantCnt": 2, "soldCnt": 3,
                                                    "GMT_CREATE_DATE_KEY": "2026-01-02 03:04:05"}}}}
d2 = parse_detail(slim)
check("顶层缺失时用 itemDO", (d2["browse"], d2["want"], d2["publishedAt"]) == (10, 2, "2026-01-02T03:04:05"))
check("非服务类用 soldCnt 当已售", d2["sold"] == "3" and d2["soldNum"] == 3)
check("缺的字段给 None / 空串", d2["collect"] is None and d2["sellerRegisterAt"] == "" and d2["rating"] is None)
check("不是 dict 返回 None", parse_detail([]) is None)

print()
if fails:
    print(f"失败: {fails} [{passes} 通过]")
    sys.exit(1)
print(f"全部通过（{passes} 项）")
