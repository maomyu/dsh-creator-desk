import React from 'react'

/* ══════════════════════════════════════════════════════════════════════
   工作台画布的护栏
   ──────────────────────────────────────────────────────────────────────
   画布上任何一块组件抛异常，都只坏这一块，不连累整个工作台：
   出错时留下原因和「重试」，对话、顶栏、其他页面照常。
   （DSH 会把抛异常的那个 slot 整段摘掉，看起来就像工作台闪退了。）
   ══════════════════════════════════════════════════════════════════════ */

export class Boundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    try { console.error('[自媒体工作台]', error, info?.componentStack || '') } catch {}
  }

  reset = () => this.setState({ error: null })

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <section
        role="alert"
        data-testid="desk-crashed"
        style={{
          margin: 16, padding: '14px 16px', border: '1px solid var(--dsh-color-line, #e5e0d8)',
          borderRadius: 10, background: 'var(--dsh-color-surface, #fff)', color: 'var(--dsh-color-ink, #2b2a27)',
          fontSize: 12.5, lineHeight: 1.7,
        }}
      >
        <p style={{ margin: 0, fontWeight: 600 }}>这一块出错了，工作台的其他部分还在。</p>
        <p style={{ margin: '4px 0 10px', opacity: 0.75, wordBreak: 'break-word' }}>{String(error?.message || error)}</p>
        <button type="button" onClick={this.reset}
          style={{ padding: '4px 12px', borderRadius: 8, border: '1px solid currentColor', background: 'transparent', cursor: 'pointer', fontSize: 12 }}>
          重试
        </button>
      </section>
    )
  }
}

export default Boundary
