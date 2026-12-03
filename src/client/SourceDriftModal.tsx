import React, { useEffect } from 'react'
import type { SourceDriftReport } from './api.ts'
import { AppIcon } from './AppIcon.tsx'

export interface SourceDriftModalProps {
  open: boolean
  drift: SourceDriftReport | null
  busy: boolean
  error?: string
  onCancel: () => void
  onConfirm: (strategy: 'refresh' | 'snapshot_only') => void
}

export function SourceDriftModal({
  open,
  drift,
  busy,
  error,
  onCancel,
  onConfirm,
}: SourceDriftModalProps) {
  useEffect(() => {
    if (!open || busy) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onCancel])

  if (!open || !drift) return null

  const isMissing = drift.status === 'missing'
  const items = [
    ...drift.modified.map(path => ({ kind: '修改', color: '#b45309', bg: '#fef3c7', path })),
    ...drift.added.map(path => ({ kind: '新增', color: '#15803d', bg: '#dcfce7', path })),
    ...drift.removed.map(path => ({ kind: '删除', color: '#b91c1c', bg: '#fee2e2', path })),
  ]
  const visibleItems = items.slice(0, 8)
  const remaining = items.length - visibleItems.length

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 23, 42, 0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      role="dialog"
      aria-modal="true"
      aria-label={isMissing ? '原源码目录已不存在' : '检测到本机源码已变更'}
      onClick={event => {
        if (!busy && event.target === event.currentTarget) onCancel()
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 560,
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 12,
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
          overflow: 'hidden',
          color: '#0f172a',
        }}
      >
        <div
          style={{
            padding: '16px 20px 14px',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 9,
              background: isMissing ? '#fef2f2' : '#fffbeb',
              color: isMissing ? '#dc2626' : '#d97706',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <AppIcon name="warning" size={17} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 style={{ margin: '0 0 3px', fontSize: 15, fontWeight: 600, color: '#0f172a' }}>
              {isMissing ? '原源码目录已不存在，仅可基于快照继续' : `检测到本机源码已变更（${drift.totalChanges} 处）`}
            </h3>
            <p style={{ margin: 0, fontSize: 12.5, color: '#64748b', lineHeight: 1.5 }}>
              {isMissing
                ? '原项目目录已删除或移动。仍可基于当前任务内保存的干净快照排查并重新打包，但不会写回本机。'
                : '自上次生成干净副本后，本机源码目录已发生变化。请选择基于最新本机源码同步后修复，或仅基于上次快照排查。'}
            </p>
          </div>
        </div>

        <div
          style={{
            padding: '16px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            overflowY: 'auto',
          }}
        >
          {drift.sourceRoot && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '9px 12px',
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: 8,
                fontSize: 12,
              }}
            >
              <span style={{ color: '#64748b', flexShrink: 0 }}>本机目录：</span>
              <span className="oa-mono" style={{ color: '#0f172a', fontWeight: 500, wordBreak: 'break-all' }}>
                {drift.sourceRoot}
              </span>
            </div>
          )}

          {!isMissing && visibleItems.length > 0 && (
            <div
              style={{
                border: '1px solid #e2e8f0',
                borderRadius: 8,
                overflow: 'hidden',
              }}
            >
              {visibleItems.map((item, idx) => (
                <div
                  key={`${item.kind}:${item.path}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '7px 12px',
                    fontSize: 12,
                    borderTop: idx > 0 ? '1px solid #f1f5f9' : undefined,
                  }}
                >
                  <span
                    style={{
                      padding: '1px 6px',
                      borderRadius: 4,
                      fontSize: 11,
                      fontWeight: 600,
                      color: item.color,
                      background: item.bg,
                      flexShrink: 0,
                    }}
                  >
                    {item.kind}
                  </span>
                  <span className="oa-mono" style={{ color: '#334155', wordBreak: 'break-all' }}>
                    {item.path}
                  </span>
                </div>
              ))}
              {remaining > 0 && (
                <div style={{ padding: '7px 12px', fontSize: 12, color: '#64748b', borderTop: '1px solid #f1f5f9', background: '#f8fafc' }}>
                  另有 {remaining} 个文件发生变更
                </div>
              )}
            </div>
          )}

          {error && (
            <div style={{ padding: '8px 12px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: 12 }}>
              {error}
            </div>
          )}
        </div>

        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            gap: 8,
            background: '#f8fafc',
          }}
        >
          <button type="button" className="oa-btn oa-btn-sm" disabled={busy} onClick={onCancel}>
            取消
          </button>
          {!isMissing && (
            <button type="button" className="oa-btn oa-btn-sm" disabled={busy} onClick={() => onConfirm('snapshot_only')}>
              仅基于上次快照排查（不写回本机）
            </button>
          )}
          <button
            type="button"
            className="oa-btn oa-btn-sm oa-btn-primary"
            disabled={busy}
            onClick={() => onConfirm(isMissing ? 'snapshot_only' : 'refresh')}
          >
            {isMissing ? '基于已保存快照继续修复（不写回本机）' : '同步本机最新源码并继续修复'}
          </button>
        </div>
      </div>
    </div>
  )
}
