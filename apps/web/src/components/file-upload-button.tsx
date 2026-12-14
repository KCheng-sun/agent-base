"use client";

import { useRef } from "react";
import { UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button";

/** 自定义上传按钮：原生文件框 sr-only 隐藏，只作无障碍与测试触发（ui-patterns §6）。 */
export function FileUploadButton({
  label,
  accept,
  multiple,
  disabled,
  onFiles,
}: {
  label: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" variant="outline" disabled={disabled} onClick={() => ref.current?.click()}>
        <UploadCloud aria-hidden="true" />
        {label}
      </Button>
      {/* 唯一的原生控件：隐藏实现细节，见 ui-conventions 豁免 */}
      <input
        ref={ref}
        type="file"
        className="sr-only"
        aria-label={label}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
