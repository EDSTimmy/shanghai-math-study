import { describe, expect, it } from 'vitest';
import {
  isValidKpId,
  KNOWLEDGE_MODULES,
  KNOWLEDGE_POINTS,
  PREREQUISITE_EDGES,
} from '../data/shanghaiTaxonomy';
import { buildDemoSeedData } from '../data/demoData';
import { computeFsrsPriorityScore, initFsrsCard, reviewFsrsCard } from '../engine/fsrs';
import { buildScientificProfile, createInitialKpState, updateMasteryBKT } from '../engine/bktDag';
import { buildScientificPracticePaper, computeIrt2PL } from '../engine/irtPaperBuilder';
import {
  AUTO_MISTAKE_PAPER_ID,
  buildNewMistakeRecord,
  ChatSession,
  DEFAULT_APP_SETTINGS,
  getMistakeImages,
  buildMistakeSyncManifest,
  mergeSnapshots,
  mergeTwoMistakes,
  mistakeToQuestionBankItem,
  normalizeStemFingerprint,
  parseIncomingSyncPayload,
  repository,
} from '../db/repository';
import { extractStemPreview, groupMistakesByKnowledgePoint } from '../utils/mistakeGrouping';
import {
  buildAgyModelId,
  extractAndRepairJson,
  formatErrorMessage,
  getActiveModelLabel,
  getImageUploadLimits,
  getProviderCatalog,
  hasDeepSeekKey,
  isLoopbackBridgeHost,
  modelSupportsXHigh,
  normalizeDeepSeekModel,
  normalizeKpId,
  resolveDeepSeekReasoningEffort,
  resolveEffectiveThinkingLevel,
  resolveVariantAdaptConfig,
} from '../services/llmService';
import {
  AnalysisQueueJob,
  applyVariantPayloadToPracticeSet,
  moveQueuedJobByStep,
  moveWaitingJobByStep,
  reorderQueuedJobs,
  reorderWaitingJobs,
  summarizeQueue,
} from '../services/analysisQueue';
import { dispatchAppBack, registerBackHandler } from '../utils/backNavigation';
import {
  evaluateCodeLogsStatus,
  verifyDerivative,
  verifyEquationHint,
  verifyExpressionEquivalence,
} from '../services/mathVerifier';
import { buildMistakeAnalyzePrompt, buildMistakeOcrPrompt } from '../data/shanghaiRules';
import { evaluate } from 'mathjs';
import { project3DPoint } from '../components/Geometry3DCanvas';
import {
  clearMathCaches,
  getMathCacheStats,
  normalizeMathMarkdown,
  renderMathMarkdownCached,
} from '../components/MathContent';
import {
  compilePlotExpr,
  computeAxisGridStep,
  computeAxisGridTicks,
  computeEqualAspectBounds,
  normalizePlotExpr,
} from '../components/MathDiagram2D';
import { filterVisibleChatSessions, groupSessionsByRecency } from '../pages/ChatPage';
import {
  countQuestionsByPaper,
  PAPER_PAGE_BATCH_SIZE,
  sliceVisibleQuestions,
} from '../pages/PapersPage';
import {
  applyMaterialYouTheme,
  generateM3ColorTokens,
  normalizeMobileThemePreference,
  type ThemeStyleVariant,
} from '../theme/materialYou';

describe('上海高考数学知识体系完整性校验', () => {
  it('包含 14 大模块与 64 个唯一二级考点且 DAG 边全部有效', () => {
    expect(KNOWLEDGE_MODULES.length).toBe(14);
    expect(KNOWLEDGE_POINTS.length).toBe(64);

    const uniqueIds = new Set(KNOWLEDGE_POINTS.map((k) => k.id));
    expect(uniqueIds.size).toBe(64);

    for (const edge of PREREQUISITE_EDGES) {
      expect(isValidKpId(edge.from)).toBe(true);
      expect(isValidKpId(edge.to)).toBe(true);
      expect(edge.from).not.toBe(edge.to);
    }
  });
});

describe('FSRS 遗忘曲线与 BKT/DAG 科学诊断引擎', () => {
  it('FSRS 正确执行间隔拉长与忘却缩短', () => {
    const t0 = 1_700_000_000_000;
    const card = initFsrsCard(5, t0);
    const day = 86400_000;

    const afterGood = reviewFsrsCard(card, 3, t0 + 2 * day);
    expect(afterGood.stability).toBeGreaterThan(card.stability);
    expect(afterGood.reps).toBe(2);

    const afterAgain = reviewFsrsCard(afterGood, 1, t0 + 5 * day);
    expect(afterAgain.stability).toBeLessThan(afterGood.stability);
    expect(afterAgain.lapses).toBe(1);

    const prio = computeFsrsPriorityScore(card, t0 + Math.round(card.stability * 2.5 * day));
    expect(prio.retrievability).toBeLessThan(0.88);
    expect(prio.priority).toBeGreaterThan(0.5);
  });

  it('错因调制 BKT 对概念缺失惩罚显著重于计算失误，且 DAG 正确触发前置预警', () => {
    const prior = 0.65;
    const afterConceptGap = updateMasteryBKT(prior, false, 'concept_gap');
    const afterCalcSlip = updateMasteryBKT(prior, false, 'calc_slip');
    expect(afterConceptGap).toBeLessThan(afterCalcSlip);

    const kpStates = {
      'M11.03': {
        ...createInitialKpState('M11.03'),
        pLearn: 0.25,
        mistakeCount: 3,
      },
    };
    const profile = buildScientificProfile(kpStates, [
      {
        primaryKpId: 'M11.03',
        secondaryKpIds: [],
        errorCause: 'boundary_omission',
        mastered: false,
        createdAt: Date.now(),
      },
    ]);

    expect(profile.overallReadiness).toBeGreaterThan(0);
    expect(profile.overallReadiness).toBeLessThan(100);
    expect(profile.prerequisiteAlerts.some((a) => a.triggeredByKpId === 'M11.03')).toBe(true);
  });
});

describe('IRT 2PL 与四段式科学交错组卷引擎', () => {
  it('能在样例题库上生成不重复、高交错指数且含完整报告的练习卷', () => {
    const demo = buildDemoSeedData();
    const profile = buildScientificProfile(demo.kpStates, demo.mistakes);
    const { prob, fisherInfo } = computeIrt2PL(0, 3);
    expect(prob).toBeCloseTo(0.5, 2);
    expect(fisherInfo).toBeGreaterThan(0.3);

    const { items, report } = buildScientificPracticePaper(demo.questions, profile, {
      totalCount: 8,
      includeChallenge: true,
      preferUnpracticed: true,
    });

    expect(items.length).toBe(8);
    expect(new Set(items.map((i) => i.question.id)).size).toBe(8);
    expect(report.interleavingIndex).toBeGreaterThanOrEqual(0.5);
    expect(report.expectedScoreRate).toBeGreaterThan(0.1);
    expect(report.expectedScoreRate).toBeLessThan(0.95);
  });
});

