/**
 * 大肥鱼的 100 个动作 —— 素材生产的唯一契约。
 *
 * ## 为什么是数据文件而不是脚本里的常量
 *
 * 这批素材要跑 100 次生成、每次 100 秒以上，中途必然会断（断电、OOM、你要关机）。
 * 所以「要做什么」必须是一个**可以随时续跑**的清单，而不是散在循环里的字面量。
 * `gen-actions.mjs` 只负责执行，判断都在这里。
 *
 * ## 字段
 *
 *   id      动作名 = 输出文件名 = 客户端 CLIP_TABLE 的 key。**一旦生成就不能改**，
 *           改了就等于把素材变成孤儿。
 *   body    全身参考图（锁体型/服装/比例），取 .refs/ 里的编号
 *   face    表情参考图（锁表情），可选。**只有情绪类动作才给**——
 *           给了胸像图，H3 会倾向于把构图也变成胸像（见 gen-actions.mjs 头注释）
 *   act     H3 的动作描述。写具体动词和幅度，别写「自然地」这种空话
 *   expr    表情描述，和 face 配套
 *   frames  帧数 @24fps。48=2s（默认），56=2.33s（走路这类需要多一点余量）
 *   loop    是否循环动作。循环的会做首尾交叉淡化
 *   group   语义分组，决定客户端怎么调度它
 *   trig    触发语义 —— 客户端据此决定什么时候播
 *            idle     空闲时会随机出现（companion 活动）
 *            poke     被点击
 *            agent    跟随 agent 状态（working/done/error）
 *            transition 状态切换时播一次
 *
 * ## 关于「保持角色一致性」的三条实操经验
 *
 * 1. **全身动作只用 C04/C05/C06/C07/C23/C27**。这几张是全身立绘，
 *    H3 拿到它们才会画全身。用表情胸像会得到半身。
 * 2. **情绪动作给 face 参考**，让脸部表情有据可依；
 *    但 act 描述里必须仍然写全身动作（手在做什么、身体怎么动），
 *    否则模型会只演脸。
 * 3. **动作幅度要写足**。实测幅度小的动作出来后几乎和 idle 没区别
 *    （inspect-clip.py 的 motion.mid_vs_first < 1.2 就是这个症状）。
 */

