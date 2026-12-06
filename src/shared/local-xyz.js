// Only the authenticated /tiles route may resolve and serve a local directory reference.
const reference = /^(?:dsh-local-xyz:|\/api\/3dviewer\/tiles\/[\w-]+\/)([\w-]{1,2048}\/\{z\}\/\{x\}\/\{(?:reverseY|y)\}\.(?:png|jpe?g|webp))$/i

export function localXyzPath(url) {
  return typeof url === 'string' ? reference.exec(url)?.[1] : undefined
}

export function localXyzUrl(path) {
  return 'dsh-local-xyz:' + path
}
