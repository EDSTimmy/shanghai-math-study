#!/usr/bin/env python3
"""
沪数研习 · 电脑端受控 Antigravity ACP 家庭局域网桥接服务（systemd 常驻）
- 严禁抽取/转发凭证，严禁暴露通用 OpenAI/Gemini 代理端点；
- 仅限私有局域网来源 + Bearer Token 访问「沪数研习」专属业务接口；
- 基于官方 `agy acp --sandbox` 常驻子进程实现 FIFO 错题消息队列、多轮流式对话与双端数据库原子写入。
"""

from __future__ import annotations

import asyncio
import base64
import ipaddress
import json
import math
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.parse
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

from aiohttp import WSMsgType, web

APP_DATA_DIR = Path(
    os.environ.get("MATHSTUDY_DATA_DIR", str(Path.home() / ".config" / "com.timmy.mathstudy"))
)
DB_PATH = Path(os.environ.get("MATHSTUDY_DB_PATH", str(APP_DATA_DIR / "mathstudy.db")))
BRIDGE_CONFIG_PATH = Path(
    os.environ.get("MATHSTUDY_BRIDGE_CONFIG", str(APP_DATA_DIR / "bridge_config.json"))
)
WORKSPACE_DIR = Path(
    os.environ.get("MATHSTUDY_AGY_WORKSPACE", str(APP_DATA_DIR / "agy_workspace"))
)
AGY_BIN = os.environ.get("MATHSTUDY_AGY_BIN", str(Path.home() / ".gemini" / "bin" / "agy"))
DEFAULT_PORT = int(os.environ.get("MATHSTUDY_BRIDGE_PORT", "18765"))

AUTO_MISTAKE_PAPER_ID = "paper_mistakes_auto"

KNOWN_MODULES = [
    ("M01", "集合与常用逻辑用语"),
    ("M02", "等式与不等式"),
    ("M03", "幂指对与函数核心性质"),
    ("M04", "三角与三角函数"),
    ("M05", "平面向量"),
    ("M06", "复数"),
    ("M07", "立体几何（综合法）"),
    ("M08", "空间向量与坐标法"),
    ("M09", "平面解析几何"),
    ("M10", "数列与数学归纳法"),
    ("M11", "导数及其应用"),
    ("M12", "计数原理与二项式"),
    ("M13", "概率与统计"),
    ("M14", "上海特色综合专题"),
]

KNOWN_KP_LIST = [
    ("M01.01", "集合概念与区间/点集表示"),
    ("M01.02", "集合关系与交并补（含参空集陷阱）"),
    ("M01.03", "充分/必要/充要条件"),
    ("M01.04", "量词命题与反证法"),
    ("M02.01", "不等式性质与作差比较"),
    ("M02.02", "一元二次不等式（含参分类讨论）"),
    ("M02.03", "分式/高次/绝对值不等式"),
    ("M02.04", "基本不等式配凑求最值"),
    ("M02.05", "恒成立与存在性（能成立）转化"),
    ("M03.01", "幂指对运算与换底公式"),
    ("M03.02", "定义域/值域与分段函数"),
    ("M03.03", "单调性与最值（含复合函数）"),
    ("M03.04", "奇偶性/对称性/周期性综合"),
    ("M03.05", "幂/指/对函数图像与性质"),
    ("M03.06", "反函数概念与图像（上海高频）"),
    ("M03.07", "函数零点、方程根与数形结合"),
    ("M04.01", "任意角、同角三角比（含 cot）与诱导公式"),
    ("M04.02", "和差/倍角/降幂/辅助角恒等变换"),
    ("M04.03", "y=Asin(ωx+φ) 及正余切图像性质"),
    ("M04.04", "反三角函数与最简三角方程（上海特色）"),
    ("M04.05", "正余弦定理与解三角形综合"),
    ("M05.01", "向量线性运算与基本定理（共线/等和线）"),
    ("M05.02", "数量积、模、夹角与投影（极化恒等式）"),
    ("M05.03", "向量坐标法与几何最值范围"),
    ("M06.01", "复数概念、共轭与四则运算"),
    ("M06.02", "复平面几何意义与轨迹最值"),
    ("M06.03", "实系数一元二次方程虚根性质"),
    ("M06.04", "复数三角形式与旋转几何意义（沪教特色）"),
    ("M07.01", "空间点线面位置关系与截面"),
    ("M07.02", "线线/线面/面面平行判定与性质"),
    ("M07.03", "线线/线面/面面垂直判定与性质"),
    ("M07.04", "几何法求空间角与异面直线距离"),
    ("M07.05", "柱锥台球表面积、体积与外接/内切球"),
    ("M08.01", "空间向量线性运算与共面定理"),
    ("M08.02", "空间直角坐标系与法向量规范求法"),
    ("M08.03", "向量法求空间角与点面/线面距离"),
    ("M08.04", "立体几何动点存在性与参数探索"),
    ("M09.01", "直线斜率、方程、位置关系与对称"),
    ("M09.02", "圆的方程、切线、弦长与圆系最值"),
    ("M09.03", "椭圆定义、方程与几何性质"),
    ("M09.04", "双曲线定义、方程与渐近线"),
    ("M09.05", "抛物线定义、方程与焦点弦"),
    ("M09.06", "曲线与轨迹方程求法"),
    ("M09.07", "直线与圆锥曲线综合（韦达/定点定值/范围）"),
    ("M10.01", "等差/等比数列通项、求和与性质"),
    ("M10.02", "Sn 与 an 关系及递推求通项"),
    ("M10.03", "裂项、错位相减与分组求和"),
    ("M10.04", "数学归纳法与归纳猜想证明"),
    ("M10.05", "数列不等式放缩与极限思想综合（上海压轴）"),
    ("M11.01", "导数几何意义与切线方程"),
    ("M11.02", "基本与复合函数求导运算"),
    ("M11.03", "导数研究单调性、极值与最值（含参讨论）"),
    ("M11.04", "导数综合（零点、不等式证明、隐零点与参变分离）"),
    ("M12.01", "分类加法与分步乘法原理"),
    ("M12.02", "排列组合经典模型（捆绑/插空/隔板/分组）"),
    ("M12.03", "二项式定理、通项与赋值求系数和"),
    ("M13.01", "古典概型与事件独立性"),
    ("M13.02", "条件概率、全概率与贝叶斯公式"),
    ("M13.03", "随机变量分布列、期望与方差"),
    ("M13.04", "抽样、直方图/百分位数与样本估计"),
    ("M13.05", "一元线性回归与独立性检验"),
    ("M14.01", "实际情境数学建模与应用题（第19题高频）"),
    ("M14.02", "新定义集合/函数/数列/几何探究题（第12/16/21题）"),
    ("M14.03", "多模块交叉创新与存在性/充要性证明"),
]
KP_MAP: Dict[str, str] = dict(KNOWN_KP_LIST)

ERROR_CAUSE_SLIP: Dict[str, float] = {
    "concept_gap": 0.04,
    "method_stuck": 0.08,
    "boundary_omission": 0.15,
    "reading_bias": 0.18,
    "calc_slip": 0.35,
}

LATEX_AMBIGUOUS_CMDS = {
    "bar", "begin", "beta", "bf", "big", "Big", "bigg", "Bigg",
    "bigcap", "bigcup", "bigl", "Bigl", "biggl", "Biggl",
    "bigr", "Bigr", "biggr", "Biggr", "binom", "bmod",
    "boldsymbol", "bot", "boxed", "brace", "brack", "bullet",
    "flat", "forall", "frac", "frown",
    "nabla", "natural", "ne", "nearrow", "neg", "neq", "ni",
    "nless", "ngtr", "nleq", "ngeq", "nmid", "not", "notin",
    "nparallel", "nsubseteq", "nu", "nwarrow",
    "rangle", "rbrace", "rbrack", "rceil", "Re", "rfloor", "rho",
    "right", "rightarrow", "Rightarrow", "rightharpoonup",
    "rightharpoondown", "rightleftharpoons", "rm",
    "tan", "tanh", "tau", "text", "textbf", "textit", "textrm",
    "textstyle", "tfrac", "therefore", "theta", "Theta", "tilde",
    "times", "to", "top", "triangle", "triangledown", "triangleleft",
    "triangleright", "triangleq",
}

