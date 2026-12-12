export interface KnowledgeModule {
  id: string;
  name: string;
  shortName: string;
  textbook: string;
  examWeight: number; // 上海高考常见分值占比参考 (总和约 150)
}

export interface KnowledgePoint {
  id: string;
  moduleId: string;
  name: string;
  description: string;
  shanghaiFeature?: boolean;
  defaultDifficulty: number; // 1-5
}

export interface PrerequisiteEdge {
  from: string; // 前置基础考点
  to: string;   // 高阶综合考点
  reason: string;
}

export type ErrorCauseType =
  | 'concept_gap'
  | 'method_stuck'
  | 'boundary_omission'
  | 'reading_bias'
  | 'calc_slip';

export interface ErrorCauseMeta {
  id: ErrorCauseType;
  label: string;
  shortLabel: string;
  bktSlip: number;      // BKT 观察失误率 P(Slip)
  weight: number;       // 错因严重度权重
  advice: string;
}

export const MATH_THOUGHT_TAGS = [
  '数形结合',
  '分类讨论',
  '函数与方程',
  '化归与转化',
  '特殊与一般',
  '构造法',
  '放缩法',
  '参数与坐标思想',
] as const;

export type MathThoughtTag = (typeof MATH_THOUGHT_TAGS)[number];

export const ERROR_CAUSES: Record<ErrorCauseType, ErrorCauseMeta> = {
  concept_gap: {
    id: 'concept_gap',
    label: '概念/定理理解缺失',
    shortLabel: '概念缺失',
    bktSlip: 0.04,
    weight: 1.5,
    advice: '建议回看沪教版教材定义与推导，先做概念辨析基础题再刷综合题。',
  },
  method_stuck: {
    id: 'method_stuck',
    label: '解题思路切入受阻',
    shortLabel: '思路卡壳',
    bktSlip: 0.08,
    weight: 1.35,
    advice: '重点积累题型翻译模型与“条件→结论”的桥接突破口。',
  },
  boundary_omission: {
    id: 'boundary_omission',
    label: '定义域/分类/隐含条件遗漏',
    shortLabel: '漏条件/讨论',
    bktSlip: 0.15,
    weight: 1.2,
    advice: '上海卷极重严谨性，动笔前强制核查定义域、空集、Δ>0 与端点开闭。',
  },
  reading_bias: {
    id: 'reading_bias',
    label: '审题或新定义理解偏差',
    shortLabel: '审题偏差',
    bktSlip: 0.18,
    weight: 1.1,
    advice: '圈画关键词与符号集合（如区间/点集/充要方向），逐句翻译题意。',
  },
  calc_slip: {
    id: 'calc_slip',
    label: '纯运算或抄写失误',
    shortLabel: '计算失误',
    bktSlip: 0.35,
    weight: 0.65,
    advice: '养成草稿分区与反代验算习惯，复杂代数运算分段核对符号。',
  },
};

export const KNOWLEDGE_MODULES: KnowledgeModule[] = [
  { id: 'M01', name: '集合与常用逻辑用语', shortName: '集合逻辑', textbook: '必修一 第1章', examWeight: 8 },
  { id: 'M02', name: '等式与不等式', shortName: '不等式', textbook: '必修一 第2章', examWeight: 10 },
  { id: 'M03', name: '幂指对与函数核心性质', shortName: '函数性质', textbook: '必修一 第3–5章', examWeight: 16 },
  { id: 'M04', name: '三角与三角函数', shortName: '三角函数', textbook: '必修二 第6–7章', examWeight: 14 },
  { id: 'M05', name: '平面向量', shortName: '平面向量', textbook: '必修二 第8章', examWeight: 6 },
  { id: 'M06', name: '复数', shortName: '复数', textbook: '必修二 第9章', examWeight: 5 },
  { id: 'M07', name: '立体几何（综合法）', shortName: '立体几何', textbook: '必修三 第10–11章', examWeight: 10 },
  { id: 'M08', name: '空间向量与坐标法', shortName: '空间向量', textbook: '选必一 第3章', examWeight: 8 },
  { id: 'M09', name: '平面解析几何', shortName: '解析几何', textbook: '选必一 第1–2章', examWeight: 18 },
  { id: 'M10', name: '数列与数学归纳法', shortName: '数列极限', textbook: '选必一 第4章', examWeight: 15 },
  { id: 'M11', name: '导数及其应用', shortName: '导数应用', textbook: '选必二 第5章', examWeight: 12 },
  { id: 'M12', name: '计数原理与二项式', shortName: '排列二项式', textbook: '选必二 第6章', examWeight: 6 },
  { id: 'M13', name: '概率与统计', shortName: '概率统计', textbook: '必修三 + 选必二', examWeight: 10 },
  { id: 'M14', name: '上海特色综合专题', shortName: '沪考特色', textbook: '必修四/选必三/真题', examWeight: 12 },
];

