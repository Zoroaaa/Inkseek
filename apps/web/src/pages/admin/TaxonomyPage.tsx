import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, patchJson, postJson, deleteRequest } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Field, Input, Textarea } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort: number;
  book_count?: number;
}

interface TagRow {
  id: string;
  name: string;
  slug: string;
  kind: string;
  book_count?: number;
}

export function TaxonomyPage() {
  const queryClient = useQueryClient();
  const [categoryModal, setCategoryModal] = useState<{ open: boolean; editing?: CategoryRow }>({ open: false });
  const [tagModal, setTagModal] = useState<{ open: boolean; editing?: TagRow }>({ open: false });
  const [categoryForm, setCategoryForm] = useState({ name: '', slug: '', description: '', sort: '100' });
  const [tagForm, setTagForm] = useState({ name: '', slug: '', kind: 'tag' });
  const [merge, setMerge] = useState({ sourceId: '', targetId: '' });

  const categories = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: () => api<CategoryRow[]>('/api/admin/categories')
  });
  const tags = useQuery({
    queryKey: ['admin', 'tags'],
    queryFn: () => api<TagRow[]>('/api/admin/tags')
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin'] });

  const saveCategory = useMutation({
    mutationFn: () => {
      const body = {
        name: categoryForm.name,
        slug: categoryForm.slug,
        description: categoryForm.description || null,
        sort: Number(categoryForm.sort) || 100
      };
      return categoryModal.editing
        ? patchJson(`/api/admin/categories/${categoryModal.editing.id}`, body)
        : postJson('/api/admin/categories', body);
    },
    onSuccess: async () => {
      toast.success('分类已保存');
      setCategoryModal({ open: false });
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '保存失败')
  });

  const deleteCategory = useMutation({
    mutationFn: (id: string) => deleteRequest(`/api/admin/categories/${id}`),
    onSuccess: async () => {
      toast.success('分类已删除，书籍转为未分类');
      await refresh();
    }
  });

  const saveTag = useMutation({
    mutationFn: () => {
      const slug = tagForm.slug || `tag-${Math.random().toString(36).slice(2, 8)}`;
      const body = { name: tagForm.name, slug, kind: tagForm.kind };
      return tagModal.editing
        ? patchJson(`/api/admin/tags/${tagModal.editing.id}`, body)
        : postJson('/api/admin/tags', body);
    },
    onSuccess: async () => {
      toast.success('标签已保存');
      setTagModal({ open: false });
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '保存失败')
  });

  const deleteTag = useMutation({
    mutationFn: (id: string) => deleteRequest(`/api/admin/tags/${id}`),
    onSuccess: async () => {
      toast.success('标签已删除');
      await refresh();
    }
  });

  const mergeTags = useMutation({
    mutationFn: () => postJson('/api/admin/tags/merge', merge),
    onSuccess: async () => {
      toast.success('标签已合并');
      setMerge({ sourceId: '', targetId: '' });
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '合并失败')
  });

  function openCreateCategory() {
    setCategoryForm({ name: '', slug: '', description: '', sort: '100' });
    setCategoryModal({ open: true });
  }

  function openEditCategory(row: CategoryRow) {
    setCategoryForm({
      name: row.name,
      slug: row.slug,
      description: row.description || '',
      sort: String(row.sort)
    });
    setCategoryModal({ open: true, editing: row });
  }

  function openCreateTag() {
    setTagForm({ name: '', slug: '', kind: 'tag' });
    setTagModal({ open: true });
  }

  function openEditTag(row: TagRow) {
    setTagForm({ name: row.name, slug: row.slug, kind: row.kind });
    setTagModal({ open: true, editing: row });
  }

  return (
    <div>
      <AdminPageHeader title="分类与标签" description="分类决定书目归属，标签用于跨分类检索。删除分类不会删除书。" />

      {categories.isLoading ? <LoadingBlock /> : null}
      {categories.error ? <ErrorState message="分类加载失败" retry={() => categories.refetch()} /> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <AdminPanel
          title="分类"
          description="一级分类即可，后续可扩展树形结构"
          actions={<Button size="sm" onClick={openCreateCategory}><Plus className="h-3.5 w-3.5" /> 新建</Button>}
        >
          <div className="space-y-1.5">
            {categories.data?.map(row => (
              <div key={row.id} className="flex items-center justify-between gap-3 rounded-lg bg-white/45 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-ink-900">{row.name}</p>
                  <p className="text-[10px] text-ink-300">/{row.slug} · {row.book_count || 0} 本</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button type="button" className="btn-icon h-7 w-7" onClick={() => openEditCategory(row)} title="编辑">
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    className="btn-icon h-7 w-7 text-red-500"
                    onClick={() => {
                      if (window.confirm(`删除分类「${row.name}」？书籍会变成未分类。`)) deleteCategory.mutate(row.id);
                    }}
                    title="删除"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </AdminPanel>

        <AdminPanel
          title="标签"
          description="AI 会自动生成；也可以手动整理与合并"
          actions={<Button size="sm" onClick={openCreateTag}><Plus className="h-3.5 w-3.5" /> 新建</Button>}
        >
          {tags.isLoading ? <LoadingBlock /> : null}
          <div className="max-h-[420px] space-y-1 overflow-y-auto pr-1">
            {tags.data?.map(row => (
              <div key={row.id} className="flex items-center justify-between gap-3 rounded-lg bg-white/45 px-3 py-1.5 text-xs">
                <span className="min-w-0">
                  <span className="font-medium text-ink-900">{row.name}</span>
                  <span className="ml-2 text-[10px] text-ink-300">{row.book_count || 0} 本</span>
                </span>
                <span className="flex shrink-0 gap-1">
                  <button type="button" className="btn-icon h-6 w-6" onClick={() => openEditTag(row)} title="编辑">
                    <Pencil className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    className="btn-icon h-6 w-6 text-red-500"
                    onClick={() => {
                      if (window.confirm(`删除标签「${row.name}」？`)) deleteTag.mutate(row.id);
                    }}
                    title="删除"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                  </button>
                </span>
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-xl border border-ink-900/10 bg-white/40 p-3">
            <p className="mb-2 text-[11px] font-medium text-ink-500">合并重复标签</p>
            <div className="flex flex-wrap items-center gap-2">
              <select className="input input-sm flex-1" value={merge.sourceId} onChange={event => setMerge({ ...merge, sourceId: event.target.value })}>
                <option value="">源标签</option>
                {tags.data?.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
              </select>
              <span className="text-ink-300">→</span>
              <select className="input input-sm flex-1" value={merge.targetId} onChange={event => setMerge({ ...merge, targetId: event.target.value })}>
                <option value="">保留标签</option>
                {tags.data?.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
              </select>
              <Button size="sm" variant="ghost" disabled={!merge.sourceId || !merge.targetId || merge.sourceId === merge.targetId} onClick={() => mergeTags.mutate()}>
                合并
              </Button>
            </div>
          </div>
        </AdminPanel>
      </div>

      <Modal
        open={categoryModal.open}
        onOpenChange={open => setCategoryModal({ open })}
        title={categoryModal.editing ? '编辑分类' : '新建分类'}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setCategoryModal({ open: false })}>取消</Button>
            <Button size="sm" loading={saveCategory.isPending} onClick={() => saveCategory.mutate()}>保存</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="名称">
            <Input value={categoryForm.name} onChange={event => setCategoryForm({ ...categoryForm, name: event.target.value })} placeholder="玄幻" />
          </Field>
          <Field label="Slug" hint="小写字母、数字、连字符，用于 URL">
            <Input value={categoryForm.slug} onChange={event => setCategoryForm({ ...categoryForm, slug: event.target.value })} placeholder="xuanhuan" />
          </Field>
          <Field label="描述">
            <Textarea rows={3} value={categoryForm.description} onChange={event => setCategoryForm({ ...categoryForm, description: event.target.value })} />
          </Field>
          <Field label="排序">
            <Input type="number" value={categoryForm.sort} onChange={event => setCategoryForm({ ...categoryForm, sort: event.target.value })} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={tagModal.open}
        onOpenChange={open => setTagModal({ open })}
        title={tagModal.editing ? '编辑标签' : '新建标签'}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setTagModal({ open: false })}>取消</Button>
            <Button size="sm" loading={saveTag.isPending} onClick={() => saveTag.mutate()}>保存</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="名称">
            <Input value={tagForm.name} onChange={event => setTagForm({ ...tagForm, name: event.target.value })} placeholder="东方玄幻" />
          </Field>
          <Field label="Slug" hint="中文标签可留空自动生成；填写时仅限小写字母、数字、连字符">
            <Input value={tagForm.slug} onChange={event => setTagForm({ ...tagForm, slug: event.target.value })} placeholder="dongfang-xuanhuan" />
          </Field>
          <Field label="类型">
            <select className="input" value={tagForm.kind} onChange={event => setTagForm({ ...tagForm, kind: event.target.value })}>
              <option value="tag">普通标签</option>
              <option value="genre">题材</option>
            </select>
          </Field>
        </div>
      </Modal>
    </div>
  );
}
