import { buildTaxonomyPromptText, MATH_THOUGHT_TAGS } from './shanghaiTaxonomy';

export const SHANGHAI_EXAM_NORMS = `
【上海高考数学作答与阅卷规范（必须严格遵守）】
1. 填空题/选择题（第1-16题）：
   - 集合、定义域、值域、单调区间、解集均须明确写成规范的集合或区间形式（注意开闭端点、并集符号 ∪ 与离散集合区分，单调区间不得随意用 ∪ 连接而应用“和”或逗号分隔）。
   - 反三角函数（arcsin/arccos/arctan）与最简三角方程严格核对主值区间与通解周期参数 k∈Z。
   - 先给“破题直觉/秒杀技巧 + 易错陷阱警示”，再给严谨代数推导。
2. 解答题（第17-21题，按踩点给分分步组织）：
   - 立体几何（通常第17题）：若使用空间向量坐标法，建系之前必须严格证明三条坐标轴两两垂直；法向量计算需列清方程组及取值；求二面角必须由图形直观或法向量指向明确判断锐角或钝角后再作答。
   - 数学建模应用题（通常第19题）：必须明确设元并写出实际意义下的定义域；求最值须验证边界或单调性；结尾必须用完整中文作答呼应实际问题（带单位）。
   - 解析几何（通常第20题）：设直线方程前需先单独讨论斜率 k 不存在（或改设 x=my+t 并说明不漏直线的理由）；联立消元后必须先交代二次项系数非零并检验 Δ>0 确定参数范围，再用韦达定理。
   - 导数/数列/新定义压轴（通常第21题）：含参讨论做到不重不漏；数列递推必须检验 n=1 是否合并；数学归纳法必须包含完整“奠基 + 归纳假设 + 明确标出使用归纳假设的递推证明”；新定义题紧扣定义逐层递进。
3. 公式排版：全部数学符号与公式必须使用标准 LaTeX，行内用 $...$，独立公式用 $$...$$。
`;

export function buildPaperSplitPrompt(paperTitle: string, pageCount: number): string {
  return `你是一位精通上海高考数学（沪教版2020新教材）命题规律的资深教研员。
请对上传的试卷《${paperTitle}》（共 ${pageCount} 页）进行全卷视觉切分与知识点归类。

要求：
1. 完整识别试卷中每一道题目（兼容填空、选择、解答及跨页合并），还原清晰准确的题干 LaTeX（行内公式用 $...$，独立公式用 $$...$$）。
2. 知识点 ID 必须且只能从下方《上海高考数学 64 考点固定字典》中选择，严禁自造标签：
${buildTaxonomyPromptText()}
3. 数学思想标签只能从以下枚举选择：${MATH_THOUGHT_TAGS.join('、')}。
4. 若某道题配有几何图、函数图、统计图或表格图，请在 figures 中给出该配图所在页码（1-based）及高精度归一化裁剪框 bbox_norm = [ymin, xmin, ymax, xmax]（取值 0 到 1000 的整数，稍微留出文字标注边距避免切掉字母）；同时如果是函数/圆锥曲线/立体几何题，强烈建议一并生成可矢量渲染的 diagram（2d 或 3d，格式见下文）。若无配图则 figures 为 []、diagram 为 null。
5. 只返回合法 JSON，结构如下（不要有多余解释文本）：
{
  "paper_summary": "一句话总结试卷年份/区县/整体特点",
  "questions": [
    {
      "q_num": "1",
      "q_type": "fill_blank | single_choice | solution",
      "stem_latex": "题干完整 Markdown + LaTeX",
      "options": ["A. ...", "B. ..."],
      "primary_kp_id": "M01.03",
      "secondary_kp_ids": ["M02.02"],
      "thought_tags": ["数形结合"],
      "difficulty": 3,
      "score_points": 4,
      "figures": [
        { "page": 1, "bbox_norm": [120, 560, 340, 910], "caption": "题图" }
      ],
      "diagram": null,
      "reference_answer": "简要标准答案或思路提示"
    }
  ]
}`;
}

export interface MistakeAnalyzePromptOptions {
  enableCodeExecution?: boolean;
  confirmedStemLatex?: string;
}

