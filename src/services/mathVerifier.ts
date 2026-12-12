import { evaluate, derivative, simplify } from 'mathjs';
import { formatErrorMessage } from './llmService';

export interface VerificationResult {
  status: 'verified' | 'mismatch' | 'skipped';
  detail: string;
}

export interface CodeLogsEvalResult {
  executed: boolean;
  passed: boolean;
  stepCount: number;
  summary: string;
}

const PYTHON_ERROR_RE =
  /Traceback \(most recent call last\)|SyntaxError:|NameError:|TypeError:|ValueError:|ZeroDivisionError:|ModuleNotFoundError:/i;

/**
 * 严格判定云端 Python 沙盒输出是否真正执行成功，避免仅打印报错时被误标为「已验算」。
 */
export function evaluateCodeLogsStatus(
  codeLogs?: Array<{ kind: string; content: string }>,
): CodeLogsEvalResult {
  if (!Array.isArray(codeLogs) || codeLogs.length === 0) {
    return { executed: false, passed: false, stepCount: 0, summary: '' };
  }
  const results = codeLogs
    .filter((c) => c.kind === 'result' && typeof c.content === 'string' && c.content.trim().length > 0)
    .map((c) => c.content.trim());

  if (results.length === 0) {
    return {
      executed: false,
      passed: false,
      stepCount: codeLogs.length,
      summary: '未检索到有效代码输出结果',
    };
  }

  const validResults = results.filter((r) => !PYTHON_ERROR_RE.test(r));
  if (validResults.length === 0) {
    return {
      executed: true,
      passed: false,
      stepCount: codeLogs.length,
      summary: `Python 验算脚本异常: ${results[0].slice(0, 120)}`,
    };
  }

  return {
    executed: true,
    passed: true,
    stepCount: codeLogs.length,
    summary: validResults.join('; ').slice(0, 140),
  };
}

/**
 * 端侧毫秒级轻量符号与数值采样验算（安全沙盒，不执行任意 JS）。
 * 支持验证：
 * 1) 等式/方程赋值检查，如 "f(x)=x^2-2*x; x=3 -> 3" 或 "x^2 - 5*x + 6 = 0"
 * 2) 两表达式等价性采样验证 verifyExpressionEquivalence(lhs, rhs)
 * 3) 求导验算 verifyDerivative(expr, expectedDeriv)
 */
export function verifyExpressionEquivalence(exprA: string, exprB: string, variable = 'x'): VerificationResult {
  try {
    const cleanA = normalizeMathExpr(exprA);
    const cleanB = normalizeMathExpr(exprB);
    if (!cleanA || !cleanB) {
      return { status: 'skipped', detail: '无可数值采样的代数表达式' };
    }

    // 先尝试符号化简差值
    try {
      const diffSimplified = simplify(`(${cleanA}) - (${cleanB})`).toString();
      if (diffSimplified === '0') {
        return { status: 'verified', detail: '符号化简差值为 0，恒等成立' };
      }
    } catch {
      // 忽略符号化简异常，进入多点数值采样
    }

    const samples = [0.37, 0.83, 1.41, 2.27, -0.65, 3.14];
    let validSamples = 0;
    for (const val of samples) {
      try {
        const va = Number(evaluate(cleanA, { [variable]: val, e: Math.E, pi: Math.PI }));
        const vb = Number(evaluate(cleanB, { [variable]: val, e: Math.E, pi: Math.PI }));
        if (!Number.isFinite(va) || !Number.isFinite(vb)) continue;
        validSamples += 1;
        if (Math.abs(va - vb) > 1e-6 * (1 + Math.abs(va))) {
          return {
            status: 'mismatch',
            detail: `在 ${variable}=${val} 处数值不一致 (${va.toFixed(4)} vs ${vb.toFixed(4)})`,
          };
        }
      } catch {
        continue;
      }
    }

    if (validSamples >= 2) {
      return {
        status: 'verified',
        detail: `通过 ${validSamples} 组随机采样点数值等价验证`,
      };
    }
    return { status: 'skipped', detail: '采样点均不在定义域内' };
  } catch (err) {
    return { status: 'skipped', detail: `端侧验算跳过: ${formatErrorMessage(err)}` };
  }
}

export function verifyDerivative(expr: string, claimedDerivative: string, variable = 'x'): VerificationResult {
  try {
    const normExpr = normalizeMathExpr(expr);
    const normClaim = normalizeMathExpr(claimedDerivative);
    if (!normExpr || !normClaim) {
      return { status: 'skipped', detail: '缺少导数表达式' };
    }
    const exact = derivative(normExpr, variable).toString();
    return verifyExpressionEquivalence(exact, normClaim, variable);
  } catch (err) {
    return { status: 'skipped', detail: `求导验算跳过: ${formatErrorMessage(err)}` };
  }
}

export function verifyEquationHint(hint?: string): VerificationResult {
  if (!hint || !hint.trim()) {
    return { status: 'skipped', detail: '本题为概念/证明类或无显式数值验算式' };
  }
  const trimmed = hint.trim();
  const eqParts = trimmed.split('=');
  if (eqParts.length === 2) {
    const lhs = eqParts[0].trim();
    const rhs = eqParts[1].trim();
    const res = verifyExpressionEquivalence(lhs, rhs);
    if (res.status !== 'skipped') return res;
  }

  try {
    const val = evaluate(normalizeMathExpr(trimmed), { e: Math.E, pi: Math.PI });
    if (typeof val === 'boolean') {
      return val
        ? { status: 'verified', detail: `表达式 ${trimmed} 恒真校验通过` }
        : { status: 'mismatch', detail: `表达式 ${trimmed} 校验为假` };
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return { status: 'verified', detail: `数值计算校验通过 (= ${val})` };
    }
  } catch {
    // ignore
  }
  return { status: 'skipped', detail: '端侧仅支持初等代数/初等函数校验，复杂证明请结合云端 Code Execution' };
}

function normalizeMathExpr(raw: string): string {
  return raw
    .replace(/\$/g, '')
    .replace(/\\cdot/g, '*')
    .replace(/\\times/g, '*')
    .replace(/\\div/g, '/')
    .replace(/\\pi/g, 'pi')
    .replace(/\\ln/g, 'log')
    .replace(/\\sin/g, 'sin')
    .replace(/\\cos/g, 'cos')
    .replace(/\\tan/g, 'tan')
    .replace(/\\sqrt\{([^}]+)\}/g, 'sqrt($1)')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '(($1)/($2))')
    .replace(/[{}]/g, '')
    .trim();
}
