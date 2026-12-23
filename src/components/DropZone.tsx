import { useRef, useState, type DragEvent, type ReactNode } from 'react';

interface Props {
  onFiles: (files: File[]) => void;
  compact?: boolean;
  children?: ReactNode;
}

export function DropZone({ onFiles, compact, children }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]);
  };
  return (
    <div
      className={`dropzone${over ? ' over' : ''}${compact ? ' compact' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".json,.lock,.yaml,.yml,application/json,text/plain"
        onChange={(e) => {
          if (e.target.files?.length) onFiles([...e.target.files]);
          e.target.value = '';
        }}
      />
      {children}
      <button type="button" className={compact ? 'btn' : 'btn primary'} onClick={() => input.current?.click()}>
        {compact ? 'Add or replace files' : 'Select files'}
      </button>
    </div>
  );
}