export function buildMistakeOcrPrompt(userNote?: string, imageCount = 1): string {
  const imgContext =
    imageCount > 1
      ? `用户上传了 ${imageCount} 张关联错题图片（可能含跨页题干、配图或手写过程），请综合全部图片`
      : '请仔细查看用户上传的错题图片';
  return `你是一位严谨的上海高考数学试卷校对员。${imgContext}${userNote ? `（附加说明：${userNote}）` : ''}，现在只需完成【高精度题干转录与疑点标注】，暂不求解答案。

严格校对规则：
1. 必须逐字符核对印刷题干中的所有细小数学符号，严禁漏看或误判：绝对值竖线 |...|、负号/减号、分数线、根号覆盖范围、上下标（如 a_{n+1}、x^2、\\log_2）、开闭区间括号 () / []、集合大括号 \\{...\\}、不等号（\\le / \\ge）以及分段函数大括号。
2. 如条件允许使用图像裁切放大工具，请对模糊、小字或手写涂改区域进行局部放大复核后再转录。
3. 清晰剥离题目题干与学生手写解答步骤，只把题目本身（含选择题选项）还原到 stem_latex；所有公式使用 $...$ 与 $$...$$。
4. 若图片中任何关键符号存在印刷模糊、反光、手指遮挡或手写疑似涂改，务必放入 ocr_warnings 数组提醒用户手工扫一眼核对。

请只输出严格 JSON（换行使用标准单反斜杠 \\n）：
{
  "stem_latex": "完整还原的原题题干（含公式与选项）",
  "q_type": "fill_blank | single_choice | solution",
  "ocr_warnings": ["若存在模糊印刷、疑似绝对值或涂改遮挡则具体指出位置；清晰无误则填 []"],
  "handwriting_summary": "一句话概括图片中是否包含学生手写步骤或涂改痕迹"
}`;
}

