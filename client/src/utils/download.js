import http from '../api/http';

// 由 Content-Disposition 攞返伺服器俾嘅檔名(優先用 filename*=UTF-8'' 嘅中文檔名)
function fileNameFromHeader(header) {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* ignore */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1] : null;
}

// 用 axios 下載檔案:失敗時(例如日期超出範本容量)讀返伺服器嘅錯誤訊息 throw 出嚟,
// 唔會好似直接開連結咁跳去一版 JSON 錯誤頁
export async function downloadFile(url, fallbackName = 'export.xlsx') {
  let res;
  try {
    res = await http.get(url, { responseType: 'blob' });
  } catch (e) {
    let msg = '下載失敗,請重試';
    const data = e.response?.data;
    if (data instanceof Blob) {
      try {
        msg = JSON.parse(await data.text()).error || msg;
      } catch {
        /* ignore */
      }
    }
    throw new Error(msg);
  }
  const name = fileNameFromHeader(res.headers['content-disposition']) || fallbackName;
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
