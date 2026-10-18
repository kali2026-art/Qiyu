export interface EmojiItem {
  char: string
  keywords: string[]
}

export interface EmojiGroup {
  name: string
  items: EmojiItem[]
}

export const RECENT_EMOJI_KEY = 'ai-chat.recent-emoji'
export const RECENT_EMOJI_LIMIT = 24

export const EMOJI_GROUPS: EmojiGroup[] = [
  {
    name: '常用',
    items: [
      { char: '😀', keywords: ['grin', '笑'] },
      { char: '😄', keywords: ['smile', '开心'] },
      { char: '😁', keywords: ['beaming', '咧嘴'] },
      { char: '😆', keywords: ['laugh', '大笑'] },
      { char: '😅', keywords: ['sweat', '汗'] },
      { char: '🤣', keywords: ['rofl', '笑哭'] },
      { char: '😂', keywords: ['joy', '破涕为笑'] },
      { char: '🙂', keywords: ['slight_smile', '微笑'] },
      { char: '🙃', keywords: ['upside_down', '倒脸'] },
      { char: '😉', keywords: ['wink', '眨眼'] },
      { char: '😊', keywords: ['blush', '害羞'] },
      { char: '😍', keywords: ['heart_eyes', '喜欢'] },
      { char: '🥰', keywords: ['hearts', '爱心'] },
      { char: '😘', keywords: ['kiss', '飞吻'] },
      { char: '😎', keywords: ['sunglasses', '酷'] },
      { char: '🤔', keywords: ['thinking', '思考'] },
      { char: '😴', keywords: ['sleeping', '困'] },
      { char: '😭', keywords: ['sob', '大哭'] },
      { char: '😢', keywords: ['cry', '哭'] },
      { char: '😤', keywords: ['triumph', '哼'] },
      { char: '😡', keywords: ['rage', '生气'] },
      { char: '🥺', keywords: ['pleading', '委屈'] },
      { char: '😱', keywords: ['scream', '惊恐'] },
      { char: '🤯', keywords: ['exploding_head', '震惊'] },
      { char: '🥳', keywords: ['partying', '庆祝'] },
      { char: '🤗', keywords: ['hug', '抱抱'] },
      { char: '🤭', keywords: ['hand_over_mouth', '偷笑'] },
      { char: '😏', keywords: ['smirk', '得意'] },
      { char: '😬', keywords: ['grimacing', '尴尬'] },
      { char: '🫠', keywords: ['melting', '融化'] },
      { char: '🤒', keywords: ['thermometer', '生病'] },
      { char: '🤝', keywords: ['handshake', '握手'] }
    ]
  },
  {
    name: '表情',
    items: [
      { char: '😇', keywords: ['innocent', '天使'] },
      { char: '🤠', keywords: ['cowboy', '牛仔'] },
      { char: '🥲', keywords: ['smiling_tear', '含泪笑'] },
      { char: '😋', keywords: ['yum', '好吃'] },
      { char: '😛', keywords: ['tongue', '吐舌'] },
      { char: '😜', keywords: ['wink_tongue', '调皮'] },
      { char: '🤪', keywords: ['zany', '疯狂'] },
      { char: '🤑', keywords: ['money_mouth', '发财'] },
      { char: '🤓', keywords: ['nerd', '书呆'] },
      { char: '🧐', keywords: ['monocle', '考察'] },
      { char: '😕', keywords: ['confused', '困惑'] },
      { char: '😟', keywords: ['worried', '担心'] },
      { char: '🙁', keywords: ['frown', '难过'] },
      { char: '😮', keywords: ['open_mouth', '惊讶'] },
      { char: '😯', keywords: ['hushed', '安静'] },
      { char: '😲', keywords: ['astonished', '震惊'] },
      { char: '😳', keywords: ['flushed', '脸红'] },
      { char: '🥵', keywords: ['hot', '热'] },
      { char: '🥶', keywords: ['cold', '冷'] },
      { char: '😵', keywords: ['dizzy', '晕'] },
      { char: '🤐', keywords: ['zipper_mouth', '闭嘴'] },
      { char: '🤨', keywords: ['raised_eyebrow', '怀疑'] },
      { char: '😐', keywords: ['neutral', '平静'] },
      { char: '😑', keywords: ['expressionless', '无语'] },
      { char: '😶', keywords: ['no_mouth', '沉默'] },
      { char: '🫡', keywords: ['salute', '敬礼'] },
      { char: '🤫', keywords: ['shushing', '嘘'] },
      { char: '🤥', keywords: ['lying', '撒谎'] },
      { char: '😔', keywords: ['pensive', '失落'] },
      { char: '😞', keywords: ['disappointed', '失望'] },
      { char: '😣', keywords: ['persevere', '忍耐'] },
      { char: '😫', keywords: ['tired', '疲惫'] }
    ]
  },
  {
    name: '手势',
    items: [
      { char: '👍', keywords: ['thumbs_up', '赞'] },
      { char: '👎', keywords: ['thumbs_down', '踩'] },
      { char: '👌', keywords: ['ok', '好的'] },
      { char: '🤌', keywords: ['pinched', '捏'] },
      { char: '✌️', keywords: ['victory', '胜利'] },
      { char: '🤞', keywords: ['crossed_fingers', '祈祷'] },
      { char: '🫰', keywords: ['finger_heart', '比心'] },
      { char: '🤟', keywords: ['love_you', '爱你'] },
      { char: '🤘', keywords: ['metal', '摇滚'] },
      { char: '🤙', keywords: ['call_me', '打电话'] },
      { char: '👈', keywords: ['point_left', '左'] },
      { char: '👉', keywords: ['point_right', '右'] },
      { char: '👆', keywords: ['point_up', '上'] },
      { char: '👇', keywords: ['point_down', '下'] },
      { char: '☝️', keywords: ['index_up', '一'] },
      { char: '✋', keywords: ['raised_hand', '举手'] },
      { char: '🤚', keywords: ['back_hand', '手背'] },
      { char: '🖐️', keywords: ['hand_splayed', '五指'] },
      { char: '🖖', keywords: ['vulcan', '瓦肯'] },
      { char: '👋', keywords: ['wave', '挥手'] },
      { char: '👏', keywords: ['clap', '鼓掌'] },
      { char: '🙌', keywords: ['raised_hands', '欢呼'] },
      { char: '🫶', keywords: ['heart_hands', '爱心手'] },
      { char: '👐', keywords: ['open_hands', '张开手'] },
      { char: '🤲', keywords: ['palms_up', '捧'] },
      { char: '🙏', keywords: ['pray', '感谢'] },
      { char: '✊', keywords: ['fist', '拳头'] },
      { char: '👊', keywords: ['punch', '出拳'] },
      { char: '🫵', keywords: ['point_you', '指你'] },
      { char: '💪', keywords: ['muscle', '加油'] },
      { char: '🦾', keywords: ['mechanical_arm', '机械臂'] },
      { char: '🤳', keywords: ['selfie', '自拍'] }
    ]
  },
  {
    name: '物件',
    items: [
      { char: '❤️', keywords: ['heart', '红心'] },
      { char: '🧡', keywords: ['orange_heart', '橙心'] },
      { char: '💛', keywords: ['yellow_heart', '黄心'] },
      { char: '💚', keywords: ['green_heart', '绿心'] },
      { char: '💙', keywords: ['blue_heart', '蓝心'] },
      { char: '💜', keywords: ['purple_heart', '紫心'] },
      { char: '🖤', keywords: ['black_heart', '黑心'] },
      { char: '🤍', keywords: ['white_heart', '白心'] },
      { char: '💔', keywords: ['broken_heart', '心碎'] },
      { char: '💕', keywords: ['two_hearts', '两颗心'] },
      { char: '💖', keywords: ['sparkling_heart', '闪亮'] },
      { char: '💯', keywords: ['hundred', '满分'] },
      { char: '🔥', keywords: ['fire', '火'] },
      { char: '✨', keywords: ['sparkles', '闪光'] },
      { char: '🎉', keywords: ['tada', '庆祝'] },
      { char: '🎊', keywords: ['confetti', '彩带'] },
      { char: '🌟', keywords: ['star', '星'] },
      { char: '⭐', keywords: ['star2', '星星'] },
      { char: '🌙', keywords: ['moon', '月亮'] },
      { char: '☀️', keywords: ['sun', '太阳'] },
      { char: '🌈', keywords: ['rainbow', '彩虹'] },
      { char: '☕', keywords: ['coffee', '咖啡'] },
      { char: '🍵', keywords: ['tea', '茶'] },
      { char: '🍰', keywords: ['cake', '蛋糕'] },
      { char: '🍜', keywords: ['noodles', '面'] },
      { char: '🍺', keywords: ['beer', '啤酒'] },
      { char: '🎁', keywords: ['gift', '礼物'] },
      { char: '🎵', keywords: ['music', '音乐'] },
      { char: '📌', keywords: ['pin', '图钉'] },
      { char: '💡', keywords: ['bulb', '灯泡'] },
      { char: '✅', keywords: ['check', '完成'] },
      { char: '❌', keywords: ['cross', '失败'] }
    ]
  }
]

export function searchEmoji(query: string): EmojiItem[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  return EMOJI_GROUPS.flatMap((group) => group.items).filter(
    (item) =>
      item.char.includes(needle) ||
      item.keywords.some((keyword) => keyword.toLowerCase().includes(needle))
  )
}

export function loadRecentEmoji(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_EMOJI_KEY)
    if (!raw) return []

    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []

    return parsed
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
      .slice(0, RECENT_EMOJI_LIMIT)
  } catch {
    return []
  }
}

export function pushRecentEmoji(char: string): string[] {
  const next = [char, ...loadRecentEmoji().filter((item) => item !== char)].slice(
    0,
    RECENT_EMOJI_LIMIT
  )

  try {
    window.localStorage.setItem(RECENT_EMOJI_KEY, JSON.stringify(next))
  } catch {
    // 存储不可用时只影响「最近」分组，不影响插入
  }

  return next
}