describe('剪贴板 JSON 容错提取与端侧数学验算', () => {
  it('能剥离 Markdown 围栏并修复常见 LaTeX 反斜杠转义', () => {
    const raw = `好的，解析如下：
\`\`\`json
{
  "final_answer": "$\\\\frac{1}{2} \\cup [3, +\\infty)$",
  "primary_kp_id": "M02.03"
}
\`\`\`
希望有帮助！`;
    const parsed = extractAndRepairJson<{ final_answer: string; primary_kp_id: string }>(raw);
    expect(parsed.primary_kp_id).toBe('M02.03');
    expect(parsed.final_answer).toContain('frac');
    expect(parsed.final_answer).toContain('cup');
    // 单反斜杠 \frac 在模板字符串中需用 String.raw
    const rawSingleSlash = String.raw`{"ans": "\frac{1}{2} + \tan x + \right)"}`;
    const parsed2 = extractAndRepairJson<{ ans: string }>(rawSingleSlash);
    expect(parsed2.ans).toContain('\\frac');
    expect(parsed2.ans).toContain('\\tan');
    expect(parsed2.ans).toContain('\\right');
    expect(normalizeKpId('M99.99')).toBe('M03.02');
    expect(normalizeKpId('M09.07')).toBe('M09.07');
  });

  it('状态机修复器完整处理符号转义、\\underline、混淆命令、真实换行及错误提示区分', () => {
    // 1. \( \) \[ \] \{ \} \| \, \; \% \_ 及 \underline \uparrow
    const rawSymbols = String.raw`{
      "stem_latex": "已知 \( f(x) = \{ x \mid x > 0 \} \)，且 \[ \| \vec{a} \| = 2 \]。计算 \underline{AB} \, \; \% \_ 与 \uparrow。",
      "shanghai_solution_md": "第一行\nStep 2\t对齐\n【作答】由 \frac{1}{2} + \tan\theta \neq \beta 得 \triangle ABC 成立，\right) 闭合。"
    }`;
    const parsedSymbols = extractAndRepairJson<{
      stem_latex: string;
      shanghai_solution_md: string;
    }>(rawSymbols, 'api');
    expect(parsedSymbols.stem_latex).toContain('\\( f(x)');
    expect(parsedSymbols.stem_latex).toContain('\\{ x \\mid');
    expect(parsedSymbols.stem_latex).toContain('\\[ \\|');
    expect(parsedSymbols.stem_latex).toContain('\\underline{AB}');
    expect(parsedSymbols.stem_latex).toContain('\\uparrow');
    expect(parsedSymbols.shanghai_solution_md).toContain('第一行\nStep 2\t对齐\n【作答】');
    expect(parsedSymbols.shanghai_solution_md).toContain('\\frac{1}{2}');
    expect(parsedSymbols.shanghai_solution_md).toContain('\\tan\\theta');
    expect(parsedSymbols.shanghai_solution_md).toContain('\\neq \\beta');
    expect(parsedSymbols.shanghai_solution_md).toContain('\\triangle ABC');
    expect(parsedSymbols.shanghai_solution_md).toContain('\\right)');

    // 2. 合法 4 位 Unicode 转义 \u4e2d\u6587、已双转义结尾 \\、转义引号 \" 及字符串内裸换行
    const rawMixed =
      '{"cn":"\\u4e2d\\u6587","endSlash":"abc\\\\","quoted":"he said \\"ok\\"","multiline":"line1\nline2"}';
    const parsedMixed = extractAndRepairJson<{
      cn: string;
      endSlash: string;
      quoted: string;
      multiline: string;
    }>(rawMixed, 'api');
    expect(parsedMixed.cn).toBe('中文');
    expect(parsedMixed.endSlash).toBe('abc\\');
    expect(parsedMixed.quoted).toBe('he said "ok"');
    expect(parsedMixed.multiline).toBe('line1\nline2');

    // 3. API 模式下报错信息不包含剪贴板粘贴误导
    expect(() => extractAndRepairJson('{bad', 'api')).toThrow(/模型返回 JSON 解析失败/);
    try {
      extractAndRepairJson('{bad', 'api');
    } catch (e) {
      expect((e as Error).message).not.toContain('请确认粘贴');
    }
  });

  it('端侧 mathVerifier 能精准识别正确和错误的表达式与导数', () => {
    expect(verifyExpressionEquivalence('(x+1)^2', 'x^2 + 2*x + 1').status).toBe('verified');
    expect(verifyExpressionEquivalence('x^2 + 1', 'x^2 - 1').status).toBe('mismatch');
    expect(verifyDerivative('exp(x) - 2*x - 1', 'exp(x) - 2').status).toBe('verified');
    expect(verifyEquationHint('2 + 3 * 4 = 14').status).toBe('verified');
    expect(verifyEquationHint('2 + 3 = 6').status).toBe('mismatch');
  });

  it('formatErrorMessage 正确兼容纯字符串、Error 与普通对象，且样例含图题均具备矢量图', () => {
    expect(formatErrorMessage('API Key 鉴权失败')).toBe('API Key 鉴权失败');
    expect(formatErrorMessage(new Error('network timeout'))).toBe('network timeout');
    expect(formatErrorMessage({ message: 'HTTP 429' })).toBe('HTTP 429');

    const demo = buildDemoSeedData();
    const withFigureText = demo.questions.filter((q) => q.stemLatex.includes('如图'));
    expect(withFigureText.length).toBeGreaterThan(0);
    for (const q of withFigureText) {
      expect(q.figures.length > 0 || Boolean(q.diagram)).toBe(true);
    }
    expect(demo.questions.find((q) => q.qNum === '17')?.diagram?.kind).toBe('3d');
    expect(demo.questions.find((q) => q.qNum === '20')?.diagram?.kind).toBe('2d');
    expect(demo.questions.find((q) => q.qNum === '21')?.diagram?.kind).toBe('2d');

    // 验证错题自动同步转换为题库项
    const m = buildNewMistakeRecord({
      title: '测试错题',
      rawImageDataUrl: 'data:image/jpeg;base64,abc',
      stemLatex: '求 $\\sin x = 1/2$ 的通解',
      qType: 'fill_blank',
      primaryKpId: 'M04.04',
      secondaryKpIds: [],
      thoughtTags: ['数形结合'],
      difficulty: 3,
      errorCause: 'boundary_omission',
      handwritingDiagnosis: '注意通解周期',
      shanghaiSolutionMd: '解析',
      finalAnswer: '2kπ+π/6 或 2kπ+5π/6',
      verificationStatus: 'verified',
      verificationNote: 'ok',
      diagram: null,
    });
    const bankItem = mistakeToQuestionBankItem(m, 1);
    expect(bankItem.paperId).toBe(AUTO_MISTAKE_PAPER_ID);
    expect(bankItem.primaryKpId).toBe('M04.04');
    expect(bankItem.figures.length).toBe(1);
    expect(bankItem.qNum).toBe('错1');
  });
});

describe('兼容合并同步引擎与知识点分级归类', () => {
  it('mergeSnapshots 支持增量合并、同题干去重与 FSRS 进度取优并保护本机配置', () => {
    const t0 = 1_700_000_000_000;
    const localMistake = buildNewMistakeRecord({
      title: '本地错题1',
      stemLatex: '已知集合 $A = \\{x \\mid x^2 - 1 = 0\\}$，求 $A$。',
      qType: 'fill_blank',
      primaryKpId: 'M01.02',
      secondaryKpIds: [],
      thoughtTags: ['数形结合'],
      difficulty: 2,
      errorCause: 'calc_slip',
      handwritingDiagnosis: '局部诊断',
      shanghaiSolutionMd: '短解析',
      finalAnswer: '\\{-1, 1\\}',
      verificationStatus: 'skipped',
      verificationNote: '',
      diagram: null,
    });
    localMistake.id = 'm_local_1';
    localMistake.fsrs = {
      ...localMistake.fsrs,
      reps: 1,
      stability: 2,
      lastReviewAt: t0,
    };

    const localSnap = {
      settings: {
        ...DEFAULT_APP_SETTINGS,
        ai: { ...DEFAULT_APP_SETTINGS.ai, apiKey: 'AIza_LOCAL_SECRET', proxyUrl: 'http://127.0.0.1:7890' },
      },
      papers: [],
      questions: [],
      mistakes: [localMistake],
      kpStates: {
        'M01.02': { ...createInitialKpState('M01.02', t0), pLearn: 0.45, lastReviewedAt: t0 },
      },
      practiceSets: [],
    };

    // 来自手机端的同题（ID 不同但题干指纹相同，且复习次数更高、解析更长） + 一道新错题
    const incomingSameMistake = {
      ...structuredClone(localMistake),
      id: 'm_phone_dup_1',
      stemLatex: '已知集合 $A=\\{x \\mid x^2-1=0\\}$ ，求$A$ 。',
      shanghaiSolutionMd: '更加详尽的上海高考规范分步解析步骤（一）解方程（二）列举集合',
      verificationStatus: 'verified' as const,
      fsrs: {
        ...localMistake.fsrs,
        reps: 4,
        stability: 11.5,
        lastReviewAt: t0 + 5 * 86400_000,
      },
      mastered: true,
    };
    const incomingNewMistake = buildNewMistakeRecord({
      title: '手机新错题',
      stemLatex: '设函数 $f(x) = e^x - ax$，讨论单调性。',
      qType: 'solution',
      primaryKpId: 'M11.03',
      secondaryKpIds: ['M03.02'],
      thoughtTags: ['分类讨论'],
      difficulty: 4,
      errorCause: 'boundary_omission',
      handwritingDiagnosis: '注意 $a\\le 0$ 分段',
      shanghaiSolutionMd: '分类讨论如下...',
      finalAnswer: '见解析',
      verificationStatus: 'verified',
      verificationNote: 'ok',
      diagram: null,
    });

    const payload = parseIncomingSyncPayload({
      kind: 'mistakes_pack',
      settings: {
        ...DEFAULT_APP_SETTINGS,
        ai: { ...DEFAULT_APP_SETTINGS.ai, apiKey: 'OTHER_KEY', proxyUrl: '' },
      },
      mistakes: [incomingSameMistake, incomingNewMistake],
      kpStates: {
        'M01.02': { ...createInitialKpState('M01.02', t0), pLearn: 0.86, lastReviewedAt: t0 + 5 * 86400_000 },
      },
    });

    const { merged, summary } = mergeSnapshots(localSnap, payload, {
      importSettings: false,
      syncMistakesToBank: true,
    });

    expect(normalizeStemFingerprint(localMistake.stemLatex)).toBe(
      normalizeStemFingerprint(incomingSameMistake.stemLatex),
    );
    expect(summary.addedMistakes).toBe(1);
    expect(summary.updatedMistakes).toBe(1);
    expect(merged.mistakes.length).toBe(2);
    // 保护本机 API Key 与代理
    expect(merged.settings.ai.apiKey).toBe('AIza_LOCAL_SECRET');
    expect(merged.settings.ai.proxyUrl).toBe('http://127.0.0.1:7890');
    // 同题合并取更新的 FSRS 进度与更详细解析
    const mergedDup = merged.mistakes.find((m) => m.id === 'm_local_1');
    expect(mergedDup?.fsrs.reps).toBe(4);
    expect(mergedDup?.mastered).toBe(true);
    expect(mergedDup?.shanghaiSolutionMd).toContain('更加详尽');
    // 自动补齐到「拍照错题自动收录库」
    expect(summary.autoSyncedBankCount).toBe(2);
    expect(merged.papers.some((p) => p.id === AUTO_MISTAKE_PAPER_ID)).toBe(true);
    expect(merged.questions.filter((q) => q.paperId === AUTO_MISTAKE_PAPER_ID).length).toBe(2);
  });

  it('groupMistakesByKnowledgePoint 与 extractStemPreview 正确按模块→知识点归类并清洗摘要', () => {
    const preview = extractStemPreview('已知 $\\frac{x^2}{4} + y^2 = 1$，$AB \\perp AC$。');
    expect(preview).not.toContain('$');
    expect(preview).toContain('⊥');
    expect(preview).toContain('(x^2)/(4)');

    const demo = buildDemoSeedData();
    const { sections, allGroupsByKpId } = groupMistakesByKnowledgePoint(
      demo.mistakes,
      demo.kpStates,
    );
    expect(sections.length).toBeGreaterThan(0);
    for (const m of demo.mistakes) {
      expect(allGroupsByKpId[m.primaryKpId]).toBeDefined();
      expect(allGroupsByKpId[m.primaryKpId].primaryMistakes.some((x) => x.id === m.id)).toBe(true);
    }
  });
});

