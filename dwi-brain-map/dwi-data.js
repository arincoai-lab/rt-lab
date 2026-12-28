/* DWI高信号の位置と症状（教育用）の部位データ。
 *
 * 症状の文は scripts/dwi-brain-map-provenance.json の抜粋（論文の抄録・本文の原文）だけを根拠にする。
 * 文を直したら照合表も直し、node scripts/generate-dwi-table.js と
 * node scripts/test-dwi-brain-map.js を実行する。
 *
 * 記号: {c} = 病変と反対側、{i} = 病変と同じ側（表示するときに「右」「左」へ置き換える）
 *   s: 症状の文 / r: 根拠（REFS の鍵。G は一般的な神経解剖で、個別の論文とは照合していない）
 *   only: 'L' なら左の病変だけ、'R' なら右の病変だけに出す（右利き＝左半球が言語優位の人を想定）
 *   tags: 画面のタイル・人の図・逆引きに使う症状。「TAGS の鍵:側(c|i|なし) 目立ち方(1=主な症状 2=起こることがある) 出る病変の側(L|R|なし)=表示名」
 *   grp: 症状が似ていてクイズの選択肢に並べられない部位どうしを同じ名前にする
 */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.DwiData = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const REFS = {
    G: { t: '一般的な神経解剖の知識（個別の論文とは照合していません）' },
    werring: { t: 'Stroke: causes and clinical features. Medicine 2020', pmid: '32837228', doi: '10.1016/j.mpmed.2020.06.002' },
    basic: { t: 'Basic S, et al. Clin Neurophysiol 2004;115:154-60', pmid: '14706483', doi: '10.1016/s1388-2457(03)00281-5' },
    kang: { t: 'Kang SY, Kim JS. Neurology 2008;70:2386-93', pmid: '18541871', doi: '10.1212/01.wnl.0000314686.94007.d0' },
    kumralACA: { t: 'Kumral E, et al. Eur J Neurol 2002;9:615-24', pmid: '12453077', doi: '10.1046/j.1468-1331.2002.00452.x' },
    nagaratnam: { t: 'Nagaratnam N, et al. J Stroke Cerebrovasc Dis 1998;7:391-7', pmid: '17895117', doi: '10.1016/s1052-3057(98)80122-5' },
    rissardo: { t: 'Rissardo JP, et al. Medicina 2024;60:318', pmid: '38399606', doi: '10.3390/medicina60020318' },
    zhang: { t: 'Zhang Z, et al. BMC Neurol 2022;22:331', pmid: '36056308', doi: '10.1186/s12883-022-02858-0' },
    bassetti: { t: 'Bassetti C, et al. Neurology 1993;43:1942-9', pmid: '8413950', doi: '10.1212/wnl.43.10.1942' },
    beckmann: { t: 'Beckmann YY, et al. J Stroke Cerebrovasc Dis 2010;19:220-4', pmid: '20434050', doi: '10.1016/j.jstrokecerebrovasdis.2009.05.004' },
    read: { t: 'Read SJ, et al. Cerebrovasc Dis 1998;8:289-95', pmid: '9712927', doi: '10.1159/000015868' },
    kumralCR: { t: 'Kumral E, Bayülkem G. J Stroke Cerebrovasc Dis 2003;12:66-73', pmid: '17903907', doi: '10.1053/jscd.2003.11' },
    schonewille: { t: 'Schonewille WJ, et al. Stroke 1999;30:2066-9', pmid: '10512908', doi: '10.1161/01.str.30.10.2066' },
    dereuck: { t: 'De Reuck J, et al. Eur J Neurol 2008;15:681-4', pmid: '18452543', doi: '10.1111/j.1468-1331.2008.02147.x' },
    palomeras: { t: 'Palomeras E, et al. Acta Neurol Scand 2008;118:42-7', pmid: '18205882', doi: '10.1111/j.1600-0404.2007.00980.x' },
    genu: { t: 'Bogousslavsky J, Regli F. Neurology 1990;40:1499-502', pmid: '2215938', doi: '10.1212/wnl.40.10.1499' },
    caplanCau: { t: 'Caplan LR, et al. Arch Neurol 1990;47:133-43', pmid: '2405818', doi: '10.1001/archneur.1990.00530020029011' },
    donnan: { t: 'Donnan GA, et al. Brain 1991;114:51-70', pmid: '1998890' },
    karnath: { t: 'Karnath HO, et al. Cereb Cortex 2004;14:1164-72', pmid: '15142954', doi: '10.1093/cercor/bhh076' },
    schmahmann: { t: 'Schmahmann JD. Stroke 2003;34:2264-78', pmid: '12933968', doi: '10.1161/01.STR.0000087786.38997.9E' },
    percheron: { t: 'Chiang YK, et al. J Chin Med Assoc 2022;85:1098-100', pmid: '36343275', doi: '10.1097/JCMA.0000000000000769' },
    insula: { t: 'Clinical presentation of strokes confined to the insula. Neurol Sci 2021', pmid: '33575921', doi: '10.1007/s10072-021-05109-1' },
    levine: { t: 'Levine RL, et al. J Stroke Cerebrovasc Dis 2003;12:127-31', pmid: '17903916', doi: '10.1016/S1052-3057(03)00038-7' },
    hillis: { t: 'Hillis AE, et al. Ann Neurol 2001;50:561-6', pmid: '11706960', doi: '10.1002/ana.1265' },
    caplanMCA: { t: 'Caplan LR, et al. Neurology 1986;36:1015-20', pmid: '3736866', doi: '10.1212/wnl.36.8.1015' },
    zukic: { t: 'Zukic S, et al. Acta Inform Med 2012;20:242-3', pmid: '23378691', doi: '10.5455/aim.2012.20.242-243' },
    vossel: { t: 'Vossel S, et al. Stroke 2012;43:1954-6', pmid: '22627992', doi: '10.1161/STROKEAHA.112.657288' },
    spPCA: { t: 'Posterior Cerebral Artery Stroke. StatPearls', url: 'https://www.ncbi.nlm.nih.gov/books/NBK532296/' },
    yamamoto: { t: 'Yamamoto Y, et al. Arch Neurol 1999;56:824-32', pmid: '10404984', doi: '10.1001/archneur.56.7.824' },
    forster: { t: 'Förster A, et al. Int J Stroke 2017;12:292-6', pmid: '28112030', doi: '10.1177/1747493016676613' },
    kimMid: { t: 'Kim JS, Kim J. Neurology 2005;64:1227-32', pmid: '15824351', doi: '10.1212/01.WNL.0000156520.46056.6B' },
    weber: { t: 'Sheikh Hassan M, et al. Ann Med Surg 2022;77:103674', pmid: '35638077', doi: '10.1016/j.amsu.2022.103674' },
    barth: { t: 'Barth A, et al. Ann Neurol 1993;33:451-6', pmid: '8498823', doi: '10.1002/ana.410330507' },
    sohn: { t: 'Sohn SI, et al. Neurology 2006;66:115-7', pmid: '16401859', doi: '10.1212/01.wnl.0000191389.81651.de' },
    leeCb: { t: 'Neuro-Otological Aspects of Cerebellar Stroke Syndrome. J Clin Neurol 2009;5:65', pmid: '19587812', doi: '10.3988/jcn.2009.5.2.65' },
    kumralPons: { t: 'Kumral E, et al. J Neurol 2002;249:1659-70', pmid: '12529787', doi: '10.1007/s00415-002-0879-x' },
    lis: { t: 'Schnetzer L, et al. Ther Adv Neurol Disord 2023;16', pmid: '37006459', doi: '10.1177/17562864231160873' },
    kimINO: { t: 'Kim JS. Neurology 2004;62:1491-6', pmid: '15136670', doi: '10.1212/01.wnl.0000123093.37069.6d' },
    virgo: { t: 'Virgo JD, Plant GT. Pract Neurol 2017;17:149-53', pmid: '27927777', doi: '10.1136/practneurol-2016-001428' },
    leeAICA02: { t: 'Lee H, et al. Stroke 2002;33:2807-12', pmid: '12468774', doi: '10.1161/01.str.0000038692.17290.24' },
    leeAICA09: { t: 'Lee H, et al. Stroke 2009;40:3745-51', pmid: '19797177', doi: '10.1161/STROKEAHA.109.564682' },
    spLMS: { t: 'Lateral Medullary Syndrome. StatPearls', url: 'https://www.ncbi.nlm.nih.gov/books/NBK551670/' },
    kimLMI: { t: 'Kim JS. Brain 2003;126:1864-72', pmid: '12805095', doi: '10.1093/brain/awg169' },
    kumralMMI: { t: 'Kumral E, et al. J Neurol 2002;249:85-93', pmid: '11954873' },
    kimMMI: { t: 'Kim JS, Han YS. Stroke 2009;40:3221-5', pmid: '19628797', doi: '10.1161/STROKEAHA.109.559864' },
    dwiNeg: { t: 'Limitations and Blind Spots of DWI in Acute Brain Ischemia. J Clin Med 2026;15:885', pmid: '41598822', doi: '10.3390/jcm15020885' },
    dwiBeyond: { t: 'Clinical applications of DWI in brain imaging: beyond stroke. Neuroradiology 2021', pmid: '34596716', doi: '10.1007/s00234-021-02819-3' },
    alkhiri: { t: 'Alkhiri A, et al. Front Neurol 2024;15:1376439', pmid: '38737347', doi: '10.3389/fneur.2024.1376439' },
  };

  const SLICES = [
    { id: 'convexity', name: '頭頂部', full: '頭頂部（半卵円中心の高さ）' },
    { id: 'body', name: '側脳室', full: '側脳室体部の高さ' },
    { id: 'ganglia', name: '基底核', full: '基底核・視床の高さ' },
    { id: 'midbrain', name: '中脳', full: '中脳の高さ' },
    { id: 'pons', name: '橋', full: '橋の高さ' },
    { id: 'medulla', name: '延髄', full: '延髄の高さ' },
  ];

  // 症状の種類。part = 人の図で塗る場所、kind = 塗る色、re = 詳しい文（sx）にあるはずの言葉（テストで照合）
  const TAGS = {
    'm-face': { g: 'limb', name: '顔のまひ', part: 'face', kind: 'motor', re: /まひ|脱力/ },
    'm-arm': { g: 'limb', name: '腕・手のまひ', short: '腕のまひ', part: 'arm', kind: 'motor', re: /まひ|脱力/ },
    'm-hand': { g: 'limb', name: '手のまひ', part: 'hand', kind: 'motor', as: 'm-arm', re: /手/ },
    'm-leg': { g: 'limb', name: '足のまひ', part: 'leg', kind: 'motor', re: /まひ/ },
    's-face': { g: 'limb', name: '顔の感覚が鈍い・しびれ', short: '顔の感覚が鈍い', part: 'face', kind: 'sense', re: /感覚/ },
    's-limb': { g: 'limb', name: '手足の感覚が鈍い・しびれ', short: '手足の感覚が鈍い', part: 'limb', kind: 'sense', re: /感覚|しびれ|分からない/ },
    ataxia: { g: 'limb', name: '手足がうまく使えない（失調）', short: '手足の失調', part: 'limb', kind: 'atax', re: /失調/ },
    gait: { g: 'limb', name: 'ふらつく・歩けない', short: 'ふらつく', re: /ふらつ|歩く|体幹の失調/ },
    dysarthria: { g: 'talk', name: 'ろれつが回らない', re: /構音障害/ },
    aphasia: { g: 'talk', name: '言葉が出ない・通じない（失語）', short: '失語', re: /失語|言葉/ },
    alexia: { g: 'talk', name: '読めない・書けない・計算できない', re: /書け/ },
    dysphagia: { g: 'talk', name: '飲み込みにくい', re: /飲み込/ },
    tongue: { g: 'talk', name: '舌のまひ', part: 'tongue', kind: 'motor', re: /舌/ },
    hoarse: { g: 'talk', name: '声がかすれる', re: /声/ },
    taste: { g: 'talk', name: '味覚の異常', re: /味覚/ },
    hiccup: { g: 'talk', name: 'しゃっくりが止まらない', re: /しゃっくり/ },
    hemianopia: { g: 'see', name: '視野の半分が見えない（半盲）', short: '視野の半分が見えない', re: /視野/ },
    eye: { g: 'see', name: '目が動きにくい・二重に見える', short: '目が動きにくい', part: 'eye', kind: 'motor', re: /目/ },
    ptosis: { g: 'see', name: 'まぶたが下がる', part: 'lid', kind: 'motor', re: /まぶた/ },
    hearing: { g: 'see', name: '耳が聞こえにくい', part: 'ear', kind: 'sense', re: /耳/ },
    vertigo: { g: 'see', name: 'めまい', re: /めまい/ },
    conscious: { g: 'mind', name: '眠り込む・ぼんやりする', re: /覚醒|意識/ },
    abulia: { g: 'mind', name: '自分から動かない（意欲の低下）', short: '意欲の低下', re: /自発性|動きが乏しく/ },
    confusion: { g: 'mind', name: '急に混乱する・落ち着かない', short: '急な混乱', re: /混乱|落ち着/ },
    memory: { g: 'mind', name: '新しいことを覚えられない', re: /記憶/ },
    neglect: { g: 'mind', name: '片側に気づかない（無視）', short: '片側に気づかない', re: /無視|気づき/ },
  };
  const GROUPS = [['limb', '手足・顔・歩き方'], ['talk', '話す・食べる'], ['see', '見る・聞く・めまい'], ['mind', '意識・行動・記憶']];

  const REGIONS = [
    // ---- 頭頂部
    { id: 'sma', slice: 'convexity', name: '前頭葉内側（補足運動野）', artery: '前大脳動脈', grp: ['aca'],
      find: '正中の大脳鎌に接する、中心傍小葉のすぐ前です。',
      key: { L: '話さなくなり、右の足に強いまひが出る', R: '急に混乱し、左の手足を使わなくなる' },
      sx: [
        { s: '{c}の手足のまひ。前大脳動脈の梗塞では足に強く出やすい', r: ['kang', 'kumralACA'] },
        { s: '動きが乏しくなる、パーキンソン症状に似た状態', r: ['nagaratnam'] },
        { s: '話さなくなる（無言）、自分からは話せない失語（超皮質性運動失語）', r: ['kumralACA'], only: 'L' },
        { s: '急な混乱、{c}の手足を使おうとしない（運動無視）', r: ['kumralACA'], only: 'R' },
      ], tags: 'm-leg:c1 m-arm:c2 aphasia:1L=話さない・失語 confusion:1R neglect:c2R=手足を使おうとしない abulia:2=動きが乏しい' },
    { id: 'paracentral', slice: 'convexity', name: '中心傍小葉（足の運動・感覚野）', artery: '前大脳動脈', grp: ['aca'],
      find: '中心溝が正中に届くあたりの内側面です。',
      key: '{c}の足に強いまひ。腕は軽い',
      sx: [
        { s: '{c}のまひ。腕より足に強い', r: ['nagaratnam'] },
        { s: '補足運動野と合わせて傷つくと、まひが重くなりやすい', r: ['kang'] },
      ], tags: 'm-leg:c1 m-arm:c2',
      tip: '足だけのまひは腰の病気とまちがえられることがあります。頭頂部の内側は見落としやすいので、最上部のスライスまで確認します。', tipr: ['G'] },
    { id: 'handknob', slice: 'convexity', name: '中心前回の手の領域（hand knob）', artery: '中大脳動脈', grp: ['handmotor'],
      find: '中心前回が後ろへこぶのように張り出し、中心溝が逆Ω形に曲がる場所です。',
      key: '{c}の手だけが急に動かしにくい',
      sx: [
        { s: '{c}の手の急なまひ。19例の報告では全員に出て、12例は手だけのまひだった', r: ['zhang'] },
        { s: '橈骨・尺骨・正中神経の障害に似ることがあり、末梢神経の病気とまちがえられやすい', r: ['rissardo'] },
      ], tags: 'm-hand:c1' },
    { id: 'postcentral', slice: 'convexity', name: '中心後回・頭頂葉の上部', artery: '中大脳動脈', grp: ['cortsense', 'sense'],
      find: '中心溝のすぐ後ろです。',
      key: '{c}の手などで、触っても何か分からない・手足の位置が分からない',
      sx: [
        { s: '{c}の体の一部で、触った物が何か分からない、皮膚に書かれた字が分からない、手足の位置が分からない', r: ['bassetti'] },
        { s: '痛みや温度などの基本的な感覚は保たれることがある', r: ['bassetti'] },
      ], tags: 's-limb:c1=触っても何か分からない' },
    { id: 'cso', slice: 'convexity', name: '半卵円中心', artery: '中大脳動脈の髄質枝（長い穿通枝）', grp: ['lacmotor'],
      find: '側脳室より上の、左右の広い白質です。',
      key: '{c}の顔・腕・足のまひと、ろれつの回りにくさ',
      sx: [
        { s: '{c}の顔・腕・足のまひと構音障害。64例の報告で最も多い組み合わせ（51.6%）', r: ['beckmann'] },
        { s: '小さい梗塞では、{c}の腕を中心とした脱力やしびれも多い', r: ['read'] },
      ], tags: 'm-face:c1 m-arm:c1 m-leg:c1 dysarthria:1 s-limb:c2',
      pit: [{ s: '多発性硬化症の病変は、T2 shine-through で光ることがある', r: ['dwiBeyond'] }, { s: '骨折後などの脂肪塞栓では、白質に小さな高信号が散らばる', r: ['dwiBeyond'] }] },

    // ---- 側脳室
    { id: 'acc', slice: 'body', name: '帯状回・脳梁の前部', artery: '前大脳動脈', grp: ['aca', 'abulia'],
      find: '左右の側脳室の前、正中に沿った場所です。',
      key: '自分から動かない・話さないなど、意欲が大きく落ちる',
      sx: [
        { s: '自発性が落ちる、無関心になる。前大脳動脈の梗塞100例のうち43例にみられ、この場所と関連した', r: ['kang'] },
        { s: '手に触れた物を反射的に握る（把握反射）。脳梁の病変と関連した', r: ['kang'] },
        { s: '両側が傷つくと、目は開いていても動かず話さない状態（無動無言）', r: ['kumralACA'] },
      ], tags: 'abulia:1=自分から動かない・話さない',
      tip: '意欲の低下は、眠い・協力的でないと受け取られやすい症状です。', tipr: ['G'] },
    { id: 'corona', slice: 'body', name: '放線冠', artery: '中大脳動脈の穿通枝', grp: ['lacmotor'],
      find: '側脳室のすぐ外側の白質です。',
      key: '{c}の顔・腕・足のまひと、ろれつの回りにくさ。しびれを伴うこともある',
      sx: [
        { s: '{c}の運動まひだけが出る型（純粋運動性脳卒中）', r: ['schonewille'] },
        { s: '{c}の軽いまひに、まひの程度では説明できないふらつきが加わる型（失調性片麻痺）', r: ['schonewille'] },
        { s: '{c}のまひと感覚障害のさまざまな組み合わせに、構音障害が加わる', r: ['kumralCR'] },
      ], tags: 'm-face:c1 m-arm:c1 m-leg:c1 dysarthria:1 s-limb:c2 gait:2',
      pit: [{ s: '多発性硬化症の病変は、T2 shine-through で光ることがある', r: ['dwiBeyond'] }] },
    { id: 'ipl', slice: 'body', name: '下頭頂小葉（縁上回・角回）', artery: '中大脳動脈（下行枝）', grp: ['aphasia', 'neglect', 'cortsense', 'sense'],
      find: '外側溝の後ろの端を囲む、外側の皮質です。',
      key: { L: '字が書けない・計算できない・左右や指が分からない', R: '左側の物や人に気づかず、そのこと自体にも気づかない' },
      sx: [
        { s: '字が書けない、計算できない、どの指か分からない、左右が分からない（ゲルストマン症候群。4つそろうのはまれ）', r: ['zukic'], only: 'L' },
        { s: '相手の言葉をくり返せない失語（伝導失語）が、{c}の感覚障害と一緒に出ることがある', r: ['bassetti'], only: 'L' },
        { s: '{c}側に注意が向かない（半側空間無視）。右の角回が傷つくと、無視に自分で気づきにくい', r: ['caplanMCA', 'vossel'], only: 'R' },
        { s: '図形をうまく写せない、落ち着きなく混乱する', r: ['caplanMCA'], only: 'R' },
        { s: '前下部の病変では、{c}の顔・腕・足の感覚が、視床の病変のように鈍くなる', r: ['bassetti'] },
      ], tags: 'alexia:1L=字が書けない・計算できない aphasia:2L neglect:c1R confusion:2R s-face:c2 s-limb:c2' },

    // ---- 基底核
    { id: 'caudate', slice: 'ganglia', name: '尾状核の頭部', artery: '反回動脈（ホイブナー動脈）・前大脳動脈や中大脳動脈の穿通枝', grp: ['abulia'],
      find: '側脳室前角の外側の壁です。',
      key: '意欲の低下や落ち着きのなさと、ろれつの回りにくさ。まひは軽い',
      sx: [
        { s: '自発性が落ちる。18例中10例', r: ['caplanCau'] },
        { s: '反対に、興奮して落ち着かない。18例中7例', r: ['caplanCau'] },
        { s: '構音障害。18例中11例', r: ['caplanCau'] },
        { s: '{c}の軽く一時的な片まひ', r: ['caplanCau', 'G'] },
        { s: '言葉の障害が加わることがある', r: ['caplanCau'], only: 'L' },
        { s: '{c}側の無視が加わることがある', r: ['caplanCau'], only: 'R' },
      ], tags: 'abulia:1 dysarthria:1 confusion:2=落ち着かない m-arm:c2 m-leg:c2 aphasia:2L neglect:c2R',
      pit: [{ s: 'クロイツフェルト・ヤコブ病では、基底核と大脳皮質が光る', r: ['dwiBeyond'] }] },
    { id: 'genu', slice: 'ganglia', name: '内包の膝部', artery: '内頸動脈・中大脳動脈などの穿通枝', grp: ['bulbar'],
      find: '前脚と後脚が「く」の字に折れる角で、視床の前端の外側です。',
      key: '{c}の顔と舌のまひと、ろれつの回りにくさ。手足は軽い',
      sx: [
        { s: '{c}の顔と舌のまひ、構音障害', r: ['genu'] },
        { s: '噛む・飲み込む筋肉の弱さが片側に出ることがある', r: ['genu'] },
        { s: '手足は軽く、出ても{c}の手の弱さくらいのことが多い', r: ['genu'] },
      ], tags: 'm-face:c1 tongue:c1 dysarthria:1 dysphagia:2 m-hand:c2' },
    { id: 'plic', slice: 'ganglia', name: '内包の後脚', artery: 'レンズ核線条体動脈・前脈絡叢動脈', grp: ['lacmotor'],
      find: '視床とレンズ核（被殻・淡蒼球）にはさまれた、斜めの細い帯です。',
      key: '{c}の顔・腕・足がそろってまひする。意識や言葉は保たれる',
      sx: [
        { s: '{c}の顔・腕・足のまひだけが出る型（純粋運動性脳卒中）。内包の病変と関連が強い', r: ['schonewille', 'dereuck'] },
        { s: '{c}の感覚障害を伴う型、ふらつきを伴う型、構音障害と手の不器用さの型も起こる', r: ['schonewille'] },
        { s: '小さな梗塞では、意識や言葉はふつう保たれる', r: ['G'] },
      ], tags: 'm-face:c1 m-arm:c1 m-leg:c1 dysarthria:2 s-limb:c2 gait:2',
      tip: '小さな病変でも、手足の運動の線維が集まっているため症状は重くなります。前脈絡叢動脈の梗塞も、多くはラクナ症候群の形で出ます（42例中83.3%）。', tipr: ['G', 'palomeras'],
      pit: [{ s: '低血糖では内包が光ることがあり、左右両側に出やすい', r: ['dwiBeyond'] }] },
    { id: 'putamen', slice: 'ganglia', name: 'レンズ核（被殻）を含む線条体', artery: 'レンズ核線条体動脈（中大脳動脈）', grp: ['lacmotor', 'aphasia', 'neglect'],
      find: '内包の外側、島の内側です。',
      key: { L: '右の腕に強いまひ。広い梗塞では失語も加わる', R: '左の腕に強いまひ。広い梗塞では左側の無視も加わる' },
      sx: [
        { s: '{c}の腕に強いまひ（線条体内包梗塞）', r: ['donnan'] },
        { s: '失語や失行など、皮質の病変のような症状が加わることがある', r: ['donnan'], only: 'L' },
        { s: '{c}側の空間の無視。右の被殻・尾状核の損傷と関連した', r: ['donnan', 'karnath'], only: 'R' },
      ], tags: 'm-arm:c1 aphasia:2L neglect:c2R',
      tip: '広い線条体の梗塞は、中大脳動脈の根元の病変で起こることがあります。MRA で中大脳動脈を確認します。', tipr: ['donnan'],
      pit: [{ s: '一酸化炭素中毒では、淡蒼球が左右対称に光る', r: ['dwiBeyond'] }, { s: 'クロイツフェルト・ヤコブ病では、基底核と大脳皮質が光る', r: ['dwiBeyond'] }] },
    { id: 'thalAnt', slice: 'ganglia', name: '視床の前部', artery: '視床灰白隆起動脈（後交通動脈）', grp: ['thalcog', 'abulia', 'aphasia', 'neglect'],
      find: '内包膝部のすぐ内側、視床の前端です。',
      key: 'ぼんやりする、日付や場所が分からない、新しいことを覚えられない',
      sx: [
        { s: '覚醒と見当識の低下、記憶と学習の障害、性格や段取りの変化', r: ['schmahmann'] },
        { s: '感情で笑うときだけ顔の片側が動きにくい', r: ['schmahmann'] },
        { s: '言葉の障害が加わることがある', r: ['schmahmann'], only: 'L' },
        { s: '{c}側の無視など、空間の認識の障害が加わることがある', r: ['schmahmann'], only: 'R' },
      ], tags: 'conscious:1=ぼんやりする memory:1 aphasia:2L neglect:c2R' },
    { id: 'thalMed', slice: 'ganglia', name: '視床の内側', artery: '傍正中視床動脈（後大脳動脈）', grp: ['thalcog', 'abulia', 'aphasia', 'neglect'],
      find: '第三脳室に接する部分です。',
      key: '眠り込む・起きにくい。両側ならさらに強い',
      sx: [
        { s: '覚醒の低下。とくに両側の病変で強い', r: ['schmahmann'] },
        { s: '左右両方の視床内側が同時に光る梗塞（ペルシュロン動脈）では、10例中9例が意識の変化で発症した', r: ['percheron'] },
        { s: '記憶と学習の障害', r: ['schmahmann'] },
        { s: '言葉の障害が加わることがある', r: ['schmahmann'], only: 'L' },
        { s: '{c}側の無視など、空間の認識の障害が加わることがある', r: ['schmahmann'], only: 'R' },
      ], tags: 'conscious:1 memory:1 aphasia:2L neglect:c2R',
      tip: 'まひが無く「眠いだけ」に見えることがあります。左右の視床内側を見比べます。', tipr: ['G'],
      pit: [{ s: '変異型クロイツフェルト・ヤコブ病では、視床の後部と内側が光る', r: ['dwiBeyond'] }] },
    { id: 'thalLat', slice: 'ganglia', name: '視床の外側', artery: '視床膝状体動脈（後大脳動脈）', grp: ['sense'],
      find: '内包後脚のすぐ内側です。',
      key: '{c}の顔・腕・足の感覚が鈍い・しびれる',
      sx: [
        { s: '{c}半身の感覚障害。感覚だけが障害される型（純粋感覚性脳卒中）の代表的な場所', r: ['schmahmann', 'werring', 'schonewille'] },
        { s: '{c}の軽いまひとふらつき', r: ['schmahmann'] },
        { s: 'あとから{c}に強い痛みが出ることがある', r: ['schmahmann'] },
      ], tags: 's-face:c1 s-limb:c1 m-arm:c2 m-leg:c2 gait:2',
      pit: [{ s: 'てんかん重積では、視床の後部（視床枕）や海馬が光ることがある', r: ['dwiBeyond'] }] },
    { id: 'insula', slice: 'ganglia', name: '島', artery: '中大脳動脈（M2）', grp: ['aphasia', 'neglect', 'sense', 'lacmotor', 'cerebellar'],
      find: '外側溝の奥の皮質です。中大脳動脈の梗塞に含まれることが多く、島だけの梗塞はまれです。',
      key: { L: '失語・右の脱力やしびれに、めまいや味覚の異常が混ざる', R: '左の脱力やしびれに、めまいや左側の無視が混ざる' },
      sx: [
        { s: '{c}の脱力（49例の53%）、{c}の感覚障害、構音障害', r: ['insula'] },
        { s: '失語（左の島の梗塞の73%）', r: ['insula'], only: 'L' },
        { s: '{c}側の空間や自分の体への気づきにくさ（右の島の梗塞の26%）', r: ['insula'], only: 'R' },
        { s: '内耳の病気に似ためまい（33%）、飲み込みにくさ、味覚の異常', r: ['insula'] },
        { s: '不整脈や血圧の急な上昇が報告されている', r: ['insula'] },
      ], tags: 'm-face:c1 m-arm:c1 dysarthria:1 aphasia:1L neglect:c2R s-face:c2 s-limb:c2 vertigo:2 dysphagia:2 taste:2',
      tip: '撮像中の脈拍・血圧の変化にも注意します。', tipr: ['insula'],
      pit: [{ s: '単純ヘルペス脳炎では、島・海馬・帯状回が光る', r: ['dwiBeyond'] }, { s: '急性の肝性脳症では、島や帯状回が左右対称に光る', r: ['dwiBeyond'] }] },
    { id: 'ifg', slice: 'ganglia', name: '下前頭回の後部（左はブローカ野）', artery: '中大脳動脈（上行枝）', grp: ['aphasia', 'lacmotor'],
      find: '外側溝の前上方の皮質です。',
      key: { L: '言葉がなめらかに出ない。相手の話は比較的分かる', R: '左の顔・腕のまひ。失語は出にくい' },
      sx: [
        { s: 'なめらかに話せない失語（ブローカ失語）。理解は比較的保たれる', r: ['levine', 'werring', 'G'], only: 'L' },
        { s: '失語は出にくい（右利きの人の多くは左半球が言語を担う）', r: ['basic'], only: 'R' },
        { s: '上行枝の領域に広がると、{c}のまひと感覚障害', r: ['werring'] },
      ], tags: 'aphasia:1L=なめらかに話せない m-face:c2L m-arm:c2L m-face:c1R m-arm:c1R s-limb:c2',
      tip: '話せなくても、こちらの説明は分かっていることがあります。「はい・いいえ」で答えられる聞き方をします。', tipr: ['G'] },
    { id: 'stg', slice: 'ganglia', name: '上側頭回の後部（左はウェルニッケ野）', artery: '中大脳動脈（下行枝）', grp: ['aphasia', 'neglect', 'vision'],
      find: '外側溝の後ろ下の皮質です。',
      key: { L: 'すらすら話すが内容が合わず、指示が通じない。まひは目立たない', R: '左側に気づかず、落ち着きなく混乱する。まひは目立たない' },
      sx: [
        { s: '言葉の意味が分からない。なめらかに話すが内容が合わない失語（ウェルニッケ失語）', r: ['hillis', 'werring', 'G'], only: 'L' },
        { s: '{c}側の空間の無視、落ち着きのない混乱', r: ['karnath', 'caplanMCA'], only: 'R' },
        { s: '両目とも{c}半分の視野が欠けることがある', r: ['werring', 'caplanMCA'] },
      ], tags: 'aphasia:1L=言葉の意味が分からない neglect:c1R confusion:1R hemianopia:c2',
      tip: 'まひが無いと「認知症」「不穏」と受け取られやすい場所です。息止めなどの指示は、身ぶりで伝えます。', tipr: ['G'] },
    { id: 'splenium', slice: 'ganglia', name: '脳梁の膨大部', artery: '後大脳動脈', grp: ['vision'],
      find: '左右の側脳室の後ろをつなぐ、正中の太い線維です。',
      key: '左後頭葉と一緒に傷つくと、字は書けるのに読めない',
      sx: [
        { s: '左の後頭葉と一緒に傷つくと、字は書けるのに、自分の書いた字も読めない（純粋失読）', r: ['spPCA', 'G'] },
        { s: '膨大部だけの病変では、場所に特有の症状がはっきりしないことがある', r: ['dwiBeyond'] },
      ], tags: 'alexia:2=字は書けるのに読めない', noside: true,
      pit: [{ s: '感染・薬剤・けいれんなどで一時的に光る病変（CLOCC・MERS）がよく出る場所。膨大部だけが光るときは、梗塞と決めつけない', r: ['dwiBeyond'] }] },
    { id: 'occip', slice: 'ganglia', name: '後頭葉の内側（視覚野）', artery: '後大脳動脈', grp: ['vision'],
      find: '後ろの正中に沿った皮質です。',
      key: '両目とも{c}半分が見えない',
      sx: [
        { s: '両目とも{c}半分の視野が欠ける（同名半盲）。見ている中心は残りやすい', r: ['spPCA'] },
        { s: '後大脳動脈の皮質の梗塞では、79例の84%に視覚の異常があった', r: ['yamamoto'] },
        { s: '両側が傷つくと、見えていないのに見えると言うことがある（アントン症候群）', r: ['spPCA'] },
      ], tags: 'hemianopia:c1',
      tip: '「目がかすむ」「物にぶつかる」とだけ訴えることがあります。検査台への移動では{c}側から声をかけても気づかれないことがあります。', tipr: ['G'],
      pit: [{ s: 'てんかん重積では、頭頂後頭部の皮質が光ることがある', r: ['dwiBeyond'] }, { s: 'PRES は同じ場所に出るが、DWI は正常で ADC が高いことが多い', r: ['dwiBeyond'] }] },

    // ---- 中脳
    { id: 'midMed', slice: 'midbrain', name: '中脳の内側', artery: '後大脳動脈・脳底動脈の傍正中枝', grp: ['eye'],
      find: '左右の大脳脚の間から中脳水道の前までの、正中寄りです。',
      key: '{i}のまぶたが下がり、目が動きにくい。ふらつきも出る',
      sx: [
        { s: '目の動きの障害。この場所の18例の89%。{i}のまぶたが下がる（動眼神経まひ）', r: ['kimMid', 'weber'] },
        { s: 'ふらつき（89%）', r: ['kimMid'] },
        { s: '大脳脚に広がると、{c}の手足のまひが加わる（ウェーバー症候群）', r: ['weber'] },
        { s: '口のまわりと手に限ったしびれ', r: ['kimMid'] },
      ], tags: 'eye:i1 ptosis:i1 gait:1 m-arm:c2 m-leg:c2', neg: true },
    { id: 'midLat', slice: 'midbrain', name: '大脳脚（中脳の前外側）', artery: '後大脳動脈の穿通枝', grp: ['lacmotor'],
      find: '中脳の前の、耳のように張り出した部分です。',
      key: 'ふらつきと、{c}の手足のまひ',
      sx: [
        { s: 'ふらつき。この場所の11例の70%', r: ['kimMid'] },
        { s: '{c}のはっきりした片まひ（30%）', r: ['kimMid', 'weber'] },
      ], tags: 'gait:1 m-arm:c1 m-leg:c1', neg: true },
    { id: 'hippo', slice: 'midbrain', name: '海馬', artery: '後大脳動脈・前脈絡叢動脈', grp: ['thalcog'],
      find: '側頭葉の内側で、側脳室下角に接します。',
      key: '新しいことを覚えられず、同じことを何度も聞く',
      sx: [
        { s: '記憶の障害。左右どちらでも起こる', r: ['spPCA'] },
        { s: '点状の梗塞では、失語やめまいも報告されている', r: ['forster'] },
      ], tags: 'memory:1 aphasia:2 vertigo:2',
      pit: [{ s: '一過性全健忘でも海馬に点状の高信号が出る。画像だけでは梗塞と区別できない', r: ['forster'] }, { s: 'てんかん重積・単純ヘルペス脳炎・低血糖でも光る', r: ['dwiBeyond'] }] },
    { id: 'sca', slice: 'midbrain', name: '小脳の上部', artery: '上小脳動脈', grp: ['cerebellar'],
      find: '中脳の後ろに見える小脳の上面です。側頭葉・後頭葉と区別します。',
      key: 'ろれつが回らず、{i}の手足がうまく使えない。急に転ぶ',
      sx: [
        { s: '構音障害と手足の失調。小脳の失調は{i}側に出る', r: ['barth', 'G'] },
        { s: '内側の梗塞では、歩くと急に倒れる・大きく片側へ寄る（14例中11例）', r: ['sohn'] },
        { s: '回転性めまいは、小脳の下部や中小脳脚の梗塞より少ない', r: ['leeCb'] },
      ], tags: 'dysarthria:1 ataxia:i1 gait:1=歩くと急に倒れる' },

    // ---- 橋
    { id: 'ponsBase', slice: 'pons', name: '橋の腹側（橋底部）', artery: '脳底動脈の傍正中枝・短回旋枝', grp: ['lacmotor'],
      find: '橋の前半分です。片側の病変は、正中でまっすぐ途切れることが多くなります。',
      key: '{c}の手足のまひと、ろれつの回りにくさ',
      sx: [
        { s: '{c}のまひ、構音障害、ふらつき。橋の梗塞150例では前内側の病変が最も多かった（58%）', r: ['kumralPons', 'G'] },
        { s: '両側の病変では、一時的な意識の低下、四肢のまひ、飲み込みと発声の障害', r: ['kumralPons'] },
        { s: '両側の広い病変では、意識があるのに縦の目の動きとまばたきしかできない「閉じ込め症候群」になることがある', r: ['lis'] },
      ], tags: 'm-face:c1 m-arm:c1 m-leg:c1 dysarthria:1 gait:2 dysphagia:2 conscious:2', neg: true,
      tip: '反応が無いように見えても、意識がはっきりしていることがあります。まばたきや縦の目の動きを確かめ、声をかけながら検査します。', tipr: ['lis'],
      pit: [{ s: '低ナトリウム血症の急な補正のあとは、橋の中央が光ることがある（浸透圧性脱髄症候群）', r: ['dwiBeyond'] }] },
    { id: 'ponsTeg', slice: 'pons', name: '橋の背側（橋被蓋）', artery: '脳底動脈の穿通枝・上小脳動脈', grp: ['eye'],
      find: '第四脳室のすぐ前です。',
      key: '横を向くと{i}の目が内側に寄らず、物が二重に見える。まひは軽い',
      sx: [
        { s: '{c}を見るとき、{i}の目が内側に動かない（核間性眼筋まひ）。二重に見える', r: ['virgo', 'kimINO', 'G'] },
        { s: '{c}の感覚の障害、目の動きの障害、めまい、ふらつき。まひは軽い', r: ['kumralPons', 'G'] },
      ], tags: 'eye:i1=横を向くと二重に見える vertigo:2 gait:2 s-limb:c2', neg: true },
    { id: 'mcp', slice: 'pons', name: '中小脳脚', artery: '前下小脳動脈', grp: ['cerebellar', 'latmed'],
      find: '橋から小脳へ左右に伸びる太い柱です。',
      key: '急なめまいに、{i}の耳の聞こえにくさが加わる',
      sx: [
        { s: '長く続くめまい。前下小脳動脈の梗塞82例の98%', r: ['leeAICA09'] },
        { s: '{i}の耳が急に聞こえなくなる。12例中11例で聴力検査の異常があった', r: ['leeAICA02'] },
        { s: '{i}の顔のまひ、歩くときのふらつき', r: ['leeAICA02', 'G'] },
      ], tags: 'vertigo:1 hearing:i1 gait:1 m-face:i2',
      tip: 'めまいが強いと、本人が聞こえにくさに気づかないことがあります。', tipr: ['leeCb'], neg: true },

    // ---- 延髄
    { id: 'medLat', slice: 'medulla', name: '延髄の外側', artery: '椎骨動脈・後下小脳動脈', grp: ['latmed', 'cerebellar'],
      find: '延髄の後ろ外側です。数ミリの病変のことがあります。',
      key: '{i}の顔と{c}の体で、痛みと温度が分かりにくい。飲み込みにくい',
      sx: [
        { s: '{i}の顔と、{c}の体・手足で、痛みと温度の感覚が鈍い（交代性の感覚障害）', r: ['spLMS'] },
        { s: '飲み込みにくい、声がかすれる、しゃっくりが止まらない', r: ['spLMS', 'kimLMI'] },
        { s: 'めまい、眼振、{i}の手足の失調', r: ['spLMS'] },
        { s: '{i}のまぶたが軽く下がり、瞳が小さい（ホルネル症候群）', r: ['spLMS'] },
        { s: '手足のまひは、ふつう目立たない', r: ['G'] },
      ], tags: 's-face:i1=顔の痛み・温度が鈍い s-limb:c1=手足の痛み・温度が鈍い dysphagia:1 vertigo:1 ataxia:i1 hoarse:2 ptosis:i2 hiccup:2', neg: true,
      tip: 'まひが無いので軽症に見えます。飲み込みの障害を伴いやすいので、水や薬を飲む前に確認が要ります。130例の報告では、15%が動脈の解離によるものでした。', tipr: ['spLMS', 'kimLMI'] },
    { id: 'medMed', slice: 'medulla', name: '延髄の内側', artery: '椎骨動脈・前脊髄動脈の枝', grp: ['lacmotor'],
      find: '延髄の正中に接する、前後に細長い範囲です。',
      key: '{c}の手足のまひと、{i}の舌のまひ',
      sx: [
        { s: '{c}の手足のまひ。86例の91%に運動の障害', r: ['kumralMMI', 'kimMMI'] },
        { s: '{c}の、触った感じや手足の位置の感覚（深部感覚）の低下', r: ['kumralMMI'] },
        { s: '{i}の舌のまひ（舌を出すと{i}へ曲がる）', r: ['kumralMMI', 'G'] },
        { s: 'めまい（59%）', r: ['kimMMI'] },
      ], tags: 'm-arm:c1 m-leg:c1 tongue:i1 s-limb:c2 vertigo:2', neg: true },
    { id: 'pica', slice: 'medulla', name: '小脳の下部', artery: '後下小脳動脈', grp: ['cerebellar', 'latmed'],
      find: '延髄の後ろに見える小脳です。',
      key: '急な回転性めまいと吐き気。まひは無いのに立てない・歩けない',
      sx: [
        { s: '内側の梗塞では、急な回転性めまいと体幹の失調', r: ['barth'] },
        { s: '外側の梗塞では、ふらつきと{i}の手足の失調', r: ['barth', 'leeCb'] },
        { s: '小脳だけの梗塞240例の約11%は、めまいだけだった', r: ['leeCb'] },
      ], tags: 'vertigo:1 gait:1=立てない・歩けない ataxia:i2',
      tip: '広い梗塞では、腫れによる脳幹の圧迫と水頭症が数日のうちに起こることがあります。', tipr: ['leeCb'],
      pit: [{ s: 'メトロニダゾールの脳症では、小脳の歯状核が左右対称に光ることがある', r: ['dwiBeyond'] }] },
  ];

  for (const r of REGIONS) r.tags = r.tags.split(' ').map(t => {
    const m = /^([a-z-]+):([ci]?)([12])([LR]?)(?:=(.+))?$/.exec(t);
    if (!m || !TAGS[m[1]]) throw new Error(r.id + ': tags の書き方 ' + t);
    return { id: m[1], rel: m[2], lv: +m[3], only: m[4], label: m[5] || TAGS[m[1]].short || TAGS[m[1]].name };
  });

  const NEG = { s: '脳幹の梗塞は、発症早期の DWI で光らないことがある。症状があれば、陰性でも梗塞を否定できない', r: ['dwiNeg'] };

  // ---- 文の組み立て
  const JP = { L: '左', R: '右' };
  const other = s => (s === 'L' ? 'R' : 'L');
  function fill(text, side) {
    return text.replace(/\{c\}/g, JP[other(side)]).replace(/\{i\}/g, JP[side]);
  }
  /** 表などで左右を決めずに書くとき */
  function fillGeneric(text) {
    return text.replace(/\{c\}側?/g, '反対側').replace(/\{i\}側?/g, '同じ側');
  }
  const byId = id => REGIONS.find(r => r.id === id);
  const rawKey = (r, side) => (typeof r.key === 'string' ? r.key : r.key[side]);
  const keyOf = (r, side) => fill(rawKey(r, side), side);
  const symptomsOf = (r, side) => r.sx.filter(x => !x.only || x.only === side).map(x => ({ s: fill(x.s, side), r: x.r, only: x.only }));
  /** 病変の側を決めたときの症状。side は症状が出る側（左右の無い症状は ''） */
  const tagsOf = (r, lesion) => r.tags.filter(t => !t.only || t.only === lesion)
    .map(t => Object.assign({}, t, { side: t.rel === 'c' ? other(lesion) : t.rel === 'i' ? lesion : '' })).sort((a, b) => a.lv - b.lv);
  const sidedTag = id => REGIONS.some(r => r.tags.some(t => (TAGS[t.id].as || t.id) === id && t.rel));

  /** 症状から場所を引く。picks = [{ id, side: 'L'|'R'|'' }]。順位や確率は付けず、当てはまる症状の数だけを返す */
  function reverse(picks) {
    const out = [];
    if (picks.length) for (const r of REGIONS) for (const lesion of r.noside ? ['L'] : ['R', 'L']) {
      const tags = tagsOf(r, lesion), hit = [];
      for (const p of picks) { const t = tags.find(x => (TAGS[x.id].as || x.id) === p.id && x.side === p.side); if (t) hit.push(t); }
      if (hit.length) out.push({ id: r.id, side: lesion, hit, all: hit.length === picks.length, main: hit.filter(t => t.lv === 1).length });
    }
    return out.sort((a, b) => b.hit.length - a.hit.length || b.main - a.main);
  }
  const pitfallsOf = r => (r.pit || []).concat(r.neg ? [NEG] : []);
  /** 病変が一方の側にあるとき、症状が左右どちらに出るかで答えが変わる部位か */
  const sided = r => typeof r.key !== 'string' || /\{[ci]\}/.test(r.key);
  const conflict = (a, b) => a.id === b.id || a.grp.some(g => b.grp.includes(g));

  // ---- クイズ（rnd は 0以上1未満を返す関数。テストでは固定の列を渡す）
  function shuffle(a, rnd) {
    const b = a.slice();
    for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
    return b;
  }
  /** kind 'sx' = 位置を見て症状を選ぶ、'loc' = 症状を読んで位置を選ぶ */
  function makeQuestion(region, side, kind, rnd) {
    const pool = shuffle(REGIONS.filter(x => !conflict(x, region)), rnd);
    const picked = [];
    for (const x of pool) {
      if (picked.length === 3) break;
      if (picked.every(y => !conflict(x, y))) picked.push(x);
    }
    const opts = [{ id: region.id, side, ok: true }];
    const flip = typeof region.key === 'string' && sided(region);
    if (flip) opts.push({ id: region.id, side: other(side), ok: false, flipped: true });
    for (const x of picked) if (opts.length < 4) opts.push({ id: x.id, side: rnd() < 0.5 ? 'L' : 'R', ok: false });
    const label = o => {
      const g = byId(o.id);
      return kind === 'sx' ? keyOf(g, o.side) : (g.noside ? '' : JP[o.side] + 'の') + g.name;
    };
    return { id: region.id, side, kind, options: shuffle(opts, rnd).map(o => Object.assign(o, { text: label(o) })) };
  }
  function makeQuiz(n, rnd) {
    return shuffle(REGIONS, rnd).slice(0, n).map((r, i) => makeQuestion(r, rnd() < 0.5 ? 'L' : 'R', i % 2 ? 'loc' : 'sx', rnd));
  }

  return { REFS, SLICES, TAGS, GROUPS, REGIONS, NEG, JP, other, fill, fillGeneric, byId, keyOf, rawKey, symptomsOf, tagsOf, sidedTag, reverse, pitfallsOf, sided, conflict, makeQuestion, makeQuiz };
});
