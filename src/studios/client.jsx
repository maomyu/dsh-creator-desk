import {apply as installVoice} from './voice/src/client.jsx'
import {apply as installVideo} from './video/src/client.jsx'
import {apply as installImage} from './image/src/client.jsx'
import {SERVICE as videoService} from './video/src/typert.js'
import {SERVICE as imageService} from './image/src/typert.js'
import css from './studio.css'

/** The root plugin owns the RPC descriptors. Each inner client owns its slot, watchers and styles. */
export async function applyStudioClients(ctx) {
  const scopes = []
  async function dispose() {
    for (const scope of scopes.splice(0).reverse()) await scope.dispose?.()
  }
  try {
    for (const [needs, apply] of [[['slots'], installVoice], [['remote.' + videoService], installVideo], [['remote.' + imageService], installImage]]) {
      const scope = ctx.inject(needs, apply)
      scopes.push(scope)
      await scope
    }
    if (typeof __DSH_IMAGE_STYLE__ !== 'string') {
      const styles = ctx.inject(['slots'], scope => {
        const style = document.createElement('style')
        style.textContent = css
        document.head.append(style)
        scope.effect(() => () => style.remove())
      })
      scopes.push(styles)
      await styles
    }
  } catch (error) {
    await dispose()
    throw error
  }
  return dispose
}
