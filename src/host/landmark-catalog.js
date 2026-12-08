import { canonical } from './global-place-search.js'
import { isPlaceFragment } from '../shared/place-text.js'

// Wikidata item IDs identify the source of the CC0 names and point coordinates.
// Wikipedia sitelink counts provide a broad prominence signal for incomplete names.
const landmarks = [
  ['Q35525', '白宫', 'White House', 'US', '华盛顿特区', 'Q61', -77.0366667, 38.8977778, 133,
    ['白宮', '美国白宫', 'The White House', 'Maison-Blanche', '백악관', 'ホワイトハウス', 'البيت الأبيض']],
  ['Q844124', '莫斯科白宫', 'White House (Moscow)', 'RU', '莫斯科', 'Q649', 37.5729681, 55.754675, 37,
    ['白宫', '白宮', '俄罗斯白宫', 'White House', 'Russian White House', 'Белый дом']],
  ['Q9202', '自由女神像', 'Statue of Liberty', 'US', '纽约', 'Q60', -74.0444253, 40.6892092, 0,
    ['自由女神像（纽约）', '自由女神', 'Lady Liberty', 'Statue de la Liberté', 'Estatua de la Libertad']],
  ['Q12495', '哈利法塔', 'Burj Khalifa', 'AE', '迪拜', 'Q612', 55.2741667, 25.1972222, 0,
    ['迪拜塔', '杜拜塔', '哈里发塔', 'Burj Dubai', 'Khalifa Tower', 'برج خليفة']],
  ['Q243', '埃菲尔铁塔', 'Eiffel Tower', 'FR', '巴黎', 'Q90', 2.294479, 48.858296, 178,
    ['艾菲尔铁塔', '巴黎铁塔', '艾菲爾鐵塔', 'Tour Eiffel']],
  ['Q183536', '东京铁塔', 'Tokyo Tower', 'JP', '东京', 'Q1490', 139.7455556, 35.6586111, 69,
    ['东京塔', '東京タワー', '東京鐵塔']],
  ['Q1561904', '开宝寺琉璃塔', 'Iron Pagoda', 'CN', '开封', 'Q208471', 114.36488889, 34.81666667, 20,
    ['铁塔', '开封铁塔', '祐国寺塔', '開封鐵塔', '開寶寺琉璃塔', 'Youguo Temple Pagoda']],
  ['Q2981', '巴黎圣母院', 'Notre-Dame de Paris', 'FR', '巴黎', 'Q90', 2.3498, 48.853, 116,
    ['巴黎聖母院', 'Notre Dame Cathedral', 'Cathedral Basilica of Our Lady of Paris']],
  ['Q180274', '沙特尔主教座堂', 'Chartres Cathedral', 'FR', '沙特尔', 'Q130272', 1.4877778, 48.4477778, 66,
    ['沙特尔圣母院', '沙特爾聖母院', 'Notre-Dame de Chartres']],
  ['Q206823', '兰斯主教座堂', 'Reims Cathedral', 'FR', '兰斯', 'Q41876', 4.0341667, 49.2538889, 59,
    ['兰斯圣母院', '蘭斯聖母院', 'Notre-Dame de Reims']],
  ['Q1516', '富维耶圣母院', 'Basilica of Notre-Dame de Fourvière', 'FR', '里昂', 'Q456', 4.8225556, 45.7622917, 24,
    ['里昂圣母院', '富維耶聖母院', 'Notre-Dame de Fourvière']],
  ['Q57965', '东京晴空塔', 'Tokyo Skytree', 'JP', '东京', 'Q1490', 139.8107222, 35.7100556, 71,
    ['晴空塔', '东京天空树', '東京スカイツリー', '東京晴空塔']],
  ['Q168400', '广州塔', 'Canton Tower', 'CN', '广州', 'Q16572', 113.3191472, 23.1092, 52,
    ['小蛮腰', '廣州塔', 'Guangzhou Tower']],
  ['Q223207', '东方明珠广播电视塔', 'Oriental Pearl Tower', 'CN', '上海', 'Q8686', 121.4947167, 31.2416694, 51,
    ['东方明珠', '东方明珠塔', '東方明珠廣播電視塔']],
  ['Q134883', '加拿大国家电视塔', 'CN Tower', 'CA', '多伦多', 'Q172', -79.3871472, 43.6427528, 79,
    ['多伦多电视塔', '加拿大國家電視塔', 'Tour CN']],
  ['Q39054', '比萨斜塔', 'Leaning Tower of Pisa', 'IT', '比萨', 'Q13375', 10.396624, 43.72301, 115,
    ['比薩斜塔', 'Torre di Pisa']],
  ['Q9188', '帝国大厦', 'Empire State Building', 'US', '纽约', 'Q60', -73.9855556, 40.7483333, 119,
    ['纽约帝国大厦', '帝國大廈']],
  ['Q6373', '大英博物馆', 'British Museum', 'GB', '伦敦', 'Q84', -0.1269444, 51.5194444, 107,
    ['大英博物館', '不列颠博物馆', 'The British Museum']],
  ['Q19675', '卢浮宫博物馆', 'Louvre Museum', 'FR', '巴黎', 'Q90', 2.3358333, 48.8611111, 159,
    ['卢浮宫', '羅浮宮', 'Louvre', 'Musée du Louvre']],
  ['Q2047427', '故宫博物院', 'The Palace Museum', 'CN', '北京', 'Q956', 116.39083333, 39.91555556, 22,
    ['故宫', '北京故宫', '故宮博物院', '北京故宮']],
  ['Q540668', '国立故宫博物院', 'National Palace Museum', 'TW', '台北', 'Q1867', 121.5486111, 25.1022222, 53,
    ['台北故宫', '臺北故宮', '國立故宮博物院', 'National Palace Museum Taipei']],
  ['Q160236', '大都会艺术博物馆', 'Metropolitan Museum of Art', 'US', '纽约', 'Q60', -73.9633333, 40.7794444, 86,
    ['大都会博物馆', '大都會藝術博物館', 'The Met', 'Metropolitan Museum']],
  ['Q201219', '开罗国家博物馆', 'Egyptian Museum', 'EG', '开罗', 'Q85', 31.233333, 30.047778, 62,
    ['埃及博物馆', '開羅國家博物館', 'Museum of Egyptian Antiquities']],
  ['Q2583681', '大埃及博物馆', 'Grand Egyptian Museum', 'EG', '吉萨', 'Q30832', 31.119722, 29.993611, 45,
    ['大埃及博物館', 'Giza Museum']],
  ['Q12506', '圣索菲亚大教堂', 'Hagia Sophia', 'TR', '伊斯坦布尔', 'Q406', 28.98, 41.0083333, 141,
    ['圣索菲亚', '阿亚索菲亚', '阿亞索菲亞', 'Ayasofya']],
  ['Q48435', '圣家堂', 'Sagrada Família', 'ES', '巴塞罗那', 'Q1492', 2.17433, 41.40369, 104,
    ['聖家堂', '圣家族大教堂', 'Sagrada Familia']],
  ['Q5933', '威斯敏斯特教堂', 'Westminster Abbey', 'GB', '伦敦', 'Q84', -0.127367, 51.4994, 86,
    ['西敏寺', '西敏修道院']],
  ['Q41225', '大本钟', 'Big Ben', 'GB', '伦敦', 'Q84', -0.12457, 51.50067, 87,
    ['大笨钟', '大本鐘', 'Elizabeth Tower']],
  ['Q9141', '泰姬陵', 'Taj Mahal', 'IN', '阿格拉', 'Q42941', 78.0419444, 27.175, 178,
    ['泰姬玛哈陵', 'Tāj Mahal']],
  ['Q10285', '罗马斗兽场', 'Colosseum', 'IT', '罗马', 'Q220', 12.4922222, 41.8902778, 143,
    ['罗马竞技场', '羅馬競技場', 'Colosseo', 'Flavian Amphitheatre']],
  ['Q45178', '悉尼歌剧院', 'Sydney Opera House', 'AU', '悉尼', 'Q3130', 151.214897, -33.857058, 95,
    ['雪梨歌劇院', '悉尼歌劇院']],
  ['Q676203', '马丘比丘', 'Machu Picchu', 'PE', '库斯科大区', 'Q205057', -72.5455556, -13.1633333, 132,
    ['馬丘比丘', '马丘皮丘']],
  ['Q79961', '里约热内卢基督像', 'Christ the Redeemer', 'BR', '里约热内卢', 'Q8678', -43.2104641, -22.9519156, 93,
    ['里约基督像', '救世基督像', '里約熱內盧基督像', 'Cristo Redentor']],
  ['Q37200', '胡夫金字塔', 'Great Pyramid of Giza', 'EG', '吉萨', 'Q30832', 31.13422, 29.97915, 122,
    ['吉萨大金字塔', '古夫金字塔', 'Pyramid of Khufu']],
  ['Q82425', '勃兰登堡门', 'Brandenburg Gate', 'DE', '柏林', 'Q64', 13.3777222, 52.5162722, 84,
    ['柏林勃兰登堡门', '勃蘭登堡門', 'Brandenburger Tor']],
  ['Q695045', '勃兰登堡门', 'Brandenburg Gate', 'DE', '波茨坦', 'Q1711', 13.048, 52.3995, 17,
    ['波茨坦勃兰登堡门', '勃蘭登堡門', 'Brandenburger Tor']],
  ['Q64436', '巴黎凯旋门', 'Arc de Triomphe', 'FR', '巴黎', 'Q90', 2.29504, 48.87378, 85,
    ['凯旋门', '凱旋門', 'Arc de Triomphe de l’Étoile']],
  ['Q44440', '金门大桥', 'Golden Gate Bridge', 'US', '旧金山', 'Q62', -122.4786111, 37.8197222, 107,
    ['旧金山金门大桥', '金門大橋']],
  ['Q125006', '布鲁克林大桥', 'Brooklyn Bridge', 'US', '纽约', 'Q60', -73.9963333, 40.7056667, 83,
    ['布魯克林大橋', '布鲁克林桥']],
  ['Q160409', '中央公园', 'Central Park', 'US', '纽约', 'Q60', -73.9661111, 40.7825, 79,
    ['纽约中央公园', '紐約中央公園', '中央公園']],
  ['Q123738', '海德公园', 'Hyde Park', 'GB', '伦敦', 'Q84', -0.1636111, 51.5086111, 61,
    ['伦敦海德公园', '海德公園']],
  ['Q125445', '天坛', 'Temple of Heaven', 'CN', '北京', 'Q956', 116.4066, 39.8822, 71,
    ['北京天坛', '天壇', '天坛公园']],
  ['Q462372', '黄鹤楼', 'Yellow Crane Tower', 'CN', '武汉', 'Q11746', 114.2969444, 30.5469444, 23,
    ['武汉黄鹤楼', '黃鶴樓', 'Tower of the Yellow Crane']],
]

export function findLandmarks(intent, language) {
  if (!intent) return []
  const terms = [intent.term, intent.city && `${intent.city.name}${intent.term}`].filter(Boolean).map(canonical)
  const regions = new Intl.DisplayNames(language, { type: 'region' })
  return landmarks.flatMap(([wikidata_id, zh, en, countryCode, city, cityId, lon, lat, prominence, aliases]) => {
    if (intent.country && intent.country.code !== countryCode || intent.city && intent.city.id !== cityId) return []
    const names = [zh, en, ...aliases]
    const exact = names.some(name => terms.includes(canonical(name)))
    if (!exact && !names.some(name => isPlaceFragment(terms[0], canonical(name)))) return []
    const name = language === 'en' ? en : zh
    const country = regions.of(countryCode)
    return [{ wikidata_id, name, detail: [name === en ? zh : en, city, country].join(' · '), countryCode, city, lon, lat, prominence,
      aliases: names, catalog: true, match_kind: exact ? 'alias' : 'fragment', related: [{ name: city, query: city, relation: 'city' }] }]
  })
}