/** 100 个动作。顺序即生成顺序（先做核心，再做锦上添花）。 */
export const CATALOG = [
  /* ══════════════════ A. 基础 / 循环（10） ══════════════════ */

  {
    id: 'idle', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 48,
    act:
      'stands in place, breathing gently, blinks slowly once, shifts her weight slightly from side to side, ' +
      'her long sea-blue hair sways softly and settles back, expression calm and content',
  },
  {
    id: 'idle-breathe', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 48,
    act:
      'stands very still and only breathes: her shoulders rise and fall slowly and deeply, her chest lifts, ' +
      'her whale tail drifts up and down with each breath, eyes half closed and relaxed',
  },
  {
    id: 'idle-hum', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 48,
    act:
      'hums a little tune to herself: her head sways gently left and right in rhythm, eyes closed with a ' +
      'soft pleased smile, one foot taps lightly in time, her tail swinging side to side',
  },
  {
    id: 'idle-look-around', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 56,
    act:
      'looks around the room curiously: she turns her head slowly to the left, holds, then turns her head ' +
      'to the right, her eyes scanning, ears swivelling slightly, then faces forward again',
  },
  {
    id: 'idle-sway', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 48,
    act:
      'sways gently from side to side like seaweed in water: her whole body leans left then right, ' +
      'her long hair and skirt trailing behind the motion, hands clasped loosely in front of her',
  },
  {
    id: 'idle-fidget', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 48,
    act:
      'fidgets on the spot: she shifts her weight from one foot to the other, tugs at the hem of her apron ' +
      'with both hands, straightens her headband, small restless movements',
  },
  {
    id: 'idle-stretch-hands', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 48,
    act:
      'stretches her fingers and wrists: she turns her hands over and flexes each finger slowly, ' +
      'then lets her arms drop back to her sides, rolling her shoulders once',
  },
  {
    id: 'idle-tail-wag', group: 'base', trig: 'idle', loop: true, body: 'C06', frames: 48,
    act:
      'seen from behind, her whale tail wags happily from side to side in a wide arc, ' +
      'her shoulders lifting with each wag, the long hair swinging across her back',
  },
  {
    id: 'idle-tiptoe', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 48, placement: 'low',
    act:
      'rises up on her tiptoes and settles back down twice, arms held out slightly for balance, ' +
      'peering upward as if trying to see over something tall',
  },
  {
    id: 'idle-cold', group: 'base', trig: 'idle', loop: true, body: 'C04', frames: 48,
    // ⚠ 这条改过一版：原稿写 "feels a chill ... a small shiver"，
    // 连续 3 次生成都出了白底。原因是 "chill / shiver" 让模型把整幅画面的
    // **色调**也画冷了（淡蓝白），于是绿幕被替换成冷色背景。
    // 现在只描述"抱臂取暖"的身体动作，不提温度、不提发抖，情绪词只留 happy。
    act:
      'hugs her own arms and rubs them briskly up and down, drawing her shoulders up high, ' +
      'then relaxes with a cheerful little nod. Her tail curls in close to her side.',
  },

  /* ══════════════════ B. 移动（14） ══════════════════ */

  {
    id: 'walk-left', group: 'move', trig: 'idle', loop: true, body: 'C05', frames: 48,
    act:
      'walks toward the left of the frame: legs alternate stepping, arms swing naturally, ' +
      'skirt and hair sway with each step, her body stays at the same size and position',
  },
  {
    id: 'walk-right', group: 'move', trig: 'idle', loop: true, body: 'C05', mirror: true, frames: 48,
    act:
      'walks toward the right of the frame: legs alternate stepping, arms swing naturally, ' +
      'skirt and hair sway with each step, her body stays at the same size and position',
  },
  {
    id: 'walk-fast', group: 'move', trig: 'idle', loop: true, body: 'C05', frames: 48,
    act:
      'hurries forward toward the left of the frame with quick brisk steps: her legs move fast, ' +
      'arms pumping, body leaning ahead, hair and skirt flapping behind her',
  },
  {
    id: 'walk-sneak', group: 'move', trig: 'idle', loop: true, body: 'C05', frames: 56,
    act:
      'sneaks forward to the left of the frame: she crouches low and takes slow exaggerated tip-toe steps, ' +
      'shoulders hunched, glancing around warily, hands held up near her chest',
  },
  {
    id: 'walk-back', group: 'move', trig: 'idle', loop: true, body: 'C06', frames: 48,
    act:
      'seen from behind, walks away from the camera: her back view strides forward with steady steps, ' +
      'arms swinging, the big whale tail bobbing, hair swinging across her back',
  },
  {
    id: 'walk-proud', group: 'move', trig: 'idle', loop: true, body: 'C05', frames: 48,
    act:
      'walks to the left of the frame with a proud strut: chin lifted high, chest out, one hand on her hip, ' +
      'the other swinging, her tail held up jauntily, each step confident',
  },
  {
    id: 'run', group: 'move', trig: 'idle', loop: true, body: 'C04', frames: 48, placement: 'low',
    act:
      'runs on the spot: knees lifting high, arms pumping hard, body leaning forward, her hair and skirt ' +
      'streaming backward, mouth open with the effort, tail flicking behind',
  },
  {
    id: 'hop', group: 'move', trig: 'idle', loop: true, body: 'C04', frames: 48, placement: 'low',
    act:
      'hops up and down on the spot: she bends her knees, springs up so both feet leave the ground, ' +
      'arms lifting, and lands softly, repeating twice, her tail bouncing',
  },
  {
    id: 'jump', group: 'move', trig: 'poke', body: 'C04', frames: 48, placement: 'low',
    act:
      'jumps straight up in surprise: she startles, bends her knees and leaps into the air with both arms ' +
      'flung upward, her hair flying up, then lands and settles back down',
  },
  {
    id: 'spin', group: 'move', trig: 'idle', body: 'C04', frames: 56,
    act:
      'spins around on the spot once: she turns her whole body a full circle, her skirt flaring out wide ' +
      'and her long hair sweeping around her, arms held out, then she stops facing forward',
  },
  {
    id: 'turn-around', group: 'move', trig: 'idle', body: 'C04', frames: 56,
    act:
      'turns around slowly to look behind her: her body rotates until she faces away from the camera, ' +
      'then turns back again to face front, hair swinging across the turn',
  },
  {
    id: 'crawl', group: 'move', trig: 'idle', loop: true, body: 'C04', frames: 48,
    act:
      'crawls forward low on the ground toward the left: she is down on her hands and knees, moving ' +
      'slowly with her head down, her big tail dragging behind her',
  },
  {
    id: 'stumble', group: 'move', trig: 'poke', body: 'C04', frames: 48,
    act:
      'trips and stumbles forward: she catches her foot, lurches ahead with arms flailing, ' +
      'nearly falls, then straightens up and steadies herself with a relieved breath',
  },
  {
    id: 'backpedal', group: 'move', trig: 'poke', body: 'C04', frames: 48,
    act:
      'recoils backward in alarm: she leans her whole body back and takes several quick steps backward, ' +
      'hands raised defensively in front of her face',
  },

  /* ══════════════════ C. 情绪（22） ══════════════════ */

  {
    id: 'laugh', group: 'emotion', trig: 'agent', body: 'C04', face: 'C10', frames: 48,
    act:
      'laughs happily: eyes curve into crescent shapes, mouth opens wide in a bright laugh, eyebrows ' +
      'lift, her shoulders bounce with laughter and the whale tail swings',
    expr: 'happy open-mouthed laugh, crescent-shaped smiling eyes, raised eyebrows',
  },
  {
    id: 'shy', group: 'emotion', trig: 'poke', body: 'C04', face: 'C84', frames: 48,
    act:
      'becomes shy: both cheeks flush deeply pink, her gaze drops and darts away, she clasps her hands ' +
      'together in front of her chest and tilts her head down slightly',
    expr: 'blushing cheeks, eyes glancing away downward, small pursed mouth',
  },
  {
    id: 'surprised', group: 'emotion', trig: 'poke', body: 'C04', face: 'C17', frames: 48,
    act:
      'is startled: eyes go wide, eyebrows shoot up, her mouth opens into a small round shape, her body ' +
      'leans back slightly and both hands come up near her chest',
    expr: 'wide surprised eyes, raised eyebrows, small round open mouth',
  },
  {
    id: 'sleepy', group: 'emotion', trig: 'agent', body: 'C04', face: 'C78', frames: 48,
    act:
      'is drowsy: eyes half closed, she yawns and rubs one eye with the back of her hand, her head ' +
      'tips to one side, shoulders drop',
    expr: 'half-closed sleepy eyes, small yawn, drowsy and soft',
  },
  {
    id: 'smug', group: 'emotion', trig: 'agent', body: 'C21', face: 'C82', frames: 48,
    act:
      'looks smug: she lifts her chin, closes her eyes in a soft proud hum, puts one hand on her hip ' +
      'and puffs out her chest',
    expr: 'chin raised, eyes closed in a smug smile, proud',
  },
  {
    id: 'jealous', group: 'emotion', trig: 'agent', body: 'C04', face: 'C15', frames: 48,
    act:
      'pouts jealously: cheeks puff out, her eyes slide to one side away from the camera, brows knit, ' +
      'arms crossed over her chest',
    expr: 'puffed cheeks, eyes looking away sideways, knitted brows',
  },
  {
    id: 'sad', group: 'emotion', trig: 'agent', body: 'C04', face: 'C80', frames: 48,
    act:
      'is moved to tears: eyes well up and sparkle, a tear runs down one cheek, the corners of her ' +
      'mouth tremble upward in a crying smile, cheeks flushed',
    expr: 'teary sparkling eyes, trembling smile, flushed cheeks',
  },
  {
    id: 'angry', group: 'emotion', trig: 'agent', body: 'C04', face: 'C15', frames: 48,
    act:
      'is angry: her brows draw down hard, cheeks puff with held breath, she stamps one foot and clenches ' +
      'both fists at her sides, her tail lashing once',
    expr: 'furious frown, lowered brows, tightly closed mouth',
  },
  {
    id: 'cry', group: 'emotion', trig: 'agent', body: 'C04', face: 'C80', frames: 56,
    act:
      'bursts into tears: her face crumples, both hands come up to cover her eyes, her shoulders shake ' +
      'with sobs, tears streaming down her cheeks',
    expr: 'crying face, eyes squeezed shut with tears, open trembling mouth',
  },
  {
    id: 'confused', group: 'emotion', trig: 'agent', body: 'C04', frames: 48,
    act:
      'looks confused: she tilts her head far to one side, one eyebrow raised, blinking several times ' +
      'slowly, one hand scratching the back of her head',
  },
  {
    id: 'worried', group: 'emotion', trig: 'agent', body: 'C04', frames: 48,
    act:
      'looks worried: her brows tilt upward in the middle, she bites her lower lip, both hands wringing ' +
      'together in front of her waist, glancing from side to side',
  },
  {
    id: 'nervous', group: 'emotion', trig: 'agent', body: 'C04', frames: 56,
    act:
      'is nervous: she shifts her weight rapidly, wrings her hands, her eyes darting about, ' +
      'a strained little smile, tail tucked low',
  },
  {
    id: 'embarrassed', group: 'emotion', trig: 'poke', body: 'C04', face: 'C84', frames: 48,
    act:
      'is embarrassed: her whole face goes red, she waves both hands in front of her face as if to wave ' +
      'the feeling away, then covers her cheeks with both palms',
    expr: 'deeply blushing face, wide eyes, flustered',
  },
  {
    id: 'grateful', group: 'emotion', trig: 'poke', body: 'C04', frames: 48,
    act:
      'shows gratitude: she places one hand over her heart, bows her head deeply, then looks up with ' +
      'warmly shining eyes, her tail curling contentedly',
  },
  {
    id: 'excited', group: 'emotion', trig: 'agent', body: 'C04', frames: 48, placement: 'low',
    act:
      'is excited: she bounces on her toes several times, both fists pumping in the air, eyes sparkling ' +
      'wide, her tail whipping from side to side',
  },
  {
    id: 'proud', group: 'emotion', trig: 'agent', body: 'C04', frames: 48,
    act:
      'stands proud: she plants both hands on her hips, throws her shoulders back and beams straight at ' +
      'the camera with a confident smile, chin raised',
  },
  {
    id: 'relieved', group: 'emotion', trig: 'agent', body: 'C04', frames: 48,
    act:
      'sighs in relief: her whole body drops and relaxes, shoulders sagging, she lets out a long slow ' +
      'breath with eyes closed, then smiles softly',
  },
  {
    id: 'bored', group: 'emotion', trig: 'agent', body: 'C04', frames: 56,
    act:
      'is bored: she props her chin on one hand and sighs heavily, her eyes half lidded and drifting, ' +
      'her tail hanging limp, one foot scuffing the ground',
  },
  {
    id: 'scared', group: 'emotion', trig: 'poke', body: 'C04', face: 'C17', frames: 56,
    act:
      'is frightened: she cowers down small, both hands clasped over her mouth, eyes huge and round, ' +
      'her whole body trembling, tail wrapped around her legs',
    expr: 'terrified wide eyes, hands over mouth, pale shocked face',
  },
  {
    id: 'disgusted', group: 'emotion', trig: 'agent', body: 'C04', frames: 48,
    act:
      'looks disgusted: her nose wrinkles and her head jerks back and away, one hand raised to fan the ' +
      'air in front of her face, brows deeply furrowed',
  },
  {
    id: 'stubborn', group: 'emotion', trig: 'agent', body: 'C04', frames: 56,
    act:
      'is stubborn: she turns her head sharply away with a huff, crosses both arms tightly, ' +
      'plants her feet apart and refuses to look at the camera',
  },
  {
    id: 'moved', group: 'emotion', trig: 'agent', body: 'C04', face: 'C80', frames: 56,
    act:
      'is deeply moved: her eyes shine with welling tears that do not fall, she presses both hands to her ' +
      'chest and gives a small unsteady smile, tail curling softly',
    expr: 'shining tearful eyes, gentle touched smile',
  },

  /* ══════════════════ D. 表情 / 头部微动作（12） ══════════════════ */

  {
    id: 'nod', group: 'gesture', trig: 'agent', body: 'C04', frames: 48,
    act:
      'nods her head slowly and clearly three times in agreement, eyes meeting the camera, ' +
      'a small pleased smile, her tail bobbing with each nod',
  },
  {
    id: 'shake-head', group: 'gesture', trig: 'agent', body: 'C04', frames: 48,
    act:
      'shakes her head firmly from side to side twice in refusal, hair swinging across her face, ' +
      'her mouth set in a small frown',
  },
  {
    id: 'tilt-head', group: 'gesture', trig: 'idle', body: 'C04', frames: 48,
    act:
      'tilts her head far over to one shoulder with curiosity, holding it, then brings it back level, ' +
      'one ear drooping and the other perking up, blinking once',
  },
  {
    id: 'look-up', group: 'gesture', trig: 'idle', body: 'C04', frames: 48, placement: 'low',
    act:
      'gazes upward at something above her: she leans her head back and looks up, mouth falling ' +
      'slightly open in wonder, her tail lifting',
  },
  {
    id: 'look-down', group: 'gesture', trig: 'idle', body: 'C04', frames: 48,
    act:
      'looks down at the floor: she bows her head and stares downward, one hand reaching down slightly ' +
      'as if to touch something there',
  },
  {
    id: 'blink-slow', group: 'gesture', trig: 'idle', body: 'C04', frames: 48,
    act:
      'closes her eyes in a long slow blink, holds them shut for a moment, then opens them again, ' +
      'her whole face relaxing and softening',
  },
  {
    id: 'wink', group: 'gesture', trig: 'poke', body: 'C04', frames: 48,
    act:
      'winks playfully at the camera: one eye closes in a wink while the corner of her mouth lifts, ' +
      'she tilts her head and raises one hand in a small point',
  },
  {
    id: 'puff-cheeks', group: 'gesture', trig: 'poke', body: 'C04', frames: 48,
    act:
      'puffs both cheeks out full of held breath, holds them round for a beat, then lets the air out ' +
      'with a small pop, her tail flicking',
  },
  {
    id: 'yawn', group: 'gesture', trig: 'agent', body: 'C04', face: 'C78', frames: 48,
    act:
      'yawns hugely: her mouth opens very wide, eyes squeezing shut, one hand covering her mouth, ' +
      'then she stretches both arms overhead and relaxes',
    expr: 'wide yawning mouth, eyes squeezed shut, sleepy',
  },
  {
    id: 'sneeze', group: 'gesture', trig: 'poke', body: 'C04', frames: 48,
    act:
      'sneezes suddenly: her head snaps forward, eyes squeeze shut, she turns her head aside and ' +
      'covers her nose with the crook of her arm, then sniffs and blinks',
  },
  {
    id: 'hum-note', group: 'gesture', trig: 'idle', body: 'C04', frames: 48,
    act:
      'sings a single note softly: her mouth opens in a small o shape, her chin lifts slightly, ' +
      'and her tail sways gently to the sound',
  },
  {
    id: 'listen', group: 'gesture', trig: 'idle', body: 'C04', frames: 48,
    act:
      'listens intently to something: she cocks her head toward one side, one ear pricking up, ' +
      'eyes widening slightly, perfectly still except for a tiny tail twitch',
  },

  /* ══════════════════ E. 交互 / 手势（22） ══════════════════ */

  {
    id: 'greet', group: 'interact', trig: 'poke', body: 'C23', frames: 48,
    act:
      'raises her right hand and waves cheerfully three times with a bright smile, head tilts slightly, ' +
      'the whale tail swings happily, then her hand comes back down',
  },
  {
    id: 'wave-both', group: 'interact', trig: 'poke', body: 'C04', frames: 48, placement: 'low',
    act:
      'waves with both hands up high above her head, waving them alternately, big open smile, ' +
      'bouncing slightly on her toes with the effort',
  },
  {
    id: 'talk', group: 'interact', trig: 'agent', loop: true, body: 'C04', frames: 72,
    act:
      'speaks with a lively expression, mouth moving as she talks, tilting her head from side to side, ' +
      'occasionally blinking and gesturing slightly with one hand',
  },
  {
    id: 'think', group: 'interact', trig: 'agent', loop: true, body: 'C07', frames: 48,
    act:
      'tilts her head and looks upward thoughtfully, one hand raised near her chin, blinking slowly, ' +
      'her tail curling slightly',
  },
  {
    id: 'think-hard', group: 'interact', trig: 'agent', loop: true, body: 'C07', frames: 56,
    act:
      'thinks very hard: she screws up her face and presses both fists against her temples, ' +
      'her eyes squeezed shut, then relaxes with a frustrated puff of breath',
  },
  {
    id: 'heart-hands', group: 'interact', trig: 'poke', body: 'C04', frames: 48,
    act:
      'raises both hands and forms a small heart shape with her fingertips above her chest, ' +
      'tilting her head with a sweet shy smile, then lowers her hands',
    expr: 'soft happy smile with slightly blushing cheeks, eyes curved warmly',
  },
  {
    id: 'thumbs-up', group: 'interact', trig: 'agent', body: 'C04', frames: 48,
    act:
      'gives a big thumbs up with one hand held out toward the camera, grinning confidently, ' +
      'the other hand on her hip, tail swishing',
  },
  {
    id: 'point', group: 'interact', trig: 'poke', body: 'C04', frames: 48,
    act:
      'points clearly at something to the side: her arm extends straight out, index finger out, ' +
      'her eyes following the direction, body turning slightly that way',
  },
  {
    id: 'clap', group: 'interact', trig: 'agent', body: 'C04', frames: 48,
    act:
      'claps her hands together happily several times, a delighted open smile on her face, ' +
      'bouncing slightly on each clap, tail wagging',
  },
  {
    id: 'bow', group: 'interact', trig: 'poke', body: 'C04', frames: 56,
    act:
      'gives a polite formal bow: she folds both hands in front of her waist, bends forward at the waist ' +
      'and holds for a beat, then rises back up with a small smile',
  },
  {
    id: 'salute', group: 'interact', trig: 'poke', body: 'C04', frames: 48,
    act:
      'snaps a cute military salute: she brings one hand up to her forehead, back straight, ' +
      'chin up with a determined grin, then drops the hand',
  },
  {
    id: 'handshake', group: 'interact', trig: 'poke', body: 'C04', frames: 48,
    act:
      'extends her right hand forward as if to shake hands with the viewer, holding it out and ' +
      'shaking it up and down twice with a warm smile',
  },
  {
    id: 'high-five', group: 'interact', trig: 'poke', body: 'C04', frames: 48, placement: 'low',
    act:
      'raises one palm up high toward the camera for a high five, grinning widely, leaning forward ' +
      'with expectation, then pulls her hand back delightedly',
  },
  {
    id: 'cheer', group: 'interact', trig: 'agent', body: 'C04', frames: 48, placement: 'low',
    act:
      'cheers with both arms flung up in a V, jumping once off the ground with excitement, ' +
      'mouth open in a joyful shout, hair flying',
  },
  {
    id: 'pray-wish', group: 'interact', trig: 'poke', body: 'C04', frames: 56,
    act:
      'closes her eyes and presses both palms together in front of her chest as if making a wish, ' +
      'head bowing slightly, then opens her eyes with a hopeful smile',
  },
  {
    id: 'beckon', group: 'interact', trig: 'poke', body: 'C04', frames: 48,
    act:
      'beckons the viewer closer: she holds one hand out palm up and curls her fingers inward twice, ' +
      'leaning her head toward them with a conspiratorial smile',
  },
  {
    id: 'facepalm', group: 'interact', trig: 'agent', body: 'C04', frames: 48,
    act:
      'slaps her own forehead with one palm in exasperation, head tipping back, eyes closed, ' +
      'a long sigh, then her hand slides down her face',
  },
  {
    id: 'scratch-head', group: 'interact', trig: 'agent', body: 'C04', frames: 48,
    act:
      'scratches the back of her head with one hand in puzzlement, head tilting to the side, ' +
      'an uncertain crooked smile, tail curling questioningly',
  },
  {
    id: 'rub-eyes', group: 'interact', trig: 'agent', body: 'C04', frames: 48,
    act:
      'rubs both eyes with her knuckles like she just woke up, then blinks hard twice and focuses ' +
      'on the camera, hair slightly mussed',
  },
  {
    id: 'count-fingers', group: 'interact', trig: 'idle', body: 'C04', frames: 56,
    act:
      'counts on her fingers: she holds one hand up in front of her face and taps each finger in turn ' +
      'with the index finger of her other hand, mouth moving silently',
  },
  {
    id: 'tick-check', group: 'interact', trig: 'poke', body: 'C04', frames: 48,
    act:
      'draws a tick mark in the air with one finger, then claps once and nods in satisfaction, ' +
      'a proud little smile',
  },
  {
    id: 'applause', group: 'interact', trig: 'agent', body: 'C04', frames: 56, placement: 'low',
    act:
      'applauds with both hands raised high, clapping enthusiastically and repeatedly, ' +
      'a big bright smile, bobbing her whole body with the rhythm',
  },

  /* ══════════════════ F. agent 状态反应（8） ══════════════════ */

  {
    id: 'working-hum', group: 'agent', trig: 'agent', loop: true, body: 'C04', frames: 56,
    act:
      'works away busily at something invisible in front of her: both hands moving in small precise ' +
      'motions, eyes focused downward, occasionally nodding to herself',
  },
  {
    id: 'typing', group: 'agent', trig: 'agent', loop: true, body: 'C04', frames: 56,
    act:
      'types on an invisible keyboard in the air in front of her: both hands held up and fingers ' +
      'tapping rapidly, eyes fixed forward, leaning in slightly',
  },
  {
    id: 'reading', group: 'agent', trig: 'agent', loop: true, body: 'C04', frames: 56,
    act:
      'reads something invisible held in both hands: her eyes track left to right, then she turns ' +
      'an invisible page and continues, her tail swaying absently',
  },
  {
    id: 'done-stretch', group: 'agent', trig: 'agent', body: 'C04', frames: 56, placement: 'low',
    act:
      'finishes a task and stretches with relief: both arms reach up high overhead, she arches her back, ' +
      'eyes closed, then drops her arms and smiles at the camera',
  },
  {
    id: 'error-shrug', group: 'agent', trig: 'agent', body: 'C04', frames: 48,
    act:
      'shrugs helplessly: both shoulders lift high and her palms turn up at her sides, her mouth ' +
      'twisting into a sorry grimace, tail drooping',
  },
  {
    id: 'loading-wait', group: 'agent', trig: 'agent', loop: true, body: 'C04', frames: 56,
    act:
      'waits impatiently: she taps one foot rapidly, folds and unfolds her arms, looks off to one side ' +
      'and sighs, then checks the invisible thing in front of her again',
  },
  {
    id: 'success-pose', group: 'agent', trig: 'agent', body: 'C04', frames: 48, placement: 'low',
    act:
      'strikes a triumphant victory pose: one fist raised to the sky, the other on her hip, ' +
      'legs planted wide, a huge confident grin',
  },
  {
    id: 'fail-slump', group: 'agent', trig: 'agent', body: 'C04', frames: 56,
    act:
      'slumps in defeat: her shoulders drop, her head hangs down, both arms dangle limp at her sides, ' +
      'and she lets out a defeated sigh, tail flat on the ground',
  },

  /* ══════════════════ G. 姿势 / 坐卧（8） ══════════════════ */

  {
    id: 'sit', group: 'pose', trig: 'idle', loop: true, body: 'C27', frames: 48,
    act:
      'sits on the ground hugging her knees: arms wrap around her drawn-up knees, chin rests near the ' +
      'knees, body leans slightly forward, she blinks slowly',
  },
  {
    id: 'sit-swing', group: 'pose', trig: 'idle', loop: true, body: 'C27', frames: 56,
    act:
      'sits with her legs stretched out and swings both feet alternately, hands braced behind her, ' +
      'looking up at the camera with a relaxed smile',
  },
  {
    id: 'sit-hug-tail', group: 'pose', trig: 'idle', loop: true, body: 'C27', frames: 56,
    act:
      'sits curled up hugging her own big whale tail against her chest like a pillow, chin resting on it, ' +
      'eyes contentedly half closed',
  },
  {
    id: 'kneel', group: 'pose', trig: 'idle', loop: true, body: 'C04', frames: 56,
    act:
      'kneels down on the floor and settles onto her heels, hands resting on her thighs, back straight, ' +
      'looking calmly ahead, tail curled around her side',
  },
  {
    id: 'lie-down', group: 'pose', trig: 'idle', body: 'C04', frames: 56,
    act:
      'lies down on the ground on her side, tucking one arm under her head, her big tail curling up ' +
      'beside her, eyes closing softly',
  },
  {
    id: 'sleeping', group: 'pose', trig: 'idle', loop: true, body: 'C04', frames: 56,
    act:
      'sleeps curled up on her side: her body rises and falls with slow deep breathing, ' +
      'eyes fully closed, one small hand tucked under her cheek, tail draped over herself',
  },
  {
    id: 'wake-up', group: 'pose', trig: 'poke', body: 'C04', frames: 56,
    act:
      'wakes up from sleep: she stirs, rubs her eyes, pushes herself up to sitting, stretches her arms ' +
      'overhead, and blinks groggily at the camera',
  },
  {
    id: 'get-up', group: 'pose', trig: 'poke', body: 'C04', frames: 56,
    act:
      'pushes herself up from the floor to standing: one knee up, hand on the ground, then rises ' +
      'to her full height and dusts off her skirt',
  },

  /* ══════════════════ H. 环境 / 氛围（4） ══════════════════ */

  {
    id: 'look-out-window', group: 'ambient', trig: 'idle', loop: true, body: 'C05', frames: 56,
    act:
      'gazes out of an invisible window to the left: her head is turned in profile, she leans slightly ' +
      'forward, one hand resting flat against the invisible glass, a wistful soft expression',
  },
  {
    id: 'daydream', group: 'ambient', trig: 'idle', loop: true, body: 'C04', frames: 56,
    act:
      'daydreams with a faraway look: her eyes go unfocused and drift upward, a slow dreamy smile ' +
      'spreads across her face, her tail swaying lazily',
  },
  {
    id: 'listen-music', group: 'ambient', trig: 'idle', loop: true, body: 'C04', frames: 56,
    act:
      'listens to music and grooves: she sways her hips and bobs her head to an unheard beat, ' +
      'eyes closed, one hand raised and moving to the rhythm',
  },
  {
    id: 'cold-breathe', group: 'ambient', trig: 'idle', loop: true, body: 'C04', frames: 56,
    act:
      'blows on her cold hands: she cups both hands in front of her mouth and breathes warm air into ' +
      'them, then rubs them together, a small puff of visible breath',
  },
]

