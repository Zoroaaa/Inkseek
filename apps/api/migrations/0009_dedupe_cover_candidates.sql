-- 清理同一来源 URL 的重复封面候选，只保留最早一条（选中的保留）
DELETE FROM cover_candidates
WHERE source_url IS NOT NULL
  AND selected = 0
  AND id NOT IN (
    SELECT MIN(id) FROM cover_candidates
    WHERE source_url IS NOT NULL
    GROUP BY book_id, source_url
  );
