import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface ImageAttachmentProps {
  file: File;
  onRemove: () => void;
  uploadProgress?: number;
  error?: string;
}

const ImageAttachment = ({ file, onRemove, uploadProgress, error }: ImageAttachmentProps) => {
  const { t } = useTranslation('chat');
  const [preview, setPreview] = useState<string | undefined>(undefined);
  const isImage = file.type?.startsWith('image/');

  useEffect(() => {
    if (!isImage) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, isImage]);

  // 非图片：文件名卡片（wanxiang 同款万向附件）
  if (!isImage) {
    return (
      <div className="group relative">
        <div className="flex h-20 w-36 flex-col justify-center gap-1 rounded border border-border bg-muted/40 px-2">
          <div className="flex items-center gap-1.5">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate text-xs font-medium text-foreground">{file.name}</span>
          </div>
          <span className="pl-5.5 text-[10px] text-muted-foreground">{Math.round(file.size / 1024)} KB</span>
        </div>
        {uploadProgress !== undefined && uploadProgress < 100 && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/50">
            <div className="text-xs text-white">{uploadProgress}%</div>
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-red-500/50">
            <div className="text-xs text-white">{error}</div>
          </div>
        )}
        <button
          type="button"
          onClick={onRemove}
          className="absolute -right-2 -top-2 rounded-full bg-red-500 p-1 text-white transition-opacity"
          aria-label={t('input.removeImage')}
        >
          <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    );
  }

  return (
    <div className="group relative">
      <img src={preview} alt={file.name} className="h-20 w-20 rounded object-cover" />
      {uploadProgress !== undefined && uploadProgress < 100 && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50">
          <div className="text-xs text-white">{uploadProgress}%</div>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-red-500/50">
          <svg className="h-6 w-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </div>
      )}
      <button
        type="button"
        onClick={onRemove}
        className="absolute -right-2 -top-2 rounded-full bg-red-500 p-1 text-white opacity-100 transition-opacity focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
        aria-label={t('input.removeImage')}
      >
        <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
};

export default ImageAttachment;
