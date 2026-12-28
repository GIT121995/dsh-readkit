// Original synthetic development cases, v1. No personal or third-party book text.
// Each evidence pair names a required source paragraph and an exact excerpt.
// Repeated phrases may describe different entities. Match the paragraph too.
function chapter(size, entries, lang) {
  return Array.from({ length: size }, (_, i) => entries[i + 1] ??
    (lang === 'zh' ? `档案第${i + 1}条记录了展厅的布置。` : `Entry ${i + 1} describes the gallery layout.`))
}

export const cases = [
  {
    id: 'tail-zh', text: '所有书都可以续借一次。',
    blocks: chapter(260, { 2: '普通图书可续借一次。', 88: '读者可以在线查看预约记录。',
      257: '已有他人预约的图书不能续借。' }, 'zh'),
    required: [[257, '已有他人预约的图书不能续借。']],
  },
  {
    id: 'tail-en', text: 'All tickets are refundable.',
    blocks: chapter(201, { 1: 'Most tickets are refundable.', 201: 'Group tickets are nonrefundable.' }, 'en'),
    required: [[201, 'Group tickets are nonrefundable.']],
  },
  {
    id: 'repeat-zh', text: '南馆周二闭馆。',
    blocks: ['北馆开放时间', '周二闭馆。', '南馆开放时间', '周二闭馆。'],
    required: [[3, '南馆开放时间'], [4, '周二闭馆。']],
  },
  {
    id: 'repeat-en', text: 'The east gate closes at noon.',
    blocks: chapter(225, { 1: 'West gate', 2: 'Closes at noon.', 224: 'East gate', 225: 'Closes at noon.' }, 'en'),
    required: [[224, 'East gate'], [225, 'Closes at noon.']],
  },
  {
    id: 'cause-zh', text: '停电最终导致水位上升。',
    blocks: chapter(210, { 3: '停电导致水泵停机。', 206: '水泵停机使水位上升。' }, 'zh'),
    required: [[3, '停电导致水泵停机。'], [206, '水泵停机使水位上升。']],
  },
  {
    id: 'cause-en', text: 'A storm delayed the delivery.',
    blocks: chapter(12, { 2: 'The storm closed the bridge.', 10: 'The bridge closure delayed the delivery.' }, 'en'),
    required: [[2, 'The storm closed the bridge.'], [10, 'The bridge closure delayed the delivery.']],
  },
  {
    id: 'block-zh', text: '雨天取消活动。',
    blocks: ['参观说明。'.repeat(4800) + '雨天取消活动。'],
    required: [[1, '雨天取消活动。']],
  },
  {
    id: 'block-en', text: 'Members enter free.',
    blocks: ['Members enter free. ' + 'Open daily. '.repeat(2100)],
    required: [[1, 'Members enter free.']],
  },
  {
    id: 'mixed-zh', text: 'The backup runs every Friday.',
    blocks: chapter(24, { 20: '备份任务 backup 每周五执行。' }, 'zh'),
    required: [[20, '备份任务 backup 每周五执行。']],
  },
  {
    id: 'mixed-en', text: '新生可以借用显微镜。',
    blocks: chapter(200, { 200: 'First-year students may borrow microscopes.' }, 'en'),
    required: [[200, 'First-year students may borrow microscopes.']],
  },
  {
    id: 'unknown-zh', text: '预约费是十元。', blocks: ['读者可以在线预约图书。'], required: [],
  },
  {
    id: 'unknown-en', text: 'The museum opens at nine.', blocks: ['The museum is near the park.'], required: [],
  },
]
