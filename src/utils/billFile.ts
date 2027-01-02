type FileRow = { line: number; cells: string[]; formula?: boolean };
const maxLines = 10100;

function decodeCsv(bytes: ArrayBuffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
  }
}

async function readCsv(bytes: ArrayBuffer) {
  const { default: Papa } = await import('papaparse');
  // 支付宝导出的说明区和交易明细可能分别使用 CRLF 和 LF。
  const text = decodeCsv(bytes).replace(/\r\n?/g, '\n');
  const rows: FileRow[] = [];
  let cursor = 0;
  let line = 1;
  Papa.parse<string[]>(text, {
    delimiter: ',',
    newline: '\n',
    step({ data, errors, meta }, parser) {
      if (errors.length) throw new Error(`第 ${line} 行 CSV 格式错误，请检查引号和换行`);
      rows.push({ line, cells: data.map(value => value.trim()) });
      if (rows.length > maxLines) parser.abort();
      line += text.slice(cursor, meta.cursor).split('\n').length - 1;
      cursor = meta.cursor;
    },
  });
  return { sheet: '', rows };
}

async function readExcel(bytes: ArrayBuffer) {
  const [{ default: read }, { unzipSync }] = await Promise.all([
    import('read-excel-file/universal-single-thread'),
    import('fflate'),
  ]);
  // Inspect the ZIP directory without inflating entries.
  let size = 0;
  unzipSync(new Uint8Array(bytes), { filter(entry) {
    size += entry.originalSize;
    return false;
  } });
  if (size > 24 * 1024 * 1024) throw new Error('工作簿解压后超过 24 MB，请缩小导出范围');
  const sheets = await read(bytes, { detailed: true });
  const { sheet, cells } = sheets.find(item => item.sheet === '账单') ?? sheets[0];
  const rows = cells.map((row, index): FileRow => ({
    line: index + 1,
    formula: row.some(cell => cell?.formula != null),
    cells: row.map(cell => {
      const value = cell?.value;
      if (value instanceof Date) return value.toISOString().slice(0, 19).replace('T', ' ');
      if (typeof value === 'number' && Math.abs(value) >= 1e15) return '';
      return String(value ?? '').trim();
    }),
  }));
  return { sheet, rows };
}

export async function readBillFile(file: File) {
  if (!/\.(xlsx|csv)$/i.test(file.name)) {
    throw new Error('请选择 .xlsx 或 .csv 明细文件，压缩包请先在本机解压');
  }
  if (file.size > 5 * 1024 * 1024) throw new Error('文件超过 5 MB，请缩小导出范围');
  const bytes = await file.arrayBuffer();
  const excel = /\.xlsx$/i.test(file.name);
  let result: { sheet: string; rows: FileRow[] };
  try {
    result = excel ? await readExcel(bytes) : await readCsv(bytes);
  } catch (error) {
    if (error instanceof Error && /^(工作簿|第 )/.test(error.message)) throw error;
    throw new Error('无法读取账单，请检查文件格式或是否已解除加密');
  }
  if (result.rows.length > maxLines) throw new Error('文件行数过多，请缩小导出范围');
  return { ...result, bytes, excel };
}
