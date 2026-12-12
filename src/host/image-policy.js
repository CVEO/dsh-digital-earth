import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { IMAGE_POLICY_FILE } from './constants.js'
import { writeJsonAtomic } from './fs-util.js'
import { sendJson, sendText } from './http.js'

// Read the legacy setting only until an explicit preference has been saved.
export async function allowsImageSharing(file = IMAGE_POLICY_FILE) {
  for (const candidate of [file, join(dirname(file), 'vision.json')]) {
    try {
      const data = JSON.parse(await readFile(candidate, 'utf8'))
      if (!data || Array.isArray(data) || typeof data !== 'object') return false
      if (candidate !== file && data.allowImageSharing === undefined) return true
      return data.allowImageSharing === true
    } catch (e) {
      if (e.code !== 'ENOENT') return false
    }
  }
  return true
}

export const imagePolicy = Object.freeze({
  allowed: () => allowsImageSharing(),
  save: async allowed => {
    if (typeof allowed !== 'boolean') throw new Error('invalid_image_policy')
    await writeJsonAtomic(IMAGE_POLICY_FILE, { allowImageSharing: allowed }, { mode: 0o600 })
  },
})

export async function imagePolicyHandler(req, res) {
  if (req.method !== 'GET') return sendText(res, 405, 'method not allowed')
  return sendJson(res, 200, { allowed: await imagePolicy.allowed() })
}
