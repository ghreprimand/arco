import { useCallback } from 'react';
import { useAppStore } from '../../stores/appStore';
import type { PendingAttachment } from '../../stores/appStore.types';
import type { UploadResult } from '../../utils/uploadAttachment';

const EMPTY: PendingAttachment[] = [];
let nextId = 0;

export async function uploadComposerFiles(
  jobId: string,
  files: File[],
  onUpload: (file: File) => Promise<UploadResult>,
  canAttach: boolean,
): Promise<void> {
  if (!files.length) return;
  const store = useAppStore.getState();
  if (!canAttach || store.jobs[jobId]?.config.incognito) {
    store.setAttachmentUploadError(jobId, 'Attachments are off in incognito: nothing was attached.');
    return;
  }

  // Store actions revoke preview URLs when a file fails, is removed, or its
  // draft closes. The URL belongs to the draft and survives composer remounts.
  const pending = files.map((file): PendingAttachment => {
    const isImage = file.type.startsWith('image/');
    return {
      id: ++nextId,
      filename: file.name.trim() || 'Pasted file',
      isImage,
      ...(isImage && { previewUrl: URL.createObjectURL(file) }),
    };
  });
  if (!store.stageAttachmentUploads(jobId, pending)) {
    for (const item of pending) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    return;
  }
  for (const [index, item] of pending.entries()) {
    // A removed image (or a closed draft) cannot reappear on completion.
    if (!useAppStore.getState().attachmentUploads[jobId]?.pending.includes(item)) continue;
    try {
      const result = await onUpload(files[index]);
      store.finishAttachmentUpload(jobId, item, result.ok ? result : result.error);
    } catch (error) {
      store.finishAttachmentUpload(jobId, item, error instanceof Error ? error.message : String(error));
    }
  }
}

export function useAttachmentUpload(jobId: string, onUpload: (file: File) => Promise<UploadResult>, canAttach = true) {
  const uploads = useAppStore((s) => s.attachmentUploads[jobId]);
  const setUploadError = useCallback((error: string | null) => {
    useAppStore.getState().setAttachmentUploadError(jobId, error);
  }, [jobId]);
  const uploadAndAppend = useCallback(
    (files: File[]) => uploadComposerFiles(jobId, files, onUpload, canAttach),
    [jobId, onUpload, canAttach],
  );
  return { pending: uploads?.pending ?? EMPTY, uploading: !!uploads?.pending.length,
    uploadError: uploads?.error, setUploadError, uploadAndAppend };
}
