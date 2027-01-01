import type { Language } from "../../shared/language/language";

export const IMPORT = {
  EN: {
    preview: "Preview Import",
    extracting: "Extracting PDF…",
    checking: "Checking…",
    close: "Close",
    cancel: "Cancel",
    upload: "Upload file",
    download: "Download template",
    drop: "Drop a file here",
    replace: "Drop another file to replace it, or browse",
    browse: "or click to browse",
    formats: "PDF, XLS, XLSX, or CSV",
    checkingFile: "Checking the file…",
  },
  UR: {
    preview: "درآمد کا پیش منظر",
    extracting: "پی ڈی ایف نکالی جا رہی ہے…",
    checking: "چیک ہو رہا ہے…",
    close: "بند کریں",
    cancel: "منسوخ",
    upload: "فائل اپ لوڈ کریں",
    download: "ٹیمپلیٹ ڈاؤن لوڈ کریں",
    drop: "فائل یہاں چھوڑیں",
    replace: "بدلنے کے لیے دوسری فائل چھوڑیں، یا براؤز کریں",
    browse: "یا براؤز کرنے کے لیے کلک کریں",
    formats: "پی ڈی ایف، ایکس ایل ایس، ایکس ایل ایس ایکس یا سی ایس وی",
    checkingFile: "فائل چیک ہو رہی ہے…",
  },
} as const;

export function importText(language: Language) {
  return IMPORT[language] || IMPORT.EN;
}
