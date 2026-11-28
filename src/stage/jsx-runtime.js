/**
 * 宿主只提供 react 和 react-dom 两个模块，没有 react/jsx-runtime。
 * 这里把自动 JSX 的两个入口转回 React.createElement，构建时用 alias 指过来。
 *
 * 自己拼出来的元素按静态子节点对待（和 React 自己的开发版 jsx-runtime 一样打上 validated），
 * 否则每个「两个以上固定子节点」的标签都会在控制台报一次 key 缺失，全是假警报。
 */
import React from 'react'

const markStatic = (element) => {
  const store = element?._store
  if (store && !store.validated) {
    try { store.validated = 1 } catch {}
  }
  return element
}

const element = (type, props, key) => {
  const config = key === undefined ? props : { ...(props || {}), key }
  return markStatic(React.createElement(type, config))
}

export const jsx = element
export const jsxs = element
export const jsxDEV = element
export const Fragment = React.Fragment
export default { jsx: element, jsxs: element, jsxDEV: element, Fragment: React.Fragment }
