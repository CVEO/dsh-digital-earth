import { canonical } from './global-place-search.js'

const adminSuffix = /(?:特别行政区|自治区|自治州|地区|[省市区县])$/u
const adminPrefix = /^([\p{Script=Han}]{2,8}?(?:特别行政区|自治区|自治州|地区|[省市区县]))(?=.{2})/u
const number = /\p{Nd}+/gu
const fold = value => canonical(String(value ?? '').normalize('NFKD').replace(/(?<=[\p{Script=Latin}])\p{M}+/gu, ''))
const adminLevel = value => /(?:特别行政区|自治区|省)$/u.test(value) ? 1 : /(?:自治州|地区|市)$/u.test(value) ? 2 : 3

export function explicitPlaceType(query) {
  const text = query.trim()
  const cityRequest = /(?:哪[个几座些]|什么|最[\p{Script=Han}]{1,10}的|有哪些|适合[\p{Script=Han}]{1,10}的|推荐的?)[\p{Script=Han}]{0,5}(?:城市|地级市|县级市)$/u
  const englishRequest = /\b(?:which|what|best|top|popular)\b.*\bcit(?:y|ies)\b/iu
  return cityRequest.test(text) || englishRequest.test(text) ? 'city' : undefined
}

export const cityNameKey = value => fold(value).replace(/市$/u, '')

export function splitPlaceLocality(value) {
  const regions = []
  let name = value
  while (regions.length < 3) {
    const prefix = name.match(adminPrefix)?.[1]
    if (!prefix || /(?:周边|附近|位于|城市|超市|集市)/u.test(prefix) || /^(?:社区|校区|园区)/u.test(prefix)) break
    if (regions.length && adminLevel(prefix) <= adminLevel(regions.at(-1))) break
    regions.push(prefix)
    name = name.slice(prefix.length).trimStart()
  }
  return { regions, name }
}

export function matchesPlaceLocality(row, regions) {
  const known = [row.city, row.district, ...row.regionNames ?? [], ...String(row.regionLabel ?? '').split('·')]
    .map(value => fold(value).replace(adminSuffix, '')).filter(Boolean)
  return regions.every(region => known.includes(fold(region).replace(adminSuffix, '')))
}

export function providerPlaceForms(value) {
  const { regions, name } = splitPlaceLocality(value)
  const words = name.replace(/\s+[·・、，,]+\s*|\s*[·・、，,]+\s+/gu, ' ').replace(/\s{2,}/gu, ' ').trim()
  return [...new Set([regions.length && [...regions, name].join(' '), words !== name && [...regions, words].join(' ')].filter(Boolean))]
}

export function naturalPlaceQuery(input) {
  const normalized = input.replace(/^(?:请问[，、,\s]*)?(?:(?:麻烦|请)?帮我(?:查找?|找|搜(?:索)?|定位)|我想去|请问|请(?:定位|查找))(?:一下)?\s*/u, '')
    .replace(/\s*(?:具体位置在哪(?:里|儿)?|在(?:哪儿?|哪里)|(?:应该)?怎么走|的位置在哪|的(?:具体)?地址|在哪(?:里|儿))$/u, '')
    .replace(/^[，、,：:\s]+|[，、,：:\s]+$/gu, '')
  return normalized.length >= 2 ? normalized : input
}

export function providerPlaceCorrection(value) {
  const { regions, name } = splitPlaceLocality(value)
  const corrected = name.replace(/(博物|图书|美术|纪念)管$/u, '$1馆').replace(/(纪念|电视|佛|宝)搭$/u, '$1塔')
    .replace(/(大剧|博物)元$/u, '$1院').replace(/(?<=[\p{Script=Han}]{2})圆$/u, '园')
  return corrected === name ? '' : [...regions, corrected].join(' ')
}

export function providerPlaceRetries(value) {
  const { regions, name } = splitPlaceLocality(value)
  const words = name.trim().split(/\s+/u)
  const facilities = /(?:综合实验大楼|教学大楼|实验大楼|风景名胜区|自然保护区|风景区|景区|博物馆|美术馆|图书馆|体育馆|音乐厅|大剧院|教学楼|实验楼|停车场|地铁站|公交站|服务中心|公园|校区)$/u
  const stem = name.replace(facilities, '').trimEnd()
  const prefix = !/\p{N}/u.test(name) && /^[\p{Script=Han}]{3,14}$/u.test(name) && (name.length >= 4 || regions.length)
    ? name.slice(0, name.length >= 6 ? -2 : -1) : ''
  const shorter = !/\p{N}/u.test(name) && words.length > 2 ? words.slice(0, -1).join(' ') : ''
  const nameWithoutType = stem !== name && stem.length >= 2 && !/\p{N}/u.test(name.slice(stem.length)) ? stem : ''
  return [...new Set([nameWithoutType, prefix, shorter].filter(Boolean).map(term => [...regions, term].join(' ')))].slice(0, 2)
}

function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return Infinity
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  let earlier = []
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], earlier[j - 2] + 1)
    }
    earlier = previous
    previous = row
  }
  return previous[b.length]
}

export function fuzzyPlaceMatch(term, name) {
  const a = fold(term), b = fold(name)
  if (a.length < 3 || b.length < 3 || a.length > 100 || b.length > 100 || !samePlaceNumbers(a, b)) return 0
  const limit = Math.min(a.length, b.length) >= 7 ? 2 : 1
  const distance = editDistance(a, b, limit)
  return distance <= limit ? 1 - distance / Math.max(a.length, b.length) : 0
}

export function samePlaceNumbers(term, name) {
  return (term.match(number) ?? []).join('|') === (name.match(number) ?? []).join('|')
}
