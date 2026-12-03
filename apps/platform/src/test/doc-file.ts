import type { DocFile } from '@/lib/documents'

/** A file in Documents, as the list answers it. */
export const docFile = (id: string, name: string, change: Partial<DocFile> = {}): DocFile => ({
  id,
  name,
  folder_id: null,
  folder: null,
  size: 120_000,
  content_type: 'application/pdf',
  kind: 'pdf',
  sha256: null,
  tags: [],
  ai_filing: null,
  previewable: true,
  links: [],
  retained_until: null,
  uploaded_by: null,
  created_at: '2026-11-02T09:00:00Z',
  updated_at: '2026-11-02T09:00:00Z',
  deleted_at: null,
  deleted_by: null,
  purge_at: null,
  ...change,
})
