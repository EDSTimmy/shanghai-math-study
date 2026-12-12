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

    def test_prompt_alignment_and_diagram_normalization(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ws = root / "agy_workspace"
            info = bridge.ensure_workspace_and_agents(data_dir=root, workspace_dir=ws)
            agent_md = Path(info["solverAgentMd"]).read_text(encoding="utf-8")
            self.assertIn("spec_2d", agent_md)
            self.assertIn("spec_3d", agent_md)
            self.assertIn("上海高考数学作答与阅卷规范", agent_md)
            self.assertIn("verification_hint", agent_md)

            schema = json.loads((ws / "mistake_schema.json").read_text(encoding="utf-8"))
            self.assertIn("oneOf", schema["properties"]["diagram"])

        # 2D 兼容纠偏
        d2 = bridge.normalize_diagram({
            "type": "2d",
            "x_range": [-2, 2],
            "y_range": [-1, 3],
            "curves": [{"expr": "x^2", "color": "#2563eb"}],
            "segments": [{"from": [0, 0], "to": [1, 1], "style": "dashed"}],
            "points": [{"x": 1, "y": 1, "label": "A"}],
        })
        self.assertEqual(d2["kind"], "2d")
        self.assertEqual(d2["spec_2d"]["xRange"], [-2.0, 2.0])
        self.assertEqual(d2["spec_2d"]["lines"][0]["dashed"], True)

        # 3D 兼容纠偏
        d3 = bridge.normalize_diagram({
            "type": "3d",
            "points": [{"label": "A", "coords": [0, 0, 0]}, {"label": "B", "coords": [1, 0, 0]}],
            "segments": [{"from": "A", "to": "B", "highlight": True}],
        })
        self.assertEqual(d3["kind"], "3d")
        self.assertEqual(d3["spec_3d"]["vertices"][0]["name"], "A")
        self.assertEqual(d3["spec_3d"]["edges"][0]["style"], "highlight")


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

    @unittest_run_loop
    async def test_two_phase_mistake_sync_svg_update_and_delete_propagation(self) -> None:
        hdr = {"Authorization": f"Bearer {self.srv.config['token']}"}
        t0 = 1_750_000_000_000
        # 电脑端已有题 A（电脑端在 t0+5000 改了新 SVG）和题 B（将被手机删掉）
        rec_a_server = {
            "id": "m_sync_a",
            "title": "函数零点 · 错题解析",
            "stemLatex": "求 $f(x)=x^2-2$ 的零点",
            "qType": "fill_blank",
            "primaryKpId": "M03.07",
            "secondaryKpIds": [],
            "thoughtTags": ["数形结合"],
            "difficulty": 3,
            "errorCause": "boundary_omission",
            "handwritingDiagnosis": "漏掉负根",
            "shanghaiSolutionMd": "由 $x^2=2$ 得 $x=\\pm\\sqrt{2}$。",
            "finalAnswer": "$\\pm\\sqrt{2}$",
            "verificationStatus": "verified",
            "verificationNote": "ok",
            "diagram": {
                "kind": "2d",
                "spec_2d": {"xRange": [-3, 3], "yRange": [-3, 3], "curves": [{"expr": "x^2-2"}]},
            },
            "fsrs": {"difficulty": 5, "stability": 2.6, "reps": 1, "lapses": 0, "lastReviewAt": t0, "nextReviewAt": t0 + 86400000},
            "mastered": False,
            "createdAt": t0,
            "updatedAt": t0 + 5000,
        }
        rec_b_server = {
            **rec_a_server,
            "id": "m_sync_b",
            "stemLatex": "将被手机删除的题",
            "diagram": None,
            "updatedAt": t0,
        }
        conn = sqlite3.connect(str(self.srv.db_path))
        with conn:
            for rec in (rec_a_server, rec_b_server):
                conn.execute(
                    "INSERT INTO mistakes (id, primary_kp_id, payload, created_at) VALUES (?, ?, ?, ?)",
                    (rec["id"], rec["primaryKpId"], json.dumps(rec, ensure_ascii=False), rec["createdAt"]),
                )
            # 电脑端已删除过题 C（删除时间 t0 + 8000）
            conn.execute(
                "INSERT INTO deleted_mistakes (id, deleted_at) VALUES (?, ?)",
                ("m_sync_c", t0 + 8000),
            )
        conn.close()

        # 手机端有：旧版题 A（无 SVG，但在 t0+9000 做了一次 FSRS 复习）、尚未删除的题 C、以及手机新增的题 D；且手机删了题 B
        rec_a_phone = {
            **rec_a_server,
            "diagram": None,
            "updatedAt": t0,
            "fsrs": {"difficulty": 4.8, "stability": 5.2, "reps": 2, "lapses": 0, "lastReviewAt": t0 + 9000, "nextReviewAt": t0 + 5 * 86400000},
        }
        rec_d_phone = {
            **rec_a_server,
            "id": "m_sync_d",
            "stemLatex": "手机端独立新增的错题",
            "diagram": None,
            "updatedAt": t0 + 3000,
        }
        manifest = [
            {
                "id": "m_sync_a",
                "primaryKpId": "M03.07",
                "stemFingerprint": bridge._normalize_stem_fingerprint(rec_a_phone["stemLatex"]),
                "createdAt": t0,
                "updatedAt": t0,
                "fsrsLastReviewAt": t0 + 9000,
                "fsrsReps": 2,
                "hasDiagram": False,
                "diagramSig": "",
                "imageCount": 0,
                "contentSig": bridge._compute_content_sig(rec_a_phone),
            },
            {
                "id": "m_sync_c",
                "primaryKpId": "M03.07",
                "stemFingerprint": "deletedbydesktop",
                "createdAt": t0,
                "updatedAt": t0,
                "fsrsLastReviewAt": t0,
                "fsrsReps": 1,
                "hasDiagram": False,
                "diagramSig": "",
                "imageCount": 0,
                "contentSig": "00000000",
            },
            {
                "id": "m_sync_d",
                "primaryKpId": "M03.07",
                "stemFingerprint": bridge._normalize_stem_fingerprint(rec_d_phone["stemLatex"]),
                "createdAt": t0,
                "updatedAt": t0 + 3000,
                "fsrsLastReviewAt": t0,
                "fsrsReps": 1,
                "hasDiagram": False,
                "diagramSig": "",
                "imageCount": 0,
                "contentSig": bridge._compute_content_sig(rec_d_phone),
            },
        ]

        # 阶段一：diff
        r_diff = await self.client.post(
            "/v1/mathstudy/mistakes/sync-diff",
            headers=hdr,
            json={
                "clientMistakes": manifest,
                "deletedMistakes": {"m_sync_b": t0 + 6000},
                "kpStates": {},
            },
        )
        self.assertEqual(r_diff.status, 200)
        diff_data = await r_diff.json()
        self.assertTrue(diff_data["ok"])
        # 电脑端题 B 应被手机的删除墓碑删掉
        self.assertEqual(diff_data["serverDeletedCount"], 1)
        self.assertIn("m_sync_c", diff_data["deletedMistakes"])
        self.assertIn("m_sync_b", diff_data["deletedMistakes"])
        # 题 A（手机 FSRS 更新）与题 D（电脑没有）需上传；题 C 已被删不需要上传
        self.assertEqual(set(diff_data["needFromClient"]), {"m_sync_a", "m_sync_d"})

        # 阶段二：push
        r_push = await self.client.post(
            "/v1/mathstudy/mistakes/sync-push",
            headers=hdr,
            json={
                "records": [rec_a_phone, rec_d_phone],
                "deletedMistakes": {"m_sync_b": t0 + 6000},
                "kpStates": {},
            },
        )
        self.assertEqual(r_push.status, 200)
        push_data = await r_push.json()
        by_id = {r["id"]: r for r in push_data["mergedRecords"]}
        # 题 A 应同时保留电脑的新 SVG 与手机的新 FSRS 复习次数！
        self.assertIsNotNone(by_id["m_sync_a"]["diagram"])
        self.assertEqual(by_id["m_sync_a"]["diagram"]["kind"], "2d")
        self.assertEqual(by_id["m_sync_a"]["fsrs"]["reps"], 2)
        self.assertIn("m_sync_d", by_id)

        # 验证电脑端 SQLite 最终仅存 m_sync_a 和 m_sync_d，m_sync_b 已删
        conn = sqlite3.connect(str(self.srv.db_path))
        ids = {row[0] for row in conn.execute("SELECT id FROM mistakes").fetchall()}
        del_ids = {row[0] for row in conn.execute("SELECT id FROM deleted_mistakes").fetchall()}
        conn.close()
        self.assertEqual(ids, {"m_sync_a", "m_sync_d"})
        self.assertEqual(del_ids, {"m_sync_b", "m_sync_c"})

        # 再次 diff（双端已对齐）应 0 上传 0 下发
        manifest_aligned = [
            {
                "id": rec["id"],
                "primaryKpId": rec["primaryKpId"],
                "stemFingerprint": bridge._normalize_stem_fingerprint(rec["stemLatex"]),
                "createdAt": rec["createdAt"],
                "updatedAt": bridge._get_mistake_updated_at(rec),
                "fsrsLastReviewAt": rec["fsrs"]["lastReviewAt"],
                "fsrsReps": rec["fsrs"]["reps"],
                "hasDiagram": rec.get("diagram") is not None,
                "diagramSig": bridge._compute_diagram_sig(rec.get("diagram")),
                "imageCount": len(bridge._get_mistake_images(rec)),
                "contentSig": bridge._compute_content_sig(rec),
            }
            for rec in (by_id["m_sync_a"], by_id["m_sync_d"])
        ]
        r_diff2 = await self.client.post(
            "/v1/mathstudy/mistakes/sync-diff",
            headers=hdr,
            json={
                "clientMistakes": manifest_aligned,
                "deletedMistakes": push_data["deletedMistakes"],
                "kpStates": push_data["kpStates"],
            },
        )
        diff2 = await r_diff2.json()
        self.assertEqual(diff2["needFromClient"], [])
        self.assertEqual(diff2["pushToClient"], [])


if __name__ == "__main__":
    unittest.main()
