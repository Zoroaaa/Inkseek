-- 文风清单切换到起点标签口径，迁移旧 AI 文风值
UPDATE books
SET writing_style = CASE writing_style
  WHEN '幽默' THEN '搞笑'
  WHEN '细腻' THEN '治愈'
  WHEN '冷峻' THEN '冷静'
  WHEN '黑暗' THEN '其他'
  WHEN '文青' THEN '其他'
  WHEN '平实' THEN '其他'
  ELSE writing_style
END
WHERE writing_style IN ('幽默', '细腻', '冷峻', '黑暗', '文青', '平实');

-- 多值里含旧词时直接回落到已映射的主文风，避免留下不在清单内的值
UPDATE books
SET writing_styles = writing_style
WHERE writing_styles IS NOT NULL
  AND writing_styles != ''
  AND (
    writing_styles LIKE '%幽默%' OR writing_styles LIKE '%细腻%' OR writing_styles LIKE '%冷峻%'
    OR writing_styles LIKE '%黑暗%' OR writing_styles LIKE '%文青%' OR writing_styles LIKE '%平实%'
  );

UPDATE books
SET writing_styles = writing_style
WHERE writing_style IS NOT NULL AND (writing_styles IS NULL OR writing_styles = '');