describe('优先级返回栈与 DeepSeek 服务层默认配置', () => {
  it('registerBackHandler 按优先级降序消费返回手势并支持注销', () => {
    const trace: string[] = [];
    const unregLow = registerBackHandler(20, () => {
      trace.push('tab');
      return true;
    });
    const unregMid = registerBackHandler(70, () => {
      trace.push('detail');
      return true;
    });
    const unregPass = registerBackHandler(100, () => {
      trace.push('modal-skip');
      return false;
    });

    expect(dispatchAppBack()).toBe(true);
    expect(trace).toEqual(['modal-skip', 'detail']);

    unregMid();
    trace.length = 0;
    expect(dispatchAppBack()).toBe(true);
    expect(trace).toEqual(['modal-skip', 'tab']);

    unregPass();
    unregLow();
    expect(dispatchAppBack()).toBe(false);
  });

  it('DEFAULT_APP_SETTINGS 与 getActiveModelLabel 正确支持 DeepSeek V4 配置与旧别名迁移', () => {
    expect(DEFAULT_APP_SETTINGS.ai.deepseekModel).toBe('deepseek-flash');
    expect(DEFAULT_APP_SETTINGS.ai.deepseekThinking).toBe(true);
    expect(DEFAULT_APP_SETTINGS.ai.deepseekBaseUrl).toBe('https://api.deepseek.com');
    expect(normalizeDeepSeekModel('deepseek-chat')).toBe('deepseek-flash');
    expect(normalizeDeepSeekModel('deepseek-reasoner')).toBe('deepseek-flash');
    expect(normalizeDeepSeekModel('deepseek-v4-pro')).toBe('deepseek-v4-pro');
    expect(
      getActiveModelLabel({
        ...DEFAULT_APP_SETTINGS.ai,
        mode: 'deepseek',
        deepseekModel: 'deepseek-flash',
      }),
    ).toBe('DeepSeek Flash');
    expect(
      getActiveModelLabel({
        ...DEFAULT_APP_SETTINGS.ai,
        mode: 'deepseek',
        deepseekModel: 'deepseek-v4-pro',
      }),
    ).toBe('DeepSeek V4 Pro');
    expect(
      getActiveModelLabel({
        ...DEFAULT_APP_SETTINGS.ai,
        mode: 'clipboard',
      }),
    ).toBe('剪贴板模式');
  });
});

describe('3D 透视投影、解析字面换行与 2D 对数渲染校验', () => {
  it('project3DPoint 在默认俯视视角满足近大远小透视规律', () => {
    const yaw = 0.65;
    const pitch = 0.42;
    const maxSpan = 3;

    // 同一水平偏移下，顶面点（dz > 0）距离相机更近，persp 严格大于底面点（dz < 0）
    const topCorner = project3DPoint(0, 0, 1.5, yaw, pitch, maxSpan);
    const bottomCorner = project3DPoint(0, 0, -1.5, yaw, pitch, maxSpan);
    expect(topCorner.depth).toBeLessThan(bottomCorner.depth);
    expect(topCorner.persp).toBeGreaterThan(bottomCorner.persp);

    // 同一平面前侧点（rotY 负）比后侧点（rotY 正）persp 更大
    const frontPt = project3DPoint(1.2, -1.2, 0, yaw, pitch, maxSpan);
    const backPt = project3DPoint(-1.2, 1.2, 0, yaw, pitch, maxSpan);
    expect(frontPt.depth).toBeLessThan(backPt.depth);
    expect(frontPt.persp).toBeGreaterThan(backPt.persp);
  });

  it('normalizeMathMarkdown 清理正文段字面 \\n 并保护数学公式命令及定界符', () => {
    const raw =
      '【审题破题】\\n本题核对 $\\neq 0, \\nabla f, x \\notin A$ 与 \\\\(f(x)\\\\) 成立。\\n\\n### 【规范作答】\\n- 若 $t=-4$';
    const out = normalizeMathMarkdown(raw);
    expect(out).toBe(
      '【审题破题】\n本题核对 $\\neq 0, \\nabla f, x \\notin A$ 与 \\(f(x)\\) 成立。\n\n### 【规范作答】\n- 若 $t=-4$',
    );
  });

  it('normalizePlotExpr 正确转换任意底数对数与常用简写并支持代入求值', () => {
    const expr1 = normalizePlotExpr('log5(1-t)');
    expect(expr1).toBe('(log(1-t)/log(5))');
    expect(Number(evaluate(expr1, { x: -4, t: -4 }))).toBeCloseTo(1, 8);

    const expr2 = normalizePlotExpr('log_2(1-(x-1)) + lg(10*x)');
    expect(expr2).toBe('(log(1-(x-1))/log(2)) + (log(10*x)/log(10))');
    expect(Number(evaluate(expr2, { x: 1, t: 1 }))).toBeCloseTo(1, 8);
  });

  it('getImageUploadLimits 与多图错题持久化保持 API 上限并兼容单图旧数据', () => {
    const dsLimits = getImageUploadLimits({ mode: 'deepseek' });
    expect(dsLimits.maxCount).toBe(600);
    expect(dsLimits.maxTotalBase64Bytes).toBe(44 * 1024 * 1024);

    const gemLimits = getImageUploadLimits({ mode: 'api' });
    expect(gemLimits.maxCount).toBe(3600);
    expect(gemLimits.maxTotalBase64Bytes).toBe(19 * 1024 * 1024);

    const clipLimits = getImageUploadLimits({ mode: 'clipboard' });
    expect(clipLimits.maxCount).toBe(600);

    // 向下兼容旧版单图
    const legacy = buildNewMistakeRecord({
      title: '旧版单图',
      rawImageDataUrl: 'data:image/jpeg;base64,img1',
      stemLatex: '已知 $|x| > 1$',
      qType: 'fill_blank',
      primaryKpId: 'M01.03',
      secondaryKpIds: [],
      thoughtTags: [],
      difficulty: 2,
      errorCause: 'calc_slip',
      handwritingDiagnosis: 'ok',
      shanghaiSolutionMd: 'ok',
      finalAnswer: 'x<-1或x>1',
      verificationStatus: 'skipped',
      verificationNote: '',
      diagram: null,
    });
    expect(getMistakeImages(legacy)).toEqual(['data:image/jpeg;base64,img1']);

    // 多图新记录与合并去重
    const multi = buildNewMistakeRecord({
      title: '新版多图',
      rawImageDataUrls: ['data:image/jpeg;base64,img2', 'data:image/jpeg;base64,img3'],
      stemLatex: '已知 $|x| > 1$',
      qType: 'fill_blank',
      primaryKpId: 'M01.03',
      secondaryKpIds: [],
      thoughtTags: [],
      difficulty: 2,
      errorCause: 'calc_slip',
      handwritingDiagnosis: 'ok',
      shanghaiSolutionMd: '更加详细的解析步骤',
      finalAnswer: 'x<-1或x>1',
      verificationStatus: 'verified',
      verificationNote: '',
      diagram: null,
    });
    expect(multi.rawImageDataUrl).toBe('data:image/jpeg;base64,img2');
    expect(getMistakeImages(multi)).toEqual([
      'data:image/jpeg;base64,img2',
      'data:image/jpeg;base64,img3',
    ]);
    const multiBankItem = mistakeToQuestionBankItem(multi, 2);
    expect(multiBankItem.figures.length).toBe(2);
    expect(multiBankItem.figures[1].caption).toBe('错题原图 2');

    multi.createdAt = legacy.createdAt;
    multi.updatedAt = legacy.updatedAt;
    const { merged } = mergeSnapshots(
      {
        settings: structuredClone(DEFAULT_APP_SETTINGS),
        papers: [],
        questions: [],
        mistakes: [legacy],
        kpStates: {},
        practiceSets: [],
      },
      { mistakes: [multi] },
      { syncMistakesToBank: true },
    );
    expect(merged.mistakes.length).toBe(1);
    expect(getMistakeImages(merged.mistakes[0])).toEqual([
      'data:image/jpeg;base64,img1',
      'data:image/jpeg;base64,img2',
      'data:image/jpeg;base64,img3',
    ]);
  });
});

