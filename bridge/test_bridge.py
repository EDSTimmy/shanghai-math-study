#!/usr/bin/env python3
"""
单元测试：电脑端 Antigravity 局域网桥接服务
覆盖：私有局域网校验、Token 鉴权、JSON/LaTeX 状态机修复、FIFO 队列重排与取消、WAL SQLite 原子一致入库。
"""

from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from aiohttp.test_utils import AioHTTPTestCase, unittest_run_loop

import mathstudy_agy_bridge as bridge


class BridgeUnitTest(unittest.TestCase):
    def test_private_ip_guard(self) -> None:
        self.assertTrue(bridge.is_private_or_loopback_ip("127.0.0.1"))
        self.assertTrue(bridge.is_private_or_loopback_ip("::1"))
        self.assertTrue(bridge.is_private_or_loopback_ip("192.168.1.25"))
        self.assertTrue(bridge.is_private_or_loopback_ip("::ffff:192.168.1.25"))
        self.assertTrue(bridge.is_private_or_loopback_ip("10.0.0.8"))
        self.assertTrue(bridge.is_private_or_loopback_ip("172.16.5.2"))
        self.assertFalse(bridge.is_private_or_loopback_ip("8.8.8.8"))
        self.assertFalse(bridge.is_private_or_loopback_ip("1.1.1.1"))
        self.assertFalse(bridge.is_private_or_loopback_ip("invalid-ip"))

    def test_repair_json_string_escapes(self) -> None:
        raw = r'{"stem_latex":"设 \( |x-1| + \underline{AB} \)，\frac{1}{2} \neq \beta","shanghai_solution_md":"第一行\n第二行"}'
        parsed = bridge.extract_and_repair_json(raw)
        self.assertIn(r"\( |x-1|", parsed["stem_latex"])
        self.assertIn(r"\underline{AB}", parsed["stem_latex"])
        self.assertIn(r"\frac{1}{2}", parsed["stem_latex"])
        self.assertIn("\n第二行", parsed["shanghai_solution_md"])

    def test_save_mistake_to_db_atomic_alignment(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "mathstudy.db"
            payload = {
                "stem_latex": "已知 $|x - 2| < 1$，求 $x$ 的取值范围。",
                "q_type": "fill_blank",
                "primary_kp_id": "M02.03",
                "secondary_kp_ids": ["M01.01"],
                "thought_tags": ["数形结合"],
                "difficulty": 3,
                "error_cause": "boundary_omission",
                "handwriting_diagnosis": "未展开绝对值左边界",
                "shanghai_solution_md": "由 $-1 < x - 2 < 1$ 得 $1 < x < 3$。",
                "final_answer": "$(1, 3)$",
                "verification_note": "取 $x=2$ 满足。",
                "verification_hint": "abs(2-2) < 1",
                "diagram": None,
            }
            record, kps = bridge.save_mistake_to_db(
                db_path,
                payload,
                ["data:image/jpeg;base64,AAA", "data:image/jpeg;base64,BBB"],
                model_used="gemini-4-hydrogen-high",
                sync_to_bank=True,
            )
            self.assertEqual(record["primaryKpId"], "M02.03")
            self.assertEqual(record["rawImageDataUrl"], "data:image/jpeg;base64,AAA")
            self.assertEqual(len(record["rawImageDataUrls"]), 2)
            self.assertIn("M02.03", kps)
            self.assertLess(kps["M02.03"]["pLearn"], 0.55)

            conn = sqlite3.connect(str(db_path))
            row = conn.execute("SELECT payload FROM mistakes WHERE id = ?", (record["id"],)).fetchone()
            q_row = conn.execute("SELECT payload FROM questions WHERE paper_id = ?", (bridge.AUTO_MISTAKE_PAPER_ID,)).fetchone()
            conn.close()
            self.assertIsNotNone(row)
            self.assertIsNotNone(q_row)
            self.assertEqual(json.loads(row[0])["id"], record["id"])
            self.assertEqual(json.loads(q_row[0])["primaryKpId"], "M02.03")


class BridgeHttpTest(AioHTTPTestCase):
    async def get_application(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        root = Path(self.tmp_dir.name)
        bridge.APP_DATA_DIR = root
        bridge.DB_PATH = root / "mathstudy.db"
        bridge.BRIDGE_CONFIG_PATH = root / "bridge_config.json"
        bridge.WORKSPACE_DIR = root / "agy_workspace"
        self.srv = bridge.MathStudyBridgeServer(data_dir=root, db_path=root / "mathstudy.db")
        # 仅创建表结构不跑真正 agy 子进程，测试队列排序与鉴权
        conn = sqlite3.connect(str(self.srv.db_path))
        bridge._ensure_sqlite_schema(conn)
        conn.close()
        return self.srv.build_app()

    async def tearDownAsync(self) -> None:
        self.tmp_dir.cleanup()

    @unittest_run_loop
    async def test_health_auth_queue_reorder_and_cancel(self) -> None:
        resp_health = await self.client.get("/v1/mathstudy/health")
        self.assertEqual(resp_health.status, 200)

        resp_unauth = await self.client.get("/v1/mathstudy/queue")
        self.assertEqual(resp_unauth.status, 401)

        hdr = {"Authorization": f"Bearer {self.srv.config['token']}"}
        for idx, name in enumerate(("第一题", "第二题", "第三题")):
            r = await self.client.post(
                "/v1/mathstudy/queue/enqueue",
                headers=hdr,
                json={"jobId": f"job_{idx}", "userNote": name, "images": []},
            )
            self.assertEqual(r.status, 200)

        # 重排：把 job_2 提到最前
        r_re = await self.client.post(
            "/v1/mathstudy/queue/reorder",
            headers=hdr,
            json={"orderedQueuedIds": ["job_2", "job_0", "job_1"]},
        )
        self.assertEqual(r_re.status, 200)
        q_resp = await self.client.get("/v1/mathstudy/queue", headers=hdr)
        q_data = await q_resp.json()
        self.assertEqual([j["id"] for j in q_data["jobs"]], ["job_2", "job_0", "job_1"])

        # 取消 job_0
        r_cancel = await self.client.post(
            "/v1/mathstudy/queue/cancel",
            headers=hdr,
            json={"jobId": "job_0"},
        )
        self.assertEqual(r_cancel.status, 200)
        c_data = await r_cancel.json()
        self.assertEqual(c_data["job"]["status"], "cancelled")


if __name__ == "__main__":
    unittest.main()
