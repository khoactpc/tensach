import React, { useState, useCallback, useEffect, useRef } from 'react';
import { extractBookInfoFromImages } from './services/geminiService';
import { ExtractedBookInfo, ProcessedBookInfo, FileStat } from './types';
import Loader from './components/Loader';
import BookIcon from './components/icons/BookIcon';
import UploadIcon from './components/icons/UploadIcon';
import ExcelIcon from './components/icons/ExcelIcon';
import GoogleSheetIcon from './components/icons/GoogleSheetIcon';
import TrashIcon from './components/icons/TrashIcon';
import ResetIcon from './components/icons/ResetIcon';

// Add pdf.js global type declaration
declare global {
  interface Window {
    pdfjsLib: any;
  }
}

// Helper function to convert file to base64
const fileToBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1]); // Remove the data URL prefix
    };
    reader.onerror = (error) => reject(error);
  });

// Helper function to process extracted data into a displayable format
const processSingleBook = (extractedData: ExtractedBookInfo): ProcessedBookInfo => {
    const cleanAuthorName = (name: string): string => {
        const titleRegex = /^((PGS|GS|TS|ThS|NGND|NGƯT|Th\.S)\.?\s*)+/i;
        return name.replace(titleRegex, '').trim();
    };
    
    const validAuthors = (extractedData.tacGia || [])
        .map(cleanAuthorName)
        .filter(name => name && name.trim() !== '');

    let finalAuthor: string;
    if (validAuthors.length === 0) {
        finalAuthor = "xxx";
    } else if (validAuthors.length > 3) {
        finalAuthor = `*${validAuthors[0]}`;
    } else {
        finalAuthor = validAuthors.join(', ');
    }
    
    const cleanedNhaSach = (extractedData.nhaSach || "xxx")
        .replace(/^NHÀ XUẤT BẢN\s*/i, '')
        .trim();
    
    const cleanedGiaTien = (extractedData.giaTien || 'xxx')
        .replace(/[đ₫.,]/gi, '')
        .trim();
    
    return {
      tenSach: (extractedData.tenSach || "xxx").toUpperCase(),
      tacGia: finalAuthor,
      kyHieu: extractedData.kyHieu || "xxx",
      nhaSach: cleanedNhaSach || "xxx",
      noiSanXuat: extractedData.noiSanXuat || "xxx",
      namSanXuat: extractedData.namSanXuat > 0 ? String(extractedData.namSanXuat) : 'xxx',
      giaTien: cleanedGiaTien || "xxx",
    };
};