describe('高精度解析、思考深度钳制与程序验算', () => {
  it('modelSupportsXHigh 与 resolveEffectiveThinkingLevel 正确钳制模型支持的思考深度', () => {
    expect(modelSupportsXHigh('gemini-4-hydrogen')).toBe(true);
    expect(modelSupportsXHigh('gemini-4-neon')).toBe(true);
    expect(modelSupportsXHigh('gemini-3.8-flash')).toBe(false);
    expect(modelSupportsXHigh('gemini-4-carbon')).toBe(false);

    expect(resolveEffectiveThinkingLevel('gemini-4-hydrogen', 'xhigh')).toBe('xhigh');
    expect(resolveEffectiveThinkingLevel('gemini-4-neon', 'xhigh')).toBe('xhigh');
    expect(resolveEffectiveThinkingLevel('gemini-3.8-flash', 'xhigh')).toBe('high');
    expect(resolveEffectiveThinkingLevel('gemini-4-carbon', 'xhigh')).toBe('high');
    expect(resolveEffectiveThinkingLevel('gemini-4-hydrogen', undefined)).toBe('high');
    expect(hasDeepSeekKey({ deepseekApiKey: 'sk-test-123' })).toBe(true);
    expect(hasDeepSeekKey({ deepseekApiKey: '   ' })).toBe(false);
  });

  it('DEFAULT_APP_SETTINGS 默认开启云端 Python 验算与 high 思考深度', () => {
    expect(DEFAULT_APP_SETTINGS.ai.enableCodeExecution).toBe(true);
    expect(DEFAULT_APP_SETTINGS.ai.geminiThinkingLevel).toBe('high');
    expect(DEFAULT_APP_SETTINGS.ai.confirmStemBeforeSolve).toBe(false);
    expect(DEFAULT_APP_SETTINGS.ai.queueHoldMode).toBe(false);
  });

  it('buildMistakeAnalyzePrompt 包含 verification_hint、Python 验算与权威题干锁定指令', () => {
    const basicPrompt = buildMistakeAnalyzePrompt(undefined, 1);
    expect(basicPrompt).toContain('"verification_hint"');

    const pyPrompt = buildMistakeAnalyzePrompt('重点核对绝对值', 2, {
      enableCodeExecution: true,
    });
    expect(pyPrompt).toContain('sympy');
    expect(pyPrompt).toContain('pillow');
    expect(pyPrompt).toContain('"verification_hint"');

    const lockedStem = '已知函数 $f(x) = |x - 2| + x$，求最小值。';
    const lockedPrompt = buildMistakeAnalyzePrompt(undefined, 1, {
      enableCodeExecution: true,
      confirmedStemLatex: lockedStem,
    });
    expect(lockedPrompt).toContain('权威题干');
    expect(lockedPrompt).toContain(lockedStem);
    expect(lockedPrompt).toContain('严禁擅自更改任何数字、符号');
  });

  it('buildMistakeOcrPrompt 要求逐字符核对细小符号并返回 ocr_warnings', () => {
    const ocrPrompt = buildMistakeOcrPrompt('手写略潦草', 2);
    expect(ocrPrompt).toContain('ocr_warnings');
    expect(ocrPrompt).toContain('绝对值竖线');
    expect(ocrPrompt).toContain('2 张关联错题图片');
  });

  it('evaluateCodeLogsStatus 能严格区分有效输出、空日志与 Python 报错', () => {
    expect(evaluateCodeLogsStatus(undefined)).toEqual({
      executed: false,
      passed: false,
      stepCount: 0,
      summary: '',
    });

    const okEval = evaluateCodeLogsStatus([
      { kind: 'code', content: 'import sympy as sp\nprint(sp.diff(sp.sin(x**2), x))' },
      { kind: 'result', content: '2*x*cos(x**2)' },
    ]);
    expect(okEval.executed).toBe(true);
    expect(okEval.passed).toBe(true);
    expect(okEval.stepCount).toBe(2);
    expect(okEval.summary).toContain('2*x*cos(x**2)');

    const errEval = evaluateCodeLogsStatus([
      { kind: 'code', content: '1/0' },
      {
        kind: 'result',
        content: 'Traceback (most recent call last):\nZeroDivisionError: division by zero',
      },
    ]);
    expect(errEval.executed).toBe(true);
    expect(errEval.passed).toBe(false);
    expect(errEval.summary).toContain('Python 验算脚本异常');
  });
});

describe('2D 坐标等比缩放、DeepSeek 四档思考、三级模型目录与解析队列调序', () => {
  it('computeEqualAspectBounds 在 equalAspect=true 下严格保持横纵坐标 1:1 比例', () => {
    const b = computeEqualAspectBounds({
      xRange: [-4, 4],
      yRange: [-2, 2],
      plotW: 520,
      plotH: 300,
      zoom: 1,
      panX: 1,
      panY: -0.5,
      equalAspect: true,
    });
    expect(Math.abs(b.pxPerUnitX - b.pxPerUnitY)).toBeLessThan(1e-6);
    expect((b.xMin + b.xMax) / 2).toBeCloseTo(1, 6);
    expect((b.yMin + b.yMax) / 2).toBeCloseTo(-0.5, 6);

    const bZoom = computeEqualAspectBounds({
      xRange: [-4, 4],
      yRange: [-2, 2],
      plotW: 520,
      plotH: 300,
      zoom: 2,
      panX: 0,
      panY: 0,
      equalAspect: true,
    });
    expect(bZoom.pxPerUnitX).toBeCloseTo(b.pxPerUnitX * 2, 6);
    expect(Math.abs(bZoom.pxPerUnitX - bZoom.pxPerUnitY)).toBeLessThan(1e-6);

    const bStretch = computeEqualAspectBounds({
      xRange: [-4, 4],
      yRange: [-2, 2],
      plotW: 520,
      plotH: 300,
      zoom: 1,
      panX: 0,
      panY: 0,
      equalAspect: false,
    });
    expect(bStretch.pxPerUnitX).toBeCloseTo(520 / 8, 6);
    expect(bStretch.pxPerUnitY).toBeCloseTo(300 / 4, 6);
    expect(bStretch.pxPerUnitX).not.toBeCloseTo(bStretch.pxPerUnitY, 2);
  });

  it('resolveDeepSeekReasoningEffort 支持 4 档思考强度与旧开关兼容', () => {
    expect(resolveDeepSeekReasoningEffort('none')).toBe('none');
    expect(resolveDeepSeekReasoningEffort('low')).toBe('low');
    expect(resolveDeepSeekReasoningEffort('high')).toBe('high');
    expect(resolveDeepSeekReasoningEffort('max')).toBe('max');
    expect(resolveDeepSeekReasoningEffort('disabled')).toBe('none');
    expect(resolveDeepSeekReasoningEffort(undefined, false)).toBe('none');
    expect(resolveDeepSeekReasoningEffort(undefined, true)).toBe('high');
  });

  it('getProviderCatalog 与 buildAgyModelId 正确组织三级联动模型目录与 默认配置', () => {
    expect(DEFAULT_APP_SETTINGS.ai.deepseekReasoningEffort).toBe('high');
    expect(DEFAULT_APP_SETTINGS.ai.lastMistakeSelection).toBeDefined();
    expect(DEFAULT_APP_SETTINGS.ai.lastChatSelection).toBeDefined();

    const chatCat = getProviderCatalog(DEFAULT_APP_SETTINGS.ai, false);
    expect(chatCat.map((p) => p.id)).toEqual(['api', 'deepseek', 'antigravity']);
    const dsEntry = chatCat.find((p) => p.id === 'deepseek');
    expect(dsEntry?.models[0].efforts.map((e) => e.id)).toEqual(['none', 'low', 'high', 'max']);

    const mistakeCat = getProviderCatalog(DEFAULT_APP_SETTINGS.ai, true);
    expect(mistakeCat.map((p) => p.id)).toEqual(['api', 'deepseek', 'antigravity', 'clipboard']);

    expect(buildAgyModelId('gemini-4-hydrogen', 'xhigh')).toBe('gemini-4-hydrogen-xhigh');
    expect(buildAgyModelId('claude-opus-5-5', 'medium')).toBe('claude-opus-5-5-medium');
  });

  it('summarizeQueue、moveQueuedJobByStep 与 reorderQueuedJobs 仅重排 queued 项并保持其它状态稳定', () => {
    const mk = (id: string, status: AnalysisQueueJob['status']): AnalysisQueueJob => ({
      id,
      provider: 'antigravity',
      modelId: 'gemini-4-hydrogen-high',
      modelLabel: 'Gemini 4 Hydrogen',
      effort: 'high',
      effortLabel: 'High',
      status,
      createdAt: 1000,
      stemPreview: `题 ${id}`,
      progressText: '',
      userNote: '',
      enableCodeExecution: false,
      syncToBank: false,
      images: [],
    });

    const jobs: AnalysisQueueJob[] = [
      mk('done1', 'completed'),
      mk('run1', 'running'),
      mk('q1', 'queued'),
      mk('q2', 'queued'),
      mk('q3', 'queued'),
      mk('fail1', 'failed'),
      mk('cancel1', 'cancelled'),
    ];

    const stats = summarizeQueue(jobs);
    expect(stats).toEqual({
      total: 7,
      waitingCount: 0,
      runningCount: 1,
      queuedCount: 3,
      completedCount: 1,
      failedCount: 1,
      cancelledCount: 1,
      activeCount: 4,
    });

    const topQ3 = moveQueuedJobByStep(jobs, 'q3', 'top');
    expect(topQ3.map((j) => j.id)).toEqual(['done1', 'run1', 'q3', 'q1', 'q2', 'fail1', 'cancel1']);

    const downQ3 = moveQueuedJobByStep(topQ3, 'q3', 'down');
    expect(downQ3.map((j) => j.id)).toEqual(['done1', 'run1', 'q1', 'q3', 'q2', 'fail1', 'cancel1']);

    const swapped = reorderQueuedJobs(downQ3, 0, 2);
    expect(swapped.map((j) => j.id)).toEqual(['done1', 'run1', 'q3', 'q2', 'q1', 'fail1', 'cancel1']);
  });

  it('filterVisibleChatSessions 与 groupSessionsByRecency 过滤空对话并按最近时间正确分组', () => {
    const now = new Date(2026, 11, 11, 15, 30, 0).getTime();
    const dayMs = 24 * 60 * 60 * 1000;
    const mkSession = (id: string, title: string, updatedAt: number, msgCount: number): ChatSession => ({
      id,
      title,
      createdAt: updatedAt,
      updatedAt,
      messages: Array.from({ length: msgCount }, (_, i) => ({
        id: `${id}_m${i}`,
        role: i % 2 === 0 ? 'user' : 'assistant',
        text: `内容 ${i}`,
        createdAt: updatedAt + i,
      })),
    });

    const raw: ChatSession[] = [
      mkSession('empty1', '新对话', now, 0),
      mkSession('old', '数列放缩专题', now - 10 * dayMs, 2),
      mkSession('today1', '导数零点压轴', now - 10 * 60 * 1000, 4),
      mkSession('yest', '空间向量建系', now - dayMs, 2),
      mkSession('week', '解析几何离心率', now - 3 * dayMs, 2),
      mkSession('empty2', '新对话', now - 5000, 0),
    ];

    const visible = filterVisibleChatSessions(raw);
    expect(visible.map((s) => s.id)).toEqual(['today1', 'yest', 'week', 'old']);

    const groups = groupSessionsByRecency(visible, now);
    expect(groups.map((g) => g.label)).toEqual(['今天', '昨天', '7 天内', '更早']);
    expect(groups[0].items.map((x) => x.id)).toEqual(['today1']);
    expect(groups[1].items.map((x) => x.id)).toEqual(['yest']);
    expect(groups[2].items.map((x) => x.id)).toEqual(['week']);
    expect(groups[3].items.map((x) => x.id)).toEqual(['old']);
  });
});