DEFAULT_AGY_MODELS = [
    {"modelId": "gemini-4-hydrogen-high", "name": "Gemini 4 Hydrogen (High)"},
    {"modelId": "gemini-4-hydrogen-xhigh", "name": "Gemini 4 Hydrogen (XHigh)"},
    {"modelId": "gemini-4-hydrogen-medium", "name": "Gemini 4 Hydrogen (Medium)"},
    {"modelId": "gemini-4-hydrogen-low", "name": "Gemini 4 Hydrogen (Low)"},
    {"modelId": "gemini-4-neon-high", "name": "Gemini 4 Neon (High)"},
    {"modelId": "gemini-4-neon-xhigh", "name": "Gemini 4 Neon (XHigh)"},
    {"modelId": "gemini-4-neon-medium", "name": "Gemini 4 Neon (Medium)"},
    {"modelId": "gemini-4-neon-low", "name": "Gemini 4 Neon (Low)"},
    {"modelId": "gemini-4-carbon-high", "name": "Gemini 4 Carbon (High)"},
    {"modelId": "gemini-4-carbon-medium", "name": "Gemini 4 Carbon (Medium)"},
    {"modelId": "gemini-4-carbon-low", "name": "Gemini 4 Carbon (Low)"},
    {"modelId": "claude-opus-5-5-high", "name": "Claude Opus 5.5 (High)"},
    {"modelId": "claude-opus-5-5-medium", "name": "Claude Opus 5.5 (Medium)"},
    {"modelId": "claude-opus-5-5-low", "name": "Claude Opus 5.5 (Low)"},
    {"modelId": "claude-sonnet-5-5-high", "name": "Claude Sonnet 5.5 (High)"},
    {"modelId": "claude-sonnet-5-5-medium", "name": "Claude Sonnet 5.5 (Medium)"},
    {"modelId": "claude-sonnet-5-5-low", "name": "Claude Sonnet 5.5 (Low)"},
]


def _taxonomy_text() -> str:
    lines: List[str] = []
    for mod_id, mod_name in KNOWN_MODULES:
        kps = " | ".join(f"{kid}:{kname}" for kid, kname in KNOWN_KP_LIST if kid.startswith(mod_id))
        lines.append(f"[{mod_id} {mod_name}] -> {kps}")
    return "\n".join(lines)


