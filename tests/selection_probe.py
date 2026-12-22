"""仅用于隔离测试。对指定选品记录实际请求事件，在首个检查点后留出终止服务的窗口。"""
import os
import sys
import time
from pathlib import Path

if os.getenv("EC2_MODE") != "test":
    raise SystemExit("仅允许 test")

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai-python"))
import agent

execute = agent.execute


def probe(job, settings, run=None):
    if run is None or job.get("action") != "search" or job.get("keyword") != "white desk lamp under $20":
        return execute(job, settings, run)

    def audit(event, args):
        # 只计数商品列表请求，禁止记录请求头、令牌或请求体。
        if event == "urllib.Request" and args[0].startswith(agent.Supplier.base + "product/listV2?"):
            run.step("cj_list_http", "requested")

    sys.addaudithook(audit)
    restored = "selection" in run.saved
    result = execute(job, settings, run)
    if not restored:
        run.step("recovery_probe", "paused")
        time.sleep(90)
        os._exit(23)
    return result


agent.execute = probe
agent.main()
