/** Add local and remote data, or reopen a recent source. */
import { GlyphIcon } from './icons.js'
import { recentUrlLabel } from './recent-urls.js'

export function dataMenuItems({
  h,
  MenuItem,
  t,
  recentDirs,
  recentUrls,
  closeMenu,
  onAddLayer,
  onImportVector,
  onOpenLocal,
  onOpenRecentDirectory,
  onOpenRecentUrl,
  onToggleUrlBar,
}) {
  const run = (action) => () => {
    if (typeof closeMenu === 'function') closeMenu()
    action()
  }
  const icon = (name) => h(GlyphIcon, { name })
  const items = []
  if (typeof onAddLayer === 'function') {
    items.push(h(MenuItem, { key: 'add', icon: icon('add'), onClick: run(() => onAddLayer(null)) }, t('menu.addLayer')))
  }
  if (typeof onImportVector === 'function') {
    items.push(
      h(MenuItem, { key: 'import', icon: icon('import'), onClick: run(() => onImportVector()) }, t('menu.import')),
    )
  }
  items.push(h(MenuItem, { key: 'local', icon: icon('folder'), onClick: run(onOpenLocal) }, t('btn.openLocal')))
  items.push(h(MenuItem, { key: 'url', icon: icon('link'), onClick: run(onToggleUrlBar) }, t('menu.loadAddress')))
  const recent = []
  if (Array.isArray(recentUrls) && recentUrls.length > 0) {
    for (const entry of recentUrls) {
      recent.push(
        h(
          MenuItem,
          { key: `url:${entry.url}`, title: entry.url, icon: icon('history'), onClick: run(() => onOpenRecentUrl(entry.url)) },
          h('span', { className: 'ellipsis' }, recentUrlLabel(entry.url)),
        ),
      )
    }
  }
  if (Array.isArray(recentDirs) && recentDirs.length > 0) {
    for (const entry of recentDirs) {
      recent.push(
        h(
          MenuItem,
          { key: `dir:${entry.dir}`, title: entry.dir, icon: icon('history'), onClick: run(() => onOpenRecentDirectory(entry.dir)) },
          h('span', { className: 'ellipsis' }, entry.name),
        ),
      )
    }
  }
  if (recent.length > 0) {
    items.push(h('span', { key: 'recent-label', className: 'mv-menu-section', role: 'presentation' }, t('menu.recent')))
    items.push(...recent)
  }
  return items
}