describe('桌面端渲染性能核心优化（KaTeX LRU 缓存、2D 预编译求值与试卷分页）', () => {
  it('renderMathMarkdownCached 双层 LRU 缓存命中且输出稳定一致', () => {
    clearMathCaches();
    const sample = '已知函数 $f(x) = \\sin x + x^2$，求导得 $$f\'(x) = \\cos x + 2x$$。';
    const first = renderMathMarkdownCached(sample);
    const stats1 = getMathCacheStats();
    expect(stats1.markdownEntries).toBe(1);
    expect(stats1.latexEntries).toBeGreaterThanOrEqual(2);
    expect(first).toContain('katex');

    const second = renderMathMarkdownCached(sample);
    const stats2 = getMathCacheStats();
    expect(second).toBe(first);
    expect(stats2.markdownEntries).toBe(1);
  });

  it('compilePlotExpr 预编译求值精度与 mathjs.evaluate 完全一致且支持高频批量采样', () => {
    const fn1 = compilePlotExpr('log5(1 - t) + sin(t)');
    const fn2 = compilePlotExpr('x^3 - 3*x + 2');
    expect(fn1).not.toBeNull();
    expect(fn2).not.toBeNull();

    for (const v of [-4, -1.5, 0, 0.5]) {
      expect(fn1!(v)).toBeCloseTo(
        Number(evaluate(normalizePlotExpr('log5(1 - t) + sin(t)'), { t: v, x: v, e: Math.E, pi: Math.PI })),
        9,
      );
      expect(fn2!(v)).toBeCloseTo(v ** 3 - 3 * v + 2, 9);
    }

    // 模拟 35 张 2D 矢量图各采样 241 个点，验证在预编译模式下耗时极低
    const t0 = Date.now();
    let checksum = 0;
    for (let g = 0; g < 35; g++) {
      const f = compilePlotExpr('x^2 - 2*x + sin(x)');
      for (let i = 0; i <= 240; i++) {
        checksum += f!(-5 + i * (10 / 240));
      }
    }
    const elapsedMs = Date.now() - t0;
    expect(Number.isFinite(checksum)).toBe(true);
    expect(elapsedMs).toBeLessThan(1500);
  });

  it('countQuestionsByPaper 与 sliceVisibleQuestions 正确执行 O(Q) 聚合与增量分页切片', () => {
    const qs = Array.from({ length: 231 }, (_, i) => ({
      id: `q_${i + 1}`,
      paperId: `p_${(i % 11) + 1}`,
    }));
    const counts = countQuestionsByPaper(qs);
    expect(Object.keys(counts).length).toBe(11);
    expect(counts.p_1).toBe(21);
    expect(counts.p_11).toBe(21);

    const firstBatch = sliceVisibleQuestions(qs, PAPER_PAGE_BATCH_SIZE);
    expect(firstBatch.visible.length).toBe(PAPER_PAGE_BATCH_SIZE);
    expect(firstBatch.remaining).toBe(231 - PAPER_PAGE_BATCH_SIZE);

    const allBatch = sliceVisibleQuestions(qs, 500);
    expect(allBatch.visible.length).toBe(231);
    expect(allBatch.remaining).toBe(0);
  });
});