/** 按 id 建索引（短片）。 */
export const CATALOG_BY_ID = new Map(CATALOG.map((a) => [a.id, a]))

/* ═══════════════════════════════════════════════════════════════════════
 * 长动作（5–10 秒）—— 交互 + 场景小剧场
 *
 * ## 为什么长片要单独一套设计
 *
 * 2 秒片能演「一个动作」；6~8 秒要撑住，必须是**有起承转合的段落**。
 * 直接拿 2 秒的文案拉长，模型会在后半段重复同一个动作、或者演到一半
 * 无事可做。实测（.bench/long-8s.mp4）证明这个担心是多余的——
 * H3 的 length 训练范围本来就是 124~362 帧（5~15 秒），
 * 给它一段有层次的动作 prose，它全程都有事做，帧间差从 2.27 到 2.98 均匀。
 *
 * ## 字段（在基础字段之外）
 *
 *   frames   按时长给：seconds × 24。**不固定**，按场景需要定
 *            （打哈欠 5 秒够了，硬撑到 8 秒就是注水）
 *   beats    动作的段落分解。写 prose 时按这个顺序展开，
 *            每一拍都要有具体动词，这是长片不塌的关键
 *   fade     loop: true 时的交叉淡化帧数（默认 12）
 *
 * ## 命名
 *
 * `<类别>-<动作>-<时长>s`，例如 `int-greet-full-7s`。
 * 时长进文件名是为了**一眼知道这条片子演多久**——
 * 长片和短片混放时，光看名字分不出要等 2 秒还是 8 秒。
 * ⚠ 文件名的时长必须与 frames/24 一致，gen-actions 会校验。
 * ═══════════════════════════════════════════════════════════════════════ */

