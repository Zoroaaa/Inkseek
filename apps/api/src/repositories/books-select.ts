/** 统一列表/详情查询的 SELECT 片段，避免各仓储字段不一致。 */
export const BOOK_SELECT_FIELDS = `
  b.*, a.name AS author_name, c.name AS category_name,
  (SELECT group_concat(t.name, '|') FROM book_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.book_id = b.id) AS tag_names,
  (SELECT group_concat(ba.alias, '|') FROM book_aliases ba WHERE ba.book_id = b.id) AS alias_names
`;

export const BOOK_SELECT_FROM = `
  FROM books b
  LEFT JOIN authors a ON a.id = b.author_id
  LEFT JOIN categories c ON c.id = b.category_id
`;

export const BOOK_SELECT = `SELECT ${BOOK_SELECT_FIELDS} ${BOOK_SELECT_FROM}`;
