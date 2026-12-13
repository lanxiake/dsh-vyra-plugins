"""collect.py 的关键词相关性判定：抓详情前必须先筛掉无关商品。

背景：搜「闲鱼客服」会搜出大量微博会员、KFC 券这种高热商品，
它们只在正文里顺带提一句「联系客服」。之前按想要数直接抓详情，
抓回来 6 条 654 字的微博充值文案，让模型照着仿写——学到的全是错的东西。
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "collector"))

from collect import is_related, _keyword_cores  # noqa: E402

fails = 0
passes = 0


def check(label, ok, detail=""):
    global fails, passes
    if ok:
        passes += 1
        print(f"✓ {label}" + (f" — {detail}" if detail else ""))
    else:
        fails += 1
        print(f"✗ {label}" + (f" — {detail}" if detail else ""))


# 弱判据：「闲鱼客服」去掉「闲鱼」只剩「客服」，不能单独作数
cores = _keyword_cores("闲鱼客服")
check("2 字核心词不成强判据", "客服" not in cores, str(cores))
check("原词保留", "闲鱼客服" in cores, str(cores))

check("正例：真的客服工具", is_related("闲鱼AI客服自动回复 闲鱼商家AI智能体自动回复", "闲鱼客服"))
check("正例：多账号客服软件", is_related("闲鱼多账号客服管理软件", "闲鱼客服"))

# 反例：微博充值只在正文里提「客服」，标题里没有客服
check("反例：微博会员充值", not is_related("[填微博昵称充值]微博VIP会员月卡新浪微博会员1个月", "闲鱼客服"))
check("反例：KFC 代下单", not is_related("KFC肯德基早餐优惠券鸡肉帕尼尼", "闲鱼客服"))
check("反例：Soul 币", not is_related("【无需验证码】自动秒到账 soul币充值", "闲鱼客服"))

# 关键反例：标题同时含「闲鱼」和「客服」，但「客服」出现在正文后段，
# 说的是「不用联系客服」——跟卖客服工具完全相反
check(
    "反例：含闲鱼+客服但客服在正文后段",
    not is_related("【直充秒到】新浪微博vip会员月卡30天 微博会员1个月 不用联系客服问商品是否可买", "闲鱼客服"),
)

# 「闲鱼自动发货」有 4 字核心，判据更强
check("正例：自动发货工具", is_related("闲鱼自动发货软件免费版 电脑手机平板", "闲鱼自动发货"))
check("反例：只有闲鱼没有自动发货", not is_related("闲鱼某商品随便写写", "闲鱼自动发货"))

print()
if fails:
    print(f"失败: {fails} [{passes} 通过]")
    sys.exit(1)
print(f"全部通过（{passes} 项）")