/** 时长(秒) → 帧数。H3 步进是 17，但实际接受任意整数，这里按 24fps 取整。 */
const sec = (s) => Math.round(s * 24)

export const LONG_CATALOG = [
  /* ══════════════════ 交互（15） ══════════════════ */

  {
    id: 'int-greet-full-7s', group: 'interact-long', trig: 'poke',
    body: 'C23', frames: sec(7),
    beats: ['招手', '比心', '送飞吻'],
    act:
      'raises her right hand and waves cheerfully two times with a bright smile, ' +
      'then brings both hands together and forms a small heart shape with her fingertips above her chest, ' +
      'tilting her head with a shy sweet smile, then lifts one hand to her lips and blows a kiss ' +
      'toward the camera, her tail swinging happily the whole time',
  },
  {
    id: 'int-wave-approach-6s', group: 'interact-long', trig: 'poke',
    body: 'C05', frames: sec(6),
    beats: ['远处挥手', '走近', '停下鞠躬'],
    act:
      'waves at the camera from a distance with one hand held high, then walks forward toward the camera ' +
      'with light steps, her skirt and hair swaying, then stops and gives a small polite bow ' +
      'with both hands folded in front of her waist, smiling as she straightens up',
  },
  {
    id: 'int-explain-8s', group: 'interact-long', trig: 'agent',
    body: 'C04', frames: sec(8),
    beats: ['比划讲解', '转身指某处', '转回来点头'],
    act:
      'explains something with both hands moving in clear illustrative gestures as if describing a shape, ' +
      'then turns her body to one side and points at something off-screen with her index finger, ' +
      'then turns back to face the camera and nods firmly with a satisfied smile',
  },
  {
    id: 'int-cheer-lead-6s', group: 'interact-long', trig: 'agent',
    body: 'C04', frames: sec(6),
    beats: ['拍手两下', '双手举起', '招呼一起'],
    act:
      'claps her hands together twice with a bright open smile, then throws both arms up high above her head ' +
      'in a cheer, bouncing once on her toes, then lowers her arms and beckons toward the camera ' +
      'with both hands as if inviting the viewer to join in',
  },
  {
    id: 'int-comfort-8s', group: 'interact-long', trig: 'poke',
    body: 'C04', face: 'C80', frames: sec(8),
    beats: ['伸手轻拍', '摸摸头', '抱一下', '放开微笑'],
    act:
      'reaches one hand forward and pats gently twice as if comforting someone, then raises that hand ' +
      'to stroke downward softly as if patting a head, then opens both arms wide and hugs an invisible ' +
      'person close, then pulls back and smiles warmly with her head tilted',
    expr: 'gentle comforting smile, soft warm eyes',
  },
  {
    id: 'int-listen-nod-7s', group: 'interact-long', trig: 'agent',
    body: 'C04', frames: sec(7),
    beats: ['侧头听', '点头两次', '表示理解', '微笑'],
    act:
      'tilts her head to one side and listens attentively with her eyes slightly wide, ' +
      'then nods slowly twice with a thoughtful expression, then places one hand on her chest ' +
      'and nods once more in understanding, finally breaking into a warm smile',
  },
  {
    id: 'int-offer-hand-6s', group: 'interact-long', trig: 'poke',
    body: 'C04', frames: sec(6),
    beats: ['伸手', '等待', '握住', '轻轻晃'],
    act:
      'extends her right hand forward toward the camera with the palm open, holds it there waiting ' +
      'with an expectant hopeful look, then closes her fingers as if taking a hand, ' +
      'and shakes it gently up and down twice with a delighted smile',
  },
  {
    id: 'int-goodnight-7s', group: 'interact-long', trig: 'agent',
    body: 'C04', frames: sec(7),
    beats: ['挥手', '打哈欠', '躺下', '闭眼'],
    act:
      'waves goodbye softly at the camera with a tired smile, then yawns widely with one hand covering ' +
      'her mouth, then lowers herself down to lie on her side with her tail curling up beside her, ' +
      'and finally closes her eyes, her breathing slowing',
  },
  {
    id: 'int-apologize-6s', group: 'interact-long', trig: 'agent',
    body: 'C04', face: 'C80', frames: sec(6),
    beats: ['双手合十', '低头', '抬眼偷看', '不好意思笑'],
    act:
      'presses both palms together in front of her chest in an apologetic gesture, then bows her head low, ' +
      'holds for a moment, then peeks up at the camera with one eye, then straightens and gives ' +
      'an embarrassed sheepish smile, one hand rubbing the back of her neck',
    expr: 'apologetic worried eyes glancing up, small awkward smile',
  },
  {
    id: 'int-think-aloud-8s', group: 'interact-long', trig: 'agent',
    body: 'C07', frames: sec(8),
    beats: ['摸下巴', '眼睛左右看', '竖起手指', '点头'],
    act:
      'rests her chin on one hand with her eyes looking upward in thought, then her eyes dart left and right ' +
      'as if comparing options, then she suddenly raises one index finger in the air with a bright ' +
      'realization, then nods twice decisively with a pleased smile',
  },
  {
    id: 'int-present-7s', group: 'interact-long', trig: 'agent',
    body: 'C04', frames: sec(7),
    beats: ['手掌摊开指向一侧', '另一只手也展开', '微微欠身'],
    act:
      'sweeps one arm out to the side with the palm open as if presenting something on display, ' +
      'then brings the other arm out to the other side so both are spread wide, then bends forward ' +
      'slightly in a graceful presenting gesture, smiling proudly at the camera',
  },
  {
    id: 'int-shake-hands-long-6s', group: 'interact-long', trig: 'poke',
    body: 'C04', frames: sec(6),
    beats: ['伸手', '握手', '两手包住', '松开'],
    act:
      'extends her right hand forward for a handshake, shakes it firmly up and down three times, ' +
      'then brings her left hand over to cup the handshake warmly, then releases and steps back ' +
      'with a friendly nod',
  },
  {
    id: 'int-scold-7s', group: 'interact-long', trig: 'agent',
    body: 'C04', face: 'C15', frames: sec(7),
    beats: ['叉腰', '伸手指点', '摇头', '软化'],
    act:
      'plants both hands on her hips and frowns at the camera, then raises one index finger and wags it ' +
      'twice in a scolding gesture, then shakes her head firmly from side to side, then finally ' +
      'softens into a reluctant forgiving smile',
    expr: 'stern frowning scold, lowered brows',
  },
  {
    id: 'int-praise-6s', group: 'interact-long', trig: 'agent',
    body: 'C04', frames: sec(6),
    beats: ['竖起大拇指', '拍手', '双手合十道谢'],
    act:
      'gives a big thumbs up with one hand held out toward the camera with a wide grin, ' +
      'then claps her hands together several times enthusiastically, then presses both palms together ' +
      'and bows her head slightly in a grateful gesture, tail wagging',
  },
  {
    id: 'int-tuck-in-8s', group: 'interact-long', trig: 'agent',
    body: 'C04', frames: sec(8),
    beats: ['拉被子', '掖一角', '拍拍', '轻声道晚安'],
    act:
      'reaches down and pulls an invisible blanket up over someone, then carefully tucks the corner ' +
      'in at the side with both hands, then pats the surface twice gently, then leans back with ' +
      'her hands together beside her cheek in a goodnight gesture, smiling softly',
  },

  /* ══════════════════ 场景小剧场（15） ══════════════════ */

  {
    id: 'scene-chase-tail-6s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(6),
    beats: ['发现尾巴', '追着转圈', '抓不到', '生气'],
    act:
      'suddenly notices her own big whale tail, her eyes going wide with curiosity, then spins around ' +
      'in a circle trying to catch it with both hands, her skirt flaring, then stops dizzy and ' +
      'misses, then stamps one foot with a puffed-cheek pout',
  },
  {
    id: 'scene-notice-user-5s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(5),
    beats: ['发呆', '突然看向镜头', '凑近', '挥手'],
    act:
      'stands idly gazing off to one side with a blank expression, then suddenly turns her head ' +
      'to look straight at the camera with wide surprised eyes, then leans in closer toward the viewer, ' +
      'then raises one hand and waves with a happy smile',
  },
  {
    id: 'scene-mirror-7s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(7),
    beats: ['整理头发', '左右看', '摆姿势', '满意'],
    act:
      'smooths her long hair down with both hands and adjusts her white lace headband, then turns her head ' +
      'left and then right checking her reflection, then strikes a cute pose with one hand on her hip ' +
      'and the other near her cheek, then nods at herself in satisfaction',
  },
  {
    id: 'scene-fall-asleep-8s', group: 'scene-long', trig: 'idle',
    body: 'C04', face: 'C78', frames: sec(8),
    beats: ['坐着', '点头打瞌睡', '猛醒', '又慢慢闭上眼'],
    act:
      'sits quietly with her hands in her lap, then her head starts to droop and bobs down twice ' +
      'as she dozes off, then her head jerks back up suddenly with her eyes wide, then her eyelids ' +
      'grow heavy again and slowly close as she settles back down',
    expr: 'sleepy drooping eyelids, brief startled wide eyes',
  },
  {
    id: 'scene-rain-window-8s', group: 'scene-long', trig: 'idle',
    body: 'C05', frames: sec(8),
    beats: ['看窗外', '伸手接雨', '看一眼手心', '收回'],
    act:
      'gazes out of an invisible window in profile with a wistful expression, then reaches one hand ' +
      'forward as if letting raindrops fall onto her palm, then lifts her palm up close to her face ' +
      'and looks at it curiously, then pulls her hand back and hugs it to her chest',
  },
  {
    id: 'scene-pick-flower-7s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(7),
    beats: ['弯腰摘', '举到眼前看', '闻一下', '别在耳边'],
    act:
      'bends down and reaches toward the ground to pick an invisible flower with two fingers, ' +
      'then lifts it up in front of her eyes and turns it slowly examining it, then brings it close ' +
      'to her nose and inhales with her eyes closing, then tucks it behind her ear with a smile',
  },
  {
    id: 'scene-startle-jump-6s', group: 'scene-long', trig: 'poke',
    body: 'C04', face: 'C17', frames: sec(6),
    beats: ['安静', '突然惊吓', '跳起来', '拍胸口定神'],
    act:
      'stands calm and still, then suddenly flinches hard with her whole body jolting backward, ' +
      'then jumps up off the ground with both arms flung out, then lands and presses one hand ' +
      'over her chest, exhaling slowly as she calms down',
    expr: 'startled wide eyes, open shocked mouth',
  },
  {
    id: 'scene-sneeze-fit-6s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(6),
    beats: ['揉鼻子', '憋住', '连打两个喷嚏', '擦鼻子'],
    act:
      'rubs her nose with the back of one hand, then scrunches up her face holding back a sneeze ' +
      'with her eyes squeezed shut, then sneezes twice in a row with her head snapping forward ' +
      'and one arm raised to cover, then sniffs and wipes her nose',
  },
  {
    id: 'scene-lost-item-8s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(8),
    beats: ['翻找口袋', '四处张望', '蹲下看', '找到'],
    act:
      'pats her apron pockets searching with a worried frown, then looks around left and right ' +
      'and behind her, then crouches down and peers at the floor, then suddenly reaches out and ' +
      'grabs something with a relieved delighted gasp, holding it up triumphantly',
  },
  {
    id: 'scene-tea-break-7s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(7),
    beats: ['端起杯子', '吹一吹', '喝一口', '满足呼气'],
    act:
      'lifts an invisible cup with both hands up to her chest, then blows gently on it twice ' +
      'with her lips pursed, then takes a small sip with her eyes closing, then lowers the cup ' +
      'and lets out a contented satisfied breath with a soft smile',
  },
  {
    id: 'scene-exercise-8s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(8),
    beats: ['活动手腕', '扩胸', '伸展身体', '擦汗'],
    act:
      'rotates her wrists in small circles warming up, then pulls both elbows back in a chest-opening ' +
      'stretch, then reaches both arms up overhead and stretches her whole body tall, then lowers her arms ' +
      'and wipes her forehead with the back of one hand',
  },
  {
    id: 'scene-photo-pose-6s', group: 'scene-long', trig: 'poke',
    body: 'C04', frames: sec(6),
    beats: ['准备', '摆姿势', '定格', '换了姿势'],
    act:
      'clasps her hands together and tilts her head smiling as if posing for a photo, then holds a ' +
      'bright pose with one hand near her cheek and her eyes curved, then quickly shifts into a second ' +
      'pose with one hand on her hip and one foot forward, beaming',
  },
  {
    id: 'scene-sweep-8s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(8),
    beats: ['弯腰捡起扫帚', '扫两下', '停下', '擦汗'],
    act:
      'bends forward to pick up an invisible broom with both hands gripped, then pushes it forward ' +
      'across the floor twice in sweeping strokes with her body leaning into the motion, ' +
      'then stops and straightens up, then wipes her brow with the back of her wrist',
  },
  {
    id: 'scene-hide-peek-7s', group: 'scene-long', trig: 'poke',
    body: 'C04', frames: sec(7),
    beats: ['躲到侧面', '偷看', '被发现', '不好意思出来'],
    act:
      'shifts her body to one side as if hiding behind something, then leans out sideways and peeks ' +
      'at the camera with just one eye showing, then flinches back as if spotted, then steps out ' +
      'with an embarrassed smile and waves sheepishly',
  },
  {
    id: 'scene-make-wish-8s', group: 'scene-long', trig: 'idle',
    body: 'C04', frames: sec(8),
    beats: ['合掌许愿', '闭眼', '睁开', '开心点头'],
    act:
      'presses both palms together in front of her chest and closes her eyes making a wish, ' +
      'holds very still with a serene expression, then slowly opens her eyes and looks down at her hands, ' +
      'then claps once and nods happily with a bright smile',
  },

  /* ══════════════════ 循环长片（用交叉淡化闭合） ══════════════════ */

  {
    id: 'loop-working-long-8s', group: 'scene-long', trig: 'agent',
    loop: true, fade: 14,
    body: 'C04', frames: sec(8),
    beats: ['敲键盘', '停下思考', '再看屏幕', '继续敲'],
    act:
      'types on an invisible keyboard with both hands, fingers tapping steadily with her eyes on the screen, ' +
      'then pauses with one hand hovering in thought, then leans in and reads the screen carefully, ' +
      'then resumes typing with a small satisfied nod',
  },
  {
    id: 'loop-wait-impatient-8s', group: 'scene-long', trig: 'agent',
    loop: true, fade: 14,
    body: 'C04', frames: sec(8),
    beats: ['看表', '踱步', '叹气', '再看表'],
    act:
      'raises her wrist and checks an invisible watch with a frown, then paces a few steps to the side ' +
      'with her arms crossed, then stops and lets out a heavy sigh with her shoulders dropping, ' +
      'then lifts her wrist and checks the watch again',
  },

  /* ── 循环长片第二组（8 个，都是「持续状态」，适合 idle/agent 常驻） ── */

  {
    id: 'loop-daydream-long-8s', group: 'scene-long', trig: 'idle',
    loop: true, fade: 14,
    body: 'C04', frames: sec(8),
    beats: ['望远处', '微笑发愣', '歪头', '回神继续望'],
    act:
      'gazes off into the distance with unfocused eyes, then a slow dreamy smile spreads across her face ' +
      'as she thinks of something pleasant, then her head tilts over to one shoulder, ' +
      'then she blinks and settles back into gazing away',
  },
  {
    id: 'loop-hum-sway-long-8s', group: 'scene-long', trig: 'idle',
    loop: true, fade: 14,
    body: 'C04', frames: sec(8),
    beats: ['哼歌', '左右摇摆', '尾巴打拍', '轻点头'],
    act:
      'hums a tune with her mouth slightly open and a content expression, swaying her whole body gently ' +
      'left and right, her tail swinging side to side in time with the rhythm, ' +
      'then she nods her head lightly with the beat and keeps swaying',
  },
  {
    id: 'loop-read-book-long-8s', group: 'scene-long', trig: 'agent',
    loop: true, fade: 14,
    body: 'C04', frames: sec(8),
    beats: ['低头看书', '眼睛左右移', '翻页', '继续读'],
    act:
      'looks down at an invisible book held in both hands with her head lowered, then her eyes track ' +
      'left to right across the page, then she lifts one hand and turns an invisible page, ' +
      'then settles back into reading',
  },
  {
    id: 'loop-exercise-stretch-long-8s', group: 'scene-long', trig: 'idle',
    loop: true, fade: 14,
    body: 'C04', frames: sec(8),
    beats: ['向左弯腰', '回正', '向右弯腰', '回正伸展'],
    act:
      'raises one arm overhead and bends her torso over to the left side, stretches, then comes back ' +
      'upright, then raises the other arm and bends over to the right side, ' +
      'then straightens up in the middle and reaches both arms up high',
  },
  {
    id: 'loop-watch-rain-long-8s', group: 'scene-long', trig: 'idle',
    loop: true, fade: 14,
    body: 'C05', frames: sec(8),
    beats: ['侧身看窗外', '眨眼', '指尖轻点', '继续看'],
    act:
      'stands in profile gazing out of an invisible window with a calm wistful expression, ' +
      'then blinks slowly twice, then lifts one hand and taps the glass softly with a fingertip, ' +
      'then lets the hand drop back down and keeps watching',
  },
  {
    id: 'loop-tail-wag-long-8s', group: 'scene-long', trig: 'idle',
    loop: true, fade: 14,
    body: 'C06', frames: sec(8),
    beats: ['背身站着', '尾巴左摆', '尾巴右摆', '肩膀跟着动'],
    act:
      'seen from behind, stands with her back to the camera and her whale tail swinging in a wide ' +
      'slow arc from the left side to the right side, then back again, ' +
      'her shoulders rocking gently with the motion and her long hair swaying across her back',
  },
  {
    id: 'loop-eat-snack-long-8s', group: 'scene-long', trig: 'agent',
    loop: true, fade: 14,
    body: 'C04', frames: sec(8),
    beats: ['拿起食物', '咬一口', '咀嚼', '满足眯眼'],
    act:
      'lifts an invisible snack to her mouth with one hand, then takes a bite and chews happily ' +
      'with her cheeks moving, then her eyes curve into a content smile, ' +
      'then she raises the hand again for another bite',
  },
  {
    id: 'loop-look-around-long-8s', group: 'scene-long', trig: 'idle',
    loop: true, fade: 14,
    body: 'C04', frames: sec(8),
    beats: ['看左边', '看右边', '回头看', '转回正面'],
    act:
      'turns her head slowly to look toward the left with her eyes scanning, then turns her head ' +
      'across to the right side, then glances back over her shoulder, ' +
      'then faces forward again and blinks',
  },
]

/** 分组 → 动作列表。 */
export function byGroup(group) {
  return CATALOG.filter((a) => a.group === group)
}

/** 当前已经产出成品的动作（交给 CLI 打印用，避免在这里读文件系统）。 */
export function missingFrom(existingIds) {
  return CATALOG.filter((a) => !existingIds.has(a.id)).map((a) => a.id)
}

/* ═══════════════════════════════════════════════════════════════════════
 * 统一索引 —— 必须在所有目录定义之后
 * ═══════════════════════════════════════════════════════════════════════ */

/** 全部动作：短片 100 + 长动作 32。 */
export const ALL_ACTIONS = [...CATALOG, ...LONG_CATALOG]

/** 含长动作的 id 索引（生成脚本用这个）。 */
export const ALL_BY_ID = new Map(ALL_ACTIONS.map((a) => [a.id, a]))

/** 长片的类别。 */
export const LONG_GROUPS = ['interact-long', 'scene-long']