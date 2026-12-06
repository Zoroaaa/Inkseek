/** 批量删除某个前缀下的全部 R2 对象；用于删除书籍或清理归档数据。 */
export async function deleteR2Prefix(bucket: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const listing = await bucket.list({ prefix, cursor });
    const keys = listing.objects.map(object => object.key);
    if (keys.length) await bucket.delete(keys);
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);
}