export function buildMistakeAnalyzePrompt(
  userNote?: string,
  imageCount = 1,
  options: MistakeAnalyzePromptOptions = {},
): string {
  const confirmedStem = options.confirmedStemLatex?.trim();
  const imgContext = confirmedStem
    ? '用户已人工逐字确认下方【权威题干】，图片仅用于参考几何/函数配图及诊断图片中的手写错因，请据此完成'
    : imageCount > 1
      ? `用户共上传了 ${imageCount} 张关联错题图片（可能含题干、配图、多页子问或手写草稿），请综合全部图片完成`
      : '请仔细查看用户上传的这道错题图片，完成';

  const confirmedStemBlock = confirmedStem
    ? `\n【权威题干（已由人工逐字核对锁定，严禁擅自更改任何数字、符号、绝对值、正负号或开闭区间，并原样填入输出 JSON 的 stem_latex 字段）】\n${confirmedStem}\n`
    : '';

  const pythonBlock = options.enableCodeExecution
    ? `\n【强制程序验算流程（当前已启用云端 Python 沙盒，内含 sympy、mpmath、numpy、scipy、pillow）】
1. 视觉复查（如涉及图像读数）：若图片局部存在小字、绝对值竖线 |...|、负号、上下标或区间端点模糊，先用内置 pillow 裁切放大确认后再计算，禁止猜测。
2. 独立代数与边界验算：完成纸面推导后，必须调用 Python（优先使用 sympy / mpmath / numpy）对核心步骤及最终结果进行至少一项独立验证——包括但不限于：对导数/积分/方程求解进行符号核对、检查极值点/定义域端点/分母为零与判别式边界、代入至少 2 组特值反代验证原题等式或不等式。
3. 若代码运行结果与初算不一致，必须先找出偏差根因并修正 shanghai_solution_md 与 final_answer，确认一致后再输出最终 JSON。\n`
    : '';

  return `你是一位上海高考数学名师与阅卷专家。${imgContext}${userNote ? `（附加提示词/用户说明：${userNote}）` : ''}“识题 + 手写错因诊断 + 上海高考规范解析 + 精确绘图数据”。
${confirmedStemBlock}
${SHANGHAI_EXAM_NORMS}
${pythonBlock}
可用上海考点字典（primary_kp_id 与 secondary_kp_ids 必须严格从中取值）：
${buildTaxonomyPromptText()}

错因类型 error_cause 只能取以下之一：
- "concept_gap": 概念/定理理解缺失
- "method_stuck": 解题思路切入受阻
- "boundary_omission": 定义域/分类/隐含条件遗漏
- "reading_bias": 审题或新定义理解偏差
- "calc_slip": 纯运算或抄写失误

关于识图精校与输出格式规范（务必严格遵守）：
- 转录图片题目到 stem_latex 时必须逐字符仔细核对细小符号，严禁漏看或误判：绝对值竖线 |...|、负号/减号、分数线、根号覆盖范围、上下标（如 a_{n+1}、x^2）、开闭区间括号 () / []、集合大括号 \\{...\\} 与分段函数大括号。
- JSON 字符串值中的换行请严格使用标准 JSON 单反斜杠 \\n（切勿把换行双写成字面量 \\\\n）；所有数学公式统一使用 $...$ 与 $$...$$（不要混用 \\(...\\) 或 \\[...\\]）。

关于精确图解（diagram）：
- 仅当题目涉及函数图像、圆锥曲线、平面几何、概率统计分布或立体几何时生成 diagram，否则设为 null。严禁使用 "type"、"x_range"、"segments"、"cylinders" 等非标准键名。
- 若为 2D 图形（函数/解析几何/平面几何/复平面轨迹），外层必须设为 {"kind": "2d", "spec_2d": { ... }}，其中 spec_2d 包含：
  - xRange: [xmin, xmax], yRange: [ymin, ymax]
  - curves: [{ expr: "x^2 - 2*x", color: "#2563eb", label: "f(x)" }] （表达式自变量统一使用 x；使用标准 JS/mathjs 语法如 x^2, abs(x), sin(x), cos(x), tan(x), exp(x), log(x), log(x)/log(5), log10(x), sqrt(x)；分段函数可用三目语法如 x <= 2 ? x^2 : (0/0)）
  - lines: [{ x1, y1, x2, y2, dashed?: boolean, color?: string, label?: string }]
  - ellipses: [{ cx, cy, rx, ry, color?: string, dashed?: boolean, label?: string }] （椭圆，或圆取 rx = ry = r）
  - points: [{ x, y, label: "A(1,2)", color?: string }]
- 若为 3D 立体几何（柱锥台球、空间建系辅助线；圆柱/圆锥等曲面体可用底面正多边形顶点与母线逼近），外层必须设为 {"kind": "3d", "spec_3d": { ... }}，其中 spec_3d 包含：
  - vertices: [{ name: "P", x: 0, y: 0, z: 2 }, ...] （建议坐标中心接近原点、跨度约 2~5）
  - edges: [{ from: "P", to: "A", style: "solid" | "dashed" | "highlight", color?: string }]
  - faces: [{ vertices: ["A","B","C"], color?: "#3b82f6", opacity?: 0.18 }]

同时给出可由前端纯数学引擎检查的最终数值/表达式验算线索 verification_hint（例如左右相等的恒等式 "(x+1)^2 = x^2 + 2*x + 1" 或数值验算式 "2*3 + 1 = 7"；若本题为纯证明或区间解集无法写成等式则留空 ""）。

请只输出严格 JSON：
{
  "stem_latex": "准确还原的完整题干（含公式与选项）",
  "q_type": "fill_blank | single_choice | solution",
  "primary_kp_id": "M09.07",
  "secondary_kp_ids": ["M02.02"],
  "thought_tags": ["数形结合", "分类讨论"],
  "difficulty": 4,
  "error_cause": "boundary_omission",
  "handwriting_diagnosis": "对图片中手写步骤/涂改/卡壳处的针对性诊断（若无手写则给出该题常见易错卡点）",
  "shanghai_solution_md": "符合上海高考阅卷踩分点规范的完整分步解析（Markdown + LaTeX，含【审题破题】【规范作答】【沪考易错警示】三段）",
  "final_answer": "最终简洁标准答案（如 $(-\\infty, -1] \\cup [3, +\\infty)$）",
  "verification_note": "自检数值/边界/对称性或 Python SymPy 验算过程概述",
  "verification_hint": "可由前端 mathjs 自动验证的数值或恒等式（无可自动求值表达式则填 \"\"）",
  "diagram": null
}`;
}