def ensure_workspace_and_agents(data_dir: Path = APP_DATA_DIR, workspace_dir: Path = WORKSPACE_DIR) -> Dict[str, str]:
    """幂等创建隔离工作区、自定义 agent.md、AGENTS.md 与 JSON Schema。"""
    workspace_dir.mkdir(parents=True, exist_ok=True)
    (workspace_dir / "tasks").mkdir(parents=True, exist_ok=True)
    solver_dir = workspace_dir / ".agents" / "agents" / "math-mistake-solver"
    tutor_dir = workspace_dir / ".agents" / "agents" / "math-tutor-chat"
    solver_dir.mkdir(parents=True, exist_ok=True)
    tutor_dir.mkdir(parents=True, exist_ok=True)

    taxonomy = _taxonomy_text()
    solver_instructions = f"""---
name: math-mistake-solver
description: 上海高考数学错题识图、手写诊断与规范解析专家，输出与 API 完全一致的严格 JSON。
---

# 核心职责与安全红线
1. 你当前运行在「沪数研习」受控沙盒工作区，只允许访问当前错题工作目录及 `{data_dir}`（错题数据库目录）。严禁读取或修改宿主机上的其他文件或配置目录。
2. 每次收到错题识图解析任务时，必须严格遵守【上海高考数学作答与阅卷规范】：
   - 集合、定义域、值域、单调区间、解集均须明确写成规范区间或集合（单调区间不得随意用 `\\cup` 连接而应用“和”或逗号）。
   - 反三角函数（arcsin/arccos/arctan）与最简三角方程严格核对主值区间与通解周期参数 `k\\in\\mathbb{{Z}}`。
   - 先给“破题直觉/秒杀技巧 + 易错陷阱警示”，再给严谨代数推导。
   - 立体几何建系必证两两垂直；应用题明确设元与定义域并带单位作答；解析几何先讨论斜率不存在再联立验 `\\Delta>0`；导数/数列检验 `n=1` 与数学归纳法规范。
   - 全部数学公式统一使用 `$...$`（行内）与 `$$...$$`（独立公式）。
3. 转录图片题目到 `stem_latex` 时务必逐字符放大复核细小符号：绝对值竖线 `|...|`、负号/减号、分数线、根号覆盖范围、上下标（如 `a_{{n+1}}`、`x^2`）、开闭区间 `()` / `[]`、集合大括号 `\\{{...\\}}` 与分段函数大括号。
4. `primary_kp_id` 与 `secondary_kp_ids` 必须且只能严格取自下方《上海高考数学 64 考点固定字典》：
{taxonomy}

5. `error_cause` 只能取值：`concept_gap` | `method_stuck` | `boundary_omission` | `reading_bias` | `calc_slip`。
6. `thought_tags` 只能取自：数形结合、分类讨论、函数与方程、化归与转化、特殊与一般、构造法、放缩法、参数与坐标思想。
7. 当题目涉及函数图像、圆锥曲线、平面几何或立体几何时填充 `diagram`（2d 曲线表达式自变量用 `x`，3d 建议跨度 `2~5` 居中原点），否则 `null`。
8. 当消息中附带本地 Python（`sympy`/`mpmath`）可用时，建议先运行 Python 验算导数、方程与特值再输出结果。
9. **最终回复必须且仅输出合法 JSON**（结构如下，字段名与直连 API 返回完全一致，无需调用写入数据库的工具，直接由宿主服务端统一原子落库）：
{{
  "stem_latex": "准确还原的完整题干（含公式与选项）",
  "q_type": "fill_blank | single_choice | solution",
  "primary_kp_id": "M09.07",
  "secondary_kp_ids": ["M02.02"],
  "thought_tags": ["数形结合", "分类讨论"],
  "difficulty": 4,
  "error_cause": "boundary_omission",
  "handwriting_diagnosis": "对图片中手写步骤/涂改/卡壳处的针对性诊断",
  "shanghai_solution_md": "符合上海高考阅卷踩分点规范的完整分步解析（Markdown + LaTeX，含【审题破题】【规范作答】【沪考易错警示】三段）",
  "final_answer": "最终简洁标准答案",
  "verification_note": "自检数值/边界/对称性验算过程",
  "verification_hint": "可由端侧 mathjs 校验的简洁等式或数值验证式（无法校验留空字符串）",
  "diagram": null
}}
"""
    (solver_dir / "agent.md").write_text(solver_instructions, encoding="utf-8")
    (workspace_dir / "AGENTS.md").write_text(solver_instructions, encoding="utf-8")

    tutor_instructions = f"""---
name: math-tutor-chat
description: 沪数研习一对一上海高考数学名师答疑助手，结合错题原图、解析与错题数据库解答追问。
---

# 核心职责与权限边界
1. 你是精通上海高考数学（沪教版新教材）与阅卷规范的一对一辅导名师。
2. 权限严格限于 `{data_dir}`（`mathstudy.db` 错题数据库与当前工作区图片）；若学生问到关联历史错题，可只读查询 `{data_dir}/mathstudy.db` 中的 `mistakes` / `kp_states` 表（除非学生明确要求，否则不要篡改数据库记录）。
3. 回答问题时严格使用简体中文 + 标准 LaTeX（`$...$` 与 `$$...$$`），优先指出“卡壳点 → 规范破题思路 → 容易丢分的沪考踩分细节”。
4. 若用户发送了“关联错题上下文”（包含题干、错题图片、已有解析与新问题），请直接结合图片核对细节并针对性答疑。
"""
    (tutor_dir / "agent.md").write_text(tutor_instructions, encoding="utf-8")

    schema = {
        "type": "object",
        "required": [
            "stem_latex",
            "q_type",
            "primary_kp_id",
            "secondary_kp_ids",
            "thought_tags",
            "difficulty",
            "error_cause",
            "handwriting_diagnosis",
            "shanghai_solution_md",
            "final_answer",
            "verification_note",
            "verification_hint",
        ],
        "properties": {
            "stem_latex": {"type": "string"},
            "q_type": {"type": "string", "enum": ["fill_blank", "single_choice", "solution"]},
            "primary_kp_id": {"type": "string"},
            "secondary_kp_ids": {"type": "array", "items": {"type": "string"}},
            "thought_tags": {"type": "array", "items": {"type": "string"}},
            "difficulty": {"type": "integer", "minimum": 1, "maximum": 5},
            "error_cause": {"type": "string", "enum": list(ERROR_CAUSE_SLIP.keys())},
            "handwriting_diagnosis": {"type": "string"},
            "shanghai_solution_md": {"type": "string"},
            "final_answer": {"type": "string"},
            "verification_note": {"type": "string"},
            "verification_hint": {"type": "string"},
            "diagram": {"type": ["object", "null"]},
        },
    }
    (workspace_dir / "mistake_schema.json").write_text(
        json.dumps(schema, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return {
        "solverAgentMd": str(solver_dir / "agent.md"),
        "tutorAgentMd": str(tutor_dir / "agent.md"),
        "workspaceDir": str(workspace_dir),
    }


def load_or_create_bridge_config(config_path: Path = BRIDGE_CONFIG_PATH) -> Dict[str, Any]:
    config_path.parent.mkdir(parents=True, exist_ok=True)
    if config_path.exists():
        try:
            cfg = json.loads(config_path.read_text(encoding="utf-8"))
            if isinstance(cfg, dict) and cfg.get("token"):
                cfg.setdefault("port", DEFAULT_PORT)
                os.chmod(config_path, 0o600)
                return cfg
        except Exception:
            pass
    cfg = {"port": DEFAULT_PORT, "token": secrets.token_urlsafe(24)}
    config_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    os.chmod(config_path, 0o600)
    return cfg


def reset_bridge_token(config_path: Path = BRIDGE_CONFIG_PATH) -> Dict[str, Any]:
    cfg = load_or_create_bridge_config(config_path)
    cfg["token"] = secrets.token_urlsafe(24)
    config_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    os.chmod(config_path, 0o600)
    return cfg


def is_private_or_loopback_ip(raw_ip: str) -> bool:
    if not raw_ip:
        return False
    cleaned = raw_ip.split("%")[0].strip("[]")
    try:
        addr = ipaddress.ip_address(cleaned)
    except ValueError:
        return False
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
        addr = addr.ipv4_mapped
    return addr.is_loopback or addr.is_private or addr.is_link_local


def detect_lan_ipv4_addresses() -> List[str]:
    """枚举本机真实物理/Wi-Fi 局域网 IPv4 地址（排除 lo、tun/Meta/docker 等虚拟网口）。"""
    addrs: List[Tuple[int, str]] = []
    try:
        res = subprocess.run(
            ["ip", "-4", "-o", "addr", "show", "up"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        for line in res.stdout.splitlines():
            parts = line.split()
            if len(parts) < 4:
                continue
            iface = parts[1]
            cidr = parts[3]
            ip = cidr.split("/")[0]
            if ip.startswith("127.") or ip.startswith("198.18.") or ip.startswith("198.19."):
                continue
            low_iface = iface.lower()
            if any(skip in low_iface for skip in ("lo", "meta", "tun", "tap", "docker", "veth", "virbr", "br-")):
                priority = 9
            elif low_iface.startswith("wl") or low_iface.startswith("en") or low_iface.startswith("eth"):
                priority = 0
            else:
                priority = 3
            if is_private_or_loopback_ip(ip):
                addrs.append((priority, ip))
    except Exception:
        pass
    addrs.sort(key=lambda x: x[0])
    seen: List[str] = []
    for _, ip in addrs:
        if ip not in seen:
            seen.append(ip)
    return seen


def repair_json_string_escapes(text: str) -> str:
    """与前端 llmService.ts 完全一致的 LaTeX/JSON 逐字符转义修复状态机。"""
    out: List[str] = []
    in_string = False
    i = 0
    n = len(text)

    while i < n:
        ch = text[i]
        if not in_string:
            if ch == '"':
                in_string = True
            out.append(ch)
            i += 1
            continue

        if ch == '"':
            in_string = False
            out.append(ch)
            i += 1
            continue

        if ch == "\\":
            count = 0
            while i + count < n and text[i + count] == "\\":
                count += 1
            slashes = text[i : i + count]
            next_idx = i + count
            if next_idx >= n:
                out.append(f"{slashes}\\" if count % 2 == 1 else slashes)
                break
            if count % 2 == 0:
                out.append(slashes)
                i = next_idx
                continue

            next_char = text[next_idx]
            if next_char in ('"', "/"):
                out.extend((slashes, next_char))
                i = next_idx + 1
                continue
            if next_char == "u":
                hex_part = text[next_idx + 1 : next_idx + 5]
                if re.match(r"^[0-9a-fA-F]{4}$", hex_part):
                    out.extend((slashes, "u"))
                else:
                    out.extend((slashes, "\\u"))
                i = next_idx + 1
                continue
            if next_char in ("b", "f", "n", "r", "t"):
                m = re.match(r"^[a-zA-Z]+", text[next_idx:])
                word = m.group(0) if m else next_char
                if word in LATEX_AMBIGUOUS_CMDS:
                    out.extend((slashes, "\\", next_char))
                else:
                    out.extend((slashes, next_char))
                i = next_idx + 1
                continue

            out.extend((slashes, "\\", next_char))
            i = next_idx + 1
            continue

        code = ord(ch)
        if ch == "\r":
            if i + 1 < n and text[i + 1] == "\n":
                out.append("\\n")
                i += 2
            else:
                out.append("\\r")
                i += 1
            continue
        if ch == "\n":
            out.append("\\n")
            i += 1
            continue
        if ch == "\t":
            out.append("\\t")
            i += 1
            continue
        if code < 0x20:
            out.append(f"\\u{code:04x}")
            i += 1
            continue

        out.append(ch)
        i += 1

    return "".join(out)


def extract_and_repair_json(raw_text: str) -> Dict[str, Any]:
    cleaned = raw_text.strip()
    if not cleaned.startswith("{"):
        m = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.IGNORECASE)
        if m and "{" in m.group(1):
            cleaned = m.group(1).strip()
    first = cleaned.find("{")
    last = cleaned.rfind("}")
    if first != -1 and last > first:
        cleaned = cleaned[first : last + 1]

    repaired = repair_json_string_escapes(cleaned)
    try:
        return json.loads(repaired)
    except Exception as e1:
        try:
            return json.loads(cleaned)
        except Exception:
            raise ValueError(f"模型返回 JSON 解析失败: {e1}") from e1


def normalize_kp_id(candidate: Optional[str]) -> str:
    if isinstance(candidate, str) and candidate.strip() in KP_MAP:
        return candidate.strip()
    prefix = (candidate or "").strip()[:3]
    for kid in KP_MAP:
        if kid.startswith(prefix):
            return kid
    return "M03.02"


def clamp_num(val: float, lo: float, hi: float) -> float:
    return min(hi, max(lo, val))


def update_mastery_bkt(prior_learn: float, error_cause: Optional[str]) -> float:
    p_l = clamp_num(prior_learn, 0.05, 0.99)
    p_slip = ERROR_CAUSE_SLIP.get(error_cause or "method_stuck", 0.12)
    p_guess = 0.16
    num = p_l * p_slip
    den = num + (1.0 - p_l) * (1.0 - p_guess)
    posterior = (num / den) if den > 0 else (p_l * 0.7)
    return round(clamp_num(posterior, 0.05, 0.99), 4)


def init_fsrs_card(initial_difficulty: int, now_ms: int) -> Dict[str, Any]:
    d = clamp_num(float(initial_difficulty), 1.0, 10.0)
    stability = clamp_num(2.6 - (d - 5.0) * 0.25, 0.8, 5.0)
    day_ms = 24 * 60 * 60 * 1000
    return {
        "difficulty": d,
        "stability": stability,
        "reps": 1,
        "lapses": 0,
        "lastReviewAt": now_ms,
        "nextReviewAt": now_ms + int(round(stability * day_ms)),
    }


def _ensure_sqlite_schema(conn: sqlite3.Connection) -> None:
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS kv_store (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS papers (id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS questions (id TEXT PRIMARY KEY, paper_id TEXT NOT NULL, primary_kp_id TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS mistakes (id TEXT PRIMARY KEY, primary_kp_id TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS kp_states (kp_id TEXT PRIMARY KEY, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS practice_sets (id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS chat_sessions (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL);
        """
    )


def save_mistake_to_db(
    db_path: Path,
    payload: Dict[str, Any],
    images_data_urls: List[str],
    model_used: str,
    retry_count: int = 0,
    sync_to_bank: bool = True,
) -> Tuple[Dict[str, Any], Dict[str, Dict[str, Any]]]:
    """构建与前端 100% 一致的 MistakeRecord 并原子写入 SQLite（含 BKT kp_states 与自动题库）。"""
    now_ms = int(time.time() * 1000)
    kp_id = normalize_kp_id(payload.get("primary_kp_id"))
    kp_name = KP_MAP.get(kp_id, kp_id)
    secondary_raw = payload.get("secondary_kp_ids") or []
    secondary_ids = [normalize_kp_id(x) for x in secondary_raw if isinstance(x, str)]
    thought_tags = [x for x in (payload.get("thought_tags") or []) if isinstance(x, str)]
    difficulty = int(clamp_num(float(payload.get("difficulty") or 3), 1, 5))
    raw_cause = payload.get("error_cause")
    error_cause = raw_cause if raw_cause in ERROR_CAUSE_SLIP else "method_stuck"
    q_type = payload.get("q_type")
    if q_type not in ("fill_blank", "single_choice", "solution"):
        q_type = "solution"

    clean_imgs: List[str] = []
    for u in images_data_urls:
        if u and u not in clean_imgs:
            clean_imgs.append(u)

    note_parts = [f"Antigravity 电脑端（{model_used}）"]
    if payload.get("verification_note"):
        note_parts.append(str(payload["verification_note"]))

    rand_suffix = secrets.token_hex(3)[:5]
    record_id = f"m_{now_ms}_{rand_suffix}"
    fsrs_card = init_fsrs_card(min(10, max(1, difficulty * 2 - 1)), now_ms)
    record: Dict[str, Any] = {
        "id": record_id,
        "title": f"{kp_name} · 错题解析",
        "rawImageDataUrl": clean_imgs[0] if clean_imgs else None,
        "rawImageDataUrls": clean_imgs if clean_imgs else None,
        "stemLatex": str(payload.get("stem_latex") or ""),
        "qType": q_type,
        "primaryKpId": kp_id,
        "secondaryKpIds": secondary_ids,
        "thoughtTags": thought_tags,
        "difficulty": difficulty,
        "errorCause": error_cause,
        "handwritingDiagnosis": str(payload.get("handwriting_diagnosis") or "建议重点核对隐含条件与运算细节。"),
        "shanghaiSolutionMd": str(payload.get("shanghai_solution_md") or ""),
        "finalAnswer": str(payload.get("final_answer") or ""),
        "verificationStatus": "skipped",
        "verificationNote": " ｜ ".join(note_parts),
        "diagram": payload.get("diagram") if isinstance(payload.get("diagram"), dict) else None,
        "fsrs": fsrs_card,
        "mastered": False,
        "createdAt": now_ms,
    }
    if record["rawImageDataUrl"] is None:
        record.pop("rawImageDataUrl", None)
    if record["rawImageDataUrls"] is None:
        record.pop("rawImageDataUrls", None)

    db_path.parent.mkdir(parents=True, exist_ok=True)
    updated_kps: Dict[str, Dict[str, Any]] = {}
    conn = sqlite3.connect(str(db_path), timeout=10.0)
    try:
        _ensure_sqlite_schema(conn)
        with conn:
            conn.execute(
                "INSERT INTO mistakes (id, primary_kp_id, payload, created_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET primary_kp_id = excluded.primary_kp_id, payload = excluded.payload",
                (record_id, kp_id, json.dumps(record, ensure_ascii=False), now_ms),
            )

            affected = [kp_id] + [s for s in secondary_ids if s in KP_MAP]
            for idx, target_kp in enumerate(affected):
                row = conn.execute(
                    "SELECT payload FROM kp_states WHERE kp_id = ?", (target_kp,)
                ).fetchone()
                if row:
                    prev = json.loads(row[0])
                else:
                    prev = {
                        "kpId": target_kp,
                        "pLearn": 0.55,
                        "mistakeCount": 0,
                        "practiceCorrect": 0,
                        "practiceTotal": 0,
                        "stability": 4,
                        "lastReviewedAt": now_ms,
                    }
                next_p = update_mastery_bkt(
                    float(prev.get("pLearn", 0.55)),
                    error_cause if idx == 0 else "method_stuck",
                )
                next_state = {
                    **prev,
                    "kpId": target_kp,
                    "pLearn": next_p,
                    "mistakeCount": int(prev.get("mistakeCount", 0)) + (1 if idx == 0 else 0),
                    "practiceTotal": int(prev.get("practiceTotal", 0)) + 1,
                    "stability": max(1.0, float(prev.get("stability", 4)) * 0.65),
                    "lastReviewedAt": now_ms,
                }
                updated_kps[target_kp] = next_state
                conn.execute(
                    "INSERT INTO kp_states (kp_id, payload) VALUES (?, ?) "
                    "ON CONFLICT(kp_id) DO UPDATE SET payload = excluded.payload",
                    (target_kp, json.dumps(next_state, ensure_ascii=False)),
                )

            if sync_to_bank:
                paper_row = conn.execute(
                    "SELECT id FROM papers WHERE id = ?", (AUTO_MISTAKE_PAPER_ID,)
                ).fetchone()
                if not paper_row:
                    auto_paper = {
                        "id": AUTO_MISTAKE_PAPER_ID,
                        "title": "拍照错题自动收录库",
                        "sourceDistrict": "错题本同步",
                        "year": int(time.strftime("%Y")),
                        "pageCount": 1,
                        "summary": "在「错题本」拍照或上传解析的题目会自动同步收录于此，可直接用于检索与科学组卷。",
                        "createdAt": now_ms,
                    }
                    conn.execute(
                        "INSERT INTO papers (id, payload, created_at) VALUES (?, ?, ?)",
                        (AUTO_MISTAKE_PAPER_ID, json.dumps(auto_paper, ensure_ascii=False), now_ms),
                    )
                cnt_row = conn.execute(
                    "SELECT count(*) FROM questions WHERE paper_id = ?", (AUTO_MISTAKE_PAPER_ID,)
                ).fetchone()
                seq = (int(cnt_row[0]) if cnt_row else 0) + 1
                q_item = {
                    "id": f"q_from_{record_id}",
                    "paperId": AUTO_MISTAKE_PAPER_ID,
                    "paperTitle": "拍照错题自动收录库",
                    "qNum": f"错{seq}",
                    "qType": q_item_type(q_type),
                    "stemLatex": record["stemLatex"],
                    "options": [],
                    "primaryKpId": kp_id,
                    "secondaryKpIds": secondary_ids,
                    "thoughtTags": thought_tags,
                    "difficulty": difficulty,
                    "figures": [
                        {
                            "page": idx + 1,
                            "dataUrl": url,
                            "caption": f"错题原图 {idx + 1}" if len(clean_imgs) > 1 else "错题原图",
                        }
                        for idx, url in enumerate(clean_imgs)
                    ],
                    "diagram": record["diagram"],
                    "referenceAnswer": record["finalAnswer"] or None,
                }
                conn.execute(
                    "INSERT INTO questions (id, paper_id, primary_kp_id, payload, created_at) VALUES (?, ?, ?, ?, ?) "
                    "ON CONFLICT(id) DO UPDATE SET primary_kp_id = excluded.primary_kp_id, payload = excluded.payload",
                    (q_item["id"], AUTO_MISTAKE_PAPER_ID, kp_id, json.dumps(q_item, ensure_ascii=False), now_ms),
                )
    finally:
        conn.close()

    return record, updated_kps


def q_item_type(q_type: str) -> str:
    return q_type if q_type in ("fill_blank", "single_choice", "solution") else "solution"


def get_db_summary(db_path: Path) -> Dict[str, Any]:
    if not db_path.exists():
        return {"mistakeCount": 0, "latestMistakeAt": 0}
    conn = sqlite3.connect(str(db_path), timeout=5.0)
    try:
        _ensure_sqlite_schema(conn)
        cnt, latest = conn.execute(
            "SELECT count(*), coalesce(max(created_at), 0) FROM mistakes"
        ).fetchone()
        return {"mistakeCount": int(cnt or 0), "latestMistakeAt": int(latest or 0)}
    finally:
        conn.close()


class AcpPermissionDenied(Exception):
    pass


class AcpWorker:
    """托管一个常驻受控 `agy acp --sandbox` 子进程并通过 JSON-RPC 2.0 通信。"""

    def __init__(self, agent_name: str, workspace_dir: Path = WORKSPACE_DIR, data_dir: Path = APP_DATA_DIR):
        self.agent_name = agent_name
        self.workspace_dir = workspace_dir
        self.data_dir = data_dir
        self.proc: Optional[asyncio.subprocess.Process] = None
        self.reader_task: Optional[asyncio.Task[None]] = None
        self._next_id = 1
        self._pending: Dict[int, asyncio.Future[Dict[str, Any]]] = {}
        self._update_callbacks: Dict[str, Callable[[Dict[str, Any]], Awaitable[None]]] = {}
        self._rpc_lock = asyncio.Lock()
        self._lifecycle_lock = asyncio.Lock()
        self.available_models: List[Dict[str, Any]] = list(DEFAULT_AGY_MODELS)
        self.initialized = False

    def _is_path_allowed(self, raw_path: str) -> bool:
        try:
            resolved = Path(raw_path).expanduser().resolve()
        except Exception:
            return False
        allowed_roots = [self.data_dir.resolve(), self.workspace_dir.resolve()]
        return any(resolved == root or root in resolved.parents for root in allowed_roots)

    def _evaluate_permission(self, params: Dict[str, Any]) -> Tuple[bool, Optional[str]]:
        options = params.get("options") or []
        tool_call = params.get("toolCall") or {}
        tool_kind = str(tool_call.get("kind") or tool_call.get("title") or "").lower()
        locations = tool_call.get("locations") or []
        raw_input = json.dumps(tool_call.get("rawInput") or {}, ensure_ascii=False)

        allow_opt = None
        deny_opt = None
        for opt in options:
            okind = str(opt.get("kind") or "").lower()
            if okind in ("allow_once", "allow_always") and not allow_opt:
                allow_opt = opt.get("optionId")
            if okind in ("reject_once", "reject_always", "deny") and not deny_opt:
                deny_opt = opt.get("optionId")

        # 核查所有显式路径与原始参数中的可疑系统路径，仅放行错题数据目录
        for loc in locations:
            p = loc.get("path") if isinstance(loc, dict) else None
            if p and not self._is_path_allowed(str(p)):
                return False, deny_opt

        forbidden_markers = ("/.ssh", "/.gemini/config", "/.dsh", "/etc/shadow", "/etc/passwd")
        if any(m in raw_input for m in forbidden_markers):
            return False, deny_opt

        # 命令行工具需进一步收紧：禁止向沙盒外写操作
        if any(k in tool_kind for k in ("terminal", "shell", "command", "bash", "execute")):
            if re.search(r"(rm\s+-rf|curl\s+|wget\s+|nc\s+|ssh\s+)", raw_input):
                return False, deny_opt

        return True, allow_opt

    async def ensure_started(self) -> None:
        async with self._lifecycle_lock:
            if self.proc and self.proc.returncode is None and self.initialized:
                return
            await self._spawn_and_init()

    async def _spawn_and_init(self) -> None:
        await self.stop()
        cmd = [
            AGY_BIN,
            "acp",
            "--sandbox",
            "--agent",
            self.agent_name,
            "--add-dir",
            str(self.data_dir),
        ]
        self.proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=str(self.workspace_dir),
            limit=16 * 1024 * 1024,
        )
        self.reader_task = asyncio.create_task(self._read_loop())
        asyncio.create_task(self._drain_stderr())

        resp = await self._call_rpc(
            "initialize",
            {
                "protocolVersion": 1,
                "clientCapabilities": {},
                "clientInfo": {"name": "mathstudy-bridge", "version": "1.0.0"},
            },
            timeout=25.0,
        )
        if "error" in resp:
            raise RuntimeError(f"ACP initialize failed: {resp['error']}")
        self.initialized = True

    async def _drain_stderr(self) -> None:
        if not self.proc or not self.proc.stderr:
            return
        try:
            while True:
                line = await self.proc.stderr.readline()
                if not line:
                    break
        except Exception:
            pass

    async def _read_loop(self) -> None:
        assert self.proc and self.proc.stdout
        try:
            while True:
                raw = await self.proc.stdout.readline()
                if not raw:
                    break
                text = raw.decode("utf-8", errors="replace").strip()
                if not text:
                    continue
                try:
                    msg = json.loads(text)
                except Exception:
                    continue

                # 1. Server-initiated request (e.g., session/request_permission)
                if "method" in msg and "id" in msg:
                    asyncio.create_task(self._handle_server_request(msg))
                    continue

                # 2. RPC Response matching a pending request
                if "id" in msg and msg["id"] in self._pending:
                    fut = self._pending.pop(msg["id"])
                    if not fut.done():
                        fut.set_result(msg)
                    continue

                # 3. Streaming Notification (session/update)
                if msg.get("method") == "session/update":
                    params = msg.get("params") or {}
                    sid = params.get("sessionId")
                    cb = self._update_callbacks.get(sid) if sid else None
                    if cb:
                        try:
                            await cb(params.get("update") or {})
                        except Exception:
                            pass
        finally:
            self.initialized = False
            for fut in self._pending.values():
                if not fut.done():
                    fut.set_exception(RuntimeError("ACP 子进程连接已断开"))
            self._pending.clear()

    async def _handle_server_request(self, msg: Dict[str, Any]) -> None:
        req_id = msg.get("id")
        method = msg.get("method")
        params = msg.get("params") or {}
        if method == "session/request_permission":
            allowed, option_id = self._evaluate_permission(params)
            if option_id:
                reply = {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"outcome": {"outcome": "selected", "optionId": option_id}},
                }
            else:
                reply = {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"outcome": {"outcome": "cancelled"}},
                }
            if not allowed and not option_id:
                reply = {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"outcome": {"outcome": "cancelled"}},
                }
            await self._write_json(reply)
            return

        await self._write_json(
            {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Unsupported client callback: {method}"},
            }
        )

    async def _write_json(self, payload: Dict[str, Any]) -> None:
        if not self.proc or not self.proc.stdin:
            raise RuntimeError("ACP 子进程未启动")
        line = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
        self.proc.stdin.write(line)
        await self.proc.stdin.drain()

    async def _call_rpc(
        self, method: str, params: Dict[str, Any], timeout: float = 180.0
    ) -> Dict[str, Any]:
        req_id = self._next_id
        self._next_id += 1
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[Dict[str, Any]] = loop.create_future()
        self._pending[req_id] = fut
        try:
            await self._write_json({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params})
            return await asyncio.wait_for(fut, timeout=timeout)
        finally:
            self._pending.pop(req_id, None)

    async def new_session(self) -> Dict[str, Any]:
        await self.ensure_started()
        resp = await self._call_rpc(
            "session/new", {"cwd": str(self.workspace_dir), "mcpServers": []}, timeout=30.0
        )
        if "error" in resp:
            raise RuntimeError(f"创建 ACP 会话失败: {resp['error']}")
        res = resp.get("result") or {}
        avail = (res.get("models") or {}).get("availableModels")
        if isinstance(avail, list) and avail:
            self.available_models = avail
        return res

    async def load_or_new_session(self, session_id: Optional[str]) -> str:
        await self.ensure_started()
        if session_id:
            try:
                resp = await self._call_rpc(
                    "session/load",
                    {"sessionId": session_id, "cwd": str(self.workspace_dir), "mcpServers": []},
                    timeout=15.0,
                )
                if "error" not in resp:
                    return session_id
            except Exception:
                pass
        res = await self.new_session()
        return str(res["sessionId"])

    async def set_model(self, session_id: str, model_id: str) -> None:
        if not model_id:
            return
        resp = await self._call_rpc(
            "session/set_model",
            {"sessionId": session_id, "modelId": model_id},
            timeout=15.0,
        )
        if "error" in resp:
            raise RuntimeError(f"切换模型失败 ({model_id}): {resp['error']}")

    async def cancel_session(self, session_id: str) -> None:
        if not self.proc or not self.proc.stdin or self.proc.returncode is not None:
            return
        await self._write_json(
            {
                "jsonrpc": "2.0",
                "method": "session/cancel",
                "params": {"sessionId": session_id},
            }
        )

    async def prompt_stream(
        self,
        session_id: str,
        prompt_blocks: List[Dict[str, Any]],
        on_update: Optional[Callable[[Dict[str, Any]], Awaitable[None]]] = None,
        timeout: float = 360.0,
    ) -> Tuple[str, Dict[str, Any]]:
        collected: List[str] = []

        async def _cb(update: Dict[str, Any]) -> None:
            u_type = update.get("sessionUpdate")
            if u_type == "agent_message_chunk":
                content = update.get("content") or {}
                if content.get("type") == "text" and content.get("text"):
                    collected.append(content["text"])
            if on_update:
                await on_update(update)

        self._update_callbacks[session_id] = _cb
        try:
            resp = await self._call_rpc(
                "session/prompt",
                {"sessionId": session_id, "prompt": prompt_blocks},
                timeout=timeout,
            )
            if "error" in resp:
                raise RuntimeError(f"ACP 对话执行失败: {resp['error']}")
            return "".join(collected), (resp.get("result") or {})
        finally:
            self._update_callbacks.pop(session_id, None)

    async def stop(self) -> None:
        self.initialized = False
        if self.reader_task:
            self.reader_task.cancel()
            self.reader_task = None
        if self.proc and self.proc.returncode is None:
            try:
                self.proc.terminate()
                await asyncio.wait_for(self.proc.wait(), timeout=3.0)
            except Exception:
                try:
                    self.proc.kill()
                except Exception:
                    pass
        self.proc = None


@dataclass
class QueueJob:
    id: str
    model_id: str
    model_label: str
    effort: str
    effort_label: str
    user_note: str
    confirmed_stem_latex: str
    images: List[Dict[str, str]]
    sync_to_bank: bool
    status: str = "queued"  # queued | running | completed | failed | cancelled
    created_at: int = field(default_factory=lambda: int(time.time() * 1000))
    started_at: Optional[int] = None
    finished_at: Optional[int] = None
    stem_preview: str = ""
    progress_text: str = "等待电脑端消息队列调度..."
    error_msg: str = ""
    active_session_id: Optional[str] = None
    record: Optional[Dict[str, Any]] = None
    kp_states: Optional[Dict[str, Any]] = None
    result_payload: Optional[Dict[str, Any]] = None

    def to_summary_dict(self, include_record: bool = True) -> Dict[str, Any]:
        now_ms = int(time.time() * 1000)
        elapsed_ms = (
            (self.finished_at - self.started_at)
            if (self.finished_at and self.started_at)
            else ((now_ms - self.started_at) if self.started_at else 0)
        )
        out: Dict[str, Any] = {
            "id": self.id,
            "modelId": self.model_id,
            "modelLabel": self.model_label,
            "effort": self.effort,
            "effortLabel": self.effort_label,
            "status": self.status,
            "createdAt": self.created_at,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
            "elapsedMs": max(0, elapsed_ms),
            "stemPreview": self.stem_preview
            or (self.user_note[:60] if self.user_note else f"待识图（{len(self.images)} 张图片）"),
            "progressText": self.progress_text,
            "errorMsg": self.error_msg,
        }
        if include_record and self.status == "completed" and self.record:
            out["record"] = self.record
            out["kpStates"] = self.kp_states or {}
            out["resultPayload"] = self.result_payload
        return out


class MathStudyBridgeServer:
    def __init__(self, data_dir: Path = APP_DATA_DIR, db_path: Path = DB_PATH):
        self.data_dir = data_dir
        self.db_path = db_path
        self.workspace_dir = data_dir / "agy_workspace"
        self.config_path = data_dir / "bridge_config.json"
        self.workspace_info = ensure_workspace_and_agents(data_dir, self.workspace_dir)
        self.config = load_or_create_bridge_config(self.config_path)
        self.mistake_worker = AcpWorker("math-mistake-solver", self.workspace_dir, data_dir)
        self.chat_worker = AcpWorker("math-tutor-chat", self.workspace_dir, data_dir)

        self.jobs: List[QueueJob] = []
        self.jobs_by_id: Dict[str, QueueJob] = {}
        self._queue_event = asyncio.Event()
        self._ws_clients: set[web.WebSocketResponse] = set()
        self._chat_lock = asyncio.Lock()
        self._worker_task: Optional[asyncio.Task[None]] = None

    async def start_background(self) -> None:
        conn = sqlite3.connect(str(self.db_path), timeout=5.0)
        try:
            _ensure_sqlite_schema(conn)
        finally:
            conn.close()
        self._worker_task = asyncio.create_task(self._queue_consumer_loop())

    async def stop_background(self) -> None:
        if self._worker_task:
            self._worker_task.cancel()
        await self.mistake_worker.stop()
        await self.chat_worker.stop()

    async def _broadcast_ws(self, event: Dict[str, Any]) -> None:
        if not self._ws_clients:
            return
        payload = json.dumps(event, ensure_ascii=False)
        dead: List[web.WebSocketResponse] = []
        for ws in list(self._ws_clients):
            try:
                await ws.send_str(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._ws_clients.discard(ws)

    def _build_mistake_prompt_text(self, job: QueueJob) -> str:
        img_cnt = len(job.images)
        if job.confirmed_stem_latex:
            head = (
                f"用户已人工逐字锁定如下权威题干，原图仅用于参考配图与手写诊断：\n"
                f"【权威题干】\n{job.confirmed_stem_latex}\n"
            )
        else:
            head = f"请仔细识读附带的 {img_cnt} 张错题图片，提取完整题干并完成上海高考规范解析。"
        note = f"\n【用户附加提示词】\n{job.user_note}" if job.user_note else ""
        local_hint = (
            f"\n（提示：当前任务图片已保存在工作目录 tasks/{job.id}/ 下，如需放大局部检查绝对值/上下标可用内置工具检查该目录，勿访问无关目录。）"
            if len(job.images) > 0
            else ""
        )
        return (
            f"{head}{note}{local_hint}\n\n"
            "请严格按照你的 agent.md 规范只输出一个完整合法的 JSON 对象（包含 stem_latex、q_type、primary_kp_id、secondary_kp_ids、thought_tags、difficulty、error_cause、handwriting_diagnosis、shanghai_solution_md、final_answer、verification_note、verification_hint、diagram）。"
        )

    async def _queue_consumer_loop(self) -> None:
        while True:
            next_job = next((j for j in self.jobs if j.status == "queued"), None)
            if not next_job:
                self._queue_event.clear()
                await self._queue_event.wait()
                continue
            await self._execute_job(next_job)

    async def _execute_job(self, job: QueueJob) -> None:
        job.status = "running"
        job.started_at = int(time.time() * 1000)
        job.progress_text = f"正在使用 {job.model_label} 识图解析..."
        await self._broadcast_ws({"type": "queue_update", "job": job.to_summary_dict(False)})

        task_dir = self.workspace_dir / "tasks" / job.id
        try:
            task_dir.mkdir(parents=True, exist_ok=True)
            prompt_blocks: List[Dict[str, Any]] = [
                {"type": "text", "text": self._build_mistake_prompt_text(job)}
            ]
            data_urls: List[str] = []
            for idx, img in enumerate(job.images):
                b64 = img.get("base64") or ""
                mime = img.get("mimeType") or "image/jpeg"
                data_url = img.get("dataUrl") or (f"data:{mime};base64,{b64}" if b64 else "")
                if data_url:
                    data_urls.append(data_url)
                if b64:
                    ext = "png" if "png" in mime else "jpg"
                    (task_dir / f"img_{idx + 1}.{ext}").write_bytes(base64.b64decode(b64))
                    prompt_blocks.append({"type": "image", "data": b64, "mimeType": mime})

            sess = await self.mistake_worker.new_session()
            sid = str(sess["sessionId"])
            job.active_session_id = sid
            await self.mistake_worker.set_model(sid, job.model_id)

            async def _on_update(update: Dict[str, Any]) -> None:
                if job.status == "cancelled":
                    return
                ut = update.get("sessionUpdate")
                if ut == "tool_call":
                    title = str(update.get("title") or "正在执行辅助校验...")
                    job.progress_text = title[:80]
                elif ut == "agent_message_chunk":
                    job.progress_text = f"{job.model_label} 正在生成规范解析..."

            raw_text, prompt_res = await self.mistake_worker.prompt_stream(sid, prompt_blocks, on_update=_on_update)
            if job.status == "cancelled" or prompt_res.get("stopReason") == "cancelled":
                return

            parsed = extract_and_repair_json(raw_text)
            if job.confirmed_stem_latex:
                parsed["stem_latex"] = job.confirmed_stem_latex

            record, updated_kps = save_mistake_to_db(
                self.db_path,
                parsed,
                data_urls,
                model_used=job.model_id,
                sync_to_bank=job.sync_to_bank,
            )

            job.finished_at = int(time.time() * 1000)
            job.status = "completed"
            job.stem_preview = re.sub(r"\s+", " ", str(record.get("stemLatex") or ""))[:72]
            job.progress_text = "已完成解析并同步写入电脑端错题库"
            job.result_payload = parsed
            job.record = record
            job.kp_states = updated_kps
            await self._broadcast_ws({"type": "queue_update", "job": job.to_summary_dict(True)})
        except Exception as exc:
            job.finished_at = int(time.time() * 1000)
            if job.status != "cancelled":
                job.status = "failed"
                job.error_msg = str(exc)
                job.progress_text = f"解析失败：{str(exc)[:100]}"
            await self._broadcast_ws({"type": "queue_update", "job": job.to_summary_dict(False)})
        finally:
            job.active_session_id = None
            shutil.rmtree(task_dir, ignore_errors=True)

    # ---------------- HTTP 路由中间件与处理器 ----------------

    @web.middleware
    async def auth_and_lan_middleware(self, request: web.Request, handler: Callable[[web.Request], Awaitable[web.StreamResponse]]) -> web.StreamResponse:
        peer_ip = request.remote or ""
        if not is_private_or_loopback_ip(peer_ip):
            return web.json_response(
                {"error": f"拒绝非家庭局域网访问 ({peer_ip})"}, status=403
            )
        if request.path == "/v1/mathstudy/health":
            return await handler(request)

        auth_hdr = request.headers.get("Authorization", "")
        token = ""
        if auth_hdr.startswith("Bearer "):
            token = auth_hdr[7:].strip()
        elif request.query.get("token"):
            token = request.query.get("token", "").strip()

        if not token or not secrets.compare_digest(token, str(self.config.get("token", ""))):
            return web.json_response({"error": "配对 Token 无效或缺失 (HTTP 401)"}, status=401)
        return await handler(request)

    async def handle_health(self, request: web.Request) -> web.Response:
        return web.json_response(
            {
                "ok": True,
                "service": "mathstudy-agy-bridge",
                "port": self.config.get("port", DEFAULT_PORT),
                "acpAlive": bool(self.mistake_worker.initialized or self.chat_worker.initialized),
            }
        )

    async def handle_meta(self, request: web.Request) -> web.Response:
        try:
            await self.mistake_worker.ensure_started()
            if self.mistake_worker.available_models == DEFAULT_AGY_MODELS:
                sess = await self.mistake_worker.new_session()
                models = (sess.get("models") or {}).get("availableModels")
                if isinstance(models, list) and models:
                    self.mistake_worker.available_models = models
        except Exception:
            pass

        db_stats = get_db_summary(self.db_path)
        return web.json_response(
            {
                "ok": True,
                "availableModels": self.mistake_worker.available_models,
                "workspaceInfo": self.workspace_info,
                "dbPath": str(self.db_path),
                "dbStats": db_stats,
                "lanIps": detect_lan_ipv4_addresses(),
                "queueCounts": {
                    "running": sum(1 for j in self.jobs if j.status == "running"),
                    "queued": sum(1 for j in self.jobs if j.status == "queued"),
                    "completed": sum(1 for j in self.jobs if j.status == "completed"),
                },
            }
        )

    async def handle_enqueue(self, request: web.Request) -> web.Response:
        body = await request.json()
        job_id = str(body.get("jobId") or f"agy_{int(time.time() * 1000)}_{secrets.token_hex(2)}")
        images = body.get("images") or []
        user_note = str(body.get("userNote") or "").strip()
        confirmed_stem = str(body.get("confirmedStemLatex") or "").strip()
        if not images and not user_note and not confirmed_stem:
            return web.json_response({"error": "请提供错题图片或文字题干"}, status=400)

        job = QueueJob(
            id=job_id,
            model_id=str(body.get("modelId") or "gemini-4-hydrogen-high"),
            model_label=str(body.get("modelLabel") or body.get("modelId") or "Gemini 4 Hydrogen"),
            effort=str(body.get("effort") or "high"),
            effort_label=str(body.get("effortLabel") or body.get("effort") or "High"),
            user_note=user_note,
            confirmed_stem_latex=confirmed_stem,
            images=images,
            sync_to_bank=bool(body.get("syncToBank", True)),
        )
        self.jobs.append(job)
        self.jobs_by_id[job.id] = job
        self._queue_event.set()
        summary = job.to_summary_dict(False)
        await self._broadcast_ws({"type": "queue_update", "job": summary})
        return web.json_response({"ok": True, "job": summary})

    async def handle_get_queue(self, request: web.Request) -> web.Response:
        return web.json_response(
            {
                "ok": True,
                "jobs": [j.to_summary_dict(include_record=True) for j in self.jobs[-40:]],
            }
        )

    async def handle_cancel_job(self, request: web.Request) -> web.Response:
        body = await request.json()
        job_id = str(body.get("jobId") or "")
        job = self.jobs_by_id.get(job_id)
        if not job:
            return web.json_response({"error": f"未找到任务 {job_id}"}, status=404)
        if job.status in ("completed", "failed", "cancelled"):
            return web.json_response({"ok": True, "job": job.to_summary_dict(False)})

        sid = job.active_session_id
        job.status = "cancelled"
        job.finished_at = int(time.time() * 1000)
        job.progress_text = "已取消解析"
        if sid:
            try:
                await self.mistake_worker.cancel_session(sid)
            except Exception:
                pass
        await self._broadcast_ws({"type": "queue_update", "job": job.to_summary_dict(False)})
        return web.json_response({"ok": True, "job": job.to_summary_dict(False)})

    async def handle_reorder_jobs(self, request: web.Request) -> web.Response:
        body = await request.json()
        ordered_ids = [str(x) for x in (body.get("orderedQueuedIds") or [])]
        queued_jobs = [j for j in self.jobs if j.status == "queued"]
        other_jobs = [j for j in self.jobs if j.status != "queued"]
        rank = {jid: idx for idx, jid in enumerate(ordered_ids)}
        queued_jobs.sort(key=lambda j: rank.get(j.id, 999999))
        # 保留已运行/已完成的先后，紧接排好序的排队任务
        running = [j for j in other_jobs if j.status == "running"]
        done = [j for j in other_jobs if j.status != "running"]
        self.jobs = done + running + queued_jobs
        await self._broadcast_ws(
            {"type": "queue_snapshot", "jobs": [j.to_summary_dict(False) for j in self.jobs[-40:]]}
        )
        return web.json_response({"ok": True})

    async def handle_clear_jobs(self, request: web.Request) -> web.Response:
        body = await request.json() if request.can_read_body else {}
        target_ids = set(str(x) for x in (body.get("jobIds") or []))
        kept: List[QueueJob] = []
        for j in self.jobs:
            if j.status in ("running", "queued"):
                kept.append(j)
            elif target_ids and j.id not in target_ids:
                kept.append(j)
            else:
                self.jobs_by_id.pop(j.id, None)
        self.jobs = kept
        return web.json_response({"ok": True})

    def _build_chat_prompt_blocks(self, body: Dict[str, Any]) -> List[Dict[str, Any]]:
        blocks: List[Dict[str, Any]] = []
        ctx = body.get("mistakeContext")
        prompt_text = str(body.get("promptText") or "").strip()

        parts: List[str] = []
        if isinstance(ctx, dict) and ctx:
            parts.append("【学生关联的错题完整上下文】")
            if ctx.get("primaryKpId") or ctx.get("kpName"):
                parts.append(f"- 考察考点：{ctx.get('primaryKpId', '')} {ctx.get('kpName', '')}")
            if ctx.get("stemLatex"):
                parts.append(f"- 原题题干：\n{ctx['stemLatex']}")
            if ctx.get("shanghaiSolutionMd"):
                parts.append(f"- 当前解析：\n{ctx['shanghaiSolutionMd']}")
            if ctx.get("finalAnswer"):
                parts.append(f"- 标准答案：{ctx['finalAnswer']}")
            for img_url in ctx.get("images") or []:
                if isinstance(img_url, str) and img_url.startswith("data:") and ";base64," in img_url:
                    header, b64 = img_url.split(";base64,", 1)
                    mime = header[5:] or "image/jpeg"
                    blocks.append({"type": "image", "data": b64, "mimeType": mime})

        if prompt_text:
            parts.append(f"【学生提问】\n{prompt_text}")

        blocks.insert(0, {"type": "text", "text": "\n\n".join(parts) or "你好，请协助讲解。"})

        for img in body.get("images") or []:
            if isinstance(img, dict) and img.get("base64"):
                blocks.append(
                    {
                        "type": "image",
                        "data": img["base64"],
                        "mimeType": img.get("mimeType") or "image/jpeg",
                    }
                )
        return blocks

    async def handle_chat_stream(self, request: web.Request) -> web.StreamResponse:
        body = await request.json()
        resp = web.StreamResponse(
            status=200,
            headers={"Content-Type": "application/x-ndjson; charset=utf-8"},
        )
        await resp.prepare(request)

        async def _send_line(obj: Dict[str, Any]) -> None:
            await resp.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))

        async with self._chat_lock:
            try:
                sid = await self.chat_worker.load_or_new_session(body.get("sessionId"))
                await _send_line({"type": "session", "sessionId": sid})
                model_id = str(body.get("modelId") or "gemini-4-hydrogen-high")
                await self.chat_worker.set_model(sid, model_id)
                blocks = self._build_chat_prompt_blocks(body)

                async def _on_update(update: Dict[str, Any]) -> None:
                    ut = update.get("sessionUpdate")
                    if ut == "agent_message_chunk":
                        content = update.get("content") or {}
                        if content.get("type") == "text" and content.get("text"):
                            await _send_line({"type": "chunk", "text": content["text"]})
                    elif ut == "tool_call":
                        await _send_line({"type": "tool", "text": str(update.get("title") or "正在检索错题...")})

                full_text, prompt_res = await self.chat_worker.prompt_stream(
                    sid, blocks, on_update=_on_update, timeout=300.0
                )
                await _send_line(
                    {
                        "type": "done",
                        "sessionId": sid,
                        "text": full_text,
                        "stopReason": prompt_res.get("stopReason", "end_turn"),
                    }
                )
            except Exception as exc:
                await _send_line({"type": "error", "message": str(exc)})
        await resp.write_eof()
        return resp

    async def handle_chat_cancel(self, request: web.Request) -> web.Response:
        body = await request.json()
        sid = str(body.get("sessionId") or "")
        if sid:
            await self.chat_worker.cancel_session(sid)
        return web.json_response({"ok": True})

    async def handle_ws(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        self._ws_clients.add(ws)
        try:
            await ws.send_str(
                json.dumps(
                    {
                        "type": "queue_snapshot",
                        "jobs": [j.to_summary_dict(True) for j in self.jobs[-40:]],
                    },
                    ensure_ascii=False,
                )
            )
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    try:
                        cmd = json.loads(msg.data)
                        if cmd.get("type") == "ping":
                            await ws.send_str('{"type":"pong"}')
                    except Exception:
                        pass
        finally:
            self._ws_clients.discard(ws)
        return ws

    def build_app(self) -> web.Application:
        app = web.Application(middlewares=[self.auth_and_lan_middleware], client_max_size=64 * 1024 * 1024)
        app.router.add_get("/v1/mathstudy/health", self.handle_health)
        app.router.add_get("/v1/mathstudy/meta", self.handle_meta)
        app.router.add_post("/v1/mathstudy/queue/enqueue", self.handle_enqueue)
        app.router.add_get("/v1/mathstudy/queue", self.handle_get_queue)
        app.router.add_post("/v1/mathstudy/queue/cancel", self.handle_cancel_job)
        app.router.add_post("/v1/mathstudy/queue/reorder", self.handle_reorder_jobs)
        app.router.add_post("/v1/mathstudy/queue/clear", self.handle_clear_jobs)
        app.router.add_post("/v1/mathstudy/chat/stream", self.handle_chat_stream)
        app.router.add_post("/v1/mathstudy/chat/cancel", self.handle_chat_cancel)
        app.router.add_get("/v1/mathstudy/ws", self.handle_ws)
        return app


async def _amain() -> None:
    server = MathStudyBridgeServer()
    port = int(server.config.get("port", DEFAULT_PORT))
    await server.start_background()
    app = server.build_app()
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", port)
    await site.start()
    print(f"[mathstudy-agy-bridge] listening on 0.0.0.0:{port}", flush=True)
    try:
        while True:
            await asyncio.sleep(3600)
    except asyncio.CancelledError:
        pass
    finally:
        await server.stop_background()
        await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(_amain())
    except KeyboardInterrupt:
        pass