describe('双端自动合并同步（SVG 覆盖、FSRS 解耦、删除墓碑传播）', () => {
  it('mergeTwoMistakes 按 updatedAt 覆盖新版 SVG 并独立保留另一端较新的 FSRS 复习进度', () => {
    const t0 = 1_760_000_000_000;
    const base = buildNewMistakeRecord({
      title: '零点压轴',
      stemLatex: '求 $f(x)=x^2-2$ 的零点',
      qType: 'fill_blank',
      primaryKpId: 'M03.07',
      secondaryKpIds: [],
      thoughtTags: ['数形结合'],
      difficulty: 3,
      errorCause: 'boundary_omission',
      handwritingDiagnosis: '旧诊断',
      shanghaiSolutionMd: '旧解析',
      finalAnswer: '\\pm\\sqrt{2}',
      verificationStatus: 'verified',
      verificationNote: '',
      diagram: {
        kind: '2d',
        spec_2d: { xRange: [-2, 2], yRange: [-2, 2], curves: [{ expr: 'x^2-1' }] },
      },
    });
    base.id = 'm_svg_sync';
    base.createdAt = t0;
    base.updatedAt = t0;
    base.fsrs = { ...base.fsrs, lastReviewAt: t0 };

    // 手机端：旧 SVG，但做了更新的 FSRS 复习（t0 + 9000）
    const phoneSide = {
      ...structuredClone(base),
      fsrs: { ...base.fsrs, reps: 3, stability: 9.5, lastReviewAt: t0 + 9000 },
      mastered: true,
    };

    // 电脑端：在 t0 + 5000 修改了新版 SVG，但没做 FSRS 复习
    const desktopSide = {
      ...structuredClone(base),
      updatedAt: t0 + 5000,
      diagram: {
        kind: '2d' as const,
        spec_2d: { xRange: [-4, 4] as [number, number], yRange: [-3, 5] as [number, number], curves: [{ expr: 'x^2-2' }] },
      },
    };

    const mergedOnPhone = mergeTwoMistakes(phoneSide, desktopSide);
    expect(mergedOnPhone.diagram?.kind).toBe('2d');
    if (mergedOnPhone.diagram?.kind === '2d') {
      expect(mergedOnPhone.diagram.spec_2d.curves?.[0]?.expr).toBe('x^2-2');
      expect(mergedOnPhone.diagram.spec_2d.xRange).toEqual([-4, 4]);
    }
    // 手机端 FSRS 进度完整保留
    expect(mergedOnPhone.fsrs.reps).toBe(3);
    expect(mergedOnPhone.mastered).toBe(true);
    expect(mergedOnPhone.updatedAt).toBe(t0 + 5000);

    // 电脑端显式删除 SVG（diagram=null 且 updatedAt 更大）也应覆盖手机旧图
    const desktopRemovedSvg = {
      ...structuredClone(desktopSide),
      updatedAt: t0 + 12000,
      diagram: null,
    };
    const mergedAfterRemove = mergeTwoMistakes(phoneSide, desktopRemovedSvg);
    expect(mergedAfterRemove.diagram).toBeNull();
  });

  it('mergeSnapshots 支持跨端删除墓碑同步删除并清理自动题库衍生题', () => {
    const t0 = 1_760_000_000_000;
    const mKeep = buildNewMistakeRecord({
      title: '保留题',
      stemLatex: '求 $\\sin(\\pi/6)$',
      qType: 'fill_blank',
      primaryKpId: 'M04.01',
      secondaryKpIds: [],
      thoughtTags: [],
      difficulty: 1,
      errorCause: 'calc_slip',
      handwritingDiagnosis: '',
      shanghaiSolutionMd: '1/2',
      finalAnswer: '1/2',
      verificationStatus: 'verified',
      verificationNote: '',
      diagram: null,
    });
    mKeep.id = 'm_keep';
    mKeep.createdAt = t0;
    mKeep.updatedAt = t0;

    const mDel = { ...structuredClone(mKeep), id: 'm_del', stemLatex: '将被同步删掉的题' };

    const localSnap = {
      settings: DEFAULT_APP_SETTINGS,
      papers: [],
      questions: [mistakeToQuestionBankItem(mKeep, 1), mistakeToQuestionBankItem(mDel, 2)],
      mistakes: [mKeep, mDel],
      deletedMistakes: {},
      kpStates: { 'M04.01': createInitialKpState('M04.01', t0) },
      practiceSets: [],
    };

    const incomingPack = parseIncomingSyncPayload({
      kind: 'mistakes_pack',
      mistakes: [mKeep],
      deletedMistakes: { m_del: t0 + 4000 },
      kpStates: {},
    });

    const { merged, summary } = mergeSnapshots(localSnap, incomingPack);
    expect(summary.deletedMistakes).toBe(1);
    expect(merged.mistakes.map((m) => m.id)).toEqual(['m_keep']);
    expect(merged.questions.some((q) => q.id === 'q_from_m_del')).toBe(false);
    expect(merged.deletedMistakes?.m_del).toBe(t0 + 4000);

    // manifest 与 loopback 辅助判断
    const manifest = buildMistakeSyncManifest(merged.mistakes);
    expect(manifest).toHaveLength(1);
    expect(manifest[0].id).toBe('m_keep');
    expect(manifest[0].contentSig).toHaveLength(8);
    expect(isLoopbackBridgeHost('http://127.0.0.1:18765')).toBe(true);
    expect(isLoopbackBridgeHost('http://localhost:18765')).toBe(true);
    expect(isLoopbackBridgeHost('http://192.168.1.12:18765')).toBe(false);
  });
});

describe('2D SVG 奇数坐标轴网格修复与变式改编独立配置校验', () => {
  it('computeAxisGridTicks 在常规等比视窗中完整显示 x=奇数 与偶数全部主刻度与网格线', () => {
    const bounds = computeEqualAspectBounds({
      xRange: [-6, 6],
      yRange: [-4, 4],
      plotW: 404,
      plotH: 214,
      zoom: 1,
      panX: 0,
      panY: 0,
      equalAspect: true,
    });
    const unifiedStep = computeAxisGridStep(bounds.pxPerUnitX, 22);
    expect(unifiedStep).toBe(1);

    const xTicks = computeAxisGridTicks(bounds.xMin, bounds.xMax, bounds.pxPerUnitX, unifiedStep, 22);
    const xValues = xTicks.map((t) => t.value);
    for (const odd of [-7, -5, -3, -1, 1, 3, 5, 7]) {
      expect(xValues).toContain(odd);
    }
    expect(xTicks.every((t) => t.major)).toBe(true);

    // 当大幅缩放到主步长为 2 时，仍应自动补齐 x=奇数 次网格线防止视觉断层
    const zoomedOut = computeEqualAspectBounds({
      xRange: [-12, 12],
      yRange: [-8, 8],
      plotW: 404,
      plotH: 214,
      zoom: 1,
      panX: 0,
      panY: 0,
      equalAspect: true,
    });
    const outStep = computeAxisGridStep(zoomedOut.pxPerUnitX, 22);
    expect(outStep).toBe(2);
    const outTicks = computeAxisGridTicks(
      zoomedOut.xMin,
      zoomedOut.xMax,
      zoomedOut.pxPerUnitX,
      outStep,
      22,
    );
    const oddTick = outTicks.find((t) => t.value === 1);
    const evenTick = outTicks.find((t) => t.value === 2);
    expect(oddTick).toBeDefined();
    expect(oddTick?.major).toBe(false);
    expect(evenTick?.major).toBe(true);
  });

  it('resolveVariantAdaptConfig 支持独立配置多通道模型、思考强度与双重验算开关并兼容旧配置', () => {
    const defCfg = resolveVariantAdaptConfig(DEFAULT_APP_SETTINGS.ai);
    expect(defCfg.provider).toBe('api');
    expect(defCfg.model).toBe('gemini-4-hydrogen');
    expect(defCfg.effort).toBe('high');
    expect(defCfg.enableIndependentVerify).toBe(true);
    expect(defCfg.enableCodeExecution).toBe(true);

    const customDeepSeek = resolveVariantAdaptConfig({
      ...DEFAULT_APP_SETTINGS.ai,
      variantConfig: {
        provider: 'deepseek',
        model: 'deepseek-v4-pro',
        effort: 'max',
        enableIndependentVerify: false,
        enableCodeExecution: false,
      },
    });
    expect(customDeepSeek.provider).toBe('deepseek');
    expect(customDeepSeek.model).toBe('deepseek-v4-pro');
    expect(customDeepSeek.effort).toBe('max');
    expect(customDeepSeek.enableIndependentVerify).toBe(false);

    // 兼容不含 variantConfig 的旧快照：自动回退至最近错题解析选型
    const legacy = resolveVariantAdaptConfig({
      ...DEFAULT_APP_SETTINGS.ai,
      variantConfig: undefined,
      lastMistakeSelection: {
        provider: 'antigravity',
        model: 'claude-sonnet-5-5',
        effort: 'high',
      },
    });
    expect(legacy.provider).toBe('antigravity');
    expect(legacy.model).toBe('claude-sonnet-5-5');
    expect(legacy.effort).toBe('high');
  });

  it('组卷变式队列支持不可变写回单题且保留其余题目，并与错题任务共用调序/统计引擎', () => {
    const seed = buildDemoSeedData();
    const profile = buildScientificProfile(seed.kpStates, seed.mistakes);
    const { items, report } = buildScientificPracticePaper(seed.questions, profile, {
      totalCount: 4,
      includeChallenge: true,
      preferUnpracticed: true,
    });
    const baseSet = {
      id: 'ps_queue_test',
      title: '测试练习卷',
      items,
      report,
      createdAt: 1_760_000_000_000,
    };

    const afterQ1 = applyVariantPayloadToPracticeSet(
      baseSet,
      1,
      {
        variant_stem_latex: '改编后的第1题：$f(x)=x^3-3x$',
        solution_md: '规范解析1',
        final_answer: '2',
      },
      'verified',
      '独立重做答案一致',
    );
    const afterQ3 = applyVariantPayloadToPracticeSet(
      afterQ1,
      3,
      {
        variant_stem_latex: '改编后的第3题：$\\sin x = \\frac{1}{2}$',
        solution_md: '规范解析3',
        final_answer: '$\\frac{\\pi}{6}$',
      },
      'unverified',
      '建议复核',
    );

    expect(afterQ3.items[0].isAiVariant).toBe(true);
    expect(afterQ3.items[0].verifiedStatus).toBe('verified');
    expect(afterQ3.items[0].question.stemLatex).toContain('改编后的第1题');
    expect(afterQ3.items[1].isAiVariant).toBeFalsy();
    expect(afterQ3.items[2].isAiVariant).toBe(true);
    expect(afterQ3.items[2].verifiedStatus).toBe('unverified');
    expect(afterQ3.items[2].question.stemLatex).toContain('改编后的第3题');
    // 原练习卷未被原地污染
    expect(baseSet.items[0].isAiVariant).toBeFalsy();

    const makeVarJob = (id: string, order: number, status: AnalysisQueueJob['status']): AnalysisQueueJob => ({
      id,
      taskKind: 'variant',
      provider: 'antigravity',
      modelId: 'gemini-4-hydrogen',
      modelLabel: 'Gemini 4 Hydrogen',
      effort: 'high',
      effortLabel: 'High',
      status,
      createdAt: 1000 + order,
      stemPreview: `第 ${order} 题`,
      progressText: '',
      userNote: '',
      enableCodeExecution: false,
      syncToBank: false,
      images: [],
      variantMeta: {
        practiceSetId: baseSet.id,
        practiceSetTitle: baseSet.title,
        itemOrder: order,
        originalQuestionId: `q_${order}`,
        kpId: 'M03.02',
        kpName: '函数单调性',
        difficulty: 3,
        errorFocus: '综合巩固',
        originalStemLatex: `原题 ${order}`,
        enableIndependentVerify: true,
      },
    });

    const jobs: AnalysisQueueJob[] = [
      makeVarJob('v1', 1, 'running'),
      makeVarJob('v2', 2, 'queued'),
      makeVarJob('v3', 3, 'queued'),
      makeVarJob('v4', 4, 'queued'),
    ];
    const stats = summarizeQueue(jobs);
    expect(stats.runningCount).toBe(1);
    expect(stats.queuedCount).toBe(3);
    expect(stats.activeCount).toBe(4);

    const topped = moveQueuedJobByStep(jobs, 'v4', 'top');
    expect(topped.map((j) => j.id)).toEqual(['v1', 'v4', 'v2', 'v3']);
  });
});

