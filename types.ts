export interface ExtractedBookInfo {
  tenSach: string;
  tacGia: string[];
  kyHieu: string;
  nhaSach: string;
  noiSanXuat: string;
  namSanXuat: number;
  giaTien: string;
}

export interface ProcessedBookInfo {
  tenSach: string;
  tacGia: string;
  kyHieu: string;
  nhaSach: string;
  noiSanXuat: string;
  namSanXuat: string;
  giaTien: string;
}

export interface FileStat {
  fileName: string;
  pageCount?: number;
  expectedBooks?: number;
  actualBooks: number;
}
