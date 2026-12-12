import { buildNewMistakeRecord, MistakeRecord, PaperRecord } from '../db/repository';
import { KpMasteryState } from '../engine/bktDag';
import { QuestionBankItem } from '../engine/irtPaperBuilder';

export function buildDemoSeedData(): {
  papers: PaperRecord[];
  questions: QuestionBankItem[];
  mistakes: MistakeRecord[];
  kpStates: Record<string, KpMasteryState>;
} {
  const now = Date.now();
  const paperId = 'paper_demo_sh_2025';
  const paper: PaperRecord = {
    id: paperId,
    title: '2025年上海市高三数学一模精选示范卷（样例）',
    sourceDistrict: '徐汇/浦东教研样例',
    year: 2025,
    pageCount: 4,
    summary: '涵盖沪教版集合逻辑、反函数、反三角方程、立体几何空间角、椭圆综合与导数压轴等上海高频考点。',
    createdAt: now - 3 * 86400_000,
  };

  const questions: QuestionBankItem[] = [
    {
      id: 'q_demo_1',
      paperId,
      paperTitle: paper.title,
      qNum: '1',
      qType: 'fill_blank',
      stemLatex: '已知集合 $A = \\{x \\mid |x - 1| < 2\\}$，$B = \\{x \\mid x^2 - 4x \\le 0\\}$，则 $A \\cap B =$ ______（用区间表示）。',
      options: [],
      primaryKpId: 'M01.02',
      secondaryKpIds: ['M02.03'],
      thoughtTags: ['数形结合'],
      difficulty: 1,
      figures: [],
      referenceAnswer: '$[0, 3)$',
    },
    {
      id: 'q_demo_2',
      paperId,
      paperTitle: paper.title,
      qNum: '3',
      qType: 'fill_blank',
      stemLatex: '已知函数 $f(x) = \\log_2(x + 1) - 1$（$x > 0$）的反函数为 $y = f^{-1}(x)$，则 $f^{-1}(2) =$ ______，其定义域为 ______。',
      options: [],
      primaryKpId: 'M03.06',
      secondaryKpIds: ['M03.05'],
      thoughtTags: ['函数与方程', '化归与转化'],
      difficulty: 2,
      figures: [],
      referenceAnswer: '$7$；$(-1, +\\infty)$',
    },
    {
      id: 'q_demo_3',
      paperId,
      paperTitle: paper.title,
      qNum: '5',
      qType: 'fill_blank',
      stemLatex: '已知 $\\arccos\\left(-\\frac{1}{2}\\right) + \\arcsin\\left(\\frac{\\sqrt{3}}{2}\\right) =$ ______；方程 $\\sin 2x = \\frac{1}{2}$ 的解集为 ______。',
      options: [],
      primaryKpId: 'M04.04',
      secondaryKpIds: ['M04.01'],
      thoughtTags: ['化归与转化'],
      difficulty: 3,
      figures: [],
      referenceAnswer: '$\\pi$；$\\left\\{x \\mid x = k\\pi + \\frac{\\pi}{12} \\text{ 或 } x = k\\pi + \\frac{5\\pi}{12}, k\\in\\mathbb{Z}\\right\\}$',
    },
    {
      id: 'q_demo_4',
      paperId,
      paperTitle: paper.title,
      qNum: '7',
      qType: 'fill_blank',
      stemLatex: '若复数 $z$ 满足 $|z - 3 - 4i| = 2$，则 $|z|$ 的最大值为 ______，最小值为 ______。',
      options: [],
      primaryKpId: 'M06.02',
      secondaryKpIds: ['M06.01'],
      thoughtTags: ['数形结合'],
      difficulty: 3,
      figures: [],
      referenceAnswer: '$7$；$3$',
    },
    {
      id: 'q_demo_5',
      paperId,
      paperTitle: paper.title,
      qNum: '10',
      qType: 'fill_blank',
      stemLatex: '已知实数 $a > 0, b > 0$ 且 $\\frac{1}{a} + \\frac{4}{b} = 1$，则 $a + b$ 的最小值为 ______。',
      options: [],
      primaryKpId: 'M02.04',
      secondaryKpIds: ['M02.01'],
      thoughtTags: ['化归与转化'],
      difficulty: 2,
      figures: [],
      referenceAnswer: '$9$',
    },
    {
      id: 'q_demo_6',
      paperId,
      paperTitle: paper.title,
      qNum: '14',
      qType: 'single_choice',
      stemLatex: '“$a > 1$”是“不等式 $ax^2 + 2x + 1 > 0$ 对任意 $x \\in \\mathbb{R}$ 恒成立”的（  ）',
      options: ['A. 充分非必要条件', 'B. 必要非充分条件', 'C. 充要条件', 'D. 既非充分也非必要条件'],
      primaryKpId: 'M01.03',
      secondaryKpIds: ['M02.02', 'M02.05'],
      thoughtTags: ['分类讨论', '函数与方程'],
      difficulty: 3,
      figures: [],
      referenceAnswer: 'C（注：$a>0$ 且 $\\Delta = 4-4a < 0 \\iff a>1$）',
    },
    {
      id: 'q_demo_7',
      paperId,
      paperTitle: paper.title,
      qNum: '17',
      qType: 'solution',
      stemLatex: '如图，在直三棱柱 $ABC-A_1B_1C_1$ 中，$AB \\perp AC$，$AB = AC = 2$，$AA_1 = 3$，$D$ 为 $BC$ 中点。\n(1) 求证：$A_1B \\parallel$ 平面 $ADC_1$；\n(2) 求直线 $A_1B$ 与平面 $BCC_1B_1$ 所成角的正弦值。',
      options: [],
      primaryKpId: 'M08.03',
      secondaryKpIds: ['M07.02', 'M08.02'],
      thoughtTags: ['参数与坐标思想', '数形结合'],
      difficulty: 3,
      figures: [],
      diagram: {
        kind: '3d',
        spec_3d: {
          vertices: [
            { name: 'A', x: 0, y: 0, z: 0 },
            { name: 'B', x: 2, y: 0, z: 0 },
            { name: 'C', x: 0, y: 2, z: 0 },
            { name: 'A1', x: 0, y: 0, z: 3 },
            { name: 'B1', x: 2, y: 0, z: 3 },
            { name: 'C1', x: 0, y: 2, z: 3 },
            { name: 'D', x: 1, y: 1, z: 0 },
          ],
          edges: [
            { from: 'A', to: 'B', style: 'solid' },
            { from: 'A', to: 'C', style: 'dashed' },
            { from: 'B', to: 'C', style: 'solid' },
            { from: 'A', to: 'A1', style: 'dashed' },
            { from: 'B', to: 'B1', style: 'solid' },
            { from: 'C', to: 'C1', style: 'solid' },
            { from: 'A1', to: 'B1', style: 'solid' },
            { from: 'A1', to: 'C1', style: 'solid' },
            { from: 'B1', to: 'C1', style: 'solid' },
            { from: 'A1', to: 'B', style: 'highlight', color: '#ef4444' },
            { from: 'A', to: 'D', style: 'highlight', color: '#22c55e' },
            { from: 'D', to: 'C1', style: 'dashed', color: '#38bdf8' },
          ],
          faces: [
            { vertices: ['B', 'C', 'C1', 'B1'], color: '#38bdf8', opacity: 0.16 },
          ],
        },
      },
      referenceAnswer: '(1) 连接 $A_1C$ 交 $AC_1$ 于 $O$，由中位线 $OD \\parallel A_1B$ 证；(2) $\\sin\\theta = \\frac{\\sqrt{26}}{13}$',
    },
    {
      id: 'q_demo_8',
      paperId,
      paperTitle: paper.title,
      qNum: '18',
      qType: 'solution',
      stemLatex: '已知数列 $\\{a_n\\}$ 的前 $n$ 项和为 $S_n$，且 $S_n = 2a_n - 2$（$n \\in \\mathbb{N}^*$）。\n(1) 求 $\\{a_n\\}$ 的通项公式；\n(2) 设 $b_n = \\frac{n}{a_n}$，求数列 $\\{b_n\\}$ 的前 $n$ 项和 $T_n$。',
      options: [],
      primaryKpId: 'M10.03',
      secondaryKpIds: ['M10.02'],
      thoughtTags: ['化归与转化', '函数与方程'],
      difficulty: 3,
      figures: [],
      referenceAnswer: '(1) $a_n = 2^n$；(2) $T_n = 2 - \\frac{n+2}{2^n}$',
    },
    {
      id: 'q_demo_9',
      paperId,
      paperTitle: paper.title,
      qNum: '20',
      qType: 'solution',
      stemLatex: '已知椭圆 $C: \\frac{x^2}{4} + y^2 = 1$ 的右焦点为 $F$，过点 $P(4, 0)$ 的直线 $l$ 与椭圆 $C$ 交于不同两点 $A, B$。\n(1) 求直线 $l$ 斜率 $k$ 的取值范围；\n(2) 求证：直线 $FA$ 与 $FB$ 的斜率之和为定值 $0$。',
      options: [],
      primaryKpId: 'M09.07',
      secondaryKpIds: ['M09.03', 'M02.02'],
      thoughtTags: ['函数与方程', '参数与坐标思想'],
      difficulty: 5,
      figures: [],
      diagram: {
        kind: '2d',
        spec_2d: {
          xRange: [-2.6, 4.6],
          yRange: [-1.8, 1.8],
          ellipses: [{ cx: 0, cy: 0, rx: 2, ry: 1, color: '#38bdf8', label: '椭圆 x²/4+y²=1' }],
          lines: [
            { x1: -2, y1: -1.732, x2: 4, y2: 0, color: '#f87171', dashed: true, label: '临界切线' },
            { x1: -2, y1: 1.732, x2: 4, y2: 0, color: '#f87171', dashed: true },
            { x1: -1.6, y1: -1.12, x2: 4, y2: 0, color: '#4ade80', label: '割线 l' },
          ],
          points: [
            { x: 1.732, y: 0, label: 'F(√3,0)', color: '#facc15' },
            { x: 4, y: 0, label: 'P(4,0)', color: '#4ade80' },
          ],
        },
      },
      referenceAnswer: '(1) $k \\in \\left(-\\frac{\\sqrt{3}}{6}, 0\\right) \\cup \\left(0, \\frac{\\sqrt{3}}{6}\\right)$ 或含 $k=0$ 视 $A,B$ 是否异于顶点',
    },
    {
      id: 'q_demo_10',
      paperId,
      paperTitle: paper.title,
      qNum: '21',
      qType: 'solution',
      stemLatex: '已知函数 $f(x) = e^x - ax - 1$（$a \\in \\mathbb{R}$）。\n(1) 讨论 $f(x)$ 的单调区间；\n(2) 若对任意 $x \\ge 0$，$f(x) \\ge 0$ 恒成立，求实数 $a$ 的取值范围。',
      options: [],
      primaryKpId: 'M11.03',
      secondaryKpIds: ['M11.04', 'M02.05'],
      thoughtTags: ['分类讨论', '数形结合'],
      difficulty: 4,
      figures: [],
      diagram: {
        kind: '2d',
        spec_2d: {
          xRange: [-1.5, 2.5],
          yRange: [-1.2, 3.8],
          curves: [
            { expr: 'exp(x) - x - 1', color: '#38bdf8', label: 'a=1: e^x-x-1' },
            { expr: 'exp(x) - 2*x - 1', color: '#f87171', label: 'a=2: e^x-2x-1' },
          ],
          points: [
            { x: 0, y: 0, label: '(0,0)', color: '#4ade80' },
            { x: 0.693, y: -0.386, label: '极小值点', color: '#f87171' },
          ],
        },
      },
      referenceAnswer: '(1) $a \\le 0$ 在 $\\mathbb{R}$ 递增；$a > 0$ 在 $(-\\infty, \\ln a)$ 递减、$(\\ln a, +\\infty)$ 递增；(2) $a \\le 1$',
    },
  ];

  const m1 = buildNewMistakeRecord({
    title: '导数含参单调性与恒成立端点讨论',
    stemLatex:
      '已知函数 $f(x) = e^x - ax - 1$，若对任意 $x \\ge 0$，恒有 $f(x) \\ge 0$，求实数 $a$ 的取值范围。',
    qType: 'solution',
    primaryKpId: 'M11.03',
    secondaryKpIds: ['M02.05', 'M02.02'],
    thoughtTags: ['分类讨论', '数形结合'],
    difficulty: 4,
    errorCause: 'boundary_omission',
    handwritingDiagnosis:
      '原稿直接令 $f\'(x)=e^x-a=0$ 得 $x=\\ln a$，忘记先讨论 $a \\le 0$ 时 $\\ln a$ 无意义，且未检验 $0 < a \\le 1$ 时极小值点落在 $[0, +\\infty)$ 左侧导致在 $[0, +\\infty)$ 上仍递增！',
    shanghaiSolutionMd: `### 【审题破题】
本题考察导数在区间 $[0, +\\infty)$ 上的恒成立求参问题。核心注意点：$f(0) = e^0 - 0 - 1 = 0$，端点恰好取到 $0$，提示必须重点关注 $x=0$ 处的导数符号（必要条件探路：$f'(0) = 1 - a \\ge 0 \\implies a \\le 1$）。

### 【规范作答】
1. 求导得 $f'(x) = e^x - a$（$x \\in [0, +\\infty)$）。
2. **分类讨论单调性**：
   - **情况一**：当 $a \\le 1$ 时，由于 $x \\ge 0$ 时 $e^x \\ge 1 \\ge a$，故 $f'(x) \\ge 0$ 恒成立，所以 $f(x)$ 在 $[0, +\\infty)$ 上单调递增。因此 $f(x) \\ge f(0) = 0$ 恒成立，符合题意。
   - **情况二**：当 $a > 1$ 时，由 $f'(x) = 0$ 得 $\\ln a > 0$。当 $x \\in (0, \\ln a)$ 时，$f'(x) < 0$，$f(x)$ 单调递减，故 $f(\\ln a) < f(0) = 0$，与 $f(x) \\ge 0$ 矛盾，舍去。
3. **结论**：综上，实数 $a$ 的取值范围为 $(-\\infty, 1]$。

### 【沪考易错警示】
- 上海卷解答题必须写出完整的“分类依据 + 各区间导数符号 + 单调性结论”，严禁仅靠“必要条件探路”不写充分性回代说明。
- 注意取值范围必须用规范区间 $(-\\infty, 1]$ 或集合 $\\{a \\mid a \\le 1\\}$ 表示。`,
    finalAnswer: '$(-\\infty, 1]$',
    verificationStatus: 'verified',
    verificationNote: '取临界值 a=1 时，f(x)=e^x - x - 1 ≥ 0 恒成立；取 a=2 时，f(0.5)=e^0.5 - 2 ≈ -0.351 < 0，验证边界精确无误。',
    diagram: {
      kind: '2d',
      spec_2d: {
        xRange: [-1.5, 2.5],
        yRange: [-1.5, 4],
        curves: [
          { expr: 'exp(x) - x - 1', color: '#2563eb', label: 'a=1: e^x-x-1' },
          { expr: 'exp(x) - 2*x - 1', color: '#dc2626', label: 'a=2: e^x-2x-1' },
        ],
        points: [
          { x: 0, y: 0, label: '定点(0,0)', color: '#16a34a' },
          { x: 0.693, y: -0.386, label: 'a=2极小值', color: '#dc2626' },
        ],
      },
    },
  });

  const m2 = buildNewMistakeRecord({
    title: '直三棱柱建系与线面角正弦值',
    stemLatex:
      '在直三棱柱 $ABC-A_1B_1C_1$ 中，$AB \\perp AC$，$AB=AC=2$，$AA_1=3$，$D$ 为 $BC$ 中点，求 $A_1B$ 与平面 $BCC_1B_1$ 所成角的正弦值。',
    qType: 'solution',
    primaryKpId: 'M08.03',
    secondaryKpIds: ['M08.02', 'M07.03'],
    thoughtTags: ['参数与坐标思想', '数形结合'],
    difficulty: 3,
    errorCause: 'concept_gap',
    handwritingDiagnosis:
      '空间建系未先证明两两垂直扣 1 分；且最后套用夹角余弦公式后忘记“线面角正弦值等于方向向量与法向量夹角余弦的绝对值”，误写为 cos 值。',
    shanghaiSolutionMd: `### 【审题破题】
本题为上海卷第 17 题标准难度。直三棱柱提供侧棱垂直于底面，结合 $AB \\perp AC$，天然满足两两垂直，非常适合以 $A$ 为原点建系。

### 【规范作答】
1. **严格证明两两垂直**：因为 $ABC-A_1B_1C_1$ 为直三棱柱，所以 $AA_1 \\perp$ 平面 $ABC$，从而 $AA_1 \\perp AB$，$AA_1 \\perp AC$。又 $AB \\perp AC$，故以 $A$ 为原点，$AB, AC, AA_1$ 所在直线分别为 $x, y, z$ 轴建立空间直角坐标系。
2. **标定坐标与向量**：$A(0,0,0), B(2,0,0), C(0,2,0), A_1(0,0,3), C_1(0,2,3)$。
   则 $\\overrightarrow{A_1B} = (2, 0, -3)$，$\\overrightarrow{BC} = (-2, 2, 0)$，$\\overrightarrow{BB_1} = (0, 0, 3)$。
3. **求平面 $BCC_1B_1$ 的法向量 $\\vec{n}=(x,y,z)$**：
   由 $\\vec{n} \\cdot \\overrightarrow{BC} = -2x+2y=0$ 且 $\\vec{n} \\cdot \\overrightarrow{BB_1} = 3z=0$，取 $\\vec{n} = (1, 1, 0)$。
4. **求线面角正弦值**：
   $$\\sin\\theta = |\\cos\\langle \\overrightarrow{A_1B}, \\vec{n} \\rangle| = \\frac{|2\\times 1 + 0 + 0|}{\\sqrt{2^2+(-3)^2}\\cdot\\sqrt{1^2+1^2}} = \\frac{2}{\\sqrt{13}\\cdot\\sqrt{2}} = \\frac{\\sqrt{26}}{13}$$

### 【沪考易错警示】
- **线面角正弦公式**：$\\sin\\theta = |\\cos\\langle \\vec{u}, \\vec{n}\\rangle|$，切忌答成 $\\cos\\theta$ 或漏掉绝对值。`,
    finalAnswer: '$\\frac{\\sqrt{26}}{13}$',
    verificationStatus: 'verified',
    verificationNote: '2 / sqrt(26) = sqrt(26) / 13 ≈ 0.3922，端侧数值校验通过。',
    diagram: {
      kind: '3d',
      spec_3d: {
        vertices: [
          { name: 'A', x: 0, y: 0, z: 0 },
          { name: 'B', x: 2, y: 0, z: 0 },
          { name: 'C', x: 0, y: 2, z: 0 },
          { name: 'A1', x: 0, y: 0, z: 3 },
          { name: 'B1', x: 2, y: 0, z: 3 },
          { name: 'C1', x: 0, y: 2, z: 3 },
          { name: 'D', x: 1, y: 1, z: 0 },
        ],
        edges: [
          { from: 'A', to: 'B', style: 'solid' },
          { from: 'A', to: 'C', style: 'dashed' },
          { from: 'B', to: 'C', style: 'solid' },
          { from: 'A', to: 'A1', style: 'dashed' },
          { from: 'B', to: 'B1', style: 'solid' },
          { from: 'C', to: 'C1', style: 'solid' },
          { from: 'A1', to: 'B1', style: 'solid' },
          { from: 'A1', to: 'C1', style: 'solid' },
          { from: 'B1', to: 'C1', style: 'solid' },
          { from: 'A1', to: 'B', style: 'highlight', color: '#ef4444' },
          { from: 'A', to: 'D', style: 'highlight', color: '#22c55e' },
        ],
        faces: [
          { vertices: ['B', 'C', 'C1', 'B1'], color: '#3b82f6', opacity: 0.16 },
        ],
      },
    },
  });
  m2.createdAt = now - 2 * 86400_000;
  m2.fsrs.lastReviewAt = now - 2 * 86400_000;
  m2.fsrs.nextReviewAt = now - 3600_000; // 已进入 FSRS 临界待复习状态

  const m3 = buildNewMistakeRecord({
    title: '直线与椭圆联立漏检验 Δ > 0 导致斜率范围出错',
    stemLatex:
      '过点 $P(4,0)$ 的直线 $l$ 与椭圆 $\\frac{x^2}{4}+y^2=1$ 交于不同两点 $A,B$，求斜率 $k$ 的取值范围。',
    qType: 'solution',
    primaryKpId: 'M09.07',
    secondaryKpIds: ['M02.02', 'M09.01'],
    thoughtTags: ['函数与方程', '分类讨论'],
    difficulty: 4,
    errorCause: 'boundary_omission',
    handwritingDiagnosis: '联立方程直接写韦达定理，忘记计算判别式 Δ > 0 且忘记排查直线 x=4 斜率不存在的情形。',
    shanghaiSolutionMd: `### 【审题破题】
解析几何联立第一关：先查斜率不存在，再算 $\\Delta > 0$。

### 【规范作答】
1. 若直线 $l$ 斜率不存在，则方程为 $x=4$，与椭圆 $\\frac{x^2}{4}+y^2=1$ 无交点，舍去。
2. 设 $l: y = k(x-4)$，代入椭圆方程整理得：
   $$(1 + 4k^2)x^2 - 32k^2 x + 64k^2 - 4 = 0$$
3. 二次项系数 $1+4k^2 > 0$ 恒成立，由相交于不同两点知 $\\Delta > 0$：
   $$\\Delta = (-32k^2)^2 - 4(1+4k^2)(64k^2-4) = 16(1 - 12k^2) > 0$$
   解得 $-\\frac{\\sqrt{3}}{6} < k < \\frac{\\sqrt{3}}{6}$。
   （注：若题目要求 $A,B$ 不重合且不过特定顶点，需再抠去对应 $k$ 值）。`,
    finalAnswer: '$\\left(-\\frac{\\sqrt{3}}{6}, \\frac{\\sqrt{3}}{6}\\right)$',
    verificationStatus: 'verified',
    verificationNote: '当 k = 1/4 ≈ 0.25 时，1 - 12/16 = 0.25 > 0 成立；极限值 √3/6 ≈ 0.2887。',
    diagram: {
      kind: '2d',
      spec_2d: {
        xRange: [-2.5, 4.5],
        yRange: [-1.8, 1.8],
        ellipses: [{ cx: 0, cy: 0, rx: 2, ry: 1, color: '#2563eb', label: '椭圆 x²/4+y²=1' }],
        lines: [
          { x1: -2, y1: -1.732, x2: 4, y2: 0, color: '#ef4444', dashed: true, label: '切线 k=√3/6' },
          { x1: -2, y1: 1.732, x2: 4, y2: 0, color: '#ef4444', dashed: true },
        ],
        points: [{ x: 4, y: 0, label: 'P(4,0)', color: '#16a34a' }],
      },
    },
  });
  m3.createdAt = now - 5 * 86400_000;
  m3.fsrs.lastReviewAt = now - 5 * 86400_000;
  m3.fsrs.nextReviewAt = now - 86400_000;

  const kpStates: Record<string, KpMasteryState> = {
    'M11.03': {
      kpId: 'M11.03',
      pLearn: 0.34,
      mistakeCount: 2,
      practiceCorrect: 0,
      practiceTotal: 2,
      stability: 1.8,
      lastReviewedAt: now - 3 * 86400_000,
    },
    'M08.03': {
      kpId: 'M08.03',
      pLearn: 0.38,
      mistakeCount: 1,
      practiceCorrect: 0,
      practiceTotal: 1,
      stability: 1.5,
      lastReviewedAt: now - 2 * 86400_000,
    },
    'M09.07': {
      kpId: 'M09.07',
      pLearn: 0.29,
      mistakeCount: 2,
      practiceCorrect: 0,
      practiceTotal: 2,
      stability: 2.0,
      lastReviewedAt: now - 5 * 86400_000,
    },
    'M04.04': {
      kpId: 'M04.04',
      pLearn: 0.45,
      mistakeCount: 1,
      practiceCorrect: 1,
      practiceTotal: 2,
      stability: 3.2,
      lastReviewedAt: now - 86400_000,
    },
    'M01.02': {
      kpId: 'M01.02',
      pLearn: 0.86,
      mistakeCount: 0,
      practiceCorrect: 3,
      practiceTotal: 3,
      stability: 14,
      lastReviewedAt: now - 86400_000,
    },
  };

  return {
    papers: [paper],
    questions,
    mistakes: [m1, m2, m3],
    kpStates,
  };
}