describe('手机端队列等待模式（waiting 状态计数、调序纯函数与本地持久化）', () => {
  const mkJob = (
    id: string,
    status: AnalysisQueueJob['status'],
    overrides?: Partial<AnalysisQueueJob>,
  ): AnalysisQueueJob => ({
    id,
    provider: 'antigravity',
    modelId: 'gemini-4-hydrogen-high',
    modelLabel: 'Gemini 4 Hydrogen',
    effort: 'high',
    effortLabel: 'High',
    status,
    createdAt: 1000,
    stemPreview: `错题 ${id}`,
    progressText: '',
    userNote: '',
    enableCodeExecution: false,
    syncToBank: false,
    images: [],
    ...overrides,
  });

  it('summarizeQueue 准确统计 waitingCount 且 activeCount 不包含 waiting', () => {
    const jobs: AnalysisQueueJob[] = [
      mkJob('w1', 'waiting'),
      mkJob('w2', 'waiting'),
      mkJob('q1', 'queued'),
      mkJob('r1', 'running'),
      mkJob('c1', 'completed'),
      mkJob('f1', 'failed'),
      mkJob('x1', 'cancelled'),
    ];
    const stats = summarizeQueue(jobs);
    expect(stats).toEqual({
      total: 7,
      waitingCount: 2,
      runningCount: 1,
      queuedCount: 1,
      completedCount: 1,
      failedCount: 1,
      cancelledCount: 1,
      activeCount: 2,
    });
  });

  it('reorderWaitingJobs 与 moveWaitingJobByStep 仅重排 waiting 项而不影响其它状态顺序', () => {
    const jobs: AnalysisQueueJob[] = [
      mkJob('c1', 'completed'),
      mkJob('r1', 'running'),
      mkJob('w1', 'waiting'),
      mkJob('q1', 'queued'),
      mkJob('w2', 'waiting'),
      mkJob('w3', 'waiting'),
      mkJob('q2', 'queued'),
      mkJob('f1', 'failed'),
    ];

    const topped = moveWaitingJobByStep(jobs, 'w3', 'top');
    expect(topped.map((j) => j.id)).toEqual(['c1', 'r1', 'w3', 'q1', 'w1', 'w2', 'q2', 'f1']);

    const movedDown = moveWaitingJobByStep(topped, 'w3', 'down');
    expect(movedDown.map((j) => j.id)).toEqual(['c1', 'r1', 'w1', 'q1', 'w3', 'w2', 'q2', 'f1']);

    const swapped = reorderWaitingJobs(movedDown, 0, 2);
    expect(swapped.map((j) => j.id)).toEqual(['c1', 'r1', 'w3', 'q1', 'w2', 'w1', 'q2', 'f1']);

    const movedUp = moveWaitingJobByStep(swapped, 'w1', 'up');
    expect(movedUp.map((j) => j.id)).toEqual(['c1', 'r1', 'w3', 'q1', 'w1', 'w2', 'q2', 'f1']);
  });

  it('repository.savePendingQueueJobs / loadPendingQueueJobs / deletePendingQueueJob 在回退 localStorage 下可保持顺序、恢复状态与单条删除', async () => {
    const store = new Map<string, string>();
    const memoryStorage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      removeItem: (k: string) => {
        store.delete(k);
      },
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    const prevGlobalLs = (globalThis as { localStorage?: Storage }).localStorage;
    const prevWinLs =
      typeof window !== 'undefined'
        ? (window as { localStorage?: Storage }).localStorage
        : undefined;

    Object.defineProperty(globalThis, 'localStorage', {
      value: memoryStorage,
      configurable: true,
      writable: true,
    });
    if (typeof window !== 'undefined') {
      Object.defineProperty(window, 'localStorage', {
        value: memoryStorage,
        configurable: true,
        writable: true,
      });
    }

    try {
      const mixedJobs: AnalysisQueueJob[] = [
        mkJob('c_done', 'completed'),
        mkJob('w_first', 'waiting', { createdAt: 1001, stemPreview: '第一题' }),
        mkJob('q_active', 'queued'),
        mkJob('w_second', 'waiting', {
          createdAt: 1002,
          stemPreview: '第二题',
          errorMsg: '发送失败（已保留在待发送队列）：网络超时',
        }),
        mkJob('r_running', 'running', {
          createdAt: 1003,
          startedAt: 2000,
          persistedPending: true,
        }),
      ];

      await repository.savePendingQueueJobs(mixedJobs);
      const rawStored = memoryStorage.getItem('mathstudy_pending_queue_v1');
      expect(rawStored).toBeTruthy();

      const loaded = await repository.loadPendingQueueJobs();
      expect(loaded.map((j) => j.id)).toEqual(['w_first', 'w_second', 'r_running']);
      // 加载恢复后统一规范为 waiting，且清空 startedAt
      expect(loaded.every((j) => j.status === 'waiting')).toBe(true);
      expect(loaded[2].startedAt).toBeUndefined();
      expect(loaded[1].errorMsg).toContain('网络超时');

      await repository.deletePendingQueueJob('w_first');
      const afterDelete = await repository.loadPendingQueueJobs();
      expect(afterDelete.map((j) => j.id)).toEqual(['w_second', 'r_running']);

      // 清空剩余暂存项后应清理存储
      await repository.savePendingQueueJobs([mkJob('only_completed', 'completed')]);
      expect(await repository.loadPendingQueueJobs()).toEqual([]);
      expect(memoryStorage.getItem('mathstudy_pending_queue_v1')).toBeNull();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prevGlobalLs,
        configurable: true,
        writable: true,
      });
      if (typeof window !== 'undefined') {
        Object.defineProperty(window, 'localStorage', {
          value: prevWinLs,
          configurable: true,
          writable: true,
        });
      }
    }
  });
});

