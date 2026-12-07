export function placeQuery(value) {
  const cleanEnd = text => text.replace(/[\s,，、､;；:：。！？?…،؛؟]+$/u, '')
    .replace(/\.{2,}$|(?<=\p{Script=Han})[.!]+$/u, '').trimEnd()
  const query = cleanEnd(value.trimStart())
  const quoted = /^(?:"([^"]+)"|“([^”]+)”)$/u.exec(query)
  return (quoted ? cleanEnd((quoted[1] ?? quoted[2]).trimStart()) : query).normalize('NFC')
}

export function isPlaceFragment(term, name) {
  const compactScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(term)
  return term.length >= (compactScript ? 2 : 4) && name.length > term.length && name.includes(term)
}