export function buildVariantGeneratePrompt(sourceStem: string, kpName: string, targetDifficulty: number, errorFocus: string): string {
  return `请基于以下上海高考母题，为学生编写一道**同构变式强化题**（目标考点：${kpName}，目标难度 ${targetDifficulty}/5，重点针对错因：${errorFocus}）。

母题内容：
${sourceStem}

严格约束：
1. 必须保持核心数学结构与上海高考考纲范围一致，严禁更改出无解、条件自相矛盾、或脱离手工算力出现四次无理方程的废题！
2. 修改数值/几何背景/设问角度时，请心算并反代确保中间过程整洁可算。
3. 必须同步提供“可被独立验证的完整解析与唯一答案”。

只输出 JSON：
{
  "variant_stem_latex": "变式题完整题干（Markdown + LaTeX）",
  "q_type": "fill_blank | single_choice | solution",
  "options": [],
  "solution_md": "符合上海高考作答规范的标准分步解析",
  "final_answer": "唯一简洁标准答案",
  "math_check_expr": "若答案是函数或方程值，可写可代入验证的表达式如 f(2)=5，否则留空"
}`;
}

export function buildVariantVerifyPrompt(variantStem: string, claimedAnswer: string): string {
  return `你现在担任独立数学审题员，请**完全独立重新解答**下面这道变式数学题（不要盲从既定答案），并核查题目本身条件是否存在矛盾、多解歧义、超纲或计算不可行。

题目：
${variantStem}

命题者声称的标准答案：${claimedAnswer}

请只输出 JSON：
{
  "is_well_posed": true,
  "independent_answer": "你独立算出的最终答案",
  "matches_claimed": true,
  "issues": "若存在条件矛盾、无解、超纲或与声称答案不一致，请具体说明；无问题则写 无"
}`;
}

export function buildDiagramGeneratePrompt(stemLatex: string): string {
  return `请根据以下上海高考数学题目内容，为其生成精确的可渲染数学矢量图 JSON（用于本地矢量引擎绘制 2D SVG 或交互式 3D 立体几何模型）。

题目内容：
${stemLatex}

输出规则：
1. 若为函数图像、不等式区域、平面几何、圆锥曲线或三角函数题，请返回 kind = "2d" 并填充 spec_2d：
   - xRange: [xmin, xmax], yRange: [ymin, ymax]
   - curves: [{ "expr": "exp(x)-x-1", "color": "#38bdf8", "label": "f(x)" }]（使用 mathjs 可求值语法：^ 表示乘方，log(x) 表示自然对数，sin/cos/tan/sqrt/abs）
   - lines: [{ "x1": 0, "y1": 0, "x2": 3, "y2": 2, "dashed": false, "color": "#4ade80", "label": "直线" }]
   - ellipses: [{ "cx": 0, "cy": 0, "rx": 2, "ry": 1, "color": "#38bdf8", "label": "椭圆" }]
   - points: [{ "x": 0, "y": 0, "label": "O", "color": "#facc15" }]
2. 若为空间立体几何（棱柱、棱锥、正方体、球与截面等），请返回 kind = "3d" 并填充 spec_3d：
   - vertices: [{ "name": "A", "x": 0, "y": 0, "z": 0 }, ...]
   - edges: [{ "from": "A", "to": "B", "style": "solid" | "dashed" | "highlight", "color": "#38bdf8" }]
   - faces: [{ "vertices": ["A","B","C"], "color": "#38bdf8", "opacity": 0.16 }]

请只输出严格 JSON（外层必须是 diagram 对象结构）：
{
  "diagram": {
    "kind": "2d",
    "spec_2d": { "xRange": [-4, 4], "yRange": [-4, 4], "curves": [], "lines": [], "ellipses": [], "points": [] }
  }
}`;
}
