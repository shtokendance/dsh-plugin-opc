import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  ANALYSIS_MAX_TIMEOUT_MS,
  ANALYSIS_PROGRESS_EXTENSION_MS,
  ANALYSIS_SOFT_NUDGE_MS,
  ANALYSIS_SOFT_NUDGE_STEPS,
  ANALYSIS_TIMEOUT_MS,
  ANALYSIS_URGENT_NUDGE_MS,
  ANALYSIS_URGENT_NUDGE_STEPS,
  AnalysisBudget,
} from '../src/host/analysis-budget.ts'

test('AnalysisBudget triggers soft and urgent convergence nudges at step and time thresholds', () => {
  const start = 1_000_000
  const budget = new AnalysisBudget({ startedAt: start })

  assert.equal(budget.initialTimeoutMs(), ANALYSIS_TIMEOUT_MS)
  assert.equal(budget.deadlineAt, start + ANALYSIS_TIMEOUT_MS)

  for (let i = 1; i < ANALYSIS_SOFT_NUDGE_STEPS; i++) {
    assert.equal(budget.onStep(start + i * 1000), undefined)
  }

  const soft = budget.onStep(start + ANALYSIS_SOFT_NUDGE_STEPS * 1000)
  assert.ok(soft)
  assert.equal(soft.level, 'soft')
  assert.match(soft.message, /opc_delivery_draft/)
  assert.equal(budget.onStep(start + (ANALYSIS_SOFT_NUDGE_STEPS + 1) * 1000), undefined)

  const urgent = budget.onStep(start + ANALYSIS_URGENT_NUDGE_MS)
  assert.ok(urgent)
  assert.equal(urgent.level, 'urgent')
  assert.match(urgent.message, /opc_delivery_submit_draft/)
  assert.equal(budget.onStep(start + ANALYSIS_URGENT_NUDGE_MS + 1000), undefined)
})

test('AnalysisBudget triggers soft nudge by elapsed time and suppresses nudges after draft or submit', () => {
  const start = 2_000_000
  const byTime = new AnalysisBudget({ startedAt: start })
  const soft = byTime.onStep(start + ANALYSIS_SOFT_NUDGE_MS)
  assert.equal(soft?.level, 'soft')

  const withDraft = new AnalysisBudget({ startedAt: start })
  withDraft.markDraftSaved()
  assert.equal(withDraft.onStep(start + ANALYSIS_SOFT_NUDGE_MS), undefined)
  for (let i = 0; i < ANALYSIS_URGENT_NUDGE_STEPS; i++) {
    const res = withDraft.onStep(start + 1000)
    if (i === ANALYSIS_URGENT_NUDGE_STEPS - 2) {
      assert.equal(res?.level, 'urgent')
    }
  }

  const submitted = new AnalysisBudget({ startedAt: start })
  submitted.markSubmitted()
  assert.equal(submitted.onStep(start + ANALYSIS_URGENT_NUDGE_MS + 60_000), undefined)

  const assessment = new AnalysisBudget({ startedAt: start, assessment: true })
  assert.equal(assessment.onStep(start + ANALYSIS_URGENT_NUDGE_MS + 60_000), undefined)
})

test('AnalysisBudget extends deadline on valid progress up to hard ceiling without shrinking', () => {
  const start = 3_000_000
  const budget = new AnalysisBudget({ startedAt: start })

  const earlyExt = budget.extendOnProgress(start + 2 * 60_000)
  assert.equal(earlyExt, undefined)
  assert.equal(budget.deadlineAt, start + ANALYSIS_TIMEOUT_MS)

  const t1 = start + 12 * 60_000
  const ext1 = budget.extendOnProgress(t1)
  assert.equal(ext1, ANALYSIS_PROGRESS_EXTENSION_MS)
  assert.equal(budget.deadlineAt, t1 + ANALYSIS_PROGRESS_EXTENSION_MS)

  const t2 = start + 25 * 60_000
  const ext2 = budget.extendOnProgress(t2)
  assert.equal(budget.deadlineAt, start + ANALYSIS_MAX_TIMEOUT_MS)
  assert.equal(ext2, start + ANALYSIS_MAX_TIMEOUT_MS - t2)

  const t3 = start + ANALYSIS_MAX_TIMEOUT_MS + 1000
  assert.equal(budget.extendOnProgress(t3), undefined)
})

test('SKILL.md and UPDATE.md discourage repeated code-runner scans and require early draft staging', () => {
  const skill = readFileSync(fileURLToPath(new URL('../runtime/app_delivery/SKILL.md', import.meta.url)), 'utf8')
  const update = readFileSync(fileURLToPath(new URL('../runtime/app_delivery/UPDATE.md', import.meta.url)), 'utf8')
  for (const doc of [skill, update]) {
    assert.match(doc, /opc_delivery_draft/)
    assert.match(doc, /脚本|代码执行/)
  }
})
