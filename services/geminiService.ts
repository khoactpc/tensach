import { GoogleGenAI, Type } from "@google/genai";
import { ExtractedBookInfo } from '../types';

// The API key is expected to be available in the execution environment as process.env.API_KEY.
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

const bookInfoSchema = {
  type: Type.OBJECT,
  properties: {
    tenSach: { type: Type.STRING, description: "Tên đầy đủ của cuốn sách. Nếu có thông tin tái bản, hãy thêm vào cuối tên sách, ví dụ: 'TÊN SÁCH (Tái bản lần 2)'." },
    tacGia: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "Một mảng chứa tên của TẤT CẢ các tác giả có trong hình. Nếu không có, trả về mảng rỗng.",
    },
    kyHieu: { type: Type.STRING, description: "Tìm một khung hình học (thường là hình bát giác hoặc chữ nhật) được đóng dấu trên bìa sách. Khung này được chia thành hai phần bởi một đường kẻ ngang. Trích xuất TOÀN BỘ ký tự hoặc số ở phần TRÊN của khung này, bao gồm cả các ký tự trong dấu ngoặc đơn nếu có (ví dụ: '4A(076)'). Nếu không tìm thấy, trả về chuỗi rỗng." },
    nhaSach: { type: Type.STRING, description: "Tên của nhà sách hoặc nhà xuất bản. Bỏ qua thông tin nhà phân phối như 'Phân phối bởi...'." },
    noiSanXuat: { type: Type.STRING, description: "Chỉ ghi tên tỉnh hoặc thành phố nơi sản xuất." },
    namSanXuat: { type: Type.INTEGER, description: "Chỉ ghi NĂM sản xuất (ví dụ: 2023). Nếu không có, trả về 0." },
    giaTien: { type: Type.STRING, description: "Giá tiền của cuốn sách, dưới dạng chuỗi (string)." },
  },
  required: ["tenSach"],
};

const bookListSchema = {
    type: Type.ARRAY,
    items: bookInfoSchema,
};

export async function extractBookInfoFromImages(
  images: { base64: string; mimeType: string }[],
  context?: string
): Promise<ExtractedBookInfo[]> {
  const imageParts = images.map(image => ({
    inlineData: {
      data: image.base64,
      mimeType: image.mimeType,
    },
  }));
  
  const contextPrompt = context ? `${context}\n\n---\n\n` : '';

  const textPart = {
    text: `${contextPrompt}Bạn là một chuyên gia trích xuất thông tin từ hình ảnh sách. Phân tích TẤT CẢ các hình ảnh được cung cấp. Các hình ảnh này có thể thuộc về một hoặc nhiều cuốn sách khác nhau.
Nhiệm vụ của bạn:
1. Xác định có bao nhiêu cuốn sách riêng biệt trong các hình ảnh. Hãy chắc chắn rằng bạn không bỏ sót bất kỳ cuốn sách nào.
2. Đối với MỖI cuốn sách, hãy tổng hợp thông tin từ tất cả các hình ảnh liên quan (ví dụ: bìa trước, bìa sau).
3. Trả về một MẢNG (array) các đối tượng JSON, mỗi đối tượng đại diện cho một cuốn sách và tuân thủ nghiêm ngặt schema đã cho.
Quy tắc cho mỗi đối tượng sách:
- 'tenSach': Tên đầy đủ của cuốn sách, trả về ở dạng IN HOA. Nếu có thông tin tái bản (ví dụ: 'tái bản lần 2'), hãy thêm vào cuối tên sách, ví dụ: 'TÊN SÁCH (TÁI BẢN LẦN 2)'.
- 'tacGia': Trích xuất TẤT CẢ tên tác giả. QUAN TRỌNG: KHÔNG bao gồm các học hàm, học vị như 'TS.', 'PGS.TS.', 'NGND.'. Chỉ trả về họ và tên.
- 'kyHieu': Tìm một khung hình học (thường là hình bát giác) được đóng dấu trên bìa sách. Khung này thường được chia bởi một đường kẻ ngang. Trích xuất TOÀN BỘ ký tự/số ở phần TRÊN của đường kẻ đó, bao gồm cả phần trong dấu ngoặc đơn (ví dụ: '4A(076)').
- 'noiSanXuat': Chỉ lấy tên tỉnh/thành phố.
- 'namSanXuat': Chỉ lấy NĂM.
- 'nhaSach': Lấy tên nhà sách hoặc nhà xuất bản, ví dụ 'Nhà sách Ôn Luyện'. Bỏ qua các cụm từ như 'Phân phối bởi...'.
- 'giaTien': Chỉ trả về con số, KHÔNG bao gồm đơn vị tiền tệ như 'Đ' hay 'đồng'.
Nếu không tìm thấy thông tin cho một trường nào đó, hãy để trống giá trị đó (ví dụ: chuỗi rỗng "" hoặc mảng rỗng []). Nếu không tìm thấy cuốn sách nào, hãy trả về một mảng rỗng.`,
  };

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: { parts: [textPart, ...imageParts] },
      config: {
        responseMimeType: "application/json",
        responseSchema: bookListSchema,
      },
    });
    
    const jsonText = response.text.trim();
    const parsedData = JSON.parse(jsonText);
    
    if (Array.isArray(parsedData)) {
        return parsedData as ExtractedBookInfo[];
    } else {
        throw new Error("Dữ liệu trả về từ AI không phải là một mảng.");
    }

  } catch (error) {
    console.error("Lỗi khi gọi Gemini API:", error);
    throw new Error("Không thể trích xuất thông tin từ hình ảnh. Vui lòng thử lại.");
  }
}