function App() {
  const [selectedFiles, setSelectedFiles] = useState<{ file: File; preview: string; isPdf: boolean }[]>([]);
  const [bookInfos, setBookInfos] = useState<ProcessedBookInfo[]>([]);
  const [fileStats, setFileStats] = useState<FileStat[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isSendingToSheet, setIsSendingToSheet] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Set up pdf.js worker
  useEffect(() => {
    if (window.pdfjsLib) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.js`;
    }
  }, []);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    // Clean up old previews
    selectedFiles.forEach(file => {
      if (!file.isPdf) URL.revokeObjectURL(file.preview);
    });

    setBookInfos([]);
    setError(null);
    setFileStats([]);

    const newFilesPromises = Array.from(files).map(async (file: File) => {
      let preview = '';
      const isPdf = file.type === 'application/pdf';

      if (isPdf && window.pdfjsLib) {
        try {
          const pdfAsArrayBuffer = await file.arrayBuffer();
          const pdf = await window.pdfjsLib.getDocument({ data: pdfAsArrayBuffer }).promise;
          const page = await pdf.getPage(1);
          const viewport = page.getViewport({ scale: 0.5 }); // Low-res for preview
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          canvas.height = viewport.height;
          canvas.width = viewport.width;
          if (context) {
            await page.render({ canvasContext: context, viewport: viewport }).promise;
            preview = canvas.toDataURL();
          }
        } catch (e) {
          console.error("Error creating PDF preview", e);
          preview = ''; // Fallback
        }
      } else {
        preview = URL.createObjectURL(file);
      }
      return { file, preview, isPdf };
    });

    const newFiles = await Promise.all(newFilesPromises);
    setSelectedFiles(newFiles);
  };

  const handleRemoveImage = (indexToRemove: number) => {
    const fileToRemove = selectedFiles[indexToRemove];
    if (fileToRemove && !fileToRemove.isPdf) {
      URL.revokeObjectURL(fileToRemove.preview);
    }
    setSelectedFiles(currentFiles => currentFiles.filter((_, index) => index !== indexToRemove));
  };
  
  useEffect(() => {
    return () => {
      selectedFiles.forEach(file => {
        if (!file.isPdf) URL.revokeObjectURL(file.preview);
      });
    };
  }, [selectedFiles]);

  const processFiles = useCallback(async () => {
    if (selectedFiles.length === 0) return;

    setIsLoading(true);
    setError(null);
    setBookInfos([]);
    setFileStats([]);

    const allBooks: ProcessedBookInfo[] = [];
    const allStats: FileStat[] = [];

    for (const selectedFile of selectedFiles) {
      let statForFile: FileStat = {
        fileName: selectedFile.file.name,
        actualBooks: 0,
      };

      try {
        const imagesForFile: { base64: string; mimeType: string }[] = [];
        let context: string | undefined = undefined;

        if (selectedFile.isPdf && window.pdfjsLib) {
          const pdfAsArrayBuffer = await selectedFile.file.arrayBuffer();
          const pdf = await window.pdfjsLib.getDocument({ data: pdfAsArrayBuffer }).promise;
          const pageCount = pdf.numPages;
          const expectedBooks = Math.floor(pageCount / 3);

          // Update stat object with PDF-specific data
          statForFile.pageCount = pageCount;
          statForFile.expectedBooks = expectedBooks;

          context = `Phân tích tệp PDF "${selectedFile.file.name}" sau. Tệp này có ${pageCount} trang. Dựa trên số trang, tôi dự kiến có khoảng ${expectedBooks} cuốn sách. Vui lòng kiểm tra kỹ để đảm bảo không bỏ sót cuốn sách nào.`;

          for (let i = 1; i <= pageCount; i++) {
            const page = await pdf.getPage(i);
            const viewport = page.getViewport({ scale: 1.5 });
            const canvas = document.createElement('canvas');
            const canvasContext = canvas.getContext('2d');
            canvas.height = viewport.height;
            canvas.width = viewport.width;
            if (canvasContext) {
                await page.render({ canvasContext, viewport }).promise;
                const dataUrl = canvas.toDataURL('image/jpeg');
                imagesForFile.push({
                    base64: dataUrl.split(',')[1],
                    mimeType: 'image/jpeg',
                });
            }
          }
        } else {
          const base64 = await fileToBase64(selectedFile.file);
          imagesForFile.push({
            base64,
            mimeType: selectedFile.file.type,
          });
        }
        
        if (imagesForFile.length > 0) {
          const extractedDataArray = await extractBookInfoFromImages(imagesForFile, context);
          const processedData = extractedDataArray.map(processSingleBook);
          allBooks.push(...processedData);
          statForFile.actualBooks = extractedDataArray.length;
        }

        allStats.push(statForFile);
      } catch (err) {
        console.error(`Error processing file ${selectedFile.file.name}`, err);
        setError(`Lỗi khi xử lý tệp: ${selectedFile.file.name}.`);
        allStats.push(statForFile); // Push stat even on error
      }
    }
    
    setBookInfos(allBooks);
    setFileStats(allStats);
    setSelectedFiles([]);

    if (allBooks.length === 0 && !error) {
       setError("Không tìm thấy thông tin sách nào trong các tệp được cung cấp.");
    }
    setIsLoading(false);
  }, [selectedFiles]);

  const handleDeleteBookInfo = (indexToDelete: number) => {
    setBookInfos(currentInfos => currentInfos.filter((_, index) => index !== indexToDelete));
  };

  const handleExportToCSV = () => {
    if (bookInfos.length === 0) return;

    const headers = ['Tên sách', 'Tác giả', 'Ký hiệu', 'Nhà sách', 'Nơi sản xuất', 'Năm sản xuất', 'Giá tiền'];
    const delimiter = ';';
    
    const formatCSVCell = (cellData: string) => {
        const cell = String(cellData || '');
        if (cell.includes('"') || cell.includes(delimiter) || cell.includes('\n') || cell.includes(',')) {
            return `"${cell.replace(/"/g, '""')}"`;
        }
        return cell;
    };

    const csvContent = [
      headers.join(delimiter),
      ...bookInfos.map(info => [
        formatCSVCell(info.tenSach),
        formatCSVCell(info.tacGia),
        formatCSVCell(info.kyHieu),
        formatCSVCell(info.nhaSach),
        formatCSVCell(info.noiSanXuat),
        formatCSVCell(info.namSanXuat),
        formatCSVCell(info.giaTien)
      ].join(delimiter))
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', 'thong_tin_sach.csv');
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSendToGoogleSheet = async () => {
    if (bookInfos.length === 0) return;
    const googleSheetWebAppUrl = 'https://script.google.com/macros/s/AKfycbzEhqkE2uD7vBPKwY5Ev_HhYPj0TCIv-u4es4UzY97d_GGC1ti-fEqk9KeiZLqpfqvN/exec';
    setIsSendingToSheet(true);
    setError(null);
    try {
      const response = await fetch(googleSheetWebAppUrl, {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(bookInfos),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Lỗi ${response.status}: ${errorText || response.statusText}`);
      }
      const result = await response.json();
      if (result.status !== 'success') {
        throw new Error(`Google Sheet báo lỗi: ${result.message || 'Lỗi không xác định.'}`);
      }
      alert('Đã gửi dữ liệu lên Google Sheet thành công!');
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(`Lỗi khi gửi lên Google Sheet: ${err.message}`);
      } else {
        setError('Đã xảy ra lỗi không mong muốn khi gửi dữ liệu.');
      }
    } finally {
      setIsSendingToSheet(false);
    }
  };

  const handleReset = () => {
    selectedFiles.forEach(file => {
      if (!file.isPdf) URL.revokeObjectURL(file.preview);
    });
    setSelectedFiles([]);
    setBookInfos([]);
    setFileStats([]);
    setError(null);
    setIsSendingToSheet(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });
  };

  const totalExpected = fileStats.reduce((sum, stat) => sum + (stat.expectedBooks || 0), 0);
  const totalActual = fileStats.reduce((sum, stat) => sum + stat.actualBooks, 0);

  return (
    <div className="min-h-screen text-gray-800 dark:text-gray-200 flex flex-col items-center p-4 sm:p-6 transition-colors duration-300">
      <div className="w-full max-w-6xl mx-auto text-center">
        <header className="mb-8">
            <div className="flex items-center justify-center gap-3 mb-2">
                <BookIcon className="w-10 h-10 text-blue-500" />
                <h1 className="text-4xl sm:text-5xl font-extrabold text-gray-900 dark:text-white tracking-tight">Trích xuất thông tin sách</h1>
            </div>
            <p className="mt-2 text-lg text-gray-600 dark:text-gray-400">Tải lên hình ảnh hoặc tệp PDF và để AI tự động điền thông tin cho bạn.</p>
        </header>

        <main className="bg-white dark:bg-gray-800/50 p-6 sm:p-8 rounded-2xl shadow-xl w-full">
            <div className="flex flex-col items-center">
                <label htmlFor="file-upload" className="cursor-pointer w-full max-w-md bg-gray-50 dark:bg-gray-700/50 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-xl p-6 text-center hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
                    <UploadIcon className="mx-auto h-12 w-12 text-gray-400" />
                    <span className="mt-2 block text-sm font-semibold text-blue-600 dark:text-blue-400">
                        {selectedFiles.length > 0 ? 'Thay đổi tệp' : 'Chọn ảnh hoặc tệp PDF'}
                    </span>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        {selectedFiles.length > 0 ? `Đã chọn: ${selectedFiles.length} tệp` : 'PDF, PNG, JPG, WEBP'}
                    </p>
                </label>
                <input
                    id="file-upload"
                    ref={fileInputRef}
                    name="file-upload"
                    type="file"
                    className="sr-only"
                    accept="image/png, image/jpeg, image/webp, application/pdf"
                    onChange={handleFileChange}
                    multiple
                />

                {selectedFiles.length > 0 && (
                  <div className="mt-6 w-full max-w-3xl">
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                      {selectedFiles.map((file, index) => (
                        <div key={index} className="relative group aspect-square">
                           <img src={file.preview} alt={`Xem trước ${index + 1}`} className="rounded-lg shadow-md object-cover w-full h-full"/>
                           <button onClick={() => handleRemoveImage(index)} className="absolute top-1 right-1 bg-red-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-sm font-bold opacity-0 group-hover:opacity-100 transition-opacity focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-white" aria-label={`Xóa tệp ${index + 1}`}>X</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <button onClick={processFiles} disabled={selectedFiles.length === 0 || isLoading} className="mt-8 w-full max-w-xs inline-flex items-center justify-center px-6 py-3 border border-transparent text-base font-medium rounded-md shadow-sm text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:bg-gray-400 disabled:cursor-not-allowed dark:focus:ring-offset-gray-900 transition-transform transform hover:scale-105">
                    {isLoading ? 'Đang xử lý...' : 'Trích xuất thông tin'}
                </button>
            </div>
            
            <div className="mt-8 w-full">
              {isLoading && <Loader />}
              {error && <p className="text-red-500 text-center bg-red-100 dark:bg-red-900/50 p-3 rounded-lg">{error}</p>}
              
              {fileStats.length > 0 && !isLoading && (
                 <div className="space-y-6">
                    <h2 className="text-3xl font-bold text-center text-gray-800 dark:text-white">Thống kê</h2>
                     <div className="overflow-x-auto bg-white dark:bg-gray-800/50 rounded-lg shadow max-w-3xl mx-auto">
                        <table className="w-full text-sm text-left text-gray-500 dark:text-gray-400">
                             <thead className="text-xs text-gray-700 uppercase bg-gray-50 dark:bg-gray-700 dark:text-gray-400">
                                <tr>
                                    <th scope="col" className="px-6 py-3">Tên tệp</th>
                                    <th scope="col" className="px-6 py-3 text-center">Dự kiến (sách)</th>
                                    <th scope="col" className="px-6 py-3 text-center">Thực tế (sách)</th>
                                </tr>
                             </thead>
                             <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                                {fileStats.map((stat, index) => (
                                    <tr key={index} className="hover:bg-gray-50 dark:hover:bg-gray-600/50">
                                        <td className="px-6 py-4 font-medium text-gray-900 dark:text-white whitespace-nowrap">{stat.fileName}</td>
                                        <td className="px-6 py-4 text-center">{stat.expectedBooks ?? 'N/A'}</td>
                                        <td className="px-6 py-4 text-center">{stat.actualBooks}</td>
                                    </tr>
                                ))}
                             </tbody>
                             <tfoot className="font-bold bg-gray-100 dark:bg-gray-700">
                                <tr className="border-t-2 border-gray-300 dark:border-gray-600">
                                    <td className="px-6 py-3">Tổng cộng</td>
                                    <td className="px-6 py-3 text-center">{totalExpected > 0 ? totalExpected : 'N/A'}</td>
                                    <td className="px-6 py-3 text-center">{totalActual}</td>
                                </tr>
                             </tfoot>
                        </table>
                     </div>
                 </div>
              )}

              {bookInfos.length > 0 && !isLoading && (
                <div className="space-y-6 mt-8">
                  <div className="flex flex-col sm:flex-row justify-center items-center gap-4 flex-wrap">
                    <h2 className="text-3xl font-bold text-center text-gray-800 dark:text-white">Kết quả chi tiết</h2>
                    <button onClick={handleExportToCSV} className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 dark:focus:ring-offset-gray-900"><ExcelIcon className="w-5 h-5"/>Xuất file Excel (.csv)</button>
                    <button onClick={handleSendToGoogleSheet} disabled={isSendingToSheet} className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-sky-600 hover:bg-sky-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500 disabled:bg-gray-400 dark:focus:ring-offset-gray-900"><GoogleSheetIcon className="w-5 h-5"/>{isSendingToSheet ? 'Đang gửi...' : 'Gửi lên Google Sheet'}</button>
                    <button onClick={handleReset} className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-gray-300 dark:border-gray-600 text-sm font-medium rounded-md shadow-sm text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 dark:focus:ring-offset-gray-900"><ResetIcon className="w-5 h-5" />Làm mới</button>
                  </div>
                  <div className="overflow-x-auto bg-white dark:bg-gray-800/50 rounded-lg shadow">
                    <table className="w-full text-sm text-left text-gray-500 dark:text-gray-400">
                      <thead className="text-xs text-gray-700 uppercase bg-gray-50 dark:bg-gray-700 dark:text-gray-400">
                        <tr>
                          <th scope="col" className="px-6 py-3">Tên sách</th>
                          <th scope="col" className="px-6 py-3">Tác giả</th>
                          <th scope="col" className="px-6 py-3">Ký hiệu</th>
                          <th scope="col" className="px-6 py-3">Nhà sách</th>
                          <th scope="col" className="px-6 py-3">Nơi sản xuất</th>
                          <th scope="col" className="px-6 py-3">Năm sản xuất</th>
                          <th scope="col" className="px-6 py-3">Giá tiền</th>
                          <th scope="col" className="px-4 py-3"><span className="sr-only">Hành động</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                        {bookInfos.map((info, index) => (
                          <tr key={index} className="hover:bg-gray-50 dark:hover:bg-gray-600/50">
                             <td className="px-6 py-4 font-medium text-gray-900 dark:text-white whitespace-normal align-top">{info.tenSach}</td>
                             <td className="px-6 py-4 align-top">{info.tacGia}</td>
                             <td className="px-6 py-4 align-top">{info.kyHieu}</td>
                             <td className="px-6 py-4 align-top">{info.nhaSach}</td>
                             <td className="px-6 py-4 align-top">{info.noiSanXuat}</td>
                             <td className="px-6 py-4 align-top">{info.namSanXuat}</td>
                             <td className="px-6 py-4 align-top">{info.giaTien}</td>
                             <td className="px-4 py-4 text-center align-top">
                                <button onClick={() => handleDeleteBookInfo(index)} className="p-2 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/50 rounded-full transition-colors" aria-label={`Xóa dòng ${index + 1}`}><TrashIcon className="w-5 h-5" /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
        </main>
        <footer className="mt-8 text-center text-sm text-gray-500 dark:text-gray-400"><p>Được cung cấp bởi Gemini AI</p></footer>
      </div>
    </div>
  );
}

export default App;