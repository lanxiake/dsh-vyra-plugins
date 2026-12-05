/**
 * Route a click on a binary file inside the conversation's changed-files card
 * to this panel's own preview instead of the text comparison tab.
 *
 * The card belongs to the deliverables plugin, which opens its per-turn review
 * on any row it renders. A comparison has nothing to show for an image, a
 * video or a sound — the review states that the file is binary — so for those
 * extensions the click becomes "preview it here", which is the same overlay the
 * panel's own grid opens.
 *
 * The interception uses only durable hooks the card publishes, never its CSS
 * module class names: the card element carries `data-changed-files`, each
 * clickable row names its path through `aria-describedby` → a hidden span, and
 * this listener runs in the capture phase so the card's own handler never
 * fires. Modifier clicks keep the card's bulk behaviour.
 */
import { extensionOf, kindOfExtension } from './helpers.js'

/** Media extensions this panel can actually render in its overlay. */
function isPreviewable(path) {
  return kindOfExtension(extensionOf(path)) !== undefined
}

/**
 * The absolute file path one changed-file row or single-file header names.
 * @param {Element} target - the clicked element.
 * @returns {string | undefined} its path, when the card published one.
 */
export function changedFilePathOf(target) {
  if (typeof target?.closest !== 'function') return undefined
  if (target.closest('[data-changed-files]') === null) return undefined
  const button = target.closest('button')
  if (button === null) return undefined
  const describedBy = button.getAttribute('aria-describedby')
  if (describedBy === null || describedBy === '') return undefined
  const label = target.ownerDocument?.getElementById?.(describedBy)
  const path = typeof label?.textContent === 'string' ? label.textContent.trim() : ''
  return path === '' ? undefined : path
}

/**
 * Whether the right Sidebar has a mounted Session surface to open into.
 * @param {object} sidebar - the `sidebarRight` service.
 * @returns {boolean} true when an open would land somewhere visible.
 */
function sidebarIsMounted(sidebar) {
  try {
    const mounted = sidebar?.mounted?.getSnapshot?.()
    return mounted !== undefined && mounted !== null && mounted !== ''
  } catch {
    return false
  }
}

/**
 * Install the changed-files card interception.
 * @param {object} args - inputs.
 * @param {object} args.sidebar - the `sidebarRight` service.
 * @param {string} args.libraryKind - the panel's page kind.
 * @param {Document} [args.document] - the document to listen on.
 * @returns {() => void} disposer.
 */
export function installChangedFilePreview({ sidebar, libraryKind, document: doc = globalThis.document }) {
  if (typeof doc?.addEventListener !== 'function') return () => {}
  const onClick = event => {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const path = changedFilePathOf(event.target)
    if (path === undefined || !isPreviewable(path)) return
    // Without a mounted Sidebar there is nowhere to preview; leave the card's
    // own review open instead of swallowing the click.
    if (!sidebarIsMounted(sidebar)) return
    event.preventDefault()
    event.stopPropagation()
    try {
      sidebar.openTab(libraryKind, { params: { file: path } })
    } catch {
      // The reveal raced a Session switch: the card's review is still reachable.
    }
  }
  doc.addEventListener('click', onClick, true)
  return () => doc.removeEventListener('click', onClick, true)
}