export const KNOWLEDGE_POINTS: KnowledgePoint[] = [
  // M01 集合与常用逻辑用语 (4)
  { id: 'M01.01', moduleId: 'M01', name: '集合概念与区间/点集表示', description: '列举/描述法、数集与点集区分、区间开闭规范', defaultDifficulty: 1 },
  { id: 'M01.02', moduleId: 'M01', name: '集合关系与交并补（含参空集陷阱）', description: '子集包含、交并补运算及含参数讨论空集情形', defaultDifficulty: 2 },
  { id: 'M01.03', moduleId: 'M01', name: '充分/必要/充要条件', description: '条件方向判定与集合包含转化（上海选择必考）', defaultDifficulty: 2 },
  { id: 'M01.04', moduleId: 'M01', name: '量词命题与反证法', description: '全称/存在量词否定、命题真假判断与反证逻辑', defaultDifficulty: 2 },

  // M02 等式与不等式 (5)
  { id: 'M02.01', moduleId: 'M02', name: '不等式性质与作差比较', description: '实数大小比较、不等式同向可加/乘正负边界', defaultDifficulty: 1 },
  { id: 'M02.02', moduleId: 'M02', name: '一元二次不等式（含参分类讨论）', description: '韦达定理、二次项系数正负与根大小讨论', defaultDifficulty: 3 },
  { id: 'M02.03', moduleId: 'M02', name: '分式/高次/绝对值不等式', description: '穿针引线法、分母非零等价转化、绝对值几何意义', defaultDifficulty: 2 },
  { id: 'M02.04', moduleId: 'M02', name: '基本不等式配凑求最值', description: '一正二定三相等、常值代换（“1”的代换）与消元', defaultDifficulty: 3 },
  { id: 'M02.05', moduleId: 'M02', name: '恒成立与存在性（能成立）转化', description: '参变分离、最值转化与端点检验', defaultDifficulty: 4 },

  // M03 幂指对与函数核心性质 (7)
  { id: 'M03.01', moduleId: 'M03', name: '幂指对运算与换底公式', description: '分数指数幂、对数恒等式与换底变形', defaultDifficulty: 2 },
  { id: 'M03.02', moduleId: 'M03', name: '定义域/值域与分段函数', description: '分式/偶次根/对数真数限制及分段函数求值解不等式', defaultDifficulty: 2 },
  { id: 'M03.03', moduleId: 'M03', name: '单调性与最值（含复合函数）', description: '定义法单调性证明、同增异减与区间最值', defaultDifficulty: 3 },
  { id: 'M03.04', moduleId: 'M03', name: '奇偶性/对称性/周期性综合', description: '定义域对称前提、f(0)=0 陷阱、轴对称与中心对称推导', defaultDifficulty: 3 },
  { id: 'M03.05', moduleId: 'M03', name: '幂/指/对函数图像与性质', description: '底数分类讨论、定点问题与函数图像变换', defaultDifficulty: 2 },
  { id: 'M03.06', moduleId: 'M03', name: '反函数概念与图像（上海高频）', description: '反函数存在性（单调性）、求解与 y=x 对称关系', shanghaiFeature: true, defaultDifficulty: 3 },
  { id: 'M03.07', moduleId: 'M03', name: '函数零点、方程根与数形结合', description: '零点存在定理、交点个数与参变分离图像分析', defaultDifficulty: 4 },

  // M04 三角与三角函数 (5)
  { id: 'M04.01', moduleId: 'M04', name: '任意角、同角三角比（含 cot）与诱导公式', description: '象限符号、sin/cos/tan/cot 互化及奇变偶不变', defaultDifficulty: 2 },
  { id: 'M04.02', moduleId: 'M04', name: '和差/倍角/降幂/辅助角恒等变换', description: '凑角技巧、二倍角降幂及辅助角公式合一变形', defaultDifficulty: 3 },
  { id: 'M04.03', moduleId: 'M04', name: 'y=Asin(ωx+φ) 及正余切图像性质', description: '周期、相位平移、对称轴/中心及区间单调最值', defaultDifficulty: 3 },
  { id: 'M04.04', moduleId: 'M04', name: '反三角函数与最简三角方程（上海特色）', description: 'arcsin/arccos/arctan 主值区间与通解表示', shanghaiFeature: true, defaultDifficulty: 3 },
  { id: 'M04.05', moduleId: 'M04', name: '正余弦定理与解三角形综合', description: '边角互化、面积公式、三角形解的个数与周长范围', defaultDifficulty: 3 },

  // M05 平面向量 (3)
  { id: 'M05.01', moduleId: 'M05', name: '向量线性运算与基本定理（共线/等和线）', description: '三点共线结论、基底分解与等和线秒杀系数和', defaultDifficulty: 3 },
  { id: 'M05.02', moduleId: 'M05', name: '数量积、模、夹角与投影（极化恒等式）', description: '几何投影含义、数量积夹角公式与极化恒等式', defaultDifficulty: 3 },
  { id: 'M05.03', moduleId: 'M05', name: '向量坐标法与几何最值范围', description: '合理建系求动点向量数量积或模的取值范围', defaultDifficulty: 4 },

  // M06 复数 (4)
  { id: 'M06.01', moduleId: 'M06', name: '复数概念、共轭与四则运算', description: '实部虚部判定、纯虚数条件、共轭性质与模运算', defaultDifficulty: 1 },
  { id: 'M06.02', moduleId: 'M06', name: '复平面几何意义与轨迹最值', description: '|z-z0|=r 圆轨迹、加减法平行四边形及模的最值', defaultDifficulty: 3 },
  { id: 'M06.03', moduleId: 'M06', name: '实系数一元二次方程虚根性质', description: '共轭虚根成对定理、复数范围内分解因式与韦达定理', defaultDifficulty: 2 },
  { id: 'M06.04', moduleId: 'M06', name: '复数三角形式与旋转几何意义（沪教特色）', description: '辐角主值、乘除旋转伸缩几何意义与棣莫弗思想', shanghaiFeature: true, defaultDifficulty: 4 },

  // M07 立体几何（综合法） (5)
  { id: 'M07.01', moduleId: 'M07', name: '空间点线面位置关系与截面', description: '共面判定、异面直线判定、平面截几何体形状', defaultDifficulty: 2 },
  { id: 'M07.02', moduleId: 'M07', name: '线线/线面/面面平行判定与性质', description: '中位线与平行四边形构造线面平行、面面平行转化', defaultDifficulty: 2 },
  { id: 'M07.03', moduleId: 'M07', name: '线线/线面/面面垂直判定与性质', description: '线面垂直判定（两条相交直线）及三垂线思路', defaultDifficulty: 3 },
  { id: 'M07.04', moduleId: 'M07', name: '几何法求空间角与异面直线距离', description: '平移作角、二面角平面角作法及等体积法求距离', defaultDifficulty: 3 },
  { id: 'M07.05', moduleId: 'M07', name: '柱锥台球表面积、体积与外接/内切球', description: '旋转体展开图、祖暅思想与球心定位半径求解', defaultDifficulty: 3 },

  // M08 空间向量与坐标法 (4)
  { id: 'M08.01', moduleId: 'M08', name: '空间向量线性运算与共面定理', description: '空间基底分解、四点共面向量条件', defaultDifficulty: 2 },
  { id: 'M08.02', moduleId: 'M08', name: '空间直角坐标系与法向量规范求法', description: '建系前必证两两垂直、坐标准确标定与法向量求解', defaultDifficulty: 2 },
  { id: 'M08.03', moduleId: 'M08', name: '向量法求空间角与点面/线面距离', description: '异面角/线面角正弦/二面角余弦公式及锐钝角判断', defaultDifficulty: 3 },
  { id: 'M08.04', moduleId: 'M08', name: '立体几何动点存在性与参数探索', description: '设动点参数 λ∈[0,1] 列方程解存在性问题', defaultDifficulty: 4 },

  // M09 平面解析几何 (7)
  { id: 'M09.01', moduleId: 'M09', name: '直线斜率、方程、位置关系与对称', description: '斜率不存在讨论、平行垂直条件、点线对称公式', defaultDifficulty: 2 },
  { id: 'M09.02', moduleId: 'M09', name: '圆的方程、切线、弦长与圆系最值', description: '圆心半径、垂径定理弦长、切线与切点弦结论', defaultDifficulty: 3 },
  { id: 'M09.03', moduleId: 'M09', name: '椭圆定义、方程与几何性质', description: '焦点三角形、离心率、标准方程及焦半径特征', defaultDifficulty: 3 },
  { id: 'M09.04', moduleId: 'M09', name: '双曲线定义、方程与渐近线', description: '绝对值定义、渐近线方程及焦点到渐近线距离', defaultDifficulty: 3 },
  { id: 'M09.05', moduleId: 'M09', name: '抛物线定义、方程与焦点弦', description: '准线转化、焦点弦长与通径性质', defaultDifficulty: 3 },
  { id: 'M09.06', moduleId: 'M09', name: '曲线与轨迹方程求法', description: '直接法、定义法、相关点代入法及除杂点检验', defaultDifficulty: 3 },
  { id: 'M09.07', moduleId: 'M09', name: '直线与圆锥曲线综合（韦达/定点定值/范围）', description: '设线联立、Δ>0检验、韦达设而不求、定点定值与最值', defaultDifficulty: 5 },

  // M10 数列与数学归纳法 (5)
  { id: 'M10.01', moduleId: 'M10', name: '等差/等比数列通项、求和与性质', description: '基本量法、下标和性质及片段和性质', defaultDifficulty: 2 },
  { id: 'M10.02', moduleId: 'M10', name: 'Sn 与 an 关系及递推求通项', description: 'n=1 单独检验、累加法、累乘法与构造等比数列', defaultDifficulty: 3 },
  { id: 'M10.03', moduleId: 'M10', name: '裂项、错位相减与分组求和', description: '常见裂项相消模型、错位相减细节及奇偶并项求和', defaultDifficulty: 3 },
  { id: 'M10.04', moduleId: 'M10', name: '数学归纳法与归纳猜想证明', description: '两步规范格式（奠基 + n=k 到 n=k+1 必须用到归纳假设）', defaultDifficulty: 3 },
  { id: 'M10.05', moduleId: 'M10', name: '数列不等式放缩与极限思想综合（上海压轴）', description: '裂项放缩、等比放缩、单调性及无穷等比数列极限思想', shanghaiFeature: true, defaultDifficulty: 5 },

  // M11 导数及其应用 (4)
  { id: 'M11.01', moduleId: 'M11', name: '导数几何意义与切线方程', description: '区分“在某点处切线”与“过某点切线”，切点设参求解', defaultDifficulty: 2 },
  { id: 'M11.02', moduleId: 'M11', name: '基本与复合函数求导运算', description: '乘除法求导法则及链式复合求导准确化简', defaultDifficulty: 2 },
  { id: 'M11.03', moduleId: 'M11', name: '导数研究单调性、极值与最值（含参讨论）', description: '导函数通分因式分解、极值点判断及含参单调区间分类', defaultDifficulty: 4 },
  { id: 'M11.04', moduleId: 'M11', name: '导数综合（零点、不等式证明、隐零点与参变分离）', description: '构造新函数、隐零点代换、切线放缩与双变量问题', defaultDifficulty: 5 },

  // M12 计数原理与二项式 (3)
  { id: 'M12.01', moduleId: 'M12', name: '分类加法与分步乘法原理', description: '分类不重不漏、分步相互独立与涂色计数', defaultDifficulty: 2 },
  { id: 'M12.02', moduleId: 'M12', name: '排列组合经典模型（捆绑/插空/隔板/分组）', description: '相邻捆绑、不相邻插空、同素分配隔板法与平均分组消序', defaultDifficulty: 3 },
  { id: 'M12.03', moduleId: 'M12', name: '二项式定理、通项与赋值求系数和', description: '特定项系数求解、二项式系数最大项与 x=±1 赋值', defaultDifficulty: 2 },

  // M13 概率与统计 (5)
  { id: 'M13.01', moduleId: 'M13', name: '古典概型与事件独立性', description: '等可能样本空间计数、互斥/对立与独立事件判定计算', defaultDifficulty: 2 },
  { id: 'M13.02', moduleId: 'M13', name: '条件概率、全概率与贝叶斯公式', description: '缩小样本空间法、多阶段决策树全概率拆解', defaultDifficulty: 3 },
  { id: 'M13.03', moduleId: 'M13', name: '随机变量分布列、期望与方差', description: '超几何/二项分布模型识别、正态分布对称性及决策应用', defaultDifficulty: 3 },
  { id: 'M13.04', moduleId: 'M13', name: '抽样、直方图/百分位数与样本估计', description: '分层抽样方差、频率直方图平均数/中位数/第 p 百分位数', defaultDifficulty: 2 },
  { id: 'M13.05', moduleId: 'M13', name: '一元线性回归与独立性检验', description: '样本中心点过回归直线、残差相关系数与 χ² 临界值对比', defaultDifficulty: 2 },

  // M14 上海特色综合专题 (3)
  { id: 'M14.01', moduleId: 'M14', name: '实际情境数学建模与应用题（第19题高频）', description: '几何/函数/数列/概率实际建模、定义域实际约束与文字答复', shanghaiFeature: true, defaultDifficulty: 4 },
  { id: 'M14.02', moduleId: 'M14', name: '新定义集合/函数/数列/几何探究题（第12/16/21题）', description: '紧扣新定义规则特例试探、结构转化与递推/存在性严谨证明', shanghaiFeature: true, defaultDifficulty: 5 },
  { id: 'M14.03', moduleId: 'M14', name: '多模块交叉创新与存在性/充要性证明', description: '跨章综合推理、充要双边证明及极值构造反例', shanghaiFeature: true, defaultDifficulty: 5 },
];

