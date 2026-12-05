-- 文风改为多值 + 来源标记：metadata / ai / manual / none
ALTER TABLE books ADD COLUMN writing_styles TEXT;
ALTER TABLE books ADD COLUMN writing_style_source TEXT;

UPDATE books
SET writing_styles = writing_style
WHERE writing_style IS NOT NULL AND (writing_styles IS NULL OR writing_styles = '');

UPDATE books
SET writing_style_source = CASE WHEN writing_style IS NOT NULL THEN 'ai' ELSE 'none' END
WHERE writing_style_source IS NULL;
