const keyParam = /^(?:tk|key|access_token|token|api[-_]?key)$/i
const signatureParam = /^(?:sig|signature|policy|key-pair-id|x-amz-signature|x-goog-signature)$/i
export const isMapKey = name => keyParam.test(name)
export const isSignature = name => signatureParam.test(name)

export function redactSourceUrl(value) {
  if (typeof value !== 'string') return value
  let parsed
  try { parsed = new URL(value, 'http://localhost') } catch { return value }
  if (!parsed.username && !parsed.password && !Array.from(parsed.searchParams.keys()).some(name => isMapKey(name) || isSignature(name))) return value
  return value.split(/[?#]/, 1)[0].replace(/(https?:\/\/)[^/]+@/i, '$1')
}

/** Drop a credential-bearing layer instead of restoring a different URL with its query removed. */
export function snapshotWithoutCredentials(snapshot) {
  if (!Array.isArray(snapshot?.layers)) return snapshot
  const layers = snapshot.layers.filter(layer => {
    const url = layer?.source?.url
    return redactSourceUrl(url) === url
  })
  return layers.length === snapshot.layers.length ? snapshot : { ...snapshot, layers }
}

export const SIGNED_REFERENCE = '?dsh-signed-reference='
