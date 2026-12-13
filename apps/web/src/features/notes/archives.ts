export type Format = 'auto' | 'md' | 'zip' | 'tar' | 'tar.gz';
const encoder = new TextEncoder();
const encode = (s: string) => encoder.encode(s);
const pad = (n: number) => new Uint8Array((512 - (n % 512)) % 512);

function header(name: string, size: number, type = '0') {
  const bytes = new Uint8Array(512);
  const put = (offset: number, text: string) => bytes.set(encode(text), offset);
  const oct = (n: number, len: number) => n.toString(8).padStart(len - 1, '0') + '\0';
  put(0, name);
  put(100, oct(420, 8));
  put(108, oct(0, 8));
  put(116, oct(0, 8));
  put(124, oct(size, 12));
  put(136, oct(Math.floor(Date.now() / 1000), 12));
  put(148, '        ');
  put(156, type);
  put(257, 'ustar\0' + '00');
  put(
    148,
    oct(
      bytes.reduce((a, b) => a + b, 0),
      7,
    ) + ' ',
  );
  return bytes;
}
function tar(files: Record<string, Uint8Array>) {
  const parts: Uint8Array[] = [];
  let index = 0;
  for (const [name, bytes] of Object.entries(files)) {
    let path = name;
    // POSIX pax stores long and non-ASCII paths as UTF-8, counted in bytes.
    if (encode(name).length > 99 || /[^\x20-\x7e]/.test(name)) {
      const body = ' path=' + name + '\n';
      const length = encode(body).length;
      let n = length + 1;
      while (n !== length + String(n).length) n = length + String(n).length;
      const record = encode(n + body);
      parts.push(header('PaxHeaders/' + ++index, record.length, 'x'), record, pad(record.length));
      path = 'document-' + index + '.md';
    }
    parts.push(header(path, bytes.length), bytes, pad(bytes.length));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 1024));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
export async function pack(files: Record<string, Uint8Array>, format: Format) {
  const names = Object.keys(files);
  if (!names.length) throw Error('请先选择文档');
  const kind = format === 'auto' ? (names.length === 1 ? 'md' : 'zip') : format;
  if (kind === 'md') {
    if (names.length === 1)
      return { name: names[0]!, bytes: files[names[0]!]!, mime: 'text/markdown;charset=utf-8' };
    const decoder = new TextDecoder();
    const joined = names
      .map((name) => '# ' + name.slice(0, -3) + '\n\n' + decoder.decode(files[name]))
      .join('\n\n---\n\n');
    return { name: '知识库.md', bytes: encode(joined), mime: 'text/markdown;charset=utf-8' };
  }
  let bytes: Uint8Array;
  if (kind === 'tar') bytes = tar(files);
  else {
    const { zip, gzip } = await import('fflate');
    bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const done = (err: Error | null, result: Uint8Array) => (err ? reject(err) : resolve(result));
      if (kind === 'zip') zip(files, { level: 3 }, done);
      else gzip(tar(files), { level: 3 }, done);
    });
  }
  return {
    name: '知识库.' + kind,
    bytes,
    mime: kind === 'zip' ? 'application/zip' : kind === 'tar' ? 'application/x-tar' : 'application/gzip',
  };
}
