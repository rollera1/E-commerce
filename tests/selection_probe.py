"""仅用于隔离测试。选品保存后留出终止服务的窗口。"""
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
    if run is None or job.get("action") != "search":
        return execute(job, settings, run)

    restored = "selection" in run.saved
    result = execute(job, settings, run)
    if not restored:
        run.step("recovery_probe", "paused")
        time.sleep(90)
        os._exit(23)
    return result


agent.execute = probe
agent.main()