describe('手机端 Material 3 Expressive 动态色彩与源码规范', () => {
  const luminance = (rgbTriple: string): number => {
    const [r, g, b] = rgbTriple.trim().split(/\s+/).map(Number);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  it('三种动态风格在深浅模式下均生成 5 级亮度严格单调的 surfaceContainer 阶梯且非纯白纯黑', () => {
    const styles: ThemeStyleVariant[] = ['tonal_spot', 'expressive', 'vibrant'];
    for (const style of styles) {
      for (const isDark of [false, true]) {
        const tokens = generateM3ColorTokens('#3B82F6', isDark, style);
        const tiers = [
          tokens.surfaceContainerLowest,
          tokens.surfaceContainerLow,
          tokens.surfaceContainer,
          tokens.surfaceContainerHigh,
          tokens.surfaceContainerHighest,
        ];
        for (const tier of tiers) {
          expect(tier).toMatch(/^\d+\s+\d+\s+\d+$/);
        }
        const lums = tiers.map(luminance);
        for (let i = 0; i < lums.length - 1; i += 1) {
          if (isDark) {
            expect(lums[i]).toBeLessThan(lums[i + 1]);
          } else {
            expect(lums[i]).toBeGreaterThan(lums[i + 1]);
          }
        }
        if (isDark) {
          expect(tokens.surface).not.toBe('0 0 0');
        } else {
          expect(tokens.surface).not.toBe('255 255 255');
        }
      }
    }
  });

  it('normalizeMobileThemePreference 无损迁移桌面旧值并保留有效手机端偏好', () => {
    expect(normalizeMobileThemePreference({ seedId: 'sky', mode: 'amoled' })).toEqual({
      seedId: 'cobalt',
      mode: 'dark',
      style: 'tonal_spot',
      tabAnimation: 'slide',
    });

    expect(
      normalizeMobileThemePreference({
        seedId: 'teal',
        mode: 'light',
        style: 'expressive',
        tabAnimation: 'fade',
      }),
    ).toEqual({
      seedId: 'teal',
      mode: 'light',
      style: 'expressive',
      tabAnimation: 'fade',
    });

    expect(
      normalizeMobileThemePreference({
        seedId: 'emerald',
        mode: 'system',
        style: 'vibrant',
        tabAnimation: 'slide',
      }),
    ).toEqual({
      seedId: 'emerald',
      mode: 'system',
      style: 'vibrant',
      tabAnimation: 'slide',
    });
  });

  it('applyMaterialYouTheme 按 useM3Mobile 正确隔离 m3-mobile 变量与原生系统栏桥接', () => {
    const classSet = new Set<string>();
    const styleMap = new Map<string, string>();
    const systemBarCalls: Array<[boolean, string]> = [];

    const mockRoot = {
      classList: {
        add: (cls: string) => classSet.add(cls),
        remove: (cls: string) => classSet.delete(cls),
        contains: (cls: string) => classSet.has(cls),
        toggle: (cls: string, force?: boolean) => {
          const next = force ?? !classSet.has(cls);
          if (next) classSet.add(cls);
          else classSet.delete(cls);
          return next;
        },
      },
      style: {
        colorScheme: '',
        setProperty: (key: string, val: string) => styleMap.set(key, val),
        removeProperty: (key: string) => styleMap.delete(key),
        getPropertyValue: (key: string) => styleMap.get(key) ?? '',
      },
    };

    const mockDocument = { documentElement: mockRoot };
    const mockWindow = {
      matchMedia: () => ({ matches: false }),
      MathStudySystemBars: {
        setSystemBars: (isLight: boolean, bgHex: string) => {
          systemBarCalls.push([isLight, bgHex]);
        },
      },
    };

    const prevDocument = (globalThis as { document?: unknown }).document;
    const prevWindow = (globalThis as { window?: unknown }).window;
    Object.defineProperty(globalThis, 'document', {
      value: mockDocument,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: mockWindow,
      configurable: true,
      writable: true,
    });

    try {
      applyMaterialYouTheme(
        { seedId: 'cobalt', mode: 'dark', style: 'expressive' },
        { useM3Mobile: true },
      );
      expect(mockRoot.classList.contains('m3-mobile')).toBe(true);
      expect(mockRoot.classList.contains('dark')).toBe(true);
      expect(mockRoot.style.colorScheme).toBe('dark');
      expect(mockRoot.style.getPropertyValue('--md-surface-container-highest')).toMatch(
        /^\d+\s+\d+\s+\d+$/,
      );
      expect(mockRoot.style.getPropertyValue('--sem-sage-bg')).toMatch(/^\d+\s+\d+\s+\d+$/);
      expect(systemBarCalls).toHaveLength(1);
      expect(systemBarCalls[0][0]).toBe(false);
      expect(systemBarCalls[0][1]).toMatch(/^#[0-9a-f]{6}$/i);

      systemBarCalls.length = 0;
      applyMaterialYouTheme({ seedId: 'sky', mode: 'amoled' }, { useM3Mobile: false });
      expect(mockRoot.classList.contains('m3-mobile')).toBe(false);
      expect(mockRoot.classList.contains('dark')).toBe(true);
      expect(mockRoot.style.colorScheme).toBe('dark');
      expect(mockRoot.style.getPropertyValue('--md-surface')).toBe('0 0 0');
      expect(mockRoot.style.getPropertyValue('--md-primary')).toBe('56 189 248');
      expect(mockRoot.style.getPropertyValue('--sem-sage-bg')).toBe('');
      expect(systemBarCalls).toHaveLength(0);
    } finally {
      Object.defineProperty(globalThis, 'document', {
        value: prevDocument,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('src/ 生产源码零 divide-outlineVariant 且零非 5 倍数 Tailwind 颜色透明度后缀', async () => {
    const fsSpec = 'node:' + 'fs';
    const pathSpec = 'node:' + 'path';
    const urlSpec = 'node:' + 'url';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as {
      readdirSync: (
        dir: string,
        opts: { withFileTypes: true },
      ) => Array<{ name: string; isDirectory: () => boolean }>;
      readFileSync: (file: string, enc: string) => string;
    };
    const path = (await import(/* @vite-ignore */ pathSpec)) as {
      join: (...parts: string[]) => string;
    };
    const url = (await import(/* @vite-ignore */ urlSpec)) as {
      fileURLToPath: (u: URL) => string;
    };

    const srcDir = url.fileURLToPath(new URL('..', import.meta.url));
    const testsDir = path.join(srcDir, 'tests');
    const files: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (full === testsDir) continue;
          walk(full);
        } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
          files.push(full);
        }
      }
    };
    walk(srcDir);
    expect(files.length).toBeGreaterThan(0);

    const divideViolations: string[] = [];
    const opacityViolations: string[] = [];
    const colorOpacityRe =
      /\b(?:bg|text|border|divide|ring|from|to|via)-(?:(?:on)?(?:primary|secondary|tertiary|surface|outline|error)|black|white|slate|sky|emerald|amber|rose|indigo|violet|teal|cyan|gray|zinc|neutral|stone|red|green|blue|yellow|orange|purple|pink)[a-zA-Z0-9_-]*\/(\d+)(?!\d)/gi;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes('divide-outlineVariant')) {
        divideViolations.push(file);
      }
      for (const m of content.matchAll(colorOpacityRe)) {
        const alpha = Number(m[1]);
        if (alpha % 5 !== 0) {
          opacityViolations.push(`${file}: ${m[0]}`);
        }
      }
    }

    expect(divideViolations).toEqual([]);
    expect(opacityViolations).toEqual([]);
  });

  it('PrismTabViewport 移动端 slide 使用 1:1 水平平移且 M3TopAppBar 保持恒定 64px 高度', async () => {
    const fsSpec = 'node:' + 'fs';
    const pathSpec = 'node:' + 'path';
    const urlSpec = 'node:' + 'url';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (file: string, enc: string) => string;
    };
    const path = (await import(/* @vite-ignore */ pathSpec)) as {
      join: (...parts: string[]) => string;
    };
    const url = (await import(/* @vite-ignore */ urlSpec)) as {
      fileURLToPath: (u: URL) => string;
    };

    const srcDir = url.fileURLToPath(new URL('..', import.meta.url));
    const prismSrc = fs.readFileSync(path.join(srcDir, 'components', 'PrismUI.tsx'), 'utf8');

    expect(prismSrc).toContain('translate3d(${-dir * 100}%, 0, 0)');
    expect(prismSrc).toContain('translate3d(${dir * 100}%, 0, 0)');
    expect(prismSrc).not.toContain('-dir * 30');
    expect(prismSrc).toContain('h-16 min-h-[64px] items-center');
  });

  it('App.tsx 与 ChatPage.tsx 默认显示主导航栏、折叠对话框并保留错题带入展开逻辑', async () => {
    const fsSpec = 'node:' + 'fs';
    const pathSpec = 'node:' + 'path';
    const urlSpec = 'node:' + 'url';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (file: string, enc: string) => string;
    };
    const path = (await import(/* @vite-ignore */ pathSpec)) as {
      join: (...parts: string[]) => string;
    };
    const url = (await import(/* @vite-ignore */ urlSpec)) as {
      fileURLToPath: (u: URL) => string;
    };

    const srcDir = url.fileURLToPath(new URL('..', import.meta.url));
    const appSrc = fs.readFileSync(path.join(srcDir, 'App.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.join(srcDir, 'pages', 'ChatPage.tsx'), 'utf8');

    expect(appSrc).toContain('useState(true)');
    expect(appSrc).toMatch(
      /const \[chatMobileNavVisible, setChatMobileNavVisible\] = useState\(true\);/,
    );
    expect(appSrc).toContain('openChatComposerOnEnterRef');
    expect(chatSrc).toContain('mobileNavVisible = true');
  });

  it('移动端对话板块提供常驻拍照与相册双输入并通过 M3ModalBottomSheet 选择', async () => {
    const fsSpec = 'node:' + 'fs';
    const pathSpec = 'node:' + 'path';
    const urlSpec = 'node:' + 'url';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (file: string, enc: string) => string;
    };
    const path = (await import(/* @vite-ignore */ pathSpec)) as {
      join: (...parts: string[]) => string;
    };
    const url = (await import(/* @vite-ignore */ urlSpec)) as {
      fileURLToPath: (u: URL) => string;
    };

    const srcDir = url.fileURLToPath(new URL('..', import.meta.url));
    const appSrc = fs.readFileSync(path.join(srcDir, 'App.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.join(srcDir, 'pages', 'ChatPage.tsx'), 'utf8');

    expect(appSrc).toContain('isMobileApp={isAndroid}');
    expect(chatSrc).toContain('capture="environment"');
    expect(chatSrc).toContain('M3ModalBottomSheet');
    expect(chatSrc).toContain('拍照上传');
    expect(chatSrc).toContain('相册选图');
    expect(chatSrc).toContain('id={cameraInputId}');
    expect(chatSrc).toContain('id={galleryInputId}');
  });
});