// 45 条上海高中数学有向前置知识依赖边 (from = 基础前置点, to = 高阶综合点)
export const PREREQUISITE_EDGES: PrerequisiteEdge[] = [
  { from: 'M01.01', to: 'M01.02', reason: '元素属性与区间表示不熟会导致集合运算含参出错' },
  { from: 'M01.02', to: 'M01.03', reason: '充分必要条件本质可转化为集合包含关系' },
  { from: 'M02.01', to: 'M02.02', reason: '含参二次不等式依赖实数大小比较与不等式性质' },
  { from: 'M02.02', to: 'M02.03', reason: '分式/高次不等式化简后归结为二次不等式求解' },
  { from: 'M02.02', to: 'M02.05', reason: '二次恒成立与存在性问题直接依赖判别式与根分布' },
  { from: 'M02.04', to: 'M02.05', reason: '双变量恒成立常需借助基本不等式求端值' },
  { from: 'M03.01', to: 'M03.05', reason: '指数对数函数图像与方程依赖幂指对运算及换底' },
  { from: 'M02.03', to: 'M03.02', reason: '函数定义域求解常化为分式/根式/对数不等式组' },
  { from: 'M03.02', to: 'M03.03', reason: '单调性与值域分析必须建立在准确定义域之上' },
  { from: 'M03.02', to: 'M03.04', reason: '奇偶性检验的第一前提是定义域关于原点对称' },
  { from: 'M03.03', to: 'M03.06', reason: '函数存在反函数的充要条件涉及严格单调（一一对应）' },
  { from: 'M03.05', to: 'M03.06', reason: '指数与对数互为反函数是反函数图像题核心载体' },
  { from: 'M03.03', to: 'M03.07', reason: '零点个数判断依赖区间单调性与端值符号' },
  { from: 'M03.04', to: 'M03.07', reason: '偶函数/周期对称常用于快速统计对称零点分布' },
  { from: 'M04.01', to: 'M04.02', reason: '恒等变换以同角三角比和诱导公式为基本功' },
  { from: 'M04.02', to: 'M04.03', reason: '三角函数图像性质需先利用辅助角与降幂化简为标准型' },
  { from: 'M04.01', to: 'M04.04', reason: '反三角函数值域与最简三角方程求解需熟练掌握象限角' },
  { from: 'M04.02', to: 'M04.05', reason: '解三角形常借助和差倍角进行边角互化' },
  { from: 'M05.01', to: 'M05.02', reason: '复杂数量积常需先通过基底线性分解再展开' },
  { from: 'M05.02', to: 'M05.03', reason: '向量坐标法是数量积几何最值的代数化工具' },
  { from: 'M06.01', to: 'M06.02', reason: '复平面几何模长轨迹以复数实虚部与共轭运算为基础' },
  { from: 'M04.01', to: 'M06.04', reason: '复数三角形式依赖任意角三角比与辐角主值转化' },
  { from: 'M06.01', to: 'M06.04', reason: '复数代数与三角形式互化需要扎实模与四则运算' },
  { from: 'M07.01', to: 'M07.02', reason: '平行判定依赖空间点线面共面公理体系' },
  { from: 'M07.01', to: 'M07.03', reason: '垂直证明须准确定位线线关系与平面确定条件' },
  { from: 'M07.03', to: 'M07.04', reason: '作二面角平面角与等体积法求高离不开垂直构造' },
  { from: 'M07.03', to: 'M08.02', reason: '上海卷空间建系前必须用综合法证明两两垂直关系' },
  { from: 'M08.01', to: 'M08.02', reason: '空间直角坐标与法向量依赖空间向量基底理解' },
  { from: 'M08.02', to: 'M08.03', reason: '求空间角与点面距以建系和法向量计算为直接输入' },
  { from: 'M08.03', to: 'M08.04', reason: '动点存在性本质是将线面角/二面角向量公式方程化' },
  { from: 'M09.01', to: 'M09.02', reason: '圆切线与弦长计算依赖点线距与垂直斜率关系' },
  { from: 'M09.01', to: 'M09.07', reason: '圆锥曲线设线联立须注意斜率不存在的分类讨论' },
  { from: 'M09.03', to: 'M09.07', reason: '解析几何压轴题常以椭圆几何性质为突破口减少计算' },
  { from: 'M02.02', to: 'M09.07', reason: '直线与曲线联立后必须检验二次项非零及判别式 Δ>0' },
  { from: 'M05.02', to: 'M09.07', reason: '解析几何中垂直、钝角、弦角条件常直接转为向量数量积' },
  { from: 'M10.01', to: 'M10.02', reason: '递推数列构造法最终归结为新等差或等比数列' },
  { from: 'M10.02', to: 'M10.03', reason: '求和之前必须先准确求出通项并检查首项一致性' },
  { from: 'M10.03', to: 'M10.05', reason: '数列不等式放缩的常见目标正是可裂项或可等比求和的形式' },
  { from: 'M10.04', to: 'M10.05', reason: '复杂数列不等式或极限性质常结合数学归纳法证明' },
  { from: 'M11.02', to: 'M11.01', reason: '求切线斜率首先要求导数运算准确无误' },
  { from: 'M11.02', to: 'M11.03', reason: '导函数化简通分是划分含参单调区间的关键前置' },
  { from: 'M02.02', to: 'M11.03', reason: '含参导数正负号讨论本质往往是二次不等式或两根大小比较' },
  { from: 'M11.03', to: 'M11.04', reason: '导数压轴证明与隐零点分析建立在规范单调性研究之上' },
  { from: 'M12.01', to: 'M12.02', reason: '排列组合复杂计数需先用分类与分步原理搭建框架' },
  { from: 'M12.02', to: 'M13.01', reason: '古典概型样本空间计数常依赖排列组合模型' },
  { from: 'M13.01', to: 'M13.02', reason: '条件概率与全概率建立在独立性与互斥划分基础上' },
  { from: 'M13.02', to: 'M13.03', reason: '复杂随机变量分布列各取值概率常需条件/全概率求解' },
  { from: 'M02.04', to: 'M14.01', reason: '上海第19题实际应用题极值求解高频使用基本不等式或导数' },
  { from: 'M11.03', to: 'M14.01', reason: '实际最值模型需结合实际意义定义域使用导数求最值' },
  { from: 'M10.05', to: 'M14.02', reason: '上海第21题新定义探究压轴常融合数列递推与放缩思想' },
];

export const KP_MAP: Record<string, KnowledgePoint> = Object.fromEntries(
  KNOWLEDGE_POINTS.map((kp) => [kp.id, kp]),
);

export const MODULE_MAP: Record<string, KnowledgeModule> = Object.fromEntries(
  KNOWLEDGE_MODULES.map((m) => [m.id, m]),
);

export function isValidKpId(id: string): boolean {
  return Boolean(KP_MAP[id]);
}

export function getKpById(id: string): KnowledgePoint | undefined {
  return KP_MAP[id];
}

export function getModuleByKpId(kpId: string): KnowledgeModule | undefined {
  const kp = KP_MAP[kpId];
  return kp ? MODULE_MAP[kp.moduleId] : undefined;
}

export function buildTaxonomyPromptText(): string {
  return KNOWLEDGE_MODULES.map((m) => {
    const kps = KNOWLEDGE_POINTS.filter((k) => k.moduleId === m.id)
      .map((k) => `${k.id}:${k.name}`)
      .join(' | ');
    return `[${m.id} ${m.name}] -> ${kps}`;
  }).join('\n');
}
